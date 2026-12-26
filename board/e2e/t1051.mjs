// T1051: a press on a card in the Flow map's Queued opens the card's own window, which has the rest, and a press on the map's
// empty canvas closes any station's details. Run from board/ on the PC (t1051-pc.sh). The list itself is t1059.mjs's.
import assert from 'node:assert/strict';
import { at, DIALOG, held, open, pause, run, sample, spot, title, view } from './flow-queue-lib.mjs';

const LONG = 'renderer/' + 'bridgesAndWiresAndMirrors'.repeat(8);
/** id, minutes queued, its words, its hold, its brief's title. */
const QUEUE = [
  ['T9961', 2900, 'Search: parked ideas', held('T9958 is still moving the search box, and this one would have to be done twice if it went first. Starts the moment that is in.', { after: ['T9958'] }), 'Search finds parked ideas by the words inside them'],
  ['T9962', 1500, 'Dates', undefined, 'Dates read in your own time zone everywhere, also in the weekly mail and on the printed page'],
  ['T9963', 1300, 'Dusk lamp', undefined, 'A lamp that dims at dusk'],
  ['T9964', 1100, 'Tabs in settings', held('Both of the cards before it change the settings page.', { after: ['T9958', 'T9959'] }), 'The settings page in tabs'],
  ['T9965', 800, 'Smaller saves', held('Goes in once v0.79.0 is out, as the save format changes there.'), 'Saved maps take half the space'],
  ['T9966', 400, 'A colour for the grid', held('Your pick between the two: D-T9966'), 'The grid’s own colour'],
  ['T9967', 180, 'Undo should go back ten moves, and say which one it is about to undo, so nobody has to guess what the next press does.\nAlso on a phone, where there is no room for the list.', undefined, undefined],
  ['T9968', 45, LONG, undefined, undefined],
  ['T9969', 9, 'A quieter click', held('after T9958, two harness cards being built', { auto: { after: 'T9958', why: 'H' } }), 'A quieter click for a switch'],
];
sample({ queue: QUEUE, asks: [['D-T9966', 'Which colour for the grid?']], stages: { T9958: { stage: 'building', who: 'eng1' }, T9959: { stage: 'review', who: 'eng2' } } });
const RETURN = 'Made room for a fix';

const checks = {};
for (const w of [1440, 402]) {
  checks[`opens-${w}`] = async say => {
    const s = await open(w, 'dark'), { p } = s, card = p.locator('.flow-panel button[data-row="T9961"]'), focused = () => p.evaluate(() => document.activeElement.getAttribute('data-row'));
    try {
      await s.station(0);
      await s.press(card, 1200);
      const box = p.locator(DIALOG).first(); await box.waitFor();
      const words = await box.innerText();
      for (const part of ['would have to be done twice', 'T9958', 'History · 1 return']) assert.ok(words.includes(part), `the window has "${part}"`);
      const fold = box.locator('details[data-history] > summary'); await fold.scrollIntoViewIfNeeded();
      if (s.phone) assert.ok((await fold.boundingBox()).height >= 44, 'the History is a finger high');
      await s.press(fold);
      assert.ok((await box.innerText()).includes(RETURN), 'and what the History says');
      if (s.phone) await box.locator('button[aria-label="Close"]').first().tap(); else await p.keyboard.press('Escape');
      await box.waitFor({ state: 'detached' }); await pause(300);
      assert.deepEqual([await title(p), await focused()], ['Queued', 'T9961'], 'closed, the focus is on the card again');
      if (!s.phone) { await p.keyboard.press('Enter'); await box.waitFor(); await p.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); await pause(300); assert.equal(await focused(), 'T9961', 'by the keyboard too'); }
      // T1052: a press beside the window closes the window, and only it
      await s.press(card, 1200); await box.waitFor();
      await s.at(12, 300); await box.waitFor({ state: 'detached' }); await pause(300);
      assert.deepEqual([await title(p), await focused()], ['Queued', 'T9961'], 'a press outside the window leaves the details open');
      say('the reason, what it waits on and its History are in the window; the focus comes back');
    } finally { await s.close(); }
  };
  checks[`canvas-${w}`] = async say => {
    const s = await open(w, 'dark'), { p } = s;
    try {
      for (let i = 0; i < 9; i++) {
        await s.station(i);
        const name = await title(p); assert.ok(name, `station ${i} opens`);
        await s.at(...await spot(p));
        assert.equal(await title(p), null, `a press on the canvas closes ${name}`);
      }
      await s.station(0);
      const [x, y] = await spot(p), was = await view(p);
      await s.drag([x, y], [x + 30, y + 60]);
      assert.equal(await title(p), 'Queued', 'a drag leaves it open'); assert.notEqual(await view(p), was, 'and moves the map');
      const [u, v] = await spot(p), now = await view(p);
      if (s.phone) await s.fingers([[u - 20, v], [u + 20, v]], [[u - 34, v - 40], [u + 34, v + 40]]);
      else { await p.mouse.move(u, v); await p.keyboard.down('Control'); await p.mouse.wheel(0, -60); await p.keyboard.up('Control'); await pause(500); }
      assert.equal(await title(p), 'Queued', 'a pinch leaves it open'); assert.notEqual(await view(p), now, 'and zooms the map');
      if (!s.phone) { await p.mouse.wheel(0, 60); await pause(500); assert.equal(await title(p), 'Queued', 'a scroll leaves it open'); }
      await s.at(...await spot(p));
      assert.equal(await title(p), null, 'and the next press closes it');
      say(`all nine stations close on a press; ${s.phone ? 'a drag and a pinch' : 'a drag, a pinch and a scroll'} leave them open`);
    } finally { await s.close(); }
  };
}
// the details' × is a finger wide and high, also in a phone's lowest window (its one-row header)
for (const [w, h] of [[402, 874], [402, 300], [360, 568]]) checks[`close-${w}-${h}`] = async say => {
  const s = await open(w, 'dark', { high: h }), { p } = s;
  try {
    await s.station(h < 400 ? 1 : 0);
    const missed = await p.locator('.flow-close').evaluate(e => { const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = Math.max(b.y + b.height / 2, e.closest('.flow-panel').getBoundingClientRect().y + 22);
      return [[0, 0], [-21, 0], [21, 0], [0, -20], [0, 20], [-21, 20], [15, -15]].filter(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) !== e); });
    assert.deepEqual(missed, [], 'a press 21px from its middle is still on it (the panel’s own corner is round)');
    say('44px to press');
  } finally { await s.close(); }
};

await run({ checks, histories: { T9961: { backs: [{ at: at(900), why: RETURN, notice: null }], queue: [], rounds: [] } } });
