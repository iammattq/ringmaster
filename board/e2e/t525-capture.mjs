#!/usr/bin/env node
// T525: done to main on Metrics, for the project open: a tile in Releases' latest-release grid (with its trend across
// releases) and a chart in Month after Cards finished (the baseline day dashed, the day's numbers in the readout).
// Serves the sample project (fixture/state.json, moved to now) and, with `live=<json>`, the real data worked out on the
// laptop from the project's own records ({ landed, metrics, month }: GET /api/landed's reply, the release snapshots and
// GET /api/month's reply; untracked, it names real projects), else the samples (fixture/landed-t525.json moved to the
// sample month's end, fixture/metrics.json, fixture/month-t471.json). To each build given:
//   node e2e/t525-capture.mjs <out> before=<main's dist> after=<this tree's dist> [live=<json>]
// At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark, reduced motion:
//   releases-<w>-<theme>-<label>.png   Metrics' Releases, the tile grid
//   month-<w>-<theme>-<label>.png      Metrics' Month, scrolled to Done to main (Cards finished before it)
// Checks (PASS/FAIL lines, after only): the tile reads the latest release's median (or not recorded yet) and leads the
// grid (a row of its own on the phone); no done to main at the top of Metrics; the Month chart's points and baseline,
// clear of the readout; the readout's words, named for the project; no sideways scroll; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...args] = process.argv.slice(2);
const builds = args.filter(a => !a.startsWith('live='));
const liveFile = args.find(a => a.startsWith('live='))?.slice(5);
if (!outArg || !builds.length) { console.error('usage: t525-capture.mjs <out> <label>=<dist> ... [live=<json>]'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const fixture = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));

const live = liveFile ? JSON.parse(fs.readFileSync(path.resolve(liveFile), 'utf8')) : null;
const MONTH = live?.month ?? fixture('month-t471.json');
// the sample's days moved to the sample month's end (as landed-data.ts shiftLanded), so the two line up
const shiftTo = (r, end) => {
  const by = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(r.today + 'T12:00:00Z')) / 86_400_000);
  const move = d => new Date(Date.parse(d + 'T12:00:00Z') + by * 86_400_000).toISOString().slice(0, 10);
  return { ...r, today: end, since: r.since && new Date(Date.parse(r.since) + by * 86_400_000).toISOString(), baseline: { ...r.baseline, day: move(r.baseline.day) }, days: r.days.map(d => ({ ...d, day: move(d.day) })) };
};
const LANDED = live?.landed ?? shiftTo(fixture('landed-t525.json'), MONTH.end);
if (!LANDED.name) { console.error('the landed reply has no name: read it again from GET /api/landed'); process.exit(2); }
const raw = fixture('state.json');
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = { ...moved(raw), metrics: live?.metrics ?? fixture('metrics.json') };
const latest = state.metrics.at(-1).version;
const rel = LANDED.releases.find(r => r.version === latest);
console.log(`data: ${live ? `the real (${liveFile}), today ${LANDED.today}` : 'the samples'}; latest ${latest}: ${rel?.recorded ? `${rel.minutes} min` : 'not recorded'}`);

const serve = async dist => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const send = v => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (p === '/api/state') return send(state);
    if (p === '/api/month') return send(MONTH);
    if (p === '/api/landed') return send(LANDED);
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
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const check = (ok, what) => { if (!ok) failed = true; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const wide = () => document.documentElement.scrollWidth > innerWidth;
const NB = ' ';
const words = m => (m < 60 ? `${m}${NB}min` : m % 60 ? `${Math.floor(m / 60)}${NB}h ${m % 60}${NB}min` : `${m / 60}${NB}h`);
// the element at the top, under the board's header; with `under`, just below that element too (Month's sticky readout,
// taller on the phone), so nothing of the chart hides behind it
const scrollTo = (p, sel, under) => p.evaluate(([s, u]) => {
  const el = document.querySelector(s);
  if (!el) return;
  scrollTo(0, el.getBoundingClientRect().top + scrollY - 150);
  const over = u && document.querySelector(u);
  if (over) scrollBy(0, el.getBoundingClientRect().top - over.getBoundingClientRect().bottom - 12);
}, [sel, under]);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, distArg] = arg.split('=');
    const after = label !== 'before';
    const srv = await serve(path.resolve(distArg));
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      const phone = w < 600, tag = `${label} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));

      // Releases
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      await p.waitForSelector('[data-tile]', { timeout: 5000 }).catch(() => {});
      await p.mouse.move(1, 1);
      // before and after alike: the phone's tile grid at the top (the first tile, whichever leads)
      if (phone) await scrollTo(p, '[data-tile]');
      await pause(150);
      check(!(await p.evaluate(wide)), `${tag}: Releases, no sideways scroll`);
      await p.screenshot({ path: `${out}/releases-${w}-${theme}-${label}.png` });
      if (after) {
        check(!(await p.locator('[data-landed-lines]').count()), `${tag}: no done to main at the top of Metrics`);
        const tiles = await p.locator('[data-tile]').count();
        const tile = (await p.locator('[data-tile="doneToMain"] p').first().textContent()) ?? '';
        check(tiles === 9 && tile === (rel?.recorded && rel.minutes !== null ? words(rel.minutes) : 'not recorded yet'), `${tag}: the ninth tile, done to main: "${tile}"`);
        // done to main leads; three rows of three, or on the phone a row of its own then four of two
        const grid = await p.evaluate(() => {
          const t = [...document.querySelectorAll('[data-tile]')];
          return { first: t[0]?.getAttribute('data-tile'), rows: new Set(t.map(e => Math.round(e.getBoundingClientRect().top))).size, wide: t[0] && t[1] ? t[0].getBoundingClientRect().width / t[1].getBoundingClientRect().width : 0 };
        });
        check(grid.first === 'doneToMain' && grid.rows === (phone ? 5 : 3) && (phone ? grid.wide > 1.8 : Math.abs(grid.wide - 1) < 0.05),
          `${tag}: done to main first, ${grid.rows} rows, its width ${grid.wide.toFixed(2)} of the next`);
        const change = (await p.locator('[data-tile="doneToMain"] [data-change]').textContent()) ?? '';
        const dots = await p.locator('[data-tile="doneToMain"] circle').count();
        check(dots === state.metrics.filter(s => LANDED.releases.find(r => r.version === s.version)?.recorded && LANDED.releases.find(r => r.version === s.version).minutes !== null).length,
          `${tag}: its trend, a dot per recorded release (${dots}); change "${change.trim()}"`);
      }

      // Month
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics&metrics=month`, { waitUntil: 'networkidle' });
      await pause(1600);
      await p.waitForSelector(after ? '[data-chart="landed"]' : '[data-chart="cards"]', { timeout: 5000 }).catch(() => {});
      await p.mouse.move(1, 1);
      await scrollTo(p, after ? '[data-chart="landed"]' : '[data-chart="cards"]', '[data-readout]');
      await pause(150);
      check(!(await p.evaluate(wide)), `${tag}: Month, no sideways scroll`);
      await p.screenshot({ path: `${out}/month-${w}-${theme}-${label}.png` });
      if (after) {
        const window = new Set(MONTH.days.map(d => d.day));
        const want = LANDED.days.filter(d => d.recorded && d.minutes !== null && window.has(d.day)).length;
        const pts = await p.locator('[data-landed-point]').count();
        check(pts === want, `${tag}: a point per recorded day with a median (${pts} of ${want})`);
        const base = await p.locator('[data-landed-baseline]').count();
        check(base === (LANDED.baseline.recorded && LANDED.baseline.minutes !== null ? 1 : 0), `${tag}: the baseline day dashed (${base})`);
        const order = await p.evaluate(() => [...document.querySelectorAll('[data-chart]')].map(c => c.getAttribute('data-chart')));
        check(order.indexOf('landed') === order.indexOf('cards') + 1, `${tag}: after Cards finished (${order.join(', ')})`);
        const ro = (await p.locator('[data-readout] [data-part="landed"]').textContent()) ?? '';
        const named = LANDED.name.charAt(0).toUpperCase() + LANDED.name.slice(1) + ': ';
        check(ro.startsWith(named) && /^(done to main |none landed|done to main not recorded|\d+ landed)/.test(ro.slice(named.length)), `${tag}: the readout: "${ro}"`);
        const clear = await p.evaluate(() => document.querySelector('[data-chart="landed"] svg').getBoundingClientRect().top >= document.querySelector('[data-readout]').getBoundingClientRect().bottom);
        check(clear, `${tag}: the chart's plot below the readout`);
      }
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t525-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
