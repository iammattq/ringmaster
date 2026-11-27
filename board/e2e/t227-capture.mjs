#!/usr/bin/env node
// T227: a pinch zooms every kind of image the phone opens, a pan moves the zoomed image and a double tap zooms in and
// back; the page itself never zooms in the Home Screen app. The same script makes the before (main's page) and the after:
//   node e2e/t227-capture.mjs <out> <dist> [before|after]
// At 402 x 874 (an iPhone's user agent, touch, scale 2), with real two-finger touch through CDP (Input.dispatchTouchEvent,
// two touch points: they keep to touch-action as fingers do, and a gesture the browser claims ends in pointercancel):
//   - single: a look with one image (L90, L7 without its target): levain's ImageViewer;
//   - slider: L7's matching pair: levain's ImageViewer with ImageCompare's slider;
//   - apart: L-T208's mismatched pair (L91, T217): side by side, stacked on the phone;
//   - alone: L91's This build tapped from the pair: opened alone.
// Each kind in the Home Screen app (navigator.standalone: the zoom lock on), light and dark, and in a Safari tab, light.
// Per kind: a pinch (the fingers 80 px apart spread to 280 px about the image's visible centre), the shot at the zoomed
// state, a one-finger pan, then a double tap (back to 1x) and another (zoomed in). Read from the page: the image's box
// (its on-screen size against the size before), the page's own zoom (visualViewport.scale), pointer downs and cancels.
// After: PASS or FAIL lines; before: NOTE lines (main's state, for the report). After only: one pinch recorded on the
// pair (apart, app, dark), <out>/pinch-apart-dark.webm (and .gif).
// Captures <out>/<kind>-<mode>-<theme>-<rest|zoomed>-<before|after>.png (rest: just opened); lines into <out>/results-<phase>.txt. Exits non-zero
// on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t227-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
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
state.queue.look.push({ ...L7, id: 'L90', title: 'Onboarding, one image', target: undefined });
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
const must = (ok, l, info) => log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (info === undefined ? '' : ' ' + JSON.stringify(info)));
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const W = 402, H = 874;

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (theme, app, extra = {}) => {
  const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE, colorScheme: theme, ...extra });
  if (app) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
  // every pointer down and cancel, counted at the window (capture), so a gesture the browser takes shows
  await ctx.addInitScript(() => {
    window.__ptr = { down: 0, cancel: 0 };
    addEventListener('pointerdown', () => window.__ptr.down++, true);
    addEventListener('pointercancel', () => window.__ptr.cancel++, true);
  });
  return ctx;
};

/** The image a kind zooms, as a selector: the open viewer's (the last one), or the pair's first (Target, on screen). */
const IMG = {
  single: '[data-image-viewer] [data-image-viewer-content] img',
  slider: '[data-image-viewer] [data-image-compare-slider] img',
  apart: '[data-pair-image]:first-child img',
  alone: '[data-image-viewer] [data-image-viewer-content] img',
};
const LOOK = { single: 'L90', slider: 'L7', apart: 'L91', alone: 'L91' };

/** The page now: the kind's image box (the last match: the top viewer), the page's zoom, the pointer counts. */
const now = (p, kind) => p.evaluate(sel => {
  const all = document.querySelectorAll(sel), img = all[all.length - 1];
  const r = img?.getBoundingClientRect();
  return {
    img: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
    page: Math.round((visualViewport?.scale ?? 1) * 100) / 100,
    zoom: [...document.querySelectorAll('[data-image-viewer]')].map(v => v.getAttribute('data-zoom')).pop() ?? null,
    ptr: { ...window.__ptr },
  };
}, IMG[kind]);

/** Opens a kind from the board: the look's dialog, its first thumbnail; `alone` then taps This build in the pair. */
const open = async (p, kind) => {
  await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), LOOK[kind]); await pause(1200);
  const thumb = p.locator('[data-thumb]').first();
  if (!(await thumb.count())) return false;
  await thumb.tap(); await pause(1100);
  if (kind === 'alone') {
    const img = p.locator('[data-pair-image] button').nth(1);
    if (!(await img.count())) return false;
    await img.scrollIntoViewIfNeeded(); await img.tap(); await pause(1000);
  }
  return !!(await now(p, kind)).img;
};

/** Touch through CDP: a pinch, a one-finger drag and a double tap, about a point. */
const fingers = cdp => {
  const t = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const pt = (x, y, id) => ({ x: Math.round(x), y: Math.round(y), id, radiusX: 4, radiusY: 4, force: 1 });
  return {
    pinch: async (c, d0 = 80, d1 = 280, steps = 14) => {
      const at = d => [pt(c.x - d / 2, c.y, 1), pt(c.x + d / 2, c.y, 2)];
      await t('touchStart', [pt(c.x - d0 / 2, c.y, 1)]); await pause(16);
      await t('touchStart', at(d0)); await pause(16);
      for (let i = 1; i <= steps; i++) { await t('touchMove', at(d0 + ((d1 - d0) * i) / steps)); await pause(16); }
      await t('touchEnd', [pt(c.x + d1 / 2, c.y, 2)]); await pause(16);
      await t('touchEnd', []);
    },
    drag: async (c, dx, dy, steps = 10) => {
      await t('touchStart', [pt(c.x, c.y, 1)]);
      for (let i = 1; i <= steps; i++) { await t('touchMove', [pt(c.x + (dx * i) / steps, c.y + (dy * i) / steps, 1)]); await pause(16); }
      await t('touchEnd', []);
    },
    doubleTap: async c => {
      for (let i = 0; i < 2; i++) { await t('touchStart', [pt(c.x, c.y, 1)]); await pause(40); await t('touchEnd', []); await pause(90); }
    },
  };
};
/** The centre of the part of a box on screen. */
const visibleCentre = r => {
  const x0 = Math.max(0, r.x), x1 = Math.min(W, r.x + r.w), y0 = Math.max(0, r.y), y1 = Math.min(H, r.y + r.h);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
};

/** One kind, pinched, shot, panned and double tapped; its checks. */
const runKind = async (kind, theme, app, record) => {
  const mode = app ? 'app' : 'tab', tag = `${kind} ${mode} ${theme}`;
  const ctx = await context(theme, app, record ? { recordVideo: { dir: record, size: { width: W, height: H } } } : {});
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1400);
  if (!(await open(p, kind))) { must(false, `${tag}: opened`); await ctx.close(); return null; }
  const f = fingers(await ctx.newCDPSession(p));
  const v0 = await now(p, kind);
  // the frame at rest, just opened (T227 review 2: the pair's first look, before any gesture)
  if (!record) await p.screenshot({ path: `${out}/${kind}-${mode}-${theme}-rest-${phaseArg}.png` });
  const c = visibleCentre(v0.img);
  await f.pinch(c); await pause(500);
  const v1 = await now(p, kind);
  const k = v1.img ? v1.img.w / v0.img.w : 0;
  log(`${tag}: rest ${JSON.stringify(v0)}; pinched ${JSON.stringify(v1)}`);
  must(k > 1.5, `${tag}: a pinch zooms the image (x${k.toFixed(2)} on screen)`);
  must(v1.page === 1, `${tag}: the page itself doesn't zoom (visualViewport.scale ${v1.page})`);
  must(v1.ptr.cancel === v0.ptr.cancel, `${tag}: the browser never takes the pinch (no pointercancel)`, { cancels: v1.ptr.cancel - v0.ptr.cancel });
  if (!record) await p.screenshot({ path: `${out}/${kind}-${mode}-${theme}-zoomed-${phaseArg}.png` });
  // a pan moves the zoomed image with the finger; from right of centre, off the slider's handle (which drags only itself)
  const off = { x: c.x + 90, y: c.y };
  await f.drag(off, -70, -50); await pause(400);
  const v2 = await now(p, kind);
  const dx = v2.img && v1.img ? v2.img.x - v1.img.x : 0, dy = v2.img && v1.img ? v2.img.y - v1.img.y : 0;
  must(k > 1.5 && Math.hypot(dx, dy) > 20 && v2.page === 1, `${tag}: a pan moves the zoomed image, not the page (moved ${dx}, ${dy})`);
  // a double tap goes back to 1x, another zooms in (off the handle too)
  await f.doubleTap(off); await pause(700);
  const v3 = await now(p, kind);
  const k3 = v3.img ? v3.img.w / v0.img.w : 0;
  await f.doubleTap(off); await pause(700);
  const v4 = await now(p, kind);
  const k4 = v4.img ? v4.img.w / v0.img.w : 0;
  must(Math.abs(k3 - 1) < 0.05 && k4 > 1.5 && v4.page === 1, `${tag}: a double tap zooms back to 1x (x${k3.toFixed(2)}), another zooms in (x${k4.toFixed(2)}); the page stays (${v4.page})`);
  const video = p.video();
  await ctx.close();
  return video;
};

try {
  for (const kind of ['single', 'slider', 'apart', 'alone']) {
    for (const theme of ['light', 'dark']) await runKind(kind, theme, true);
    await runKind(kind, 'light', false);
  }
  if (after) {
    const raw = `${out}/raw-pinch`;
    const video = await runKind('apart', 'dark', true, raw);
    if (video) {
      const file = `${out}/pinch-apart-dark.webm`;
      fs.renameSync(await video.path(), file);
      fs.rmSync(raw, { recursive: true, force: true });
      const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-vf', `fps=20,scale=${W}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
      log(`recorded: pinch-apart-dark.webm${gif.status === 0 ? ' and .gif' : ' (no gif: ffmpeg ' + gif.status + ')'}`);
    }
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
