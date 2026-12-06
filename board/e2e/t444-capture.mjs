#!/usr/bin/env node
// T444: a board question the asker is asking the PM about says "Asking the PM" where it said Waiting. The sample project
// (fixture/state.json) with two unanswered questions added: Q90, whose ask of the PM is open (questionsFor's `asking`),
// and Q91, with none. Served to each build given:
//   node e2e/t444-capture.mjs <out> before=<main's dist> after=<this tree's dist>
// Main has no `asking`: both read Waiting there (what the designer sees today). At 1440 x 900 and 390 x 844 (an
// iPhone's agent and touch), light and dark:
//   <frame>-<w>-<theme>-<label>.png   the question's card in Ask, with a margin
// Frames: asking (Q90), waiting (Q91).
// Checks (PASS/FAIL lines): each card's state line and its words, no sideways scroll, no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t444-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const ago = min => new Date(Date.now() - min * 60_000).toISOString();
const state = { ...moved(raw), questions: [
  { id: 'Q90', at: ago(4), text: 'Did the search card land before the last release, or is it still waiting on review?', asking: true },
  { id: 'Q91', at: ago(3), text: 'What does the tray do when the list is empty?' },
] };
const FRAMES = [
  { name: 'asking', id: 'Q90', after: { state: 'asking', words: 'Asking the PM' } },
  { name: 'waiting', id: 'Q91', after: { state: 'waiting', words: 'Waiting' } },
];
const BEFORE = { state: 'waiting', words: 'Waiting' };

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
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      const phone = w < 600;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${label} ${w} ${theme}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      if (!phone) { // on a desk Ask sits in the Ideas rail, which starts closed
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      for (const f of FRAMES) {
        const tag = `${label} ${f.name} ${w} ${theme}`, want = label === 'before' ? BEFORE : f.after;
        const item = p.locator('section[data-questions] [role="listitem"]').filter({ hasText: f.id }).first();
        if (!(await item.count())) { check(false, `${tag}: ${f.id}'s card in Ask`); continue; }
        await item.evaluate(e => { e.style.scrollMarginTop = '140px'; e.scrollIntoView({ block: 'start' }); });
        await pause(400);
        const line = item.locator('[data-question-state]').first();
        const st = await line.getAttribute('data-question-state'), words = (await line.textContent())?.trim();
        check(st === want.state && words === want.words, `${tag}: ${f.id} reads "${words}" (${st})`);
        check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `${tag}: no sideways scroll`);
        const r = await item.boundingBox();
        const clip = { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16) };
        clip.width = Math.min(w, r.x + r.width + 16) - clip.x; clip.height = Math.min(h, r.y + r.height + 16) - clip.y;
        await p.screenshot({ path: `${out}/${f.name}-${w}-${theme}-${label}.png`, clip });
      }
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t444-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
