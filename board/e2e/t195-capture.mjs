#!/usr/bin/env node
// T195: the Codex line on an In progress card, captured before (main's page) and after (this branch's) with the same
// state, at 402 x 874 (touch) and 1440 x 900, light and dark.
//   node e2e/t195-capture.mjs <out> <dist> <before|after>
// The state is the sample fixture with the watchdog's `codex` (core/codex.mjs summary): eng1's B3 has used 1 of its 3
// runs. Then the usage limit, hit on eng3's B6 and resetting at 6:15 pm today, is pushed over the live socket, as the
// watchdog's next tick would. Main's page ignores `watch.codex`: its cards are the before.
// Frames into <out>: codex-runs-<w>-<theme>-<tag>.png (eng1's card, B3) and codex-limit-<w>-<theme>-<tag>.png (eng1's
// card again, and codex-limit-b6-… eng3's, the card that hit it). Checks on the after run: each card's line.
// Lines into stdout; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t195-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

// ---- the state: the fixture, its times moved to now, and the watchdog's codex
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const reset = new Date(); reset.setHours(18, 15, 0, 0);
const RUNS = { cards: { B3: { used: 1, budget: 3 } } };
const LIMIT = { cards: { B3: { used: 1, budget: 3 }, B6: { used: 0, budget: 3 } }, limit: { resetsAt: reset.toISOString(), card: 'B6' } };
state.watch.codex = RUNS;

// ---- the page's server: the state and its live socket
const sockets = new Set();
const push = () => { for (const c of sockets) c.send(JSON.stringify({ type: 'state', state })); };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  sockets.add(c);
  socket.on('close', () => sockets.delete(c));
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const log = l => console.log(l);
const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
// a member's In progress card (its id is its ticket; a ticket's other cards don't carry the member's name)
const WHO = { B3: 'eng1', B5: 'eng2', B6: 'eng3' };
const agent = (p, id) => p.locator(`article.card[data-id="${id}"]`).filter({ hasText: WHO[id] }).first();
const line = (p, id) => agent(p, id).locator('[data-codex]').textContent({ timeout: 1000 }).catch(() => null);
const card = (p, id, file) => agent(p, id).screenshot({ path: file, animations: 'disabled', caret: 'hide' });

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, t = `${w} ${theme}`;
    state.watch.codex = RUNS;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${t}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await pause(1400);
    if (phone) { await p.locator('[data-pill="In progress"]').first().tap(); await pause(900); }
    await p.mouse.move(0, 0);
    await card(p, 'B3', `${out}/codex-runs-${w}-${theme}-${tag}.png`);
    if (after) {
      check(`${t}: B3 reads its runs`, await line(p, 'B3') === 'Codex 1 of 3', await line(p, 'B3'));
      check(`${t}: a card with no runs has no line`, await line(p, 'B5') === null, await line(p, 'B5'));
    }
    state.watch.codex = LIMIT;
    push();
    await pause(900);
    await card(p, 'B3', `${out}/codex-limit-${w}-${theme}-${tag}.png`);
    await card(p, 'B6', `${out}/codex-limit-b6-${w}-${theme}-${tag}.png`);
    if (after) {
      for (const id of ['B3', 'B6']) check(`${t}: ${id} reads the limit's reset`, await line(p, id) === 'Codex limit: resets 6:15 pm', await line(p, id));
      check(`${t}: a card that never used Codex has no line`, await line(p, 'B5') === null, await line(p, 'B5'));
    }
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
for (const e of errors) check(`page error: ${e}`, false);
log(`${tag}: ${failed ? 'FAIL' : 'ok'}`);
process.exit(failed ? 1 : 0);
