// @vitest-environment jsdom
// T847: a card held on another is red on the Flow map with a dashed line to it; a hold on anything else is as it was.
// The same in a browser, as painted, zoomed and moving: board/e2e/t847.mjs, on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot } from '../board/node_modules/react-dom/client';
import { expect, it, vi } from 'vitest';
import { chipsOf, stations, stoppedCards } from '../board/src/flow/model';
import { places, rowOf, waitArc, WaitLines, waitPath } from '../board/src/flow/Trains';
import { chipSpots, layout, type Point } from '../board/src/flow/layout';
import type { BoardState } from '../core/types';

const at = '2026-12-22T12:00:00Z', now = Date.parse(at) + 60000;
const card = (id: string, after?: string[], reason = 'needs its code') => ({ id, text: 'Sample ' + id, at, ...(after && { hold: { reason, at, ...(after.length && { after }) } }) });
/** `next` queued, T817 building, T831 in review, T700 landed. */
const board = (...next: ReturnType<typeof card>[]) => ({
  next, holders: {}, doneGroups: [{ status: 'none', version: null, count: 1, cards: [{ id: 'T700', text: 'Sample (T700)', at }] }],
  progress: { started: [card('T817'), card('T831')], members: { eng1: ['T817'], eng2: ['T831'] }, facts: {},
    stages: { T817: { stage: 'building', who: 'eng1', since: at }, T831: { stage: 'review', who: 'eng2' } } },
}) as unknown as BoardState;
const queued = (state: BoardState) => stations(state, undefined, now)[0];
async function lines(state: BoardState) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(createElement('svg', {}, createElement('g', {}, createElement(WaitLines, { stops: stations(state, undefined, now), phone: false, visible: true })))));
  const drawn = [...host.querySelectorAll<SVGPathElement>('[data-waits]')].map(p => p.dataset.waits);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  return drawn;
}

it('each card of a chain waits on the one before it, back to its lead', async () => {
  const state = board(card('T819', ['T817']), card('T821', ['T819']), card('T822', ['T821']));
  expect(queued(state).cards.map(c => [c.id, c.waitsOn, c.reason])).toEqual([
    ['T819', ['T817'], 'Waits for T817'], ['T821', ['T819'], 'Waits for T819'], ['T822', ['T821'], 'Waits for T821']]);
  expect(await lines(state)).toEqual(['T819 T817', 'T821 T819', 'T822 T821']);
});

it('a card held on two has a line to each', async () => {
  const state = board(card('T846', ['T817', 'T831']));
  expect(queued(state).cards[0].reason).toBe('Waits for T817, T831');
  expect(await lines(state)).toEqual(['T846 T817', 'T846 T831']);
});

it('a blocker that landed or is off the map has no line, and the card still says what it waits for', async () => {
  const state = board(card('T840', ['T700']), card('T841', ['T999', 'T817']));
  expect(queued(state).cards.map(c => c.reason)).toEqual(['Waits for T700', 'Waits for T999, T817']);
  expect(await lines(state)).toEqual(['T841 T817']);
});

it('a hold on the freeze or the designer stops nothing: no reason, no line', async () => {
  const state = board(card('T765', [], 'waits for the freeze to end'), card('T767', []));
  expect(queued(state).cards.map(c => [c.waitsOn, c.reason, c.failed, c.held])).toEqual(Array(2).fill([undefined, undefined, false, true]));
  expect(await lines(state)).toEqual([]);
});

it('waiting on a card is no failure: Queued keeps its tone and words, and no opened card says it stopped', () => {
  const held = board(card('T819', ['T817'])), free = board(card('T819', []));
  expect([queued(held).tone, queued(held).caption]).toEqual([queued(free).tone, queued(free).caption]);
  expect(queued(held).cards[0]).toMatchObject({ failed: false, wait: 'needs its code' });
  expect(stoppedCards(held, ['T819'], now)).toEqual([]);
});

it('held cards and the queued ones they wait on take Queued\'s first chips, at both sizes; its details keep the queue\'s order', () => {
  const free = Array.from({ length: 12 }, (_, i) => card('T9' + (10 + i)));
  const queue = stations(board(...free, card('T950'), card('T951', ['T950']), card('T952', ['T951']), card('T953', [])), undefined, now);
  expect(queue[0].cards.slice(0, 2).map(c => c.id)).toEqual(['T910', 'T911']);
  expect(chipsOf(queue[0].cards, 0).slice(0, 5).map(c => c.id)).toEqual(['T950', 'T951', 'T952', 'T910', 'T911']);
  for (const phone of [false, true]) {
    const at = places(queue, phone);
    expect(['T950', 'T951', 'T952'].map(id => at.get(id)!.index)).toEqual([0, 1, 2]);
    expect(['T950', 'T951', 'T952'].every(id => at.get(id)!.spot)).toBe(true);
  }
  // no other station's order changes
  expect(chipsOf([...queue[0].cards], 5).map(c => c.id)).toEqual(queue[0].cards.map(c => c.id));
});

it('between two queued cards the line runs from edge to edge beside their row, never through a chip', () => {
  // the first row's over it, the second's under it, and between the rows in the gap
  expect(waitArc(false, [132, 407], [100, 407])).toBe('M132 401 Q116 391 100 401');
  expect(waitArc(false, [132, 422], [100, 422])).toBe('M132 428 Q116 438 100 428');
  expect(waitArc(false, [40, 422], [168, 407])).toBe('M40 416 L168 413');
});

it('two queued cards have no line to see on the full map, where neither has a chip', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host), state = board(card('T819', ['T817']), card('T820', ['T819']));
  const draw = (items: string) => act(async () => root.render(createElement('svg', { style: { '--items': items } as object },
    createElement('g', {}, createElement(WaitLines, { stops: stations(state, undefined, now), phone: false, visible: true })))));
  const line = () => host.querySelector('[data-waits="T820 T819"]')!.getAttribute('d');
  await draw('0');
  expect(line() ?? '').toBe('');
  await draw('1');
  expect(line()).toMatch(/^M\S+ 401 Q/);
  // its blocker starts, seen from the full map: the same line now goes to Building, and shows
  await draw('0');
  const path = host.querySelector<SVGPathElement>('[data-waits="T820 T819"]')!;
  expect(path.style.opacity).toBe('0');
  state.next = state.next.filter(t => t.id !== 'T819');
  state.progress = { ...state.progress, started: [...state.progress.started, card('T819', ['T817'])],
    stages: { ...state.progress.stages, T819: { stage: 'building', who: 'eng3', since: at } } } as typeof state.progress;
  await draw('0');
  expect(host.querySelector('[data-waits="T820 T819"]')).toBe(path);
  expect([path.style.opacity, path.getAttribute('d')?.slice(0, 9)]).toEqual(['', 'M104 312 ']);
  // started, T819 is held no more, whatever its hold said
  expect(host.querySelector('[data-waits="T819 T817"]')).toBeNull();
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('a line to another station leaves the ring on the full map, and its own chip\'s edge zoomed in, beside the row', () => {
  const ends = (d: string) => d.match(/^M(\S+) (\S+) .* (\S+) (\S+)$/)!.slice(1).map(Number);
  for (const phone of [false, true]) {
    expect(ends(waitPath(phone, [104, 312], [450, 152], 1))).toEqual([104, 312, 450, 152]);
    expect(ends(waitPath(phone, [72, 407], [450, 152], 1, 1, { way: -1, high: 2, end: 200 }))).toEqual([72, 401, 450, 152]);
    expect(ends(waitPath(phone, [72, 422], [450, 152], 1, 1, { way: 1, high: 2, end: 200 }))).toEqual([72, 428, 450, 152]);
  }
});

/** Points along a path of M, Q, H and C. */
function along(d: string) {
  const all: Point[] = [];
  let at: Point = [0, 0];
  for (const [, kind, rest] of d.matchAll(/([MQHC])([^MQHC]*)/g)) {
    const n = rest.trim().split(/\s+/).map(Number), to: Point[] = kind === 'H' ? [[n[0], at[1]]] : n.flatMap((x, i) => i % 2 ? [] : [[x, n[i + 1]] as Point]);
    for (let t = 0; kind !== 'M' && t <= 1; t += .002) {
      let points = [at, ...to]; // de Casteljau
      while (points.length > 1) points = points.slice(1).map(([x, y], i): Point => [points[i][0] + (x - points[i][0]) * t, points[i][1] + (y - points[i][1]) * t]);
      all.push(points[0]);
    }
    at = to.at(-1)!;
  }
  return all;
}
it('zoomed in, a line passes no chip of Queued\'s, from any chip to any station, and stays under the caption and off the phone\'s small name', () => {
  for (const phone of [false, true]) for (let n = 1; n <= (phone ? 6 : 10); n++) {
    const spots = chipSpots(phone, 0, n), { stops } = layout(phone);
    for (const spot of spots) for (const to of [1, 2, 3, 4]) {
      const points = along(waitPath(phone, spot, [stops[to][0], stops[to][1]], to, 1, rowOf(phone, spot, spots)));
      const met = spots.filter(([x, y]) => points.some(([px, py]) => Math.abs(px - x) < 14 && Math.abs(py - y) < 5.99));
      expect(met, `${phone ? 'phone' : 'computer'}, ${n} chips, from ${spot} to ${to}`).toEqual([]);
      // the phone's small name, about 35 by 9 units beside the line out of Queued
      if (phone) expect(points.some(([x, y]) => x > stops[0][0] + 1 && x < stops[0][0] + 44 && y > stops[0][1] + 21 && y < stops[0][1] + 32)).toBe(false);
      // over the first row there are 9 units to the caption on a computer, 5 on the phone
      const row = points.filter(([px]) => spots.some(([x]) => Math.abs(px - x) < 14));
      if (spot[1] === spots[0][1]) expect(Math.min(...row.map(([, y]) => y))).toBeGreaterThan(spot[1] - 6 - (phone ? 3.5 : 7));
    }
    // each chip of a row at its own height
    const heights = spots.map(spot => rowOf(phone, spot, spots)).map(r => r.way + ' ' + r.high);
    expect(new Set(heights).size).toBe(n);
  }
});
