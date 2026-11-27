#!/usr/bin/env node
// The header before and after (T31, T47): main's sample preview above this branch's, at 1440, 1024 and 402 wide (the
// icon form's popover open below), light and dark, for each PM reading (?pm=working|idle|waiting|amber|red|unpriced),
// the same reading on both. Then the context warning (?context) first in Your work, main's card and dialog beside this branch's. On the PC
// only (a headless browser):
//   LABEL=T47 node e2e/header-compare.mjs <main dist-sample> <branch dist-sample> <out>
// Writes <out>/compare-<width>-<pm>-<mode>.png, each the two header strips stacked and labelled, and
// <out>/context-<width>-<mode>.png.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [mainDist, branchDist, outArg] = process.argv.slice(2);
const LABEL = process.env.LABEL ?? 'T31';
if (!outArg) { console.error('usage: header-compare.mjs <main dist> <branch dist> <out>'); process.exit(2); }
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
  for (const [w, h, phone] of [[1440, 900, false], [1024, 768, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    const strip = async (port, pm, mode) => {
      await p.goto(`http://127.0.0.1:${port}/?mode=${mode}&pm=${pm}`, { waitUntil: 'networkidle' }); await pause(900);
      return (await p.screenshot({ clip: { x: 0, y: 0, width: w, height: 48 } })).toString('base64');
    };
    for (const mode of ['dark', 'light']) {
      for (const pm of ['working', 'idle', 'waiting', 'amber', 'red', 'unpriced']) {
        const before = await strip(mainPort, pm, mode);
        const after = await strip(branchPort, pm, mode);
        // the icon form (the phone, or a desktop too narrow for the line): its popover open, under the strips
        let opened = '';
        const icon = p.locator('header [data-pm-icon]').first();
        if (await icon.count()) {
          await icon.click(); await pause(800);
          opened = `<div style="padding:4px 8px">${LABEL}, the popover open</div><img style="display:block;width:${w}px" src="data:image/png;base64,${(await p.screenshot({ clip: { x: 0, y: 0, width: w, height: 110 } })).toString('base64')}">`;
          await p.keyboard.press('Escape'); await pause(500);
        }
        const sheet = await ctx.newPage();
        await sheet.setViewportSize({ width: w, height: 200 });
        await sheet.setContent(`<body style="margin:0;font:12px system-ui;background:#888;color:#111">
          <div style="padding:4px 8px">main (before)</div><img style="display:block;width:${w}px" src="data:image/png;base64,${before}">
          <div style="padding:4px 8px">${LABEL} (after), PM ${pm}</div><img style="display:block;width:${w}px" src="data:image/png;base64,${after}">${opened}</body>`);
        await sheet.screenshot({ path: `${out}/compare-${w}-${pm}-${mode}.png`, fullPage: true });
        await sheet.close(); n++;
      }
      // the context warning: its card first in Your work, then its dialog, main's beside this branch's
      const warning = async (port) => {
        await p.goto(`http://127.0.0.1:${port}/?mode=${mode}&context`, { waitUntil: 'networkidle' }); await pause(1200);
        const card = p.locator('[data-stack-card="alarm-W-pm-context"]').first();
        if (!(await card.count())) return ['', ''];
        const face = (await card.screenshot()).toString('base64');
        const t = await card.locator('[data-card-title]').boundingBox();
        await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1200);
        const dlg = p.getByRole('dialog').first();
        const open = (await dlg.count()) ? (await dlg.screenshot()).toString('base64') : '';
        return [face, open];
      };
      const [mf, md] = await warning(mainPort), [bf, bd] = await warning(branchPort);
      const img = (b64) => (b64 ? `<img style="display:block;max-width:100%" src="data:image/png;base64,${b64}">` : '<p>(none)</p>');
      const sheet = await ctx.newPage();
      await sheet.setViewportSize({ width: phone ? w : 1200, height: 200 });
      await sheet.setContent(`<body style="margin:0;font:12px system-ui;background:#888;color:#111;display:flex;flex-wrap:wrap;gap:8px;padding:8px">
        <div style="flex:1 1 360px"><div>main (before): the card, then its dialog</div>${img(mf)}<div style="height:8px"></div>${img(md)}</div>
        <div style="flex:1 1 360px"><div>${LABEL} (after): the card, then its dialog</div>${img(bf)}<div style="height:8px"></div>${img(bd)}</div></body>`);
      await sheet.screenshot({ path: `${out}/context-${w}-${mode}.png`, fullPage: true });
      await sheet.close(); n++;
    }
    await ctx.close();
  }
} finally { await b.close(); for (const s of servers) s.close(); }
console.log(`header-compare: ${n} sheets in ${out}`);
