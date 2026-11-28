#!/usr/bin/env node
// T151: the scenes t88-compare.mjs can't reach since T149 (its phone Releases and toggle go through the … that T149
// removed) and the two dialogs the PM named, before and after, pixels and text, so the board.css change (the dialog
// layer skipping levain's Drawer) and the levain bump show no change outside the drawer. Scenes, at 1440 x 900 and
// 402 x 874, dark and light: the add menu's New idea form (T259; was the To do dialog, Add idea), the release dialog (the sample's
// ?release); on the phone only: the Releases tab and the theme toggled, both through the menu (closed before the shot).
// Shots, diffs (red where any channel differs) and differing text into <out>; PASS/FAIL per scene; exits non-zero on
// any difference. Run by t151-pc.sh: node e2e/t151-compare.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd } from './add-menu.mjs';
import { openRail } from './rail.mjs';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t151-compare.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
async function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const builds = { before: await serve(beforeDist), after: await serve(afterDist) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const NOW = Date.parse('2026-11-23T12:00:00Z');
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
openRail(b); // T268: Ideas' column open on desktop, as these checks read it

async function shoot(build, tag, scene, viewport, phone, mode) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag} ${scene}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}` + (scene === 'release' ? '&release' : ''), { waitUntil: 'networkidle' }); await pause(1800);
  const press = async l => { await (phone ? l.tap() : l.click()); };
  const menu = async () => { await press(p.locator('header').getByRole('button', { name: 'Menu' })); await pause(700); return p.getByRole('dialog', { name: 'Menu' }); };
  if (scene === 'todo') {
    if (phone) { await p.getByRole('button', { name: /^Ideas/ }).first().tap(); await pause(900); }
    await openAdd(p, 'idea', press); await pause(800); // the add menu's New idea (T259; was the New idea button and its dialog)
  }
  if (scene === 'releases') { await press((await menu()).locator('[data-menu-row="releases"]')); await pause(1200); }
  if (scene === 'toggle') {
    await press((await menu()).getByRole('button', { name: /^(Light|Dark) mode$/ })); await pause(400);
    await p.keyboard.press('Escape'); await pause(1200);
  }
  await p.mouse.move(0, 0); await pause(300);
  const file = `${out}/${tag}-${scene}-${build}.png`;
  const modal = scene === 'todo' || scene === 'release';
  await p.screenshot({ path: file, fullPage: !modal, animations: 'disabled', caret: 'hide' });
  const text = await p.evaluate(() => document.body.innerText);
  const dark = await p.evaluate(() => document.documentElement.classList.contains('dark'));
  const dialogs = await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].filter(d => d.getAttribute('aria-hidden') !== 'true').map(d => d.getAttribute('aria-label') || d.getAttribute('aria-labelledby') || '?').join('|'));
  await ctx.close();
  return { file, text, dark, dialogs };
}

/** Pixels that differ between two PNGs, counted in a page's canvas; a diff image (red where they differ) beside them. */
async function diff(a, z, file) {
  const p = await b.newPage();
  const res = await p.evaluate(async ([a64, z64]) => {
    const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + src; });
    const [A, Z] = await Promise.all([load(a64), load(z64)]);
    if (A.width !== Z.width || A.height !== Z.height) return { size: `${A.width}x${A.height} vs ${Z.width}x${Z.height}` };
    const px = img => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height); };
    const da = px(A), dz = px(Z);
    const c = document.createElement('canvas'); c.width = A.width; c.height = A.height; const x = c.getContext('2d'); const o = x.createImageData(A.width, A.height);
    let n = 0, box = null;
    for (let i = 0; i < da.data.length; i += 4) {
      const same = da.data[i] === dz.data[i] && da.data[i + 1] === dz.data[i + 1] && da.data[i + 2] === dz.data[i + 2] && da.data[i + 3] === dz.data[i + 3];
      const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 12 + 160;
      if (same) { o.data[i] = o.data[i + 1] = o.data[i + 2] = g; } else {
        n++; o.data[i] = 255; o.data[i + 1] = 0; o.data[i + 2] = 0;
        const X = (i / 4) % A.width, Y = Math.floor(i / 4 / A.width);
        box = box ? { x0: Math.min(box.x0, X), y0: Math.min(box.y0, Y), x1: Math.max(box.x1, X), y1: Math.max(box.y1, Y) } : { x0: X, y0: Y, x1: X, y1: Y };
      }
      o.data[i + 3] = 255;
    }
    x.putImageData(o, 0, 0);
    return { n, total: da.data.length / 4, box, png: n ? c.toDataURL('image/png').split(',')[1] : null };
  }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(z).toString('base64')]);
  await p.close();
  if (res.png) fs.writeFileSync(file, Buffer.from(res.png, 'base64'));
  return res;
}

try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      for (const scene of phone ? ['todo', 'release', 'releases', 'toggle'] : ['todo', 'release']) {
        let before, after;
        try { before = await shoot('before', tag, scene, viewport, phone, mode); after = await shoot('after', tag, scene, viewport, phone, mode); }
        catch (e) { results.push(`FAIL ${tag} ${scene}: couldn't take the shots (${String(e.message).split('\n')[0]})`); continue; }
        const d = await diff(before.file, after.file, `${out}/${tag}-${scene}-diff.png`);
        const sameText = before.text === after.text;
        const wantDark = scene === 'toggle' ? mode !== 'dark' : mode === 'dark';
        const shown = scene === 'todo' || scene === 'release' ? after.dialogs.length > 0 : after.dialogs === '';
        const where = d.box ? ` in ${d.box.x0},${d.box.y0}–${d.box.x1},${d.box.y1}` : '';
        const ok = sameText && d.n === 0 && after.dark === wantDark && before.dark === wantDark && shown;
        results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${scene}: ${d.size ? `sizes differ (${d.size})` : `${d.n} of ${d.total} pixels differ${where}`}; text ${sameText ? 'same' : 'differs'}; mode ${after.dark ? 'dark' : 'light'}; dialogs open: ${after.dialogs || 'none'}${shown ? '' : ' (the scene doesn\'t show what it\'s for)'}`);
        if (!sameText) fs.writeFileSync(`${out}/${tag}-${scene}-text.txt`, `--- before\n${before.text}\n--- after\n${after.text}\n`);
      }
    }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
