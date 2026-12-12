#!/usr/bin/env node
// T647's before and after: Your work folds away when it is empty and opens again when an item arrives. Run by
// t647-pc.sh against a fixture server holding the ideas fixture with Your work empty (FIXTURE_STATE); one item is
// fixture/pair.json's look over its decide (POST /__fixture/pair: one slot), and POST /__fixture/reset empties it again.
//   empty-<w>-<theme>-<side>.png      Your work empty: the dashed box (before), nothing (after), Idea view
//   one-<w>-<theme>-<side>.png        one item in Your work (unchanged)
// at 1440×900 dark and light and 402×874 dark (phone, touch), reduced motion for the stills. And on the after only, at
// 1440×900 dark with motion on, everything (framer's clock, CSS and WAAPI) slowed 20× so a frame lands every 40 ms of the
// motion's own time:
//   strip-open/f000.png…            an item arriving: the section opening, the content under it pushed down
//   strip-close/f000.png…           the last item leaving, from the moment the fold starts (after the 1 s hold)
//   strip-reverse/f000.png…         an item arriving mid-fold: it opens again from where it is
// with each frame's numbers in <side>.json: the time, the reveal's phase and height, the grid's top, the chat pane's
// bottom against the window's (the panes keep filling it: no gap, no overflow), and in reduced motion the heights a fold
// goes through (none between open and shut).
//   node e2e/t647-capture.mjs <url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [url, outArg, side] = process.argv.slice(2);
if (!url || !outArg || !side) { console.error('usage: t647-capture.mjs <url> <out> <before|after>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const hook = what => fetch(new URL(`/__fixture/${what}`, url), { method: 'POST', body: '{}' });
const record = {};
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = (w, h, theme, phone, reduce) => b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: theme,
  reducedMotion: reduce ? 'reduce' : 'no-preference', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
const open = async (p, theme) => {
  await p.goto(new URL(`?mode=${theme}&tab=idea`, url).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1500);
};
/** What the top of the page reads: Your work's height and head, the switch's and the grid's tops, the chat's bottom. */
const read = p => p.evaluate(() => {
  const r = e => e?.getBoundingClientRect();
  const rev = document.querySelector('[data-work-reveal]'), sec = document.querySelector('section[aria-label="Your work"]');
  const grid = document.querySelector('main[data-shell]'), chat = document.querySelector('[data-pane="chat"] > .column');
  const pad = grid ? parseFloat(getComputedStyle(grid).paddingBottom) : 0;
  return {
    t: Math.round(performance.now() - (window.__t0 ?? 0)), phase: rev?.dataset.workReveal ?? null,
    work: Math.round((r(rev) ?? r(sec))?.height ?? -1), head: document.querySelector('[data-stack] h2')?.textContent ?? null,
    workInTree: !!sec && !sec.closest('[aria-hidden="true"]') && getComputedStyle(sec).visibility !== 'hidden',
    emptyBox: !!document.querySelector('[data-empty-stack]'),
    switchTop: Math.round(r(document.querySelector('[data-view-switch]'))?.top ?? -1), gridTop: Math.round(r(grid)?.top ?? -1),
    chatBottom: chat ? Math.round(r(chat).bottom) : null, windowBottom: Math.round(innerHeight - pad), cards: document.querySelectorAll('[data-stack-card]').length,
    // the panes' height as measured (--rm-pane-h), and as Shape's paneHeight would make it from where the grid is now
    paneH: grid ? parseFloat(grid.style.getPropertyValue('--rm-pane-h')) : null,
    paneWant: grid ? Math.max(480, Math.floor(innerHeight - (r(grid).top + scrollY) - pad)) : null,
  };
});

try {
  // ---- the stills: empty, then one item ----
  for (const [w, h, theme, phone] of [[1440, 900, 'dark', false], [1440, 900, 'light', false], [402, 874, 'dark', true]]) {
    const tag = `${w}-${theme}`;
    await hook('reset');
    const ctx = await context(w, h, theme, phone, true), p = await ctx.newPage();
    try {
      await open(p, theme);
      record[`empty-${tag}`] = await read(p);
      await p.screenshot({ path: path.join(out, `empty-${tag}-${side}.png`) });
      await hook('pair'); await pause(1500);
      record[`one-${tag}`] = await read(p);
      await p.screenshot({ path: path.join(out, `one-${tag}-${side}.png`) });
      const e = record[`empty-${tag}`], o = record[`one-${tag}`];
      if (side === 'after') {
        check(`${tag}: empty, no head and no box in the tree`, !e.workInTree && !e.emptyBox && e.work === 0, JSON.stringify(e));
        check(`${tag}: one item, Your work open with its card`, o.workInTree && o.cards >= 1 && o.work > 0, JSON.stringify(o));
        if (!phone) check(`${tag}: the panes' height is paneHeight's, empty and with one item`, e.paneH === e.paneWant && o.paneH === o.paneWant, `${e.paneH}/${e.paneWant}, ${o.paneH}/${o.paneWant}`);
      }
      console.log(`saved empty-${tag}-${side}, one-${tag}-${side}`);
    } catch (err) { failed++; console.log(`FAIL ${tag}: ${String(err).split('\n')[0]}`); }
    await ctx.close();
  }

  // ---- the motion strips (after only: before has no motion here) ----
  if (side === 'after') {
    const SLOW = 20, STEP = 40;
    // at 1440×900 (the pictures and the GIF: with an item the panes sit on their 480 px floor, and the page grows) and at
    // 1440×1200 (numbers and frames: the panes never reach the floor, so their bottom edge must stay put throughout)
    for (const H of [900, 1200]) {
    const sub = H === 900 ? '' : `-${H}`;
    const ctx = await context(1440, H, 'dark', false, false), p = await ctx.newPage();
    // framer's clock (performance.now), slowed with the CSS and WAAPI timeline (CDP) by the same factor; __t0 is the
    // moment the reveal last changed phase toward a move, in that slowed time
    await p.addInitScript(() => {
      const real = performance.now.bind(performance);
      let r0 = real(), v0 = r0, rate = 1;
      performance.now = () => v0 + (real() - r0) * rate;
      window.__rate = x => { v0 = performance.now(); r0 = real(); rate = x; };
      new MutationObserver(ms => { for (const m of ms) { const ph = m.target.dataset?.workReveal; if (ph === 'opening' || ph === 'closing') window.__t0 = performance.now(); } })
        .observe(document, { subtree: true, attributes: true, attributeFilter: ['data-work-reveal'] });
    });
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Animation.enable');
    const slow = async on => { await cdp.send('Animation.setPlaybackRate', { playbackRate: on ? 1 / SLOW : 1 }); await p.evaluate(x => window.__rate(x), on ? 1 / SLOW : 1); };
    const clip = { x: 0, y: 0, width: 1440, height: H };
    // frames every STEP ms of the motion's time from the phase's change, until it rests (and one frame past it)
    const strip = async (name, until, trigger) => {
      const dir = path.join(out, `strip-${name}${sub}`); fs.mkdirSync(dir, { recursive: true });
      await p.evaluate(() => { window.__t0 = undefined; });
      await slow(true);
      await trigger();
      await p.waitForFunction(() => window.__t0 !== undefined, null, { timeout: 30_000, polling: 5 });
      const frames = [];
      for (let k = 0, past = 0; k < 40 && past < 2; k++) {
        await p.waitForFunction(t => performance.now() - window.__t0 >= t, k * STEP, { polling: 5 });
        await p.screenshot({ path: path.join(dir, `f${String(k).padStart(3, '0')}.png`), clip });
        const f = await read(p);
        frames.push(f);
        if (f.phase === until) past++;
      }
      await slow(false);
      record[`strip-${name}${sub}`] = frames;
      console.log(`saved strip-${name}${sub}: ${frames.length} frames`);
      return frames;
    };
    try {
      await hook('reset');
      await open(p, 'dark');
      const opened = await strip('open', 'open', () => hook('pair'));
      // the fold starts after the 1 s hold (real time: the hold is setTimeout's, not slowed)
      const closed = await strip('close', 'closed', () => hook('reset'));
      // the measure follows Your work every frame: the panes' height is the one paneHeight gives for where the grid is
      // (within a pixel: it floors a height that is fractional mid-motion); above the floor their bottom edge stays put
      const follows = fs => fs.every(f => Math.abs(f.paneH - f.paneWant) <= 1);
      check(`${H}: open: the panes' height follows Your work every frame`, follows(opened), opened.map(f => `${f.t}:${f.paneH}/${f.paneWant}`).join(' '));
      check(`${H}: close: the panes' height follows Your work every frame`, follows(closed), closed.map(f => `${f.t}:${f.paneH}/${f.paneWant}`).join(' '));
      const rest = closed.at(-1).chatBottom, free = [...opened, ...closed].filter(f => f.paneWant > 480);
      check(`${H}: off the floor, the panes' bottom stays at ${rest}`, free.every(f => Math.abs(f.chatBottom - rest) <= 1), free.map(f => `${f.t}:${f.chatBottom}`).join(' '));
      const steady = (fs, dir) => fs.every((f, i) => i === 0 || dir * (f.work - fs[i - 1].work) >= 0);
      check(`${H}: open: the height only grows`, steady(opened, 1), opened.map(f => f.work).join(' '));
      check(`${H}: close: the height only shrinks`, steady(closed, -1), closed.map(f => f.work).join(' '));
      check(`${H}: the grid moves with Your work (one edge, no gap)`, [...opened, ...closed].every(f => Math.abs(f.gridTop - f.work - (opened[0].gridTop - opened[0].work)) <= 1), [...opened, ...closed].map(f => f.gridTop - f.work).join(' '));
      // reversed mid-fold: an item arriving while it folds opens it again from the height it had reached
      await hook('pair'); await pause(1500);
      const dir = path.join(out, `strip-reverse${sub}`); fs.mkdirSync(dir, { recursive: true });
      await p.evaluate(() => { window.__t0 = undefined; });
      await slow(true);
      await hook('reset');
      await p.waitForFunction(() => window.__t0 !== undefined, null, { timeout: 30_000, polling: 5 });
      const rev = [];
      let k = 0;
      for (; k < 4; k++) { await p.waitForFunction(t => performance.now() - window.__t0 >= t, k * STEP, { polling: 5 }); await p.screenshot({ path: path.join(dir, `f${String(k).padStart(3, '0')}.png`), clip }); rev.push(await read(p)); }
      await hook('pair');
      await p.waitForFunction(() => document.querySelector('[data-work-reveal]')?.dataset.workReveal === 'opening', null, { polling: 5 });
      for (let j = 0, past = 0; j < 30 && past < 2; j++, k++) {
        await p.waitForFunction(t => performance.now() - window.__t0 >= t, j * STEP, { polling: 5 });
        await p.screenshot({ path: path.join(dir, `f${String(k).padStart(3, '0')}.png`), clip });
        const f = await read(p); rev.push(f); if (f.phase === 'open') past++;
      }
      await slow(false);
      record[`strip-reverse${sub}`] = rev;
      const turn = rev.findIndex(f => f.phase !== 'closing');
      check(`${H}: reversed mid-fold: no snap (it opens from the height it had, never under it)`, turn > 0 && rev.slice(turn).every(f => f.work >= rev[turn - 1].work - 2), rev.map(f => `${f.phase}:${f.work}`).join(' '));
    } catch (err) { failed++; console.log(`FAIL strips ${H}: ${String(err).split('\n')[0]}`); }
    await ctx.close();
    }

    // reduced motion: a fold and an open go straight between the two heights (a fade only), sampled each frame
    const rctx = await context(1440, 900, 'dark', false, true), rp = await rctx.newPage();
    try {
      await hook('pair');
      await open(rp, 'dark');
      const heights = async go => {
        await rp.evaluate(() => { window.__h = new Set(); const tick = () => { const r = document.querySelector('[data-work-reveal]'); if (r) window.__h.add(Math.round(r.getBoundingClientRect().height)); window.__hr = requestAnimationFrame(tick); }; tick(); });
        await go(); await pause(2000);
        return rp.evaluate(() => { cancelAnimationFrame(window.__hr); return [...window.__h]; });
      };
      const shut = await heights(() => hook('reset')), opened = await heights(() => hook('pair'));
      record.reduced = { shut, opened };
      check('reduced motion: no height between open and shut', shut.length <= 2 && opened.length <= 2, `fold ${shut.join(',')}; open ${opened.join(',')}`);
    } catch (err) { failed++; console.log(`FAIL reduced: ${String(err).split('\n')[0]}`); }
    await rctx.close();
  }
} finally {
  await b.close();
  fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(record, null, 1));
}
process.exit(failed ? 1 : 0);
