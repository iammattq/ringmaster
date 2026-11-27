#!/usr/bin/env node
// T209: closing a head popover (the first .pool-button: the usage ring or the bell) on the phone. Frames across the close
// (a screenshot loop, as fast as the engine gives them) in Chromium and in WebKit with iPhone emulation (402 px, touch,
// a tap), 402 and 1440, dark and light, and an A/B with the elevation shadow off. Per run: the frames in
// <out>/<engine>-<size>-<theme>-<variant>/NN.png, and a trace per rAF (video in <dir>/video; frames in Chromium from a CDP screencast): the layer's z-index, whether something outside the
// panel is on top of its top edge (the sticky pill bar must not be), its height and opacity; and each screenshot's size in
// bytes (a jump = a flash).
//   sh -c 'cd board && pnpm build:sample && node e2e/t209-check.mjs <out>'
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't209-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const lines = [];
let bad = 0;
const engines = { chromium: await chromium.launch({ executablePath: exe, headless: true }), webkit: await webkit.launch({ headless: true }) };
try {
  for (const [engine, br] of Object.entries(engines)) for (const [size, viewport, phone] of [['402', { width: 402, height: 874 }, true], ['1440', { width: 1440, height: 900 }, false]])
    for (const theme of ['dark', 'light']) for (const variant of ['normal', 'noshadow']) {
      const name = `${engine}-${size}-${theme}-${variant}`, dir = path.join(out, name); fs.mkdirSync(dir, { recursive: true });
      const ctx = await br.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}), recordVideo: { dir: `${dir}/video`, size: viewport } });
      const p = await ctx.newPage(); p.on('pageerror', e => lines.push(`pageerror ${name}: ${e.message}`));
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1200);
      if (variant === 'noshadow') await p.addStyleTag({ content: '.rmb .pool-menu { box-shadow: none !important; }' });
      const button = p.locator('.pool-button').first();
      if (!(await button.count())) { lines.push(`SKIP ${name}: no popover button`); await ctx.close(); continue; }
      const tapAt = async l => { const r = await l.boundingBox(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y); };
      await tapAt(button); await pause(900);
      await p.evaluate(() => {
        window.__rows = []; window.__go = false;
        const pool = document.querySelector('.pool'), menu = pool.querySelector('.pool-menu');
        const tick = () => {
          if (window.__go) {
            const r = menu.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height, 40) / 2);
            window.__rows.push([Math.round(performance.now()), getComputedStyle(pool).zIndex, top && !menu.contains(top) ? 'COVERED:' + (top.closest('[data-pills]') ? 'pills' : top.tagName) : 'ok',
              Math.round(r.height), Math.round(+getComputedStyle(menu).opacity * 100) / 100].join(' '));
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      // frames: the engine's video (25 fps) in both, and in Chromium a CDP screencast of every painted frame
      const shots = [];
      let cdp;
      if (engine === 'chromium') {
        cdp = await ctx.newCDPSession(p);
        cdp.on('Page.screencastFrame', f => { shots.push([f.metadata.timestamp, f.data]); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
      }
      await p.evaluate(() => { window.__go = true; });
      await tapAt(button);
      await pause(1200);
      if (cdp) { await cdp.send('Page.stopScreencast'); shots.forEach(([t, d], i) => fs.writeFileSync(`${dir}/${String(i).padStart(3, '0')}-${Math.round((t - shots[0][0]) * 1000)}ms.jpg`, Buffer.from(d, 'base64'))); }
      await p.screenshot({ path: `${dir}/after.png` });
      const rows = await p.evaluate(() => window.__rows);
      fs.writeFileSync(`${dir}/trace.txt`, 'ms z covered h opacity\n' + rows.join('\n') + '\n');
      const cols = rows.map(r => r.split(' '));
      const visible = cols.filter(c => +c[4] > 0.05 && +c[3] > 40), covered = visible.filter(c => c[2].startsWith('COVERED')).length;
      const firstAuto = cols.findIndex(c => c[1] === 'auto');
      const droppedEarly = firstAuto >= 0 && cols.slice(firstAuto).some(c => +c[4] > 0.05 && +c[3] > 40);
            // (elementFromPoint skips the menu once it is pointer-events:none, so 'covered' is logged only; the layer's own z-index is the check)
      const ok = !droppedEarly;
      if (!ok) bad++;
      lines.push(`${ok ? 'PASS' : 'FAIL'} ${name}: covered frames ${covered}, layer dropped while still visible ${droppedEarly}, ${visible.length} frames visible, ${shots.length} screencast frames`);
      await p.close(); await ctx.close();
    }
} finally { for (const b of Object.values(engines)) await b.close(); server.close(); }
fs.writeFileSync(`${out}/summary.txt`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(bad ? 1 : 0);
