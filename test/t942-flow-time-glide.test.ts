// @vitest-environment jsdom
// T942: a card says its step, and is yellow all over once it's past its stage's usual time. T1100: with listed steps its
// place is the steps reported, else its time (t1100-building-steps.test.ts). In a browser: on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carry, overdue, placeAt, stations, type Card } from '../board/src/flow/model';
import { LaneChip, Train, named, places } from '../board/src/flow/Trains';
import { ShapeContext } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const start = Date.parse('2026-12-24T12:00:00Z'), MIN = 60000;
const iso = (minutes: number) => new Date(start + minutes * MIN).toISOString();
/** Cards by ID, each at its stage since the start; Building usually takes 20 minutes, Review 10, the checks 5. */
const board = (stages: Record<string, object>, more: object = {}) => ({
  next: [], estimates: { building: 20, review: 10, checks: 5, landing: 4, tiers: {} },
  progress: { members: {}, stages, started: Object.keys(stages).map(id => ({ id, text: id + ' title', at: iso(0) })),
    facts: Object.fromEntries(Object.keys(stages).map(id => [id, { doneAt: iso(0), at: iso(0) }])) }, ...more,
}) as unknown as BoardState;
const at = (state: BoardState, minutes: number) => stations(state, undefined, start + minutes * MIN);
const building = (more: object = {}) => ({ stage: 'building', who: 'eng1', ...more });

describe('the place on the lane', () => {
  const place = (stops: ReturnType<typeof stations>, minutes: number) => placeAt(stops[1].cards[0].ride!, start + minutes * MIN);

  it('is by time with no listed steps, any step reported or none', () => {
    const none = place(at(board({ T1: building() }), 6), 6);
    expect(none).toBeGreaterThan(0);
    expect(place(at(board({ T1: building({ step: 1 }) }), 6), 6)).toBe(none);
  });

  it('goes to a step\'s mark when it is reported, and on from there', () => {
    const before = at(board({ T1: building({ step: 1, steps: 5, stepAt: iso(5) }) }), 6);
    const after = carry(before, at(board({ T1: building({ step: 4, steps: 5, stepAt: iso(6) }) }), 6), start + 6 * MIN);
    expect(place(after, 6)).toBeCloseTo(.95 * 4 / 5);
    expect(place(after, 6.1)).toBeGreaterThan(place(after, 6));
  });
});

describe('the step', () => {
  const steps = (more: object, stage = 'building') => at(board({ T1: { ...building(more), stage } }), 1).flatMap(s => s.cards)[0].steps;

  it('is said only with a step reported and a known total, while it\'s built', () => {
    expect(steps({ step: 2, steps: 5 })).toBe('step 2 of 5');
    expect([steps({ step: 2 }), steps({ steps: 5 }), steps({}), steps({ step: 2, steps: 5 }, 'review')]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('is in the chip\'s name for a screen reader', () => {
    expect(named(at(board({ T1: building({ step: 2, steps: 5 }) }), 1)[1].cards[0])).toBe('T1, eng1, step 2 of 5: T1 title');
  });
});

it('is overdue past one time the usual', () => {
  const ride = { since: start, usual: 10 };
  expect([10, 10.1].map(m => overdue(ride, start + m * MIN))).toEqual([false, true]);
});

describe('on the map', () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.assign(SVGElement.prototype, { getTotalLength: () => 400, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    vi.useFakeTimers({ now: start, toFake: ['Date', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
    for (const k of ['getTotalLength', 'getPointAtLength']) delete (SVGElement.prototype as unknown as Record<string, unknown>)[k];
  });
  /** The cards of Building to Landing CI as Flow.tsx draws them, `count` lanes at a station. */
  const show = (state: BoardState, { count = 1, phone = false, instant = false } = {}) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, open: () => {} } as never },
    createElement('svg', {}, ...stations(state).slice(1, 5).flatMap(({ cards, rest }, k) => cards.map((card: Card, index: number) => {
      const own = { key: card.id, card, phone, index, count: Math.max(count, cards.length), instant, peek: false, opens: false };
      return k ? createElement(LaneChip, { ...own, station: k + 1, tone: card.failed ? 'stop' : rest }) : createElement(Train, { ...own, ready: true });
    }))))));
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const chip = (id: string) => host.querySelector(`[data-chip="${id}"]`)!;
  const tone = (id: string) => chip(id).closest('.train, .lane-chip')!.getAttribute('data-tone');
  const over = (id: string) => chip(id).querySelector('.who text')?.textContent;
  const beside = (id: string) => chip(id).parentElement!.querySelector('.member text')?.textContent;

  it('a card with listed steps goes to the mark of a reported step with no jump, and glides on', async () => {
    const x = () => Number(/translate\((\S+) /.exec(host.querySelector('.train > g')!.getAttribute('transform')!)![1]);
    vi.setSystemTime(start + 4 * MIN);
    await show(board({ T1: building({ step: 1, steps: 5, stepAt: iso(3) }) }));
    await pass(20000); // it has set out and is at its place
    const seen = [x()];
    for (let k = 0; k < 60; k++) {
      if (k === 4) await show(board({ T1: building({ step: 4, steps: 5, stepAt: new Date().toISOString() }) }));
      await pass(20);
      seen.push(x());
    }
    const moved = seen.at(-1)! - seen[0];
    expect(moved).toBeGreaterThan(80); // three fifths of its lane, less its glide so far
    for (let k = 1; k < seen.length; k++) { expect(seen[k]).toBeGreaterThanOrEqual(seen[k - 1]); expect(seen[k] - seen[k - 1]).toBeLessThan(moved / 2); }
    await pass(5000);
    expect(x()).toBeGreaterThan(seen.at(-1)!);
    expect(over('T1')).toBe('eng1 · step 4 of 5');
  });

  it('turns yellow by itself as it passes its usual time, in Building and past it', async () => {
    vi.setSystemTime(start + 9.9 * MIN);
    await show(board({ T1: building(), T2: { stage: 'review', who: 'eng2' } }));
    await pass(1000);
    expect([tone('T1'), tone('T2')]).toEqual(['good', 'good']);
    await pass(.2 * MIN);
    expect([tone('T1'), tone('T2')]).toEqual(['good', 'late']);
    await pass(10 * MIN);
    expect(tone('T1')).toBe('late');
  });

  it('a stopped card stays red however late, and one on a paused landing too', async () => {
    vi.setSystemTime(start + 60 * MIN);
    await show(board({ T1: building(), T2: { stage: 'checks', who: 'eng2', checks: { state: 'failed' } },
      T5: { stage: 'landing', who: 'eng5' } },
    { waiting: { eng1: { kind: 'blocked', text: 'the PC is down', at: iso(50) } }, holders: { T5: { kind: 'member', who: 'eng5', lead: 'eng5 landing', at: iso(0) } }, landing: 'Landing paused: freeze', landingProgress: { cards: ['T5'], at: iso(0), about: 60 } }));
    expect(['T1', 'T2', 'T5'].map(tone)).toEqual(['stop', 'stop', 'stop']);
    expect(beside('T5')).toBe('1h 0m'); // it's shown, and not in yellow
    expect(host.querySelector('[data-overdue]')).toBe(null);
  });

  it('one built outside the pool keeps its look: its time alone turns amber, past one and a half times the usual', async () => {
    const theirs = { who: 'night session', outside: true }, state = board({ T3: building(theirs), T4: { stage: 'review', ...theirs }, T6: { stage: 'checks', ...theirs } });
    const amber = () => ['T3', 'T4', 'T6'].filter(id => chip(id).parentElement!.querySelector('[data-overdue]'));
    vi.setSystemTime(start + 7.4 * MIN); // the checks usually take 5, Building 20
    await show(state);
    expect(amber()).toEqual([]);
    await pass(.2 * MIN);
    expect(amber()).toEqual(['T6']);
    vi.setSystemTime(start + 29.9 * MIN);
    await pass(1000);
    expect(amber()).toEqual(['T6']);
    await pass(.2 * MIN);
    expect(amber()).toEqual(['T3', 'T6']); // in Review its own session has it: never late (T852)
    expect(['T3', 'T4', 'T6'].map(tone)).toEqual(['good', 'good', 'good']);
    expect(host.querySelector('[data-over]')).toBe(null);
  });

  it('one built outside the pool takes its station\'s amber as before, never the filled chip', async () => {
    const state = board({ T1: { stage: 'checks', who: 'eng1' }, T6: { stage: 'checks', who: 'night session', outside: true } });
    state.progress.facts!.T6 = { doneAt: iso(58), at: iso(58) };
    vi.setSystemTime(start + 60 * MIN);
    await show(state);
    const over = (id: string) => chip(id).closest('.lane-chip')!.hasAttribute('data-over'), all = places(stations(state), false);
    expect(['T1', 'T6'].map(id => [tone(id), over(id), all.get(id)!.tone, all.get(id)!.over])).toEqual([['late', true, 'late', true], ['late', false, 'late', false]]);
    expect(chip('T6').parentElement!.querySelector('[data-overdue]')).toBe(null);
  });

  it('turns yellow on time with Reduce Motion too, when no push comes', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: start + 19.9 * MIN, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    await show(board({ T1: building() }), { instant: true });
    expect(tone('T1')).toBe('good');
    await pass(.2 * MIN);
    expect(tone('T1')).toBe('late');
  });

  it('a card at a late station off the lanes is not over time itself', () => {
    const state = board({ T1: building() });
    vi.setSystemTime(start + 30 * MIN);
    Object.assign(state, { next: [{ id: 'T8', text: 'Old', at: iso(-600) }, { id: 'T9', text: 'New', at: iso(29) }] });
    const stops = stations(state), all = places(stops, false);
    expect([stops[0].tone, all.get('T9')!.over, all.get('T1')!.over]).toEqual(['late', false, true]);
  });

  it('is its own colour: one late card at a station leaves the others there as they were', async () => {
    const state = board({ T1: { stage: 'review', who: 'eng1' }, T2: { stage: 'review', who: 'eng2' } });
    state.progress.facts!.T2 = { doneAt: iso(55) };
    vi.setSystemTime(start + 60 * MIN);
    expect(stations(state)[2].rest).toBe('late');
    await show(state);
    expect([tone('T1'), tone('T2')]).toEqual(['late', 'good']);
    const all = places(stations(state), false);
    expect([all.get('T1')!.tone, all.get('T2')!.tone]).toEqual(['late', 'good']); // as it sets off to the next station
  });

  it('says its step over the chip, nothing with no total, and only the name where names are on the lanes', async () => {
    vi.setSystemTime(start + MIN);
    const state = board({ T1: building({ step: 2, steps: 5 }), T2: building({ who: 'eng2', step: 2 }) });
    await show(state, { instant: true });
    expect([over('T1'), over('T2'), beside('T1')]).toEqual(['eng1 · step 2 of 5', 'eng2', '1m']);
    await show(state, { instant: true, phone: true, count: 8 });
    expect([over('T1'), over('T2'), beside('T1')]).toEqual(['eng1', 'eng2', '1m']); // no room there: a screen reader's name has it
  });
});
