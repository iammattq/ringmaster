#!/usr/bin/env node
// T171: a PM sitting at a prompt in its window shows on its project's board as the watchdog's alarm card (W-pm-prompt,
// core/watchdog.mjs), the same card members' silence and permission-prompt alarms use. The fixture state with that
// alarm first in watch.runs, then the alarm gone (the prompt answered).
//   node e2e/t171-capture.mjs <out> <dist>
// At 402 x 874 (touch) and 1440 x 900, light and dark. Lines into <out>/results.txt; exits non-zero on a FAIL (the card
// missing or not reading as asked, still there once cleared, the page wider than the screen at 402) or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t171-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
// the item as core/watchdog.mjs writes it for a PM 6 minutes at an AskUserQuestion dialog
const TITLE = 'pm-sample-app stuck 6 min at a question: "Deploy which build to the site?"';
const ALARM = {
  id: 'W-pm-prompt', title: TITLE,
  what: 'pm-sample-app has been waiting at a question dialog in its window for 6 min (since 14:53), waiting on a question: "Deploy which build to the site? v0.16.0 was tagged but never deployed". Until it\'s answered the PM sees nothing: not the doorbell, not your answers on the board, not members\' reports. Answer it in its window (or press Esc), and tell it to put the question on the board with ringmaster ask.',
  commands: [], snooze: 'pm-sample-app prompt 1', auto: 'watchdog',
};
const STATES = [['alarm', [ALARM, ...(base.watch?.runs ?? [])], true], ['cleared', base.watch?.runs ?? [], false]];
const stateOf = runs => ({ ...base, watch: { ...base.watch, runs } });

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
const fail = l => { failed = true; log('FAIL ' + l); };

const look = p => p.evaluate(() => {
  // the card whose title is the PM's alarm, up to the element that also carries its "Alarm · W-pm-prompt" line
  const title = [...document.querySelectorAll('[data-card-title]')].find(t => t.textContent.startsWith('pm-sample-app stuck'));
  let el = title ?? null;
  while (el && !el.textContent.includes('W-pm-prompt')) el = el.parentElement;
  return { text: el?.textContent ?? null, wide: document.documentElement.scrollWidth > innerWidth };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
const srv = await serve(dist);
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    srv.set(stateOf(STATES[0][1]));
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(w < 600 ? { isMobile: true, hasTouch: true } : {}), colorScheme: theme });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
    await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
    await pause(1200);
    for (const [name, runs, shown] of STATES) {
      srv.set(stateOf(runs)); await pause(900);
      const m = await look(p);
      const tag = `${w} ${theme} ${name}`;
      log(`${tag}: ${m.text === null ? 'no card' : `"${m.text}"`}${m.wide ? ' WIDE' : ''}`);
      if (m.wide) fail(`${tag}: the page is wider than the screen`);
      if (shown && !(m.text ?? '').includes('Alarm · W-pm-prompt')) fail(`${tag}: no alarm card for the PM`);
      if (shown && !(m.text ?? '').includes(TITLE)) fail(`${tag}: the card doesn't name the PM and what it waits on`);
      if (!shown && m.text !== null) fail(`${tag}: the card is still there once cleared`);
      await p.screenshot({ path: `${out}/${w}-${theme}-${name}.png`, fullPage: w > 600 });
    }
    await ctx.close();
  }
} finally { srv.server.close(); await b.close(); }
for (const e of errors) fail(`page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
