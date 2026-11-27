#!/usr/bin/env node
// T35: light-mode column container: the sample preview (dist-sample) in light, desktop and phone, once as it is (main)
// and once per candidate surface (a style injected over `.rmb .column`); plus the column's and a card's colours and
// their WCAG contrast with the page. Dark once, as is. Run by t35.sh as one PC job (it builds the sample first).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't35-out');
const only = process.env.ONLY?.split(',');
const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
// name → CSS value for the light column background ('' = as it is)
const VARIANTS = {
  before: 'color-mix(in oklab, var(--color-surface-canvas), var(--color-surface-component) 45%)', // main's column
  after: '', // this branch, as built
  default: 'var(--color-border-default)', // the heavier step, for comparison
  ...JSON.parse(process.env.EXTRA ?? '{}'),
};
// dark candidates: CSS over the board's dark rules ('' = as it is)
const DARK = {
  before: 'html.dark .rmb { --rm-card: var(--color-surface-section); --rm-card-target: var(--color-surface-card); } html.dark .rmb .column { background-color: color-mix(in oklab, var(--color-surface-canvas), var(--color-surface-section) 45%) !important; }', // main
  after: '', // this branch, as built
  a: 'html.dark .rmb .column { background-color: color-mix(in oklab, var(--color-surface-canvas), var(--color-surface-section) 80%) !important; }',
  b: 'html.dark .rmb { --rm-card: var(--color-surface-card); --rm-card-target: var(--color-surface-component); } html.dark .rmb .column { background-color: var(--color-surface-section) !important; }',
  c: 'html.dark .rmb { --rm-card: var(--color-surface-card); --rm-card-target: var(--color-surface-component); } html.dark .rmb .column { background-color: color-mix(in oklab, var(--color-surface-canvas), var(--color-surface-section) 60%) !important; }',
  ...JSON.parse(process.env.EXTRA_DARK ?? '{}'),
};
const lum = rgb => { const c = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return ((x + 0.05) / (y + 0.05)).toFixed(3); };
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const errors = [], rows = [];
try {
  for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
    for (const [mode, vs] of [['light', Object.keys(VARIANTS)], ['dark', Object.keys(DARK)]]) for (const v of vs) {
      if (only && !only.includes(v)) continue;
      const page = await b.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2 });
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${base}?mode=${mode}`, { waitUntil: 'networkidle' });
      if (mode === 'light' && VARIANTS[v]) await page.addStyleTag({ content: `html:not(.dark) .rmb .column { background-color: ${VARIANTS[v]} !important; }` });
      if (mode === 'dark' && DARK[v]) await page.addStyleTag({ content: DARK[v] });
      await pause(900);
      const c = await page.evaluate(() => {
        const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const g = el => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = getComputedStyle(el).backgroundColor; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]}, ${d[1]}, ${d[2]})`; };
        const col = document.querySelector('.rmb .column'), card = col.querySelector('[class*="card"], article, li') ?? col.firstElementChild;
        return { page: g(document.querySelector('.rmb')), column: g(col), card: g(card), cardClass: String(card.className) };
      });
      rows.push({ width: label, mode, variant: v, ...c, columnVsPage: ratio(c.column, c.page), cardVsColumn: ratio(c.card, c.column) });
      await page.screenshot({ path: `${out}/${mode}-${v}-${label}.png`, fullPage: true });
      await page.close();
    }
  }
  // dark must not change: the same dark view of the base build (main's css, DIST_BASE) against this one, pixel by pixel
  if (process.env.DIST_BASE) {
    const baseDist = path.resolve(process.env.DIST_BASE);
    const baseServer = http.createServer((req, res) => {
      const f = path.join(baseDist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
      if (!f.startsWith(baseDist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1');
    await new Promise(r => baseServer.once('listening', r));
    for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
      const shot = async url => { const page = await b.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2, reducedMotion: 'reduce' });
        await page.goto(url + '?mode=dark', { waitUntil: 'networkidle' }); await pause(1200); const png = await page.screenshot({ fullPage: true }); await page.close(); return png; };
      const [x, y] = [await shot(base), await shot(`http://127.0.0.1:${baseServer.address().port}/`)];
      fs.writeFileSync(`${out}/dark-this-${label}.png`, x); fs.writeFileSync(`${out}/dark-base-${label}.png`, y);
      const page = await b.newPage();
      const n = await page.evaluate(async ([p, q]) => {
        const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + src; });
        const [i, j] = await Promise.all([load(p), load(q)]);
        if (i.width !== j.width || i.height !== j.height) return -1;
        const d = im => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const t = c.getContext('2d'); t.drawImage(im, 0, 0); return t.getImageData(0, 0, im.width, im.height).data; };
        const [u, v] = [d(i), d(j)]; let k = 0; for (let o = 0; o < u.length; o += 4) if (u[o] !== v[o] || u[o + 1] !== v[o + 1] || u[o + 2] !== v[o + 2]) k++; return k;
      }, [x.toString('base64'), y.toString('base64')]);
      await page.close();
      console.log(`${n === 0 ? 'PASS' : 'FAIL'} dark ${label}: ${n} differing pixels (${n === -1 ? 'sizes differ' : 'this branch vs main'})`);
      rows.push({ dark_pixel_diff: label, differing: n });
    }
    baseServer.close();
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/numbers.json`, JSON.stringify(rows, null, 1));
console.table(rows.map(r => ({ w: r.width, mode: r.mode, v: r.variant, page: r.page, column: r.column, card: r.card, 'col/page': r.columnVsPage, 'card/col': r.cardVsColumn })));
if (errors.length) console.log('page errors:', [...new Set(errors)].join(' | '));
console.log('captured in', out);
