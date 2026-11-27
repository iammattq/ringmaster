#!/usr/bin/env node
// T164: on the phone, Your work's top card sat high on its pile: the cards behind it showed ~40 px under it instead of
// a thin edge, as if the pile kept a taller card's height. Another project's shape: six slots, short one-line titles on top,
// a visual decision (a look pinned over its decide, T36: the tallest slot) fourth, then a look and a decide.
//   node e2e/t164-capture.mjs <out> <label>=<dist> [<label>=<dist> ...]
// At 402 x 874 (touch), light and dark, each sequence on a fresh page: loaded; the pair parked on top and swiped past
// (the photo's way); the top answered (it leaves, over the
// live socket); a new one parked at the head; swiped on through the whole pile and once more; shown all and stacked;
// the top opened and closed. After each event: the top card's height, the list's, and how far the card behind shows
// under the top (HIGH when the list isn't the top card plus its edges). 1440 light once per build (the row, unchanged). Lines into <out>/results.txt. A build labelled
// "before" is expected to sit HIGH (REPRO); any other build's HIGH is a FAIL. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t164-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const decide = (id, title) => ({ id, title, q: `${title} The longer question.`, rec: 'Yes', options: ['Yes', 'No'] });
const look = (id, title, f) => ({ id, title, what: `${title}: what to look at.`, link: 'https://example.com/look.gif', ...(f ? { for: f } : {}) });
const DECIDES = {
  'Q-new': decide('Q-new', 'Cards: a new one parked?'),
  'Q-picks': decide('Q-picks', 'Cards: which ideas go in?'),
  'Q-rule': decide('Q-rule', 'Cards: only machines, timed?'),
  'Q-downside': decide('Q-downside', 'Cards with a downside?'),
  'Q-calm': decide('Q-calm', 'Battery: slower when nobody touches'),
  'Q-last': decide('Q-last', 'Sound: louder chimes?'),
};
const LOOKS = { 'L-calm': look('L-calm', 'Idle frame rates: 30, 20, 15', 'Q-calm'), 'L-gap': look('L-gap', 'Building sheets: a gap under the stat tiles') };
const ideas = Array.from({ length: 8 }, (_, i) => ({ at: new Date(Date.now() - (i + 1) * 3600e3).toISOString(), text: `An idea of the designer's, number ${i + 1}, long enough to wrap on a phone`, id: `T${40 + i}` }));
// decides then looks, as the board orders them: picks, rule, downside, the calm pair, the gap look, last
const SIX = ['Q-picks', 'Q-rule', 'Q-downside', 'Q-calm', 'Q-last', 'L-calm', 'L-gap'];
const stateOf = ids => ({
  ...base,
  todo: [...base.todo, ...ideas],
  queue: { ...base.queue, decide: ids.filter(i => DECIDES[i]).map(i => DECIDES[i]), look: ids.filter(i => LOOKS[i]).map(i => LOOKS[i]), run: [] },
  watch: { ...base.watch, runs: [] },
  answers: [],
  origins: Object.fromEntries(ids.map(i => [i, [{ code: 'T21', text: 'A card of the designer\'s', at: new Date().toISOString(), from: 'card' }]])),
});

const serve = async dist => {
  let current = null;
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(current)); }
    if (p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    const f = path.join(dist, decodeURIComponent(p).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  server.on('upgrade', (req, socket) => {
    const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
    if (!c) return socket.destroy();
    sockets.add(c); c.onClose(() => sockets.delete(c));
    c.send(JSON.stringify({ type: 'state', state: current }));
  });
  await new Promise(r => server.once('listening', r));
  return {
    server, url: `http://127.0.0.1:${server.address().port}/`,
    set: s => { current = s; for (const c of sockets) c.send(JSON.stringify({ type: 'state', state: s })); },
  };
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
let failed = false;

// the pile: its top card's height, the list's, the edges it adds, and how far the card behind shows under the top
const measure = p => p.evaluate(() => {
  const list = document.querySelector('[data-work-box] [data-stack="pile"] [role="list"]');
  if (!list) return null;
  const items = [...list.children];
  const card = el => el?.querySelector('[data-stack-card]');
  const top = card(items[0]), behind = card(items[1]);
  const r = el => el.getBoundingClientRect();
  return {
    top: list.getAttribute('data-top'), n: items.length,
    card: top ? Math.round(top.offsetHeight) : null,
    list: Math.round(list.offsetHeight),
    edges: Math.min(items.length - 1, 3) * 10,
    under: top && behind ? Math.round(r(behind).bottom - r(top).bottom) : null,
    pileH: items[0] ? getComputedStyle(items[0]).getPropertyValue('--pile-h') : null,
  };
});
const swipe = async p => {
  const el = await p.$('[data-work-box] [data-stack="pile"] [role="list"] > :first-child [data-stack-card]');
  const b = await el.boundingBox();
  const y = b.y + b.height / 2, x = b.x + b.width / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  for (let i = 1; i <= 8; i++) { await p.mouse.move(x - i * 25, y); await pause(16); }
  await p.mouse.up();
};

// each sequence: a name and its events, [what, act]; every page starts on its first state (SIX unless named)
const NOPAIR = SIX.filter(i => i !== 'Q-calm' && i !== 'L-calm');
const FIRST = { pairpark: NOPAIR };
const SEQS = {
  // the photo's way there: the pair parks at the head (it mounts on top), then the designer swipes on past it
  pairpark: [['pair parked', s => s.set(stateOf(['Q-calm', ...NOPAIR, 'L-calm']))], ['swiped 1', (_, p) => swipe(p)], ['swiped 2', (_, p) => swipe(p)]],
  answer: [['answered', s => s.set(stateOf(SIX.filter(i => i !== 'Q-picks')))]],
  park: [['parked', s => s.set(stateOf(['Q-new', ...SIX]))]],
  swipe: Array.from({ length: 7 }, (_, i) => [`swiped ${i + 1}`, (_, p) => swipe(p)]),
  showall: [['shown all', (_, p) => p.click('[data-work-box] [data-stack] button[aria-expanded]')], ['stacked', (_, p) => p.click('[data-work-box] [data-stack] button[aria-expanded]')]],
  open: [['opened', (_, p) => p.click('[data-work-box] [data-stack="pile"] [role="list"] > :first-child [data-stack-card]')], ['closed', (_, p) => p.keyboard.press('Escape')]],
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, dist] = arg.split('=');
    const srv = await serve(path.resolve(dist));
    try {
      for (const theme of ['light', 'dark']) for (const [seq, events] of Object.entries(SEQS)) {
        srv.set(stateOf(FIRST[seq] ?? SIX));
        const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme });
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${label} ${theme} ${seq}: ${e.message}`));
        await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
        await pause(1500);
        for (const [when, act] of [['loaded', null], ...events]) {
          if (act) { await act(srv, p); await pause(1500); }
          await p.evaluate(() => scrollTo(0, 0)); await pause(200);
          const m = await measure(p);
          const tag = `${label} 402 ${theme} ${seq} ${when}`;
          // stacked, the list is the top card plus the edges; the card behind shows its edge, a few px
          // (a list shorter than its top card is the same fault the other way: a taller top watched as a shorter one)
          const high = m && !when.startsWith('shown') && m.card !== null && (Math.abs(m.list - m.edges - m.card) > 2 || (m.under ?? 0) > 12);
          log(`${tag}: ${m ? `top ${m.top} of ${m.n}, card ${m.card}, list ${m.list} (edges ${m.edges}), --pile-h ${m.pileH}, behind shows ${m.under}px` : 'no pile'}${high ? ' HIGH' : ''}`);
          if (high && label !== 'before') { failed = true; log(`FAIL ${tag}: the top card sits high`); }
          if (high && label === 'before') log(`REPRO ${tag}`);
          if (seq === 'pairpark' || !when.startsWith('swiped') || when === 'swiped 3' || when === 'swiped 4' || when === 'swiped 7') await p.screenshot({ path: `${out}/${label}-402-${theme}-${seq}-${when.replace(/ /g, '')}.png` });
        }
        await ctx.close();
      }
      srv.set(stateOf(SIX));
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
      const p = await ctx.newPage();
      await p.goto(`${srv.url}?mode=light`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.screenshot({ path: `${out}/${label}-1440-light.png` });
      await ctx.close();
    } finally { srv.server.close(); }
  }
} finally { await b.close(); }
for (const e of errors) log(`FAIL page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed || errors.length ? 1 : 0);
