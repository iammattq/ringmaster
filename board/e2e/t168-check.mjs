#!/usr/bin/env node
// T168's capture: the bell's foot names the page being served, under the version: "Page <commit> · built <local time>",
// read from page.json beside the page (sync writes it as the page lands). With no page.json (a page from before T168),
// no line. At 1440 and 402, dark and light, on the sample build served as static files. Shots into <out>:
// <desktop|phone>-<mode>-foot.png (the bell's popover). PASS/FAIL per check; exits non-zero on a FAIL or a page error.
// Run by t168-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't168-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const builtAt = '2026-11-25T12:37:33.000Z';
let withPage = true;
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/page.json') {
    if (!withPage) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ commit: 'b2959c3d28', subject: 'Merge t166-reply-after-done', builtAt }));
  }
  const f = path.join(dist, rel.replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
      // the browser in the designer's zone, so the local time is checked as they'd read it
      const ctx = await b.newContext({ viewport, timezoneId: 'America/New_York', locale: 'en-US', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const bell = p.locator('header [data-notify] > button');
      const open = async () => {
        await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(900);
        await (phone ? bell.tap() : bell.click()); await pause(700);
      };
      withPage = true;
      await open();
      const line = p.locator('[data-page-built]');
      const text = (await line.count()) ? (await line.textContent())?.replace(/\s+/g, ' ').trim() : null;
      check('the foot names the page: commit and local build time', text === 'Page b2959c3 · built Nov 25, 7:37 AM', text);
      const order = await p.evaluate(() => {
        const r = document.querySelector('[data-release]'), l = document.querySelector('[data-page-built]');
        if (!l) return null;
        // no release tag in the sample: the line is still in the bell's foot
        return r ? !!(r.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING) && r.parentElement === l.parentElement : !!l.closest('[data-notify-foot]');
      });
      check('under the version, in the bell\'s foot', order === true, order);
      const muted = await line.evaluate(e => { const s = getComputedStyle(e), body = getComputedStyle(document.body); return parseFloat(s.fontSize) <= parseFloat(body.fontSize) && s.color !== body.color; }).catch(() => null);
      check('small and muted', muted === true, muted);
      const menu = await p.locator('[data-notify-menu]').boundingBox();
      if (menu) { const x = Math.max(0, menu.x - 40); await p.screenshot({ path: `${out}/${tag}-foot.png`, clip: { x, y: 0, width: Math.min(viewport.width - x, menu.width + 80), height: menu.y + menu.height + 24 } }); }
      // a page from before T168: no page.json, no line
      withPage = false;
      await open();
      check('no page.json: no line', (await p.locator('[data-page-built]').count()) === 0);
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
