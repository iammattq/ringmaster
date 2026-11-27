#!/usr/bin/env node
// T158b (levain v0.10.1's ColumnStrip backstop): part scrolls of the phone's strip left mid-way, on top of
// t157-capture.mjs's swipe, flick and pill. On the sample build, ?project=sample-site (Queued's short column beside In
// progress), at 402 x 874 with touch, dark and light:
//   node e2e/t158b-strip.mjs <dist> <out> [<tag>]
// From Queued (by its pill), each of these, then at rest: scrollLeft against the strip's width (a whole page?) and the
// column's two gutters (equal, the board's px-sm?):
//   - part-140 / part-260: the strip scrolled 140 or 260 px by script, part way, and left (snap on: the browser's snap)
//   - nosnap-140 / nosnap-260: the same with the strip's scroll-snap turned off (as when iOS WebKit drops a pending
//     snap): only levain's backstop can bring it to a page
//   - finger-150 (Chromium only, CDP touch): a slow finger drag of 150 px, held still 400 ms, lifted; and the same with
//     snap off (finger-nosnap-150)
// Captures into <out>: <tag>-<engine>-<mode>-<step>.png. Lines (PASS/FAIL) into <out>/results.txt.
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg, tagArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t158b-strip.mjs <dist> <out> [before|after]'); process.exit(2); }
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
const NOSNAP = '[data-strip] { scroll-snap-type: none !important; }';

/** The strip at rest: where it scrolled, which pill is current, the column's gutters. */
const state = p => p.evaluate(() => {
  const strip = document.querySelector('[data-strip]'), sr = strip.getBoundingClientRect();
  const cur = document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill;
  const box = document.querySelector(`section[data-column="${cur}"]`)?.firstElementChild?.firstElementChild?.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--spacing-sm')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
  return {
    current: cur, scrollLeft: strip.scrollLeft, width: strip.clientWidth, page: strip.scrollLeft / strip.clientWidth, stripTop: Math.round(sr.top),
    column: box && { left: +box.left.toFixed(1), right: +(innerWidth - box.right).toFixed(1) }, sm: pad,
  };
});
const fmt = s => `${s.current} scrollLeft ${s.scrollLeft} (page ${s.page.toFixed(3)} of ${s.width}), gutters ${s.column?.left} | ${s.column?.right} (px-sm ${s.sm})`;
const whole = s => Math.abs(s.page - Math.round(s.page)) < 0.002;
const even = s => !!s.column && Math.abs(s.column.left - s.column.right) <= 1 && Math.abs(s.column.left - s.sm) <= 1;

const browsers = { chromium: await chromium.launch({ executablePath: exe, headless: true }) };
try { browsers.webkit = await webkit.launch({ headless: true }); } catch (e) { lines.push(`NOTE webkit did not launch: ${String(e.message).split('\n')[0]}`); }

try {
  for (const [engine, b] of Object.entries(browsers)) for (const mode of ['dark', 'light']) try {
    const name = `${tag}-${engine}-${mode}`;
    const check = (n, ok, got) => lines.push(`${ok ? 'PASS' : 'FAIL'} ${engine} ${mode}: ${n}${ok || got === undefined ? '' : ' -- ' + got}`);
    const ctx = await b.newContext(PHONE), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    await p.goto(base + `?project=sample-site&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
    const tap = async k => { const r = await p.locator(`[data-pill="${k}"]`).boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
    const snap = async on => p.evaluate(([on, css]) => {
      let st = document.getElementById('t158b-nosnap');
      if (on) st?.remove(); else if (!st) { st = document.createElement('style'); st.id = 't158b-nosnap'; st.textContent = css; document.head.append(st); }
    }, [on, NOSNAP]);
    const rest = async step => {
      await pause(1800);
      const s = await state(p);
      lines.push(`  ${engine} ${mode} ${step}: ${fmt(s)}`);
      check(`${step}: rests on a whole page (${s.page.toFixed(3)})`, whole(s), fmt(s));
      check(`${step}: equal gutters, px-sm (${s.column?.left} | ${s.column?.right})`, even(s), fmt(s));
      await p.screenshot({ path: `${out}/${name}-${step}.png` });
      await snap(true); await tap('Queued'); await pause(1200);
    };
    await tap('Queued'); await pause(1200);

    for (const on of [true, false]) for (const px of [140, 260]) {
      await snap(on);
      await p.evaluate(px => document.querySelector('[data-strip]').scrollBy({ left: px, behavior: 'instant' }), px);
      await rest(`${on ? 'part' : 'nosnap'}-${px}`);
    }
    if (engine === 'chromium') {
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      for (const on of [true, false]) {
        await snap(on);
        const y = (await state(p)).stripTop + 60;
        await touch('touchStart', W - 60, y);
        for (let i = 1; i <= 10; i++) { await touch('touchMove', W - 60 - i * 15, y + 1); await pause(30); }
        await pause(400);
        await touch('touchEnd', 0, 0);
        await rest(`finger-${on ? '' : 'nosnap-'}150`);
      }
    }
    await ctx.close();
  } catch (e) { lines.push(`FAIL ${engine} ${mode}: ${String(e.message).split('\n')[0]}`); }
} finally { for (const b of Object.values(browsers)) await b.close(); server.close(); }
for (const e of errors) lines.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(lines.some(r => r.startsWith('FAIL')) ? 1 : 0);
