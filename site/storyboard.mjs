#!/usr/bin/env node
// (Round 2's tool, kept as it was: it draws round 2's dots-and-lines ring from ring-intro.ts's old beats, so it runs
// only on 2e77ca77 or before; review 3 made the ring the loader's ride in.)
// T380 round 2: a storyboard of the opening at a human pace, before any code changes (L-T380: "slow down, and pace the
// opening ... Storyboard it"). It draws each proposed beat on the real built page: the page loads settled (the seen
// cookie), the clock is paused and run on in the proposal's own time (so the terminals stream as they would), the ring
// is drawn over the still one from ring-intro.ts's introFrame at the matching moment of today's intro, and the rest takes
// each beat's opacity (and the board its rise) from an injected style. It writes the stills, the frames for a
// play-at-this-pace strip, and the study page (index.html) to <out>.
// Runs on the PC: ringmaster heavy t380-story --kind capture --on pc --out <out> \
//   sh -c 'site/build.sh /tmp/t380-dist && node site/storyboard.mjs <out> /tmp/t380-dist'
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEATS, introFrame } from './app/ring-intro.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, '../board/package.json'))('playwright-core');
const [out, siteArg] = process.argv.slice(2);
if (!out || !siteArg) throw new Error('usage: storyboard.mjs <out dir> <built site dir>');
const site = path.resolve(siteArg);
fs.mkdirSync(path.join(out, 'f'), { recursive: true });

// ---- the proposal -------------------------------------------------------------------------------------------------
// Easings: levain's --ease-out (0, 0, 0.58, 1) for arrivals; ease-in for the fall (gravity); ease-in-out for the loop.
const EASE = { 'ease-out': [0, 0, 0.58, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-in-out': [0.65, 0, 0.35, 1], linear: [0, 0, 1, 1] };
const EASE_CSS = { 'ease-out': 'cubic-bezier(0, 0, 0.58, 1) (levain --ease-out)', 'ease-in': 'cubic-bezier(0.42, 0, 1, 1)', 'ease-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)', linear: 'none (a hold)' };
function bezier([x1, y1, x2, y2]) {
  const c = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return p => { if (p <= 0) return 0; if (p >= 1) return 1; let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (c(x1, x2, m) < p) lo = m; else hi = m; } return c(y1, y2, (lo + hi) / 2); };
}
// The ring's beats: each maps onto the same stretch of today's 1.5 s intro (BEATS), so its shapes are the approved ones.
const RING = [
  { id: 'blank', name: 'A blank page', at: 0, len: 300, ease: 'linear', what: 'Only the nav. A breath before anything moves.' },
  { id: 'dot', name: 'The dot appears', at: 300, len: 300, ease: 'ease-out', what: 'One dot grows in the middle.', from: BEATS.dot, to: BEATS.three },
  { id: 'split', name: 'It splits into three', at: 600, len: 450, ease: 'ease-out', what: 'Three dots slide apart.', from: BEATS.three, to: BEATS.fall },
  { id: 'fall', name: 'They fall', at: 1050, len: 400, ease: 'ease-in', what: 'The three drop to the ring\'s foot, picking up speed.', from: BEATS.fall, to: BEATS.lines },
  { id: 'splash', name: 'They splash into lines', at: 1450, len: 350, ease: 'ease-out', what: 'Each dot lands and stretches into a dash, on one flat line.', from: BEATS.lines, to: BEATS.loop },
  { id: 'loop', name: 'The line loops up into the ring', at: 1800, len: 900, ease: 'ease-in-out', what: 'The line curls up from its middle until its ends meet at the top.', from: BEATS.loop, to: BEATS.ring },
  { id: 'hold', name: 'Hold on the logo', at: 2700, len: 600, ease: 'linear', what: 'The ring sits alone, still, long enough to be seen as the logo.' },
  { id: 'wordmark', name: 'The word mark fades in', at: 3300, len: 700, ease: 'ease-out', what: 'Ringmaster, with its Beta pill.', els: ['.markrow'] },
];
const COPY = [['headline', 'The headline', ['h1']], ['sub', 'The sub-line', ['.sub']], ['install', 'The install line and the two small lines', ['.lockup > .install', '.lockup > .small']]];
/** One timeline: the ring, then the copy (line by line or together), then the stage (board first or the strip first). */
function timeline(copy, stage) {
  const beats = [...RING];
  let t = 4200; // the word mark lands at 4000; a 200 ms pause
  if (copy === 'lines') {
    for (const [id, name, els] of COPY) { const len = id === 'headline' ? 700 : 600; beats.push({ id, name: name + ' fades in', at: t, len, ease: 'ease-out', els, what: id === 'headline' ? 'The first thing to read. A visitor can start reading here.' : 'Lands before the next line starts.' }); t += len + 100; }
    t += 100;
  } else {
    beats.push({ id: 'copy', name: 'The copy fades in, all at once', at: t, len: 800, ease: 'ease-out', els: COPY.flatMap(c => c[2]), what: 'Headline, sub-line, install line and small lines together. A visitor can start reading here.' });
    t += 1000;
  }
  const board = len => ({ id: 'board', name: 'The board arrives', len, ease: 'ease-out', els: ['.stage .win', '.stage-cap'], rise: 16, what: 'The Ringmaster board fades in, rising 16 px into place.' });
  const strip = len => ({ id: 'strip', name: 'The Claude strip arrives', len, ease: 'ease-out', els: ['.stage .term'], what: 'The Claude Code window(s) fade in behind, text already flowing.' });
  const order = stage === 'board' ? [board(800), strip(600)] : [strip(600), board(800)];
  if (stage === 'strip') order[1].what = 'The board fades in over the flowing text, rising 16 px into place: order over the noise.';
  for (const b of order) { beats.push({ ...b, at: t }); t += b.len + 100; }
  return { beats, total: t - 100 };
}
const TIMELINES = {
  rec: { label: 'Recommended: copy line by line (1A), the strip then the board (2B)', ...timeline('lines', 'strip') },
  f1b: { label: 'Fork 1, B: the copy all at once', ...timeline('together', 'strip') },
  f2a: { label: 'Fork 2, A: the board first, then the strip', ...timeline('lines', 'board') },
};

/** Today's intro time for proposal time t: the ring beats map piecewise onto BEATS; after the loop, the still ring. */
function ringAt(t) {
  for (const b of RING) if (b.from !== undefined && t >= b.at && t < b.at + b.len) return b.from + (b.to - b.from) * (t - b.at) / b.len;
  return t < 600 ? 0 : null; // before the dot: nothing; past the loop: the still ring
}
/** Every element's opacity (and rise) at t on a timeline; an element not yet started is hidden. */
function styleAt(tl, t) {
  const rules = [];
  for (const b of tl.beats) {
    if (!b.els) continue;
    const e = bezier(EASE[b.ease])(Math.min(1, Math.max(0, (t - b.at) / b.len)));
    const rise = b.rise ? ` translate: 0 ${((1 - e) * b.rise).toFixed(2)}px !important;` : ''; // `translate`: the desktop board's transform centres it
    for (const s of b.els) rules.push(`header.hero ${s} { opacity: ${e.toFixed(3)} !important; animation: none !important;${rise} }`);
  }
  return rules.join('\n');
}

// ---- the capture ---------------------------------------------------------------------------------------------------
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let f = path.join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/?theme=light`;
const browser = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = [{ w: 1440, h: 900, dpr: 1 }, { w: 390, h: 844, dpr: 2 }];
const shots = {}; // `${tl}/${w}` → { stills: {beatId: file}, frames: [[t, file]], heroH }
const errors = [];

async function capture(tlKey, size, from) {
  const tl = TIMELINES[tlKey];
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: size.dpr, colorScheme: 'light' });
  await ctx.addCookies([{ name: 'rm_opening', value: '1', url }]);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${tlKey} ${size.w}: ${e.message}`));
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-intro][data-state="done"]').waitFor();
  await page.evaluate(() => { const s = document.createElement('style'); s.id = 'sb'; document.head.appendChild(s); const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.id = 'sbring'; document.querySelector('[data-intro] svg').appendChild(g); });
  const hero = await page.locator('header.hero').boundingBox();
  const heroH = Math.ceil(hero.y + hero.height);
  const rec = shots[`${tlKey}/${size.w}`] = { stills: {}, frames: [], heroH, fold: size.h };
  // the stills: motion beats at 60% through, fades and holds as they land
  const stillAt = Object.fromEntries(tl.beats.map(b => [b.id, b.els || b.id === 'hold' || b.id === 'blank' ? b.at + b.len : Math.round(b.at + 0.6 * b.len)]));
  // the play strip: every 50 ms through the ring, every 100 ms after
  const times = new Set();
  for (let t = 0; t <= tl.total; t += t >= 300 && t < 2700 ? 50 : 100) times.add(t);
  for (const t of Object.values(stillAt)) times.add(t);
  let at = 0;
  for (const t of [...times].sort((a, b) => a - b)) {
    if (t < from) continue;
    if (t > at) { await page.clock.runFor(t - at); at = t; }
    const fr = ringAt(t), frame = fr === null ? null : introFrame(fr);
    await page.evaluate(({ css, frame }) => {
      document.getElementById('sb').textContent = css + (frame ? '\n[data-intro] .still { visibility: hidden !important; }' : '');
      const g = document.getElementById('sbring');
      if (!frame) { g.innerHTML = ''; return; }
      if ('dots' in frame) g.innerHTML = frame.dots.map(([x, y, r]) => `<circle r="1" stroke="none" fill="currentColor" transform="translate(${x} ${y}) scale(${r})"/>`).join('');
      else g.innerHTML = `<path pathLength="100" d="${frame.d}" stroke-dasharray="${frame.dash} ${100 / 3 - frame.dash}" stroke-dashoffset="${frame.offset}"/>`;
    }, { css: styleAt(tl, t), frame });
    const name = `${size.w}-${String(t).padStart(5, '0')}`;
    for (const [id, st] of Object.entries(stillAt)) if (st === t) {
      const f = `still-${tlKey}-${size.w}-${id}.jpg`;
      await page.screenshot({ path: path.join(out, f), clip: { x: 0, y: 0, width: size.w, height: heroH }, fullPage: true, type: 'jpeg', quality: 82 });
      rec.stills[id] = f;
    }
    // the strip: what a visitor sees (the first screen) at 1440; the whole hero at 390, where the stage is below the fold
    const f = `f/${tlKey}-${name}.jpg`;
    const shared = tlKey !== 'rec' && t < 4200 ? `f/rec-${name}.jpg` : null;
    if (!shared) await page.screenshot({ path: path.join(out, f), clip: { x: 0, y: 0, width: size.w, height: size.w > 1000 ? size.h : heroH }, fullPage: true, type: 'jpeg', quality: 70, scale: 'css' });
    rec.frames.push([t, shared ?? f]);
  }
  await ctx.close();
}
try {
  for (const size of SIZES) {
    await capture('rec', size, 0);
    // the forks differ from 4200 on; their earlier frames are the recommended ones
    for (const k of ['f1b', 'f2a']) {
      await capture(k, size, 0);
    }
  }
} finally { await browser.close(); server.close(); }
fs.writeFileSync(path.join(out, 'shots.json'), JSON.stringify(shots));
fs.writeFileSync(path.join(out, 'index.html'), page());
console.log(path.join(out, 'index.html'));
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }

// ---- the study page ------------------------------------------------------------------------------------------------
function page() {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const ms = n => `${n.toLocaleString('en')} ms`;
  const rec = TIMELINES.rec;
  const card = (b, tl) => `<figure class="beat"><figcaption><b>${esc(b.name)}</b><span class="t">${ms(b.at)} → ${ms(b.at + b.len)} · ${ms(b.len)}</span><span class="e">${esc(EASE_CSS[b.ease])}</span><span class="w">${esc(b.what)}</span></figcaption>
    <div class="pair"><div class="d"><img loading="lazy" src="${shots[`${tl}/1440`].stills[b.id]}" alt="${esc(b.name)} at 1440"><i>1440</i></div><div class="m"><img loading="lazy" src="${shots[`${tl}/390`].stills[b.id]}" alt="${esc(b.name)} at 390"><i>390</i></div></div></figure>`;
  const bar = (tl) => { const T = TIMELINES[tl]; return `<div class="gantt">${T.beats.map(b => `<span style="left:${(b.at / T.total * 100).toFixed(2)}%;width:${(b.len / T.total * 100).toFixed(2)}%" title="${esc(b.name)}: ${b.at}–${b.at + b.len} ms"><em>${esc(b.id)}</em></span>`).join('')}</div><div class="scale"><span>0</span><span>${ms(T.total)}</span></div>`; };
  const fork = (n, title, why, a, b, aKey, bKey, ids) => `<section class="fork"><h2>Fork ${n}: ${esc(title)}</h2><p>${esc(why)}</p><div class="ab">
    <div><h3>A · ${esc(a)}${aKey === 'rec' ? ' <small>recommended</small>' : ''}</h3>${bar(aKey)}${TIMELINES[aKey].beats.filter(x => ids.includes(x.id)).map(x => card(x, aKey)).join('')}</div>
    <div><h3>B · ${esc(b)}${bKey === 'rec' ? ' <small>recommended</small>' : ''}</h3>${bar(bKey)}${TIMELINES[bKey].beats.filter(x => ids.includes(x.id)).map(x => card(x, bKey)).join('')}</div></div></section>`;
  const players = Object.entries(TIMELINES).map(([k, T]) => `<div class="player" data-k="${k}"><h3>${esc(T.label)} · ${ms(T.total)}</h3><div class="row">
    <div class="d"><img alt="1440"></div><div class="m"><img alt="390"></div></div><button>Play at this pace</button> <span class="clock">0 ms</span></div>`).join('');
  const frames = Object.fromEntries(Object.entries(shots).map(([k, v]) => [k, v.frames]));
  const reading = rec.beats.find(b => b.id === 'headline');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>T380 · the opening, storyboarded</title>
<style>
:root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
body { margin: 0 auto; max-width: 1280px; padding: 24px 16px 80px; background: Canvas; color: CanvasText; }
h1 { font-size: 30px; margin: 0 0 4px; } h2 { margin: 48px 0 8px; font-size: 22px; } h3 { margin: 16px 0 8px; font-size: 16px; } small { font-weight: 400; color: GrayText; }
p, li { max-width: 60em; } .facts { display: flex; flex-wrap: wrap; gap: 8px 24px; padding: 12px 16px; border: 1px solid GrayText; border-radius: 12px; }
.facts b { display: block; font-size: 22px; }
.beats { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 20px; }
.beat { margin: 0; border: 1px solid color-mix(in srgb, GrayText 40%, transparent); border-radius: 12px; padding: 12px; }
.beat figcaption { display: grid; gap: 2px; margin-bottom: 8px; } .beat .t { font-variant-numeric: tabular-nums; } .beat .e, .beat .w { color: GrayText; font-size: 13px; }
.pair, .row { display: grid; grid-template-columns: 3fr 1fr; gap: 8px; align-items: start; } .pair img, .row img { width: 100%; display: block; border-radius: 6px; outline: 1px solid color-mix(in srgb, GrayText 40%, transparent); }
.pair i { font-size: 11px; color: GrayText; font-style: normal; } .d, .m { position: relative; }
.ab { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; } .ab .beat { margin-bottom: 12px; }
@media (max-width: 800px) { .ab { grid-template-columns: 1fr; } }
.gantt { position: relative; height: 26px; margin: 8px 0 2px; border-radius: 6px; background: color-mix(in srgb, GrayText 12%, transparent); }
.gantt span { position: absolute; top: 3px; bottom: 3px; border-radius: 4px; background: color-mix(in srgb, LinkText 45%, transparent); overflow: hidden; }
.gantt em { font-style: normal; font-size: 10px; padding-left: 3px; white-space: nowrap; } .scale { display: flex; justify-content: space-between; font-size: 11px; color: GrayText; margin-bottom: 12px; }
.player { margin-bottom: 32px; } .player button { margin-top: 8px; font: inherit; padding: 6px 14px; border-radius: 999px; border: 1px solid GrayText; background: Canvas; color: CanvasText; cursor: pointer; } .clock { font-variant-numeric: tabular-nums; color: GrayText; }
</style></head><body>
<h1>The opening, at a human pace</h1>
<p>T380, round 2 (L-T380: “It all happens way too fast … Think at human speed”). A storyboard only: nothing is built yet. Each still is the real page, shot on the PC, with the beat drawn at that moment; the ring is the approved shape, only slower. Light theme. Every still shows the whole hero, down to the board; at 1440 the first screen ends a little below the install line, and on a phone the board sits below the first screen.</p>
<div class="facts"><div>Total<b>${ms(rec.total)}</b></div><div>Ring drawn (dot to closed loop)<b>${ms(2400)}</b></div><div>Hold on the logo<b>${ms(600)}</b></div><div>Reading starts<b>~${ms(reading.at + 300)}</b><small>headline readable mid-fade; fully in at ${ms(reading.at + reading.len)}</small></div><div>Today<b>2,580 ms</b><small>ring 1,500</small></div></div>
<ul>
<li>First visit only, as now (the cookie). Reduce Motion: the settled page at once.</li>
<li>Proposed: a scroll, key or tap during the opening skips to the settled page, so the slower pace never holds anyone up.</li>
<li>Each beat lands before the next starts (100–200 ms pauses between); nothing overlaps.</li>
<li>On a phone the board and strip are below the first screen: proposed, their two beats wait until the stage scrolls into view (or play at their time if it already is).</li>
</ul>
<h2>Storyboard (recommended)</h2>${bar('rec')}
<div class="beats">${rec.beats.map(b => card(b, 'rec')).join('')}</div>
${fork(1, 'the copy, line by line or all at once', 'Line by line paces the reading (headline, then the sub-line, then the install line) and is the slower, more deliberate read; all at once lands the whole message in one go and gets to the board 1.3 s sooner.', 'line by line', 'all at once', 'rec', 'f1b', ['headline', 'sub', 'install', 'copy', 'strip', 'board'])}
${fork(2, 'the board first, or the Claude strip first', 'Strip first tells the story of the headline: a sea of agent text appears, then the board lands over it and brings order. Board first leads with the product, and the text arrives behind it as texture.', 'the board, then the strip', 'the strip, then the board', 'f2a', 'rec', ['board', 'strip'])}
<h2>Play at this pace</h2>
<p>The frames in real time (every 50 ms through the ring, 100 ms after). 1440 shows the first screen as a visitor sees it; 390 shows the whole hero. Fades play as stepped frames, so they look a touch coarser than the real thing.</p>
${players}
<script>
const F = ${JSON.stringify(frames)};
document.querySelectorAll('.player').forEach(p => {
  const k = p.dataset.k, d = p.querySelector('.d img'), m = p.querySelector('.m img'), c = p.querySelector('.clock');
  const fd = F[k + '/1440'], fm = F[k + '/390'];
  d.src = fd[fd.length - 1][1]; m.src = fm[fm.length - 1][1];
  let raf = 0;
  p.querySelector('button').onclick = async () => {
    cancelAnimationFrame(raf); c.textContent = 'loading…';
    await Promise.all([...fd, ...fm].map(([, s]) => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = s; })));
    const t0 = performance.now(), end = fd[fd.length - 1][0];
    const pick = (fr, t) => { let s = fr[0][1]; for (const [ft, f] of fr) { if (ft <= t) s = f; else break; } return s; };
    const tick = now => { const t = Math.min(end, now - t0); d.src = pick(fd, t); m.src = pick(fm, t); c.textContent = Math.round(t) + ' ms'; if (t < end) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
  };
});
</script>
</body></html>`;
}
