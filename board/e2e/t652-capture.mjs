#!/usr/bin/env node
// T652: Metrics' breakages with a third line, the project's own code's, beside Harness and Board. Serves the sample
// project (fixture/state.json, moved to now) with fixture/metrics.json, its latest release given a project repair, and
// takes Metrics' Releases scrolled to Breakages:
//   node e2e/t652-capture.mjs <out> <dist>
// At 1440 x 900 and 390 x 844, light and dark: breakages-<w>-<theme>.png. Checks (PASS/FAIL): the three areas in order,
// the project's line with its repair and item; no sideways scroll; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t652-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const fixture = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const raw = fixture('state.json');
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const metrics = fixture('metrics.json');
const latest = metrics.at(-1);
latest.breakages = { ...latest.breakages, project: { repairs: 1, incidents: 0, items: ['T401 fixes old'] } };
const state = { ...moved(raw), metrics };

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const check = (ok, what) => { if (!ok) failed = true; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, tag = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${url}?mode=${theme}&tab=metrics`, { waitUntil: 'networkidle' });
    await pause(1600);
    await p.waitForSelector('[data-area]', { timeout: 5000 }).catch(() => {});
    await p.mouse.move(1, 1);
    await p.evaluate(() => { const el = document.querySelector('[data-area]'); if (el) scrollTo(0, el.getBoundingClientRect().top + scrollY - 180); });
    await pause(150);
    const areas = await p.evaluate(() => [...document.querySelectorAll('[data-area]')].map(e => e.getAttribute('data-area')));
    check(areas.join() === 'harness,board,project', `${tag}: areas ${areas.join(', ')}`);
    const proj = (await p.locator('[data-area="project"]').textContent()) ?? '';
    check(/^Project/.test(proj) && proj.includes('1 repair') && proj.includes('T401 fixes old'), `${tag}: the project line: "${proj}"`);
    check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${tag}: no sideways scroll`);
    await p.screenshot({ path: `${out}/breakages-${w}-${theme}.png` });
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t652-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
