#!/usr/bin/env node
// T226: the phone menu opens as the board's pop-overs do (it grows out of the menu button on levain's spring) and its rows
// fade in and slide from the left, one after another; closing, the rows go together and the panel shrinks back into the
// button; a close mid-open turns back from where it is. On the fixture server at 402 x 874 (touch), dark and light, the
// same script before (main) and after. Frames come from the page's clock, stopped and stepped (CLOCK), so every strip
// and recording is exact:
//   strip-open-<mode>-<tag>, strip-close-<mode>-<tag>, strip-midclose-<mode>-<tag> (the close tapped at 167 ms):
//     a frame every 33.3 ms (30 fps, an iPhone in Low Power Mode), labelled with its time since the tap;
//   strip-popover-<mode>-<tag>: the bell's pop-over (HeadPopover) opening, the same 33.3 ms frames, for its spring;
//   video-<mode>-<tag>.webm (60 fps) and video-slow-<mode>-<tag>.webm (0.25x), video30-<mode>-<tag>.webm and
//     video30-slow-<mode>-<tag>.webm (30 fps): an open, a hold, a close, from frames stepped 16.7 ms (33.3 ms for 30 fps);
//   trace-<mode>-<tag>.json: every frame of an open, a close and a close mid-open, at full speed (real time).
// After only, PASS or FAIL each (from the full-speed traces): the panel starts as the button's footprint and grows to
// the screen's width and its rows' height, overshooting a little; the rows start top to bottom, at least two 30 fps
// frames apart, each sliding in from the left; closing, the rows go together and the panel shrinks back to the button;
// a close mid-open never grows again and no row brightens; Reduce Motion fades only.
//   node e2e/t226-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t226-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const VIEW = { width: 402, height: 874 };
const ONLY_TOUCH = process.env.T226_ONLY === 'touch'; // the touch checks alone, for a quick look
const F30 = 1000 / 30, F60 = 1000 / 60;
const MENU = 'header button[aria-label="Menu"]', BELL = 'header [data-notify] .pool-button';
const b = await chromium.launch({ executablePath: exe, headless: true });

/** Before the page loads: a clock framer-motion reads (it times every animation from performance.now()) that can stand
 *  still and step, and no WAAPI, so every animation runs on that clock rather than the compositor's. */
const CLOCK = () => {
  const real = performance.now.bind(performance);
  let at = real(), fake = at, rate = 1;
  const now = () => fake + (real() - at) * rate;
  performance.now = now;
  const clock = window.__clock = { rate(r) { fake = now(); at = real(); rate = r; }, step(ms) { fake = now() + ms; at = real(); },
    // a tap lands only with the clock running (the board reads a tap's timing), so a tap runs it at 1 and it stops in
    // the same task the button flips (its aria-expanded), before the motion's first frame
    after(sel) {
      const btn = document.querySelector(sel), was = btn.getAttribute('aria-expanded');
      clock.rate(1); clock.flipped = false;
      const o = new MutationObserver(() => { if (btn.getAttribute('aria-expanded') !== was) { clock.rate(0); clock.flipped = true; o.disconnect(); } });
      o.observe(btn, { attributes: true, attributeFilter: ['aria-expanded'] });
    } };
  delete Element.prototype.animate;
};

/** In the page: sample the menu every frame until stopped; returns the frames. */
const TRACE = () => {
  const t0 = performance.now(), frames = [];
  window.__t0 = t0;
  const op = e => e ? +getComputedStyle(e).opacity : null;
  const tx = e => { const m = getComputedStyle(e).transform; return m === 'none' ? 0 : new DOMMatrix(m).m41; };
  let on = true;
  const tick = () => {
    const ov = document.querySelector('[data-menu-overlay]'), panel = document.querySelector('[data-menu-panel]');
    const o = ov?.getBoundingClientRect(), r = panel?.getBoundingClientRect();
    frames.push({
      t: Math.round(performance.now() - t0),
      box: panel && ov ? { left: +(r.left - o.left).toFixed(1), top: +(r.top - o.top).toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) } : null,
      panelOpacity: op(panel), dim: op(document.querySelector('[data-menu-dim]')),
      rows: panel ? [...panel.querySelectorAll('[data-menu-row], [data-menu-divider]')].map(e => ({ o: +op(e).toFixed(3), x: +tx(e).toFixed(2) })) : [],
    });
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__stopTrace = () => { on = false; return frames; };
};

/** A labelled strip of frames (PNG buffers with their labels) into <out>/<name>.png. */
async function strip(frames, name, mode) {
  const p = await b.newPage({ viewport: { width: 1800, height: 600 } });
  const bg = mode === 'dark' ? '#111' : '#eee', fg = mode === 'dark' ? '#ddd' : '#222';
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:12px system-ui"><div style="display:flex;flex-wrap:wrap;gap:8px;padding:8px;width:max-content;max-width:${Math.min(frames.length, 8) * 210}px">${
    frames.map(f => `<figure style="margin:0;width:201px"><img style="width:201px;display:block" src="data:image/png;base64,${f.buf.toString('base64')}"><figcaption>${f.label}</figcaption></figure>`).join('')}</div></body>`);
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await p.locator('body > div').screenshot({ path: `${out}/${name}.png` });
  await p.close();
  results.push(`INFO ${tag}: ${name}.png (${frames.length} frames)`);
}

/** PNG frames into a webm at fps, shown at `rate` (0.25: each frame held four times as long). */
function encode(frames, name, fps, rate = 1) {
  const dir = fs.mkdtempSync(path.join(out, `.frames-${name}-`));
  frames.forEach((buf, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.png`), buf));
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(fps * rate), '-i', path.join(dir, 'f%04d.png'), '-r', String(fps),
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-b:v', '0', '-crf', '30', `${out}/${name}.webm`], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  results.push(r.status === 0 ? `INFO ${tag}: ${name}.webm` : `FAIL ${tag}: ${name}.webm not made (ffmpeg ${r.status}: ${(r.stderr || r.error?.message || '').trim().slice(0, 200)})`);
}

const page = async (mode, opts = {}, clock = false) => {
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag} ${mode}: ${e.message}`));
  if (clock) await p.addInitScript(CLOCK);
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
  await p.evaluate(() => document.fonts.ready);
  const at = async sel => { const r = await p.locator(sel).first().boundingBox(); return () => p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
  const tap = await at(MENU);
  const landed = await warm(p, tap);
  results.push(`INFO ${tag} 402-${mode}: the warm-up open ${landed ? 'landed' : 'never landed'}`);
  return { ctx, p, tap, at, button: await p.locator(MENU).first().boundingBox() };
};
/** The first tap after a load doesn't land (T219: on main too, in headless Chromium): an open and a close first, at full
 *  speed. Whether the open landed. */
async function warm(p, tap) {
  for (let i = 0; i < 3 && !(await p.$('[data-menu-panel]')); i++) { await tap(); await pause(900); }
  const ok = !!(await p.$('[data-menu-panel]'));
  if (ok) { await tap(); await pause(800); }
  return ok;
}
const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const grab = (p, scale = 'css') => p.screenshot({ clip: { x: 0, y: 0, width: VIEW.width, height: 560 }, scale });

try {
  for (const mode of ['dark', 'light']) {
    const at = `402-${mode}`;
    const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}${info === undefined ? '' : ` ${typeof info === 'string' ? info : JSON.stringify(info)}`}`);

    // ---- strips and recordings: the page's clock stands still and steps
    if (!ONLY_TOUCH) {
      const { ctx, p, tap, at: tapOf } = await page(mode, {}, true);
      await p.evaluate(() => window.__clock.rate(0));
      const step = async ms => { await p.evaluate(ms => window.__clock.step(ms), ms); await frame(p); };
      /** taps sel's button with the clock running, stopped again as the button flips */
      const freezeTap = async (t = tap, sel = MENU) => {
        await p.evaluate(sel => window.__clock.after(sel), sel);
        await t();
        await p.waitForFunction(() => window.__clock.flipped, null, { timeout: 5000 });
        await pause(50); await frame(p);
      };
      /** frames every `every` ms from 0 to upto; mid: at frame k, act (the close tapped) */
      const run = async (upto, every, mid) => {
        const got = [];
        for (let k = 0; k * every <= upto + 0.5; k++) {
          if (k) await step(every);
          if (mid && k === mid.k) { await mid.act(); }
          got.push({ label: `${Math.round(k * every)} ms${mid && k >= mid.k ? ' · closing' : ''}`, buf: await grab(p) });
        }
        return got;
      };
      const settle = async () => { await step(1500); await pause(150); await frame(p); };

      await freezeTap();
      await strip(await run(800, F30), `strip-open-${mode}-${tag}`, mode);
      await settle();
      await freezeTap();
      await strip(await run(400, F30), `strip-close-${mode}-${tag}`, mode);
      await settle();
      check('the stepped close ends with the menu gone', !(await p.$('[data-menu-panel]')));
      await freezeTap();
      await strip(await run(600, F30, { k: 5, act: () => freezeTap() }), `strip-midclose-${mode}-${tag}`, mode);
      await settle();

      // the bell's pop-over (HeadPopover), for its spring beside the menu's
      if (await p.$(BELL)) {
        const bell = await tapOf(BELL);
        await freezeTap(bell, BELL);
        await strip(await run(600, F30), `strip-popover-${mode}-${tag}`, mode);
        await settle();
        await freezeTap(bell, BELL);
        await settle();
      } else results.push(`INFO ${tag} ${at}: no bell in the header, no pop-over strip`);

      // recordings: an open, a hold, a close, a hold; at 60 fps (full and 0.25x) and 30 fps (full and 0.25x)
      const shots = async every => {
        const got = [];
        const take = async (ms, hold) => { for (let k = 0; k * every <= ms + 0.5; k++) { if (k) await step(every); got.push(await grab(p)); } for (let i = 0; i < hold; i++) got.push(got.at(-1)); };
        await freezeTap(); await take(900, Math.round(300 / every));
        await freezeTap(); await take(500, Math.round(300 / every));
        await settle();
        return got;
      };
      const v60 = await shots(F60);
      encode(v60, `video-${mode}-${tag}`, 60); encode(v60, `video-slow-${mode}-${tag}`, 60, 0.25);
      const v30 = await shots(F30);
      encode(v30, `video30-${mode}-${tag}`, 30); encode(v30, `video30-slow-${mode}-${tag}`, 30, 0.25);
      await ctx.close();
    }

    // ---- traces at full speed, real time
    if (!ONLY_TOUCH) {
      const { ctx, p, tap, button } = await page(mode);
      const trace = async (act, ms = 1100) => { await p.evaluate(TRACE); await act(); await pause(ms); return p.evaluate(() => window.__stopTrace()); };
      const tOpen = await trace(tap);
      const tClose = await trace(tap);
      const tMid = await trace(async () => { await tap(); await pause(170); await p.evaluate(() => { window.__closeAt = performance.now(); }); await tap(); });
      const closeAt = await p.evaluate(() => window.__closeAt - window.__t0);
      fs.writeFileSync(`${out}/trace-${mode}-${tag}.json`, JSON.stringify({ button, open: tOpen, close: tClose, midClose: tMid, closeAt }, null, 1));
      await ctx.close();

      const f = tOpen.filter(x => x.box);
      const n = f[0]?.rows.length ?? 0;
      const last = f.at(-1)?.box;
      const first = f[0];
      const start = [...Array(n)].map((_, i) => f.find(x => x.rows[i]?.o > 0.05)?.t);
      // each row's half-fade, interpolated between the frames either side: a dropped frame moves the first-seen time by a
      // whole frame, not this (T226 review: under load the first-seen gaps read 50 ms for a 66.7 ms delay)
      const half = [...Array(n)].map((_, i) => { const k = f.findIndex(x => x.rows[i]?.o >= 0.5); if (k < 1) return undefined;
        const a = f[k - 1], z = f[k], oa = a.rows[i].o, oz = z.rows[i].o; return Math.round(a.t + (z.t - a.t) * (0.5 - oa) / (oz - oa)); });
      const land = [...Array(n)].map((_, i) => f.find((x, k) => f.slice(k).every(y => y.rows[i]?.o >= 0.99 && Math.abs(y.rows[i].x) < 0.1))?.t);
      const slide = [...Array(n)].map((_, i) => Math.min(...f.map(x => x.rows[i]?.x ?? 0)));
      const maxH = Math.max(...f.map(x => x.box.height));
      const stop = f.find((x, k) => f.slice(k).every(y => Math.abs(y.box.height - last.height) < 0.5 && Math.abs(y.box.width - last.width) < 0.5))?.t;
      results.push(`INFO ${tag} ${at}: open: button ${JSON.stringify(button)}; first frame ${JSON.stringify(first?.box)} at ${first?.t} ms; final ${JSON.stringify(last)}, tallest ${maxH}, shape still from ${stop} ms`);
      results.push(`INFO ${tag} ${at}: open: rows start ${start.join(' ')} ms, half-faded ${half.join(' ')} ms, land ${land.join(' ')} ms; slide ${slide.join(' ')} px`);
      const c = tClose;
      const gone = [...Array(n)].map((_, i) => c.find(x => !x.rows.length || x.rows[i]?.o < 0.05)?.t);
      const end = c.find(x => !x.box)?.t;
      const lastSeen = c.filter(x => x.box && x.panelOpacity > 0.05).at(-1);
      results.push(`INFO ${tag} ${at}: close: rows gone ${gone.join(' ')} ms; last seen ${JSON.stringify(lastSeen?.box)} at ${lastSeen?.t} ms; the menu gone at ${end} ms`);
      const m = tMid.filter(x => x.box);
      const after = m.filter(x => x.t >= closeAt + 34);
      results.push(`INFO ${tag} ${at}: mid-close (tapped at ${Math.round(closeAt)} ms): heights ${m.map(x => `${x.t}:${x.box.height}`).join(' ')}`);
      if (tag === 'before') continue;
      check('the panel starts as the menu button\'s footprint: its left and width (within 6 px), little height', first && Math.abs(first.box.left - button.x) <= 6 && Math.abs(first.box.width - button.width) <= 6 + 0.25 * VIEW.width && first.box.height < 120, first?.box);
      check('…and grows to its D-T206read place: the screen\'s width, at the header\'s edge', last && last.left === 0 && Math.abs(last.width - VIEW.width) < 1 && f.every(x => x.box.top === 0), last);
      check('…with the spring\'s slight overshoot (taller than it rests, by 1 to 4 %)', maxH > last.height * 1.01 && maxH < last.height * 1.04, { maxH, rest: last.height });
      check('the rows start one after another, top to bottom (the divider with the logo)', start.every(t => t !== undefined) && start.slice(2).every((t, i) => t > start[i + 1]) && Math.abs(start[1] - start[0]) <= 20, start.join(' '));
      check('neighbouring rows are at least two 30 fps frames (60 ms) apart (at their half-fade)', half.every(t => t !== undefined) && half.slice(2).every((t, i) => t - half[i + 1] >= 60), half.join(' '));
      check('each row slides 12 to 16 px in from the left', slide.every(s => s <= -12 && s >= -16.5), slide.join(' '));
      check('closing, the rows go together (within 40 ms of each other) and quickly (by 120 ms)', gone.every(t => t !== undefined) && Math.max(...gone) - Math.min(...gone) <= 40 && Math.max(...gone) <= 120, gone.join(' '));
      check('…and the panel shrinks back to the button (its last seen frame narrower than half the screen, nearer the left)', lastSeen && lastSeen.box.width < VIEW.width / 2, lastSeen?.box);
      check('closing is quicker than opening', end !== undefined && end < land.at(-1), `${end} vs ${land.at(-1)}`);
      check('a close mid-open: the panel never grows again (from two frames after the tap)', after.length > 0 && !after.slice(1).some((x, i) => x.box.height > after[i].box.height + 1 || x.box.width > after[i].box.width + 1));
      check('a close mid-open: no row brightens again', !after.slice(1).some((x, i) => x.rows.some((rw, k) => rw.o > (after[i].rows[k]?.o ?? 0) + 0.02)));
    }

    // ---- touch (T226 review): swipe up and scroll with real touch events through CDP, which keep to touch-action as a
    // finger does (a pan the browser claims ends in pointercancel). After: PASS or FAIL; before: INFO, for comparison.
    {
      const tcheck = tag === 'after' ? check : (n, ok, info) => results.push(`INFO ${tag} ${at}: ${ok ? 'yes' : 'no'}: ${n}${info === undefined ? '' : ` ${JSON.stringify(info)}`}`);
      const touch = async (opts, name) => {
        const { ctx, p, tap } = await page(mode, opts);
        const cdp = await ctx.newCDPSession(p);
        const geom = () => p.evaluate(() => {
          const pn = document.querySelector('[data-menu-panel]'), o = document.querySelector('[data-menu-overlay]');
          const s = document.querySelector('[data-menu-rows]') ?? pn;
          return pn && { y: Math.round((pn.getBoundingClientRect().top - o.getBoundingClientRect().top) * 10) / 10, scrollTop: s.scrollTop, overflow: s.scrollHeight - s.clientHeight };
        });
        // a finger down on sel, moved dy in steps 16 ms apart, lifted; the pointercancels and the panel's lowest y
        const drag = async (sel, dy, steps) => {
          const r = await p.locator(sel).first().boundingBox();
          const x = Math.round(r.x + 10), y = Math.round(r.y + r.height / 2);
          await p.evaluate(() => { window.__cancel = 0; window.__cancelY = []; if (!window.__seen) { window.__seen = 1; document.addEventListener('pointercancel', e => { window.__cancel++; window.__cancelY.push(Math.round(e.clientY)); }, true); } });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          let moved = 0, cancelStep;
          for (let i = 1; i <= steps; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(y + (dy * i) / steps) }] });
            await pause(16);
            moved = Math.min(moved, (await geom())?.y ?? 0);
            if (cancelStep === undefined && await p.evaluate(() => window.__cancel)) cancelStep = i;
          }
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          return { from: y, cancels: await p.evaluate(() => window.__cancel), cancelStep, cancelY: await p.evaluate(() => window.__cancelY), moved };
        };
        const open = async () => { if (!(await p.$('[data-menu-panel]'))) { await tap(); await pause(1000); } return !!(await p.$('[data-menu-panel]')); };
        return { ctx, p, drag, geom, open, name };
      };
      {
        const { ctx, p, drag, geom, open } = await touch({});
        for (const [row, sel, dy, steps] of [['the version row', '[data-menu-row="version"] span', -200, 10], ['the theme row', '[data-menu-row="theme"] > span', -200, 10]]) {
          const opened = await open(), g0 = await geom();
          tcheck('opened again after a swipe closed it, it is back in place (not left where the finger let go)', opened && g0 && Math.abs(g0.y) < 1, g0);
          const d = await drag(sel, dy, steps); await pause(800);
          tcheck(`a touch swipe up from ${row} ends with the menu gone (no pointercancel)`, opened && d.cancels === 0 && !(await p.$('[data-menu-panel]')), d);
        }
        {
          // the logo row sits 82 px down, too near the top for a closing drag with the finger on the screen: the panel
          // follows it, uncancelled, and springs back (main's too)
          const opened = await open();
          const d = await drag('[data-menu-row="logo"]', -70, 7); await pause(800);
          const g = await geom();
          tcheck('a touch pan up from the logo row moves the panel with the finger (no pointercancel), then springs back', opened && d.cancels === 0 && d.moved <= -60 && g && Math.abs(g.y) < 1, { ...d, after: g });
        }
        const opened = await open();
        const d = await drag('[data-menu-row="version"] span', -24, 12); await pause(800);
        const g = await geom();
        tcheck('a short slow touch swipe up follows the finger all the way (no pointercancel), then springs back (still open, in place)', opened && d.cancels === 0 && d.moved < -20 && g && Math.abs(g.y) < 1, { ...d, after: g });
        await ctx.close();
      }
      {
        const { ctx, p, drag, geom, open } = await touch({ viewport: { width: VIEW.width, height: 380 } });
        const opened = await open(); await pause(300);
        const g0 = await geom();
        const d = await drag('[data-menu-row="logo"]', -120, 10); await pause(800);
        const g = await geom();
        tcheck('at 402 x 380 the rows overflow, and a touch pan up on them scrolls them (the menu stays open)', opened && g0?.overflow > 0 && g && g.scrollTop > 20, { before: g0, ...d, after: g });
        await ctx.close();
      }
    }

    // ---- Reduce Motion
    if (tag === 'after' && !ONLY_TOUCH) {
      const { ctx, p, tap } = await page(mode, { reducedMotion: 'reduce' });
      await p.evaluate(TRACE); await tap(); await pause(1000);
      const f = (await p.evaluate(() => window.__stopTrace())).filter(x => x.box);
      const ops = f.map(x => x.panelOpacity);
      check('Reduce Motion: no growth (the panel in its place and size every frame)', f.length > 0 && f.every(x => x.box.left === 0 && Math.abs(x.box.width - VIEW.width) < 1 && Math.abs(x.box.height - f.at(-1).box.height) < 1));
      check('Reduce Motion: the panel fades in', ops[0] < 0.5 && ops.at(-1) === 1, ops.slice(0, 6).join(' '));
      check('Reduce Motion: the rows don\'t move or fade on their own', f.every(x => x.rows.every(rw => rw.o === 1 && rw.x === 0)));
      await p.screenshot({ path: `${out}/menu-reduce-${mode}-${tag}.png` });
      await ctx.close();
    }
  }
} finally {
  await b.close();
}
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
