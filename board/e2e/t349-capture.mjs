#!/usr/bin/env node
// T349: Claude's and Codex's usage rings side by side in one button beside the bell, captured before (main's page) and
// after (this branch's) with the same fixtures (T184's records: Claude's weekly at 58%, Codex's at 31%, its session 12%).
//   node e2e/t349-capture.mjs <out> <dist> <before|after>
// Frames into <out> (every run, the popover closed): head-1440-<theme>-<tag>.png (the header, light and
// dark) and menu-402-<theme>-<tag>.png (the phone menu open, light and dark); on the after run popover-1440-light-after.png
// (the popover open from the two rings). Checks on the after run: two rings with both records, Claude's then Codex's,
// each filled to its own fullest limit, in one button whose name says both; each urgent on its own; one ring with one
// record; none, no button; the bell and theme buttons' size unchanged from main's (passed in BEFORE_SIZES, read from the
// before run's sizes.json). Lines into stdout; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';
import { readUsage } from '../../core/board/usage.mjs';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t349-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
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
  both: { claude: claude(), codex: codex() },
  urgent: { claude: claude(), codex: codex({ limits: [{ label: '5h window', percent: 0.94, resetsAt: iso(1 * H + 5 * M) }, { label: 'Weekly (7-day)', percent: 0.48, resetsAt: iso(6 * 24 * H) }] }) },
  codex: { codex: codex() },
  none: {},
};
const usageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't349-usage-'));
process.on('exit', () => fs.rmSync(usageRoot, { recursive: true, force: true }));
for (const [name, recs] of Object.entries(SCENES)) {
  fs.mkdirSync(path.join(usageRoot, name));
  for (const [id, rec] of Object.entries(recs)) fs.writeFileSync(path.join(usageRoot, name, `${id}.json`), JSON.stringify(rec));
}
let scene = 'both';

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
const MENU = 'header button[aria-label="Menu"]', PANEL = '[data-menu-panel]';

const b = await chromium.launch({ executablePath: exe, headless: true });
const sizes = {};
try {
  // ---- desktop: the header's right end, light and dark
  for (const theme of ['light', 'dark']) {
    const w = 1440, h = 900, t = `${w} ${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme });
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
    await load('both');
    const head = await p.evaluate(() => {
      const r = el => { const x = el?.getBoundingClientRect(); return x ? [Math.round(x.left), Math.round(x.top), Math.round(x.width), Math.round(x.height)] : null; };
      const header = document.querySelector('header'), bell = document.querySelector('header [data-notify] > button'), usage = document.querySelector('header [data-usage] > button');
      return { header: r(header), bell: r(bell), usage: r(usage), theme: r(document.querySelector('header button[title="Light or dark"]')) };
    });
    sizes[theme] = head;
    log(`${t} boxes: ${JSON.stringify(head)}`);
    // the header, the screen's width (as T184's frames: a clip offset from the left came out blank)
    await p.locator('header').first().screenshot({ path: `${out}/head-${w}-${theme}-${tag}.png` });
    if (!after) { await ctx.close(); continue; }

    const before = process.env.BEFORE_SIZES ? JSON.parse(fs.readFileSync(process.env.BEFORE_SIZES, 'utf8'))[theme] : null;
    if (before) {
      check(`${t}: the bell's button is main's size`, JSON.stringify(head.bell?.slice(2)) === JSON.stringify(before.bell?.slice(2)), [head.bell, before.bell]);
      check(`${t}: the theme button is main's size`, JSON.stringify(head.theme?.slice(2)) === JSON.stringify(before.theme?.slice(2)), [head.theme, before.theme]);
      check(`${t}: the usage button keeps main's height`, head.usage?.[3] === before.usage?.[3], [head.usage, before.usage]);
    }
    check(`${t}: one button, before the bell`, (await button.count()) === 1 && head.usage[0] + head.usage[2] <= head.bell[0], head);
    const r2 = await rings();
    check(`${t}: two rings, Claude's (58%) then Codex's (31%), default tone`, r2.length === 2 && Math.abs(r2[0].arc - 58) < 0.01 && Math.abs(r2[1].arc - 31) < 0.01 && r2.every(r => r.tone === 'default'), r2);
    const label = await button.getAttribute('aria-label');
    check(`${t}: its name says both (${label})`, label === 'Usage: Claude Code 58% of weekly, Codex 31% of weekly', label);
    if (theme === 'light') {
      await button.click(); await pause(900);
      const agents = await p.evaluate(() => [...document.querySelectorAll('[data-usage-menu] [data-usage-agent]')].map(a => a.getAttribute('data-usage-agent')));
      check(`${t}: the rings open the popover, Claude then Codex`, JSON.stringify(agents) === '["Claude Code","Codex"]', agents);
      await p.screenshot({ path: `${out}/popover-${w}-${theme}-after.png` });
    }
    await load('urgent');
    const ru = await rings();
    check(`${t}: Codex at 94% turns its own ring urgent, Claude's stays default`, ru.length === 2 && ru[0].tone === 'default' && ru[1].tone === 'danger' && Math.abs(ru[1].arc - 94) < 0.01, ru);
    await load('codex');
    const r1 = await rings();
    check(`${t}: Codex's record only: one ring`, r1.length === 1 && Math.abs(r1[0].arc - 31) < 0.01 && (await button.getAttribute('aria-label')) === 'Usage: Codex 31% of weekly', r1);
    await load('none');
    check(`${t}: no records, no button; the bell stays`, (await p.locator('[data-usage]').count()) === 0 && (await p.locator('header [data-notify]').count()) === 1);
    await ctx.close();
  }

  // ---- the phone menu (402 x 874, touch): the usage row holds the same button
  for (const theme of ['light', 'dark']) {
    const t = `402 ${theme}`;
    const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: theme, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${t}: ${e.message}`));
    scene = 'both';
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.waitForFunction(() => !document.getElementById('rm-startup') && (document.querySelector('[data-wipe]')?.getAttribute('data-wipe') ?? 'idle') === 'idle', null, { timeout: 15000 }).catch(() => log(`${t}: the startup page didn't leave`));
    await pause(2200);
    await p.evaluate(() => document.fonts.ready);
    const isOpen = () => p.$(PANEL).then(Boolean);
    // the first tap after a load can miss in headless Chromium (T219): retried
    for (let i = 0; i < 4 && !(await isOpen()); i++) { const r = await p.locator(MENU).first().boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(900); }
    await pause(600);
    if (!(await isOpen())) { check(`${t}: the menu opens`, false); await ctx.close(); continue; }
    await p.screenshot({ path: `${out}/menu-402-${theme}-${tag}.png` });
    if (after) {
      const n = await p.evaluate(() => [...document.querySelectorAll('[data-menu-row="usage"] [data-usage] > button svg')].map(s => s.getAttribute('data-tone')));
      check(`${t}: the menu's usage row holds the two rings`, JSON.stringify(n) === '["default","default"]', n);
    }
    await ctx.close();
  }
} finally {
  await b.close();
  server.close();
}
fs.writeFileSync(`${out}/sizes-${tag}.json`, JSON.stringify(sizes));
for (const e of errors) { failed = true; log('FAIL page error: ' + e); }
log(`t349-capture ${tag}: ${failed ? 'FAIL' : 'ok'}`);
process.exit(failed ? 1 : 0);
