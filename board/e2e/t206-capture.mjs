#!/usr/bin/env node
// T206: the phone menu drops from under the header, its rows cascade, the three lines turn to an X. On the fixture
// server at 402 x 874 (touch), dark and light, like for like before (main: levain's Drawer from the left) and after:
//   header-<mode>-<tag>: the header after the logo's slide; icon-<mode>-<tag>: the menu button at rest, close (3x);
//   menu-<mode>-<tag>: the open menu, settled (the before/after pair).
// After only, PASS or FAIL each:
//   the header stays put and on top (its box the same open as closed, the button hit at its middle), the panel starts at
//   its bottom edge, full width, as tall as its rows (the dim shows below it), the rows in order and 44 px or taller;
//   the icon at rest matches main's pixel for pixel (and again after an open and close); open, it's the X;
//   the motion, sampled every frame (a trace): the panel slides down and stops, the rows start top to bottom and the last
//   lands just after the panel stops; closing, they leave bottom first and the whole close is quicker than the open;
//   every close path (the X, a tap on the dim, a row, Escape, a swipe up; a short swipe springs back), focus back on the
//   button each time; Tab stays in the button and the panel;
//   Reduce Motion: no slide, no stagger, the panel fades, the icon swaps at once.
// Frames: strip-open-<mode> and strip-close-<mode> (each frame as fast as the browser takes them, ~50 ms, labelled with
// its time since the tap) and a short video of an open and a close (video-<mode>.webm). Traces into trace-<mode>*.json.
//   node e2e/t206-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t206-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const VIEW = { width: 402, height: 874 };
const b = await chromium.launch({ executablePath: exe, headless: true });

/** In the page: sample the menu every frame until stopped; returns the frames. */
const TRACE = () => {
  const t0 = performance.now(), frames = [];
  const op = e => e ? +getComputedStyle(e).opacity : null;
  const ty = e => { if (!e) return null; const m = getComputedStyle(e).transform; return m === 'none' ? 0 : new DOMMatrix(m).m42; };
  let on = true;
  const tick = () => {
    const ov = document.querySelector('[data-menu-overlay]'), panel = document.querySelector('[data-menu-panel]');
    const icon = document.querySelector('[data-menu-icon]'), lines = icon ? [...icon.querySelectorAll('line')] : [];
    frames.push({
      t: Math.round(performance.now() - t0),
      panel: panel && ov ? +(panel.getBoundingClientRect().top - ov.getBoundingClientRect().top).toFixed(1) : null,
      panelOpacity: op(panel), dim: op(document.querySelector('[data-menu-dim]')),
      rows: panel ? [...panel.querySelectorAll('[data-menu-row], [data-menu-divider]')].map(r => ({ o: +op(r).toFixed(2), y: +ty(r).toFixed(1) })) : [],
      // what's on top just under the header, mid-screen and low (the pill bar sits at the first): the menu's overlay while it's up
      onTop: ov ? [10, 120, 500].every(dy => !!document.elementFromPoint(innerWidth / 2, ov.getBoundingClientRect().top + dy)?.closest('[data-menu-overlay]')) : null,
      icon: icon?.dataset.menuIcon ?? null, mid: lines[0] ? +(+getComputedStyle(lines[0]).opacity).toFixed(2) : null,
      top: lines[1] ? getComputedStyle(lines[1]).transform : null,
      // the top line's turn as its matrix's a (cos θ): 1 at rest, 0.707 at the X's 45°
      topA: lines[1] ? (m => m === 'none' ? 1 : +new DOMMatrix(m).a.toFixed(3))(getComputedStyle(lines[1]).transform) : null,
    });
    if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__stopTrace = () => { on = false; return frames; };
};

/** How many pixels differ between two PNGs (null when their sizes differ), compared on a canvas in `p`. */
const diff = (p, a, c) => p.evaluate(async ([a, c]) => {
  const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + src; });
  const [x, y] = await Promise.all([load(a), load(c)]);
  if (x.width !== y.width || x.height !== y.height) return null;
  const px = img => { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, img.width, img.height).data; };
  const d1 = px(x), d2 = px(y);
  let n = 0;
  for (let i = 0; i < d1.length; i += 4) if (d1[i] !== d2[i] || d1[i + 1] !== d2[i + 1] || d1[i + 2] !== d2[i + 2] || d1[i + 3] !== d2[i + 3]) n++;
  return n;
}, [a.toString('base64'), c.toString('base64')]);

/** A labelled strip of frames (PNG buffers with their times) into <out>/<name>.png. */
async function strip(frames, name, mode) {
  const p = await b.newPage({ viewport: { width: 1600, height: 600 } });
  const bg = mode === 'dark' ? '#111' : '#eee', fg = mode === 'dark' ? '#ddd' : '#222';
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:12px system-ui"><div style="display:flex;flex-wrap:wrap;gap:8px;padding:8px;width:max-content;max-width:${Math.min(frames.length, 8) * 210}px">${
    frames.map(f => `<figure style="margin:0;width:201px"><img style="width:201px;display:block" src="data:image/png;base64,${f.buf.toString('base64')}"><figcaption>${f.t} ms</figcaption></figure>`).join('')}</div></body>`);
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await p.locator('body > div').screenshot({ path: `${out}/${name}.png` });
  await p.close();
  results.push(`INFO ${tag}: ${name}.png (${frames.length} frames, ${frames.map(f => f.t).join(' ')} ms)`);
}

/** Frames of the top of the screen, as fast as they come, for `ms` after `act` starts. */
async function frames(p, act, ms) {
  const t0 = Date.now(), got = [];
  await act();
  while (Date.now() - t0 < ms) got.push({ t: Date.now() - t0, buf: await p.screenshot({ clip: { x: 0, y: 0, width: VIEW.width, height: 560 }, scale: 'css' }) });
  return got;
}

try {
  for (const mode of ['dark', 'light']) {
    const at = `402-${mode}`;
    const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}${info === undefined ? '' : ` ${typeof info === 'string' ? info : JSON.stringify(info)}`}`);
    const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 3, colorScheme: mode, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    const tapAt = (x, y) => p.touchscreen.tap(x, y);
    const tap = async l => { const r = await l.boundingBox(); await tapAt(r.x + r.width / 2, r.y + r.height / 2); };
    const header = p.locator('header').first();
    const button = header.getByRole('button', { name: 'Menu' });
    const dialog = p.getByRole('dialog', { name: 'Menu' });
    const shot = async (target, name) => { await target.screenshot({ path: `${out}/${name}-${tag}.png` }); results.push(`INFO ${tag}: ${name}-${tag}.png`); };
    const iconShot = async () => { const r = await button.boundingBox(); return p.screenshot({ clip: r }); };
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
    await p.evaluate(() => document.fonts.ready);
    await shot(header, `header-${mode}`);
    const rest = await iconShot();
    fs.writeFileSync(`${out}/icon-${mode}-${tag}.png`, rest);
    const closedHeader = await header.boundingBox();
    await tap(button); await pause(900);
    await shot(p, `menu-${mode}`);
    if (tag === 'before') { await ctx.close(); continue; }

    // ---- open, settled
    const g = await p.evaluate(() => {
      const r = e => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, width: b.width, height: b.height }; };
      const h = document.querySelector('header'), panel = document.querySelector('[data-menu-panel]'), btn = h.querySelector('button[aria-label="Menu"]');
      const bb = btn.getBoundingClientRect(), hit = document.elementFromPoint(bb.left + bb.width / 2, bb.top + bb.height / 2);
      const rows = [...panel.querySelectorAll('[data-menu-row], [data-menu-divider]')];
      const below = document.elementFromPoint(innerWidth / 2, innerHeight - 20);
      return {
        header: r(h), panel: r(panel), hitsButton: btn.contains(hit),
        rows: rows.map(e => ({ row: e.dataset.menuRow ?? 'divider', h: e.getBoundingClientRect().height })),
        rowsExtent: rows.at(-1).getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top,
        dimBelow: !!below?.closest('[data-menu-dim]'), focusIn: panel.contains(document.activeElement),
        icon: h.querySelector('[data-menu-icon]')?.dataset.menuIcon, expanded: btn.getAttribute('aria-expanded'),
      };
    });
    check('the header stays put open (same box as closed)', Math.abs(g.header.top - closedHeader.y) < 0.5 && Math.abs(g.header.height - closedHeader.height) < 0.5, { closed: closedHeader, open: g.header });
    check('the header is on top: its button takes a tap at its middle', g.hitsButton);
    check('the panel starts at the header\'s bottom edge, full width', Math.abs(g.panel.top - g.header.bottom) < 1 && g.panel.left === 0 && g.panel.width === VIEW.width, g.panel);
    check('the panel is as tall as its rows (their extent plus its padding, under 64 px more)', g.panel.height - g.rowsExtent > 0 && g.panel.height - g.rowsExtent < 64, { panel: g.panel.height, rows: g.rowsExtent });
    check('the dimmed board shows below it', g.dimBelow);
    check('the rows in order: logo, divider, Work board, Releases, Metrics, Theme, Version', g.rows.map(r => r.row).join() === 'logo,divider,work,releases,metrics,theme,version', g.rows.map(r => r.row).join());
    check('each row 44 px or taller', g.rows.filter(r => r.row !== 'divider').every(r => r.h >= 43.5), g.rows.map(r => Math.round(r.h)).join(' '));
    check('open, the icon is the X and the button says expanded', g.icon === 'x' && g.expanded === 'true');
    check('focus moved into the panel', g.focusIn);
    {
      const seen = [];
      for (let i = 0; i < 9; i++) {
        await p.keyboard.press('Tab');
        seen.push(await p.evaluate(() => { const a = document.activeElement; return a?.closest('[data-menu-panel]') ? a.dataset.menuRow ?? a.getAttribute('aria-label') ?? a.tagName : a?.closest('header') && a.getAttribute('aria-label') === 'Menu' ? 'X' : `outside:${a?.tagName}`; }));
      }
      check('Tab keeps to the button and the panel, wrapping', !seen.some(s => s.startsWith('outside')) && seen.includes('X'), seen.join(' > '));
    }
    await shot(header, `header-open-${mode}`);

    // ---- close paths
    const closed = async (name, how) => {
      await how(); await pause(700);
      const s = await p.evaluate(() => ({ menu: !!document.querySelector('[data-menu-panel]'), focus: document.activeElement?.getAttribute('aria-label') === 'Menu' && !!document.activeElement.closest('header'), icon: document.querySelector('[data-menu-icon]')?.dataset.menuIcon }));
      check(`${name} closes it, focus back on the button, the three lines back`, !s.menu && s.focus && s.icon === 'lines', s);
    };
    const open = async () => { await tap(button); await pause(800); return dialog.isVisible(); };
    await closed('the X', () => tap(button));
    await open(); await closed('a tap on the dim', () => tapAt(VIEW.width / 2, VIEW.height - 40));
    await open(); await closed('Escape', () => p.keyboard.press('Escape'));
    await open(); await closed('a row (Releases)', () => tap(dialog.locator('[data-menu-row="releases"]')));
    check('…on the Releases page', await p.getByRole('button', { name: '← Work board' }).isVisible());
    await open(); await closed('a row (Work board)', () => tap(dialog.locator('[data-menu-row="work"]')));
    { const back = await p.getByRole('button', { name: '← Work board' }).count(), work = await p.locator('section[aria-label="Your work"]').count();
      check('…back on the work board (no ← Work board, Your work showing)', back === 0 && work >= 1, { back, work }); }
    const swipe = async (dy, steps) => {
      const r = await dialog.locator('[data-menu-row="version"] span').first().boundingBox();
      const x = r.x + 10, y = r.y + r.height / 2;
      await p.mouse.move(x, y); await p.mouse.down();
      for (let i = 1; i <= steps; i++) { await p.mouse.move(x, y + (dy * i) / steps); await pause(16); }
      await p.mouse.up();
    };
    await open(); await swipe(-24, 12); await pause(700);
    check('a short slow swipe up springs back (still open, in place)', await dialog.isVisible() && await p.evaluate(() => Math.abs(document.querySelector('[data-menu-panel]').getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom) < 1));
    await closed('a swipe up', () => swipe(-180, 8));

    // ---- the icon at rest, pixel for pixel against main's
    await p.evaluate(() => document.activeElement?.blur()); await pause(100);
    const after = await iconShot();
    const before = fs.existsSync(`${out}/icon-${mode}-before.png`) ? fs.readFileSync(`${out}/icon-${mode}-before.png`) : null;
    if (before) {
      const n0 = await diff(p, before, rest), n1 = await diff(p, before, after);
      check('the three lines at rest match main\'s icon pixel for pixel (on load; after opens and closes)', n0 === 0 && n1 === 0, `differing pixels ${n0}, ${n1}`);
    } else check('main\'s icon to compare against (icon-<mode>-before.png)', false, 'missing: run before first');

    // ---- the motion, traced
    const trace = async act => { await p.evaluate(TRACE); await act(); await pause(1000); return p.evaluate(() => window.__stopTrace()); };
    const tOpen = await trace(() => tap(button));
    const tClose = await trace(() => tap(button));
    fs.writeFileSync(`${out}/trace-${mode}.json`, JSON.stringify({ open: tOpen, close: tClose }, null, 1));
    {
      const f = tOpen.filter(x => x.panel !== null);
      const moved = f.some(x => x.panel < -50);
      const stop = f.find((x, i) => Math.abs(x.panel) < 0.5 && f.slice(i).every(y => Math.abs(y.panel) < 0.5))?.t;
      const n = f[0]?.rows.length ?? 0;
      const start = [...Array(n)].map((_, i) => f.find(x => x.rows[i]?.o > 0.05)?.t);
      const land = [...Array(n)].map((_, i) => f.find((x, k) => x.rows[i]?.o >= 0.99 && Math.abs(x.rows[i].y) < 0.1 && f.slice(k).every(y => y.rows[i]?.o >= 0.99))?.t);
      const drift = Math.min(...f.map(x => x.rows.at(-1)?.y ?? 0));
      const iconDone = tOpen.find(x => x.topA !== null && Math.abs(x.topA - Math.SQRT1_2) < 0.01)?.t;
      results.push(`INFO ${tag} ${at}: open: panel stops at ${stop} ms; rows start ${start.join(' ')} ms, land ${land.join(' ')} ms; the last row drifts from ${drift} px; the X done at ${iconDone} ms`);
      check('the panel slides down from under the header and stops', moved && stop !== undefined);
      check('the rows start one after another, top to bottom', start.every((t, i) => t !== undefined && (i === 0 || t > start[i - 1])), start.join(' '));
      check('each row drifts down a few px', drift < -2 && drift >= -10, `${drift} px`);
      check('the last row lands just after the panel stops (0 to 120 ms)', land.at(-1) - stop >= 0 && land.at(-1) - stop <= 120, `${land.at(-1)} vs ${stop}`);
      check('the X lands with the panel (within 60 ms)', iconDone !== undefined && Math.abs(iconDone - stop) <= 60, `${iconDone} vs ${stop}`);
      const c = tClose;
      const gone = [...Array(n)].map((_, i) => c.find(x => !x.rows.length || x.rows[i]?.o < 0.05)?.t);
      const end = c.find(x => x.panel === null)?.t;
      results.push(`INFO ${tag} ${at}: close: rows gone ${gone.join(' ')} ms; the menu gone at ${end} ms`);
      check('closing, the rows leave bottom first', gone.every((t, i) => t !== undefined && (i === 0 || t <= gone[i - 1])), gone.join(' '));
      check('closing is quicker than opening', end !== undefined && end < land.at(-1), `${end} vs ${land.at(-1)}`);
      const under = [...tOpen, ...tClose].filter(x => x.onTop === false).map(x => x.t);
      check('the panel and its dim stay above the pill bar every frame of the open and the close', under.length === 0 && tClose.some(x => x.onTop), under.join(' '));
      check('closed, the three lines are back at rest', c.at(-1).icon === 'lines' && c.at(-1).mid === 1 && c.at(-1).topA === 1 && /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(c.at(-1).top));
    }

    // ---- frames: an open and a close
    await strip(await frames(p, () => tap(button), 650), `strip-open-${mode}`, mode); await pause(300);
    await strip(await frames(p, () => tap(button), 500), `strip-close-${mode}`, mode); await pause(300);
    await ctx.close();

    // ---- a short video of an open and a close
    {
      const v = await b.newContext({ viewport: VIEW, colorScheme: mode, isMobile: true, hasTouch: true, recordVideo: { dir: `${out}/raw-video-${mode}`, size: VIEW } });
      const q = await v.newPage();
      await q.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
      const r = await q.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
      await q.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(1200);
      await q.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(900);
      const file = await q.video().path();
      await v.close();
      fs.renameSync(file, `${out}/video-${mode}.webm`); fs.rmSync(`${out}/raw-video-${mode}`, { recursive: true, force: true });
      results.push(`INFO ${tag}: video-${mode}.webm`);
    }

    // ---- Reduce Motion
    {
      const rc = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      const q = await rc.newPage();
      q.on('pageerror', e => errors.push(`${tag} ${at} reduce: ${e.message}`));
      await q.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2200);
      const r = await q.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
      await q.evaluate(TRACE);
      await q.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(1000);
      const f = (await q.evaluate(() => window.__stopTrace())).filter(x => x.panel !== null);
      const ops = f.map(x => x.panelOpacity);
      const firstIcon = f[0];
      check('Reduce Motion: no slide (the panel in place every frame)', f.length > 0 && f.every(x => Math.abs(x.panel) < 0.5));
      check('Reduce Motion: the panel fades in', ops[0] < 0.5 && ops.at(-1) === 1, ops.slice(0, 6).join(' '));
      check('Reduce Motion: no stagger or drift (the rows move and fade with the panel only)', f.every(x => x.rows.every(rw => rw.o === 1 && rw.y === 0)));
      check('Reduce Motion: the icon swaps at once', firstIcon?.icon === 'x' && firstIcon.mid === 0 && Math.abs(firstIcon.topA - Math.SQRT1_2) < 0.01, firstIcon);
      await q.screenshot({ path: `${out}/menu-reduce-${mode}-${tag}.png` });
      await q.keyboard.press('Escape'); await pause(600);
      check('Reduce Motion: Escape closes it, focus on the button', await q.evaluate(() => !document.querySelector('[data-menu-panel]') && document.activeElement?.getAttribute('aria-label') === 'Menu'));
      await rc.close();
    }
  }
} finally {
  await b.close();
}
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
