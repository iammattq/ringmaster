#!/usr/bin/env node
// T533: beside done to main on Metrics, the split at the designer's go (done to go, go to main), the slowest tenth, and
// the landing queue's cards waiting now: a line under Releases' tile grid for the latest release, the day's split and
// slowest tenth in Month's readout, waiting now in Month's Done to main note. Serves the sample (fixture/state.json
// moved to now, fixture/landed-t525.json with T533's fields) or, with `live=<json>`, the real { landed, metrics, month }
// worked out on the laptop by this branch's code (untracked: it names real projects). To each build given:
//   node e2e/t533-capture.mjs <out> before=<main's dist> after=<this tree's dist> [live=<json>]
// At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark, reduced motion, the same frames for both:
//   releases-<w>-<theme>-<label>.png   Releases, the tile grid's foot (the caption under it at the bottom on the phone)
//   month-<w>-<theme>-<label>.png      Month, scrolled to Done to main under the readout
// Checks (PASS/FAIL lines, after only): the Releases line reads as the reply says (the split, or not recorded yet; the
// slowest tenth, or needs 5 cards) and waiting now; Month's readout and note; no sideways scroll; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...args] = process.argv.slice(2);
const builds = args.filter(a => !a.startsWith('live='));
const liveFile = args.find(a => a.startsWith('live='))?.slice(5);
if (!outArg || !builds.length) { console.error('usage: t533-capture.mjs <out> <label>=<dist> ... [live=<json>]'); process.exit(2); }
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


const split = r => (r?.split?.doneToGo != null && r.split.goToMain != null ? `done to go ${words(r.split.doneToGo)} · go to main ${words(r.split.goToMain)}` : null);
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

      // Releases: the done-to-main tile (the lead, on main too) near the top of the screen, its lines under it
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics`, { waitUntil: 'networkidle' });
      await pause(1600);
      await p.waitForSelector('[data-tile]', { timeout: 5000 }).catch(() => {});
      await p.mouse.move(1, 1);
      await p.evaluate(() => {
        const lead = document.querySelector('[data-tile="doneToMain"]');
        if (lead) scrollTo(0, Math.max(0, lead.getBoundingClientRect().top + scrollY - 160));
      });
      await pause(150);
      check(!(await p.evaluate(wide)), `${tag}: Releases, no sideways scroll`);
      await p.screenshot({ path: `${out}/releases-${w}-${theme}-${label}.png` });
      if (after) {
        const line = (await p.locator('[data-landed-split]').textContent()) ?? '';
        const want = !rel?.recorded ? 'done to go, go to main and slowest tenth not recorded yet'
          : !rel.measured ? 'no card with a done time'
          : `${split(rel) ?? 'done to go and go to main not recorded yet'}`;
        check(line.startsWith(`Done to main in ${latest}: `) && line.includes(want), `${tag}: the release line: "${line}"`);
        check(!rel?.recorded || !rel.measured || line.includes(rel.tenth != null ? `slowest tenth ${words(rel.tenth)}` : `slowest tenth needs 5 cards (${rel.measured} so far)`), `${tag}: its slowest tenth`);
        const wait = (await p.locator('[data-landed-waiting]').textContent()) ?? '';
        check(LANDED.waiting.cards.length ? wait.startsWith(`Waiting now: ${LANDED.waiting.cards.length} card`) : wait === `Waiting now: none past the ${words(LANDED.waiting.limit)} limit`, `${tag}: waiting now: "${wait}"`);
        const shown = await p.evaluate(() => { const r = document.querySelector('[data-landed-more]')?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; });
        check(shown, `${tag}: the lines on screen in the frame`);
        // with done to main: right under the lead tile on the phone, right under its row on the desktop
        const near = await p.evaluate(() => {
          const lead = document.querySelector('[data-tile="doneToMain"]')?.getBoundingClientRect(), more = document.querySelector('[data-landed-more]')?.getBoundingClientRect();
          const row = Math.max(...[...document.querySelectorAll('[data-tile]')].map(t => t.getBoundingClientRect()).filter(r => Math.abs(r.top - (lead?.top ?? 0)) < 2).map(r => r.bottom));
          return !!lead && !!more && Math.abs(more.left - lead.left) < 2 && more.top >= row && more.top - row < 40;
        });
        check(near, `${tag}: the lines sit right under done to main's row`);
      }

      // Month: Done to main under the readout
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
        const dayShown = (await p.locator('[data-readout] [data-part="day"]').textContent()) ?? '';
        check(/: (done to main |none landed|done to main not recorded|\d+ landed)/.test(ro), `${tag}: the readout (${dayShown}): "${ro}"`);
        const sel = MONTH.days.findLastIndex(x => x.recorded), selDay = LANDED.days.find(x => x.day === MONTH.days[sel]?.day);
        if (selDay?.recorded && selDay.minutes !== null) {
          const s = split(selDay);
          const none = !s && selDay.split && !selDay.split.measured && selDay.measured;
          check((s ? ro.includes(s) : none ? ro.includes('done to go not recorded yet') : !ro.includes('done to go')) && (selDay.tenth != null ? ro.includes(`slowest tenth ${words(selDay.tenth)}`) : !ro.includes('slowest tenth')), `${tag}: the day's split and slowest tenth as the reply says`);
        }
        const note = (await p.locator('[data-chart="landed"] > p').last().textContent()) ?? '';
        check(note.includes('Waiting now: '), `${tag}: Month's note says waiting now`);
      }
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t533-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
