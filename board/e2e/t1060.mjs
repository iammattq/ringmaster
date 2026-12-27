// T1060: Build and Deploy is the Flow map alone. Its pictures, from the ideas sample at its own time, so a pair reads alike:
// the page, a map card's face held open, the PM's panel with the workers, Release's count with its warning, a project with
// no task, a card's window with Watch, and Landing CI's details with the live line.
// Run from board/ on the PC (t1060-pc.sh, which builds main's board too): node e2e/t1060.mjs [--before]
//   --before   main's build (FIXTURE_DIST): only the frames that have a pair, and nothing is asserted
// Pictures: <frame>-<width>-<mode>-{before,after}.png in HEAVY_OUT. After also checks the switch at 360 px, and opens Watch.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { details, mapUp, openCard, pmPanel } from './flow-lib.mjs';
import { nowLine } from '../../core/board/now-line.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const read = f => JSON.parse(fs.readFileSync(new URL(`fixture/${f}.json`, import.meta.url), 'utf8')), sample = read('ideas'), none = read('ideas-empty'), NOW = sample.recordedAt;
const ago = min => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const STATES = {
  base: () => {},
  workers: s => Object.assign(s, { poolWhy: '1 card waits on you (Q-7)', poolSlots: { busy: 3, free: 1, rows: [
    { who: 'eng1', status: 'working', code: 'T522', title: 'Show the dry input' }, { who: 'eng2', status: 'blocked', code: 'T520', reason: 'Designer · Look L-T520' },
    { who: 'eng3', status: 'working', code: 'T516', title: s.progress.started.find(t => t.id === 'T516').text }, { who: 'eng4', status: 'free' }] } }),
  warned: s => {
    const more = ['Undo keeps the camera', 'Level names in the pause menu', 'Tile hover outline', 'Mixers show their ratio', 'Sound on a solved level', 'Drag a wire past a corner', 'Bigger touch targets on tiles', 'Level select shows stars', 'Quieter rain on level 9'];
    s.doneGroups[0].cards.push(...more.map((text, i) => ({ id: 'T' + (506 - i), text, at: ago(60 * (72 + i)) }))); s.doneGroups[0].count = 11;
    Object.assign(s.releases, { count: 11, warning: { title: '11 done lines are waiting for a release',
      what: '11 done lines haven\'t shipped since v0.36.0. The PM plans v0.37.0 (11 of them); it asks you to cut it when it\'s ready.' } });
  },
  empty: () => {},
  landing: s => Object.assign(s, { progress: { ...s.progress, stages: { ...s.progress.stages, T517: { ...s.progress.stages.T517, stage: 'landing' } } }, landing: 'Landing T517: whole suite', landingProgress: { cards: ['T517'], at: ago(4), step: 'whole suite', stepAt: ago(3), stepAbout: 400 } }),
};
const servers = [];
async function serve(name) {
  const state = structuredClone(name === 'empty' ? none : sample), file = `${out}/t1060-${name}-${tag}.json`;
  STATES[name](state);
  // the sentence over the map, as the server works it out (T1062)
  state.nowLine = nowLine({ project: state.project.name, progress: state.progress, next: state.next, inReview: state.inReview, holders: state.holders, watch: state.watch, now: Date.parse(state.recordedAt),
    landing: state.landingProgress ? { state: 'running', cards: state.landingProgress.cards } : null });
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt } });
  servers.push(server); server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
}
const pressed = s => l => (s.phone ? l.tap() : l.click());
/** frame: its state, the address, what to do, its widths and modes, whether it has a before. */
const ALL = [[1440, 'dark'], [390, 'dark'], [1440, 'light'], [390, 'light']], DARK = ALL.slice(0, 2);
const FRAMES = {
  build: ['base', '', async () => {}, ALL, true],
  face: ['base', '', async s => { await held(s); }, DARK, true],
  workers: ['workers', '', async s => {
    await pmPanel(s.p, pressed(s));
    const list = s.p.locator('[data-pm-panel] [data-pool-line]');
    if (await list.count()) await pressed(s)(list);
  }, ALL, true, DARK],
  warning: ['warned', '', s => details(s.p, 6), DARK],
  empty: ['empty', '', async () => {}, DARK, true],
  // the card's window, opened by a press on its row in Building's details
  watch: ['base', '', async s => { await details(s.p, 1); await pressed(s)(s.p.locator('.flow-panel [data-row="T522"]')); await s.p.locator('[data-card-watch="T522"]').waitFor(); }, DARK],
  landing: ['landing', '', async s => { await details(s.p, 4); await s.p.locator('.flow-panel .landing-timer').waitFor(); }, DARK],
};
const CHIP = '.flow-map :is(.train, .lane-chip):has([data-chip="T522"]) .car'; // its label is hidden at this scale
/** A press on T522 on the map holds its face open. */
async function held(s) {
  await pressed(s)(s.p.locator(CHIP));
  await s.p.locator('[data-flow-pinned]').waitFor();
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath }), urls = {};
for (const name of Object.keys(STATES)) urls[name] = await serve(name);

async function open(state, query, width, mode) {
  const phone = width < 500;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('FAIL', e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state === 'empty' ? none.recordedAt : NOW));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${urls[state]}/?mode=${mode}&tab=project${query}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await mapUp(p);
  if (state !== 'empty') await p.waitForSelector('.now-line');
  if (!phone) await p.mouse.move(5, 5);
  await p.waitForTimeout(1500);
  return { p, phone };
}
const step = async (name, work) => { try { await work(); console.log('PASS', name); } catch (e) { console.log('FAIL', name, String(e.message).split('\n')[0]); process.exitCode = 1; } };

try {
  await Promise.all(Object.entries(FRAMES).map(async ([frame, [state, query, act, sizes, pair, first = sizes]]) => {
    if (before && !pair) return;
    for (const [width, mode] of before ? first : sizes) await step(`${frame} ${width} ${mode} ${tag}`, async () => {
      const s = await open(state, query, width, mode);
      try { await act(s); await s.p.waitForTimeout(700); } finally { await s.p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${tag}.png` }); }
      if (!before && !['watch', 'empty'].includes(frame)) assert.equal(await s.p.locator('.flow-map > svg').count(), 1);
      if (!before) assert.equal(await s.p.locator('[data-view-switch]').locator('xpath=..').locator('[role="tablist"]').count(), 1, 'one set of tabs');
      if (!before && frame === 'empty') assert.equal(await s.p.locator('[data-pm-open]').count(), 1, 'the way to the PM');
      await s.p.close();
    });
  }));
  if (!before) {
    for (const mode of ['dark', 'light']) await step(`the switch at 360 ${mode}`, async () => {
      const { p } = await open('base', '', 360, mode);
      const at = await p.evaluate(() => {
        const row = document.querySelector('[data-view-switch]'), r = row.getBoundingClientRect(), tabs = [...row.querySelectorAll('[role="tab"]')];
        return { wide: document.documentElement.scrollWidth, l: r.left, r: r.right, tabs: tabs.map(t => { const b = t.getBoundingClientRect(); return [t.textContent, b.left, b.right, t.scrollWidth - t.clientWidth, b.height]; }) };
      });
      await p.screenshot({ path: `${out}/extra-switch-360-${mode}.png` });
      console.log(JSON.stringify(at));
      assert.ok(at.wide <= 360 && at.l >= 0 && at.r <= 360, 'inside the screen');
      for (const [name, l, r, cut] of at.tabs) assert.ok(l >= 0 && r <= 360 && cut <= 0, `${name} whole`);
      await p.close();
    });
    for (const [width, mode] of [...DARK, [1440, 'light']]) await step(`Watch over the window ${width} ${mode}`, async () => {
      const s = await open('base', '&open=eng1', width, mode);
      await pressed(s)(s.p.locator('[data-card-watch="T522"] button'));
      await s.p.locator('[data-watch-card="T522"]').waitFor(); await s.p.waitForTimeout(600);
      await s.p.screenshot({ path: `${out}/extra-watch-open-${width}-${mode}.png` });
      await s.p.keyboard.press('Escape'); await s.p.waitForTimeout(600);
      assert.deepEqual([await s.p.locator('[data-watch-card]').count(), await s.p.locator('[data-card-watch="T522"]').count()], [0, 1], 'Escape closes Watch and leaves the window');
      await s.p.close();
    });
    await step('a held face opens its card', async () => {
      const s = await open('base', '', 390, 'dark');
      await openCard(s.p, s.p.locator(CHIP), true);
      await s.p.locator('[data-card-watch="T522"]').waitFor(); await s.p.close();
    });
  }
} finally { await browser.close(); for (const s of servers) s.kill(); }
