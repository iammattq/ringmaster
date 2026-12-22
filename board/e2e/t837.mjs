// T837: the For you bar's badge counts the unread items and goes once all are read; the bar stays while anything is in
// For you and is gone when it's empty, on Kanban and Flow. Run from board/ on the PC (t837-pc.sh, which builds both).
// `--before` (FIXTURE_DIST: main's build) takes only the before frames, with the same boards, sizes, theme and read items.
// Checks, at 1440 and 390 on both views: three unread, one read as the stack opens, the rest, a reload, all withdrawn,
// one arriving. Frames, each {before,after}, dark, three items (one read, or all) or none:
//   kanban-{1440,390}-{unread,read,empty}, flow-390-{unread,read,empty}
// `--frames=flow-390-read,…` takes only those; every check still runs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const decides = JSON.parse(fs.readFileSync('e2e/fixture/state.json')).queue.decide.slice(0, 2);
state.questions = [];
state.watch = { ...state.watch, runs: [] };
state.queue = { ...state.queue, run: [], look: [], decide: [...decides, { ...decides[1], id: 'D15', title: 'Empty list wording' }] };
const ids = state.queue.decide.map(d => d.id);
const none = { ...state, queue: { ...state.queue, decide: [] } };

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const servers = [];
async function serve(name, s) {
  const file = `${out}/t837-${name}-${tag}.json`;
  fs.writeFileSync(file, JSON.stringify(s));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
}
async function open(url, view, width, read = []) {
  const phone = width === 390;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  if (read.length) await p.addInitScript(v => localStorage.setItem('rm-foryou-read:sample-app', v), JSON.stringify(read));
  await load(p, url, view);
  return p;
}
async function load(p, url, view) {
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.getByRole('tab', { name: view === 'flow' ? 'Flow' : 'Kanban', exact: true }).click();
  if (view === 'flow') await p.waitForSelector('.flow-map .stop');
  else {
    for (const name of ['Queued', 'In progress', 'In review', 'Done']) assert.equal(await p.getByRole('region', { name, exact: true }).isVisible(), true, `not the Kanban: no ${name}`);
    assert.equal(await p.locator('.flow-map').isVisible(), false, 'not the Kanban: the map shows');
  }
  await p.waitForTimeout(2500);
}

async function frame(url, view, width, what, read) {
  if (only && !only.includes(`${view}-${width}-${what}`)) return;
  const p = await open(url, view, width, read);
  // between For you's nudges (T798: the first 0.7 s of every 7), so a pair shows the bar alike
  await p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
    const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
    return at > 1000 && at < 6000;
  }));
  const shown = await p.evaluate(() => ({ badge: document.querySelector('.fy-bar-n')?.textContent ?? null, bar: document.querySelector('.fy-bar').checkVisibility({ visibilityProperty: true }) }));
  console.log(tag, view, width, what, JSON.stringify(shown));
  if (what === 'empty') assert.equal(shown.bar, false);
  else assert.deepEqual(shown, { badge: before ? '3' : what === 'unread' ? '2' : null, bar: true });
  await p.screenshot({ path: `${out}/${view}-${width}-${what}-${tag}.png` });
  await p.context().close();
}

const addBox = p => p.evaluate(() => {
  const b = document.elementFromPoint(innerWidth - 45, innerHeight - 52)?.closest('button')?.getBoundingClientRect();
  return b && [b.left, b.top, b.width, b.height].map(Math.round);
});
async function check(view, width) {
  const at = `${view} ${width}`, url = await serve(`${view}-${width}`, state);
  const p = await open(url, view, width);
  const bar = p.locator('.fy-bar'), n = p.locator('.fy-bar-n');
  const says = async (items, unread, step) => {
    const name = `For you, ${items} item${items > 1 ? 's' : ''}${unread ? `, ${unread} unread` : ''}`;
    await p.getByRole('button', { name, exact: true }).waitFor();
    assert.equal(await n.count(), unread ? 1 : 0, `${at}, ${step}: the badge`);
    if (unread) assert.equal(await n.textContent(), String(unread), `${at}, ${step}`);
    assert.equal(await bar.isVisible(), true, `${at}, ${step}: the bar`);
    assert.equal(await bar.getAttribute('data-empty'), 'false', `${at}, ${step}`);
  };
  await p.mouse.move(700 % width, 300);
  await says(3, 3, 'all unread');
  const add = await addBox(p);
  assert.ok(add, at + ': no + at the bottom right');
  await bar.click();
  await says(3, 2, 'one open');
  await p.waitForTimeout(500);
  await p.keyboard.press('Escape');
  await says(3, 2, 'closed');
  await load(p, url, view);
  await says(3, 2, 'reloaded');
  await bar.click();
  await says(3, 1, 'the second open');
  await p.waitForTimeout(500);
  await p.keyboard.press('ArrowDown');
  await says(3, 0, 'all read');
  await p.waitForTimeout(500);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(500);
  await says(3, 0, 'all read, closed');
  // off the bar: its hover is a lighter amber
  await p.mouse.move(700 % width, 300);
  await p.waitForTimeout(500);
  assert.equal(await bar.evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(242, 175, 72)', at + ': all read, still amber');
  // no room left where the badge was: at rest (focused, its title is unfolded) the word ends a padding's width from the
  // bar's right edge
  await bar.evaluate(e => e.blur());
  await p.waitForTimeout(500);
  const spare = await bar.evaluate(e => e.getBoundingClientRect().right - e.querySelector('.fy-bar-word').getBoundingClientRect().right - parseFloat(getComputedStyle(e).paddingRight));
  assert.ok(Math.abs(spare) < 1, `${at}: ${spare} px spare after the word`);
  for (const id of ids) await fetch(url + '/__fixture/withdraw', { method: 'POST', body: JSON.stringify({ id, why: 'settled elsewhere' }) });
  await p.waitForFunction(() => document.querySelector('.fy-floating').hasAttribute('data-gone'));
  await p.waitForTimeout(500);
  assert.equal(await bar.isVisible(), false, at + ': the bar is gone');
  assert.equal(await p.getByRole('button', { name: /^For you/ }).count(), 0, at + ': no button to announce');
  assert.equal(await p.getByRole('region', { name: 'For you' }).count(), 0, at + ': no region to announce');
  assert.equal(await bar.evaluate(e => { e.focus(); return document.activeElement === e; }), false, at + ': not focusable');
  assert.deepEqual(await addBox(p), add, at + ': the + moved');
  await fetch(url + '/__fixture/pair', { method: 'POST' });
  await says(1, 1, 'one arrived');
  await p.waitForTimeout(500);
  const box = await bar.boundingBox();
  assert.ok(box.y + box.height <= p.viewportSize().height, at + ': the bar is back on the screen');
  assert.deepEqual(await addBox(p), add, at + ': the + moved');
  console.log('checked', at);
  await p.context().close();
}

try {
  // each check has its board to itself, so they run side by side
  if (!before) await Promise.all(['kanban', 'flow'].flatMap(view => [1440, 390].map(width => check(view, width))));
  const url = await serve('three', state), empty = await serve('none', none);
  await Promise.all([['kanban', 1440], ['kanban', 390], ['flow', 390]].map(async ([view, width]) => {
    await frame(url, view, width, 'unread', ids.slice(0, 1));
    await frame(url, view, width, 'read', ids);
    await frame(empty, view, width, 'empty');
  }));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
}
