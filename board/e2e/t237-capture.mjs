#!/usr/bin/env node
// T237: the phone menu covers the header bar and holds what the bar does (Projects as a sub menu, the usage ring, the
// bell); no light glow under it in dark; its ground is one token (--rm-menu-bg) with options for the designer's pick.
// On the fixture server at 402 x 874 (touch, 2x), light and dark, the same script before (main) and after. /api/usage is
// answered with invented records in the real records' shapes (through core/board/usage.mjs readUsage, as T184's
// capture), so the ring is in the bar on both runs.
// Frames into <out>:
//   open-402-<mode>-<tag>.png: the menu open, settled (both runs: the before/after pair);
//   after only: projects-402-<mode>-after.png (the Projects sub menu open; no before, it's new),
//   usage-402-<mode>-after.png and notify-402-<mode>-after.png (the ring's and the bell's pop-overs opened from their rows),
//   bg-<option>-402-<mode>-after.png (the menu on each ground option) and bg-overview-after.png (all of them, light over dark).
// Checks, after only (PASS or FAIL): the panel covers the bar from the screen's top; its rows are the bar's items and
// the rest; the X, Escape and a tap on the dim close it, focus back on the menu button; Projects opens the list, back
// returns, a project switches the board (its name in the bar) and closes the menu; the ring's and the bell's pop-overs
// open from their rows, unclipped; in dark the panel has no shadow, in light it keeps levain's. Review round 1: Escape
// from the Projects list and a pick from it leave focus on the menu button; a touch swipe up closes it; each project's
// working ring sits in the same column.
//   node e2e/t237-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readUsage } from '../../core/board/usage.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t237-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
let failed = false;
const log = l => console.log(l);
const check = (name, ok, got) => { if (!ok) failed = true; log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const VIEW = { width: 402, height: 874 };
const MENU = 'header button[aria-label="Menu"]', PANEL = '[data-menu-panel]';
const OPTIONS = ['canvas', 'section', 'card', 'elevated'];

// ---- the usage records (T184's shapes, invented numbers, times from now)
const H = 3600_000, M = 60_000, now = Date.now();
const iso = ms => new Date(now + ms).toISOString();
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const week = counts => counts.map((n, i) => ({ date: ymd(new Date(now - (counts.length - 1 - i) * 24 * H)), messageCount: n }));
const recs = {
  claude: { schemaVersion: 1, id: 'claude', name: 'Claude Code', ready: true, hasLocalStats: true, tierLabel: 'Max 20x', updatedAt: iso(-4 * M), usageStatusText: '', authHelpText: '',
    limits: [{ label: 'Weekly (7-day)', percent: 0.58, resetsAt: iso(2 * 24 * H + 4 * H) }], recentDays: week([0, 512_400_000, 1_402_000_000, 1_988_000_000, 2_210_500_000, 1_150_000_000, 389_200_000]),
    todayTotalTokens: 389_200_000, todayTokensByModel: {}, modelUsage: {}, todayPrompts: 0, todaySessions: 0, totalPrompts: 0, totalSessions: 0, activeDays: 0, activeDates: [] },
  codex: { schemaVersion: 1, id: 'codex', name: 'Codex', ready: true, hasLocalStats: true, tierLabel: 'plus', updatedAt: iso(-3 * M), usageStatusText: '', authHelpText: '',
    limits: [{ label: '5h window', percent: 0.12, resetsAt: iso(3 * H + 20 * M) }], recentDays: week([0, 18_300_000, 7_120_000, 4_900_000, 0, 960_000, 2_410_000]),
    todayTotalTokens: 2_410_000, todayTokensByModel: {}, modelUsage: {}, todayPrompts: 0, todaySessions: 0, totalPrompts: 0, totalSessions: 0, activeDays: 0, activeDates: [] },
};
const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 't237-usage-'));
process.on('exit', () => fs.rmSync(usageDir, { recursive: true, force: true }));
for (const [id, rec] of Object.entries(recs)) fs.writeFileSync(path.join(usageDir, `${id}.json`), JSON.stringify(rec));
const usage = JSON.stringify(readUsage(usageDir));

const b = await chromium.launch({ executablePath: exe, headless: true });

async function load(mode) {
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag} ${mode}: ${e.message}`));
  await p.route('**/api/usage', r => r.fulfill({ status: 200, contentType: 'application/json', body: usage }));
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
  await pause(2200); // the logo slides away for the menu icon
  await p.evaluate(() => document.fonts.ready);
  return { ctx, p };
}
const tapOn = async (p, sel) => { const r = await p.locator(sel).first().boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
const isOpen = p => p.$(PANEL).then(Boolean);
/** Opens the menu and waits for it to settle. The first tap after a load can miss in headless Chromium (T219): retried. */
async function open(p) {
  for (let i = 0; i < 4 && !(await isOpen(p)); i++) { await tapOn(p, MENU); await pause(900); }
  await pause(600);
  return isOpen(p);
}
async function closed(p) { await pause(700); return !(await isOpen(p)); }
const focusIsMenuButton = p => p.evaluate(sel => document.activeElement === document.querySelector(sel), MENU);
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png` });

for (const mode of ['light', 'dark']) {
  const { ctx, p } = await load(mode);
  const opened = await open(p);
  if (!opened) { check(`${mode}: the menu opens`, false); await ctx.close(); continue; }
  await shot(p, `open-402-${mode}-${tag}`);
  log(`INFO ${tag}: open-402-${mode}-${tag}.png`);
  if (!after) { await ctx.close(); continue; }

  // ---- covers the bar
  const geo = await p.evaluate(sel => {
    const panel = document.querySelector(sel).getBoundingClientRect(), header = document.querySelector('header').getBoundingClientRect();
    return { top: panel.top, bottom: panel.bottom, width: panel.width, headerBottom: header.bottom };
  }, PANEL);
  check(`${mode}: the panel covers the bar from the screen's top, the screen's width`, geo.top === 0 && geo.bottom > geo.headerBottom && Math.round(geo.width) === VIEW.width, geo);
  const covered = await p.evaluate(() => {
    const r = document.querySelector('header [data-menu-button]').getBoundingClientRect();
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-menu-panel]');
  });
  check(`${mode}: the header's menu button is under the panel`, covered);
  const rows = await p.$$eval('[data-menu-row]', els => els.filter(e => getComputedStyle(e).display !== 'none').map(e => e.dataset.menuRow));
  check(`${mode}: its rows are the bar's and the rest`, JSON.stringify(rows) === JSON.stringify(['top', 'projects', 'work', 'releases', 'metrics', 'usage', 'notify', 'theme', 'version']), rows);
  const inMenu = await p.evaluate(() => ({ ring: !!document.querySelector('[data-menu-row="usage"] [data-usage]'), bell: !!document.querySelector('[data-menu-row="notify"] [data-notify]'), barRing: !!document.querySelector('header [data-usage]'), barBell: !!document.querySelector('header [data-notify]') }));
  check(`${mode}: the ring and the bell are in their rows, not left in the bar`, inMenu.ring && inMenu.bell && !inMenu.barRing && !inMenu.barBell, inMenu);

  // ---- the shadow
  const shadow = await p.$eval(PANEL, e => getComputedStyle(e).boxShadow);
  // Tailwind's shadow-none computes as its layers, each transparent and zero-sized
  const noShadow = shadow === 'none' || shadow.split(/,(?![^(]*\))/).every(l => /rgba\(0, 0, 0, 0\)/.test(l));
  if (mode === 'dark') check('dark: no shadow under the panel', noShadow, shadow);
  else check('light: the panel keeps levain\'s shadow', !noShadow, shadow);

  // ---- the ring's and the bell's pop-overs, from their rows
  for (const [row, name] of [['usage', 'usage'], ['notify', 'notify']]) {
    await tapOn(p, `[data-menu-row="${row}"] .pool-button`);
    await pause(800);
    const pop = await p.evaluate(r => {
      const m = document.querySelector(`[data-menu-row="${r}"] .pool-menu[data-grown]`);
      if (!m) return null;
      const b = m.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + Math.min(b.height - 4, 40);
      return { shown: !!document.elementFromPoint(x, y)?.closest('.pool-menu'), height: Math.round(b.height) };
    }, row);
    check(`${mode}: the ${name} row opens its pop-over, unclipped`, !!pop?.shown, pop);
    await shot(p, `${name}-402-${mode}-after`);
    await p.keyboard.press('Escape'); // closes the pop-over only
    await pause(500);
    check(`${mode}: Escape in the ${name} pop-over leaves the menu open`, await isOpen(p));
  }

  // ---- the Projects sub menu
  await tapOn(p, '[data-menu-row="projects"]');
  await pause(900);
  const list = await p.$$eval('[data-menu-project]', els => els.map(e => [e.dataset.menuProject, e.getAttribute('aria-current')]));
  check(`${mode}: Projects opens the list, the current one marked`, list.length === 2 && list[0][1] === 'true', list);
  const rings = await p.$$eval('[data-menu-project]', els => els.map(e => Math.round(e.querySelector('.marks')?.getBoundingClientRect().left ?? -1)));
  // the marks' box, not the ring's: a working ring spins, its rotated box shifts by a few px
  check(`${mode}: each project's ring and marks sit in the same columns`, rings.length === 2 && rings[0] === rings[1] && rings[0] > 0, rings);
  check(`${mode}: focus goes to the current project`, await p.evaluate(() => document.activeElement?.getAttribute('aria-current') === 'true'));
  await shot(p, `projects-402-${mode}-after`);
  await tapOn(p, '[data-menu-row="back"]');
  await pause(700);
  check(`${mode}: back returns to the menu`, !!(await p.$('[data-menu-row="work"]')) && !(await p.$('[data-menu-project]')));

  // ---- the ground options
  for (const o of OPTIONS) {
    await p.evaluate(v => document.body.style.setProperty('--rm-menu-bg', `var(--color-surface-${v})`), o);
    await pause(150);
    await shot(p, `bg-${o}-402-${mode}-after`);
  }
  await p.evaluate(() => document.body.style.removeProperty('--rm-menu-bg'));

  // ---- the ways it closes
  await tapOn(p, '[data-menu-close]');
  check(`${mode}: the X closes it`, await closed(p));
  check(`${mode}: focus back on the menu button after the X`, await focusIsMenuButton(p));
  const barBack = await p.evaluate(() => !!document.querySelector('header [data-usage]') && !!document.querySelector('header [data-notify]'));
  check(`${mode}: the ring and the bell are back in the bar`, barBack);
  await open(p); await p.keyboard.press('Escape');
  check(`${mode}: Escape closes it`, await closed(p));
  await open(p); await p.touchscreen.tap(200, 860);
  check(`${mode}: a tap on the dim closes it`, await closed(p));

  // ---- closing from inside the Projects sub menu (T237 review): focus ends on the menu button, not on a leaving row
  await open(p);
  await tapOn(p, '[data-menu-row="projects"]'); await pause(800);
  await p.keyboard.press('Escape');
  check(`${mode}: Escape from the Projects list closes it, focus back on the menu button`, await closed(p) && await focusIsMenuButton(p));

  // ---- a swipe up still closes it (T237 review: the panel starts at the screen's top now): a real touch through CDP
  {
    await open(p);
    const cdp = await ctx.newCDPSession(p);
    const r = await p.locator('[data-menu-row="version"]').boundingBox();
    const x = Math.round(r.x + 40), y = Math.round(r.y + r.height / 2), dy = -200, steps = 10;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(y + (dy * i) / steps) }] });
      await pause(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    check(`${mode}: a swipe up closes it`, await closed(p));
  }

  // ---- picking a project
  await open(p);
  await tapOn(p, '[data-menu-row="projects"]'); await pause(800);
  const other = await p.$eval('[data-menu-project]:not([aria-current])', e => e.dataset.menuProject);
  await tapOn(p, `[data-menu-project="${other}"]`);
  await pause(1500);
  const now = await p.evaluate(() => ({ url: new URL(location.href).searchParams.get('project'), bar: document.querySelector('header')?.textContent ?? '' }));
  check(`${mode}: picking a project from the list switches the board and closes the menu`, now.url === other && now.bar.includes(other) && !(await isOpen(p)), now);
  check(`${mode}: after a pick from the list, focus is on the menu button`, await focusIsMenuButton(p), await p.evaluate(() => document.activeElement?.tagName));
  await ctx.close();
}

// ---- the options overview: light over dark, one column per option
if (after) {
  const p = await b.newPage({ viewport: { width: 1800, height: 1000 } });
  const img = f => `data:image/png;base64,${fs.readFileSync(`${out}/${f}.png`).toString('base64')}`;
  const cell = (o, mode) => `<figure style="margin:0"><img style="width:402px;display:block" src="${img(`bg-${o}-402-${mode}-after`)}"><figcaption>${o} · ${mode}</figcaption></figure>`;
  await p.setContent(`<body style="margin:0;background:#888;font:14px system-ui"><div style="display:grid;grid-template-columns:repeat(${OPTIONS.length},402px);gap:12px;padding:12px;width:max-content">${
    ['light', 'dark'].flatMap(m => OPTIONS.map(o => cell(o, m))).join('')}</div></body>`);
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await p.locator('body > div').screenshot({ path: `${out}/bg-overview-after.png` });
  await p.close();
  log('INFO after: bg-overview-after.png');
}

await b.close();
for (const e of errors) { failed = true; log(`FAIL page error: ${e}`); }
log(failed ? 'FAIL t237' : 'PASS t237');
process.exit(failed ? 1 : 0);
