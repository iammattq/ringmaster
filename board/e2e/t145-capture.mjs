#!/usr/bin/env node
// T145: the Ideas column head's glyph on the sample build: desktop 1440 (the head) beside the phone 402's Ideas pill,
// light and dark. Per mode: <mode>-desktop-head.png, <mode>-phone-pill.png and <mode>-beside.png (both, side by side).
// PASS when the head and the pill each hold lucide's lightbulb, the head's glyph is the pill's size and colour, and no
// ring is in the head. The page's errors fail it.
// Run by t145-pc.sh: node e2e/t145-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t145-capture.mjs <dist> <out>'); process.exit(2); }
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
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const glyph = el => el.evaluate(n => { const s = n.querySelector('svg'); const r = s.getBoundingClientRect(); return { lucide: /lucide-lightbulb/.test(s.getAttribute('class') ?? ''), ring: !!n.querySelector('.rm-ring'), w: Math.round(r.width), h: Math.round(r.height), color: getComputedStyle(s).color }; });

for (const mode of ['light', 'dark']) {
  const shots = {};
  const dctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const dp = await dctx.newPage(); dp.on('pageerror', e => errors.push(`desktop-${mode}: ${e.message}`));
  await dp.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
  const head = dp.locator('section[aria-label="Ideas"] [data-column-head]').first();
  const other = dp.locator('section[aria-label="Queued"] [data-column-head]').first();
  await dp.mouse.move(0, 0);
  shots.head = `${out}/${mode}-desktop-head.png`; await head.screenshot({ path: shots.head });
  const h = await glyph(head), o = await glyph(other);
  await dctx.close();

  const pctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const pp = await pctx.newPage(); pp.on('pageerror', e => errors.push(`phone-${mode}: ${e.message}`));
  await pp.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
  const pill = pp.getByRole('button', { name: /^Ideas/ });
  shots.pill = `${out}/${mode}-phone-pill.png`; await pill.screenshot({ path: shots.pill });
  const pl = await glyph(pill);
  await pctx.close();

  const ok = (c, m) => results.push(`${c ? 'PASS' : 'FAIL'} ${mode}: ${m}`);
  ok(h.lucide && !h.ring, `the desktop Ideas head holds the lightbulb, no ring (${JSON.stringify(h)})`);
  ok(pl.lucide, `the phone pill holds the lightbulb (${JSON.stringify(pl)})`);
  ok(h.w === o.w && h.h === o.h && h.color === o.color, `the head's glyph is the other heads' size and colour (Queued: ${o.w}x${o.h} ${o.color})`);

  // beside: the two crops on one page, the page's own ground
  const bg = mode === 'dark' ? '#111' : '#fff';
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const ctx = await b.newContext({ viewport: { width: 900, height: 200 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0;padding:16px;background:${bg};color:#888;font:12px sans-serif;display:flex;gap:32px;align-items:center"><div>desktop 1440 head<br><img style="width:420px" src="${img(shots.head)}"></div><div>phone 402 pill<br><img style="width:160px" src="${img(shots.pill)}"></div></body>`);
  await p.screenshot({ path: `${out}/${mode}-beside.png`, fullPage: true });
  await ctx.close();
}
await b.close(); server.close();
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
