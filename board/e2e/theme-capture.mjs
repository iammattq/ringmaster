#!/usr/bin/env node
// TH1: the preview build (pnpm build:demo), on the sample fixture, captured on the PC: each theme in OPTIONS (Cobalt
// Mono by default) in light and dark, at desktop and phone width, on the Work board, a decide dialog and
// Releases. Also leaves the preview itself (the build with the fixture as its snapshot) in <out>/preview, ready to
// copy to the preview folder. Served as plain static files, as the preview is.
//   sh -c 'cd board && pnpm build:demo && node e2e/theme-capture.mjs <out>'      (one PC job: ringmaster heavy … --kind capture)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { show } from './flow-lib.mjs';

const out = path.resolve(process.argv[2] ?? 'th1-out');
const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-demo');
// the sample fixture as the preview's snapshot, its images beside it (as demo-check.mjs)
fs.mkdirSync(path.join(dist, 'demo'), { recursive: true });
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
for (const l of s.queue.look) for (const k of ['screenshot', 'target']) { fs.copyFileSync(path.join(here, 'fixture', l[k]), path.join(dist, 'demo', l[k])); l[k] = 'demo/' + l[k]; }
fs.writeFileSync(path.join(dist, 'demo', 'state.json'), JSON.stringify(s));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
fs.cpSync(dist, path.join(out, 'preview'), { recursive: true });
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
const OPTIONS = (process.env.OPTIONS ?? 'mono:Cobalt Mono').split(',').map(x => x.split(':'));
// [name, query, text to click first]
const VIEWS = [['work', '', ''], ['decide', '', 'Primary button colour'], ['completed', '&tab=done', '']];
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const errors = [];
try {
  for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
    const page = await b.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2 });
    page.on('pageerror', e => errors.push(e.message));
    for (const [key, theme] of OPTIONS) for (const mode of ['light', 'dark']) for (const [view, qs, click] of VIEWS) {
      await page.goto(`${base}?theme=${encodeURIComponent(theme)}&mode=${mode}${qs}`, { waitUntil: 'networkidle' });
      await show(page, 'Kanban');
      await pause(700);
      if (click) { await page.getByText(click, { exact: false }).first().click(); await pause(1000); }
      await page.screenshot({ path: `${out}/shots/${key}-${mode}-${view}-${label}.png`, fullPage: !click });
    }
    await page.close();
  }
  // with no ?theme= the board is Cobalt Mono, as the preview's readout says (?debug only): at 402 px in dark, a black-and-white
  // selected tab and a neutral page
  { const page = await b.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${base}?mode=dark&debug`, { waitUntil: 'networkidle' }); await show(page, 'Kanban'); await pause(900);
    const readout = await page.locator('[aria-live="polite"]').first().textContent();
    await page.screenshot({ path: `${out}/shots/default-dark-402.png` });
    console.log(`${readout?.startsWith('Theme Cobalt Mono · dark') ? 'PASS' : 'FAIL'} the board opens in Cobalt Mono: "${readout}"`);
    await page.close(); }
} finally { await b.close(); server.close(); }
if (errors.length) console.log('page errors:', [...new Set(errors)].join(' | '));
console.log('captured in', out);
