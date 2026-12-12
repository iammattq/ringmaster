#!/usr/bin/env node
// T576's before and after on the sample preview (pnpm build:sample): Metrics (one latest release), the Ideas pane (the
// sample's ideas), the kanban (a no-idea card's chip), a no-idea card's dialog head (T9, a fix) and its category menu,
// at 1440×900 and 402×874, light. t576-capture.sh runs it on the branch's build (after) and main's (before).
//   node e2e/t576-capture.mjs <dist-sample> <out> <before|after>
// A one-off record for T576's look: not a check, nothing to pass.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t576-capture.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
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
const view = (p, v) => p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: new RegExp(`^${v}$`) }).first().click();
const card = async p => { await view(p, 'Project'); await pause(1500); await p.locator('[data-id="T9"]').first().click(); await pause(1200); };

const FRAMES = [
  ['metrics', 'tab=metrics', async () => {}],
  ['ideas', '', async p => { await view(p, 'Features'); await pause(1500); }],
  ['kanban', '', async p => { await view(p, 'Project'); await pause(1500); }],
  ['card-head', '', card],
  ['category-menu', '', async p => { await card(p); await p.click('[data-dialog-category] button'); await pause(600); }],
];

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'light', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    for (const [name, q, go] of FRAMES) {
      const p = await ctx.newPage();
      try {
        await p.goto(base + `?${q}${q ? '&' : ''}mode=light`, { waitUntil: 'networkidle' });
        await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
        await pause(1500);
        await go(p);
        await p.screenshot({ path: path.join(out, `${name}-${w}-light-${side}.png`) });
        console.log(`saved ${name}-${w}-light-${side}`);
      } catch (e) { failed++; console.log(`FAIL ${name}-${w}-light-${side}: ${String(e).split('\n')[0]}`); }
      await p.close();
    }
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
process.exit(failed ? 1 : 0);
