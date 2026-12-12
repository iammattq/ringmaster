#!/usr/bin/env node
// T620: the phone menu's top row (the X, its short divider, the logo with the word) stays put as the menu opens and
// closes and only fades; the panel still drops on its spring, the long divider rides it, Projects to Version still
// cascade. On the fixture server at 390 x 844 (touch, 2x), light and dark, the same script before (main) and after.
// Frames come from the page's clock, stopped and stepped (T226's CLOCK), so every strip is exact:
//   strip-open-<mode>-<tag>.png: a frame every 40 ms from the tap through the drop (0 to 520 ms);
//   strip-close-<mode>-<tag>.png: a frame every 40 ms from the close's tap (0 to 320 ms);
//   strip-reduce-<mode>-<tag>.png: Reduce Motion's open, every 40 ms (0 to 320 ms);
//   rest-<mode>-<tag>.png: the menu open, settled.
//   frames-<mode>-<tag>.json: per frame, the top row's boxes (X, divider, logo) and their opacity (the product up the
//     tree), the panel's box and opacity, the long divider's box, each cascading row's opacity and x, the picker's box.
// Checks, both runs (PASS or FAIL): the panel drops on recipe.morph's spring and slides up on recipe.collapse, and
// Projects to Version cascade on ROW (contentIn from rowDelay(1..6)), each fitted to the motion's own curve (a stepped
// clock's first frame lands a few ms in, a different few each run, so frames aren't compared label for label).
// After only: the X, short divider and logo hold their resting box on every frame of the open and the close; open,
// their opacity is the panel's own (both contentOut) on every frame, whole by 90 ms; the time the panel's edge passes
// below the header's picker is logged; the long divider keeps its offset from the panel's top and its x on every
// frame; close: the row is gone by 120 ms while the panel is still sliding; Reduce Motion: no box moves.
//   node e2e/t620-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t620-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
let failed = false;
const log = l => console.log(l);
const VIEW = { width: 390, height: 844 };
const MENU = 'header [data-menu-button]';
const EVERY = 40;
const b = await chromium.launch({ executablePath: exe, headless: true });

/** Before the page loads: a clock framer-motion reads that can stand still and step, and no WAAPI (T226). */
const CLOCK = () => {
  const real = performance.now.bind(performance);
  let at = real(), fake = at, rate = 1;
  const now = () => fake + (real() - at) * rate;
  performance.now = now;
  const clock = window.__clock = { rate(r) { fake = now(); at = real(); rate = r; }, step(ms) { fake = now() + ms; at = real(); },
    after(sel) {
      const btn = document.querySelector(sel), was = btn.getAttribute('aria-expanded');
      clock.rate(1); clock.flipped = false;
      const o = new MutationObserver(() => { if (btn.getAttribute('aria-expanded') !== was) { clock.rate(0); clock.flipped = true; o.disconnect(); } });
      o.observe(btn, { attributes: true, attributeFilter: ['aria-expanded'] });
    } };
  delete Element.prototype.animate;
};

/** In the page: one frame's measures. The top row is found where it is (after: [data-menu-top]; before: the panel's
 *  first row), so the same script reads both. */
const MEASURE = () => {
  const ov = document.querySelector('[data-menu-overlay]');
  if (!ov) return null;
  const box = e => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => +v.toFixed(1)); };
  const seen = e => { let o = 1; for (let n = e; n && n !== document.body; n = n.parentElement) o *= +getComputedStyle(n).opacity; return +o.toFixed(3); };
  const tx = e => { const m = getComputedStyle(e).transform; return m === 'none' ? 0 : +new DOMMatrix(m).m41.toFixed(2); };
  const top = ov.querySelector('[data-menu-top]') ?? ov.querySelector('[data-menu-row="top"]');
  const x = ov.querySelector('[data-menu-close]'), logo = top?.querySelector('.logo'), sep = top?.querySelector('span.w-px');
  const panel = ov.querySelector('[data-menu-panel]'), drop = ov.querySelector('[data-menu-drop]');
  const picker = document.querySelector('header [data-phone-brand] > span:last-child');
  return {
    x: box(x), xo: x ? seen(x) : null, sep: box(sep), sepo: sep ? seen(sep) : null, logo: box(logo), logoo: logo ? seen(logo) : null,
    panel: box(panel), panelo: panel ? seen(panel) : null, drop: drop ? +getComputedStyle(drop).opacity : null,
    divider: box(ov.querySelector('[data-menu-divider]')),
    rows: [...ov.querySelectorAll('[data-menu-row]:not([data-menu-row="top"])')].map(e => ({ row: e.dataset.menuRow, shown: getComputedStyle(e).display !== 'none', o: +(+getComputedStyle(e).opacity).toFixed(3), x: tx(e) })),
    picker: box(picker),
  };
};

/** A labelled strip of frames into <out>/<name>.png. */
async function strip(frames, name, mode) {
  const p = await b.newPage({ viewport: { width: 1800, height: 600 } });
  const bg = mode === 'dark' ? '#111' : '#eee', fg = mode === 'dark' ? '#ddd' : '#222';
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:12px system-ui"><div style="display:flex;flex-wrap:wrap;gap:8px;padding:8px;width:max-content;max-width:${7 * 203}px">${
    frames.map(f => `<figure style="margin:0;width:195px"><img style="width:195px;display:block" src="data:image/png;base64,${f.buf.toString('base64')}"><figcaption>${f.label}</figcaption></figure>`).join('')}</div></body>`);
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await p.locator('body > div').screenshot({ path: `${out}/${name}.png` });
  await p.close();
  log(`INFO ${tag}: ${name}.png (${frames.length} frames)`);
}

const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const grab = p => p.screenshot({ clip: { x: 0, y: 0, width: VIEW.width, height: 560 }, scale: 'css' });

async function page(mode, reduce) {
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag} ${mode}: ${e.message}`));
  await p.addInitScript(CLOCK);
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
  await p.evaluate(() => document.fonts.ready);
  const r = await p.locator(MENU).first().boundingBox();
  const tap = () => p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  // the first tap after a load can miss in headless Chromium (T219): an open and a close first, at full speed
  for (let i = 0; i < 3 && !(await p.$('[data-menu-panel]')); i++) { await tap(); await pause(900); }
  if (await p.$('[data-menu-panel]')) { await tap(); await pause(900); } else errors.push(`${tag} ${mode}: the warm-up open never landed`);
  await p.evaluate(() => window.__clock.rate(0));
  const step = async ms => { await p.evaluate(ms => window.__clock.step(ms), ms); await frame(p); };
  const freezeTap = async () => {
    await p.evaluate(sel => window.__clock.after(sel), MENU);
    await tap();
    await p.waitForFunction(() => window.__clock.flipped, null, { timeout: 5000 });
    await pause(50); await frame(p);
  };
  const run = async upto => {
    const got = [];
    for (let k = 0; k * EVERY <= upto; k++) {
      if (k) await step(EVERY);
      got.push({ t: k * EVERY, label: `${k * EVERY} ms`, buf: await grab(p), m: await p.evaluate(MEASURE) });
    }
    return got;
  };
  const settle = async () => { await step(1500); await pause(150); await frame(p); };
  return { ctx, p, freezeTap, run, settle };
}

/** levain's spring as sampled (motion.ts springStops) and its cubic-béziers, to fit each run's frames to the motion's
 *  own curves: a stepped clock lands its first frame a few ms into the motion, a different few each run, so frames are
 *  compared with the curve (after a fitted start), not with the other run's frame at the same label. */
const STOPS = [[0, 0], [0.008, 1.1], [0.034, 2.3], [0.263, 6.6], [0.552, 11.1], [0.777, 15.6], [0.914, 20.3], [0.984, 25.2],
  [1.016, 30.4], [1.024, 36], [1.017, 42.3], [1.004, 55.4], [0.999, 76], [1, 100]];
const spring = t => {
  if (t <= 0) return 0; if (t >= 1) return 1;
  const x = t * 100;
  for (let i = 1; i < STOPS.length; i++) { const [v1, p1] = STOPS[i], [v0, p0] = STOPS[i - 1]; if (x <= p1) return v0 + ((v1 - v0) * (x - p0)) / (p1 - p0); }
  return 1;
};
const bezier = (x1, y1, x2, y2) => t => {
  if (t <= 0) return 0; if (t >= 1) return 1;
  const at = (a, b, u) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (at(x1, x2, m) < t) lo = m; else hi = m; }
  return at(y1, y2, (lo + hi) / 2);
};
const easeOut = bezier(0, 0, 0.58, 1), springOut = bezier(0.4, 0, 0.2, 1);
/** The start offset (ms, 0 to 40) that best fits f(t + offset) to the frames' values, and the worst miss at it. */
const fit = (frames, value, curve) => {
  let best = { off: 0, miss: Infinity };
  for (let off = 0; off <= 40; off += 0.1) {
    const miss = Math.max(...frames.map(f => Math.abs(value(f) - curve(f.t + off))));
    if (miss < best.miss) best = { off: +off.toFixed(1), miss: +miss.toFixed(2) };
  }
  return best;
};
const ROW_AT = i => 90 + i * 2000 / 30; // rowDelay(i), ms
const near = (a, b, tol = 0.6) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= tol);

for (const mode of ['light', 'dark']) {
  const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${tag} ${mode}: ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
  const { ctx, p, freezeTap, run, settle } = await page(mode, false);
  await freezeTap();
  const open = await run(520);
  await strip(open, `strip-open-${mode}-${tag}`, mode);
  await settle();
  await p.screenshot({ path: `${out}/rest-${mode}-${tag}.png`, clip: { x: 0, y: 0, width: VIEW.width, height: 560 } });
  log(`INFO ${tag}: rest-${mode}-${tag}.png`);
  const rest = await p.evaluate(MEASURE);
  await freezeTap();
  const close = await run(320);
  await strip(close, `strip-close-${mode}-${tag}`, mode);
  await settle();
  await ctx.close();

  const r = await page(mode, true);
  await r.freezeTap();
  const reduce = await r.run(320);
  await strip(reduce, `strip-reduce-${mode}-${tag}`, mode);
  await r.ctx.close();

  const data = { rest, open: open.map(f => ({ t: f.t, ...f.m })), close: close.map(f => ({ t: f.t, ...f.m })), reduce: reduce.map(f => ({ t: f.t, ...f.m })) };
  fs.writeFileSync(`${out}/frames-${mode}-${tag}.json`, JSON.stringify(data, null, 1));
  log(`INFO ${tag} ${mode}: t: logo box, logo opacity | panel top..bottom, panel opacity | picker bottom`);
  for (const f of data.open) log(`INFO   open ${f.t}: ${JSON.stringify(f.logo)} ${f.logoo} | ${f.panel?.[1]}..${f.panel ? +(f.panel[1] + f.panel[3]).toFixed(1) : '-'} ${f.panelo} | ${f.picker ? f.picker[1] + f.picker[3] : '-'}`);
  for (const f of data.close) log(`INFO   close ${f.t}: ${JSON.stringify(f.logo)} ${f.logoo} | ${f.panel?.[1]}..${f.panel ? +(f.panel[1] + f.panel[3]).toFixed(1) : '-'} ${f.panelo}`);
  // (2) the drop, the cascade and the close as before: both runs on the motion's own curves
  const H = rest.panel[3], pickerBottom = rest.picker[1] + rest.picker[3];
  const drop = fit(data.open.filter(f => f.panel), f => f.panel[1], t => -H * (1 - spring(t / 460)));
  check(`open: the panel drops on recipe.morph (460 ms, the spring) as before: fitted start +${drop.off} ms, worst miss ${drop.miss} px`, drop.miss <= 1.5, drop);
  // (2) Projects to Version cascade as before: each row's opacity and x on ROW (contentIn from rowDelay(step))
  const rowMiss = [];
  for (const f of data.open) f.rows.forEach((r, i) => {
    const e = easeOut((f.t + drop.off - ROW_AT(i + 1)) / 220);
    if (r.shown && (Math.abs(r.o - e) > 0.03 || Math.abs(r.x - -16 * (1 - e)) > 0.6)) rowMiss.push({ t: f.t, row: r.row, got: r, want: { o: +e.toFixed(3), x: +(-16 * (1 - e)).toFixed(2) } });
  });
  check('open: Projects to Version cascade on ROW, steps 1 to 6, as before (contentIn from 90 ms + step x 66.7 ms)', rowMiss.length === 0 && data.open.flatMap(f => f.rows).filter(r => r.shown).length >= 13 * 4 && data.open[0].rows.map(r => r.row).join() === 'projects,metrics,usage,notify,theme,version', rowMiss[0]);
  const up = fit(data.close.filter(f => f.panel), f => f.panel[1], t => -H * springOut(t / 260));
  check(`close: the panel slides up on recipe.collapse (260 ms) as before: fitted start +${up.off} ms, worst miss ${up.miss} px`, up.miss <= 1.5, up);
  if (!after) continue;

  // (1) open: the top row holds its box and fades in, whole by 90 ms
  const o = data.open.filter(f => f.logo);
  for (const k of ['x', 'sep', 'logo']) {
    const moved = o.filter(f => !near(f[k], rest[k]));
    check(`open: the ${k} holds its resting box on every frame (${o.length})`, o.length >= 13 && moved.length === 0, moved[0] && { t: moved[0].t, box: moved[0][k], rest: rest[k] });
  }
  check('open: the top row fades with the panel\'s own opacity (both contentOut) on every frame', data.open.every(f => f.logoo !== null && Math.abs(f.logoo - f.drop) <= 0.02 && Math.abs(f.xo - f.drop) <= 0.02 && Math.abs(f.sepo - f.drop) <= 0.02),
    data.open.find(f => Math.abs(f.logoo - f.drop) > 0.02));
  let edge = 0; while (H * spring(edge / 460) <= pickerBottom) edge += 0.5;
  log(`INFO ${tag} ${mode}: from the tap, the panel's edge passes below the header's picker (${pickerBottom} px) at ${edge} ms; the panel and the top row are whole at 90 ms (contentOut)`);
  const whole = data.open.find(f => f.logoo >= 0.999 && f.sepo >= 0.999 && f.xo >= 0.999);
  check('open: the top row is whole by 90 ms (the first 40 ms frame past it)', !!whole && whole.t + drop.off <= 90 + EVERY, whole?.t);
  // (3) the long divider rides the panel
  const offs = o.filter(f => f.divider && f.panel).map(f => +(f.divider[1] - f.panel[1]).toFixed(1));
  check('open: the long divider keeps its place on the panel on every frame', offs.length > 5 && offs.every(v => Math.abs(v - offs.at(-1)) <= 0.6), offs);
  check('open: the long divider never slides sideways', o.every(f => f.divider && Math.abs(f.divider[0] - rest.divider[0]) <= 0.6));
  // (4) close: in place, quickly out, while the panel still slides
  const c = data.close.filter(f => f.logo);
  check('close: the top row holds its box on every frame it shows', c.every(f => near(f.logo, rest.logo) && near(f.x, rest.x) && near(f.sep, rest.sep)), c.find(f => !near(f.logo, rest.logo)));
  const gone = data.close.find(f => f.logoo == null || f.logoo < 0.01);
  const sliding = data.close.find(f => f.t === gone?.t);
  check('close: the top row is gone by 120 ms, the panel still on its way up', !!gone && gone.t <= 120 && !!sliding?.panel && sliding.panel[1] < 0 && sliding.panel[1] + sliding.panel[3] > 0, { gone: gone?.t, panel: sliding?.panel });
  // (5) Reduce Motion: nothing moves
  const rf = data.reduce.filter(f => f.logo);
  check('reduce: the top row, the panel and the divider never move', rf.length > 3 && rf.every(f => near(f.logo, rf.at(-1).logo) && near(f.panel?.slice(0, 2), rf.at(-1).panel?.slice(0, 2)) && near(f.divider, rf.at(-1).divider)));
}

await b.close();
for (const e of errors) { failed = true; log(`FAIL page error: ${e}`); }
log(failed ? 'FAIL t620' : 'PASS t620');
process.exit(failed ? 1 : 0);
