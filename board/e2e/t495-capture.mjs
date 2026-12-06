#!/usr/bin/env node
// T495: Month's card charts, readout cards, month picker and "not yet" lines. Serves the sample project
// (fixture/state.json, moved to now) and, as GET /api/month, the synthetic month (fixture/month-t471.json: projects
// "sample" and "demo", made-up sessions, cards S1… and costs) moved so its last day is today; `?month=YYYY-MM` gets that
// calendar month cut from it. To each build given:
//   node e2e/t495-capture.mjs <out> before=<main's dist> after=<this tree's dist> [spec=<the spec page's html>]
// At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark, reduced motion:
//   month-<w>-<theme>-<label>.png         Month with the flagged day selected (before: T471's five charts; after: the
//                                         picker, the two card charts and the "not yet" lines too)
//   month-earlier-<w>-<theme>-after.png   the month before this one, picked
//   month-cards-390-<theme>-after.png     at 390, scrolled to the card charts
//   cards-1440-light-after.png, card-cost-1440-light-after.png, and with spec=: spec-cards-1440-light.png and
//   spec-card-cost-1440-light.png, the spec's two charts beside them
// Checks (PASS/FAIL lines): the card charts put each day at Sessions' x (within 1 px); the cards stack is the fixture's
// count each day; the median and p90 words show; the readout lists the flagged day's cards; the picker switches the
// window; the three "not yet" lines; no sideways scroll at 390; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...args] = process.argv.slice(2);
const builds = args.filter(a => !a.startsWith('spec='));
const spec = args.find(a => a.startsWith('spec='))?.slice(5);
if (!outArg || !builds.length) { console.error('usage: t495-capture.mjs <out> <label>=<dist> ... [spec=<html>]'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = { ...moved(raw), metrics: JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'metrics-t461.json'), 'utf8')) };

// the month, moved so its last day is `end` (local); a calendar month cut from it
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return local(new Date(y, m - 1, d + n, 12)); };
const month0 = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'month-t471.json'), 'utf8'));
const today = local(new Date());
const moveTo = end => {
  const by = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(month0.end + 'T12:00:00Z')) / 86_400_000);
  return { ...month0, end, since: addDays(month0.since, by), cardsSince: addDays(month0.cardsSince, by),
    days: month0.days.map(d => ({ ...d, day: addDays(d.day, by) })), cards: month0.cards.map(c => ({ ...c, day: addDays(c.day, by) })) };
};
const MONTH = moveTo(today);
const blank = day => ({ day, recorded: false, sessionHours: 0, peak: 0, tokens: {}, cost: {}, pmCost: 0, memberCost: 0, noProject: { sessionHours: 0, tokens: 0 },
  unpriced: 0, ctxMedian: null, pricedHours: 0, costPerHour: null, flagged: false, cards: {} });
const calendar = month => {
  const [y, m] = month.split('-').map(Number);
  const end = today.startsWith(month) ? today : local(new Date(y, m, 0, 12));
  const n = Number(end.slice(8)), r = moveTo(end);
  const days = Array.from({ length: n }, (_, i) => addDays(end, i - n + 1)).map(day => r.days.find(d => d.day === day) ?? blank(day));
  return { ...r, month, days, cards: r.cards.filter(c => c.day.startsWith(month)) };
};
const [ty, tm] = today.split('-').map(Number);
const EARLIER = local(new Date(ty, tm - 2, 1, 12)).slice(0, 7);
const EARLIER_NAME = new Date(ty, tm - 2, 1, 12).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
const FLAGGED = MONTH.days.find(d => d.flagged);
const asked = [];

const serve = async dist => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    if (p === '/api/month') {
      asked.push(u.search);
      const m = u.searchParams.get('month');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(m ? calendar(m) : MONTH));
    }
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
const longDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });

/** Each chart's day columns' centres, its bars' centres and heights by day, and its text. */
const charts = () => [...document.querySelectorAll('[data-chart]')].map(c => {
  const col = {}, bar = {}, height = {};
  for (const r of c.querySelectorAll('[data-col]')) { const b = r.getBoundingClientRect(); col[r.getAttribute('data-col')] = b.left + b.width / 2; }
  for (const r of c.querySelectorAll('[data-bar]')) {
    const b = r.getBoundingClientRect(), d = r.getAttribute('data-bar');
    (bar[d] ??= []).push(b.left + b.width / 2);
    height[d] = (height[d] ?? 0) + Number(r.getAttribute('height'));
  }
  return { id: c.getAttribute('data-chart'), col, bar, height, text: c.textContent };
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
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics&metrics=month`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      await p.waitForSelector('[data-chart]', { timeout: 5000 }).catch(() => {});
      if (!phone) {
        // at 1440 a full-page shot's resize resets the pick (main's build too): make the viewport the page's height first
        await p.setViewportSize({ width: w, height: await p.evaluate(() => document.documentElement.scrollHeight) });
        await p.waitForTimeout(300);
      }
      await p.locator(`[data-chart="per-hour"] [data-col="${FLAGGED.day}"]`).click();
      await p.mouse.move(1, 1);
      await p.evaluate(() => scrollTo(0, 0));
      const cs = await p.evaluate(charts);
      const r1 = await p.evaluate(readout);
      check(r1?.startsWith(longDay(FLAGGED.day)), `${tag}: the flagged day is selected ("${r1?.slice(0, 40)}")`);
      check(!(await p.evaluate(wide)), `${tag}: Month, no sideways scroll`);
      await p.screenshot({ path: `${out}/month-${w}-${theme}-${label}.png`, fullPage: phone });
      // a full-page shot can lose the pick (seen once at 1440 light): pick again and retake, then check the frame's day
      if (!(await p.evaluate(readout))?.startsWith(longDay(FLAGGED.day))) {
        console.log(`${tag}: the pick moved during the shot; retaking`);
        await p.locator(`[data-chart="per-hour"] [data-col="${FLAGGED.day}"]`).click();
        await p.mouse.move(1, 1);
        await p.evaluate(() => scrollTo(0, 0));
        await p.waitForTimeout(300);
        await p.screenshot({ path: `${out}/month-${w}-${theme}-${label}.png`, fullPage: phone });
      }
      check((await p.evaluate(readout))?.startsWith(longDay(FLAGGED.day)), `${tag}: the flagged day is still selected after the shot`);
      if (label === 'before') { await ctx.close(); continue; }

      check(cs.map(c => c.id).join(' ') === 'sessions tokens cost context per-hour cards card-cost', `${tag}: seven charts (${cs.map(c => c.id).join(' ')})`);
      const sessions = cs.find(c => c.id === 'sessions'), cards = cs.find(c => c.id === 'cards'), cost = cs.find(c => c.id === 'card-cost');
      let worst = 0, n = 0;
      for (const d of MONTH.days) for (const c of [cards, cost]) {
        for (const x of [c.col[d.day], ...(c.bar[d.day] ?? [])].filter(v => v !== undefined)) { n++; worst = Math.max(worst, Math.abs(x - sessions.col[d.day])); }
      }
      check(worst < 1 && n >= 60, `${tag}: the card charts put each day at Sessions' x (${n} marks, widest ${worst.toFixed(2)} px)`);
      // the stack's height per card is one number across the days: each day's height ÷ its count
      const per = MONTH.days.map(d => [d, Object.values(d.cards).reduce((a, k) => a + k, 0)]).filter(([, k]) => k > 0).map(([d, k]) => (cards.height[d.day] ?? 0) / k);
      const empty = MONTH.days.filter(d => !Object.keys(d.cards).length).every(d => !cards.height[d.day]);
      check(per.length > 10 && Math.max(...per) - Math.min(...per) < 0.5 && empty, `${tag}: the cards stack is the fixture's count each day (${per.length} days, ${Math.min(...per).toFixed(2)}–${Math.max(...per).toFixed(2)} px a card)`);
      const med = `median $${MONTH.cardCost.median.toFixed(2)}`, p90 = `p90 $${MONTH.cardCost.p90.toFixed(2)}`;
      check(cost.text.includes(med) && cost.text.includes(p90), `${tag}: the cost per card chart says "${med}" and "${p90}"`);
      const dots = await p.locator('[data-chart="card-cost"] [data-card]').count();
      check(dots === MONTH.cardCost.priced, `${tag}: a dot per priced card (${dots} of ${MONTH.cardCost.priced})`);
      check(r1?.includes('cards: ') && r1?.includes('S27 $48.6'), `${tag}: the flagged day's readout lists its cards ("${r1}")`);
      check((await p.locator('[data-not-yet] li').count()) === 3, `${tag}: three "not yet" lines`);
      if (!phone && theme === 'light') {
        await p.locator('[data-chart="cards"]').screenshot({ path: `${out}/cards-1440-light-after.png` });
        await p.locator('[data-chart="card-cost"]').screenshot({ path: `${out}/card-cost-1440-light-after.png` });
      }
      if (phone) {
        await p.evaluate(() => { const c = document.querySelector('[data-chart="cards"]'); scrollTo(0, c.getBoundingClientRect().top + scrollY - 140); });
        await p.waitForTimeout(150);
        await p.screenshot({ path: `${out}/month-cards-390-${theme}-after.png` });
        await p.evaluate(() => scrollTo(0, 0));
      }

      // an earlier month, picked
      const before = asked.length;
      await p.locator('select#month-window').selectOption(EARLIER);
      await p.waitForFunction(m => document.querySelector('[data-month-window]')?.textContent?.startsWith(m), EARLIER_NAME, { timeout: 5000 }).catch(() => {});
      const foot = await p.evaluate(() => document.querySelector('[data-month-window]')?.textContent ?? '');
      const cols = await p.locator('[data-chart="sessions"] [data-col]').count();
      const want = calendar(EARLIER).days.length;
      check(foot.startsWith(EARLIER_NAME) && cols === want && asked.slice(before).includes(`?month=${EARLIER}`), `${tag}: the picker opens ${EARLIER_NAME} (${cols} days, "${foot.slice(0, 40)}")`);
      check((await p.locator('[data-not-yet] li').count()) === 3, `${tag}: earlier month, three "not yet" lines`);
      check(!(await p.evaluate(wide)), `${tag}: earlier month, no sideways scroll`);
      await p.mouse.move(1, 1);
      await p.screenshot({ path: `${out}/month-earlier-${w}-${theme}-after.png`, fullPage: true });
      await ctx.close();
    }
    srv.server.close();
  }
  if (spec) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.goto('file://' + path.resolve(spec), { waitUntil: 'load', timeout: 15000 }).catch(() => {});
    await pause(800);
    const all = p.locator('#charts .chart');
    await all.nth(1).screenshot({ path: `${out}/spec-cards-1440-light.png` }).catch(e => console.log(`spec: ${e.message}`));
    await all.nth(6).screenshot({ path: `${out}/spec-card-cost-1440-light.png` }).catch(e => console.log(`spec: ${e.message}`));
    await ctx.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t495-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
