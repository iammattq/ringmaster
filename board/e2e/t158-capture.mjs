#!/usr/bin/env node
// T158: the strip's debug readout (?debug=strip) at 402 x 874 with touch: a slow swipe on the column, then a capture of the
// panel at rest. Usage: node e2e/t158-capture.mjs <dist> <out>  -> <out>/t158-strip-debug.png, the panel's text in <out>/results.txt
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t158-capture.mjs <dist> <out>'); process.exit(2); }
const out = path.resolve(outArg), root = path.resolve(dist);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(base + '?project=sample-site&debug=strip', { waitUntil: 'networkidle' }); await pause(1500);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', 300, 600);
  for (let i = 1; i <= 20; i++) { await touch('touchMove', 300 - i * 12, 600); await pause(16); }
  await touch('touchEnd');
  await pause(700);
  const text = await p.locator('[data-strip-debug]').textContent().catch(() => null);
  if (!text || !text.includes('rests')) ok = false;
  fs.writeFileSync(path.join(out, 'results.txt'), `${ok ? 'PASS' : 'FAIL'} panel after a swipe:\n${text}\n`);
  await p.screenshot({ path: path.join(out, 't158-strip-debug.png') });
  console.log(`${ok ? 'PASS' : 'FAIL'} panel after a swipe:\n${text}`);
} finally { await b.close(); server.close(); }
process.exit(ok ? 0 : 1);
