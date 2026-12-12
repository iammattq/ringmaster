#!/usr/bin/env node
// T541's before and after: each screen that existed before the switch (Your work, a look, a decide, the Release
// dialog, Metrics) on a sample preview build, at 1440×900 and 402×874, light and dark; and the project switch's wipe recorded. t541-before-after.sh runs it
// on main's build (before) and the branch's (after) into one folder, so the pairs sit side by side by name.
//   node e2e/t541-before-after.mjs <dist-sample> <out> <before|after>
// A one-off record for T541's look: not a check, nothing to pass.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t541-before-after.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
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

// each screen by its address: ?open=<id> is a notification's tap (notifications.ts), ?release the sample's Release dialog
const SCREENS = [['your-work', ''], ['look', 'open=L7'], ['decide', 'open=D12'], ['release', 'unreleased=15&release'], ['metrics', 'tab=metrics']];

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) for (const mode of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    for (const [name, q] of SCREENS) {
      const p = await ctx.newPage();
      try {
        await p.goto(base + `?${q}${q ? '&' : ''}mode=${mode}`, { waitUntil: 'networkidle' });
        await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
        await pause(1800);
        // Metrics on the phone before the switch: ?tab= opens it on both; nothing more to press
        await p.screenshot({ path: path.join(out, `${name}-${w}-${mode}-${side}.png`) });
        console.log(`saved ${name}-${w}-${mode}-${side}`);
      } catch (e) { failed++; console.log(`FAIL ${name}-${w}-${mode}-${side}: ${String(e).split('\n')[0]}`); }
      await p.close();
    }
    await ctx.close();
  }
  // the project switch's wipe (step 10: it should look as it did before), to sample-site and back, desktop and phone
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const dir = fs.mkdtempSync(path.join(out, '.video-')), size = { width: w, height: h };
    const ctx = await b.newContext({ viewport: size, colorScheme: 'light', recordVideo: { dir, size }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(), name = `project-switch-${w}-light-${side}`;
    try {
      await p.goto(base + '?mode=light', { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      await pause(1200);
      for (const to of ['sample-site', null]) {
        await p.click('button[title="Switch project"]'); await pause(700);
        await (to ? p.locator(`[data-project="${to}"]`) : p.locator('[role="option"][aria-selected="false"]').first()).click(); await pause(2200);
      }
      const video = p.video();
      await ctx.close();
      fs.copyFileSync(await video.path(), path.join(out, `${name}.webm`));
      console.log(`recorded ${name}`);
    } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e).split('\n')[0]}`); await ctx.close(); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
} finally { await b.close(); server.close(); }
process.exit(failed ? 1 : 0);
