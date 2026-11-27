#!/usr/bin/env node
// T175: the board's image viewer (levain's ImageViewer since T175) and the Home Screen app's zoom lock. The same run
// makes the before captures (today's viewer) and the after ones:
//   node e2e/t175-capture.mjs <out> <dist> [before|after]
// On a look with one image (L90, a copy of L7 without its target) and on L7 (This build + Target: the pair, opened in
// levain's compare slider since D-T175compare; before T175, the one image tapped), at 402 x 874 (an iPhone's user agent, touch) and 1440 x 900, light
// and dark, each as the Home Screen app (navigator.standalone = true, iOS's flag the board reads):
//   - the look's dialog, then a tap on its first thumbnail: the viewer open (one image, or the pair's slider);
//   - the viewer zoomed by its own controls: a double tap on the image at 402, the + key at 1440 (headless can't pinch);
//   - one ✕ showing, the viewer open and closed (a ✕ under an opaque layer doesn't count; under a see-through one does);
//   - the zoom lock: the viewport meta and the root's touch-action, and whether a gesturestart is prevented.
// And a plain browser tab (no standalone) at both widths: no lock (meta, touch-action, gesturestart as before).
// `after` makes the zoom and the lock FAIL lines when missing; `before` only logs what's there.
// Captures <out>/<w>-<theme>-<single|pair>-{dialog,viewer,zoomed}-<before|after>.png (pairs side by side); lines into <out>/results-<before|after>.txt.
// Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t175-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
// one image: a copy of L7 with no target (L7 itself, This build + Target, is the pair since D-T175compare)
const L7 = state.queue.look.find(l => l.id === 'L7');
state.queue.look.push({ ...L7, id: 'L90', title: 'Onboarding, one image', target: undefined });

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const f = path.join(here, 'fixture', path.basename(p.searchParams.get('path') ?? ''));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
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
const fail = l => log('FAIL ' + l);
const must = (ok, l) => { if (ok) log('PASS ' + l); else if (after) fail(l); else log('NOTE (before) ' + l); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** The zoom lock as the page has it: the viewport meta, the root's touch-action, and whether a gesturestart is prevented. */
const lock = p => p.evaluate(() => {
  const e = new Event('gesturestart', { cancelable: true, bubbles: true });
  document.body.dispatchEvent(e);
  return {
    meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null,
    touch: getComputedStyle(document.documentElement).touchAction,
    gesture: e.defaultPrevented,
  };
});
const locked = l => /maximum-scale=1/.test(l.meta) && /user-scalable=no/.test(l.meta) && l.touch === 'pan-x pan-y' && l.gesture;
const unlocked = l => !/maximum-scale|user-scalable/.test(l.meta ?? '') && l.touch === 'auto' && !l.gesture;

/** The open viewer: its zoom (levain's data-zoom; none before), the image's box, a pair's slider. */
const viewerNow = p => p.evaluate(() => {
  const v = document.querySelector('[data-image-viewer]');
  const img = v?.querySelector('img')?.getBoundingClientRect();
  return {
    open: !!v, zoom: v?.getAttribute('data-zoom') ?? null, slider: !!v?.querySelector('[role="slider"]'),
    imgs: v ? v.querySelectorAll('img').length : 0,
    img: img ? [Math.round(img.x), Math.round(img.y), Math.round(img.width), Math.round(img.height)] : null,
    scrim: document.querySelector('[data-modal-scrim]')?.getAttribute('data-modal-scrim') ?? null,
    blur: [...document.querySelectorAll('*')].some(el => getComputedStyle(el).backdropFilter !== 'none'),
    ...closes(),
  };
  /** The close buttons (✕) a person can see: rendered, and not under an opaque layer (a solid background stacked
   *  above it at its centre). A ✕ under a translucent scrim still counts: it shows through. */
  function closes() {
    const alpha = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return c === 'transparent' ? 0 : 1; const v = m[1].split(/[ ,/]+/).filter(Boolean); return v.length > 3 ? Number(v[3]) : 1; };
    const shown = [...document.querySelectorAll('button[aria-label]')].filter(btn => {
      if (!/^close/i.test(btn.getAttribute('aria-label'))) return false;
      const r = btn.getBoundingClientRect(), cs = getComputedStyle(btn);
      if (!r.width || !r.height || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      for (const el of document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)) {
        if (el === btn || btn.contains(el)) return true;
        if (alpha(getComputedStyle(el).backgroundColor) >= 1 && Number(getComputedStyle(el).opacity) >= 1) return false;
      }
      return false;
    });
    return { closes: shown.length, closeLabels: shown.map(b => b.getAttribute('aria-label')) };
  }
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, tag = `${w} ${theme} standalone`, shot = n => p.screenshot({ path: `${out}/${w}-${theme}-${n}-${phaseArg}.png` });
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1400);
    const l = await lock(p);
    log(`${tag} lock: ${JSON.stringify(l)}`);
    must(locked(l), `${tag}: the zoom lock is on (meta, root touch-action, gesturestart)`);

    for (const [which, id] of [['single', 'L90'], ['pair', 'L7']]) {
      await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200);
      const thumbs = p.locator('[data-thumb]');
      if (await thumbs.count() !== (which === 'pair' ? 2 : 1)) { fail(`${tag} ${which}: ${id}'s dialog has ${await thumbs.count()} thumbnails`); continue; }
      await thumbs.first().scrollIntoViewIfNeeded(); await pause(300);
      await shot(which + '-dialog');
      if (phone) await thumbs.first().tap(); else await thumbs.first().click();
      await pause(1000);
      const v = await viewerNow(p);
      log(`${tag} ${which} viewer: ${JSON.stringify(v)}`);
      if (!v.open) { fail(`${tag} ${which}: the viewer didn't open`); continue; }
      if (v.img && (v.img[0] < 0 || v.img[1] < 0 || v.img[0] + v.img[2] > w || v.img[1] + v.img[3] > h)) fail(`${tag} ${which}: the image isn't on screen (${v.img})`);
      must(v.zoom === '1' && !v.blur && v.scrim === 'solid', `${tag} ${which}: levain's viewer, at rest on the solid scrim (D-T175scrim), no backdrop blur`);
      must(v.closes === 1, `${tag} ${which}: one ✕ shows with the viewer open (${v.closes}: ${v.closeLabels})`);
      must(which === 'pair' ? v.slider && v.imgs === 2 : !v.slider && v.imgs === 1, `${tag} ${which}: ${which === 'pair' ? 'Target and This build in the compare slider' : 'the one image, no slider'}`);
      await shot(which + '-viewer');

      // zoom with the viewer's own controls: a double tap on the image (touch), the + key (desktop)
      const img = p.locator('[data-image-viewer] img').first();
      const ib = await img.boundingBox();
      if (phone) {
        const at = { x: ib.x + ib.width * 0.25, y: ib.y + ib.height * 0.35 };
        await p.touchscreen.tap(at.x, at.y); await pause(90); await p.touchscreen.tap(at.x, at.y);
      } else {
        await p.keyboard.press('+'); await pause(120); await p.keyboard.press('+');
      }
      await pause(900);
      const z = await viewerNow(p);
      log(`${tag} ${which} zoomed: ${JSON.stringify(z)}`);
      must(z.open && Number(z.zoom) > 1, `${tag} ${which}: ${phone ? 'a double tap' : 'the + key'} zooms the image (${z.zoom ?? 'no zoom'}), the viewer still open`);
      must((await p.evaluate(() => visualViewport?.scale ?? 1)) === 1, `${tag} ${which}: the page itself didn't zoom`);
      await shot(which + '-zoomed');
      await p.keyboard.press('Escape'); await pause(900);
      const closed = { ...await p.evaluate(() => ({ viewer: !!document.querySelector('[data-image-viewer]'), dialogs: document.querySelectorAll('[role="dialog"]').length, thumb: !!document.activeElement?.hasAttribute('data-thumb') })), closes: (await viewerNow(p)).closes };
      log(`${tag} ${which} after Escape: ${JSON.stringify(closed)}`);
      must(closed.closes === 1, `${tag} ${which}: one ✕ shows with the viewer closed (the look's own: ${closed.closes})`);
      if (closed.viewer || !closed.dialogs || !closed.thumb) fail(`${tag} ${which}: Escape didn't close the viewer alone with focus back on the thumbnail`);
      await p.keyboard.press('Escape'); await pause(900); // the look's dialog too, before the next
    }
    await ctx.close();
  }
  // a browser tab: no lock
  for (const [w, h] of [[402, 874], [1440, 900]]) {
    const phone = w < 600, tag = `${w} tab`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(base, { waitUntil: 'networkidle' }); await pause(1200);
    const l = await lock(p);
    log(`${tag} lock: ${JSON.stringify(l)}`);
    if (!unlocked(l)) fail(`${tag}: a browser tab is zoom-locked`);
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) fail(`page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
