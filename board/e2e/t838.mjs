// T838: the view switch is levain's compact Tabs, its views named Knowledge and Ideas and Build and Deploy, in a shorter
// row. Run from board/ on the PC (t838-pc.sh, which builds main's board too): node e2e/t838.mjs <main's dist>
// Pairs, dark: {project,features}-{1440,390}, flow-390, each -{before,after}.png. `--check` takes no pictures.
// Checks at 1440, 390 and 320: names, titles, addresses, one line and nothing cut, the row's height beside main's, 44 px
// to touch, the link's line, the arrow keys, the pills' gap, and the list's head at its widths.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, pictures = !process.argv.includes('--check');
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const file = out + '/t838-state.json';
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
const NAMES = { idea: 'Knowledge and Ideas', project: 'Build and Deploy' };
let failed = 0;
const check = (where, what, fn) => { try { fn(); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };

async function open(url, width, tab, init) {
  const phone = width < 768;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width} ${tab}: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  if (init) await p.addInitScript(init);
  await p.goto(`${url}/?mode=dark&tab=${tab}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Kanban');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
  return p;
}
const row = p => p.evaluate(() => {
  const r = e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
  const sw = document.querySelector('[data-view-switch]'), link = sw.querySelector('[data-flow-switch]'), pills = document.querySelector('[data-pills]');
  const text = e => { const g = document.createRange(); g.selectNodeContents(e); return g.getClientRects().length; };
  // how tall the part of the window is, on the middle line of `e`, that a tap gives to it
  const tap = e => { const b = e.getBoundingClientRect(), x = b.x + b.width / 2; let n = 0; for (let y = Math.floor(b.y) - 30; y < b.bottom + 30; y++) if (e.contains(document.elementFromPoint(x, y + 0.5))) n++; return n; };
  const tabs = [...sw.querySelector('[role=tablist], [role=radiogroup]').children].filter(t => t.matches('[role=tab], [role=radio]'));
  return { row: r(sw), tray: r(sw.querySelector('[role=tablist], [role=radiogroup]')), wide: document.documentElement.scrollWidth - innerWidth, title: document.title, search: location.search,
    tabs: tabs.map(t => ({ ...r(t), name: t.textContent, on: t.getAttribute('aria-selected'), lines: text(t), cut: t.scrollWidth > t.clientWidth, tap: tap(t), size: getComputedStyle(t).fontSize })),
    link: link && { ...r(link), taps: [...link.querySelectorAll('[role=tab]')].map(tap) }, // T845: Kanban | Flow, icon tabs
    pills: pills && pills.checkVisibility() ? { above: pills.querySelector('button').getBoundingClientRect().y - sw.querySelector('[role=tablist], [role=radiogroup]').getBoundingClientRect().bottom, below: pills.getBoundingClientRect().bottom - pills.querySelector('button').getBoundingClientRect().bottom } : null };
});
const near = (a, b, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

try {
  const url = { before: await serve(process.argv[2]), after: await serve('dist') };
  await Promise.all([1440, 390, 320].map(async width => {
    const phone = width < 768;
    for (const view of ['project', 'idea']) {
      const got = {};
      for (const side of ['before', 'after']) {
        const p = await open(url[side], width, view);
        got[side] = await row(p);
        if (pictures && width !== 320) await p.screenshot({ path: `${out}/${view === 'idea' ? 'features' : 'project'}-${width}-${side}.png` });
        if (view === 'project' && phone) {
          await (side === 'before' ? p.locator('[data-flow-switch]') : p.getByRole('tab', { name: 'Flow', exact: true })).tap();
          await p.waitForSelector('.flow-map .stop');
          await p.waitForTimeout(2500);
          if (pictures && width === 390) await p.screenshot({ path: `${out}/flow-390-${side}.png` });
          if (side === 'after') {
            const f = await row(p), map = await p.locator('.flow-map').evaluate(e => e.getBoundingClientRect().y);
            check(`flow ${width}`, 'the map starts right under the row', () => near(map, f.row.b));
            console.log('flow', width, JSON.stringify(f));
            check(`flow ${width}`, 'the tabs on one line, none cut, clear of the link', () => { for (const t of f.tabs) { assert.equal(t.lines, 1, t.name); assert.equal(t.cut, false, t.name); } assert.ok(f.link.x >= f.tray.r); assert.equal(f.wide, 0); });
            check(`flow ${width}`, 'Kanban | Flow at the right edge', () => near(f.link.r, f.row.r - 16));
          }
        }
        if (side === 'after' && view === 'project') {
          // the arrow keys, and the address
          await p.getByRole('tab', { name: NAMES.project, exact: true }).focus();
          await p.keyboard.press('ArrowLeft');
          await p.waitForSelector('[data-shape][data-view="idea"]');
          const keyed = await p.evaluate(() => [document.activeElement.textContent, document.title]);
          check(`keys ${width}`, 'ArrowLeft goes to the other view', () => assert.deepEqual(keyed, [NAMES.idea, `sample-app: ${NAMES.idea} | Ringmaster`]));
          await p.getByRole('tab', { name: NAMES.project, exact: true }).click();
          await p.waitForSelector('[data-shape][data-view="project"]');
        }
        await p.close();
      }
      const where = `${view} ${width}`, { before: b, after: a } = got;
      console.log(where, JSON.stringify(a), 'row before', b.row.h, 'tray before', b.tray.h, 'pills before', JSON.stringify(b.pills));
      check(where, 'the names', () => assert.deepEqual(a.tabs.map(t => t.name), Object.values(NAMES)));
      check(where, 'the lit one', () => assert.deepEqual(a.tabs.map(t => t.on), [String(view === 'idea'), String(view === 'project')]));
      check(where, 'the title', () => assert.equal(a.title, `sample-app: ${NAMES[view]} | Ringmaster`));
      check(where, 'the address', () => assert.match(a.search, new RegExp('tab=' + view)));
      check(where, 'one line each, none cut', () => { for (const t of a.tabs) { assert.equal(t.lines, 1, t.name); assert.equal(t.cut, false, t.name); } });
      check(where, 'no sideways scroll', () => assert.equal(a.wide, 0));
      check(where, 'a shorter row', () => assert.ok(a.row.h < b.row.h && a.tray.h < b.tray.h, `${a.row.h} < ${b.row.h}, ${a.tray.h} < ${b.tray.h}`));
      if (a.link) check(where, 'the link is on the tabs\' line, clear of them', () => { near(a.link.y + a.link.h / 2, a.tray.y + a.tray.h / 2); assert.ok(a.link.x >= a.tray.r); assert.ok(a.link.r <= a.row.r); });
      if (phone) {
        check(where, '44 px to touch', () => { for (const t of a.tabs) assert.ok(t.tap >= 43, `${t.name}: ${t.tap}`); for (const n of a.link?.taps ?? []) assert.ok(n >= 43, `Kanban | Flow: ${n}`); });
        check(where, 'the pills as far under the tabs as their own foot', () => near(a.pills.above, a.pills.below, 1.5));
      }
    }
  }));
  // the list's head: its default width, and its least
  for (const [width, kept] of [[1440, 300], [1440, 220], [390, 0]]) {
    const p = await open(url.after, width, 'idea', kept ? `localStorage.setItem('rm-ideas-width', '${kept}')` : undefined);
    if (width === 390) await p.locator('[data-pills] nav button').first().tap();
    await p.waitForTimeout(900);
    const h = await p.locator('[data-column-head]').first().evaluate(e => {
      const t = e.querySelector('h2'), g = document.createRange(); g.selectNodeContents(t);
      return { text: t.textContent, lines: g.getClientRects().length, title: Math.round(t.getBoundingClientRect().right), action: Math.round(e.querySelector('[data-new-idea]').getBoundingClientRect().left), head: Math.round(e.getBoundingClientRect().width), over: e.scrollWidth - e.clientWidth };
    });
    console.log('list head', width, kept, JSON.stringify(h));
    check(`list head ${width} at ${kept}`, 'one line, clear of New', () => { assert.equal(h.text, NAMES.idea); assert.equal(h.lines, 1); assert.ok(h.action >= h.title); assert.equal(h.over, 0); });
    await p.close();
  }
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(file, { force: true });
}
console.log(failed ? `${failed} failed` : 'all checks pass');
if (failed) process.exitCode = 1;
