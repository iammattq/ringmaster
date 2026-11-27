#!/usr/bin/env node
// T231: paging the phone's columns never moves the page. On the fixture server with t231-state.mjs's state (a long
// Queued, a short Ideas), at 402 x 874 with touch, light, the same script before (main) and after:
//   node e2e/t231-capture.mjs <base url> <out> <before|after>
// Each run traces every frame (requestAnimationFrame) through a page: the page's scrollY, the strip's scrollLeft, the
// pill in view, the pills' top, Your work's top, and in each column the first card at least partly under the pills
// (its id and its top). Runs:
//   swipe-deep:  Queued scrolled to its end, a finger swipe to Ideas (short), then back to Queued
//   pill-deep:   the same through pill taps
//   swipe-top:   the page at its top (Your work showing), a swipe to Ideas and back
//   swipe-fresh: Queued scrolled part way, a swipe to In progress (never visited): it shows from its top, under the pills
//   swipe-coast: a swipe while the page is still coasting (a smooth scroll under way)
//   nomo-deep:   swipe-deep with levain's clip never seen by a MutationObserver: the board settles from the strip alone
//   floor-up:    on Ideas from Queued's end (Ideas too short to fill the screen there), the page scrolled back up by a finger
// Into <out>: trace-<run>-<tag>.json, <run>-<step>-<tag>.png (at rest before and after each page), video-<tag>.webm
// (the whole run, real time). PASS or FAIL lines for after; before prints the same numbers as INFO.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t231-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const W = 402, H = 874;
const judge = tag === 'after';
const check = (n, ok, info) => results.push(`${judge ? (ok ? 'PASS' : 'FAIL') : 'INFO'} ${tag}: ${n}${info === undefined ? '' : ` ${typeof info === 'string' ? info : JSON.stringify(info)}`}`);

const b = await chromium.launch({ executablePath: exe, headless: true });
const vdir = fs.mkdtempSync(path.join(out, '.video-'));
const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: true, hasTouch: true, recordVideo: { dir: vdir, size: { width: W, height: H } } });
const p = await ctx.newPage();
// with #nomo in the URL, no MutationObserver ever sees levain's pages (as if levain stopped clipping them): the board
// must settle from the strip's resting page alone
await p.addInitScript(() => {
  if (location.hash !== '#nomo') return;
  const observe = MutationObserver.prototype.observe;
  MutationObserver.prototype.observe = function (target, opts) {
    if (target instanceof Element && target.matches('[data-rail] > section')) return;
    return observe.call(this, target, opts);
  };
});
p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
let loads = 0;
p.on('load', () => { if (++loads > 1) results.push(`INFO ${tag}: the page loaded again (${loads})`); });
// the launch (T210's tunnel) plays out first
await p.goto(base + '?mode=light', { waitUntil: 'networkidle' }); await pause(6000);
await p.evaluate(() => document.fonts.ready);
const cdp = await ctx.newCDPSession(p);

/** In the page: sample every frame until stopped. */
const TRACE = () => {
  const t0 = performance.now(), frames = [];
  let on = true;
  const tick = () => {
    const strip = document.querySelector('[data-strip]'), pills = document.querySelector('[data-pills]').getBoundingClientRect();
    const cols = {};
    for (const s of document.querySelectorAll('[data-rail] > section[data-column]')) {
      const card = [...s.querySelectorAll('[data-id]')].find(c => c.getBoundingClientRect().bottom > pills.bottom + 1);
      const head = s.firstElementChild?.getBoundingClientRect(), sr = s.getBoundingClientRect();
      // half or more of the column across the screen, and something of it (its box) under the pills: not a blank band
      const across = sr.left > -innerWidth / 2 && sr.left < innerWidth / 2;
      cols[s.dataset.column] = { id: card?.dataset.id ?? null, top: card ? +card.getBoundingClientRect().top.toFixed(1) : null, head: head ? +head.top.toFixed(1) : null,
        across, shows: !!head && head.bottom > pills.bottom + 1 && head.top < innerHeight - 1,
        style: [s.style.maxHeight, s.firstElementChild?.style.transform, s.firstElementChild?.style.minHeight].join('|') };
    }
    frames.push({
      t: Math.round(performance.now() - t0), y: +scrollY.toFixed(1), left: Math.round(strip.scrollLeft),
      at: document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill, pills: +pills.top.toFixed(1), pillsBottom: +pills.bottom.toFixed(1),
      work: +(document.querySelector('section[aria-label="Your work"]')?.getBoundingClientRect().top ?? NaN).toFixed(1),
      height: strip.offsetHeight, max: document.documentElement.scrollHeight - innerHeight, cols,
    });
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__stopTrace = () => { on = false; return frames; };
};

const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
/** A finger swipe across the strip: dir +1 pages to the next column (the finger moves left), -1 to the one before. */
async function swipe(dir) {
  const y = Math.round(H * 0.7), from = dir > 0 ? W - 40 : 40;
  await touch('touchStart', from, y);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', from - dir * i * 26, y); await pause(16); }
  await touch('touchEnd', 0, 0);
}
const tapPill = async k => { const r = await p.locator(`[data-pill="${k}"]`).boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
const current = () => p.evaluate(() => document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill);
const shot = name => p.screenshot({ path: `${out}/${name}-${tag}.png` });

/** One page (by `act`) traced from before it starts until 1.6 s after: the frames. */
async function traced(act) {
  await p.evaluate(TRACE);
  await pause(100);
  await act();
  await pause(1600);
  return p.evaluate(() => { if (!window.__stopTrace) throw new Error('the page reloaded mid-trace'); return window.__stopTrace(); });
}

/** The numbers that say whether a page jumped, from its frames, for the column `to` it pages to. */
function measure(frames, to) {
  const last = frames.at(-1);
  // the frame the strip came to rest on its final page, and from there on: the incoming column's visible card holds still
  const rest = frames.findIndex((f, i) => frames.slice(i).every(g => g.left === last.left));
  const after = frames.slice(Math.max(0, rest - 1));
  const tops = after.map(f => f.cols[to]?.top).filter(v => v !== null && v !== undefined);
  const ids = new Set(after.map(f => f.cols[to]?.id));
  const ys = new Set(frames.map(f => f.y));
  const moves = [];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], c = frames[i];
    const dTop = (c.cols[to]?.top ?? 0) - (a.cols[to]?.top ?? 0);
    if (i >= rest && c.cols[to]?.id === a.cols[to]?.id && Math.abs(dTop) > 1) moves.push({ t: c.t, card: c.cols[to]?.id, from: a.cols[to]?.top, to: c.cols[to]?.top, y: [a.y, c.y] });
  }
  return {
    at: last.at, y: last.y, firstY: frames[0].y, ys: ys.size, spread: tops.length ? +(Math.max(...tops) - Math.min(...tops)).toFixed(1) : null,
    cards: [...ids], moves, pills: [...new Set(frames.map(f => f.pills))], work: [...new Set(frames.map(f => f.work))],
    head: last.cols[to]?.head, pillsBottom: last.pillsBottom,
    // frames where the incoming column is half across the screen or more, and shows nothing under the pills
    blank: frames.filter(f => f.cols[to]?.across && !f.cols[to]?.shows).length,
  };
}
const save = (name, frames) => fs.writeFileSync(`${out}/trace-${name}-${tag}.json`, JSON.stringify(frames));

/** Back to the start: Queued in view, the page at y. */
async function start(y) {
  // the first tap after a load may not land (T219): tap until Queued is in view
  for (let i = 0; i < 4 && await current() !== 'Queued'; i++) { await tapPill('Queued'); await pause(1200); }
  if (await current() !== 'Queued') throw new Error('Queued never came into view');
  await p.evaluate(y => window.scrollTo({ top: y === 'end' ? document.documentElement.scrollHeight : y, behavior: 'instant' }), y);
  await pause(600);
  return p.evaluate(() => scrollY);
}

/** A page from Queued to `to` and back, by `how` (a swipe or a pill), traced. */
async function round(run, y, to, how) {
  const y0 = await start(y);
  results.push(`INFO ${tag} ${run}: Queued at y ${y0}`);
  await shot(`${run}-1-queued`);
  const there = await traced(() => how === 'pill' ? tapPill(to) : swipe(to === 'In progress' ? 1 : -1));
  save(`${run}-to`, there);
  const m1 = measure(there, to);
  await shot(`${run}-2-${to === 'In progress' ? 'progress' : 'ideas'}`);
  results.push(`INFO ${tag} ${run} to ${to}: ${JSON.stringify(m1)}`);
  check(`${run}: paged to ${to}`, m1.at === to, m1.at);
  check(`${run}: the pills never move`, m1.pills.length === 1, m1.pills);
  check(`${run}: ${to} is never a blank band while it comes in (${m1.blank} frames)`, m1.blank === 0);
  check(`${run}: ${to}'s visible card holds still from the strip's rest (spread ${m1.spread} px)`, m1.moves.length === 0 && (m1.spread ?? 0) <= 1, m1.moves);
  const back = await traced(() => how === 'pill' ? tapPill('Queued') : swipe(to === 'In progress' ? -1 : 1));
  save(`${run}-back`, back);
  const m2 = measure(back, 'Queued');
  await shot(`${run}-3-back`);
  results.push(`INFO ${tag} ${run} back: ${JSON.stringify(m2)}`);
  check(`${run}: back on Queued`, m2.at === 'Queued', m2.at);
  check(`${run}: the pills never move, back`, m2.pills.length === 1, m2.pills);
  check(`${run}: Queued is never a blank band while it comes back (${m2.blank} frames)`, m2.blank === 0);
  check(`${run}: Queued's visible card holds still from the strip's rest, back (spread ${m2.spread} px)`, m2.moves.length === 0 && (m2.spread ?? 0) <= 1, m2.moves);
  check(`${run}: Queued is back where it was (y ${y0} -> ${m2.y})`, Math.abs(m2.y - y0) <= 1);
  return { y0, m1, m2 };
}

try {
  // the page deep in Queued (at its end): Ideas shows from its top, just under the pills
  for (const how of ['swipe', 'pill']) {
    const run = `${how}-deep`;
    const { m1 } = await round(run, 'end', 'Ideas', how);
    check(`${run}: Ideas shows from its top, its head just under the pills (head ${m1.head}, pills' bottom ${m1.pillsBottom})`, m1.head !== undefined && Math.abs(m1.head - m1.pillsBottom) <= 1);
  }
  // the page at its top: it stays there, Your work doesn't move
  {
    const { m1, m2 } = await round('swipe-top', 0, 'Ideas', 'swipe');
    check('swipe-top: the page stays at its top, there and back', m1.ys === 1 && m1.y === 0 && m2.ys === 1 && m2.y === 0, { there: m1.y, back: m2.y });
    check('swipe-top: Your work never moves', m1.work.length === 1 && m2.work.length === 1, { there: m1.work, back: m2.work });
  }
  // part way into Queued, a column never visited (In progress) shows from its top
  {
    const { m1 } = await round('swipe-fresh', 900, 'In progress', 'swipe');
    check(`swipe-fresh: In progress shows from its top (head ${m1.head}, pills' bottom ${m1.pillsBottom})`, m1.head !== undefined && Math.abs(m1.head - m1.pillsBottom) <= 1);
  }
  // on the short Ideas from deep in Queued, the page scrolled back up by a finger: it follows the finger with no jump,
  // its end never above the screen's bottom (Ideas' floor shrinks as the page goes up)
  {
    await start('end');
    for (let i = 0; i < 4 && await current() !== 'Ideas'; i++) { await tapPill('Ideas'); await pause(1200); }
    const y0 = await p.evaluate(() => scrollY);
    const up = await traced(async () => {
      await touch('touchStart', 200, 500);
      for (let i = 1; i <= 15; i++) { await touch('touchMove', 200, 500 + i * 20); await pause(16); }
      await touch('touchEnd', 0, 0);
    });
    save('floor-up', up);
    // the page moves with the finger: Ideas' head and the page's scroll always add up to the same place
    const sums = up.map(f => +(f.cols.Ideas.head + f.y).toFixed(0));
    const short = up.filter(f => f.max < f.y - 1);
    const last = up.at(-1);
    results.push(`INFO ${tag} floor-up: Ideas at y ${y0}, then ${last.y}; head+y ${[...new Set(sums)]}; max at the end ${last.max}`);
    await shot('floor-up');
    check('floor-up: the page went up', last.y < y0 - 100, { from: y0, to: last.y });
    check('floor-up: Ideas moves with the page, never on its own', new Set(sums).size === 1, [...new Set(sums)]);
    check('floor-up: the page never ends above the screen (no clamp)', short.length === 0, short.slice(0, 3).map(f => ({ t: f.t, y: f.y, max: f.max })));
  }
  // a swipe while the page is still coasting (a smooth scroll down under way): no jump at settle
  {
    const y0 = await start(900);
    const coast = await traced(async () => {
      await p.evaluate(() => window.scrollBy({ top: 500, behavior: 'smooth' }));
      await pause(40);
      await swipe(1);
    });
    save('swipe-coast', coast);
    const m = measure(coast, 'In progress');
    results.push(`INFO ${tag} swipe-coast: from y ${y0}: ${JSON.stringify(m)}`);
    const ys = coast.map(f => f.y);
    check('swipe-coast: the page was still coasting during the swipe', new Set(ys).size > 2, [...new Set(ys)].slice(0, 6));
    check('swipe-coast: paged to In progress', m.at === 'In progress', m.at);
    check('swipe-coast: the pills never move', m.pills.length === 1, m.pills);
    check(`swipe-coast: In progress is never a blank band (${m.blank} frames)`, m.blank === 0);
    check(`swipe-coast: In progress's visible card holds still from the strip's rest (spread ${m.spread} px)`, m.moves.length === 0 && (m.spread ?? 0) <= 1, m.moves);
  }
  // levain's clip never seen (#nomo): the board settles from the strip's resting page, a moment later, with no jump
  {
    await p.goto(base + '?mode=light&t231=nomo#nomo', { waitUntil: 'networkidle' }); await pause(6000);
    const { m1 } = await round('nomo-deep', 'end', 'Ideas', 'swipe');
    check(`nomo-deep: Ideas shows from its top (head ${m1.head}, pills' bottom ${m1.pillsBottom})`, m1.head !== undefined && Math.abs(m1.head - m1.pillsBottom) <= 1);
  }
} catch (e) { results.push(`FAIL ${tag}: ${String(e.message).split('\n')[0]}`); }
finally {
  const video = p.video();
  await ctx.close();
  if (video) fs.renameSync(await video.path(), `${out}/video-${tag}.webm`);
  fs.rmSync(vdir, { recursive: true, force: true });
  await b.close();
}
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(judge && results.some(r => r.startsWith('FAIL')) ? 1 : 0);
