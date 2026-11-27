#!/usr/bin/env node
// T184: the usage ring beside the bell and its popover, captured before (main's page) and after (this branch's) with
// the same fixtures, at 402 x 874 (touch) and 1440 x 900, light and dark.
//   node e2e/t184-capture.mjs <out> <dist> <before|after>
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
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t184-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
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
const SCENES = {
  normal: { claude: claude(), codex: codex() },
  urgent: { claude: claude(), codex: codex({ limits: [{ label: '5h window', percent: 0.94, resetsAt: iso(1 * H + 5 * M) }, { label: 'Weekly (7-day)', percent: 0.48, resetsAt: iso(6 * 24 * H) }] }) },
  stale: { claude: claude({ updatedAt: iso(-2 * H - 10 * M) }), codex: codex() },
  none: {},
};
const usageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't184-usage-'));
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
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, t = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${t}: ${e.message}`));
    const ring = p.locator('header [data-usage] > button');
    const load = async (s) => { scene = s; await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1400); };
    const header = async (file) => {
      const r = await p.locator('header').first().boundingBox();
      await p.screenshot({ path: `${out}/${file}`, clip: { x: 0, y: 0, width: w, height: Math.ceil(r.y + r.height) } });
    };
    const open = async () => { await (phone ? ring.tap() : ring.click()); await pause(900); };
    /** the computed colour of `sel` in the popover, and of the token `v` (a probe span painted with it) */
    const ink = (sel, v) => p.evaluate(([sel, v]) => {
      const el = document.querySelector('[data-usage-menu] ' + sel), probe = document.createElement('span');
      probe.style.color = `var(${v})`; document.querySelector('[data-usage-menu]').append(probe);
      const got = [el ? getComputedStyle(el).color : null, getComputedStyle(probe).color]; probe.remove(); return got;
    }, [sel, v]);
    const popover = () => p.evaluate(() => {
      const panel = document.querySelector('[data-usage-menu] [role="dialog"]'), menu = document.querySelector('[data-usage-menu]');
      if (!panel) return null;
      const r = menu.getBoundingClientRect();
      return {
        agents: [...panel.querySelectorAll('[data-usage-agent]')].map(a => a.getAttribute('data-usage-agent')),
        limits: [...panel.querySelectorAll('[data-usage-limit]')].map(l => l.innerText.replace(/\s+/g, ' ').trim()),
        urgent: [...panel.querySelectorAll('[data-usage-limit][data-urgent]')].map(l => l.getAttribute('data-usage-limit')),
        days: panel.querySelectorAll('[data-usage-day]').length, today: [...panel.querySelectorAll('[data-usage-day][data-today]')].map(d => d.innerText.replace(/\s+/g, ' ').trim()),
        updated: [...panel.querySelectorAll('[data-usage-updated]')].map(u => u.textContent), stale: panel.querySelectorAll('[data-usage-updated][data-stale]').length,
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], wide: document.documentElement.scrollWidth > innerWidth,
        scrolls: panel.scrollHeight > panel.clientHeight + 1,
        open: [...panel.querySelectorAll('[data-usage-days-toggle]')].map(b => b.getAttribute('aria-expanded') === 'true'),
        shown: [...panel.querySelectorAll('[data-usage-days] [role="region"]')].map(r => Math.round(r.getBoundingClientRect().height)),
      };
    });

    await load('normal');
    await header(`header-${w}-${theme}-${tag}.png`);
    if (!after) { log(`${t}: header (before)`); await ctx.close(); continue; }

    check(`${t}: the ring sits before the bell`, (await ring.count()) === 1 && await p.evaluate(() => {
      const u = document.querySelector('header [data-usage]'), bell = document.querySelector('header [data-notify]');
      return !!u && !!bell && u.getBoundingClientRect().right <= bell.getBoundingClientRect().left;
    }));
    const label = await ring.getAttribute('aria-label');
    check(`${t}: its name says the fullest limit (${label})`, label === "Usage: 58% of Claude Code's weekly limit", label);
    const arc = await ring.locator('svg [data-part="arc"]').getAttribute('stroke-dasharray');
    check(`${t}: the ring is filled to 58%, the default tone`, Math.abs(parseFloat(arc) - 58) < 0.01 && (await ring.locator('svg').getAttribute('data-tone')) === 'default', arc);

    await open();
    const n = await popover();
    log(`${t} popover: ${JSON.stringify(n)}`);
    check(`${t}: a section per agent, Claude first`, JSON.stringify(n?.agents) === '["Claude Code","Codex"]', n?.agents);
    check(`${t}: each limit's name, percent and countdown`, n?.limits[0] === 'Weekly 58% Resets in 2d 4h' && /^Fable Weekly 21% Resets in 2d 4h$/.test(n?.limits[1]) && /^Session 12% Resets in 3h (19|20)m$/.test(n?.limits[2]) && /^Weekly 31% Resets in 6d [12]h$/.test(n?.limits[3]), n?.limits);
    check(`${t}: tokens by day closed for each agent`, JSON.stringify(n?.open) === '[false,false]' && n?.shown.every(px => px === 0), [n?.open, n?.shown]);
    check(`${t}: updated lines, live`, n?.updated[0] === 'Updated 4m ago' && n?.stale === 0, n?.updated);
    check(`${t}: on screen, the page no wider`, !!n && n.box[0] >= 0 && n.box[2] <= w && n.box[3] <= h && !n.wide, n?.box);
    const [reset, faint] = await ink('[data-usage-limit] > span:last-child', '--color-text-faint');
    check(`${t}: the countdown in the faint ink (${reset})`, reset === faint, [reset, faint]);
    const [pct, plain] = await ink('[data-usage-percent]', '--color-text-default');
    check(`${t}: a percent under 90 in the default ink`, pct === plain, [pct, plain]);
    await p.screenshot({ path: `${out}/popover-${w}-${theme}-after.png` });
    const toggle = p.locator('[data-usage-agent="Claude Code"] [data-usage-days-toggle]');
    await (phone ? toggle.tap() : toggle.click()); await pause(700);
    const o = await popover();
    log(`${t} days open: ${JSON.stringify(o)}`);
    check(`${t}: a tap opens Claude's tokens by day, Codex's stays closed`, JSON.stringify(o?.open) === '[true,false]' && o?.shown[0] > 100 && o?.shown[1] === 0, [o?.open, o?.shown]);
    check(`${t}: seven days each, today bold at the bottom`, o?.days === 14 && o?.today[0] === 'Today 389.2M', o?.today);
    check(`${t}: opened, still on screen, the page no wider`, !!o && o.box[0] >= 0 && o.box[2] <= w && o.box[3] <= h && !o.wide, o?.box);
    await p.screenshot({ path: `${out}/days-${w}-${theme}-after.png` });

    await load('urgent');
    check(`${t}: at 94% the ring turns urgent`, (await ring.locator('svg').getAttribute('data-tone')) === 'danger' && (await ring.getAttribute('aria-label')) === "Usage: 94% of Codex's session limit");
    await open();
    const u = await popover();
    check(`${t}: Codex's session limit in the urgent colour`, JSON.stringify(u?.urgent) === '["Session"]', u?.urgent);
    const [hot, error] = await ink('[data-usage-limit][data-urgent] [data-usage-percent]', '--color-error-fg');
    check(`${t}: its 94% in the urgent ink (${hot})`, hot === error, [hot, error]);
    await p.screenshot({ path: `${out}/urgent-${w}-${theme}-after.png` });

    if (w === 402 && theme === 'light') {
      await load('stale');
      await open();
      const s = await popover();
      check(`${t}: a record two hours old says so`, s?.updated[0] === 'Last updated 2h 10m ago, not current' && s?.stale === 1, s?.updated);
      const [line, amber] = await ink('[data-usage-updated][data-stale]', '--rm-amber');
      check(`${t}: the stale line in the board's amber (${line})`, line === amber, [line, amber]);
      await p.screenshot({ path: `${out}/stale-402-light-after.png` });
    }
    await load('none');
    check(`${t}: no records, no ring`, (await p.locator('[data-usage]').count()) === 0 && (await p.locator('header [data-notify]').count()) === 1);
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
for (const e of errors) { failed = true; log('FAIL page error: ' + e); }
log(`t184-capture ${tag}: ${failed ? 'FAIL' : 'ok'}`);
process.exit(failed ? 1 : 0);
