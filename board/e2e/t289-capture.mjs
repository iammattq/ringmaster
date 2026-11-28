#!/usr/bin/env node
// T289: a member that runs hidden (in tmux) has Watch on its In progress card; Watch opens its screen, read-only, in a
// panel that reads it every 3 s only while open, scrolls sideways in its own box (the page never does), closes on Esc
// or a tap outside, and offers Open terminal on the laptop (localhost) only. The same script makes the before (main's
// page) and the after, on the fixture server (fixture-server.mjs) with the sample's eng1 listed as hidden; the screen
// itself (/api/screen) is this script's, an invented 160-column member screen with colours:
//   node e2e/t289-capture.mjs <out> <dist> [before|after]
//   card-<w>-<theme>-<phase>.png    the board (1440 x 900, 2x; or 402 x 874, 3x) scrolled to eng1's card in the middle
//   eng1-<w>-<theme>-<phase>.png    eng1's card alone (16 px round it)
//   panel-<w>-<theme>.png           after only: Watch pressed, the panel at rest (main has no Watch)
//   panel-402-scrolled-<theme>.png  after only: its screen scrolled sideways to the end of the long line
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t289-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

// the sample, eng1 running hidden
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't289-'));
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({ ...raw, hidden: ['eng1'] }));

// an invented member screen, 160 columns: a tool call, a diff in colour, a long line, the prompt
const E = '\x1b[';
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.replace(/\x1b\[[0-9;]*m/g, '').length));
const SCREEN = [
  `${E}38;5;174m●${E}0m Reading the settings page's groups before the search box goes in.`,
  '',
  `${E}38;5;174m●${E}0m ${E}1mRead${E}0m(src/settings/groups.ts)`,
  `  ⎿  Read 84 lines`,
  '',
  `${E}38;5;174m●${E}0m ${E}1mUpdate${E}0m(src/settings/SettingsPage.tsx)`,
  `  ⎿  Updated src/settings/SettingsPage.tsx with 6 additions and 1 removal`,
  `      41  ${E}48;2;61;1;0m${E}38;2;255;220;220m-   return <List items={groups} />;${E}0m`,
  `      41  ${E}48;2;2;40;0m${E}38;2;220;255;220m+   const shown = query ? groups.filter(g => matches(g, query)) : groups;${E}0m`,
  `      42  ${E}48;2;2;40;0m${E}38;2;220;255;220m+   return <><SearchBox value={query} onChange={setQuery} /><List items={shown} /></>;${E}0m`,
  '',
  `${E}38;5;174m●${E}0m ${E}1mBash${E}0m(npx vitest run --maxWorkers=2 test/settings-search.test.ts)`,
  `  ⎿  ${E}32m✓${E}0m test/settings-search.test.ts (6 tests) 41ms ${E}2m· the long line goes on past the panel's width so its box scrolls sideways: groups, labels, keywords and aliases all match, case aside → end${E}0m`,
  `     ${E}1mTest Files${E}0m  ${E}1;32m1 passed${E}0m (1)`,
  '',
  `${E}38;5;174m✻${E}0m ${E}38;5;174mBuilding the search… ${E}0m${E}2m(42s · ↓ 1.2k tokens · esc to interrupt)${E}0m`,
  '',
  `${E}2m${'─'.repeat(160)}${E}0m`,
  pad('> ', 160),
  `${E}2m${'─'.repeat(160)}${E}0m`,
  `  ${E}2m⏵⏵ accept edits on (shift+tab to cycle)${E}0m`,
].join('\n');

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

/** A fresh fixture server, context and page; `/api/screen` answers the invented screen and counts its asks. */
const fresh = async ({ size, theme }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  const asks = [];
  await p.route('**/api/screen?*', r => { asks.push(Date.now()); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 160, at: new Date(Date.now() - 1000).toISOString() }) }); });
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    if (!phone) await p.mouse.move(w * 0.6, 40);
    await act(p, { w, h, phone, asks });
  } finally { await ctx.close(); srv.kill(); }
};
const box = (p, sel) => p.evaluate(s => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; }, sel);
// eng1's card (on B3, the settings page)
const eng1Card = p => p.evaluateHandle(() => document.querySelector('article[data-id="B3"]'));

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const name = `${size}-${theme}`;
      await fresh({ size, theme }, async (p, { w, h, phone, asks }) => {
        const card = await eng1Card(p);
        const el = card.asElement();
        must(!!el, `${name}: eng1's card is on the board`);
        if (!el) return;
        // its card in the middle of the window (at 1440 x 900 it starts below the fold), the same before and after
        await el.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(500);
        if (!phone) await p.mouse.move(w * 0.6, 40);
        await p.screenshot({ path: `${out}/card-${name}-${phaseArg}.png` });
        const r = await el.boundingBox();
        if (r) await p.screenshot({ path: `${out}/eng1-${name}-${phaseArg}.png`, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(w, r.width + 32), height: r.height + 32 } });
        const watch = await el.$('[data-watch-button]');
        const others = await p.$$eval('[data-watch-button]', bs => bs.length);
        must(!!watch && others === 1, `${name}: Watch on eng1's card (hidden), on no other card`, { others });
        must(asks.length === 0, `${name}: nothing reads a screen while the panel is closed`, asks.length);
        if (!after || !watch) return;

        await watch.click(); await pause(900);
        await p.screenshot({ path: `${out}/panel-${name}.png` });
        const panel = await p.evaluate(() => {
          const s = document.querySelector('[data-watch-screen]'), d = document.documentElement;
          return s && { title: document.getElementById(s.closest('[role="dialog"]')?.getAttribute('aria-labelledby') ?? '')?.textContent ?? null, overflow: s.scrollWidth > s.clientWidth, pageWide: d.scrollWidth > innerWidth, terminal: !!document.querySelector('[data-open-terminal]'), red: getComputedStyle(s.querySelector('span[style*="background"]') ?? s).backgroundColor, status: document.querySelector('[data-watch-status]')?.textContent };
        });
        const sb = await box(p, '[data-watch-screen]');
        console.log(`panel-${name}.png: ${JSON.stringify(panel)}, screen ${JSON.stringify(sb)}`);
        must(!!panel && /eng1's screen/.test(panel.title ?? ''), `${name}: the panel is eng1's screen`, panel?.title);
        must(!!panel && /Read-only/.test(panel.status ?? ''), `${name}: it says read-only and when it was read`, panel?.status);
        must(!!sb && sb.x >= 0 && sb.right <= w, `${name}: the screen's box fits the window`, sb);
        must(!!panel && panel.overflow && !panel.pageWide, `${name}: the 160 columns scroll sideways in their own box, never the page`, panel);
        must(!!panel && panel.terminal, `${name}: Open terminal shows on the laptop (localhost)`);
        if (phone) {
          await p.$eval('[data-watch-screen]', s => { s.scrollLeft = s.scrollWidth; }); await pause(300);
          await p.screenshot({ path: `${out}/panel-402-scrolled-${theme}.png` });
        }
        // it reads at once and every 3 s while open
        const opened = asks.length; await pause(6500);
        must(opened >= 1 && asks.length - opened >= 2 && asks.length - opened <= 3, `${name}: it reads the screen at once and every 3 s while open`, { opened, inSixAndAHalf: asks.length - opened });
        // Esc closes it, and then nothing reads
        await p.keyboard.press('Escape'); await pause(700);
        const closed = await p.evaluate(() => !document.querySelector('[data-watch-screen]'));
        const n = asks.length; await pause(4000);
        must(closed && asks.length === n, `${name}: Esc closes it; closed, nothing reads`, { closed, after: asks.length - n });
        // a tap outside closes it too
        await (await (await eng1Card(p)).asElement().$('[data-watch-button]')).click(); await pause(900);
        await p.mouse.click(phone ? 8 : 20, phone ? 8 : h - 20); await pause(700);
        must(await p.evaluate(() => !document.querySelector('[data-watch-screen]')), `${name}: a tap outside closes it`);
      });
    }
  }
  // 127.0.0.1 is the laptop too (the phone's tailnet name is the server's to refuse: test/board-screen.test.ts)
  if (after) {
    await fresh({ size: 1440, theme: 'dark' }, async p => {
      const url = new URL(p.url()); url.hostname = '127.0.0.1';
      await p.goto(url.href, { waitUntil: 'networkidle' }); await pause(1200);
      await (await (await eng1Card(p)).asElement().$('[data-watch-button]')).click(); await pause(900);
      must(await p.evaluate(() => !!document.querySelector('[data-open-terminal]')), '127.0.0.1: Open terminal shows (the laptop)');
    });
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t289-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
