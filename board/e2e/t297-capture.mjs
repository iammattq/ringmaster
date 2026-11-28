#!/usr/bin/env node
// T297: a study look (`"study": true`, D-T297) is a page the designer opens from its link, the page's preview address;
// its card has "Open the study" as its button and no screenshot. The same script makes the before (main's page, which
// has no study looks: its link is an unnamed pill) and the after:
//   node e2e/t297-capture.mjs <out> <dist> [before|after]
// L97, a study look, opened in its dialog at 402 x 874 (an iPhone's user agent, touch, the Home Screen app) and 1440 x 900,
// light and dark. Captures <out>/<w>-<theme>-L97-card-<before|after>.png (the dialog) and
// <out>/<w>-<theme>-L97-open-<before|after>.png (the button or pill, 16 px round it); lines into <out>/results-<phase>.txt.
// `after` makes the checks FAIL lines; `before` only logs them. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t297-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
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
const STUDY = 'https://laptop.example-tail.ts.net/preview/t297-study/';
state.queue.look.push({ id: 'L97', title: 'Board density study', what: 'Three densities for the board, side by side, with what each costs on the phone. Open the study and pick one.', study: true, link: STUDY });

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

/** The open dialog's study button, its link pills, its thumbnails. */
const dialogNow = p => p.evaluate(url => {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document;
  const study = dialog.querySelector('a[data-study]');
  return {
    study: study ? { text: study.textContent.trim(), href: study.getAttribute('href') } : null,
    pills: [...dialog.querySelectorAll('a[href]:not([data-study])')].filter(a => a.getAttribute('href') === url).map(a => a.textContent.trim()),
    thumbs: dialog.querySelectorAll('[data-thumb]').length,
  };
}, STUDY);

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (w, h, theme) => {
  const phone = w < 600;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
  if (phone) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
  return ctx;
};
const openDialog = async (p, id) => { await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200); };
const ready = async p => { await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }); await pause(1400); };

try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const tag = `${w} ${theme}`;
    const ctx = await context(w, h, theme);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await ready(p);
    await openDialog(p, 'L97');
    const d = await dialogNow(p);
    log(`${tag} L97: ${JSON.stringify(d)}`);
    must(d.study?.text === 'Open the study' && d.study.href === STUDY, `${tag} L97: the card's button is Open the study, opening the page's preview address`);
    must(d.pills.length === 0, `${tag} L97: the link isn't drawn again as a pill`);
    must(d.thumbs === 0, `${tag} L97: no thumbnail (a study has no screenshot)`);
    const open = p.locator(`[role="dialog"] a[href="${STUDY}"]`).last();
    if (await open.count()) await open.scrollIntoViewIfNeeded();
    await pause(300);
    await p.screenshot({ path: `${out}/${w}-${theme}-L97-card-${phaseArg}.png` });
    const box = await open.count() ? await open.boundingBox() : null;
    if (box) await p.screenshot({ path: `${out}/${w}-${theme}-L97-open-${phaseArg}.png`, clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: Math.min(w - Math.max(0, box.x - 16), box.width + 32), height: box.height + 32 } });
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
