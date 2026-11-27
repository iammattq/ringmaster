#!/usr/bin/env node
// T182: the Metrics view and its way in. Serves the sample project (fixture/state.json) with ringmaster's own release
// snapshots (fixture/metrics.json: v0.1.0–v0.11.0 as backfilled) and a done line for two of v0.11.0's breakages (so
// their links open a dialog), to each build given:
//   node e2e/t182-capture.mjs <out> before=<main's dist> after=<this tree's dist>
// At 1440 x 900 and 402 x 874 (an iPhone's agent and touch), light and dark, each build:
//   header-<w>-<theme>-<label>.png   1440: the header's tabs (Work board, Releases[, Metrics]); 402: the phone's menu open
// and on a build with the Metrics view (after; main has none, so these have no before):
//   metrics-<w>-<theme>.png          the view, the whole page
//   metrics-dialog-<w>-<theme>.png   a breakage's card (T163) open in its dialog
// Checks (PASS/FAIL lines): the tab or menu row opens the view; four tiles, breakages per card "not recorded yet" once
// (its change line empty), on the same baseline as the others; each area's "incidents not recorded yet"; v0.6.0's points hollow; dashed segments drawn; T163 opens its dialog with its time,
// active time, cost and release and no tokens; no sideways scroll at 402; no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t182-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const metrics = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'metrics.json'), 'utf8'));
// two of v0.11.0's breakages as done lines (invented text): T163 with stats, T159 without
const extra = [
  { id: 'T163', text: 'T163: the guard lets a capture through', release: 'v0.11.0', placed: 'tag' },
  { id: 'T159', text: 'T159: another project waiting on you shows its mark', release: 'v0.11.0', placed: 'tag' },
];
const withStats = base.completed.lines.find(l => l.stats);
if (withStats) extra[0].stats = { ...withStats.stats, id: 'T163' };
const state = { ...base, metrics, completed: { ...base.completed, lines: [...extra, ...base.completed.lines] } };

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
    const dist = path.resolve(distArg);
    const srv = await serve(dist);
    for (const [w, h] of [[1440, 900], [402, 874]]) for (const theme of ['light', 'dark']) {
      const phone = w < 600, tag = `${label} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      if (!phone) {
        await p.screenshot({ path: `${out}/header-${w}-${theme}-${label}.png`, clip: { x: 0, y: 0, width: w, height: 120 } });
      } else {
        await p.click('button[aria-label="Menu"]'); await pause(700);
        await p.screenshot({ path: `${out}/header-${w}-${theme}-${label}.png` });
      }
      const has = phone ? await p.$('[data-menu-row="metrics"]') : await p.$('nav[aria-label="Board"] button:has-text("Metrics")');
      if (label === 'before') { check(!has, `${tag}: main has no Metrics entry`); await ctx.close(); continue; }
      check(!!has, `${tag}: the ${phone ? 'menu row' : 'tab'} is there`);
      if (!has) { await ctx.close(); continue; }
      await has.click(); await pause(800);
      const v = await p.evaluate(() => {
        const root = document.querySelector('[data-metrics]');
        return {
          version: root?.getAttribute('data-metrics') ?? null,
          tiles: [...document.querySelectorAll('[data-tile]')].map(t => [t.getAttribute('data-tile'), t.querySelector('p')?.textContent]),
          breakChange: document.querySelector('[data-tile="breakages"] [data-change]')?.textContent ?? null,
          // each tile value's baseline: an empty inline-block at its end sits on it
          baselines: [...document.querySelectorAll('[data-tile] > p:first-child')].map(p => {
            const m = document.createElement('span'); m.style.display = 'inline-block'; p.append(m);
            const y = m.getBoundingClientRect().bottom; m.remove(); return y;
          }),
          incidents: [...document.querySelectorAll('[data-area]')].map(a => a.querySelector('p span:last-child')?.textContent ?? ''),
          hollow: [...document.querySelectorAll('circle[data-hollow]')].map(c => c.querySelector('title')?.textContent ?? ''),
          dashed: document.querySelectorAll('line[data-dashed]').length,
          wide: document.documentElement.scrollWidth > innerWidth,
          menuOpen: !!document.querySelector('[role="dialog"][aria-label="Menu"]'),
        };
      });
      check(v.version === 'v0.11.0', `${tag}: the view shows v0.11.0 (${v.version})`);
      check(v.tiles.map(t => t.join('=')).join(' ') === 'minutes=2 breakages=not recorded yet usd=$4.74 merged=10', `${tag}: tiles ${v.tiles.map(t => t.join('=')).join(' ')}`);
      check(v.breakChange?.trim() === '', `${tag}: breakages' change line empty ("${v.breakChange}")`);
      const rowOf = new Map(); // tiles on one row (the phone has two rows of two) share a baseline
      const tops = await p.evaluate(() => [...document.querySelectorAll('[data-tile]')].map(t => Math.round(t.getBoundingClientRect().top)));
      tops.forEach((t, i) => rowOf.set(t, [...(rowOf.get(t) ?? []), v.baselines[i]]));
      check([...rowOf.values()].every(r => Math.max(...r) - Math.min(...r) < 0.5), `${tag}: the tiles' values share a baseline (${[...rowOf.values()].map(r => r.map(y => y.toFixed(1)).join('/')).join(', ')})`);
      check(v.incidents.every(t => /incidents not recorded yet$/.test(t)), `${tag}: areas say "${v.incidents.join('", "')}"`);
      check(v.hollow.length === 3 && v.hollow.every(t => t.startsWith('v0.6.0')), `${tag}: v0.6.0 hollow in three sparklines (${v.hollow.length})`);
      check(v.dashed >= 4, `${tag}: partial releases dashed (${v.dashed} segments)`);
      check(!v.wide, `${tag}: no sideways scroll`);
      if (phone) check(!v.menuOpen, `${tag}: the menu closed`);
      await p.screenshot({ path: `${out}/metrics-${w}-${theme}.png`, fullPage: true });
      await p.click('[data-breakage="T163"]'); await pause(900);
      const dlg = await p.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map(d => d.textContent ?? '').join(' | '));
      check(/T163: the guard lets a capture through/.test(dlg) && !/T163 · T163/.test(dlg), `${tag}: T163 opens its card (its number once)`);
      check(/Time[\s\S]*Active[\s\S]*Cost[\s\S]*Released in v0\.11\.0/.test(dlg) && !/Tokens|Input|Output|Cache|Model/.test(dlg), `${tag}: its dialog shows time, active, cost and release, no tokens`);
      await p.screenshot({ path: `${out}/metrics-dialog-${w}-${theme}.png` });
      await p.keyboard.press('Escape'); await pause(600);
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t182-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
