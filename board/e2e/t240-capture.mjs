#!/usr/bin/env node
// T240: the phone menu drops down from the screen's top edge, full width, no scale (it no longer grows from the menu
// button's corner), and the X stays drawn above it at the menu button's spot. On the fixture server at 402 x 874
// (touch, 2x), light and dark, the same script before (main) and after.
// Frames into <out> (both runs: the before/after pairs):
//   mid-402-<mode>-<tag>.png: mid-opening, about 60 ms into the motion (levain's spring covers half the way by 100 ms) (before: the corner grow; after: the drop). A screenshot
//   takes longer than the whole 460 ms open, so this opening runs on a slowed page clock (performance.now and the
//   frames' timestamps at 1/40 speed, set up before the page's scripts load) and the frame is taken at 60 ms of it;
//   open-402-<mode>-<tag>.png: the menu open, settled (after: the X above it).
// Each run logs the panel's box frame by frame through the opening (INFO), so the two motions can be read side by side.
// Checks, after only (PASS or FAIL): through the opening every transform on the panel and its ancestors has no scale,
// the panel is the screen's width from x 0 on every frame and starts above the screen's top; the hit test at the menu
// button's centre returns the X, mid-opening and settled; the X sits on the menu button's box; settled, the panel
// covers the bar from the screen's top; the X closes it, focus back on the menu button.
//   node e2e/t240-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t240-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
let failed = false;
const log = l => console.log(l);
const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const VIEW = { width: 402, height: 874 };
const MENU = 'header [data-menu-button]', PANEL = '[data-menu-panel]';

const b = await chromium.launch({ executablePath: exe, headless: true });

async function load(mode) {
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' });
  // the slowed clock for the mid frame: window.__setRate(k) runs performance.now (which framer-motion's frame loop
  // reads) and every frame's timestamp at k times real speed from that moment on, continuously
  await ctx.addInitScript(() => {
    const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
    let rate = 1, realAt = 0, virtAt = 0;
    performance.now = () => virtAt + (real() - realAt) * rate;
    window.__setRate = k => { virtAt = performance.now(); realAt = real(); rate = k; };
    window.requestAnimationFrame = cb => raf(() => cb(performance.now()));
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag} ${mode}: ${e.message}`));
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
  await pause(2200); // the logo slides away for the menu icon
  await p.evaluate(() => document.fonts.ready);
  return { ctx, p };
}
const tapOn = async (p, sel) => { const r = await p.locator(sel).first().boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
const isOpen = p => p.$(PANEL).then(Boolean);
async function closed(p) { await pause(700); return !(await isOpen(p)); }
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png` });

/** Records, every frame for 1.2 s from now, the panel's box and the computed transform of the panel and each ancestor
 *  up to the overlay (window.__t240). */
const record = p => p.evaluate(() => {
  const frames = (window.__t240 = []), t0 = performance.now();
  const tick = () => {
    const panel = document.querySelector('[data-menu-panel]');
    if (panel) {
      const chain = [];
      for (let e = panel; e && !e.hasAttribute('data-menu-overlay'); e = e.parentElement) chain.push(getComputedStyle(e).transform);
      const r = panel.getBoundingClientRect();
      frames.push({ t: Math.round(performance.now() - t0), left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), chain });
    }
    if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
/** Whether the hit test at the header's menu button's centre lands on the X. */
const xOnTop = p => p.evaluate(sel => {
  const r = document.querySelector(sel).getBoundingClientRect();
  return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-menu-close]');
}, MENU);
/** A computed transform with no scale (or skew): none, or a matrix whose 2D part is the identity. */
const unscaled = t => {
  if (t === 'none') return true;
  const v = t.match(/\(([^)]*)\)/)?.[1].split(',').map(Number) ?? [];
  const [a, bb, c, d] = t.startsWith('matrix3d') ? [v[0], v[1], v[4], v[5]] : v;
  return Math.abs(a - 1) < 1e-6 && Math.abs(d - 1) < 1e-6 && Math.abs(bb) < 1e-6 && Math.abs(c) < 1e-6;
};

for (const mode of ['light', 'dark']) {
  const { ctx, p } = await load(mode);
  // the first tap after a load can miss in headless Chromium (T219): retried, the recorder restarted each time
  let opened = false;
  for (let i = 0; i < 4 && !opened; i++) {
    await record(p);
    await tapOn(p, MENU);
    try { await p.waitForSelector(PANEL, { timeout: 900 }); opened = true; } catch { /* missed: again */ }
  }
  if (!opened) { check(`${mode}: the menu opens`, false); await ctx.close(); continue; }
  await pause(1300);
  await shot(p, `open-402-${mode}-${tag}`);
  log(`INFO ${tag}: open-402-${mode}-${tag}.png`);
  const frames = await p.evaluate(() => window.__t240);
  log(`INFO ${tag} ${mode}: the panel's box through the opening (t ms: left, top, width x height):`);
  for (const f of frames.filter((_, i) => i % 3 === 0)) log(`INFO   ${f.t}: ${f.left}, ${f.top}, ${f.width} x ${f.height}  ${f.chain.join(' | ')}`);
  // ---- mid-opening, on the slowed clock: closed by Escape (both runs have it), opened again at 1/40 speed
  await p.keyboard.press('Escape');
  let mid = null;
  if (await closed(p)) {
    await p.evaluate(() => window.__setRate(1 / 40));
    for (let i = 0; i < 4 && !mid; i++) {
      await tapOn(p, MENU);
      try { await p.waitForSelector(PANEL, { timeout: 900 }); } catch { continue; }
      await pause(60 * 40);
      mid = await p.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; }, PANEL);
      mid.xOnTop = await xOnTop(p);
      await shot(p, `mid-402-${mode}-${tag}`);
    }
    await p.evaluate(() => window.__setRate(1));
    await pause(800);
  }
  if (!mid) check(`${mode}: the menu opens again for the mid frame`, false);
  else log(`INFO ${tag}: mid-402-${mode}-${tag}.png, the panel at ${mid.left}, ${mid.top}, ${mid.width} x ${mid.height}`);
  if (!after) { await ctx.close(); continue; }

  // ---- the drop: no scale, full width, from above the top edge
  const scaled = frames.filter(f => !f.chain.every(unscaled));
  check(`${mode}: no transform on the panel or its ancestors scales it, through the opening (${frames.length} frames)`, frames.length > 5 && scaled.length === 0, scaled[0]);
  const narrow = frames.filter(f => f.left !== 0 || f.width !== VIEW.width);
  check(`${mode}: the panel is the screen's width from x 0 on every frame (no corner)`, narrow.length === 0, narrow[0]);
  check(`${mode}: it starts above the screen's top and drops into place`, frames[0].top < -frames[0].height / 2 && frames.at(-1).top === 0, [frames[0], frames.at(-1)]);

  // ---- the X above it
  check(`${mode}: the mid frame is mid-drop: full width, part above the screen's top`, !!mid && mid.left === 0 && mid.width === VIEW.width && mid.top < 0 && mid.top > -mid.height, mid);
  check(`${mode}: mid-opening, the hit test at the menu button's centre returns the X`, !!mid?.xOnTop);
  check(`${mode}: settled, the hit test at the menu button's centre returns the X`, await xOnTop(p));
  const boxes = await p.evaluate(sel => {
    const r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round); };
    return { x: r(document.querySelector('[data-menu-close]')), button: r(document.querySelector(sel)) };
  }, MENU);
  check(`${mode}: the X sits on the menu button's box`, JSON.stringify(boxes.x) === JSON.stringify(boxes.button), boxes);
  const geo = await p.evaluate(sel => {
    const panel = document.querySelector(sel).getBoundingClientRect(), header = document.querySelector('header').getBoundingClientRect();
    return { top: panel.top, bottom: panel.bottom, width: panel.width, headerBottom: header.bottom };
  }, PANEL);
  check(`${mode}: settled, the panel covers the bar from the screen's top, the screen's width`, geo.top === 0 && geo.bottom > geo.headerBottom && Math.round(geo.width) === VIEW.width, geo);

  // ---- the X closes it
  await tapOn(p, '[data-menu-close]');
  check(`${mode}: the X closes it`, await closed(p));
  check(`${mode}: focus back on the menu button`, await p.evaluate(sel => document.activeElement === document.querySelector(sel), MENU));
  await ctx.close();
}

await b.close();
for (const e of errors) { failed = true; log(`FAIL page error: ${e}`); }
log(failed ? 'FAIL t240' : 'PASS t240');
process.exit(failed ? 1 : 0);
