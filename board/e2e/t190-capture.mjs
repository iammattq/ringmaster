#!/usr/bin/env node
// T190: the startup page's ground to every edge at 402 x 874, CDP safe areas 59 top / 34 bottom, standalone stand-in,
// dark and light. Frames: startup (the page as it stands), behind (the page with the startup layer hidden: what shows past
// its edge, i.e. html's own ground). Checks (after only): the edge rows and columns of each frame are the ground.
//   node e2e/t190-capture.mjs <dist> <out> [before]    (before: shots only, no checks)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';

const [distArg, outArg, which] = process.argv.slice(2);
if (!distArg || !outArg) { console.error('usage: t190-capture.mjs <dist> <out> [before]'); process.exit(2); }
const before = which === 'before', side = before ? 'before' : 'after';
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const held = new Set();
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') return void held.add(res); // held: the startup page stays
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (_, s) => s.destroy());
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });

// a PNG screenshot's pixels (8-bit RGB/RGBA, not interlaced: what Chromium writes)
function decode(buf) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < buf.length) {
    const n = buf.readUInt32BE(o), t = buf.toString('latin1', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; }
    if (t === 'IDAT') idat.push(d);
    o += 12 + n;
  }
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, u = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let pr = 0;
      if (f === 1) pr = a; else if (f === 2) pr = u; else if (f === 3) pr = (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[y * stride + x] = (row[x] + pr) & 255;
    }
  }
  return { w, h, at: (x, y) => [...px.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)] };
}
const GROUND = { dark: [9, 9, 10], light: [255, 255, 255] };
const off = (a, g) => Math.max(...a.map((v, i) => Math.abs(v - g[i])));
const results = [];
for (const theme of ['dark', 'light']) {
  const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  let safe = true;
  try { await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } }); } catch { safe = false; }
  let standalone = true;
  try { await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }); } catch { standalone = false; }
  await p.goto(`${base}?mode=${theme}`, { waitUntil: 'load' });
  await p.waitForTimeout(700);
  const info = await p.evaluate(() => {
    const d = document.createElement('div'); d.style.cssText = 'position:fixed;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
    document.body.append(d); const s = getComputedStyle(d), r = [s.paddingTop, s.paddingBottom]; d.remove();
    return { insets: r, standalone: matchMedia('(display-mode: standalone)').matches };
  });
  results.push(`INFO ${theme}: safe-area override ${safe}, standalone ${standalone && info.standalone}, env insets ${info.insets.join(' / ')}`);
  for (const frame of ['startup', 'behind']) {
    if (frame === 'behind') await p.addStyleTag({ content: '#rm-startup { display: none !important }' });
    const png = await p.screenshot({ path: path.join(out, `${frame}-402-${theme}-${side}.png`) });
    if (before) continue;
    const img = decode(png), g = GROUND[theme], bad = [];
    for (let x = 0; x < img.w; x += 7) for (const y of [0, 1, img.h - 2, img.h - 1, 59 * 3 - 2, img.h - 34 * 3]) if (off(img.at(x, y), g) > 3) bad.push(`(${x},${y})`);
    for (let y = 0; y < img.h; y += 7) for (const x of [0, img.w - 1]) if (off(img.at(x, y), g) > 3) bad.push(`(${x},${y})`);
    results.push(`${bad.length ? 'FAIL' : 'PASS'} ${frame} ${theme}: the edges (top, bottom, safe-area lines, sides) are the ground ${g.join(',')}${bad.length ? `: off at ${bad.slice(0, 5).join(' ')} (${bad.length})` : ''}`);
  }
  await ctx.close();
}
await b.close(); server.close();
console.log(results.join('\n'));
fs.writeFileSync(path.join(out, `${side}.txt`), results.join('\n') + '\n');
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
