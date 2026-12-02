#!/usr/bin/env node
// T409: Gemini's usage as a third ring beside Claude's and Codex's, and each agent's Session and Weekly bars side by
// side in the popover, captured before (main's page) and after (this branch's) with the same fixtures (T349's Claude
// and Codex records, Claude's given its 5-hour window; Gemini's Session 37%, Weekly 9%, as agy -p /usage reads).
//   node e2e/t409-capture.mjs <out> <dist> <before|after>
// Frames into <out>, at 1440 x 900 and 390 x 844 (touch), light and dark: head-<w>-<theme>-<tag>.png (the header with
// the button) and popover-<w>-<theme>-<tag>.png (the popover open). Checks on the after run: three rings, Gemini's last
// at its 37%; the popover holds Claude, Codex, Gemini; each agent's Session and Weekly share a row (same top, side by
// side) and nothing in the two columns overflows or is cut; the popover on screen; with no Gemini record, two rings.
// Lines into stdout; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';
import { readUsage } from '../../core/board/usage.mjs';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t409-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);

// ---- the usage fixtures: the real records' shapes, invented numbers, times from now
const H = 3600_000, M = 60_000, now = Date.now();
const iso = ms => new Date(now + ms).toISOString();
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const week = counts => counts.map((n, i) => ({ date: ymd(new Date(now - (counts.length - 1 - i) * 24 * H)), messageCount: n }));
const claude = () => ({
  id: 'claude', name: 'Claude Code', updatedAt: iso(-4 * M), tierLabel: 'Max 20x', usageStatusText: '', authHelpText: 'Run `claude auth login` to restore authoritative usage.',
  limits: [
    { label: 'Session (5-hour)', percent: 0.24, resetsAt: iso(2 * H + 10 * M) },
    { label: 'Weekly (7-day)', percent: 0.58, resetsAt: iso(2 * 24 * H + 4 * H + 12 * M) },
    { label: 'Fable Weekly', percent: 0.21, resetsAt: iso(2 * 24 * H + 4 * H + 12 * M), title: 'Fable Weekly' },
  ],
  recentDays: week([0, 512_400_000, 1_402_000_000, 1_988_000_000, 2_210_500_000, 1_150_000_000, 389_200_000]),
});
const codex = () => ({
  id: 'codex', name: 'Codex', updatedAt: iso(-3 * M), tierLabel: 'plus', usageStatusText: '', authHelpText: 'Run `codex login` to authenticate.',
  limits: [{ label: '5h window', percent: 0.12, resetsAt: iso(3 * H + 20 * M) }, { label: 'Weekly (7-day)', percent: 0.31, resetsAt: iso(6 * 24 * H + 2 * H) }],
  recentDays: week([0, 18_300_000, 7_120_000, 4_900_000, 0, 960_000, 2_410_000]),
});
const gemini = () => ({
  id: 'gemini', name: 'Gemini', updatedAt: iso(-2 * M), tierLabel: '', usageStatusText: '', authHelpText: "Run `agy` and sign in to restore Gemini's limits.",
  limits: [{ label: 'Session (5-hour)', percent: 0.37, resetsAt: iso(4 * H + 36 * M) }, { label: 'Weekly (7-day)', percent: 0.09, resetsAt: iso(6 * 24 * H + 23 * H) }],
  recentDays: week([0, 0, 3_100_000, 0, 1_250_000, 8_400_000, 2_020_000]),
});
const SCENES = {
  all: { claude: claude(), codex: codex(), gemini: gemini() },
  two: { claude: claude(), codex: codex() },
};
const usageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't409-usage-'));
process.on('exit', () => fs.rmSync(usageRoot, { recursive: true, force: true }));
for (const [name, recs] of Object.entries(SCENES)) {
  fs.mkdirSync(path.join(usageRoot, name));
  for (const [id, rec] of Object.entries(recs)) fs.writeFileSync(path.join(usageRoot, name, `${id}.json`), JSON.stringify(rec));
}
let scene = 'all';

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/usage') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(readUsage(path.join(usageRoot, scene)))); }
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

const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const log = l => console.log(l);
const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, t = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${t}: ${e.message}`));
    const button = p.locator('header [data-usage] > button');
    // the startup page (T185, until the first state) and the launch wipe (T260) come first: wait until both are gone
    const load = async (s) => {
      scene = s; await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.waitForFunction(() => !document.getElementById('rm-startup') && (document.querySelector('[data-wipe]')?.getAttribute('data-wipe') ?? 'idle') === 'idle', null, { timeout: 15000 }).catch(() => log(`${t}: the startup page didn't leave`));
      await pause(1400); await p.evaluate(() => document.fonts.ready);
    };
    const rings = () => p.evaluate(() => [...document.querySelectorAll('header [data-usage] > button svg')].map(s => ({
      tone: s.getAttribute('data-tone'), arc: parseFloat(s.querySelector('[data-part="arc"]')?.getAttribute('stroke-dasharray') ?? '0'),
    })));
    await load('all');
    await p.locator('header').first().screenshot({ path: `${out}/head-${w}-${theme}-${tag}.png` });
    await (phone ? button.tap() : button.click()); await pause(900);
    await p.screenshot({ path: `${out}/popover-${w}-${theme}-${tag}.png` });
    if (!after) { log(`${t}: frames (before)`); await ctx.close(); continue; }

    const r3 = await rings();
    check(`${t}: three rings, Gemini's last at 37%`, r3.length === 3 && Math.abs(r3[2].arc - 37) < 0.01 && r3.every(r => r.tone === 'default'), r3);
    const agents = await p.evaluate(() => [...document.querySelectorAll('[data-usage-menu] [data-usage-agent]')].map(a => a.getAttribute('data-usage-agent')));
    check(`${t}: the popover holds Claude, Codex, Gemini`, JSON.stringify(agents) === '["Claude Code","Codex","Gemini"]', agents);
    const rows = await p.evaluate(() => [...document.querySelectorAll('[data-usage-menu] [data-usage-agent]')].map(a => {
      const cells = [...a.querySelectorAll('[data-usage-limit]')], box = (e) => e.getBoundingClientRect();
      const [s, wk] = cells;
      const cut = [...a.querySelectorAll('[data-usage-limit] span')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
      return { agent: a.getAttribute('data-usage-agent'), titles: cells.map(c => c.getAttribute('data-usage-limit')),
        sameRow: !!s && !!wk && Math.abs(box(s).top - box(wk).top) < 1 && box(s).right <= box(wk).left, widths: cells.map(c => Math.round(box(c).width)), cut };
    }));
    log(`${t} rows: ${JSON.stringify(rows)}`);
    check(`${t}: each agent's Session beside its Weekly on one row`, rows.length === 3 && rows.every(r => r.titles[0] === 'Session' && r.titles[1] === 'Weekly' && r.sameRow), rows);
    check(`${t}: nothing in the two columns is cut`, rows.every(r => r.cut.length === 0), rows);
    const fits = await p.evaluate(() => { const r = document.querySelector('[data-usage-menu] [role="dialog"]')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; });
    check(`${t}: the popover on screen, the page no wider`, fits);
    await load('two');
    const r2 = await rings();
    check(`${t}: no Gemini record: two rings`, r2.length === 2, r2);
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
for (const e of errors) { failed = true; log('FAIL page error: ' + e); }
log(`t409-capture ${tag}: ${failed ? 'FAIL' : 'ok'}`);
process.exit(failed ? 1 : 0);
