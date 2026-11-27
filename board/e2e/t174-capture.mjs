#!/usr/bin/env node
// T174: a way back to the board from a preview link in the Home Screen app. The fixture's look L7 carries a same-origin
// preview (/preview/onboarding/, served here as the Tailscale host's /preview/ would be), a same-origin page that
// refuses framing (/preview/refused/: X-Frame-Options DENY) and an outside site (staging.example.com).
//   node e2e/t174-capture.mjs <out> <dist>
// Standalone stand-in: navigator.standalone = true (iOS's flag, which the board reads), at 402 x 874 with an iPhone's
// user agent and touch, and at 1440 x 900 (an installed desktop app); light and dark. In each:
//   - the look's dialog, scrolled to its links; the preview link opens the sheet over it: ← Board, Open in Safari (on
//     the iPhone, x-safari-https:… is not reachable here, so only its href is checked), the page in its frame;
//   - ← Board closes it: the dialog still open, its scroll and the page's scroll as they were, focus back on the link;
//   - the refusing page: the sheet says it won't show inside the board; Escape closes the sheet alone;
//   - the outside link opens no sheet (a new tab, as before).
// And a plain browser tab (no standalone) at both widths: the preview link opens a new tab as before, no sheet.
// Lines into <out>/results.txt; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t174-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const L7 = state.queue.look.find(l => l.id === 'L7');
delete L7.link;
L7.links = [
  { name: 'Preview, onboarding', url: '/preview/onboarding/' },
  { name: 'Refuses framing', url: '/preview/refused/' },
  { name: 'Staging, onboarding', url: 'https://staging.example.com/onboarding' },
];

const PREVIEW = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Onboarding preview</title>
<style>body{margin:0;font:16px system-ui;background:#f6f3ee;color:#222;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;box-sizing:border-box}
h1{font:600 32px Georgia,serif;margin:0}button{border:0;border-radius:999px;background:#2b4cff;color:#fff;padding:12px 28px;font-size:16px}</style>
<h1 id="preview-heading">Welcome aboard</h1><p>The onboarding preview, second pass.</p><button>Get started</button><a id="away" href="https://staging.example.com/">Elsewhere</a>`;

const serve = async () => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x');
    if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    if (p.pathname === '/api/file') {
      const f = path.join(here, 'fixture', path.basename(p.searchParams.get('path') ?? ''));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
    }
    if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    if (p.pathname === '/preview/onboarding/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PREVIEW); }
    if (p.pathname === '/preview/refused/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' }); return res.end('<!doctype html><title>Refused</title><p>Not in a frame.'); }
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
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
let failed = false;
const fail = l => { failed = true; log('FAIL ' + l); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Where the board is: the page's scroll, the open dialogs, the scroll of the box that holds the links, what has focus. */
const where = p => p.evaluate(() => {
  const a = [...document.querySelectorAll('a')].find(x => x.textContent.trim() === 'Preview, onboarding');
  let box = a?.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  // every scrolled box on the page (the board's columns, the dialog), by its place in the document
  const all = [...document.querySelectorAll('*')];
  const scrolled = all.map((el, i) => (el.scrollTop > 0 && !el.closest('[data-preview]') ? `${i}:${Math.round(el.scrollTop)}` : null)).filter(Boolean).join(' ');
  return {
    scrollY: Math.round(scrollY), box: box ? Math.round(box.scrollTop) : null, scrolled,
    dialogs: [...document.querySelectorAll('[role="dialog"]')].filter(d => !d.querySelector('[data-preview]')).length,
    link: !!a, focus: document.activeElement?.textContent?.trim() ?? null,
    wide: document.documentElement.scrollWidth > innerWidth,
  };
});
/** The sheet: shown, its frame's state, its head's buttons, Open in Safari's href, the frame's page heading. */
const sheet = p => p.evaluate(() => {
  const pv = document.querySelector('[data-preview]');
  const head = document.querySelector('[data-preview-head]');
  const f = document.querySelector('[data-preview-frame]');
  let heading = null; try { heading = f?.contentDocument?.getElementById('preview-heading')?.textContent ?? null; } catch { /* refused */ }
  const r = f?.getBoundingClientRect();
  return {
    open: !!pv, state: pv?.getAttribute('data-state') ?? null,
    head: head ? [...head.querySelectorAll('button, a')].map(b => b.textContent.trim()) : [],
    safari: head?.querySelector('a')?.getAttribute('href') ?? null,
    heading, frame: r ? [Math.round(r.width), Math.round(r.height)] : null, bottom: r ? Math.round(r.bottom) : null,
    // the space under the frame to the screen's bottom (the sheet's padding and the safe area, no more)
    below: r ? Math.round(innerHeight - r.bottom) : null,
    text: pv?.textContent?.trim() ?? '',
    focus: document.activeElement?.textContent?.trim() ?? null,
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
const srv = await serve();
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
    const tag = `${w} ${theme} standalone`;
    await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
    await pause(1400);
    // the board scrolled somewhere first (the page, and each box that can scroll 40px down), then L7 opened as a
    // notification's tap opens it (notifications.ts), so coming back can be checked against where the board was
    await p.evaluate(() => {
      scrollTo(0, 300);
      for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = 40;
    });
    await pause(300);
    await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L7' })));
    await pause(1200);
    const link = p.locator('a', { hasText: 'Preview, onboarding' });
    await link.scrollIntoViewIfNeeded(); await pause(400);
    const before = await where(p);
    log(`${tag} before: ${JSON.stringify(before)}`);
    if (!before.link || !before.dialogs) fail(`${tag}: the look's dialog or its link isn't showing`);
    if (!before.scrollY && !before.scrolled) fail(`${tag}: nothing on the board is scrolled, so coming back can't be checked`);
    await p.screenshot({ path: `${out}/${w}-${theme}-1-dialog.png` });

    const tab = ctx.waitForEvent('page', { timeout: 1500 }).catch(() => null);
    await link.click(); await pause(1200);
    if (await tab) fail(`${tag}: the preview link opened a tab as well`);
    const s = await sheet(p);
    log(`${tag} sheet: ${JSON.stringify(s)}`);
    if (!s.open || s.state !== 'shown' || s.heading !== 'Welcome aboard') fail(`${tag}: the preview didn't show in the sheet`);
    if (s.head[0] !== 'Board' || s.head.at(-1) !== (phone ? 'Open in Safari' : 'Open in a tab')) fail(`${tag}: the head is [${s.head.join(', ')}]`);
    // http here, so the page itself on both (x-safari- is for https: the unit tests)
    if (s.safari !== `${srv.url}preview/onboarding/`) fail(`${tag}: Open in Safari goes to ${s.safari}`);
    if (!s.frame || s.frame[1] < h * 0.6 || s.bottom > h || s.below > 40) fail(`${tag}: the frame is ${s.frame} (bottom ${s.bottom}, ${s.below} px under it; wanted most of the screen's height, all of it on screen)`);
    if (s.focus !== 'Board') fail(`${tag}: focus starts on "${s.focus}", not ← Board`);
    if ((await where(p)).wide) fail(`${tag}: the page is wider than the screen with the sheet open`);
    await p.screenshot({ path: `${out}/${w}-${theme}-2-sheet.png` });
    // the preview navigates inside its frame to another origin: a second load, which must not flip it to refused
    await p.frameLocator('[data-preview-frame]').locator('#away').click(); await pause(1200);
    const nav = await sheet(p);
    log(`${tag} navigated in the frame: state ${nav.state}`);
    if (nav.state !== 'shown') fail(`${tag}: a navigation inside the frame turned the sheet to ${nav.state}`);

    await p.locator('[data-preview-head] button', { hasText: 'Board' }).click(); await pause(900);
    const back = await where(p), gone = await sheet(p);
    log(`${tag} back: ${JSON.stringify(back)}`);
    if (gone.open) fail(`${tag}: ← Board left the sheet open`);
    if (back.dialogs !== before.dialogs || back.scrollY !== before.scrollY || back.box !== before.box || back.scrolled !== before.scrolled) fail(`${tag}: the board moved (before ${JSON.stringify(before)}, after ${JSON.stringify(back)})`);
    if (back.focus !== 'Preview, onboarding') fail(`${tag}: focus went to "${back.focus}", not the link`);
    await p.screenshot({ path: `${out}/${w}-${theme}-3-back.png` });

    await p.locator('a', { hasText: 'Refuses framing' }).click(); await pause(1200);
    const r = await sheet(p);
    log(`${tag} refused: ${JSON.stringify(r)}`);
    if (!r.open || r.state !== 'refused' || !new RegExp(`won’t show inside the board. Open it ${phone ? 'in Safari' : 'in a tab'}`).test(r.text)) fail(`${tag}: the refusing page isn't said to be refused`);
    await p.screenshot({ path: `${out}/${w}-${theme}-4-refused.png` });
    await p.keyboard.press('Escape'); await pause(900);
    const esc = await where(p);
    if ((await sheet(p)).open || esc.dialogs !== before.dialogs) fail(`${tag}: Escape didn't close the sheet alone (${JSON.stringify(esc)})`);

    const outside = ctx.waitForEvent('page', { timeout: 3000 }).catch(() => null);
    await p.locator('a', { hasText: 'Staging, onboarding' }).click(); await pause(600);
    const o = await outside;
    if ((await sheet(p)).open) fail(`${tag}: the outside link opened the sheet`);
    if (!o) fail(`${tag}: the outside link opened nothing`);
    else { log(`${tag} outside: a new tab (${o.url()})`); await o.close(); }
    await ctx.close();
  }
  // a browser tab: no standalone, links as before
  for (const [w, h] of [[402, 874], [1440, 900]]) {
    const phone = w < 600, tag = `${w} tab`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${srv.url}?open=L7`, { waitUntil: 'networkidle' }); await pause(1400);
    const link = p.locator('a', { hasText: 'Preview, onboarding' });
    await link.scrollIntoViewIfNeeded();
    const tab = ctx.waitForEvent('page', { timeout: 3000 }).catch(() => null);
    await link.click(); await pause(600);
    const t = await tab;
    if ((await sheet(p)).open) fail(`${tag}: the sheet opened outside standalone`);
    if (!t) fail(`${tag}: the preview link opened no tab`);
    else log(`${tag}: the preview link opened a new tab (${t.url()}), no sheet`);
    await ctx.close();
  }
} finally { srv.server.close(); await b.close(); }
for (const e of errors) fail(`page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
