#!/usr/bin/env node
// The project menu open, before and after (T38): main's sample preview beside this branch's, at 1440 and 402 wide,
// light and dark. On the PC only (a headless browser):
//   node e2e/menu-compare.mjs <main dist-sample> <branch dist-sample> <out>
// Writes <out>/menu-<width>-<mode>.png, each the two menus side by side and labelled.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { show } from './flow-lib.mjs';

const [mainDist, branchDist, outArg] = process.argv.slice(2);
if (!outArg) { console.error('usage: menu-compare.mjs <main dist> <branch dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
// each on a free port from the OS, so two runs at once don't collide (D282)
const serve = (dist) => new Promise(ok => {
  const s = http.createServer((req, res) => {
    const root = path.resolve(dist), f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => ok(s));
});
const servers = [await serve(mainDist), await serve(branchDist)];
const [mainPort, branchPort] = servers.map(s => s.address().port);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    const shot = async (port, mode) => {
      await p.goto(`http://127.0.0.1:${port}/?mode=${mode}`, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(900);
      await p.locator('header .switcher-button').first().click(); await pause(1400);
      const r = await p.locator('[data-switcher-menu]').boundingBox();
      const clip = { x: 0, y: 0, width: Math.min(w, Math.ceil(r.x + r.width + 40)), height: Math.ceil(r.y + r.height + 24) };
      return { img: (await p.screenshot({ clip })).toString('base64'), width: clip.width, height: clip.height };
    };
    for (const mode of ['dark', 'light']) {
      const before = await shot(mainPort, mode), after = await shot(branchPort, mode);
      const sheet = await ctx.newPage();
      await sheet.setViewportSize({ width: before.width + after.width + 40, height: 200 });
      await sheet.setContent(`<body style="margin:0;font:12px system-ui;background:#888;color:#111;display:flex;gap:16px;padding:8px;align-items:flex-start">
        <div><div style="padding:4px 0">main (before)</div><img style="display:block;width:${before.width}px" src="data:image/png;base64,${before.img}"></div>
        <div><div style="padding:4px 0">T38 (after)</div><img style="display:block;width:${after.width}px" src="data:image/png;base64,${after.img}"></div></body>`);
      await sheet.screenshot({ path: `${out}/menu-${w}-${mode}.png`, fullPage: true });
      await sheet.close(); n++;
    }
    await ctx.close();
  }
} finally { await b.close(); for (const s of servers) s.close(); }
console.log(`menu-compare: ${n} sheets in ${out}`);
