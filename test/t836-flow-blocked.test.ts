// @vitest-environment jsdom
// T836: a stopped card is red on the Flow map with its reason, and its station's time is that card's own. The holders
// are the server's rule (holderOf), so a reason it words differently one day fails here. The same in a browser, with
// the lanes and the preview: board/e2e/t836.mjs, on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot } from '../board/node_modules/react-dom/client';
import { expect, it, vi } from 'vitest';
import { holderOf } from '../core/board/holder.mjs';
import { maxLanes } from '../board/src/flow/layout';
import { elapsed, stations, stoppedCards } from '../board/src/flow/model';
import { LaneChip, Train } from '../board/src/flow/Trains';
import { ShapeContext } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const now = Date.parse('2026-12-22T13:05:00Z');
const ago = (minutes: number) => new Date(now - minutes * 60000).toISOString();
type Of = { outside?: true; stage: string; age?: number; checks?: string; wait?: object; w?: object; held?: object; fact?: object };
/** Cards T1, T2, … each with a member of its own, its holder read as the server reads it. */
function board(cards: Of[], more: object = {}) {
  const state = { next: [], progress: { started: [], stages: {}, facts: {}, members: {} }, holders: {}, waiting: {}, watch: { people: {} }, ...more } as any;
  cards.forEach(({ outside, stage, age = 5, checks, wait, w, held, fact }, i) => {
    const id = 'T' + (i + 1), who = 'eng' + (i + 1);
    const s = { stage, who, since: ago(age), ...(outside && { outside }), ...(checks && { checks: { state: checks } }) };
    state.progress.started.push({ id, text: 'Sample ' + id, at: ago(age) });
    state.progress.stages[id] = s;
    state.progress.facts[id] = fact;
    state.progress.members[who] = [id];
    if (wait) state.waiting[who] = wait;
    if (w) state.watch.people[who] = w;
    state.holders[id] = holderOf(id, { stage: s, fact, started: ago(age), wait, w, held: held ? [{ codes: [id], ...held }] : [], fallback: true } as any);
  });
  return state as BoardState;
}
const read = (cards: Of[], more?: object) => stations(board(cards, more), undefined, now);
const red = (s: ReturnType<typeof read>[number]) => s.cards.filter(c => c.failed).map(c => [c.id, c.reason, elapsed(c.age)]);

it('a blocked card says why, and Building counts from its block, not from the oldest card', () => {
  const building = read([
    { stage: 'building', age: 120 },
    { stage: 'building', age: 60, wait: { kind: 'blocked', text: 'the PC is down', at: ago(12) } },
  ])[1];
  expect(red(building)).toEqual([['T2', 'eng2 blocked · the PC is down', '12m']]);
  expect([building.tone, building.caption]).toEqual(['stop', 'Blocked · 12m']);
  expect(elapsed(building.cards[0].age)).toBe('2h 0m');
});

it('a stopped session and a silent one say so, each from its last sign of life', () => {
  const building = read([
    { stage: 'building', age: 38 },
    { stage: 'building', age: 30, w: { state: 'stopped', alive: false, lastSeen: ago(11) } },
    { stage: 'building', age: 30, w: { state: 'silent', alive: true, lastSeen: ago(17) } },
  ])[1];
  expect(red(building)).toEqual([['T2', 'eng2 stopped · reason unknown', '11m'], ['T3', 'eng3 silent', '17m']]);
  expect(building.caption).toBe('Blocked · 17m');
});

it('a block that is a usage limit says so, in Building and past it, and its member\'s own box says the rest (T902)', () => {
  const wait = { kind: 'blocked', text: 'Codex reports its Weekly (7-day) limit is used up (100%): no Codex run starts until it resets.', at: ago(8) };
  const cards: Of[] = [{ stage: 'building', wait }, { stage: 'review', fact: { doneAt: ago(40) }, wait }], stops = read(cards);
  expect([red(stops[1]), red(stops[2])]).toEqual([[['T1', 'eng1 stopped · hit its usage limit', '8m']], [['T2', 'eng2 stopped · hit its usage limit', '8m']]]);
  expect(stops[1].caption).toBe('Blocked · 8m');
  expect(stoppedCards(board(cards), ['T1', 'T2'], now)).toEqual([]);
});

it('a question to the PM whose words say "you" is still the PM\'s (T902)', () => {
  const review = read([{ stage: 'review', fact: { doneAt: ago(9) }, wait: { kind: 'question', to: 'the PM', text: 'would you like it to fade?', at: ago(3) } }])[2];
  expect(review.cards[0].wait).toBe('eng1 waiting on PM · would you like it to fade?');
  expect(review.caption).toMatch(/^Waiting for PM/);
  expect(red(review)).toEqual([]);
});

it('failed PR checks, a landing sent back and a block past Building each redden their own station', () => {
  const stops = read([
    { stage: 'checks', checks: 'failed', fact: { at: ago(9), doneAt: ago(50) } },
    { stage: 'checks', checks: 'running', fact: { at: ago(90), doneAt: ago(95) } },
    { stage: 'review', age: 70, fact: { doneAt: ago(65) }, held: { back: { why: 'conflict', at: ago(7) } } },
  ]);
  expect([stops[3].tone, stops[3].caption, red(stops[3])]).toEqual(['stop', 'Failed · 9m', [['T1', 'PR checks failed', '9m']]]);
  expect([stops[2].tone, stops[2].caption, red(stops[2])]).toEqual(['stop', 'Failed · 7m', [['T3', 'Landing failed', '7m']]]);
  const review = read([{ stage: 'review', fact: { doneAt: ago(40) }, wait: { kind: 'blocked', text: 'needs a key', at: ago(3) } }])[2];
  expect([review.caption, red(review)]).toEqual(['Blocked · 3m', [['T1', 'eng1 blocked · needs a key', '3m']]]);
});

it('a landing sent back is red until someone is on it: not while its member builds it again, nor once its fix is in', () => {
  const back = { back: { why: 'conflict', at: ago(30) } };
  const stops = read([
    { stage: 'building', held: back }, { stage: 'review', fact: { doneAt: ago(5) }, held: back },
    { stage: 'checks', checks: 'running', fact: { at: ago(4) }, held: back }, { stage: 'checks', checks: 'passed', fact: { at: ago(90) }, held: back },
  ]);
  expect(stops.map(red).slice(1, 4)).toEqual([[], [], [['T4', 'Landing failed', '30m']]]);
  // the fix's own checks fail: that is the reason, from then
  expect(red(read([{ stage: 'checks', checks: 'failed', fact: { at: ago(4) }, held: back }])[3])).toEqual([['T1', 'PR checks failed', '4m']]);
});

it('a station with two stopped cards takes its word and its time from the same one', () => {
  const review = read([
    { stage: 'review', fact: { doneAt: ago(60) }, held: { back: { why: 'conflict', at: ago(40) } } },
    { stage: 'review', fact: { doneAt: ago(20) }, wait: { kind: 'blocked', text: 'needs a key', at: ago(1) } },
  ])[2];
  expect(review.caption).toBe('Failed · 40m');
});

it('a question, a hold and a slow review stop nothing', () => {
  const stops = read([
    { stage: 'building', wait: { kind: 'question', text: 'which?', at: ago(20), to: 'the PM' } },
    { stage: 'building', wait: { kind: 'parked', text: 'held', at: ago(20) } },
    { stage: 'review', fact: { doneAt: ago(200) } },
  ]);
  expect(stops.map(s => s.tone)).toEqual(['idle', 'good', 'late', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle']);
  expect(stops[2]).toMatchObject({ rest: 'late', caption: 'Waiting for PM · 3h 20m' });
  expect(stops.flatMap(s => s.cards).filter(c => c.reason || c.failed)).toEqual([]);
});

it('a red station draws a red card, and its other cards keep the tone they have without it', () => {
  const many = Array.from({ length: maxLanes(true) + 1 }, (): Of => ({ stage: 'review', fact: { doneAt: ago(4) } }));
  const cards: Of[] = [
    ...many, { stage: 'review', fact: { doneAt: ago(4) }, wait: { kind: 'blocked', text: 'no disk', at: ago(2) } },
    { stage: 'building', w: { alive: false, lastSeen: ago(3) } }, { stage: 'checks', checks: 'failed', fact: { at: ago(9) } },
    { stage: 'checks', checks: 'running', fact: { at: ago(90), doneAt: ago(90) } },
  ];
  const stops = read(cards);
  for (const s of stops.slice(1, 5)) {
    expect(s.cards.slice(0, maxLanes(true)).some(c => c.failed), s.name).toBe(s.tone === 'stop');
  }
  expect(stops.slice(1, 4).map(s => [s.tone, s.rest])).toEqual([['stop', 'good'], ['stop', 'good'], ['stop', 'late']]);
  // a paused landing stops all its cards, none of them the cause
  const landing = read([{ stage: 'landing' }], { landing: 'Landing paused: freeze' })[4];
  expect([landing.tone, landing.rest, red(landing)]).toEqual(['stop', 'stop', []]);
});

it('an opened card says why it stopped, unless its member\'s own box does', () => {
  const state = board([{ stage: 'building', wait: { kind: 'blocked', text: 'the PC is down', at: ago(12) } }, { stage: 'checks', checks: 'failed', fact: { at: ago(9) } },
    { stage: 'review', held: { back: { why: 'conflict', at: ago(8) } } }, { stage: 'building', w: { alive: false, lastSeen: ago(11) } }, { stage: 'building' }]);
  const why = (...ids: string[]) => stoppedCards(state, ids, now).map(c => [c.id, c.reason, elapsed(c.age)]);
  expect(why('T1')).toEqual([]);
  expect(why('T2')).toEqual([['T2', 'PR checks failed', '9m']]);
  expect(why('T3', 'T5', 'T3')).toEqual([['T3', 'Landing failed', '8m']]);
  expect(why('T4')).toEqual([['T4', 'eng4 stopped · reason unknown', '11m']]);
  expect(why('T5')).toEqual([]);
});

it('its chip and car are red and name the reason, its label is its time alone; a healthy one beside it is not red', async () => {
  vi.useFakeTimers({ now, toFake: ['Date'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
  const state = board([{ stage: 'building', wait: { kind: 'blocked', text: 'the PC is down', at: ago(12) } }, { stage: 'building' }, { stage: 'checks', checks: 'failed', fact: { at: ago(9) } }]);
  const stops = stations(state, undefined, now), host = document.createElement('div'), root = createRoot(host);
  const own = { phone: false, count: 2, peek: false, opens: false };
  await act(async () => root.render(createElement(ShapeContext.Provider, { value: { state } as any }, createElement('svg', {},
    ...stops[1].cards.map((card, index) => createElement(Train, { key: card.id, card, index, instant: true, ready: true, ...own })),
    createElement(LaneChip, { card: stops[3].cards[0], tone: 'stop', station: 3, index: 0, ...own })))));
  const chip = (id: string) => host.querySelector(`[data-chip="${id}"]`)!;
  expect(['T1', 'T2', 'T3'].map(id => chip(id).closest('[data-tone]')!.getAttribute('data-tone'))).toEqual(['stop', 'good', 'stop']);
  expect(chip('T1').getAttribute('aria-label')).toBe('T1, eng1: Sample T1. eng1 blocked · the PC is down');
  expect(chip('T2').getAttribute('aria-label')).toBe('T2, eng2: Sample T2');
  expect(chip('T3').getAttribute('aria-label')).toBe('T3, PM: Sample T3. PR checks failed');
  // on the line, the time only: the title and the reason are for the preview (the designer, L-T836, T843)
  const words = (id: string) => chip(id).parentElement!.querySelector('.member > text')?.textContent;
  expect(['T1', 'T2', 'T3'].map(words)).toEqual(['12m', '5m', '9m']);
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('a reviewed card built outside the pool leaves Review calm: no PM wait, no time and no late tone (T852)', () => {
  const theirs = { stage: 'review', outside: true as const, age: 200, fact: { doneAt: ago(147) } };
  const review = read([theirs])[2];
  expect([review.caption, review.tone, review.rest, review.count]).toEqual(['Reviewed', 'good', 'good', '1']);
  expect(review.cards[0]).toMatchObject({ who: 'eng1', wait: 'With eng1', outside: true });
  // beside one the PM has, the station's word, time and tone are that one's
  const both = read([theirs, { stage: 'review', age: 9, fact: { doneAt: ago(5) } }])[2];
  expect([both.caption, both.tone, both.count]).toEqual(['Waiting for PM · 5m', 'good', '2']);
  // a failed landing fixed and reviewed again is the PM's, as its card says
  const again = read([{ ...theirs, held: { back: { at: ago(160) } } }])[2];
  expect([again.caption, again.tone, again.cards[0].who]).toEqual(['Waiting for PM · 2h 27m', 'late', 'PM']);
  expect(read([{ ...theirs, outside: undefined }])[2]).toMatchObject({ caption: 'Waiting for PM · 2h 27m', tone: 'late' });
});
