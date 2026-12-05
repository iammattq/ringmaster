#!/usr/bin/env node
// T449: on the designer's iPhone, after typing in an item's sheet with the keyboard up, the board's fixed and sticky parts
// rode up the page: the next sheet sat mid-screen, the + button floated over the cards, the column pills didn't pin.
// iOS (WebKit 297779) had left the viewport a keyboard short, and panned, after the keyboard closed: the 9:12 shots' sheet
// ends 463px down an 874px screen, the + button's bottom 279px down, and the top bar and pills are off the top. On the fixture server (fixture-server.mjs,
// FIXTURE_DIST: the build to show; its sample state with T231's long Queued), the same frames before (main's build) and
// after (this branch's), 402 x 874, dark:
//   node e2e/t449-capture.mjs <out> <dist> [before|after]
//   sheet-kb-<phase>.png      R4's notes typed into with the keyboard up and the keyboard closed, then Queued's T100 opened
//   column-kb-<phase>.png     the same, then Queued in view and the page scrolled 1200px down it
//   sheet-esc-<phase>.png     R4's notes typed into, the sheet closed by Escape with the box still focused (no focusout,
//                             as in Safari), then Queued's T100 opened. Stuck with the page's numbers reading right
//                             (no shrink or pan reported; the PAN is only drawn, and taken off the parts' places), so
//                             only the field-was-focused path can nudge it
//   sheet-<phase>.png         Queued's T100 opened, no keyboard ever up
//   column-<phase>.png        Queued scrolled 1200px, no keyboard ever up
// iOS's stuck viewport, simulated: a headless Chromium has no keyboard and no WebKit bug. As in T448's check, a visual
// viewport the check can shorten stands in window.visualViewport (the keyboard: KEYBOARD px, drawn as a grey band). When
// the keyboard closes the browser's viewport is set a keyboard short (402 x STUCK) and the visual viewport reads panned
// PAN px down it (offsetTop), as iOS left them. STUCK 560 and PAN 120 put the shots' parts where the shots have them:
// the sheet's bottom at 440 (shot: 463), the + button's at 272 (shot: 279), the top bar and pills (0–102) off the top.
// (The shots give two numbers for two unknowns, so these are a fit, not a reading.) The page sees what iOS gives it: a
// layout viewport STUCK tall, a visual viewport panned, no event. The sim lets go (874, no pan) only if the page scrolls
// 1px and back (its window.scrollTo calls, logged) with at least one frame between, within 2 s of the keyboard closing:
// the nudge that makes WebKit lay its viewport out again (the assumption this check can't test: only the iPhone can).
// The designer's own scrolling didn't unstick it, so later scrolls don't. A frame taken while stuck is drawn as the
// iPhone would show it: the screen starts PAN px down the STUCK-tall layout viewport (fixed and sticky parts ride up
// with it), over a striped band for the screen below it that the stuck page doesn't lay out (on the iPhone the page's
// cards show there; Chromium can't draw past its viewport).
// After only, PASS or FAIL: the page nudged, the sheet's bottom at the screen's bottom, the + button in its corner, the
// pills pinned at the top. `before` logs NOTE lines. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t449-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't449-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const next = [];
for (let i = 0; i < 4; i++) for (const n of s.next) next.push({ ...n, id: `T${100 + next.length}`, text: `${n.text} (${next.length + 1})` });
s.next = next;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

/** Before the page loads: a visual viewport the check can shorten (window.__keyboard(px)), and a log of the page's
 *  scrolls (window.__scrolls) so the check can see a 1px nudge. */
const VIEWPORT = () => {
  let kb = 0;
  const v = new EventTarget();
  for (const [k, f] of Object.entries({ height: () => innerHeight - kb, width: () => innerWidth, offsetTop: () => window.__pan ?? 0, offsetLeft: () => 0, pageTop: () => scrollY, pageLeft: () => scrollX, scale: () => 1 }))
    Object.defineProperty(v, k, { get: f });
  Object.defineProperty(window, 'visualViewport', { get: () => v, configurable: true });
  // the page's own scrollTo calls (a nudge's two land in one frame, so scroll events alone can't show it)
  window.__scrolls = [];
  const to = window.scrollTo.bind(window);
  window.__frame = 0;
  const tick = () => { window.__frame++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  window.scrollTo = (...a) => { window.__scrolls.push({ y: typeof a[0] === 'object' ? Math.round(a[0].top ?? scrollY) : Math.round(a[1]), frame: window.__frame }); return to(...a); };
  window.__keyboard = px => {
    kb = px;
    let band = document.getElementById('sim-keyboard');
    if (!band) { band = document.createElement('div'); band.id = 'sim-keyboard'; document.body.append(band); }
    band.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:2147483647;pointer-events:none;background:rgba(128,128,128,.55);display:${px ? 'grid' : 'none'};place-items:center;font:600 14px system-ui;color:#fff`;
    band.textContent = 'keyboard (simulated)';
    v.dispatchEvent(new Event('resize'));
  };
};

const W = 402, H = 874, KEYBOARD = 386, STUCK = 560, PAN = 120;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
/** The frame at the screen's size: the page as shot, over a striped band for any screen the stuck page doesn't lay out. */
async function shot(p, name) {
  const vp = p.viewportSize();
  const file = `${out}/${name}-${phaseArg}.png`;
  const pan = await p.evaluate(() => (window.__pan ?? 0) + (window.__hidden ?? 0));
  if (vp.height === H && !pan) return p.screenshot({ path: file });
  const png = (await p.screenshot()).toString('base64');
  const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
  const q = await ctx.newPage();
  await q.setContent(`<body style="margin:0;overflow:hidden;background:repeating-linear-gradient(135deg,#2a2a2a 0 12px,#1c1c1c 12px 24px)">
    <img src="data:image/png;base64,${png}" style="display:block;width:${W}px;height:${vp.height}px;margin-top:-${pan}px">
    <div style="font:600 13px system-ui;color:#bbb;padding:12px 16px">The screen below the viewport iOS left after the keyboard (${vp.height}px tall, panned ${pan}px): the stuck page lays nothing out against it (simulated).</div></body>`);
  await q.screenshot({ path: file });
  await ctx.close();
}

/** Where the fixed and sticky parts sit, against the screen. */
const parts = p => p.evaluate(() => {
  // sheet-esc's drawn pan: where the part shows on the screen
  const h = window.__hidden ?? 0;
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top - h), bottom: Math.round(b.bottom - h), right: Math.round(b.right) }; };
  return {
    sheet: r(document.querySelector('[data-sheet]')),
    add: r([...document.querySelectorAll('button')].find(b => /^Add\b/.test(b.getAttribute('aria-label') ?? '') && getComputedStyle(b.closest('[data-fab-menu]') ?? b).position !== 'static')
      ?? document.querySelector('[data-fab-menu] button')),
    pills: r(document.querySelector('[data-pills]')),
    innerHeight, scrollY: Math.round(scrollY),
  };
});

try {
  for (const [frame, keyboard, esc] of [['sheet', true, false], ['column', true, false], ['sheet', true, true], ['sheet', false, false], ['column', false, false]]) {
    const name = `${frame}${esc ? '-esc' : keyboard ? '-kb' : ''}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE, colorScheme: 'dark', reducedMotion: 'reduce' });
    await ctx.addInitScript(VIEWPORT);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    try {
      await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (keyboard) {
        await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'R4' }))); await pause(1200);
        const box = p.getByRole('dialog').locator('textarea').first();
        if (!(await box.count())) { must(false, `${name}: R4's sheet has a box to type in`); continue; }
        await box.tap(); await box.fill('a note typed with the keyboard up'); await pause(200);
        await p.evaluate(px => window.__keyboard(px), KEYBOARD); await pause(600);
        // the keyboard closes and iOS leaves the viewport a keyboard short and panned: the sim viewport is full again (the
        // page reads no keyboard) but panned, and the layout viewport is STUCK tall. Then the field loses focus (a tap
        // elsewhere), or, for sheet-esc, the sheet closes by Escape with the box still focused and no focusout
        const y0 = await p.evaluate(() => { window.__scrolls = []; return scrollY; });
        // sheet-esc: stuck with the page's numbers reading right (the case only the field-was-focused path nudges; a
        // stuck reading would be nudged by the idle checks anyway): the pan is drawn, not reported
        if (esc) await p.evaluate(pan => { window.__hidden = pan; window.__keyboard(0); }, PAN);
        else {
          await p.setViewportSize({ width: W, height: STUCK });
          await p.evaluate(pan => { window.__pan = pan; window.__keyboard(0); }, PAN);
        }
        if (esc) {
          await p.evaluate(() => document.addEventListener('focusout', e => e.stopImmediatePropagation(), true));
          await p.keyboard.press('Escape');
        } else await p.evaluate(() => document.activeElement?.blur());
        await pause(2000);
        const scrolls = await p.evaluate(() => window.__scrolls);
        const i = scrolls.findIndex(e => Math.abs(e.y - y0) === 1);
        const back = i >= 0 ? scrolls.slice(i + 1).find(e => e.y === y0) : undefined;
        const nudged = !!back && back.frame > scrolls[i].frame;
        must(nudged, `${name}: once the keyboard is down the page nudges its scroll 1px and, a frame or more later, back (from ${y0})`, scrolls);
        if (nudged) { await p.setViewportSize({ width: W, height: H }); await p.evaluate(() => { window.__pan = 0; window.__hidden = 0; }); }
        if (!esc) { await p.keyboard.press('Escape'); await pause(800); } else await pause(800);
      }
      const pill = p.locator('[data-pill]').filter({ hasText: 'Queued' }).first();
      if (await pill.count()) { await pill.tap(); await pause(900); } else console.log(`NOTE ${name}: no Queued pill`);
      if (frame === 'sheet') {
        // a Queued card's sheet, as in the shot (T445's)
        const card = p.locator('[data-id="T100"]').first();
        if (await card.count()) { await card.tap(); await pause(1200); } else console.log(`NOTE ${name}: no card T100`);
      } else {
        await p.evaluate(() => window.scrollBy({ top: 1200, behavior: 'instant' })); await pause(800);
      }
      const at = await parts(p);
      await shot(p, name);
      console.log(`NOTE ${name}: ${JSON.stringify(at)}`);
      if (frame === 'sheet') {
        must(at.sheet && Math.abs(at.sheet.bottom - H) <= 1, `${name}: the sheet's bottom is the screen's bottom (${at.sheet?.bottom} of ${H})`, at);
      } else {
        must(at.add && at.add.bottom > H - 200 && at.add.bottom <= H, `${name}: the + button sits in its corner (bottom ${at.add?.bottom} of ${H})`, at);
        must(at.pills && at.pills.top >= 0 && at.pills.top < 80, `${name}: the column pills are pinned at the top (top ${at.pills?.top})`, at);
      }
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t449-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
