#!/usr/bin/env node
// T157: the phone's column strip, swiped anywhere and resting in the middle. On the sample build, ?project=sample-site
// (Queued 1 card, a short column, beside In progress's 3 workers), at 402 x 874 with touch, dark and light:
//   node e2e/t157-capture.mjs <dist> <out> [<tag>]
// <tag> (before|after) names the captures. Chromium drives the touch through CDP (Input.dispatchTouchEvent), which
// scrolls the strip as a finger does; WebKit (iOS Safari's engine) has no scripted touch scroll in Playwright, so there
// it's a pill tap and a horizontal wheel, resting positions only. Each run, per engine and mode:
//   - empty: the point 60 px under the short Queued column (inside the screen): which element is there (in the strip
//     or not), and a slow touch swipe there: does the column change
//   - swipe / flick / pill: Queued -> In progress by a slow swipe on the column, back by a fast flick, then a pill tap;
//     after each, at rest: scrollLeft against the strip's width (a whole page?) and the column's two gutters
//     (its box's left and the screen's right minus its right): equal, and the board's px-sm?
//   - the page: no empty scroll below a short column (the document no taller than the screen when the column is short)
// Captures into <out>: <tag>-<engine>-<mode>-<step>.png. Lines (and PASS/FAIL checks) into <out>/results.txt.
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg, tagArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t157-capture.mjs <dist> <out> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tag = tagArg ?? 'after';
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = path.resolve(dist);
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const lines = [], errors = [];
const W = 402, H = 874;
const PHONE = { viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

/** The strip at rest: where it scrolled, which pill is current, the column's box and gutters, the page's height. */
const state = p => p.evaluate(() => {
  const strip = document.querySelector('[data-strip]'), sr = strip.getBoundingClientRect();
  const cur = document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill;
  const sec = document.querySelector(`section[data-column="${cur}"]`);
  const box = sec?.firstElementChild?.firstElementChild?.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--spacing-sm')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
  return {
    current: cur, scrollLeft: strip.scrollLeft, width: strip.clientWidth, page: strip.scrollLeft / strip.clientWidth,
    stripTop: Math.round(sr.top), stripBottom: Math.round(sr.bottom), stripHeight: Math.round(sr.height),
    column: box && { left: +box.left.toFixed(1), right: +(innerWidth - box.right).toFixed(1), bottom: Math.round(box.bottom) },
    sm: pad, docHeight: document.scrollingElement.scrollHeight, inner: innerHeight, scrollY: scrollY, scrollX: scrollX,
  };
});
const fmt = s => `${s.current} scrollLeft ${s.scrollLeft} (page ${s.page.toFixed(3)} of ${s.width}), gutters ${s.column?.left} | ${s.column?.right} (px-sm ${s.sm}), strip ${s.stripTop}..${s.stripBottom}, page ${s.docHeight} of ${s.inner} (scrollY ${s.scrollY})`;
const whole = s => Math.abs(s.page - Math.round(s.page)) < 0.002;
const even = s => !!s.column && Math.abs(s.column.left - s.column.right) <= 1 && Math.abs(s.column.left - s.sm) <= 1;

const browsers = { chromium: await chromium.launch({ executablePath: exe, headless: true }) };
try { browsers.webkit = await webkit.launch({ headless: true }); } catch (e) { lines.push(`NOTE webkit did not launch: ${String(e.message).split('\n')[0]}`); }

try {
  for (const [engine, b] of Object.entries(browsers)) for (const mode of ['dark', 'light']) try {
    const name = `${tag}-${engine}-${mode}`;
    const check = (n, ok, got) => lines.push(`${ok ? 'PASS' : 'FAIL'} ${engine} ${mode}: ${n}${ok || got === undefined ? '' : ' -- ' + got}`);
    const note = (n) => lines.push(`  ${engine} ${mode}: ${n}`);
    const ctx = await b.newContext(PHONE), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    await p.goto(base + `?project=sample-site&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
    const pill = k => p.locator(`[data-pill="${k}"]`);
    const tap = async l => { const r = await l.boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };

    await tap(pill('Queued')); await pause(1200);
    let s = await state(p);
    note(`Queued by its pill: ${fmt(s)}`);
    await p.screenshot({ path: `${out}/${name}-queued.png` });

    // the space under the short column
    const y = Math.min(H - 20, s.column.bottom + 60);
    const under = await p.evaluate(y => { const e = document.elementFromPoint(201, y); return { tag: e?.tagName, inStrip: !!e?.closest('[data-strip]'), cls: e?.className?.toString().slice(0, 60) }; }, y);
    note(`at (201, ${y}), under Queued: ${under.tag}.${under.cls} (in the strip: ${under.inStrip})`);
    check(`the space under the short Queued column is the strip's (y ${y}, strip to ${s.stripBottom})`, under.inStrip, JSON.stringify(under));
    check(`no empty scroll below the short column (page ${s.docHeight}, screen ${s.inner})`, s.docHeight <= s.inner + 1, `${s.docHeight}`);

    if (engine === 'chromium') {
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      // a drag right to left (dir -1) or left to right (+1): `steps` moves of `px`, `gap` ms apart, then lift
      const drag = async (x0, y0, dir, steps, px, gap) => {
        await touch('touchStart', x0, y0);
        for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + dir * i * px, y0 + 1); await pause(gap); }
        await touch('touchEnd', 0, 0);
      };
      // a slow swipe on the empty space under Queued
      await drag(W - 60, y, -1, 12, 22, 24); await pause(1500);
      s = await state(p);
      note(`slow swipe on the space under Queued: ${fmt(s)}`);
      check('a swipe on the space under the short column changes the column', s.current === 'In progress', s.current);
      await p.screenshot({ path: `${out}/${name}-empty-swipe.png` });
      if (s.current !== 'Queued') { await tap(pill('Queued')); await pause(1200); }

      // a slow swipe on the column: Queued -> In progress, the scroll position each frame
      s = await state(p);
      const trace = p.evaluate(() => new Promise(done => { const el = document.querySelector('[data-strip]'), t0 = performance.now(), rows = [];
        const f = () => { rows.push([Math.round(performance.now() - t0), Math.round(el.scrollLeft), Math.round(el.getBoundingClientRect().height)]); if (performance.now() - t0 < 1800) requestAnimationFrame(f); else done(rows); }; requestAnimationFrame(f); }));
      await drag(W - 60, s.stripTop + 60, -1, 12, 20, 30);
      const rows = await trace; await pause(300);
      s = await state(p);
      note(`slow swipe on Queued: ${fmt(s)}`);
      note(`  scrollLeft, strip height by frame: ${rows.filter((_, i) => i % 3 === 0).map(r => `${r[0]}:${r[1]}/${r[2]}`).join(' ')}`);
      check(`after a slow swipe, In progress rests on a whole page (${s.page.toFixed(3)})`, s.current === 'In progress' && whole(s), fmt(s));
      check(`after a slow swipe, equal gutters, px-sm (${s.column?.left} | ${s.column?.right})`, even(s), fmt(s));
      await p.screenshot({ path: `${out}/${name}-swipe.png` });

      // a fast flick back: three 50 px moves, 8 ms apart
      await drag(60, s.stripTop + 60, +1, 3, 50, 8); await pause(1800);
      s = await state(p);
      note(`fast flick to Queued: ${fmt(s)}`);
      check(`after a flick, Queued rests on a whole page (${s.page.toFixed(3)})`, s.current === 'Queued' && whole(s), fmt(s));
      check(`after a flick, equal gutters, px-sm (${s.column?.left} | ${s.column?.right})`, even(s), fmt(s));
      await p.screenshot({ path: `${out}/${name}-flick.png` });
    } else {
      // WebKit: no scripted touch scroll nor wheel in mobile WebKit; the strip is scrolled 260 px by script, part way,
      // and left for its snap to settle
      await p.evaluate(() => document.querySelector('[data-strip]').scrollBy({ left: 260, behavior: 'instant' })); await pause(1500);
      s = await state(p);
      note(`scrolled 260 px by script from Queued: ${fmt(s)}`);
      check(`after a part scroll, rests on a whole page (${s.page.toFixed(3)})`, whole(s), fmt(s));
      check(`after a part scroll, equal gutters, px-sm (${s.column?.left} | ${s.column?.right})`, even(s), fmt(s));
      await p.screenshot({ path: `${out}/${name}-scrolled.png` });
    }

    // a pill tap: In progress
    await tap(pill('In progress')); await pause(1500);
    s = await state(p);
    note(`In progress by its pill: ${fmt(s)}`);
    check(`after a pill tap, In progress rests on a whole page (${s.page.toFixed(3)})`, s.current === 'In progress' && whole(s), fmt(s));
    check(`after a pill tap, equal gutters, px-sm (${s.column?.left} | ${s.column?.right})`, even(s), fmt(s));
    await p.screenshot({ path: `${out}/${name}-pill.png` });
    await ctx.close();
  } catch (e) { lines.push(`FAIL ${engine} ${mode}: ${String(e.message).split('\n')[0]}`); }
} finally { for (const b of Object.values(browsers)) await b.close(); server.close(); }
for (const e of errors) lines.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(lines.some(r => r.startsWith('FAIL')) ? 1 : 0);
