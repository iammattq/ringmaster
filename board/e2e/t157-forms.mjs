#!/usr/bin/env node
// T157 (levain v0.10.0's form-input convention): the screens that hold levain's inputs, before and after the bump.
//   node e2e/t157-forms.mjs <dist> <out> <before|after>
// On the sample build, at 1440 and at 402 x 874 with touch, dark and light: the whole board (full page); the Workers
// popover (Slider); the Notifications popover (Switch); the add menu's New idea (TextArea; T259, was Add idea); the Releases page (SegmentedControl).
// Each into <out>/<tag>-<width>-<mode>-<screen>.png, and each screen's form controls (tag, type, role, id, accessible
// name as the page gives it, aria-checked/pressed) into <out>/<tag>-controls.json, for t157-forms-compare.mjs.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd } from './add-menu.mjs';
import { openRail } from './rail.mjs';

const [dist, outArg, tag] = process.argv.slice(2);
if (!dist || !outArg || !tag) { console.error('usage: t157-forms.mjs <dist> <out> <before|after>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = path.resolve(dist);
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const STILL = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }';
const lines = [], errors = [], controls = {};

/** The form controls in view (or in the open dialog), as a screen reader would meet them. */
const read = (p, scope) => p.evaluate(scope => {
  const host = scope ? document.querySelector(scope) ?? document : document;
  const name = e => {
    if (e.getAttribute('aria-label')) return e.getAttribute('aria-label');
    const by = e.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map(i => document.getElementById(i)?.textContent.trim()).join(' ');
    if (e.id) { const l = document.querySelector(`label[for="${CSS.escape(e.id)}"]`); if (l) return l.textContent.trim(); }
    return e.closest('label')?.textContent.trim() ?? '';
  };
  return [...host.querySelectorAll('input, textarea, select, [role="radiogroup"], [role="radio"], [role="switch"], [role="slider"], [aria-pressed]')]
    .filter(e => e.getClientRects().length)
    .map(e => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type'), role: e.getAttribute('role'), id: e.id || null, name: name(e),
      checked: e.getAttribute('aria-checked'), pressed: e.getAttribute('aria-pressed'), value: 'value' in e && e.tagName !== 'BUTTON' ? e.value : null }));
}, scope);

const b = await chromium.launch({ executablePath: exe, headless: true });
openRail(b); // T268: Ideas' column open on desktop, as these checks read it
try {
  for (const w of [1440, 402]) for (const mode of ['dark', 'light']) {
    const phone = w === 402, at = `${w}-${mode}`;
    const ctx = await b.newContext(phone ? { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    p.on('console', m => { if (/controlled|uncontrolled/i.test(m.text())) errors.push(`${at} console: ${m.text().slice(0, 160)}`); });
    const click = async l => { if (phone) { const r = await l.boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); } else await l.click(); };
    const open = async q => { await p.goto(base + `?mode=${mode}${q}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1200); };
    const shot = async (screen, scope, full = false) => {
      await pause(500);
      await p.screenshot({ path: `${out}/${tag}-${at}-${screen}.png`, fullPage: full });
      controls[`${at} ${screen}`] = await read(p, scope);
      lines.push(`${at} ${screen}: ${controls[`${at} ${screen}`].length} controls`);
    };
    const step = async (screen, fn) => { try { await fn(); } catch (e) { lines.push(`FAIL ${at} ${screen}: ${String(e.message).split('\n')[0]}`); } };

    await step('board', async () => { await open(''); await shot('board', null, true); });
    await step('workers', async () => {
      await open('');
      if (phone) { await click(p.locator('[data-pill="In progress"]')); await pause(900); }
      const btn = p.locator('button[aria-label="Workers"]').filter({ visible: true }).first();
      await click(btn); await shot('workers', '[role="dialog"]');
    });
    await step('notifications', async () => {
      await open('');
      await click(p.locator('[data-notify] button').filter({ visible: true }).first()); await shot('notifications', '[role="dialog"]');
    });
    await step('add-idea', async () => {
      await open('');
      await openAdd(p, 'idea', click); await shot('add-idea', '[data-fab-level="idea"]');
    });
    await step('releases', async () => { await open('&tab=done'); await shot('releases', null, true); });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/${tag}-controls.json`, JSON.stringify(controls, null, 1));
for (const e of errors) lines.push(`FAIL page: ${e}`);
fs.writeFileSync(`${out}/${tag}-results.txt`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(lines.some(r => r.startsWith('FAIL')) ? 1 : 0);
