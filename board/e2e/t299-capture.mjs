#!/usr/bin/env node
// T299: the Watch dialog never scrolls sideways. At 1440 (a large screen) it is wider than T289's 768 px (levain Modal
// size="6xl", 1152 px) and its text is sized so all 160 columns of the member's screen show, unwrapped, at 9 px or
// more; at 402 (the phone) the lines wrap. The same script makes the before (main's page: T289's sideways scroll) and
// the after, on the fixture server (fixture-server.mjs) with the sample's eng1 listed as hidden; /api/screen is this
// script's, T289's invented 160-column member screen:
//   node e2e/t299-capture.mjs <out> <dist> [before|after]
//   watch-<w>-<theme>-<phase>.png   Watch open on eng1 (1440 x 900, 2x; or 402 x 874, 3x), the dialog at rest
//   watch-402-<theme>-<phase>-end.png  the phone's screen box scrolled to its end (the last lines)
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t299-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't299-'));
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({ ...raw, hidden: ['eng1'] }));

// T289's invented member screen, 160 columns: a tool call, a diff in colour, a long line, the prompt. Its long line
// now ends at column 160 (T289's ran to 191, which a 160-column pane never sends); it and the rules run the full 160,
// so a line that wraps or is cut off shows.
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
  `  ⎿  ${E}32m✓${E}0m test/settings-search.test.ts (6 tests) 41ms ${E}2m· a long line that runs to the pane's last column: groups, labels, keywords and aliases all match, case aside${E}0m`,
  `     ${E}1mTest Files${E}0m  ${E}1;32m1 passed${E}0m (1)`,
  '',
  `${E}38;5;174m✻${E}0m ${E}38;5;174mBuilding the search… ${E}0m${E}2m(42s · ↓ 1.2k tokens · esc to interrupt)${E}0m`,
  '',
  `${E}2m${'─'.repeat(160)}${E}0m`,
  pad('> ', 160),
  `${E}2m${'─'.repeat(160)}${E}0m`,
  `  ${E}2m⏵⏵ accept edits on (shift+tab to cycle)${E}0m`,
].join('\n');
for (const l of SCREEN.split('\n')) if ([...l.replace(/\x1b\[[0-9;]*m/g, '')].length > 160) throw new Error('a fixture line is over 160 columns: ' + l);

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 1280: { w: 1280, h: 800, scale: 1 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

/** Watch opened on eng1's card in a fresh fixture server, context and page; `act` gets the page with the dialog at rest. */
const watched = async ({ size, theme }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  await p.route('**/api/screen?*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 160, at: new Date(Date.now() - 1000).toISOString() }) }));
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    const watch = p.locator('article[data-id="B3"] [data-watch-button]');
    await watch.scrollIntoViewIfNeeded(); await watch.click(); await pause(1200);
    if (!phone) await p.mouse.move(w - 4, h - 4);
    await act(p, { w, h, phone });
  } finally { await ctx.close(); srv.kill(); }
};

/** The dialog and its screen, measured: sizes, any sideways overflow, the text size, and lines that wrapped. */
const measure = p => p.evaluate(() => {
  const s = document.querySelector('[data-watch-screen]'), pre = s?.querySelector('pre'), d = s?.closest('[role="dialog"]');
  if (!s || !pre || !d) return null;
  const dr = d.getBoundingClientRect(), lh = parseFloat(getComputedStyle(pre).lineHeight);
  const rows = [...pre.children].filter(e => e.tagName === 'DIV');
  return {
    dialog: { x: Math.round(dr.x), w: Math.round(dr.width), right: Math.round(dr.right) },
    sideways: s.scrollWidth > s.clientWidth, pageWide: document.documentElement.scrollWidth > innerWidth,
    fit: s.getAttribute('data-fit'), font: parseFloat(getComputedStyle(pre).fontSize), white: getComputedStyle(pre).whiteSpace,
    wrapped: rows.filter(r => r.getBoundingClientRect().height > lh * 1.5).length, rows: rows.length,
    // the right end of the 160-column rule against the box's inside edge
    ruleEnd: (() => { const r = rows.find(x => x.textContent?.startsWith('─'.repeat(160))); if (!r) return null; const g = document.createRange(); g.selectNodeContents(r); return Math.round(g.getBoundingClientRect().right); })(),
    boxRight: Math.round(s.getBoundingClientRect().left + s.clientWidth),
  };
});

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const name = `${size}-${theme}`;
      await watched({ size, theme }, async (p, { w, phone }) => {
        const m = await measure(p);
        console.log(`watch-${name}-${phaseArg}: ${JSON.stringify(m)}`);
        await p.screenshot({ path: `${out}/watch-${name}-${phaseArg}.png` });
        must(!!m && !m.sideways && !m.pageWide, `${name}: no sideways scroll, in the screen's box or the page`, m && { sideways: m.sideways, pageWide: m.pageWide });
        if (!m) return;
        if (phone) {
          must(m.fit === 'wrap' && m.white === 'pre-wrap' && m.wrapped > 0, `${name}: the lines wrap`, { fit: m.fit, white: m.white, wrapped: m.wrapped });
          must(m.dialog.x >= 0 && m.dialog.right <= w, `${name}: the dialog fits the window`, m.dialog);
          await p.$eval('[data-watch-screen]', s => { s.scrollTop = s.scrollHeight; }); await pause(300);
          await p.screenshot({ path: `${out}/watch-${name}-${phaseArg}-end.png` });
        } else {
          must(m.dialog.w > 768 && m.dialog.w <= 1152, `${name}: the dialog is wider than T289's 768 px, at most 6xl's 1152`, m.dialog);
          must(m.fit !== 'wrap' && m.font >= 9, `${name}: the text is fitted, 9 px or more`, { fit: m.fit, font: m.font });
          must(m.wrapped === 0 && m.ruleEnd !== null && m.ruleEnd <= m.boxRight, `${name}: all 160 columns show: no line wraps, the 160-column rule ends inside the box`, { wrapped: m.wrapped, ruleEnd: m.ruleEnd, boxRight: m.boxRight });
        }
      });
    }
  }
  // 1280: the smallest large screen keeps a gutter round the wider dialog
  await watched({ size: 1280, theme: 'dark' }, async (p, { w }) => {
    const m = await measure(p);
    console.log(`watch-1280-dark-${phaseArg}: ${JSON.stringify(m)}`);
    await p.screenshot({ path: `${out}/watch-1280-dark-${phaseArg}.png` });
    must(!!m && m.dialog.x >= 48 && w - m.dialog.right >= 48, '1280: a gutter of 48 px or more each side', m?.dialog);
    must(!!m && !m.sideways && m.wrapped === 0 && m.font >= 9, '1280: fitted, no wrap, no sideways scroll', m && { font: m.font, wrapped: m.wrapped, sideways: m.sideways });
  });
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t299-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
