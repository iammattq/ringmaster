#!/usr/bin/env node
// T461: the Metrics screen's three new tiles (cards per day, PM turns per card, tokens per card) and the replay test's
// line. Serves the sample project (fixture/state.json) with ringmaster's own release snapshots as v 3 (fixture/
// metrics-t461.json: core/metrics.mjs's snapshot of each tagged release, the PM's bank worked out again from its
// transcripts; the screen's fields only), to each build given:
//   node e2e/t461-capture.mjs <out> before=<main's dist> after=<this tree's dist>
// At 1440 x 900 and 402 x 874 (an iPhone's agent and touch), light and dark, each build, the Metrics view's whole page:
//   metrics-<w>-<theme>-<label>.png        every release, the latest v0.34.0 (tokens not recorded: its cards' stats
//                                          lack some members' cost), the replay test's baseline alone
//   metrics-v0311-<w>-<theme>-<label>.png  up to v0.31.1, every new tile filled, the replay line against a baseline
//                                          (fixture/evals-t461.json: the real baseline, and a later eval made up to show
//                                          the changes)
// Checks (PASS/FAIL lines): main has five tiles, this tree eight; the new tiles' values; the replay line; the tiles on
// a row share a baseline; no sideways scroll at 402; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t461-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const all = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'metrics-t461.json'), 'utf8'));
const evals = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'evals-t461.json'), 'utf8'));
const at = v => all.find(s => s.version === v);
const fmt = s => [String(Number(s.cardsPerDay.toFixed(1))), String(Number(s.perCard.pmTurns.toFixed(1))), s.perCard.tokens ? `${String(Number((s.perCard.tokens.total / 1e6).toFixed(1)))}M` : 'not recorded yet'];
const SETS = [
  { name: 'metrics', list: all, latest: 'v0.34.0', evals: evals.alone, tiles: fmt(at('v0.34.0')), replay: /^Replay test \S+ \(the baseline\): \d\/5 pass, \$/ },
  { name: 'metrics-v0311', list: all.slice(0, all.findIndex(s => s.version === 'v0.31.1') + 1), latest: 'v0.31.1', evals: evals.against, tiles: fmt(at('v0.31.1')), replay: /^Replay test \S+ against the baseline \S+: \d\/5 pass \([+−±]\d\), \$[\d.]+ \([+−±]/ },
];

let state = base;
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    if (p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    const f = path.join(dist, decodeURIComponent(p).replace(/^\/$/, '/index.html'));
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
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const check = (ok, what) => { if (!ok) failed = true; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, distArg] = arg.split('=');
    const srv = await serve(path.resolve(distArg));
    for (const set of SETS) for (const [w, h] of [[1440, 900], [402, 874]]) for (const theme of ['light', 'dark']) {
      state = { ...base, metrics: set.list, evals: set.evals };
      const phone = w < 600, tag = `${label} ${set.name} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}&tab=metrics`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      await p.waitForSelector('[data-metrics]', { timeout: 5000 }).catch(() => {});
      const v = await p.evaluate(() => ({
        version: document.querySelector('[data-metrics]')?.getAttribute('data-metrics') ?? null,
        tiles: [...document.querySelectorAll('[data-tile]')].map(t => [t.getAttribute('data-tile'), t.querySelector('p')?.textContent, t.querySelector('p:nth-child(2)')?.textContent]),
        rows: [...document.querySelectorAll('[data-tile] > p:first-child')].map(p => {
          const m = document.createElement('span'); m.style.display = 'inline-block'; p.append(m);
          const y = m.getBoundingClientRect().bottom; m.remove();
          return [Math.round(p.parentElement.getBoundingClientRect().top), y];
        }),
        replay: document.querySelector('[data-replay]')?.textContent ?? null,
        wide: document.documentElement.scrollWidth > innerWidth,
      }));
      check(v.version === set.latest, `${tag}: the view shows ${set.latest} (${v.version})`);
      const keys = v.tiles.map(t => t[0]).join(' ');
      if (label === 'before') check(keys === 'minutes breakages usd merged suite', `${tag}: main's five tiles (${keys})`);
      else {
        check(keys === 'minutes breakages usd merged cardsPerDay pmTurns tokens suite', `${tag}: eight tiles (${keys})`);
        const got = ['cardsPerDay', 'pmTurns', 'tokens'].map(k => v.tiles.find(t => t[0] === k)?.[1]);
        check(JSON.stringify(got) === JSON.stringify(set.tiles), `${tag}: cards per day, PM turns, tokens say ${JSON.stringify(got)} (want ${JSON.stringify(set.tiles)})`);
        check(set.replay.test(v.replay ?? ''), `${tag}: the replay line "${v.replay}"`);
      }
      const byRow = new Map();
      for (const [top, y] of v.rows) byRow.set(top, [...(byRow.get(top) ?? []), y]);
      check([...byRow.values()].every(r => Math.max(...r) - Math.min(...r) < 0.5), `${tag}: ${byRow.size} rows, each one's values on a baseline (${[...byRow.values()].map(r => r.length).join('+')})`);
      check(!v.wide, `${tag}: no sideways scroll`);
      await p.screenshot({ path: `${out}/${set.name}-${w}-${theme}-${label}.png`, fullPage: true });
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t461-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
