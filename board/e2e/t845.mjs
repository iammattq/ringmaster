// T845: Kanban | Flow, two compact icon tabs at the right end of the view switch's row. Run from board/ on the PC
// (t845-pc.sh, which builds main's board too): node e2e/t845.mjs <main's dist> [--check | --after]
// Pairs: {kanban,flow}-{1440,390}-{dark,light}, kanban-320-dark and flow-320-dark, each -{before,after}.png; and
// tooltip-1440-dark-after.png. `--check` takes no pictures, `--after` the after frames alone.
// Checks, at 1440, 390 and 320 in both themes: one line, nothing cut, the switch's text as on main, clear of each other,
// at the right end; click or tap, keys, tooltip, 44 px high to touch; none in Knowledge and Ideas.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, pictures = !process.argv.includes('--check');
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const file = out + '/t845-state.json';
fs.writeFileSync(file, JSON.stringify(state));
const servers = [];
async function serve(dist) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = (where, what, fn) => { try { fn(); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };
const near = (a, b, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

async function open(url, width, mode, tab = 'project') {
  const phone = width < 768;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width} ${mode}: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${url}/?mode=${mode}&tab=${tab}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Kanban');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
  return p;
}
const row = p => p.evaluate(() => {
  const r = e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
  const lines = e => { const g = document.createRange(); g.selectNodeContents(e); return g.getClientRects().length; };
  // the part of the window on `e`'s middle lines that a tap gives to it, down and across
  const hit = e => {
    const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, own = (x, y) => e.contains(document.elementFromPoint(x, y));
    let h = 0, w = 0;
    for (let i = -40; i < 40; i++) { if (own(x, y + i + 0.5)) h++; if (own(x + i + 0.5, y)) w++; }
    return { h, w };
  };
  const sw = document.querySelector('[data-view-switch]'), pair = sw.querySelector('[data-flow-switch] [role=tablist]'), left = sw.querySelector('[role=tablist]');
  const of = list => [...list.querySelectorAll('[role=tab]')].map(t => ({ ...r(t), name: t.textContent, on: t.getAttribute('aria-selected'), hit: hit(t), size: getComputedStyle(t).fontSize, tab: t.tabIndex }));
  return { row: r(sw), pad: parseFloat(getComputedStyle(sw).paddingRight), left: r(left), tabs: of(left).map((t, i) => ({ ...t, lines: lines(left.children[i]), cut: left.children[i].scrollWidth > left.children[i].clientWidth })),
    pair: pair && { ...r(pair), tabs: of(pair) }, wide: document.documentElement.scrollWidth - innerWidth };
});

try {
  const url = { before: await serve(process.argv[2]), after: await serve('dist') };
  // the six run side by side, each with pages of its own
  await Promise.all(['dark', 'light'].flatMap(mode => [1440, 390, 320].map(async width => {
    const phone = width < 768, framed = pictures && (width !== 320 || mode === 'dark'), got = {};
    for (const side of ['before', 'after']) {
      const p = await open(url[side], width, mode);
      const go = async name => {
        const at = side === 'before' ? p.locator('[data-flow-switch]') : p.getByRole('tab', { name, exact: true });
        if (phone) await at.tap(); else await at.click();
        if (name === 'Flow') await p.waitForSelector('.flow-map .stop');
        await p.mouse.move(0, 0);
        await p.waitForTimeout(name === 'Flow' ? 2500 : 600);
      };
      const shot = async name => { if (framed && !(side === 'before' && process.argv.includes('--after'))) await p.screenshot({ path: `${out}/${name}-${width}-${mode}-${side}.png` }); };
      const kanban = await row(p);
      await shot('kanban');
      await go('Flow');
      const flow = await row(p);
      await shot('flow');
      got[side] = { kanban, flow };
      if (side === 'after') {
        const where = `${width} ${mode}`, shows = () => p.evaluate(() => ({ map: !!document.querySelector('.rm-flow:not([hidden]) .flow-map')?.checkVisibility(), on: document.querySelector('[data-flow-switch] [aria-selected=true]').textContent, focus: document.activeElement.textContent }));
        await go('Flow');
        const again = await shows();
        check(where, 'the selected tab pressed again changes nothing', () => assert.deepEqual([again.map, again.on], [true, 'Flow']));
        await go('Kanban');
        const back = await shows();
        check(where, 'Kanban goes back', () => assert.deepEqual([back.map, back.on], [false, 'Kanban']));
        await p.getByRole('tab', { name: 'Kanban', exact: true }).focus();
        await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(600);
        const right = await shows();
        await p.keyboard.press('ArrowLeft');
        await p.waitForTimeout(600);
        const left = await shows();
        check(where, 'the arrow keys', () => assert.deepEqual([right, left], [{ map: true, on: 'Flow', focus: 'Flow' }, { map: false, on: 'Kanban', focus: 'Kanban' }]));
        await p.evaluate(() => document.activeElement.blur()); // no focus ring in the tooltip's frame
        if (!phone) for (const name of ['Kanban', 'Flow']) {
          await p.getByRole('tab', { name, exact: true }).hover({ position: { x: 2, y: 2 } }); // its corner: the whole tab opens it
          const tip = p.locator('[role=tooltip]').filter({ hasText: name });
          await tip.waitFor();
          await p.waitForTimeout(400);
          const t = await tip.evaluate(e => ({ text: e.textContent, right: e.getBoundingClientRect().right }));
          check(where, 'tooltip', () => { assert.equal(t.text, name); assert.ok(t.right <= width); });
          if (framed && name === 'Flow' && mode === 'dark') await p.screenshot({ path: `${out}/tooltip-${width}-${mode}-after.png` });
        }
      }
      await p.close();
    }
    for (const view of ['kanban', 'flow']) {
      const where = `${view} ${width} ${mode}`, a = got.after[view], b = got.before[view];
      if (mode === 'dark') console.log(where, JSON.stringify(a));
      check(where, 'two tabs, the current one selected', () => assert.deepEqual(a.pair.tabs.map(t => [t.name, t.on, t.tab]), [['Kanban', String(view === 'kanban'), view === 'kanban' ? 0 : -1], ['Flow', String(view === 'flow'), view === 'flow' ? 0 : -1]]));
      check(where, 'at the right end, on the switch\'s line, clear of it', () => { near(a.pair.r, a.row.r - a.pad); near(a.pair.y, a.left.y); near(a.pair.h, a.left.h); assert.ok(a.pair.x >= a.left.r + 2, `${a.pair.x} after ${a.left.r}`); });
      check(where, 'the switch as on main', () => { near(a.left.w, b.left.w, 0.5); near(a.row.h, b.row.h, 0.5); assert.deepEqual(a.tabs.map(t => [t.size, t.lines, t.cut]), b.tabs.map(t => [t.size, 1, false])); });
      check(where, 'no sideways scroll', () => assert.equal(a.wide, 0));
      if (phone) check(where, 'to touch: 44 px high, 32 wide', () => { for (const t of [...a.tabs, ...a.pair.tabs]) assert.ok(t.hit.h >= 43 && t.hit.w >= 32, `${t.name}: ${t.hit.w} x ${t.hit.h}`); });
    }
  })));
  await Promise.all([1440, 390].map(async width => {
    const p = await open(url.after, width, 'dark', 'idea');
    const n = await p.locator('[data-flow-switch]').count();
    check(`ideas ${width}`, 'no Kanban | Flow in Knowledge and Ideas', () => assert.equal(n, 0));
    await p.close();
  }));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(file, { force: true });
}
console.log(failed ? `${failed} failed` : 'all checks pass');
if (failed) process.exitCode = 1;
