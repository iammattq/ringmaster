// @vitest-environment jsdom
// T1100: a Building train's place is the work done: a step reported takes it to that step's mark, and it glides towards the
// next one but never reaches it unreported. With no listed steps it goes by time. In a browser: on the PC (its report).
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { duration } from '../board/node_modules/@levain/tokens';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carry, overdue, placeAt, stations, type Card } from '../board/src/flow/model';
import { Train } from '../board/src/flow/Trains';
import { ShapeContext } from '../board/src/ly1/shape/context';
import { progression, stepCount } from '../core/board/progress.mjs';
import { CODEX_NOTE } from '../core/codex-member.mjs';
import type { BoardState } from '../core/types';

const start = Date.parse('2026-12-24T12:00:00Z'), MIN = 60000;
const iso = (minutes: number) => new Date(start + minutes * MIN).toISOString();

describe('the steps a brief lists', () => {
  const list = '1. Tests.\n2. The page.\n\n3. Pictures.\n\nDone =\n1. All of it.\n';
  it.each([
    '## Steps', '## Steps (20 minutes or less each, commit after each step)', 'Steps:', 'Steps (each at most 20 minutes):',
    'Steps, 20 minutes each at most, a commit after each:', '**Steps, 20 minutes each at most, one progress line after each:**', '**Steps:**',
    'Steps (each 20 minutes or less). After each, run the touched tests.', '## Steps — 20 minutes each', '## Steps - 20 minutes each',
  ])('are counted under "%s"', line => {
    expect(stepCount(`# T5: x\n\nTarget.\n\n${line}\n${list}`)).toBe(3);
    expect(stepCount(`# T5: x\n\n${line}\n\n${list}`)).toBe(3);
  });

  it('are counted past a line on how to do them, and past a step\'s own further lines', () => {
    expect(stepCount(`Steps, 20 minutes each at most:\nAfter each step, run the touched tests.\n${list}`)).toBe(3);
    expect(stepCount('Steps:\n1. One.\n   More on it.\n2. Two.\nStop if: never.\n')).toBe(2);
  });

  it('are none where the line lists none, however many numbers come later', () => {
    for (const line of ['Steps: yours, at most 5.', 'Steps: yours, the five above in order.', 'Steps to see it:', 'Steps 2 and 3 are the page:', 'The steps:'])
      expect(stepCount(`# T5: x\n\n${line}\n\nDone =\n\n${list}`)).toBeNull();
    expect(stepCount('Steps: yours, at most 5.\nDone =\n1. All of it.\n')).toBeNull();
    expect(stepCount('Steps to see it:\n1. Open it.\n')).toBeNull();
  });

  it('are the first list that has some', () => {
    expect(stepCount(`Steps: yours, in this order.\n\n## Steps\n${list}`)).toBe(3);
  });
});

/** T5, in Building with eng3, its brief listing five steps, after these inbox lines: [minute, words, kind]. */
type Said = [number, string, ('progress' | 'done' | 'back')?];
const FIVE = '# T5: x\n\nSteps (each at most 20 minutes):\n1. a\n2. b\n3. c\n4. d\n5. e\n';
const stageOf = (said: Said[], others: Record<string, Said[]> = {}) => {
  const lines = (all: Said[]) => all.map(([m, text, kind = 'progress']) => kind === 'back' ? { at: iso(m), kind: 'answer', text, back: true } : { at: iso(m), kind, text });
  return progression({
    next: [], taken: [{ id: 'T5', text: 'x', at: iso(0) }], people: [{ who: 'eng3', now: 'T5: x' }], registry: [], queue: { decide: [], look: [] }, merges: [], briefs: { T5: FIVE },
    inbox: { eng3: lines(said), ...Object.fromEntries(Object.entries(others).map(([who, all]) => [who, lines(all)])) },
  } as never).stages.T5;
};
const step = (...said: Said[]) => stageOf(said).step;

describe('the step reported', () => {
  it('is the highest one, with when it was first said', () => {
    expect(stageOf([[1, 'T5 step 1: tests'], [5, 'T5 step 2: page'], [8, 'T5 step 2: page again'], [9, 'T5 step 1: a late fix']]))
      .toEqual({ stage: 'building', who: 'eng3', step: 2, steps: 5, stepAt: iso(5) });
    expect(step([1, 'T5 step 9: beyond'])).toBe(5);
  });

  it.each<[string, number]>([
    ['T5 step 3: x', 3], ['T5: step 3, x', 3], ['T5 · step 3: x', 3], ['T5 Step 3 of 5: x', 3], ['T5 step 3b: x', 3], ['T4 · T5 step 3: x', 3],
    ['T5 steps 1-3 committed', 3], ['T5 steps 1–3: x', 3], ['T5 steps 1 to 4: x', 4], ['T5: steps 2 and 3 drafted', 3], ['T5 steps 1, 2 and 4: x', 4], ['T5 steps 2, 3: x', 3],
    ['eng3 T5 step 3 both earned', 3], ['eng3: T5 step 3: x', 3],
    ['T5 round 3 step 1/2: x', 1], ['T5 part 2 steps 1-3: x', 3], ['T5 round 2: steps 2-4 on the page', 4], ['T5 resume step 1: x', 1], ['T5 step 1+2: x', 2], ['T5 steps 1, 2, 4 (core)', 4],
    ['T5 step 3: started cards stay', 3], ['T5 step 3: next hold names it', 3],
    ['T5 step 2, starting step 3', 2], ['T5 step 2 - next: step 3', 2], ['T5 step 2, next is step 3', 2], ['T5 steps 1-2, started on step 3', 2], ['T5 step 2: starting step 3', 2],
    ['T5 step 1, 4 tests pass', 1], ['T5 step 1 - 4 files', 1], ['T5 steps 1-2, 4 tests pass', 2],
  ])('reads "%s"', (text, n) => expect(step([1, text])).toBe(n));

  it.each([
    'T6 step 3: another card', 'eng3 T6 step 3: another card', 'T5 (T6 step 3): what it is built on', 'T5: main merged in with T6 step 3', 'T6: T5 step 3 is in it',
    'step 3: no card said', 'eng3 step 3: no card said', 'eng4 T5 step 3: someone else\'s name', 'T5: plan read; starting step 3', 'T5 step 3 started: reading', 'T5 step 3 started, step 2 is green', 'T5 step 3, started', 'T5 step 3 of 5 started', 'T5 step 3: starting the icons', 'T5 step 3 next', 'T5: the guide\'s step 3 says it',
  ])('reads none in "%s"', text => expect(step([1, text])).toBeUndefined());
});

it('is what a Codex worker is told to write', () => {
  const said = /start its line "(<ID> step <n>:)"/.exec(CODEX_NOTE)?.[1] ?? '';
  expect(step([1, said.replace('<ID>', 'T5').replace('<n>', '2') + ' the page'])).toBe(2);
});

describe('a send-back', () => {
  const round = (...after: Said[]): Said[] => [[1, 'T5 step 4: d'], [2, 'T5 step 5: e'], [3, 'T5: landed', 'done'], [4, 'T5 review: one fix', 'back'], ...after];

  it('starts it over, with no step', () => {
    expect(stageOf(round())).toEqual({ stage: 'building', who: 'eng3', steps: 5, since: iso(4) });
  });

  it('counts no number said before it, however often it is said again', () => {
    expect(stageOf(round([5, 'T5 step 4: the fix'], [6, 'T5 step 5: again'], [7, 'T5 step 1: a fix']))).toEqual({ stage: 'building', who: 'eng3', steps: 5, since: iso(4) });
  });

  it('counts no number past the list either, once its last step was said before it', () => {
    expect(stageOf(round([5, 'T5 step 6: the fix'], [6, 'T5 step 7: more']))).toEqual({ stage: 'building', who: 'eng3', steps: 5, since: iso(4) });
    // from the fourth, it is the fifth
    expect(stageOf([[1, 'T5 step 4: d'], [3, 'T5: landed', 'done'], [4, 'T5 review: one fix', 'back'], [5, 'T5 step 7: the fix']])).toMatchObject({ step: 5, stepAt: iso(5) });
  });

  it('counts a step past the ones said before it', () => {
    const early: Said[] = [[1, 'T5 steps 1-3: c'], [2, 'T5: first part', 'done'], [3, 'T5 review: go on', 'back']];
    expect(stageOf([...early, [4, 'T5 step 2: a fix']]).step).toBeUndefined();
    expect(stageOf([...early, [4, 'T5 step 2: a fix'], [6, 'T5 step 4: d']])).toMatchObject({ step: 4, stepAt: iso(6), since: iso(3) });
  });

  it('starts it over again at each one before its next done', () => {
    const again = round([5, 'T5 step 6: a fix'], [7, 'T5 review: one more', 'back']);
    expect(stageOf(again)).toEqual({ stage: 'building', who: 'eng3', steps: 5, since: iso(4), stepAt: iso(7) });
    expect(stageOf([...again, [8, 'T5 step 6: a fix']]).step).toBeUndefined();
    // on the map: from the lane's end to its start
    const now = start + 7 * MIN, before = at({ step: 5, steps: 5, since: iso(4), stepAt: iso(5) }, 7);
    expect(placeAt(card(carry(before, at(stageOf(again), 7), now)).ride!, now)).toBe(0);
  });

  it('starts it over at a second one with no step counted between them', () => {
    const now = start + 60 * MIN, before = at(stageOf(round([5, 'T5 step 5: the fix'])), 60), after = at(stageOf(round([60, 'T5 review: one more', 'back'])), 60);
    expect(placeAt(card(before).ride!, now)).toBeGreaterThan(mark(1) * .9);
    const sent = carry(before, after, now);
    expect(placeAt(card(sent).ride!, now)).toBe(0);
    // the same push again takes nothing back
    const later = now + 2 * MIN, seen = placeAt(card(sent).ride!, later);
    expect(placeAt(card(carry(sent, at(stageOf(round([60, 'T5 review: one more', 'back'])), 62), later)).ride!, later)).toBe(seen);
  });

  it('counts the ones an earlier worker had said', () => {
    expect(stageOf([[3, 'T5: landed', 'done'], [4, 'T5 review: one fix', 'back'], [5, 'T5 step 3: a fix']], { eng1: [[1, 'T5 step 3: c']] }).step).toBeUndefined();
  });
});

/** One card in Building since the start; five steps make four minutes each at the usual 20. */
const board = (stage: object = {}) => ({
  next: [], estimates: { building: 20, review: 10, checks: 5, landing: 4, tiers: {} },
  progress: { members: {}, stages: { T1: { stage: 'building', who: 'eng1', ...stage } }, started: [{ id: 'T1', text: 'T1 title', at: iso(0) }], facts: {} },
}) as unknown as BoardState;
const at = (stage: object, minutes: number) => stations(board(stage), undefined, start + minutes * MIN);
const card = (stops: ReturnType<typeof stations>) => stops[1].cards[0];
const place = (stage: object, minutes: number) => placeAt(card(at(stage, minutes)).ride!, start + minutes * MIN);
const END = .95, mark = (k: number, of = 5) => END * k / of, LATE = 100000;

describe('the place on the lane', () => {
  it('starts at the lane\'s start, and each step reported is its mark, the last one the end', () => {
    expect(place({ steps: 5 }, 0)).toBe(0);
    for (let k = 1; k <= 5; k++) expect(place({ step: k, steps: 5, stepAt: iso(6) }, 6)).toBeCloseTo(mark(k), 10);
  });

  it('glides on from there at the usual time\'s pace, slowing, and stays short of the next mark however late', () => {
    for (let k = 0; k < 5; k++) {
      const from = k ? 6 : 0, stage = { steps: 5, ...(k && { step: k, stepAt: iso(from) }) };
      const seen = [0, 1, 2, 3, 4, 8, 40, LATE].map(m => place(stage, from + m));
      for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
      expect(seen[1] - seen[0]).toBeGreaterThan(seen[4] - seen[3]);
      expect(seen[4]).toBeGreaterThan(mark(k) + mark(1) * .8); // its share of the usual time gone
      expect(seen.at(-1)).toBeLessThan(mark(k + 1) - mark(1) * .04);
    }
    expect(place({ step: 5, steps: 5, stepAt: iso(6) }, LATE)).toBeCloseTo(END, 10);
  });

  it('is by time alone with no listed steps, whatever is reported', () => {
    for (const minutes of [0, 6, 20, 60]) {
      const x = minutes / 20, before = x <= 1 ? 1.2 * x - .35 * x * x : .85 + .1 * (1 - Math.exp(-5 * (x - 1)));
      expect(place({}, minutes)).toBe(before);
      expect(place({ step: 3, stepAt: iso(2) }, minutes)).toBe(before);
    }
  });

  it('says it is late by its whole time in Building, not a step\'s', () => {
    const { ride } = card(at({ step: 4, steps: 5, stepAt: iso(19) }, 21));
    expect([19.9, 20.1].map(m => overdue(ride!, start + m * MIN))).toEqual([false, true]);
  });

  it('starts over at a send-back, near the start until its next done', () => {
    const before = at({ step: 5, steps: 5, stepAt: iso(9) }, 10), now = start + 10 * MIN;
    const sent = carry(before, at({ steps: 5, since: iso(10) }, 10), now);
    expect(placeAt(card(sent).ride!, now)).toBe(0);
    expect(placeAt(card(sent).ride!, start + LATE * MIN)).toBeLessThan(mark(1));
    expect(card(sent).steps).toBeUndefined();
  });

  it('never goes back at a push, nor past a mark nobody reported', () => {
    const now = start + 7 * MIN, was = at({ step: 1, steps: 5, stepAt: iso(4) }, 7), seen = placeAt(card(was).ride!, now);
    const slower = at({ step: 1, steps: 5, stepAt: iso(4) }, 7);
    card(slower).ride!.usual = 200; // the usual time grew
    expect(placeAt(card(carry(was, slower, now)).ride!, now)).toBeCloseTo(seen, 10);
    // it was placed by time, its steps not known yet
    const timed = at({}, 60), listed = carry(timed, at({ step: 1, steps: 5, stepAt: iso(4) }, 60), start + 60 * MIN);
    expect(placeAt(card(listed).ride!, start + 60 * MIN)).toBeLessThan(mark(2));
  });
});

describe('the train', () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.assign(SVGElement.prototype, { getTotalLength: () => 400, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    vi.useFakeTimers({ now: start + 10 * MIN, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
    for (const k of ['getTotalLength', 'getPointAtLength']) delete (SVGElement.prototype as unknown as Record<string, unknown>)[k];
  });
  const show = (stage: object, instant = false) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: board(stage), open: () => {} } as never },
    createElement('svg', {}, createElement(Train, { card: stations(board(stage))[1].cards[0] as Card, phone: false, index: 0, count: 1, instant, ready: true, peek: false, opens: false })))));
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const x = () => Number(/translate\((\S+) /.exec(host.querySelector('.train > g')!.getAttribute('transform')!)![1]);
  const span = 102, middle = 200; // branch(false, 0, 1)
  const spot = (along: number) => middle + span * (2 * along - 1);
  async function seen(ms: number) {
    const all = [x()];
    for (let k = 0; k < ms / 20; k++) { await pass(20); all.push(x()); }
    return all;
  }
  const reported = () => ({ step: 2, steps: 5, stepAt: new Date().toISOString() });

  it('goes to its mark in one short smooth move', async () => {
    await show({ step: 1, steps: 5, stepAt: iso(2) });
    await pass(20000);
    const from = x();
    expect(from).toBeLessThan(spot(mark(2)));
    await show(reported());
    const all = [from, ...await seen(duration.travel + 40)];
    for (let k = 1; k < all.length; k++) { expect(all[k]).toBeGreaterThanOrEqual(all[k - 1] - .01); expect(all[k] - all[k - 1]).toBeLessThan((spot(mark(2)) - from) / 2); }
    expect(x()).toBeGreaterThanOrEqual(spot(mark(2)) - .1);
    expect(x()).toBeLessThan(spot(mark(2)) + 1);
  });

  it('goes there from where it is on its way in, too', async () => {
    await show({ steps: 5 });
    await pass(400);
    const from = x();
    await show(reported());
    expect(Math.abs(x() - from)).toBeLessThan(2);
    await pass(duration.travel + 40);
    expect(Math.abs(x() - spot(mark(2)))).toBeLessThan(1);
  });

  it('is there at once with Reduce Motion', async () => {
    await show({ step: 1, steps: 5, stepAt: iso(2) }, true);
    await show(reported(), true);
    expect(x()).toBeCloseTo(spot(mark(2)), 1);
  });
});
