// T1059: the Flow map's Queued is a plain list of cards, all one width, with small coloured tags for what each waits for, and
// For you's stack (whose fan Queued had until now) is as it was. Run from board/ on the PC (t1059-pc.sh, which builds main's
// board too). The queue is made up: a card of every kind.
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: main's, from FIXTURE_DIST)
//   --clips     the clip on a phone            --only=a,b   the checks or pictures whose name starts so
// Pictures: list-<width>-<mode>-{before,after}.png in HEAVY_OUT.
import assert from 'node:assert/strict';
import { before, clip, DIALOG, held, open, PANEL, pause, run, sample, shoot, spot, title } from './flow-queue-lib.mjs';

const LONG = 'renderer/' + 'bridgesAndWiresAndMirrors'.repeat(8);
/** id, minutes queued, its words, its hold, its brief's title. */
const QUEUE = [
  ['T9961', 2900, 'Search', held('after the search box', { after: ['T9951'] }), 'Search finds parked ideas by the words inside them'],
  ['T9962', 1500, 'Colour', held('Your pick between the two: D-T9962'), 'The grid’s own colour'],
  ['T9963', 1300, 'Undo', held('after all four', { after: ['T9954', 'T9953', 'T9951', 'T9969'] }), 'Undo goes back ten moves, and says which one it is about to undo'],
  ['T9964', 1100, 'Tabs', held('after both', { after: ['T9953', 'T9951'] }), 'The settings page in tabs'],
  ['T9965', 800, 'Saves', held('Goes in once v0.80.0 is out'), 'Saved maps take half the space'],
  ['T9966', 400, 'Dates', undefined, 'Dates read in your own time zone everywhere, also in the weekly mail and on the printed page'],
  ['T9967', 45, 'A quieter click', held('after T9951, two harness cards being built', { auto: { after: 'T9951', why: 'H' } }), 'A quieter click for a switch'],
  ['T9968', 9, LONG, undefined, undefined],
  ['T9969', 3, 'Dusk lamp', undefined, 'A lamp that dims at dusk'],
];
sample({ queue: QUEUE, asks: [['D-T9962', 'Which colour for the grid?'], ['D-T9970', 'Which lamp first?'], ['D-T9971', 'Keep the old sound?']],
  stages: { T9951: { stage: 'building', who: 'eng1' }, T9969: { stage: 'queued' }, T9953: { stage: 'review', who: 'eng2' }, T9954: { stage: 'landing', who: 'eng3' } },
  releases: [{ version: 'v0.80.0', status: 'ready' }] });
/** Each card's words, its tags with their colour, and what its name ends with. */
const WAITS = {
  T9961: ['Waits for', [['T9951', 'info']], 'Waits for T9951, being built'],
  T9962: ['', [['Waits for you', 'caution']], 'Waits for you'],
  T9963: ['Waits for', [['T9969', 'grey'], ['T9951', 'info'], ['+2', 'grey']], 'Waits for T9969, not started; T9951, being built; T9953, in review; T9954, landing'],
  T9964: ['Waits for', [['T9951', 'info'], ['T9953', 'success']], 'Waits for T9951, being built; T9953, in review'],
  T9965: ['Waits for', [['v0.80.0', 'success']], 'Waits for v0.80.0, ready to release'],
  T9966: ['Starts next', [], 'Starts next'],
  T9967: ['', [['Waits its turn', 'grey']], 'Waits its turn'],
  T9968: ['Ready', [], 'Ready'], T9969: ['Ready', [], 'Ready'],
};
const FULL = Object.fromEntries(QUEUE.map(([id, , text, , t]) => [id, t ?? text]));
const card = (p, id) => p.locator(`${PANEL} button[data-row="${id}"]`);
const focused = p => p.evaluate(() => document.activeElement.getAttribute('data-row'));
const scrolled = p => p.locator('.flow-panel-body').evaluate(e => Math.round(e.scrollTop));

/** Every card: where it is, what it shows and where, and the contrast of each tag's words. */
const measure = p => p.evaluate(() => {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = c => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data]; };
  const light = c => { const [r, g, b] = rgb(c).map(v => (v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  const edges = r => ({ l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }), box = e => edges(e.getBoundingClientRect());
  const ink = e => { const r = document.createRange(); r.selectNodeContents(e); return edges(r.getBoundingClientRect()); };
  const body = document.querySelector('.flow-panel-body');
  return { body: { ...box(body), wide: body.scrollWidth - body.clientWidth }, cards: [...body.querySelectorAll('button[data-row]')].map(c => {
    const t = c.querySelector('.queue-title'), words = c.querySelector('.queue-words');
    return { id: c.dataset.row, name: c.getAttribute('aria-label'), all: c.textContent, own: box(c), transform: getComputedStyle(c).transform, bg: getComputedStyle(c).backgroundColor, edge: getComputedStyle(c).borderTopColor,
      number: ink(c.querySelector('b')), time: ink(c.querySelector('.queue-time')), timeSays: c.querySelector('.queue-time').textContent, words: words && ink(words), says: words?.textContent ?? '',
      tags: [...c.querySelectorAll('.queue-tags > span')].map(w => { const e = w.firstElementChild, s = getComputedStyle(e); return { ...box(e), says: e.textContent, title: w.title, ink: ink(e), bg: s.backgroundColor, line: /([\w-]+\([^)]*\)) 0px 0px 0px 1px inset/.exec(s.boxShadow)?.[1] ?? '', reads: contrast(s.color, s.backgroundColor), lines: ink(e).h / parseFloat(getComputedStyle(e.firstElementChild).fontSize) }; }),
      title: { ...box(t), says: t.textContent, lines: Math.round(t.scrollHeight / 20), cut: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1 } };
  }) };
});
async function faces(s, say) {
  const { body, cards } = await measure(s.p), tones = {};
  assert.deepEqual(cards.map(c => c.id), QUEUE.map(q => q[0]), 'the queue’s own order, all of them');
  assert.equal(body.wide, 0, 'nothing off the side of the details');
  for (const [i, c] of cards.entries()) {
    const [says, tags, name] = WAITS[c.id], what = `${c.id} at ${s.width} ${s.mode}`;
    assert.equal(c.all, c.id + c.timeSays + says + tags.map(t => t[0]).join('') + c.title.says, `${what}: nothing but these`);
    assert.equal(c.name, `${c.id}, ${c.id === 'T9968' ? LONG.slice(0, 90) + '…' : FULL[c.id]}. ${name}`, what);
    assert.deepEqual([c.own.l, c.own.w, c.transform], [cards[0].own.l, cards[0].own.w, 'none'], `${what}: one width`);
    if (cards[0].own.w >= 352) assert.equal(c.own.h, cards[0].own.h, `${what}: a wide card is one size`); // flow.css: 22rem, of the list
    else assert.ok(c.own.b - c.title.b <= 11 && c.title.h === c.title.lines * 20, `${what}: a narrow one ends under its title: ${JSON.stringify([c.own, c.title])}`);
    if (i) assert.ok(c.own.t - cards[i - 1].own.b >= 6, `${what}: under the one before it`);
    if (s.phone) assert.ok(c.own.h >= 44, `${what}: a finger high`);
    assert.ok(c.title.says.trim() && !c.title.cut && c.title.b <= c.own.b - 4, `${what}: "${c.title.says}" cut ${c.title.cut}`);
    if (c.title.says.endsWith('…') && c.id !== 'T9968') { const kept = c.title.says.slice(0, -1); assert.ok(FULL[c.id].startsWith(kept) && !/[\p{L}\d’]/u.test(FULL[c.id][kept.length] ?? ' '), `${what}: cut at a word, "${c.title.says}"`); }
    assert.ok(c.time.l - c.number.r >= 4, `${what}: the number and the time apart`);
    const parts = [c.number, c.time, ...(c.words ? [c.words] : []), ...c.tags, c.title];
    for (const [j, a] of parts.entries()) {
      assert.ok(a.l >= c.own.l + 4 && a.r <= c.own.r - 4 && a.t >= c.own.t && a.b <= c.own.b, `${what}: part ${j} inside its card: ${JSON.stringify(a)} in ${JSON.stringify(c.own)}`);
      for (const b of parts.slice(j + 1)) assert.ok(a.r + 3 <= b.l || b.r + 3 <= a.l || a.b <= b.t + 1 || b.b <= a.t + 1, `${what}: ${JSON.stringify(a)} touches ${JSON.stringify(b)}`);
    }
    for (const [j, t] of c.tags.entries()) {
      assert.ok(t.lines < 2 && t.ink.l >= t.l + 4 && t.ink.r <= t.r - 4 && t.ink.b <= t.b + 1, `${what}: ${t.says} whole on one line`);
      assert.ok(t.reads >= 4.5, `${what}: ${t.says} reads at ${t.reads.toFixed(2)}`);
      assert.notEqual(t.bg, c.bg, `${what}: ${t.says} stands off its card`);
      assert.equal(t.line, tags[j][1] === 'grey' ? c.edge : '', `${what}: only a grey tag has an outline, inside it, the same line as its card's: ${t.says}`);
      assert.equal(t.h, cards[0].tags[0].h, `${what}: ${t.says} is as high as a coloured one`);
      (tones[tags[j][1]] ??= new Set()).add(t.bg);
    }
  }
  assert.deepEqual([Object.values(tones).map(t => t.size), new Set(Object.values(tones).flatMap(t => [...t])).size], [[1, 1, 1, 1], 4], 'four colours, each its own');
  const four = cards.find(c => c.id === 'T9963');
  assert.deepEqual(four.tags.map(t => t.title), ['T9969, not started', 'T9951, being built', 'T9953, in review; T9954, landing'], 'the same words for a mouse');
  say?.(`${s.width} ${s.mode}: 9 cards of ${cards[0].own.w.toFixed(0)} × ${[...new Set(cards.map(c => c.own.h))].sort((a, b) => a - b).join(', ')}; tags ${cards[0].tags[0].h.toFixed(1)} high, read at ${Math.min(...cards.flatMap(c => c.tags.map(t => t.reads))).toFixed(1)} or more; ${QUEUE.filter(q => q[0] !== 'T9968').map(q => cards.find(c => c.id === q[0]).title.says).filter(t => t.endsWith('…')).length} titles cut at a word`);
}
/** The last card is all in view once the list is at its end. */
async function reach(s) {
  const at = await s.p.evaluate(() => { const body = document.querySelector('.flow-panel-body'), b = body.getBoundingClientRect(), c = [...body.querySelectorAll('button[data-row]')].at(-1).getBoundingClientRect();
    const seen = document.elementFromPoint(c.left + c.width / 2, c.bottom - 3)?.closest('button')?.dataset.row; return { top: c.top - b.top, under: b.bottom - c.bottom, screen: innerHeight - c.bottom, seen }; });
  assert.ok(at.top >= 0 && at.under >= 0 && at.screen >= 0 && at.seen === QUEUE.at(-1)[0], `the last card is all in view at ${s.width}: ${JSON.stringify(at)}`);
}
const middle = async l => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
/** To the list's end, by a finger or a wheel. */
async function toEnd(s) {
  const [x, y] = await middle(s.p.locator('.flow-panel-body'));
  for (let i = 0, was = -1; i < 14 && was !== await scrolled(s.p); i++) {
    was = await scrolled(s.p);
    if (s.phone) await s.fingers([[x, y + 60]], [[x, y - 90]]); else { await s.p.mouse.move(x, y); await s.p.mouse.wheel(0, 300); await pause(250); }
  }
}

const checks = {};
for (const [w, m, high] of [[1440, 'dark'], [1440, 'light'], [402, 'dark'], [402, 'light'], [402, 'dark', 600], [360, 'dark', 640], [1200, 'dark'], [1024, 'light'], [874, 'dark', 402]]) checks[`faces-${w}-${high ?? 0}-${m}`] = async say => {
  const s = await open(w, m, { high }), { p } = s;
  try {
    await s.station(0);
    assert.match(await p.locator(`${PANEL} header`).innerText(), /9 cards/);
    assert.equal(await scrolled(p), 0, 'it opens at the top');
    await faces(s, say);
    await toEnd(s); await reach(s);
    assert.equal(await p.locator(DIALOG).count(), 0, 'scrolling the list opens no card');
    assert.equal(await title(p), 'Queued');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing off the side');
  } finally { await s.close(); }
};
for (const w of [1440, 402]) {
  checks[`press-${w}`] = async say => { // each card's corners and middle, on the first press
    const s = await open(w, 'dark'), { p } = s, box = p.locator(DIALOG).first();
    try {
      await s.station(0); await toEnd(s);
      for (const [id, fx, fy] of [['T9969', .5, .5], ['T9968', .04, .15], ['T9967', .95, .85]]) {
        const l = card(p, id), b = await l.boundingBox(), was = await scrolled(p);
        await s.at(b.x + b.width * fx, b.y + b.height * fy, 900);
        assert.ok((await box.innerText()).includes(id), `one press opens ${id}`);
        if (s.phone) await box.locator('button[aria-label="Close"]').first().tap(); else await p.keyboard.press('Escape');
        await box.waitFor({ state: 'detached' }); await pause(300);
        assert.deepEqual([await title(p), await focused(p), await scrolled(p)], ['Queued', id, was], 'closed: the same place, the focus on the card');
      }
      await s.at(...await spot(p));
      assert.equal(await title(p), null, 'a press on the empty map closes the details');
      say('any part of a card opens it on the first press; closing it comes back to it; the empty map closes the list');
    } finally { await s.close(); }
  };
}
checks.keys = async say => {
  const s = await open(1440, 'light'), { p } = s, box = p.locator(DIALOG).first();
  try {
    await p.locator('.flow-map [data-station="0"]').focus(); await p.keyboard.press('Enter'); await pause(500);
    assert.deepEqual([await title(p), await focused(p), await p.locator(DIALOG).count()], ['Queued', 'T9961', 0], 'opened by the keyboard, on the first card, and opening none');
    for (const [id] of QUEUE.slice(1)) { await p.keyboard.press('Tab'); assert.equal(await focused(p), id); }
    await pause(300); await reach(s); // the focus brings it into view
    assert.notEqual(await card(p, 'T9969').evaluate(e => getComputedStyle(e).outlineStyle), 'none', 'the focus shows');
    await p.keyboard.press('Enter'); await box.waitFor(); await pause(500);
    assert.ok((await box.innerText()).includes('T9969'));
    await p.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); await pause(300);
    assert.deepEqual([await title(p), await focused(p)], ['Queued', 'T9969']);
    await p.keyboard.press('Escape'); await pause(300);
    assert.equal(await title(p), null, 'and Escape closes the list');
    say('Enter on the station, Tab through all nine, Enter opens, Escape comes back, Escape closes');
  } finally { await s.close(); }
};
for (const w of [1440, 402]) checks[`foryou-${w}`] = async say => { // the fan Queued shared until now
  const s = await open(w, 'dark', { motion: true }), { p } = s, front = () => p.locator('.fy-deck-card[data-depth="0"]'), key = () => front().locator('[data-stack-card]').getAttribute('data-stack-card');
  try {
    await s.press(p.locator('.fy-bar'), 1200);
    const fan = await p.locator('.fy-deck-card').evaluateAll(cs => cs.map(c => { const b = c.getBoundingClientRect(); return [+c.dataset.depth, b.top, b.width]; }).sort((a, b) => a[0] - b[0]));
    assert.equal(fan.length, 3);
    for (let i = 1; i < fan.length; i++) assert.ok(fan[i][1] < fan[i - 1][1] && fan[i][2] < fan[i - 1][2], `behind, higher and narrower: ${JSON.stringify(fan)}`);
    const first = await key(), b = await front().boundingBox(), x = b.x + b.width / 2, y = b.y + 24;
    await s.drag([x, y], [x, y + 160]); await pause(500);
    const second = await key(); assert.notEqual(second, first, 'a swipe down: the next');
    await s.drag([x, y], [x, y - 160]); await pause(500);
    assert.equal(await key(), first, 'a swipe up: the last again');
    await p.keyboard.press('ArrowDown'); await pause(600); assert.equal(await key(), second, '↓');
    if (!s.phone) { await p.mouse.move(x, y); await p.mouse.wheel(0, -100); await pause(600); assert.equal(await key(), first, 'a wheel'); }
    say(`three cards fan, ${fan.map(f => f[2].toFixed(0)).join(' ')} wide; swipe down and up, ↓${s.phone ? '' : ', a wheel'}`);
  } finally { await s.close(); }
};

const shots = Object.fromEntries([1440, 402].flatMap(w => ['light', 'dark'].map(m => [`list-${w}-${m}`, async () => { const s = await open(w, m); try { await s.station(0); await shoot(s, 'list'); } finally { await s.close(); } }])));
const clips = { 'list-402-dark': async () => {
  const s = await open(402, 'dark', { motion: true }), { p } = s;
  try {
    await clip(s, 'list-402-dark', async () => {
      await s.station(0); await pause(900);
      await toEnd(s); await pause(500);
      await s.press(card(p, 'T9968'), 1600);
      await p.locator(`${DIALOG} button[aria-label="Close"]`).first().tap(); await pause(1300);
    });
  } finally { await s.close(); }
} };
if (before) assert.ok(process.argv.includes('--shots'), '--before is for the pictures');
await run({ checks, shots, clips });
