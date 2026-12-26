// T914: a card a team rule holds (four harness cards at once, or the same files as a running card) reads as a rule, in
// the hold's blue, on the kanban, in its dialog and on the Flow map; a hold on another card's work stays red on Flow
// (T847) and a blocked member stays red everywhere.
// Run from board/ after pnpm build, on the PC (t914-pc.sh). `--before` (FIXTURE_DIST: main's build) prints the same
// paint without checking it; `--state=<file>` only writes the board, for the designer's preview; `--frames=` takes only the pictures it names (flow-dark-390, or one side of the pair: flow-dark-390-before), none when empty. Frames, each
// -{dark,light}-{1440,390}-{before,after}: board (the kanban's Queued), dialog (the card at the limit), dialog-same-file (the
// card held for the same file), flow (Queued, zoomed), held and ready (T1038: one Queued card, the one held for the same
// file and the one that can start since the card it shares a file with is done).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { holderOf } from '../../core/board/holder.mjs';
import { board, centre, key, look, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), only = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const tag = before ? 'before' : 'after';

// T817 in Building, T818 blocked, T831 in Review. Queued: at the limit, the same files (the harness's own hold), the same
// files (the PM's words), and one that needs another card's work.
const names = { T779: 'T817', T780: 'T818', T781: 'T831' };
const s = JSON.parse(JSON.stringify(board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng3', 'pm']])).replace(/T779|T780|T781/g, id => names[id]));
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
const queued = (id, text, hold) => ({ id, text, at: ago(30), hold: { at: ago(12), ...hold } });
s.next = [
  queued('T841', 'Sample card at the limit', { reason: 'after T817, four harness cards being built', auto: { after: 'T817', why: 'H' } }),
  queued('T842', 'Sample card on the same file', { reason: 'after T817, same core/tool-guard.mjs', auto: { after: 'T817', why: 'H' } }),
  queued('T843', 'Sample card the PM held for the same file', { reason: 'same core/tool-guard.mjs as T817', after: ['T817'], stacked: ['T817'] }),
  queued('T845', 'Sample card whose other card is done', { reason: 'after T831, same core/pool.mjs', auto: { after: 'T831', why: 'H', cards: ['T831'], base: 'feature/t831-sample' } }),
  queued('T844', 'Sample card that needs another card’s work', { reason: 'needs the intake from T831', after: ['T831'] }),
];
/** Each card's words on its Queued card and in its dialog, as painted, and which are a rule's. */
const RULES = { T841: true, T842: true, T843: true, T845: true };
const HOLDS = { T841: [['blue', 'Waits for a place'], ['plain', ': 4 Ringmaster cards run at once']], T842: [['blue', 'Waits for T817 to be done'], ['plain', ': both change core/tool-guard.mjs']],
  T845: [['blue', 'Can start'], ['plain', ': T831 is done, both change core/pool.mjs']],
  T843: [['blue', 'Waits for T817'], ['plain', ': both change core/tool-guard.mjs']], T844: [['blue', 'Waiting'], ['plain', ': needs the intake from T831']] };
const words = 'the PC is down', blocked = { kind: 'blocked', text: words, at: ago(12) };
s.waiting = { eng2: blocked };
s.inbox = { eng2: { kind: 'blocked', text: 'T818: ' + words, at: blocked.at } };
for (const { id, at } of s.progress.started) s.holders[id] = holderOf(id, { stage: s.progress.stages[id], fact: {}, started: at, wait: id === 'T818' ? blocked : null, held: [] });
s.work.people = [s.work.people[0], ...Object.keys(s.progress.members).map(who => {
  const t = s.progress.started.find(x => x.id === s.progress.members[who][0]);
  return { who, now: t.id + ': ' + t.text, since: t.at, next: [] };
})];
s.watch.people = Object.fromEntries(Object.keys(s.progress.members).map(who => [who, { state: 'active', lastSeen: ago(1), alive: true }]));

const stateFile = process.argv.find(a => a.startsWith('--state='))?.slice(8);
if (stateFile) { fs.writeFileSync(stateFile, JSON.stringify(s)); process.exit(); }
const file = `${out}/t914-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

/** Each piece of text under `el` with the colour it is painted in: red, blue or plain. */
const painted = (el, raw) => el.evaluate(root => {
  const probe = value => { const e = document.createElement('i'); e.style.color = value; root.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
  // --stop is Flow's own: elsewhere it would read as the text's colour
  const reds = ['--rm-red', '--stop'].filter(v => getComputedStyle(root).getPropertyValue(v)).map(v => probe(`var(${v})`)), blue = probe('var(--color-info-fg)');
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), said = [];
  while (walk.nextNode()) {
    const text = walk.currentNode.textContent, e = walk.currentNode.parentElement;
    if (!text.trim() || !e.checkVisibility()) continue;
    const paint = getComputedStyle(e)[e.closest('svg') ? 'fill' : 'color'];
    said.push([reds.includes(paint) ? 'red' : paint === blue ? 'blue' : 'plain', text]);
  }
  return said;
}).then(said => raw ? said : said.map(([c, t]) => [c, t.trim()]));
/** The same as one run of words for each colour. */
const runs = async el => (await painted(el, true)).reduce((all, [c, t]) => (all.at(-1)?.[0] === c ? all.at(-1)[1] += t : all.push([c, t]), all), []).map(([c, t]) => [c, t.trim()]);

try {
  await Promise.all([1440, 390].flatMap(width => ['dark', 'light'].map(async mode => {
    const phone = width === 390, where = `${width} ${mode}`;
    const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: mode });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(s.recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=' + mode + '&tab=project', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    const shot = (frame, of = p) => { const name = `${frame}-${mode}-${width}`; return (!only || only.includes(name) || only.includes(`${name}-${tag}`)) && of.screenshot({ path: `${out}/${name}-${tag}.png` }); };
    const say = (what, said) => console.log(where, what, JSON.stringify(said));

    await show(p, 'Kanban');
    /** Its painted text is this, in this colour; printed on the build before. */
    const is = (what, said, want) => { say(what, said); if (!before) assert.deepEqual(said, want, `${where} ${what}`); };
    const card = id => p.locator(`.card[data-id="${id}"]`).first();
    await card('T841').waitFor();
    await p.waitForTimeout(800);
    for (const id of Object.keys(HOLDS)) {
      is(id + ' card', await runs(card(id).locator('.status-lead')), RULES[id] ? HOLDS[id] : [['plain', HOLDS[id].map(x => x[1]).join('')]]);
    }
    if (!phone) { const said = await painted(card('T818')); say('T818 card', said); assert(said.some(([c]) => c === 'red'), `${where}: blocked is not red`); }
    await shot('board');
    for (const [frame, id] of [['held', 'T842'], ['ready', 'T845']]) await shot(frame, card(id));
    for (const id of Object.keys(HOLDS)) {
      await card(id).click();
      const dialog = p.locator('[role="dialog"][aria-modal="true"]');
      await dialog.locator('[data-hold]').waitFor();
      await p.waitForTimeout(600);
      is(id + ' dialog', await runs(dialog.locator('[data-hold]')), HOLDS[id]);
      if (!before) assert.equal(await dialog.locator('[data-waits-for]').count(), RULES[id] ? 0 : 1, `${where} ${id}: its card named twice, or not at all`);
      if (id === 'T841' || id === 'T842') await shot(id === 'T841' ? 'dialog' : 'dialog-same-file');
      await p.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
    }

    await show(p, 'Flow');
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(3000);
    await look(p, 0, 2.9);
    await p.waitForTimeout(500);
    const chip = id => p.locator(`.flow-map [data-chip="${id}"]`);
    // by its place, not its card: the two builds order the chips differently, and a pair must show the same part of the map
    if (phone) { await centre(p, p.locator('.flow-map [data-station="0"] .chips [data-chip] rect').nth(1)); await p.waitForTimeout(500); }
    const map = await p.evaluate(() => {
      const map = document.querySelector('.flow-map > svg'), probe = v => { const e = document.createElement('i'); e.style.color = `var(${v})`; map.parentElement.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const red = probe('--stop'), blue = probe('--color-info-fg'), paint = e => ({ [red]: 'red', [blue]: 'blue' })[getComputedStyle(e).stroke] ?? 'plain';
      return { chips: Object.fromEntries([...map.querySelectorAll('[data-station="0"] .chips [data-chip]')].map(e => [e.dataset.chip, paint(e.querySelector('rect'))])),
        lines: Object.fromEntries([...map.querySelectorAll('[data-waits]')].map(e => [e.dataset.waits, paint(e)])) };
    });
    is('flow', map, { chips: { T841: 'blue', T842: 'blue', T843: 'blue', T844: 'red', T845: 'blue' }, lines: { 'T842 T817': 'blue', 'T843 T817': 'blue', 'T844 T831': 'red' } });
    await shot('flow');
    if (before) return p.close();
    // the reason in full: over its chip, once, and in the station's details
    if (!phone) for (const [id, colour] of [['T842', 'blue'], ['T844', 'red']]) {
      await chip(id).locator('rect').hover();
      const peek = p.locator(`[role="tooltip"][data-flow-peek="${id}"]`);
      await peek.locator('.card').waitFor();
      const said = (await painted(peek)).filter(([, t]) => /Waits for|Waiting|both change/.test(t));
      is(id + ' preview', said, id === 'T842' ? [[colour, 'Waits for T817 to be done: both change core/tool-guard.mjs']] : [['plain', 'Waiting: needs the intake from T831'], [colour, 'Waits for T831']]);
      if (id === 'T842') assert.match(await peek.locator('.flow-reason').textContent(), /tool-guard\.mjs · 12\smin$/, `${where}: the preview's rule without its age`);
      await p.mouse.move(5, 5);
      await peek.waitFor({ state: 'detached' });
    }
    await key(p, 'Home');
    await p.waitForTimeout(800);
    await p.locator('.flow-map [data-station="0"] .ring').click({ force: true });
    await p.locator('.flow-panel [data-row="T842"]').waitFor();
    for (const id of Object.keys(HOLDS)) is(id + ' details', await painted(p.locator(`.flow-panel [data-row="${id}"] .flow-reason`)), [[RULES[id] ? 'blue' : 'red', RULES[id] ? HOLDS[id].map(x => x[1]).join('') : 'Waits for T831']]);
    await p.close();
  })));
} finally {
  await browser.close();
  server.kill();
}
