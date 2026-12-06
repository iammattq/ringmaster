#!/usr/bin/env node
// T471: Metrics' Releases | Month control and the Month screen. Serves the sample project (fixture/state.json, moved to
// now) with ringmaster's release snapshots (fixture/metrics-t461.json) and, as GET /api/month, the synthetic month
// (fixture/month-t471.json: projects "sample" and "demo", made-up sessions and cards) moved so its last day is today;
// to each build given:
//   node e2e/t471-capture.mjs <out> before=<main's dist> after=<this tree's dist> [spec=<the spec page's html>]
// At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark, reduced motion:
//   metrics-<w>-<theme>-<label>.png      Metrics as opened (before: no control; after: the control, on Releases)
//   month-<w>-<theme>-after.png          Month with the flagged day selected (a tap or a click on its column)
//   month-empty-<w>-<theme>-after.png    Month with no day files
//   spec-sessions-1440-light.png         with spec=: the spec's Sessions chart, beside month-sessions-1440-light-after.png
// Checks (PASS/FAIL lines): the control's presence; Releases unchanged below it; the five charts share one x for each day
// (columns and bar centres within 1 px); the readout follows a click, a hover in another chart and the arrow keys, and
// shows the flagged day's words; no sideways scroll at 390; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...args] = process.argv.slice(2);
const builds = args.filter(a => !a.startsWith('spec='));
const spec = args.find(a => a.startsWith('spec='))?.slice(5);
if (!outArg || !builds.length) { console.error('usage: t471-capture.mjs <out> <label>=<dist> ... [spec=<html>]'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = { ...moved(raw), metrics: JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'metrics-t461.json'), 'utf8')) };

// the month, moved so its last day is today (local)
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return local(new Date(y, m - 1, d + n, 12)); };
const month0 = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'month-t471.json'), 'utf8'));
const today = local(new Date());
const by = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(month0.end + 'T12:00:00Z')) / 86_400_000);
const MONTH = { ...month0, end: today, since: addDays(month0.since, by), days: month0.days.map(d => ({ ...d, day: addDays(d.day, by) })) };
const EMPTY = { end: today, median: null, since: null, days: MONTH.days.map(d => ({ day: d.day, recorded: false, sessionHours: 0, peak: 0, tokens: {}, cost: {}, pmCost: 0, memberCost: 0,
  noProject: { sessionHours: 0, tokens: 0 }, unpriced: 0, ctxMedian: null, pricedHours: 0, costPerHour: null, flagged: false })) };
const FLAGGED = MONTH.days.find(d => d.flagged);
let month = MONTH;

const serve = async dist => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    if (p === '/api/month') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(month)); }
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

/** Each day's x in each chart: its column's centre and its bars' centres. */
const xs = () => [...document.querySelectorAll('[data-chart]')].map(c => {
  const col = {}, bar = {};
  for (const r of c.querySelectorAll('[data-col]')) { const b = r.getBoundingClientRect(); col[r.getAttribute('data-col')] = b.left + b.width / 2; }
  for (const r of c.querySelectorAll('[data-bar]')) { const b = r.getBoundingClientRect(); bar[r.getAttribute('data-bar')] = b.left + b.width / 2; }
  return { id: c.getAttribute('data-chart'), col, bar };
});
const readout = () => document.querySelector('[data-readout]')?.textContent ?? null;
const wide = () => document.documentElement.scrollWidth > innerWidth;

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, distArg] = arg.split('=');
    const srv = await serve(path.resolve(distArg));
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      const phone = w < 600, tag = `${label} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const open = async (q) => {
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
        await p.goto(`${srv.url}?mode=${theme}&tab=metrics${q}`, { waitUntil: 'networkidle' });
        await pause(1600); // the phone's logo slides away first
        return p;
      };
      // Metrics as opened
      month = MONTH;
      let p = await open('');
      await p.waitForSelector('[data-metrics]', { timeout: 5000 }).catch(() => {});
      const v = await p.evaluate(() => ({
        control: !!document.querySelector('#metrics-view'),
        tiles: document.querySelectorAll('[data-tile]').length,
        version: document.querySelector('[data-metrics]')?.getAttribute('data-metrics') ?? null,
        wide: document.documentElement.scrollWidth > innerWidth,
      }));
      check(label === 'before' ? !v.control : v.control, `${tag}: the Releases | Month control ${label === 'before' ? 'absent' : 'shown'}`);
      check(v.version === 'v0.34.0' && v.tiles >= 5, `${tag}: Releases shows v0.34.0's tiles (${v.version}, ${v.tiles})`);
      check(!v.wide, `${tag}: Metrics, no sideways scroll`);
      await p.screenshot({ path: `${out}/metrics-${w}-${theme}-${label}.png`, fullPage: true });
      await p.close();
      if (label === 'before') { await ctx.close(); continue; }

      // Month, opened from the control
      p = await open('');
      await p.getByRole('radio', { name: 'Month' }).or(p.getByRole('tab', { name: 'Month' })).or(p.getByRole('button', { name: 'Month' })).first().click();
      await p.waitForSelector('[data-chart]', { timeout: 5000 }).catch(() => {});
      check((await p.locator('[data-chart]').count()) === 5, `${tag}: the control opens Month's five charts`);
      await p.close();

      p = await open('&metrics=month');
      await p.waitForSelector('[data-chart]', { timeout: 5000 }).catch(() => {});
      const charts = await p.evaluate(xs);
      check(charts.map(c => c.id).join(' ') === 'sessions tokens cost context per-hour', `${tag}: five charts (${charts.map(c => c.id).join(' ')})`);
      let worst = 0, n = 0;
      for (const d of MONTH.days) {
        const at = charts.flatMap(c => [c.col[d.day], c.bar[d.day]]).filter(x => x !== undefined);
        n += at.length;
        worst = Math.max(worst, Math.max(...at) - Math.min(...at));
      }
      check(worst < 1 && n >= 150, `${tag}: one x per day across the charts (${n} marks, widest spread ${worst.toFixed(2)} px)`);
      const last = MONTH.days.findLast(d => d.recorded);
      const r0 = await p.evaluate(readout);
      check(r0?.includes(new Date(last.day + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })), `${tag}: opens on the last day with a file ("${r0}")`);
      // a tap or a click on the flagged day's column in the cost per session-hour chart
      await p.locator(`[data-chart="per-hour"] [data-col="${FLAGGED.day}"]`).click();
      const r1 = await p.evaluate(readout);
      const words = `flagged: ${FLAGGED.mainModel}, ${FLAGGED.topCard.id} $`;
      check(r1?.includes(words), `${tag}: the flagged day's readout says "${words}…" ("${r1}")`);
      const sel = await p.evaluate(() => [...document.querySelectorAll('[data-chart]')].map(c => [...c.querySelectorAll('[data-col]')].findIndex(r => r.getAttribute('fill') !== 'transparent')));
      check(new Set(sel).size === 1 && sel[0] === MONTH.days.indexOf(FLAGGED), `${tag}: every chart marks the selected day (${sel.join(',')})`);
      check(!(await p.evaluate(wide)), `${tag}: Month, no sideways scroll`);
      await p.evaluate(() => scrollTo(0, 0));
      await p.screenshot({ path: `${out}/month-${w}-${theme}-after.png`, fullPage: true });
      if (phone) {
        // scrolled as far toward the cost per session-hour chart as the page goes: what the sticky readout covers on a
        // phone. The page ends first, so the readout sits over the context chart and the cost chart's plot stays clear.
        await p.evaluate(() => { const c = document.querySelector('[data-chart="per-hour"]'); scrollTo(0, c.getBoundingClientRect().top + scrollY - 120); });
        await p.waitForTimeout(100);
        const clear = await p.evaluate(() => document.querySelector('[data-readout]').getBoundingClientRect().bottom <= document.querySelector('[data-chart="per-hour"] svg').getBoundingClientRect().top);
        check(clear, `${tag}: scrolled to the end, the readout leaves the cost per session-hour plot clear`);
        await p.screenshot({ path: `${out}/month-${w}-${theme}-scrolled-after.png` });
        await p.evaluate(() => scrollTo(0, 0));
      }
      if (!phone && theme === 'light') await p.locator('[data-chart="sessions"]').screenshot({ path: `${out}/month-sessions-1440-light-after.png` });
      // the arrow keys, and (desktop) a hover in another chart
      await p.mouse.move(1, 1); // off the charts: a scroll under a still mouse would hover a column
      await p.locator('[role="group"][tabindex="0"]').focus();
      // from whichever day is selected now (a screenshot's relayout can move the hover under a still mouse)
      const selIdx = () => p.evaluate(() => [...document.querySelectorAll('[data-chart="sessions"] [data-col]')].findIndex(r => r.getAttribute('fill') !== 'transparent'));
      const before = await selIdx();
      await p.keyboard.press('ArrowLeft');
      const r2 = await p.evaluate(readout);
      const prev = MONTH.days[before - 1];
      check(r2?.startsWith(new Date(prev.day + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })), `${tag}: ArrowLeft moves to the day before ("${r2?.slice(0, 40)}")`);
      if (!phone) {
        await p.locator(`[data-chart="tokens"] [data-col="${MONTH.days[3].day}"]`).hover();
        const r3 = await p.evaluate(readout);
        check(r3?.startsWith(new Date(MONTH.days[3].day + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })), `${tag}: a hover selects its day ("${r3?.slice(0, 40)}")`);
      }
      await p.close();

      // no day files
      month = EMPTY;
      p = await open('&metrics=month');
      await p.waitForSelector('[data-month="empty"]', { timeout: 5000 }).catch(() => {});
      check(!!(await p.$('[data-month="empty"]')), `${tag}: no day files says so`);
      check(!(await p.evaluate(wide)), `${tag}: empty Month, no sideways scroll`);
      await p.screenshot({ path: `${out}/month-empty-${w}-${theme}-after.png`, fullPage: true });
      await p.close();
      await ctx.close();
    }
    srv.server.close();
  }
  if (spec) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.goto('file://' + path.resolve(spec), { waitUntil: 'load', timeout: 15000 }).catch(() => {});
    await pause(800);
    await p.locator('#charts .chart').first().screenshot({ path: `${out}/spec-sessions-1440-light.png` }).catch(e => console.log(`spec: ${e.message}`));
    await ctx.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t471-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
