#!/usr/bin/env node
// T217: a look's pair slides only when the two overlap; otherwise side by side (stacked on the phone). The slider's
// labels sit below the image. The same script makes the before (main's page) and the after:
//   node e2e/t217-capture.mjs <out> <dist> [before|after]
// Two looks, each opened from its first thumbnail as the Home Screen app (navigator.standalone, so the board's viewer
// opens at 1440 too), at 402 x 874 (an iPhone's user agent, touch) and 1440 x 900, light and dark:
//   - L7: a matching pair (fixture target.jpg and screenshot.jpg, both 1200 x 750): the slider, its labels below the image;
//   - L91: L-T208's mismatched pair (Target: main's whole board on the phone, 1206 x 2622; This build: the wipe's strip
//     of frames, 2082 x 918, from T208's report): side by side at 1440, stacked at 402, each label above its image;
//     a tap on one opens it alone, and Escape goes back to the pair.
// After only: a recording of dragging the slider's handle across and back (402 and 1440, dark), the labels checked below
// the image at each step of the drag.
// `after` makes the checks FAIL lines; `before` only logs them (main slides every pair, labels on the image).
// Captures <out>/<w>-<theme>-<match|mismatch>-viewer-<before|after>.png, <out>/<w>-<theme>-mismatch-alone-after.png,
// <out>/drag-<w>-dark.{webm,gif}; lines into <out>/results-<phase>.txt. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t217-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const FILES = [path.join(here, 'fixture'), path.join(here, 't217-fixture')];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const L7 = state.queue.look.find(l => l.id === 'L7');
state.queue.look.push({ ...L7, id: 'L91', title: 'Launch screen holds, then wipes', target: 't217-board.png', screenshot: 't217-strip.png' });

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const name = path.basename(p.searchParams.get('path') ?? '');
    const f = FILES.map(d => path.join(d, name)).find(x => fs.existsSync(x));
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
  }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** The open viewer as the page has it: slider or side by side, the images' boxes and the labels' boxes (shown ones). */
const viewerNow = p => p.evaluate(() => {
  const box = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) }; };
  const slider = document.querySelector('[data-image-compare-slider]');
  const apart = document.querySelector('[data-pair-apart]');
  return {
    slider: !!slider, apart: !!apart,
    sliderImg: slider ? box(slider.querySelector('img')) : null,
    labels: slider ? [...slider.querySelectorAll('[data-image-compare-label]')].filter(l => getComputedStyle(l).opacity !== '0').map(l => ({ text: l.textContent, ...box(l) })) : [],
    figures: apart ? [...apart.querySelectorAll('[data-pair-image]')].map(f => ({ caption: f.querySelector('figcaption')?.textContent, cap: box(f.querySelector('figcaption')), img: box(f.querySelector('img')) })) : [],
    alone: [...document.querySelectorAll('[data-image-viewer]')].some(v => !v.querySelector('[data-image-compare-slider]')),
  };
});
/** Every shown label below the slider's image (its top at or under the image's bottom) and on screen. */
const labelsBelow = (v, h) => v.labels.length > 0 && v.labels.every(l => l.y >= v.sliderImg.b - 1 && l.b <= h);

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = (w, h, theme, extra = {}) => {
  const phone = w < 600;
  return b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, ...extra })
    .then(async ctx => { await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true })); return ctx; });
};
const openLook = async (p, id, phone) => {
  await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200);
  const thumbs = p.locator('[data-thumb]');
  if (await thumbs.count() !== 2) return false;
  if (phone) await thumbs.first().tap(); else await thumbs.first().click();
  await pause(1100);
  return true;
};
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, tag = `${w} ${theme}`, shot = (p, n) => p.screenshot({ path: `${out}/${w}-${theme}-${n}-${phaseArg}.png` });
    const ctx = await context(w, h, theme);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1400);

    // the matching pair: the slider, its labels below the image
    if (!(await openLook(p, 'L7', phone))) { must(false, `${tag} match: L7's dialog has two thumbnails`); await ctx.close(); continue; }
    let v = await viewerNow(p);
    log(`${tag} match: ${JSON.stringify(v)}`);
    must(v.slider && !v.apart, `${tag} match: the same-ratio pair opens in the slider`);
    must(v.slider && labelsBelow(v, h), `${tag} match: the slider's labels sit below the image, on screen`);
    await shot(p, 'match-viewer');
    await p.keyboard.press('Escape'); await pause(800); await p.keyboard.press('Escape'); await pause(800);

    // L-T208's mismatched pair: side by side (stacked on the phone), labels above
    if (!(await openLook(p, 'L91', phone))) { must(false, `${tag} mismatch: L91's dialog has two thumbnails`); await ctx.close(); continue; }
    v = await viewerNow(p);
    log(`${tag} mismatch: ${JSON.stringify(v)}`);
    must(v.apart && !v.slider && v.figures.length === 2, `${tag} mismatch: L-T208's pair (1206x2622 against 2082x918) opens apart, not in the slider`);
    if (v.figures.length === 2) {
      const [a, c] = v.figures;
      must(phone ? c.cap.y >= a.img.b : Math.abs(a.img.y - c.img.y) <= 2 && c.img.x >= a.img.r,
        `${tag} mismatch: ${phone ? 'stacked, This build under Target' : 'side by side, Target left, This build right'}`);
      must(v.figures.every(f => f.cap.b <= f.img.y), `${tag} mismatch: each label above its image, not on it`);
      must(v.figures.every(f => Math.abs(f.cap.x - f.img.x) <= 1), `${tag} mismatch: each label starts at its image's left edge`);
      must(a.caption === 'Target' && c.caption === 'This build', `${tag} mismatch: labelled Target and This build`);
      must(a.img.y >= 0 && (phone || (a.img.b <= h && c.img.b <= h)), `${tag} mismatch: ${phone ? 'the first image starts on screen' : 'both images whole on screen'}`);
    }
    await shot(p, 'mismatch-viewer');
    if (after && v.figures.length === 2) {
      const img = p.locator('[data-pair-image] button').nth(1);
      await img.scrollIntoViewIfNeeded();
      if (phone) await img.tap(); else await img.click();
      await pause(1000);
      const alone = await viewerNow(p);
      must(alone.alone, `${tag} mismatch: a tap on This build opens it alone, full size`);
      await shot(p, 'mismatch-alone');
      await p.keyboard.press('Escape'); await pause(900);
      const back = await viewerNow(p);
      must(!back.alone && back.apart, `${tag} mismatch: Escape goes back to the pair`);
    }
    await ctx.close();
  }

  // the drag, recorded (after only)
  if (after) for (const [w, h] of [[402, 874], [1440, 900]]) {
    const tag = `drag ${w} dark`, raw = `${out}/raw-drag-${w}`;
    const ctx = await context(w, h, 'dark', { recordVideo: { dir: raw, size: { width: w, height: h } } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' }); await pause(1400);
    if (!(await openLook(p, 'L7', w < 600))) { must(false, `${tag}: L7 opened`); await ctx.close(); continue; }
    const hb = await p.locator('[data-image-compare-slider] [role="slider"]').boundingBox();
    const v0 = await viewerNow(p);
    if (!hb || !v0.sliderImg) { must(false, `${tag}: the slider's handle`); await ctx.close(); continue; }
    const y = hb.y + hb.height / 2, from = hb.x + hb.width / 2, l = v0.sliderImg.x + 4, r = v0.sliderImg.r - 4;
    let below = true, seen = 0;
    await p.mouse.move(from, y); await p.mouse.down();
    for (const x of [...Array(13)].map((_, i) => from + (l - from) * (i / 12)).concat([...Array(25)].map((_, i) => l + (r - l) * (i / 24)), [...Array(13)].map((_, i) => r + (from - r) * (i / 12)))) {
      await p.mouse.move(x, y); await pause(40);
      const v = await viewerNow(p);
      seen = Math.max(seen, v.labels.length);
      if (v.labels.length && !labelsBelow(v, h)) below = false;
    }
    await p.mouse.up(); await pause(600);
    must(below && seen > 0, `${tag}: through the drag, every shown label stays below the image`);
    const video = p.video();
    await ctx.close();
    if (video) {
      const file = `${out}/drag-${w}-dark.webm`;
      fs.renameSync(await video.path(), file);
      fs.rmSync(raw, { recursive: true, force: true });
      const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-vf', `fps=20,scale=${Math.min(w, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
      log(`${tag}: drag-${w}-dark.webm${gif.status === 0 ? ' and .gif' : ' (no gif: ffmpeg ' + gif.status + ')'}`);
    }
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
