#!/usr/bin/env node
// T203: the usage popover when Claude's limits are missing (a rate-limited probe, no earlier limits) and when they are
// kept from an earlier read 40 minutes ago (the latest probe rate-limited), before (main's page) and after (this
// branch's) with the same fixtures, at 402 x 874 (touch) light and dark, and 1440 x 900 light. The fixture records are
// the collector's shape (T188, plus T203's probeError and limitsUpdatedAt), read through this tree's readUsage.
//   node e2e/t203-capture.mjs <out> <dist> <before|after>
// Frames into <out>: <scene>-<w>-<theme>-<tag>.png, the popover open, scenes "missing" and "kept". Checks on the after
// run: the reason under the note; the kept limits' age in amber; neither on a healthy record. Exits non-zero on a FAIL
// or a page error. T184's notes on its fixtures follow.
//
// The PC has no Omarchy files: the usage records here are fixtures in the real records' shapes (claude.json,
// codex.json: limits, recentDays, tierLabel, updatedAt…), the numbers changed and the times set from now, served
// through the real route's reader (core/board/usage.mjs readUsage), so what the page gets is what /api/usage answers.
// Frames into <out>: header-<w>-<theme>-<tag>.png (every run), and on the after run popover-<w>-<theme>-after.png (the
// popover open, each agent's tokens by day closed), days-<w>-<theme>-after.png (Claude's tokens by day opened), urgent-<w>-<theme>-after.png (Codex's session at 94%: the ring and the limit in the urgent colour),
// stale-402-light-after.png (Claude's record two hours old). Checks on the after run: the ring is there with records
// and gone without; its fill and tone; the popover's limits, countdowns, days and updated lines; it fits the phone's
// width; the stale line. Lines into stdout; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';
import { readUsage } from '../../core/board/usage.mjs';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t203-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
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
const claude = (o = {}) => ({
  activeDates: [], activeDays: 21, authHelpText: 'Run `claude auth login` to restore authoritative usage.', hasLocalStats: true, id: 'claude',
  limits: [
    { label: 'Weekly (7-day)', percent: 0.58, resetsAt: iso(2 * 24 * H + 4 * H + 12 * M) },
    { label: 'Fable Weekly', percent: 0.21, resetsAt: iso(2 * 24 * H + 4 * H + 12 * M), title: 'Fable Weekly' },
  ],
  modelUsage: { 'claude-opus-5-5': { cacheCreationInputTokens: 1200, cacheReadInputTokens: 340000, inputTokens: 90, outputTokens: 5100 } },
  name: 'Claude Code', ready: true, recentDays: week([0, 512_400_000, 1_402_000_000, 1_988_000_000, 2_210_500_000, 1_150_000_000, 389_200_000]),
  schemaVersion: 1, tierLabel: 'Max 20x', todayPrompts: 2100, todaySessions: 18, todayTokensByModel: { 'claude-opus-5-5': 389_200_000 },
  todayTotalTokens: 389_200_000, totalPrompts: 50000, totalSessions: 300, updatedAt: iso(-4 * M), usageStatusText: '', ...o,
});
const codex = (o = {}) => ({
  schemaVersion: 1, id: 'codex', name: 'Codex', updatedAt: iso(-3 * M), ready: true, hasLocalStats: true, todayPrompts: 80, todaySessions: 12,
  todayTotalTokens: 2_410_000, todayTokensByModel: { 'gpt-6.2-astra': 2_410_000 },
  recentDays: week([0, 18_300_000, 7_120_000, 4_900_000, 0, 960_000, 2_410_000]), totalPrompts: 5000, totalSessions: 700, activeDays: 14, activeDates: [],
  modelUsage: { 'gpt-6.2-astra': { inputTokens: 3_000_000, outputTokens: 150_000, cacheReadInputTokens: 40_000_000, cacheCreationInputTokens: 0 } },
  limits: [{ label: '5h window', percent: 0.12, resetsAt: iso(3 * H + 20 * M) }, { label: 'Weekly (7-day)', percent: 0.31, resetsAt: iso(6 * 24 * H + 2 * H) }],
  tierLabel: 'plus', usageStatusText: '', authHelpText: 'Run `codex login` to authenticate.', ...o,
});
const RATE = "Anthropic's usage endpoint is rate limiting checks right now.";
const SCENES = {
  normal: { claude: claude(), codex: codex() },
  missing: { claude: claude({ limits: [], usageStatusText: 'Claude limits unavailable', authHelpText: RATE, probeError: RATE, updatedAt: iso(-1 * M) }), codex: codex() },
  kept: { claude: claude({ probeError: RATE, limitsUpdatedAt: iso(-40 * M), updatedAt: iso(-1 * M) }), codex: codex() },
};
const usageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't203-usage-'));
process.on('exit', () => fs.rmSync(usageRoot, { recursive: true, force: true }));
for (const [name, recs] of Object.entries(SCENES)) {
  fs.mkdirSync(path.join(usageRoot, name));
  for (const [id, rec] of Object.entries(recs)) fs.writeFileSync(path.join(usageRoot, name, `${id}.json`), JSON.stringify(rec));
}
let scene = 'normal';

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

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const log = l => console.log(l);
const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h, theme] of [[402, 874, 'light'], [402, 874, 'dark'], [1440, 900, 'light']]) {
    const phone = w < 600, t = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${t}: ${e.message}`));
    const ring = p.locator('header [data-usage] > button');
    const load = async (s) => { scene = s; await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1400); };
    const open = async () => { await (phone ? ring.tap() : ring.click()); await pause(900); };
    const claudeText = (sel) => p.evaluate((sel) => [...document.querySelectorAll(`[data-usage-menu] [data-usage-agent="Claude Code"] ${sel}`)].map(e => e.textContent), sel);
    const ink = (sel, v) => p.evaluate(([sel, v]) => {
      const el = document.querySelector('[data-usage-menu] ' + sel), probe = document.createElement('span');
      probe.style.color = `var(${v})`; document.querySelector('[data-usage-menu]').append(probe);
      const got = [el ? getComputedStyle(el).color : null, getComputedStyle(probe).color]; probe.remove(); return got;
    }, [sel, v]);
    const fits = () => p.evaluate(() => { const r = document.querySelector('[data-usage-menu] [role="dialog"]')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; });

    for (const s of ['missing', 'kept']) {
      await load(s); await open();
      await p.screenshot({ path: `${out}/${s}-${w}-${theme}-${tag}.png` });
      if (!after) { log(`${t}: ${s} (before)`); continue; }
      const help = await claudeText('[data-usage-help]'), age = await claudeText('[data-usage-limits-stale]');
      check(`${t} ${s}: the reason shows (${help})`, JSON.stringify(help) === JSON.stringify([RATE]), help);
      check(`${t} ${s}: on screen, the page no wider`, await fits());
      if (s === 'missing') {
        check(`${t} missing: the note above it`, (await p.locator('[data-usage-menu] [data-usage-agent="Claude Code"]').innerText()).includes('Claude limits unavailable'));
        check(`${t} missing: no age line with no limits`, age.length === 0, age);
      } else {
        check(`${t} kept: the limits' age (${age})`, JSON.stringify(age) === '["Limits from 40m ago"]', age);
        const [line, amber] = await ink('[data-usage-limits-stale]', '--rm-amber');
        check(`${t} kept: the age in the board's amber`, line === amber, [line, amber]);
        const limits = await claudeText('[data-usage-limit]');
        check(`${t} kept: the kept limits still drawn`, limits.length === 2, limits);
      }
    }
    if (after) {
      await load('normal'); await open();
      const help = await claudeText('[data-usage-help]'), age = await claudeText('[data-usage-limits-stale]');
      check(`${t} normal: no reason, no age on a healthy record`, help.length === 0 && age.length === 0, [help, age]);
    }
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
for (const e of errors) { failed = true; log('FAIL page error: ' + e); }
log(`t203-capture ${tag}: ${failed ? 'FAIL' : 'ok'}`);
process.exit(failed ? 1 : 0);
