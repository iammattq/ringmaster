// T1064: every stop of the Flow map lists its cards as Queued does, each opens its window, and Arrange is an icon in the row
// above the map. Run from board/ on the PC (t1064-pc.sh, which builds main's board too). The board is made up: at every stop a
// few cards, among them one waiting for the PC, one waiting for the designer and one stopped.
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: main's, from FIXTURE_DIST)
//   --clips     the clip on a phone            --only=a,b   the checks or pictures whose name starts so
//   --many      the checks of a board with 30 cards at every stop
//   --paused    with --shots: Landing CI while landing is paused
// Pictures: <stop>-<width>-<mode>-{before,after}.png in HEAVY_OUT.
import assert from 'node:assert/strict';
import { nowLine } from '../../core/board/now-line.mjs';
import { at, before, clip, DIALOG, held, open, PANEL, pause, run, sample, shoot, title } from './flow-queue-lib.mjs';

const MANY = process.argv.includes('--many'), PAUSED = process.argv.includes('--paused');
const NAMES = ['queued', 'building', 'review', 'checks', 'landing', 'ready', 'release', 'deploy', 'prod'];
/** The designer's words, which no list shows whole. */
const ASKED = 'can we look at this one again please, it has bothered me for days now. I would like it to be calmer in the evening, and it should still be easy to find when I come back to it after a week away, on the phone too';
/** Each stop's cards: id, minutes, the brief's title, the status it shows and its colour. */
const CARDS = {
  building: [['T9911', 34, 'A lamp that dims at dusk', 'Step 2 of 5'], ['T9912', 12, 'The settings page in tabs', ''], ['T9913', 51, 'Undo goes back ten moves, and says which one it is about to undo', 'Waits for the PC', 'muted'],
    ['T9914', 76, 'Saved maps take half the space', 'Blocked', 'error'], ['T9915', 9, 'Which colour the grid has', 'Waits for you', 'caution']],
  review: [['T9921', 6, 'Search finds parked ideas by the words inside them', 'Being reviewed'], ['T9922', 41, 'Two sounds for a switch', 'Waits for you', 'caution'], ['T9923', 95, 'Dates read in your own time zone everywhere', 'Waits for the PM', 'muted']],
  checks: [['T9931', 3, 'A quieter click for a switch', 'Checks running'], ['T9932', 17, 'Bigger buttons on the phone', 'Checks failed', 'error']],
  landing: PAUSED ? [['T9942', 22, 'Names fit under their stars', 'Landing paused', 'muted'], ['T9943', 13, 'A softer light in the morning', 'Landing paused', 'muted'], ['T9945', 31, 'The kettle hums before it boils', 'On hold', 'muted'], ['T9944', 64, 'Fewer steps to share a map', 'Landing failed', 'error']]
    : [['T9941', 7, 'The map remembers where you left it', 'Landing now'], ['T9942', 22, 'Names fit under their stars', 'Next to land'], ['T9943', 13, 'A softer light in the morning', ''], ['T9944', 64, 'Fewer steps to share a map', 'Landing failed', 'error']],
};
const LANDED = {
  ready: [['T9871', 200, 'The timer stops when the tab is hidden'], ['T9872', 400, 'Rain on the window, only when it rains outside']], later: [['T9873', 900, 'A map can have two doors']],
  release: [['T9861', 1500, 'Levels have names'], ['T9862', 1600, 'The pause menu has a search box'], ['', 1700, '']],
  deploy: [['T9851', 0, 'A click on a star shows its name'], ['T9852', 0, 'Notes keep their line breaks']], prod: [['T9841', 0, 'The grid has its own colour'], ['T9842', 0, 'Mail once a week, not once a day'], ['', 0, '']], past: [['T9831', 0, 'The first map'], ['', 0, '']],
};
if (MANY) {
  const fill = (rows, from) => { for (let i = rows.length; i < 30; i++) rows.push([`T${from + i}`, 20 + i, 'Sample card number ' + (i + 1), 'x']); };
  Object.values(CARDS).forEach((r, i) => fill(r, 8000 + i * 100)); [LANDED.ready, LANDED.release, LANDED.deploy, LANDED.prod].forEach((r, i) => fill(r, 8500 + i * 100));
}
// The clip's list is longer than the panel, so that it scrolls
if (process.argv.includes('--clips')) ['A bell when the tea is ready', 'Colours keep their names', 'The door closes behind you', 'A smaller clock in the corner', 'Maps open where you left them', 'Stars fade in one by one', 'The bridge holds two at once', 'A night without wind', 'Letters arrive in order']
  .forEach((t, i) => CARDS.building.push([`T${8061 + i}`, 80 + i * 9, t, i % 3 ? '' : 'Step 1 of 4']));
const PLAIN = 'Fix: the door no longer opens twice when two people press it at once, and the light over it goes out by itself after a minute';
const lines = rows => rows.map(([id, , t]) => (id ? `${t.toLowerCase()} and everything around it, as asked: ${ASKED} (${id})` : PLAIN));
const stages = {}, members = {}, holders = {}, waiting = {};
for (const [stop, rows] of Object.entries(CARDS)) rows.forEach(([id, m, , says], i) => {
  const who = 'eng' + (Number(id.slice(-2)) || 1), stage = says === 'Waits for you' ? (stop === 'building' ? 'building' : 'you') : stop;
  stages[id] = { stage, who, since: at(m), ...(says.startsWith('Step') && { step: 2, steps: 5 }), ...(stop === 'checks' && { checks: { state: says === 'Checks failed' ? 'failed' : 'running' } }) };
  if (stop === 'building') { members[who] = [id]; holders[id] = { kind: 'member', who, lead: who + ' building', at: at(m) }; }
  else holders[id] = stop === 'landing' ? { kind: says === 'Landing failed' ? 'pm' : 'landing', who: says === 'Landing failed' ? 'PM' : 'landing', lead: says === 'Landing failed' ? 'PM · landing failed' : i ? 'In landing queue' : 'Landing · suite', at: at(m) }
    : says === 'Waits for you' ? { kind: 'you', who: 'you', lead: 'Waiting on you', at: at(m) } : stop === 'checks' ? { kind: 'checks', who: 'checks', lead: 'PR checks ' + (says === 'Checks failed' ? 'failed' : 'running'), at: at(m) } : { kind: 'pm', who: 'PM', lead: 'PM reviewing', at: at(m), late: 60 };
  if (says === 'Blocked') waiting[who] = { kind: 'blocked', to: 'pm', text: 'the folder with the saved maps is empty, so there is nothing to make smaller', at: at(20) };
  if (stop === 'building' && says === 'Waits for you') waiting[who] = { kind: 'you', to: 'you', text: 'Warm or cool?', at: at(8) };
});
const entry = (id, m, more = {}) => ({ id, at: at(m), waiting: { on: 'pc' }, ...more });
const queue = PAUSED ? [entry('T9945', 31, { waiting: { on: 'card', card: 'T9942' } }), ...[['T9942', 22], ['T9943', 13]].map(([id, m]) => entry(id, m, { waiting: { on: 'paused' } }))] : [entry('T9942', 22), entry('T9943', 13)];
const all = Object.values(CARDS).flat();
sample({
  queue: [['T9901', 2900, ASKED, held('after the lamp', { after: ['T9911'] }), 'A second lamp beside the first'], ['T9902', 1500, ASKED, held('Your pick: D-T9902'), 'The grid’s own colour'], ['T9903', 45, ASKED, undefined, 'The map has a door'],
    ...(MANY ? Array.from({ length: 27 }, (_, i) => ['T' + (7000 + i), 40 - i, ASKED, undefined, 'Queued sample ' + (i + 1)]) : [])],
  asks: [['D-T9902', 'Which colour for the grid?'], ['D-T9922', 'Which of the two sounds?']], stages,
  more: s => {
    const taken = all.map(([id, m]) => ({ id, text: `${id}: ${ASKED}`, at: at(m + 200) }));
    const progress = { ...s.progress, started: taken, members, stages, ...(PAUSED && { facts: Object.fromEntries(queue.map(e => [e.id, { waiting: e.waiting }])) }) }, landing = PAUSED ? { state: 'idle', paused: { why: 'the boat first', at: at(15) } } : { state: 'running', cards: ['T9941'] };
    const doneGroups = [{ version: null, status: 'none', rows: LANDED.ready }, { version: 'v0.38.0', status: 'planned', rows: LANDED.release }, { version: 'v0.39.0', status: 'planned', rows: LANDED.later }]
      .map(({ rows, ...g }) => ({ ...g, cards: lines(rows).map((text, i) => ({ ...(rows[i][0] && { id: rows[i][0] }), text, at: at(rows[i][1]) })), count: rows.length }));
    const versions = [['v0.37.0', LANDED.deploy, 1], ['v0.36.0', LANDED.prod, 4], ['v0.35.0', LANDED.past, 12]];
    const completed = { ...s.completed, releases: versions.map(([tag, rows, days]) => ({ tag, date: at(days * 1440).slice(0, 10), count: rows.length })),
      lines: [...doneGroups.flatMap(g => g.cards.map(c => ({ text: c.text, id: c.id ?? 'F9', release: null }))), ...versions.flatMap(([tag, rows]) => [{ text: `${tag} released: a calmer evening`, release: tag }, ...lines(rows).map((text, i) => ({ text, id: rows[i][0] || 'F' + i, release: tag }))])] };
    const releases = { ...s.releases, latest: 'v0.37.0', count: 5, next: 'v0.38.0', versions: doneGroups.slice(1).map((g, i) => ({ version: g.version, status: i ? 'planned' : 'ready', lines: g.cards.map(c => ({ text: c.text, kind: 'feature', version: g.version })), pending: [] })),
      cut: { version: 'v0.38.0', planned: 'v0.38.0', status: 'ready', lines: [], moved: [], to: null, command: 'ringmaster release v0.38.0' },
      deploy: { next: { version: 'v0.37.0', command: 'ringmaster release deploy v0.37.0' }, versions: { 'v0.36.0': { deployedAt: at(4000) }, 'v0.35.0': { deployedAt: at(17000) } } } };
    const jobs = [{ project: s.project.name, machine: 'pc', state: 'waiting', since: at(9), member: 'eng13', branch: 'feature/t9913-undo', label: 'undo' }, { project: 'other', machine: 'pc', state: 'running', since: at(20), startedAt: at(18), label: 'other' }];
    const watch = { ...s.watch, at: at(1), blindSince: undefined };
    return { taken, progress, holders, waiting, watch, doneGroups, completed, releases, landing: PAUSED ? 'Landing paused: the boat first · 3 cards wait' : 'Landing T9941: whole suite', landingProgress: PAUSED ? undefined : { cards: ['T9941'], at: at(7), step: 'whole suite', stepAt: at(5), stepAbout: 400 },
      nowLine: nowLine({ project: s.project.name, progress, next: s.next, holders, waiting, watch, landing, jobs, now: Date.parse(s.recordedAt),
        held: [...queue, entry('T9944', 64, { back: { at: at(64), why: 'a red test' } })] }),
      cardTitles: { now: Object.fromEntries(all.map(c => [c[0], c[2]])), landed: Object.fromEntries(Object.values(LANDED).flat().filter(c => c[0]).map(c => [c[0], c[2]])) } };
  },
});
const history = { queue: [], backs: [{ at: at(300), why: 'the light was too cold', notice: null }], rounds: [] };
const histories = Object.fromEntries(['T9901', 'T9911', 'T9922', 'T9942', 'T9871', 'T9861', 'T9851', 'T9841'].map(id => [id, history]));

const cards = p => p.locator(`${PANEL} .queue-card`);
const focused = p => p.evaluate(() => { const e = document.activeElement; return e.classList.contains('queue-card') ? [...document.querySelectorAll('.flow-panel .queue-card')].indexOf(e) : -1; });
const scrolled = p => p.locator('.flow-panel-body').evaluate(e => Math.round(e.scrollTop));
/** A stop's details, with the folds that hold cards open. */
async function stop(s, i) {
  const { p } = s;
  if (await title(p)) { await p.locator('.flow-close').click(); await pause(250); }
  await s.station(i);
  for (const f of await p.locator(`${PANEL} .flow-shipped > summary, ${PANEL} .flow-past > details > summary`).all()) await f.click();
  await pause(150);
}
/** How a list's cards are drawn: their size, their place in the panel, their type, their colours. */
const drawn = p => p.evaluate(() => {
  const css = (e, ...k) => { const s = getComputedStyle(e); return k.map(x => s[x]).join(' '); }, body = document.querySelector('.flow-panel-body'), b = body.getBoundingClientRect();
  const type = e => e && css(e, 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color');
  return { wide: body.scrollWidth - body.clientWidth, words: body.innerText, lists: [...body.querySelectorAll('.queue-list')].map(l => ({ gap: css(l, 'gap'), n: l.children.length })),
    folds: body.querySelectorAll('.queue-list details, article').length,
    cards: [...body.querySelectorAll('.queue-card')].map(c => { const r = c.getBoundingClientRect(), t = c.querySelector('.queue-title'), tag = c.querySelector('.queue-tags > span > *'), one = !c.querySelector('.queue-line');
      return { id: c.dataset.row, name: c.getAttribute('aria-label'), says: [c.querySelector('.queue-words, .queue-tags')?.textContent ?? '', c.querySelectorAll('.queue-tags > span').length], one, lines: Math.round(t.clientHeight / 20), cut: t.scrollHeight > t.clientHeight + 1,
        h: r.height, look: { l: r.left - b.left, w: r.width, css: css(c, 'padding', 'borderTopWidth', 'borderTopColor', 'borderRadius', 'backgroundColor', 'cursor'), title: type(t), id: type(c.querySelector('.queue-line b')), time: type(c.querySelector('.queue-time')), words: type(c.querySelector('.queue-words')), tag: tag && [type(tag).split(' rgb')[0].replace(/ (oklch|color|lab)\(.*/, ''), tag.getBoundingClientRect().height].join(' ') } }; }) };
});

const checks = {};
for (const [w, m, high] of [[1440, 'dark'], [1440, 'light'], [390, 'dark', 844], [390, 'light', 844]]) checks[`same-${w}-${m}`] = async say => {
  const s = await open(w, m, { high }), { p } = s, want = {}; let seen = 0;
  try {
    for (const [i, name] of NAMES.entries()) {
      await stop(s, i);
      const { cards: all, ...d } = await drawn(p), what = `${name} at ${w} ${m}`;
      assert.ok(all.length, `${what}: cards`);
      assert.deepEqual([d.wide, d.folds], [0, 0], `${what}: nothing off its side, no fold in a list`);
      assert.doesNotMatch(d.words, /\beng\d|History|after a week away/, `${what}: no worker, no history, no whole request`);
      for (const c of all) {
        for (const [k, v] of Object.entries(c.look)) if (v != null) { want[k] ??= [v, name]; assert.deepEqual(v, want[k][0], `${what}: ${c.id}'s ${k} is ${want[k][1]}'s`); }
        if (!s.phone) assert.equal(c.h, 72, `${what}: ${c.id} as high as Queued's`); else assert.ok(c.h >= 44, `${what}: a finger high`);
        assert.ok(!c.cut && c.lines >= 1 && c.lines <= 2, `${what}: ${c.id}'s title whole in its card`);
        const known = CARDS[name]?.find(x => x[0] === c.id);
        if (known) assert.deepEqual([c.name, c.says], [`${c.id}, ${known[2]}${known[3] && '. ' + known[3]}`, [known[3], known[4] ? 1 : 0]], what);
        else if (i > 4) assert.deepEqual(c.says, ['', 0], `${what}: ${c.id} has no status`);
        seen++;
      }
      for (const l of d.lists) assert.equal(l.gap, '8px', what);
    }
    say(`${w} ${m}: ${seen} cards at nine stops, each drawn as Queued's`);
  } finally { await s.close(); }
};
for (const [w, high] of [[1440], [390, 844]]) for (const half of [0, 1]) checks[`windows-${w}-${half}`] = async say => {
  const s = await open(w, 'dark', { high }), { p } = s, box = p.locator(DIALOG).first(); let n = 0;
  try {
    for (const [i, name] of NAMES.entries()) if (i % 2 === half) {
      await stop(s, i);
      for (let j = 0; j < await cards(p).count(); j++) {
        const c = cards(p).nth(j), id = await c.getAttribute('data-row'), what = `${name}: ${id}`;
        await c.scrollIntoViewIfNeeded(); const was = await scrolled(p);
        await (s.phone ? c.tap() : c.click()); await box.waitFor(); await pause(450);
        const words = await box.innerText();
        assert.ok(words.includes(/^T\d/.test(id) ? id : 'the light over it goes out by itself after a minute'), `${what} has its window: ${words.slice(0, 200)}`);
        if (/^T\d/.test(id)) assert.ok(words.includes('after a week away'), `${what}: its whole request`);
        if (histories[id]) assert.match(words, /History · 1 return/, `${what}: its history`);
        const known = CARDS[name]?.find(x => x[0] === id);
        if (known?.[3] === 'Blocked') assert.ok(words.includes('so there is nothing to make smaller'), `${what}: the whole reason`);
        await p.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); await pause(200);
        assert.deepEqual([await focused(p), await scrolled(p)], [j, was], `${what}: closed, back on its card`);
        n++;
      }
    }
    say(`${w}: ${n} cards, each with its window`);
  } finally { await s.close(); }
};
checks.keys = async say => {
  const s = await open(1440, 'dark'), { p } = s, box = p.locator(DIALOG).first();
  try {
    for (const [i, name] of NAMES.entries()) {
      await p.locator(`.flow-map [data-station="${i}"]`).focus(); await p.keyboard.press('Enter'); await pause(300);
      // Prod's cards are in folds, shut until asked for: Enter opens each, then Tab goes on from the panel's top
      const folds = await p.locator(`${PANEL} .flow-shipped > summary, ${PANEL} .flow-past > details > summary`).all();
      for (const f of folds) { await f.focus(); await p.keyboard.press('Enter'); await pause(100); }
      if (folds.length) await p.locator('.flow-close').focus();
      const n =await cards(p).count(), got = new Set([await focused(p)]);
      if (i < 5) assert.ok(got.has(0), `${name}: opened on its first card`);
      for (let k = 0; k < n + 8 && got.size - got.has(-1) < n; k++) { await p.keyboard.press('Tab'); got.add(await focused(p)); }
      assert.equal(got.size - got.has(-1), n, `${name}: Tab reaches every card`);
      if (n) { const on = await focused(p); await p.keyboard.press('Enter'); await box.waitFor(); await pause(400); await p.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); await pause(200); assert.equal(await focused(p), on, `${name}: back on the card`); }
      await p.keyboard.press('Escape'); await pause(200);
      assert.equal(await title(p), null, `${name}: Escape closes the details`);
    }
    say('Tab, Enter, Escape at all nine');
  } finally { await s.close(); }
};
checks.arrange = async say => {
  const s = await open(1440, 'dark'), { p } = s, b = p.getByRole('button', { name: 'Arrange', exact: true });
  try {
    const at = await p.evaluate(() => { const e = document.querySelector('[aria-label="Arrange"]').getBoundingClientRect(), tab = document.querySelector('[data-view-switch] [role=tablist]').getBoundingClientRect(), map = document.querySelector('.flow-map').getBoundingClientRect(); return { h: e.height, tab: tab.height, above: map.top - e.bottom, right: map.right - e.right, mid: (e.top + e.bottom - tab.top - tab.bottom) / 2 }; });
    assert.ok(Math.abs(at.h - at.tab) <= 1 && Math.abs(at.mid) <= 1 && at.above >= 0 && at.right < 40, JSON.stringify(at));
    await b.hover(); await pause(900);
    assert.ok(await p.getByRole('tooltip').filter({ hasText: 'Arrange' }).count() || await b.getAttribute('title') === 'Arrange', 'its name on hover');
    await stop(s, 1); await b.click(); await pause(300);
    assert.deepEqual([await title(p), await b.getAttribute('aria-pressed')], [null, 'true']);
    assert.match(await p.locator('.flow-arrange').innerText(), /Drag a station to move it[\s\S]*Reset/);
    const place = () => p.locator('.flow-map [data-station="8"] .ring').boundingBox(), one = await place();
    await s.drag([one.x + 10, one.y + 10], [one.x + 10, one.y + 90]);
    assert.notEqual((await place()).y, one.y, 'a drag moves it');
    await p.locator('.flow-arrange').getByText('Reset').click(); await pause(300);
    assert.equal((await place()).y, one.y, 'Reset puts it back');
    await p.keyboard.press('Escape'); await pause(200); assert.equal(await b.getAttribute('aria-pressed'), 'false');
    await b.click(); await b.click(); assert.equal(await b.getAttribute('aria-pressed'), 'false');
    const phone = await open(390, 'dark', { high: 844 });
    assert.equal(await phone.p.locator('[aria-label="Arrange"]').count(), 0, 'none on the phone'); await phone.close();
    say(`an icon ${at.h} high beside tabs of ${at.tab}, ${at.right.toFixed(0)} from the map's right edge`);
  } finally { await s.close(); }
};
if (MANY) {
  for (const k of Object.keys(checks)) delete checks[k];
  for (const [w, high] of [[1440, 900], [390, 844], [360, 640]]) for (const half of [0, 1]) checks[`many-${w}-${half}`] = async say => {
    const s = await open(w, 'dark', { high }), { p } = s;
    try {
      for (const [i, name] of NAMES.entries()) if (i % 2 === half) {
        await stop(s, i);
        assert.ok(await cards(p).count() >= 30, `${name}: ${await cards(p).count()} cards`);
        await p.locator('.flow-panel-body').evaluate(e => { e.scrollTop = e.scrollHeight; }); await pause(200);
        const last = await p.evaluate(() => { const c = [...document.querySelectorAll('.flow-panel .queue-card')].at(-1).getBoundingClientRect(), b = document.querySelector('.flow-panel-body').getBoundingClientRect();
          const hit = y => !!document.elementFromPoint(c.left + c.width / 2, y)?.closest('.queue-card'); return { under: b.bottom - c.bottom, screen: innerHeight - b.bottom, seen: [hit(c.top + 3), hit(c.bottom - 3)], side: document.documentElement.scrollWidth - innerWidth, page: document.documentElement.scrollHeight - innerHeight }; });
        assert.ok(last.under >= 0 && last.screen >= 0 && last.seen[0] && last.seen[1] && last.side === 0, `${name} at ${w}x${high}: the last card in view: ${JSON.stringify(last)}`);
      }
      say(`${w}x${high}: 30 cards scroll to the last at each`);
    } finally { await s.close(); }
  };
}

const shot = (i, w, m) => [`${NAMES[i]}-${w}-${m}`, async () => { const s = await open(w, m, { high: w < 500 ? 844 : 900 }); try { await stop(s, i); await shoot(s, NAMES[i]); } finally { await s.close(); } }];
const row = (name, m, press) => [`${name}-1440-${m}`, async () => { const s = await open(1440, m); try { if (press) { await s.p.getByRole('button', { name: 'Arrange', exact: true }).click(); await pause(300); } await shoot(s, name); } finally { await s.close(); } }];
const shots = Object.fromEntries([row('arrange', 'dark'), ...(before ? [] : [row('arrange', 'light'), row('arranging', 'dark', true), shot(6, 390, 'dark'), shot(8, 390, 'dark')]),
  ...[1440, 390].flatMap(w => ['dark', 'light'].map(m => shot(1, w, m))), ...[2, 3, 4, 5, 6, 7, 8].map(i => shot(i, 1440, 'dark'))]);
// Queued beside the others, for the eye: asked for by name, no part of the set
if (process.argv.some(a => a.startsWith('--only=queued'))) Object.assign(shots, Object.fromEntries([shot(0, 1440, 'dark'), shot(0, 390, 'dark')]));
const clips = { 'building-390-dark': async () => {
  const s = await open(390, 'dark', { high: 844, motion: true }), { p } = s;
  try {
    await clip(s, 'building-390-dark', async () => {
      await s.station(1); await pause(900);
      const body = p.locator('.flow-panel-body'), b = await body.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
      for (let i = 0; i < 2; i++) await s.fingers([[x, y + 110]], [[x, y - 110]], 24);
      assert.ok(await body.evaluate(e => e.scrollTop) > 100, 'the list scrolled');
      const near = await cards(p).evaluateAll((all, y) => all.findIndex(c => c.getBoundingClientRect().bottom > y), y);
      await s.press(cards(p).nth(near), 1600);
      await p.locator(`${DIALOG} button[aria-label="Close"]`).first().tap(); await pause(1300);
    });
  } finally { await s.close(); }
} };
// the same board while somebody has paused landing: asked for by name with its own sample (PAUSED, above)
if (PAUSED) { for (const k of Object.keys(shots)) delete shots[k]; Object.assign(shots, { 'landing-paused-1440-dark': async () => { const s = await open(1440, 'dark', { high: 900 }); try { await stop(s, 4); await shoot(s, 'landing-paused'); } finally { await s.close(); } } }); }
if (before) assert.ok(process.argv.includes('--shots'), '--before is for the pictures');
await run({ checks, shots, clips, histories });
