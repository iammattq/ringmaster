#!/usr/bin/env node
// T550: Month's Done to main note, waiting now on its own line, and the readout's "no usable go time" for a day whose
// cards' gos fall outside their done to merge. Serves the sample (fixture/state.json moved to now, fixture/month-t471.json,
// fixture/landed-t525.json moved to the month's end: its waiting card, and its selected day's measured cards given a go
// before their done, `badGo`) to each build given, the same data for both:
//   node e2e/t550-capture.mjs <out> before=<main's dist> after=<this tree's dist>
// At 1440 x 900 and 402 x 874 (an iPhone's agent and touch), light, reduced motion:
//   month-<w>-light-<label>.png   Month, scrolled to Done to main under the readout
// Checks (PASS/FAIL lines, after only): waiting now is its own line, not in the note; the readout says "no usable go
// time"; no sideways scroll; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t550-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const fixture = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));

const MONTH = fixture('month-t471.json');
// the sample's days moved to the month's end (as landed-data.ts shiftLanded), so the two line up
const shiftTo = (r, end) => {
  const by = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(r.today + 'T12:00:00Z')) / 86_400_000);
  const move = d => new Date(Date.parse(d + 'T12:00:00Z') + by * 86_400_000).toISOString().slice(0, 10);
  return { ...r, today: end, since: r.since && new Date(Date.parse(r.since) + by * 86_400_000).toISOString(), baseline: { ...r.baseline, day: move(r.baseline.day) }, days: r.days.map(d => ({ ...d, day: move(d.day) })) };
};
const base = shiftTo(fixture('landed-t525.json'), MONTH.end);
// the readout's day (Month selects the last recorded one): its measured cards' gos all before their done
const selDay = MONTH.days[MONTH.days.findLastIndex(x => x.recorded)].day;
const LANDED = { ...base, days: base.days.map(d => (d.day === selDay ? { ...d, split: { measured: 0, noGo: 0, badGo: d.measured, doneToGo: null, goToMain: null } } : d)) };
const sel = LANDED.days.find(d => d.day === selDay);
if (!sel?.recorded || !sel.measured || !LANDED.waiting.cards.length) { console.error(`the sample's ${selDay} has no measured card, or no card waits`); process.exit(2); }
const raw = fixture('state.json');
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = { ...moved(raw), metrics: fixture('metrics.json') };
console.log(`data: the samples; readout day ${selDay}, ${sel.measured} measured, all with no usable go; waiting ${LANDED.waiting.cards.map(c => c.code).join(', ')}`);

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
// the chart at the top, just below Month's sticky readout (taller on the phone), so none of it hides behind it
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
    for (const [w, h] of [[1440, 900], [402, 874]]) {
      const phone = w < 600, theme = 'light', tag = `${label} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics&metrics=month`, { waitUntil: 'networkidle' });
      await pause(1600);
      await p.waitForSelector('[data-chart="landed"]', { timeout: 5000 }).catch(() => {});
      await p.mouse.move(1, 1);
      await scrollTo(p, '[data-chart="landed"]', '[data-readout]');
      await pause(150);
      check(!(await p.evaluate(wide)), `${tag}: Month, no sideways scroll`);
      await p.screenshot({ path: `${out}/month-${w}-${theme}-${label}.png` });
      if (after) {
        const ro = (await p.locator('[data-readout] [data-part="landed"]').textContent()) ?? '';
        check(ro.includes('no usable go time') && !ro.includes('done to go'), `${tag}: the readout: "${ro}"`);
        const ps = await p.locator('[data-chart="landed"] > p').allTextContents();
        const wait = (await p.locator('[data-chart="landed"] > p[data-landed-waiting]').textContent()) ?? '';
        check(wait.startsWith(`Waiting now: 1 card, ${LANDED.waiting.cards[0].code},`) && ps.at(-1) === wait, `${tag}: waiting now on its own line, last: "${wait}"`);
        check(ps.filter(t => t.includes('Waiting now')).length === 1, `${tag}: the note itself doesn't say waiting now`);
      }
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t550-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
