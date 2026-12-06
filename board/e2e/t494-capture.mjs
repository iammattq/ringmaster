#!/usr/bin/env node
// T494: a card whose pull request is open at its head shows Checks, not Review. The sample project (fixture/state.json)
// with B5 (eng2's search card, in Review there) at each state, served to each build given:
//   node e2e/t494-capture.mjs <out> before=<main's dist> after=<this tree's dist>
// Main has no Checks stage: its frames show B5 at Review whatever the PR does (what the designer sees today); this
// tree's show it at the frame's state. At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark:
//   <frame>-<w>-<theme>-<label>.png   eng2's card in In progress (it carries B5; a taken card a member carries shows
//                                     there alone, T127) with B5's stage tooltip open (a click, a tap on the phone)
// Frames: review (no PR: unchanged), checks-running, checks-passed, checks-failed.
// Checks (PASS/FAIL lines): the strip's word and stage, seven pips, the tooltip's current row and its line in plain
// words, the word at 4.5:1 or more on its card and the tooltip's row on the tooltip, Review's
// frame unchanged from main's words, no page errors.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t494-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);

// each frame: B5's stage on this tree, and what its strip, tooltip row and line should say
const FRAMES = [
  { name: 'review', s: { stage: 'review', who: 'eng2' }, word: 'Review', row: 'Review', line: 'Done; the PM is reviewing it' },
  { name: 'checks-running', s: { stage: 'checks', who: 'eng2', checks: { state: 'running', failed: [], pending: ['Test suite', 'Private-data scan'], pr: 112 } },
    word: 'Checks running', row: 'Checks · running', line: 'Checks running: test suite, private-data scan' },
  { name: 'checks-passed', s: { stage: 'checks', who: 'eng2', checks: { state: 'passed', failed: [], pending: [], pr: 112 } },
    word: 'Checks passed', row: 'Checks · passed', line: 'Checks passed' },
  { name: 'checks-failed', s: { stage: 'checks', who: 'eng2', checks: { state: 'failed', failed: ['Test suite'], pending: [], pr: 112 } },
    word: 'Checks failed', row: 'Checks · failed', line: 'Checks failed: test suite' },
];
const MAIN = FRAMES[0];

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

const CARD = 'article:is([data-id="B5"], [data-id="eng2"]):has(button.strip)';
// B5's strip on eng2's card, the tooltip, and the contrasts
const read = p => p.evaluate(CARD => {
  const rgb = c => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = c => { const [r, g, b] = rgb(c).slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const behind = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (rgb(c).length === 3 || rgb(c)[3] === 1) return c; } return 'rgb(255, 255, 255)'; };
  const strip = s => s && { stage: s.dataset.stage, checks: s.dataset.checks ?? null, word: s.querySelector('.word')?.textContent, label: s.getAttribute('aria-label'),
    pips: s.querySelectorAll('.pips i').length, ratio: ratio(getComputedStyle(s.querySelector('.word')).color, behind(s)) };
  const strip0 = document.querySelector(CARD + ' button.strip');
  const t = document.querySelector('[role="tooltip"].stage-tip'), now = t?.querySelector('li[aria-current]');
  const r = t?.getBoundingClientRect();
  return {
    strip: strip(strip0),
    tip: t && { rows: [...t.querySelectorAll('li')].map(l => l.textContent), now: now?.textContent, line: t.querySelector('p')?.textContent,
      ratio: now ? ratio(getComputedStyle(now).color, behind(t)) : 0, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight },
    wide: document.documentElement.scrollWidth > innerWidth,
  };
}, CARD);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, distArg] = arg.split('=');
    const srv = await serve(path.resolve(distArg));
    for (const f of FRAMES) for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      const want = label === 'before' ? MAIN : f;
      state = { ...base, progress: { ...base.progress, stages: { ...base.progress.stages, B5: label === 'before' ? MAIN.s : f.s } } };
      const phone = w < 600, tag = `${label} ${f.name} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      // the started cards open (T57 folds them by default), as T52's captures
      await ctx.addInitScript(() => { try { localStorage.setItem('rm-started-open', '1'); } catch {} });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      if (phone) { await p.getByRole('button', { name: /^In progress/ }).first().tap(); await pause(900); }
      const card = p.locator(CARD).first();
      await card.scrollIntoViewIfNeeded(); await pause(300);
      const strip = card.locator('.strip');
      if (phone) await strip.tap(); else await strip.click();
      await pause(400);
      const v = await read(p);
      check(v.strip?.stage === (label === 'before' ? 'review' : f.s.stage) && v.strip?.word === want.word, `${tag}: B5's strip says ${v.strip?.word} (${v.strip?.stage}${v.strip?.checks ? ', ' + v.strip.checks : ''})`);
      if (label === 'after') {
        check(v.strip?.pips === 7, `${tag}: seven pips (${v.strip?.pips})`);
        check((v.strip?.checks ?? null) === (f.s.checks?.state ?? null), `${tag}: data-checks ${v.strip?.checks}`);
      }
      check(v.tip?.now === (label === 'before' ? 'Review' : want.row) && v.tip?.line === want.line, `${tag}: the tooltip's row "${v.tip?.now}", its line "${v.tip?.line}"`);
      check(!!v.tip?.inside, `${tag}: the tooltip inside the window`);
      check((v.strip?.ratio ?? 0) >= 4.5, `${tag}: the strip's word at ${v.strip?.ratio?.toFixed(2)}:1 on its card`);
      check((v.tip?.ratio ?? 0) >= 4.5, `${tag}: the tooltip's current row at ${v.tip?.ratio?.toFixed(2)}:1`);
      check(!v.wide, `${tag}: no sideways scroll`);
      // the card and its tooltip, with a margin
      const clip = await p.evaluate(CARD => {
        const a = document.querySelector(CARD).getBoundingClientRect(), t = document.querySelector('.stage-tip')?.getBoundingClientRect() ?? a;
        const x = Math.max(0, Math.min(a.left, t.left) - 16), y = Math.max(0, Math.min(a.top, t.top) - 16);
        return { x, y, width: Math.min(innerWidth, Math.max(a.right, t.right) + 16) - x, height: Math.min(innerHeight, Math.max(a.bottom, t.bottom) + 16) - y };
      }, CARD);
      await p.screenshot({ path: `${out}/${f.name}-${w}-${theme}-${label}.png`, clip });
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t494-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
