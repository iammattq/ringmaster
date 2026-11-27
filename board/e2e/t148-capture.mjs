#!/usr/bin/env node
// T148 (the PM strip's icons: a loop plainly visible on the newest line, a colour per kind; Restart's burst thinner): the
// same board state before (main) and after, in two sample builds on one held clock. Run by t148-pc.sh:
//   node e2e/t148-capture.mjs <before dist> <after dist> <out>
// Parts (T148_ONLY, comma-separated, default all):
// - probe: does the newest line's icon loop at all, in Chromium and in WebKit (iOS Safari's engine), phone 402, before and
//   after: its computed animation-name, its getAnimations(), and its transform sampled each frame for 7 s (poses, the
//   largest move, the longest still spell; WebKit's getBoundingClientRect leaves an svg's own transform out, so its box
//   reads 0 px there), then the newest line's pixels with a pose forced on (rotated, squashed, the blink paused at its
//   peak) against at rest: a transform on the svg draws in both. <out>/probe.txt.
// - shots: the strip at 402 (In progress's pill tapped) and 1440, dark and light, before and after, side by side
//   (shots-<shape>-<mode>-side.png; the shots reduce motion, so the icons are at rest).
// - motion: a frame sheet per mode and build (motion-<mode>-<build>.png): one row per kind, the newest line made that kind
//   (its data-kind and its icon swapped, lucide's own markup), its loop paused and stepped through its move.
// - burst: Restart PM offered (?pm=red), its rays held at their fullest, zoomed, before beside after (burst-<mode>-side.png).
// - designer: T148_DESIGNER (a PNG path): the designer's phone screenshot beside the after build's phone 402 dark
//   (designer-side.png).
import { chromium, webkit } from 'playwright-core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Dot, Eye, GitMerge, Hourglass, Play, Reply, Tag, Undo2 } from 'lucide-react';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t148-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const only = (process.env.T148_ONLY ?? '').split(',').filter(Boolean), part = n => !only.length || only.includes(n);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
async function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const builds = { before: await serve(beforeDist), after: await serve(afterDist) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const cr = await chromium.launch({ executablePath: exe, headless: true });
const PHONE = { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

/** A page on a build, In progress showing (the phone taps its pill). */
async function open(browser, build, opts, query, tag) {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.goto(builds[build].url + '?' + query, { waitUntil: 'networkidle' }); await pause(1200);
  if (opts.hasTouch) { const r = await p.locator('[data-pill="In progress"]').first().boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(800); }
  return { ctx, p };
}

/** Before and after side by side, labelled, on the mode's ground: one PNG. */
async function sideBySide(beforeFile, afterFile, file, mode, width) {
  const p = await cr.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  const w = width ? ` style="width:${width}px"` : '';
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 28px system-ui"><div id="w" style="display:flex;gap:40px;padding:24px;align-items:flex-start;width:max-content">
    <figure style="margin:0"><figcaption style="margin-bottom:12px">Before (main)</figcaption><img${w} src="${img(beforeFile)}"></figure>
    <figure style="margin:0"><figcaption style="margin-bottom:12px">After (T148)</figcaption><img${w} src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  if (part('probe')) {
    const wk = await webkit.launch({ headless: true });
    const rows = [];
    for (const [engine, browser] of [['chromium', cr], ['webkit', wk]]) {
      for (const build of ['before', 'after']) {
        const tag = `${engine} ${build}`;
        try {
          const { ctx, p } = await open(browser, build, PHONE, 'mode=dark&pm=working', tag);
          const r = await p.evaluate(() => new Promise(done => {
            const icons = [...document.querySelectorAll('[data-pm-log] .pm-lines > li .pm-kind > svg')], ic = icons.at(-1);
            if (!ic) return done(null);
            const cs = getComputedStyle(ic), anims = ic.getAnimations().map(a => `${a.animationName ?? a.id} ${a.playState} t=${Math.round(a.currentTime)}`);
            const info = { kind: ic.closest('li').dataset.kind, name: cs.animationName, duration: cs.animationDuration, delay: cs.animationDelay, anims,
              reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, colour: cs.color, older: icons.slice(0, -1).map(i => i.getAnimations().length) };
            // the move as the eye sees it: the icon's box each frame (a transform on the svg moves its box)
            const rows = [], t0 = performance.now();
            const tick = () => { const n = performance.now() - t0, b = ic.getBoundingClientRect(), t = getComputedStyle(ic).transform;
              rows.push([n, t, b.x, b.y, b.width, b.height, +getComputedStyle(ic).opacity]); if (n < 7000) requestAnimationFrame(tick); else done({ ...info, rows }); };
            requestAnimationFrame(tick);
          }));
          await ctx.close();
          if (!r) { rows.push(`${tag}: no icon`); continue; }
          const [, , x0, y0, w0, h0] = r.rows[0];
          const poses = new Set(r.rows.map(x => x[1])).size;
          const move = Math.max(...r.rows.map(([, , x, y, w, h]) => Math.max(Math.abs(x - x0), Math.abs(y - y0), Math.abs(w - w0), Math.abs(h - h0))));
          let still = 0, best = 0, first = null;
          for (let i = 1; i < r.rows.length; i++) { const [n, t] = r.rows[i], [m, u] = r.rows[i - 1]; if (t === u) { still += n - m; best = Math.max(best, still); } else { still = 0; first ??= Math.round(n); } }
          rows.push(`${tag}: newest ${r.kind}, animation-name "${r.name}" ${r.duration} delay ${r.delay}; getAnimations [${r.anims.join('; ')}]; older lines' animations ${r.older.join(',')}; reduce ${r.reduce}; colour ${r.colour}\n` +
            `  7 s sampled (${r.rows.length} frames): ${poses} poses, the box moved up to ${move.toFixed(2)} px, first move at ${first ?? '-'} ms, longest still ${Math.round(best)} ms, opacity ${Math.min(...r.rows.map(x => x[6]))}..1`);
          results.push(`PASS probe ${tag}`);
        } catch (e) { results.push(`FAIL probe ${tag}: ${String(e.message).split('\n')[0]}`); }
      }
    }
    // does a transform on the icon's svg draw at all? The newest line's pixels with a pose forced on, against at rest
    for (const [engine, browser] of [['chromium', cr], ['webkit', wk]]) {
      const { ctx, p } = await open(browser, 'before', PHONE, 'mode=dark&pm=working', `${engine} pose`);
      const li = p.locator('[data-pm-log] .pm-lines > li').last();
      const shot = async css => { await p.evaluate(css => { let s = document.getElementById('t148'); if (!s) { s = document.createElement('style'); s.id = 't148'; document.head.append(s); } s.textContent = css; }, css); await pause(150); return li.screenshot(); };
      const rest = await shot('.rmb .pm-kind, .rmb .pm-kind > svg { animation: none !important; }');
      const diff = (a, b) => { let n = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++; return n + Math.abs(a.length - b.length); };
      const base = '.rmb .pm-kind, .rmb .pm-kind > svg { animation: none !important; } ';
      for (const [name, css] of [
        ['svg rotate, fill-box', '.rmb .pm-lines li:last-child .pm-kind > svg { transform: rotate(45deg) !important; }'],
        ['svg rotate, view-box', '.rmb .pm-lines li:last-child .pm-kind > svg { transform-box: view-box !important; transform: rotate(45deg) !important; }'],
        ['svg scaleY .1, fill-box', '.rmb .pm-lines li:last-child .pm-kind > svg { transform: scaleY(0.1) !important; }'],
        ['span rotate', '.rmb .pm-lines li:last-child .pm-kind { transform: rotate(45deg) !important; }'],
        ['span scaleY .1', '.rmb .pm-lines li:last-child .pm-kind { transform: scaleY(0.1) !important; }'],
        ['svg blink paused at its peak', null],
      ]) {
        let img;
        if (css) img = await shot(base + css);
        else {
          await shot('');
          await p.evaluate(() => { const a = document.querySelector('[data-pm-log] .pm-lines > li:last-child .pm-kind > svg').getAnimations()[0]; a.pause(); a.currentTime = 600 + 96; });
          await pause(150); img = await li.screenshot();
        }
        rows.push(`${engine} pose ${name}: ${diff(rest, img)} bytes differ from at rest`);
      }
      await ctx.close();
    }
    await wk.close();
    fs.writeFileSync(`${out}/probe.txt`, rows.join('\n') + '\n');
    console.log(rows.join('\n'));
  }

  // the strip, before and after, at rest (reduced motion), at 402 and 1440, dark and light; the phone's screen too
  const shapes = [['phone402', PHONE], ['desktop1440', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }]];
  if (part('shots')) for (const [label, opts] of shapes) for (const mode of ['dark', 'light']) {
    const tag = `${label}-${mode}`;
    try {
      const files = {};
      for (const build of ['before', 'after']) {
        const { ctx, p } = await open(cr, build, { ...opts, reducedMotion: 'reduce' }, `mode=${mode}&pm=red`, tag);
        await p.mouse.move(0, 0); await pause(300);
        files[build] = `${out}/strip-${tag}-${build}.png`;
        await p.locator('[data-pm-log]').first().screenshot({ path: files[build] });
        if (opts.hasTouch) { await p.locator('[data-pm-log]').first().scrollIntoViewIfNeeded(); await p.screenshot({ path: `${out}/screen-${tag}-${build}.png` }); }
        await ctx.close();
      }
      await sideBySide(files.before, files.after, `${out}/strip-${tag}-side.png`, mode);
      if (opts.hasTouch) await sideBySide(`${out}/screen-${tag}-before.png`, `${out}/screen-${tag}-after.png`, `${out}/screen-${tag}-side.png`, mode, 600);
      results.push(`PASS shots ${tag}: strip-${tag}-side.png`);
    } catch (e) { results.push(`FAIL shots ${tag}: ${String(e.message).split('\n')[0]}`); }
  }
  if (part('designer') && process.env.T148_DESIGNER) {
    try {
      const { ctx, p } = await open(cr, 'after', PHONE, 'mode=dark&pm=red', 'designer');
      await p.locator('[data-pm-log]').first().scrollIntoViewIfNeeded(); await pause(300);
      await p.screenshot({ path: `${out}/designer-after.png` }); await ctx.close();
      await sideBySide(path.resolve(process.env.T148_DESIGNER), `${out}/designer-after.png`, `${out}/designer-side.png`, 'dark', 600);
      results.push('PASS designer: designer-side.png (left: the designer\'s phone, main)');
    } catch (e) { results.push(`FAIL designer: ${String(e.message).split('\n')[0]}`); }
  }

  // the newest line's loop per kind, frame by frame: the newest line made each kind in turn (its data-kind and lucide's
  // own icon), its loop paused at each time, the icon and its neighbourhood cropped. Before: T137's move, 600 ms in; after: from 0
  const ICONS = { reviewing: Eye, waiting: Hourglass, back: Undo2, answered: Reply, started: Play, merged: GitMerge, released: Tag, other: Dot };
  const markup = Object.fromEntries(Object.entries(ICONS).map(([k, I]) => [k, renderToStaticMarkup(createElement(I, { size: 14, 'aria-hidden': true }))]));
  const TIMES = { before: Array.from({ length: 13 }, (_, i) => 600 + i * 64), after: Array.from({ length: 13 }, (_, i) => i * 60) };
  if (part('motion')) for (const mode of ['dark', 'light']) for (const build of ['before', 'after']) {
    const tag = `motion-${mode}-${build}`;
    try {
      const { ctx, p } = await open(cr, build, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 4 }, `mode=${mode}&pm=working`, tag);
      await p.mouse.move(0, 0);
      const rows = [];
      for (const [kind, svg] of Object.entries(markup)) {
        await p.evaluate(([kind, svg]) => { const li = document.querySelector('[data-pm-log] .pm-lines > li:last-child'); li.dataset.kind = kind; li.querySelector('.pm-kind').innerHTML = svg; }, [kind, svg]);
        await pause(250);
        const r = await p.locator('[data-pm-log] .pm-lines > li:last-child .pm-kind').boundingBox();
        const clip = { x: r.x - 8, y: r.y - 4, width: r.width + 12, height: r.height + 8 };   // short of the words (6 px off)
        const cells = [];
        for (const t of TIMES[build]) {
          await p.evaluate(t => { for (const a of document.querySelector('[data-pm-log] .pm-lines > li:last-child .pm-kind > svg').getAnimations()) { a.pause(); a.currentTime = t; } }, t);
          cells.push([t, (await p.screenshot({ clip })).toString('base64')]);
        }
        rows.push([kind, cells]);
      }
      await ctx.close();
      const s = await cr.newPage({ viewport: { width: 400, height: 300 } });
      const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
      await s.setContent(`<body style="margin:0;background:${bg};color:${fg};font:500 14px system-ui"><table id="w" style="border-spacing:10px 6px;padding:12px">
        <caption style="text-align:left;font-weight:600;font-size:16px;padding:4px 10px">${build === 'before' ? 'Before (main): the newest line\'s loop, 4.8 s, its move from 600 ms' : 'After (T148): the newest line\'s loop, 3 s, its move from 0 ms'}, ${mode}</caption>
        <tr><td></td>${TIMES[build].map(t => `<td style="text-align:center">${t} ms</td>`).join('')}</tr>
        ${rows.map(([k, cells]) => `<tr><td>${k}</td>${cells.map(([, d]) => `<td><img style="width:90px" src="data:image/png;base64,${d}"></td>`).join('')}</tr>`).join('')}</table></body>`);
      await s.waitForFunction(() => [...document.images].every(i => i.complete));
      await s.locator('#w').screenshot({ path: `${out}/${tag}.png` }); await s.close();
      results.push(`PASS ${tag}: ${tag}.png`);
    } catch (e) { results.push(`FAIL ${tag}: ${String(e.message).split('\n')[0]}`); }
  }

  // Restart's burst at its fullest (the rays drawn, fully opaque: 27% of the loop in both builds), zoomed, before beside after
  if (part('burst')) for (const mode of ['dark', 'light']) {
    try {
      const files = {};
      for (const build of ['before', 'after']) {
        const { ctx, p } = await open(cr, build, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 4 }, `mode=${mode}&pm=red`, `burst ${mode}`);
        await p.mouse.move(0, 0);
        await p.evaluate(() => { const b = document.querySelector('[data-pm-head] .pm-restart-icon[data-offered]'); for (const a of b.getAnimations({ subtree: true })) { a.pause(); a.currentTime = 4800 * 0.27; } });
        await pause(200);
        const r = await p.locator('[data-pm-head] .pm-restart-turn').boundingBox();
        files[build] = `${out}/burst-${mode}-${build}.png`;
        await p.screenshot({ path: files[build], clip: { x: r.x + r.width / 2 - 20, y: r.y + r.height / 2 - 20, width: 40, height: 40 } });
        await ctx.close();
      }
      await sideBySide(files.before, files.after, `${out}/burst-${mode}-side.png`, mode, 480);
      results.push(`PASS burst ${mode}: burst-${mode}-side.png`);
    } catch (e) { results.push(`FAIL burst ${mode}: ${String(e.message).split('\n')[0]}`); }
  }
} finally { await cr.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
