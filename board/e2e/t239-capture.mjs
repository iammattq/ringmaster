#!/usr/bin/env node
// T239: a look without `for` carries its own choices (`options`, `rec`): the look's dialog names the rec
// ("PM recommends: … Good picks it."), Good first (primary), then the other options, then Needs work.
// The same script makes the before (main's page: Good and Needs work alone) and the after:
//   node e2e/t239-capture.mjs <out> <dist> [before|after]
// The fixture's look L7 is given three options, the rec "Card ground". Opened at 402 x 874 (an iPhone's user agent, touch)
// and 1440 x 900, light and dark. Captures <out>/<w>-<theme>-look-<before|after>.png. After, at 1440 light: a press on
// "Bar ground" posts an answer to L7 with those words (the server catches it, changes nothing).
// Lines into <out>/results-<phase>.txt. `after` makes the checks FAIL lines; `before` only logs them. Exits non-zero on
// a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t239-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const FILES = [path.join(here, 'fixture')];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const L7 = state.queue.look.find(l => l.id === 'L7');
delete L7.for;
Object.assign(L7, { title: 'Phone menu ground', what: 'The phone menu over the bar on each of three grounds. The pictures show all three.', options: ['Card ground', 'Bar ground', 'Glass'], rec: 'Card ground' });

const posted = [];
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const name = path.basename(p.searchParams.get('path') ?? '');
    const f = FILES.map(d => path.join(d, name)).find(x => fs.existsSync(x));
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
  }
  // an answer: caught for the check, never applied
  if (p.pathname === '/api/action' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { posted.push(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    return;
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
// the launch page (index.html's #rm-startup) covers the board for a loop and its wipe: wait it out
const ready = async p => { await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 20000 }).catch(() => {}); await pause(300); return p.locator('#rm-startup').count().then(n => n === 0); };
const openLook = async p => { await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L7' }))); await pause(1500); };
/** The look dialog's answer buttons, in order. */
const answers = p => p.evaluate(() => [...document.querySelectorAll('[data-dialog-actions] .flex button')].map(b => b.textContent.trim()).filter(Boolean));

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const tag = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(w < 600 ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    must(await ready(p), `${tag}: the launch page has left`);
    await openLook(p);
    const bs = await answers(p);
    log(`${tag}: buttons ${JSON.stringify(bs)}`);
    must(JSON.stringify(bs) === JSON.stringify(['Good', 'Bar ground', 'Glass', 'Needs work']), `${tag}: Good, the other options, then Needs work`);
    must(await p.getByText('PM recommends: Card ground. Good picks it.').count() === 1, `${tag}: the rec is named`);
    // the answers in view, as the designer reaches them
    await p.locator('[data-dialog-actions]').last().scrollIntoViewIfNeeded().catch(() => {});
    await pause(300);
    await p.screenshot({ path: `${out}/${w}-${theme}-look-${phaseArg}.png` });
    if (after && w === 1440 && theme === 'light') {
      posted.length = 0;
      await p.getByRole('button', { name: 'Bar ground', exact: true }).click();
      await pause(800);
      log(`${tag}: posted ${JSON.stringify(posted)}`);
      must(posted.some(x => x.includes('"L7"') && x.includes('"Bar ground"')), `${tag}: "Bar ground" answers L7 in its own words`);
    }
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
