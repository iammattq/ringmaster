#!/usr/bin/env node
// T159: the switcher's blue dot showing (?others=waiting on the sample) at 1440 and 402, header closed. The dot's feed
// (a project's For you items) is core/board/state.mjs alerts, tested in test/board-switcher-foryou.test.ts.
//   node e2e/t159-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'dist-sample'), out = path.resolve(process.argv[3] ?? 't159-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
let bad = 0;
for (const [w, h] of [[1440, 900], [402, 874]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(base + '?others=waiting');
  await page.waitForSelector('header .others[data-others="waiting"] .dot', { timeout: 15000 }).catch(() => {});
  const ok = await page.locator('header .others[data-others="waiting"] .dot').count();
  console.log(`${ok ? 'PASS' : 'FAIL'} ${w}: the dot shows`); if (!ok) bad++;
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, `dot-${w}.png`), clip: { x: 0, y: 0, width: w, height: 120 } });
  await page.close();
}
await browser.close(); server.close();
process.exit(bad ? 1 : 0);
