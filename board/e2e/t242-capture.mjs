#!/usr/bin/env node
// T242: a look shows one thumbnail, the After (no caption under it, D-T242label), and tapping it opens the before-and-after slider, labelled Before | After,
// or Reference | After for a look that copies a design ("reference": true). A noBefore look keeps its one After.
// The same script makes the before (main's page) and the after:
//   node e2e/t242-capture.mjs <out> <dist> [before|after]
// Three looks, each opened in its dialog, at 402 x 874 (an iPhone's user agent, touch) and 1440 x 900, light and dark,
// as the Home Screen app (navigator.standalone: main's desktop thumbnail is a link to a new tab, so the pair frames
// open the board's viewer in both phases, like for like):
//   - L7: the fixture's matching pair (target.jpg, screenshot.jpg): the dialog, its thumbnails, the open slider;
//   - L92: the same pair with "reference": true: the same three frames;
//   - L93: noBefore (a brand-new screen), its screenshot T217's phone board, its target a URL: the dialog and its thumbnails.
// After only: at 1440 in a plain desktop browser (not standalone), a click on L7's After opens the slider in the board.
// `after` makes the checks FAIL lines; `before` only logs them.
// Captures <out>/<w>-<theme>-<look>-<card|thumbs|slider>-<before|after>.png; lines into <out>/results-<phase>.txt.
// Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t242-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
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
state.queue.look.push(
  { ...L7, id: 'L92', title: 'Onboarding, copied from the design', reference: true },
  { ...L7, id: 'L93', title: 'The new phone board', what: 'The phone board, a new screen (No before: a brand-new screen)', screenshot: 't217-board.png', target: 'https://example.com/brief', noBefore: 'a brand-new screen' },
);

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

/** The open dialog's thumbnails (their labels as shown) and links, and the open viewer: slider labels, or one image. */
const dialogNow = p => p.evaluate(() => {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].find(d => d.querySelector('[data-thumb]')) ?? document;
  return {
    thumbs: [...dialog.querySelectorAll('[data-thumb]')].map(t => t.querySelector('img')?.alt ?? t.textContent.trim()),
    captions: [...dialog.querySelectorAll('[data-thumb]')].map(t => t.textContent.trim()),
    links: [...dialog.querySelectorAll('a[target="_blank"]:not([data-thumb])')].map(a => a.textContent.trim()),
  };
});
const viewerNow = p => p.evaluate(() => {
  const slider = document.querySelector('[data-image-compare-slider]');
  return {
    slider: !!slider, apart: !!document.querySelector('[data-pair-apart]'),
    labels: slider ? [...slider.querySelectorAll('[data-image-compare-label]')].map(l => l.textContent.trim()) : [],
    alone: [...document.querySelectorAll('[data-image-viewer]')].some(v => !v.querySelector('[data-image-compare-slider]')),
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (w, h, theme, standalone = true) => {
  const phone = w < 600;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
  if (standalone) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
  return ctx;
};
const openDialog = async (p, id) => { await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200); };
/** Taps the dialog's first thumbnail (main's: This build; the branch's: the one After). */
const tapThumb = async (p, phone) => {
  const t = p.locator('[data-thumb]').first();
  if (phone) await t.tap(); else await t.click();
  await pause(1100);
};
/** The board under no launch screen (T241: it holds a loop first, over the board and any dialog). */
const ready = async p => { await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }); await pause(1400); };
const closeAll = async p => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(500); } };

const SLIDES = { L7: ['Before', 'After'], L92: ['Reference', 'After'] };
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, tag = `${w} ${theme}`;
    const shot = (p, look, n) => p.screenshot({ path: `${out}/${w}-${theme}-${look}-${n}-${phaseArg}.png` });
    const ctx = await context(w, h, theme);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await ready(p);

    for (const look of ['L7', 'L92', 'L93']) {
      await openDialog(p, look);
      const d = await dialogNow(p);
      log(`${tag} ${look}: ${JSON.stringify(d)}`);
      must(d.thumbs.length === 1 && d.thumbs[0] === 'After', `${tag} ${look}: the dialog shows one thumbnail, the After`);
      must(d.captions.length === 1 && d.captions[0] === '', `${tag} ${look}: no word under it (D-T242label)`);
      if (look === 'L93') must(d.links.includes('Target'), `${tag} ${look}: its URL target is a link, Target`);
      const first = p.locator('[data-thumb]').first();
      await first.scrollIntoViewIfNeeded(); await pause(300);
      await shot(p, look, 'card');
      // the thumbnails' row, framed close so the look's picture reads
      const row = first.locator('xpath=..');
      const box = await row.boundingBox();
      if (box) await p.screenshot({ path: `${out}/${w}-${theme}-${look}-thumbs-${phaseArg}.png`, clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: Math.min(w - Math.max(0, box.x - 16), box.width + 32), height: box.height + 32 } });
      await tapThumb(p, phone);
      const v = await viewerNow(p);
      log(`${tag} ${look} viewer: ${JSON.stringify(v)}`);
      if (SLIDES[look]) {
        must(v.slider && JSON.stringify(v.labels) === JSON.stringify(SLIDES[look]), `${tag} ${look}: the After opens the slider, labelled ${SLIDES[look].join(' | ')}`);
        await shot(p, look, 'slider');
      } else must(v.alone && !v.slider, `${tag} ${look}: the After opens alone (no before to slide against)`);
      await closeAll(p);
    }
    await ctx.close();
  }

  // a plain desktop browser: the one After is the only way to the Before, so it opens the board's slider, not a tab
  if (after) for (const theme of ['light', 'dark']) {
    const ctx = await context(1440, 900, theme, false);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`desktop ${theme}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await ready(p);
    await openDialog(p, 'L7');
    const pages = ctx.pages().length;
    await tapThumb(p, false);
    const v = await viewerNow(p);
    must(v.slider && ctx.pages().length === pages, `desktop ${theme} L7: a click on the After opens the slider in the board, no new tab`);
    await p.screenshot({ path: `${out}/1440-${theme}-L7-desktop-slider-after.png` });
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
