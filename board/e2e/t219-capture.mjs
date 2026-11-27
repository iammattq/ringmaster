#!/usr/bin/env node
// T219: the phone menu's rows wait for the panel to have room, then cascade in (levain's menu rows: contentOut, then
// stagger apart on contentIn, a 4 px drop); closing, they leave together and then the panel lifts; a close mid-open
// turns back from where it is. On the fixture server at 402 x 874 (touch), dark and light, the same script before
// (main) and after:
//   strip-open-<mode>-<tag>, strip-close-<mode>-<tag>, strip-midclose-<mode>-<tag>: frames exactly 40 ms apart (the
//     page's clock stepped; see CLOCK), labelled with their time since the tap (mid-close: since the open's tap, the
//     close tapped at 160 ms);
//   video-<mode>-<tag>.webm: an open and a close at full speed; video-slow-<mode>-<tag>.webm: the same at 0.25x;
//   trace-<mode>-<tag>.json: every frame of an open, a close and a close mid-open, at full speed (real time).
// After only, PASS or FAIL each (from the full-speed traces): the rows start once the panel has room, top to bottom, each
// a stagger apart, and drop a few px; the last lands a cascade after the panel stops; closing, the rows go together
// before the panel moves, and the close is quicker than the open; a close mid-open never jumps (the panel goes back up
// from where it is, no row brightens again, no frame steps further than an open's largest); Reduce Motion fades only.
//   node e2e/t219-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t219-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const VIEW = { width: 402, height: 874 };
const b = await chromium.launch({ executablePath: exe, headless: true });

/** Before the page loads: a clock framer-motion reads (it times every animation from performance.now()) that can run
 *  at a rate (0.25 for the slow video) or stand still and step (0, then step(40) for the strips), and no WAAPI, so
 *  every animation runs on that clock rather than the compositor's. */
const CLOCK = () => {
  const real = performance.now.bind(performance);
  let at = real(), fake = at, rate = 1;
  const now = () => fake + (real() - at) * rate;
  performance.now = now;
  const clock = window.__clock = { rate(r) { fake = now(); at = real(); rate = r; }, step(ms) { fake = now() + ms; at = real(); },
    // a tap lands only with the clock running (the board reads a tap's timing), so a tap runs it at 1 and the rate
    // turns to r in the same task the menu button flips (its aria-expanded), before the motion's first frame
    after(r) {
      const btn = document.querySelector('header button[aria-label="Menu"]'), was = btn.getAttribute('aria-expanded');
      clock.rate(1); clock.flipped = false;
      const o = new MutationObserver(() => { if (btn.getAttribute('aria-expanded') !== was) { clock.rate(r); clock.flipped = true; o.disconnect(); } });
      o.observe(btn, { attributes: true, attributeFilter: ['aria-expanded'] });
    } };
  delete Element.prototype.animate;
};

/** In the page: sample the menu every frame until stopped; returns the frames. */
const TRACE = () => {
  const t0 = performance.now(), frames = [];
  window.__t0 = t0;
  const op = e => e ? +getComputedStyle(e).opacity : null;
  const ty = e => { if (!e) return null; const m = getComputedStyle(e).transform; return m === 'none' ? 0 : new DOMMatrix(m).m42; };
  let on = true;
  const tick = () => {
    const ov = document.querySelector('[data-menu-overlay]'), panel = document.querySelector('[data-menu-panel]');
    frames.push({
      t: Math.round(performance.now() - t0),
      panel: panel && ov ? +(panel.getBoundingClientRect().top - ov.getBoundingClientRect().top).toFixed(1) : null,
      panelOpacity: op(panel), dim: op(document.querySelector('[data-menu-dim]')),
      rows: panel ? [...panel.querySelectorAll('[data-menu-row], [data-menu-divider]')].map(r => ({ o: +op(r).toFixed(3), y: +ty(r).toFixed(2) })) : [],
    });
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__stopTrace = () => { on = false; return frames; };
};

/** A labelled strip of frames (PNG buffers with their times) into <out>/<name>.png. */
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

const page = async (mode, opts = {}) => {
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag} ${mode}: ${e.message}`));
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
  await p.evaluate(() => document.fonts.ready);
  const r = await p.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
  const tap = () => p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  await warm(p, tap);
  return { ctx, p, tap };
};
/** The first tap after a load doesn't land (on main too, in headless Chromium): an open and a close first, at full speed.
 *  Whether the open landed. */
async function warm(p, tap) {
  for (let i = 0; i < 3 && !(await p.$('[data-menu-panel]')); i++) { await tap(); await pause(900); }
  const ok = !!(await p.$('[data-menu-panel]'));
  if (ok) { await tap(); await pause(800); }
  return ok;
}
const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const grab = p => p.screenshot({ clip: { x: 0, y: 0, width: VIEW.width, height: 560 }, scale: 'css' });

try {
  for (const mode of ['dark', 'light']) {
    const at = `402-${mode}`;
    const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}${info === undefined ? '' : ` ${typeof info === 'string' ? info : JSON.stringify(info)}`}`);

    // ---- strips: the page's clock stands still and steps 40 ms a frame
    {
      const { ctx, p, tap } = await page(mode);
      await p.addInitScript(CLOCK); await p.reload({ waitUntil: 'networkidle' }); await pause(2200);
      const step = async ms => { await p.evaluate(ms => window.__clock.step(ms), ms); await frame(p); };
      const offs = [];
      const run = async (from, upto, every = 40, mid) => {
        const got = [];
        for (let t = from; t <= upto; t += every) {
          if (t > from) await step(every);
          if (mid && t === mid.at) { await mid.act(); await frame(p); }
          offs.push(await p.evaluate(() => { const e = document.querySelector('[data-menu-panel]'), o = document.querySelector('[data-menu-overlay]'); return e && o ? Math.round(e.getBoundingClientRect().top - o.getBoundingClientRect().top) : null; }));
          got.push({ label: `${t} ms${mid && t >= mid.at ? ' · closing' : ''}`, buf: await grab(p) });
        }
        return got;
      };
      const freezeTap = async () => {
        await p.evaluate(() => window.__clock.after(0));
        await tap();
        await p.waitForFunction(() => window.__clock.flipped, null, { timeout: 5000 });
        await pause(50); await frame(p);
      };
      results.push(`INFO ${tag} ${at}: the warm-up open ${await warm(p, tap) ? 'landed' : 'never landed'}`);
      await p.evaluate(() => window.__clock.rate(0));
      await freezeTap();
      const open = await run(0, 640);
      const openOffs = offs.splice(0);
      await step(1000); await pause(100); await frame(p);
      await strip(open, `strip-open-${mode}-${tag}`, mode);
      await freezeTap();
      const close = await run(0, 480);
      await step(1000); await pause(300);
      await strip(close, `strip-close-${mode}-${tag}`, mode);
      results.push(`INFO ${tag} ${at}: strip panel offsets, open ${openOffs.join(' ')}; close ${offs.splice(0).join(' ')}`);
      check('the strips\' clock steps the motion (the panel moves between 0 and 40 ms, and is gone after the stepped close)', openOffs[0] !== openOffs[1] && !(await p.$('[data-menu-panel]')), openOffs.slice(0, 3));
      await freezeTap();
      const midclose = await run(0, 600, 40, { at: 160, act: freezeTap });
      await step(1000); await pause(300);
      await strip(midclose, `strip-midclose-${mode}-${tag}`, mode);
      await ctx.close();
    }

    // ---- videos: an open and a close, at full speed and at 0.25x
    for (const slow of [false, true]) {
      const name = `video${slow ? '-slow' : ''}-${mode}-${tag}`;
      const ctx = await b.newContext({ viewport: VIEW, colorScheme: mode, isMobile: true, hasTouch: true, recordVideo: { dir: `${out}/raw-${name}`, size: VIEW } });
      const q = await ctx.newPage();
      if (slow) await q.addInitScript(CLOCK);
      await q.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
      const r = await q.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
      const k = slow ? 4 : 1;
      for (const wait of [900, 700]) {
        if (slow) await q.evaluate(() => window.__clock.after(0.25));
        await q.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(wait * k);
      }
      const file = await q.video().path();
      await ctx.close();
      fs.renameSync(file, `${out}/${name}.webm`); fs.rmSync(`${out}/raw-${name}`, { recursive: true, force: true });
      results.push(`INFO ${tag}: ${name}.webm`);
    }

    // ---- traces at full speed, real time
    {
      const { ctx, p, tap } = await page(mode);
      const trace = async (act, ms = 1000) => { await p.evaluate(TRACE); await act(); await pause(ms); return p.evaluate(() => window.__stopTrace()); };
      const tOpen = await trace(tap);
      const tClose = await trace(tap);
      const tMid = await trace(async () => { await tap(); await pause(150); await p.evaluate(() => { window.__closeAt = performance.now(); }); await tap(); });
      const closeAt = await p.evaluate(() => window.__closeAt - window.__t0);
      fs.writeFileSync(`${out}/trace-${mode}-${tag}.json`, JSON.stringify({ open: tOpen, close: tClose, midClose: tMid }, null, 1));
      await ctx.close();

      const f = tOpen.filter(x => x.panel !== null);
      const n = f[0]?.rows.length ?? 0;
      const stop = f.find((x, i) => Math.abs(x.panel) < 0.5 && f.slice(i).every(y => Math.abs(y.panel) < 0.5))?.t;
      const start = [...Array(n)].map((_, i) => f.find(x => x.rows[i]?.o > 0.05)?.t);
      const land = [...Array(n)].map((_, i) => f.find((x, k) => x.rows[i]?.o >= 0.99 && Math.abs(x.rows[i].y) < 0.1 && f.slice(k).every(y => y.rows[i]?.o >= 0.99))?.t);
      const drop = [...Array(n)].map((_, i) => Math.min(...f.map(x => x.rows[i]?.y ?? 0)));
      const panelAt = t => f.findLast(x => x.t <= t)?.panel;
      results.push(`INFO ${tag} ${at}: open: panel stops at ${stop} ms; rows start ${start.join(' ')} ms (the panel at ${panelAt(start[0])} px when the first does), land ${land.join(' ')} ms; drops ${drop.join(' ')} px`);
      const c = tClose;
      const gone = [...Array(n)].map((_, i) => c.find(x => !x.rows.length || x.rows[i]?.o < 0.05)?.t);
      const lifts = c.find(x => x.panel !== null && x.panel < -1)?.t;
      const end = c.find(x => x.panel === null)?.t;
      results.push(`INFO ${tag} ${at}: close: rows gone ${gone.join(' ')} ms; the panel starts up at ${lifts} ms; the menu gone at ${end} ms`);
      // mid-open: from the close's tap on
      const m = tMid.filter(x => x.panel !== null);
      // from two frames after the close's tap (the tap's own frame may still show the open's last step)
      const after = m.filter(x => x.t >= closeAt + 34);
      // the panel's speed, px per ms, frame to frame: the close mid-open against a whole close's
      const speeds = xs => xs.slice(1).map((x, i) => Math.abs(x.panel - xs[i].panel) / Math.max(1, x.t - xs[i].t));
      const maxClose = Math.max(...speeds(c.filter(x => x.panel !== null)));
      const maxMid = Math.max(...speeds(m.filter(x => x.t >= closeAt)));
      const moves = f.find(x => x.panel > f[0].panel + 1)?.t;
      const down = after.slice(1).some((x, i) => x.panel > after[i].panel + 1);
      const brighten = after.slice(1).some((x, i) => x.rows.some((rw, k) => rw.o > (after[i].rows[k]?.o ?? 0) + 0.02));
      results.push(`INFO ${tag} ${at}: mid-close (tapped at ${Math.round(closeAt)} ms): panel ${m.map(x => `${x.t}:${x.panel}`).join(' ')}`);
      if (tag === 'before') continue;
      check('the panel slides down and stops', stop !== undefined);
      check('the rows wait for room: the first starts about contentOut (60 to 130 ms) after the panel starts down', start[0] - moves >= 60 && start[0] - moves <= 130, { panelMoves: moves, firstRow: start[0] });
      check('the rows start one after another, top to bottom', start.every((t, i) => t !== undefined && (i === 0 || t > start[i - 1])), start.join(' '));
      check('the starts are about a stagger apart (the last 120 to 230 ms after the first)', start.at(-1) - start[0] >= 120 && start.at(-1) - start[0] <= 230, start.at(-1) - start[0]);
      check('each row drops 3 to 5 px into place', drop.every(d => d <= -2.5 && d >= -5), drop.join(' '));
      check('the last row lands a cascade after the panel stops (100 to 260 ms)', land.at(-1) - stop >= 100 && land.at(-1) - stop <= 260, `${land.at(-1)} vs ${stop}`);
      check('closing, the rows go together (within 40 ms of each other)', gone.every(t => t !== undefined) && Math.max(...gone) - Math.min(...gone) <= 40, gone.join(' '));
      check('…before the panel starts up', lifts !== undefined && Math.max(...gone) <= lifts + 20, `${Math.max(...gone)} vs ${lifts}`);
      check('closing is quicker than opening', end !== undefined && end < land.at(-1), `${end} vs ${land.at(-1)}`);
      check('a close mid-open: the panel goes back up from where it is (never further down)', !down && after.length > 0);
      check('a close mid-open: no row brightens again', !brighten);
      check('a close mid-open: the panel never moves faster than a whole close does (no jump)', maxMid <= maxClose * 1.15, { maxMid: +maxMid.toFixed(2), maxClose: +maxClose.toFixed(2) });
    }

    // ---- Reduce Motion
    if (tag === 'after') {
      const { ctx, p, tap } = await page(mode, { reducedMotion: 'reduce' });
      await p.evaluate(TRACE); await tap(); await pause(1000);
      const f = (await p.evaluate(() => window.__stopTrace())).filter(x => x.panel !== null);
      const ops = f.map(x => x.panelOpacity);
      check('Reduce Motion: no slide (the panel in place every frame)', f.length > 0 && f.every(x => Math.abs(x.panel) < 0.5));
      check('Reduce Motion: the panel fades in', ops[0] < 0.5 && ops.at(-1) === 1, ops.slice(0, 6).join(' '));
      check('Reduce Motion: no stagger, no drop (the rows only fade with the panel)', f.every(x => x.rows.every(rw => rw.o === 1 && rw.y === 0)));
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
