#!/usr/bin/env node
// T608's before and after: Metrics' Releases tab, its "Latest release" section (the key figures and their marks, the
// supporting figures), on a sample preview build at 1440×900 and 402×874 (phone), light and dark, the section itself
// captured (so its scroll is the same on both sides). t608-capture.sh runs it on the base's build (before) and the
// branch's (after) into one folder, same fixture, so each pair sits side by side by name.
//   node e2e/t608-capture.mjs <dist-sample> <out> <before|after>
// A one-off record for T608's look: not a check, nothing to pass.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t608-capture.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
const dist = path.resolve(distArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
try {
  for (const [w, h, phone, theme] of [[1440, 900, false, 'light'], [1440, 900, false, 'dark'], [402, 874, true, 'light'], [402, 874, true, 'dark']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(), name = `releases-latest-${w}-${theme}-${side}`;
    try {
      await p.goto(base + `?tab=metrics&mode=${theme}`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      const section = p.locator('section:has([data-tile="suite"])');
      await section.waitFor({ timeout: 15_000 });
      // the whole page in one viewport, so the board's fixed bars (the phone's header and tabs) can't paint over the section
      await p.setViewportSize({ width: w, height: Math.max(h, await p.evaluate(() => document.documentElement.scrollHeight)) });
      await section.scrollIntoViewIfNeeded();
      await pause(1200);
      await section.screenshot({ path: path.join(out, `${name}.png`) });
      console.log(`saved ${name}: ${(await section.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`);
    } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e).split('\n')[0]}`); }
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
process.exit(failed ? 1 : 0);
