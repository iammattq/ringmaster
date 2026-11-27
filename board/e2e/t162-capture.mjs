#!/usr/bin/env node
// T162: on the phone a Your work card spilled out of its container (under the pinned pills, over the next section).
// The cause: the pile sizes itself from a ResizeObserver on its top card, and a top card replaced in place (the same
// count, the same index) left the observer on the removed one, which reports 0 as it leaves: the pile went to 0 px.
// Another project's shape, on each build: Your work with one decide (a long title, "From your card T33") and with three;
// loaded, then the top item replaced over the live socket (the next one parked as the last was answered).
//   node e2e/t162-capture.mjs <out> <label>=<dist> [<label>=<dist> ...]
// At 402 x 874 (touch), light and dark: the Your work box's bottom against its cards' and the next section's top,
// before and after the swap; captures at the top and scrolled (the pills pinned). And 1440 light, after the swap.
// Lines into <out>/results.txt. A build labelled "before" is expected to spill (REPRO); any other build's spill is a
// FAIL. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t162-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

// the sample's state, its times moved to now, with Your work as another project's: decides only, each from a card of the designer's
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const decide = (id, code, title) => ({ id, title, q: `${title}: checked on its branch. Merge it to main?`, rec: 'Merge', options: ['Merge', 'Wait'] });
const D = {
  D30: decide('D30', 'T30', 'Merge: relay light line: stop the per-frame allocations, each relay builds its line once (T30)'),
  D33: decide('D33', 'T33', 'Merge: the level select keeps its scroll when a level is played and you come back to it (T33)'),
  D34: decide('D34', 'T34', 'Merge: sound settings remembered between sessions'),
  D35: decide('D35', 'T35', 'Merge: the pause menu answers the controller'),
};
// eight more ideas, so the page is long enough that, scrolled, the pills pin over the cards
const ideas = Array.from({ length: 8 }, (_, i) => ({ at: new Date(Date.now() - (i + 1) * 3600e3).toISOString(), text: `An idea of the designer's, number ${i + 1}, long enough to wrap on a phone`, id: `T${40 + i}` }));
const stateOf = ids => ({
  ...base,
  todo: [...base.todo, ...ideas],
  queue: { ...base.queue, decide: ids.map(i => D[i]), look: [], run: [] },
  watch: { ...base.watch, runs: [] },
  answers: [],
  origins: Object.fromEntries(ids.map(i => [i, [{ code: 'T' + i.slice(1), text: 'A card of the designer\'s', at: new Date().toISOString(), from: 'card' }]])),
});
// each shape: what loads, and what it becomes (the top item replaced, the count unchanged)
const SHAPES = { one: [['D30'], ['D33']], three: [['D30', 'D34', 'D35'], ['D33', 'D34', 'D35']] };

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

// the Your work box, its cards' lowest edge, its list's height, and the next section's top (page coordinates)
const measure = p => p.evaluate(() => {
  const box = document.querySelector('[data-work-box]'), list = box?.querySelector('[role="list"]');
  const cards = [...(box?.querySelectorAll('[data-stack-card]') ?? [])];
  const next = document.querySelector('[data-column-strip]') ?? box?.closest('section')?.nextElementSibling;
  const y = r => Math.round(r + scrollY);
  return {
    box: box ? y(box.getBoundingClientRect().bottom) : null,
    cards: cards.length ? y(Math.max(...cards.map(c => c.getBoundingClientRect().bottom))) : null,
    list: list ? Math.round(list.getBoundingClientRect().height) : null,
    next: next ? y(next.getBoundingClientRect().top) : null,
    top: list?.getAttribute('data-top') ?? null,
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, dist] = arg.split('=');
    const srv = await serve(path.resolve(dist));
    try {
      for (const theme of ['light', 'dark']) for (const [shape, [from, to]] of Object.entries(SHAPES)) {
        srv.set(stateOf(from));
        const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme });
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${label} ${theme} ${shape}: ${e.message}`));
        await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
        await pause(1500);
        for (const [when, ids] of [['loaded', from], ['swapped', to]]) {
          if (when === 'swapped') { srv.set(stateOf(ids)); await pause(1500); }
          await p.evaluate(() => scrollTo(0, 0)); await pause(300);
          const m = await measure(p);
          const spill = m.cards === null || m.box === null || m.cards > m.box || (m.next !== null && m.next < m.box);
          const tag = `${label} 402 ${theme} ${shape} ${when} (${ids.join(', ')})`;
          log(`${tag}: top ${m.top}, list ${m.list}px, cards' bottom ${m.cards}, box bottom ${m.box}, next section ${m.next}${spill ? ' SPILLS' : ''}`);
          if (spill && label !== 'before') { failed = true; log(`FAIL ${tag}: a card outside its container`); }
          if (spill && label === 'before') log(`REPRO ${tag}`);
          const shot = `${out}/${label}-402-${theme}-${shape}-${when}`;
          await p.screenshot({ path: `${shot}-top.png` });
          await p.evaluate(() => scrollTo(0, 300)); await pause(400);
          await p.screenshot({ path: `${shot}-scrolled.png` });
        }
        await ctx.close();
      }
      // desktop, for the before/after (the row, not the pile: unchanged)
      srv.set(stateOf(SHAPES.three[0]));
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
      const p = await ctx.newPage();
      await p.goto(`${srv.url}?mode=light`, { waitUntil: 'networkidle' }); await pause(1500);
      srv.set(stateOf(SHAPES.three[1])); await pause(1500);
      await p.screenshot({ path: `${out}/${label}-1440-light.png` });
      await ctx.close();
    } finally { srv.server.close(); }
  }
} finally { await b.close(); }
for (const e of errors) log(`FAIL page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed || errors.length ? 1 : 0);
