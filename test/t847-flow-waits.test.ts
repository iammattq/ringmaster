// @vitest-environment jsdom
// T847: a card held on another is red on the Flow map with a dashed line to it; a hold on anything else is as it was.
// T879: no line while the card it waits on is in Queued too.
// The same in a browser, as painted, zoomed and moving: board/e2e/t847.mjs, on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot } from '../board/node_modules/react-dom/client';
import { expect, it, vi } from 'vitest';
import { chipsOf, stations, stoppedCards } from '../board/src/flow/model';
import { places, WaitLines } from '../board/src/flow/Trains';
import { branch, chipSpots, lane, layout, maxLanes, type Point } from '../board/src/flow/layout';
import { asides, rowOf, waitPath, waitRoute } from '../board/src/flow/waits';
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

it('each card of a chain waits on the one before it, back to its lead; only the one whose blocker has left Queued has a line', async () => {
  const state = board(card('T819', ['T817']), card('T821', ['T819']), card('T822', ['T821']));
  expect(queued(state).cards.map(c => [c.id, c.waitsOn, c.reason])).toEqual([
    ['T819', ['T817'], 'Waits for T817'], ['T821', ['T819'], 'Waits for T819'], ['T822', ['T821'], 'Waits for T821']]);
  expect(await lines(state)).toEqual(['T819 T817']);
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

it('a card waiting on a queued one has no line, zoomed in or out; one waiting on a card in Building, Review, PR checks or Landing CI has', async () => {
  const both = board(card('T950'), card('T951', ['T950']));
  expect(await lines(both)).toEqual([]);
  expect(queued(both).cards.map(c => [c.id, c.waitsOn, c.reason])).toEqual([['T950', undefined, undefined], ['T951', ['T950'], 'Waits for T950']]);
  for (const [k, stage] of ['building', 'review', 'checks', 'landing'].entries()) {
    const state = board(card('T951', ['T950']));
    state.progress = { ...state.progress, started: [...state.progress.started, card('T950')], stages: { ...state.progress.stages, T950: { stage, who: 'eng3', since: at } } } as typeof state.progress;
    expect(places(stations(state, undefined, now), false).get('T950')!.station).toBe(k + 1);
    expect(await lines(state), stage).toEqual(['T951 T950']);
  }
  // held on one of each: a line to the one that has started only
  expect(await lines(board(card('T950'), card('T951', ['T950', 'T817'])))).toEqual(['T951 T817']);
});

it('a line appears once the card waited on is taken, on the full map too', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host), state = board(card('T819', ['T817']), card('T820', ['T819']));
  const draw = (items: string) => act(async () => root.render(createElement('svg', { style: { '--items': items } as object },
    createElement('g', {}, createElement(WaitLines, { stops: stations(state, undefined, now), phone: false, visible: true })))));
  const drawn = () => [...host.querySelectorAll<SVGPathElement>('[data-waits]')].map(p => [p.dataset.waits, !!p.getAttribute('d')]);
  for (const items of ['1', '0']) {
    await draw(items);
    expect(drawn()).toEqual([['T819 T817', true]]);
  }
  state.next = state.next.filter(t => t.id !== 'T819');
  state.progress = { ...state.progress, started: [...state.progress.started, card('T819', ['T817'])],
    stages: { ...state.progress.stages, T819: { stage: 'building', who: 'eng3', since: at } } } as typeof state.progress;
  await draw('0');
  // started, T819 is held no more, whatever its hold said
  expect(drawn()).toEqual([['T820 T819', true]]);
  expect(host.querySelector('[data-waits]')!.getAttribute('d')).toMatch(/ L104,312$/); // from Building to Queued's ring
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

/** Points along a path of M, L and Q, a list for each of its pieces. */
function along(d: string) {
  const pieces: Point[][] = [];
  let at: Point = [0, 0];
  for (const [, kind, rest] of d.matchAll(/([MLQ])([^MLQ]*)/g)) {
    const to = rest.trim().split(' ').map(p => p.split(',').map(Number) as Point);
    if (kind === 'M') pieces.push([to[0]]);
    else for (let t = .01; t < 1.001; t += .01) {
      let points = [at, ...to]; // de Casteljau
      while (points.length > 1) points = points.slice(1).map(([x, y], i): Point => [points[i][0] + (x - points[i][0]) * t, points[i][1] + (y - points[i][1]) * t]);
      pieces.at(-1)!.push(points[0]);
    }
    at = to.at(-1)!;
  }
  return pieces;
}
const cardAt = (which: boolean, station: number, j: number, n: number) => (station === 1 ? branch(which, j, n) : lane(which, station, j, n)).at;
/** The line from Queued's ring, or a chip of its, to a card at `station`, the `k`th of `n` lines. */
const wait = (which: boolean, counts: number[], station: number, j: number | undefined, [k, n] = [0, 1], near = 0, spot?: Point, spots: Point[] = []) => {
  const aside = asides(which, n)[k], node = layout(which).stops[0].slice(0, 2) as Point;
  return waitPath(which, waitRoute(which, station, j, counts, aside), aside, near ? spot! : node,
    j === undefined ? layout(which).stops[station].slice(0, 2) as Point : cardAt(which, station, j, counts[station]), near, spot, spots);
};

it('a line runs along the subway line: from the card it waits on to Queued\'s ring, and zoomed in to the edge of its own chip', () => {
  for (const phone of [false, true]) {
    const spots = chipSpots(phone, 0, 10), node = layout(phone).stops[0].slice(0, 2), counts = [0, 3, 2, 1, 1];
    for (const to of [1, 2, 3, 4]) {
      const [full, ...none] = along(wait(phone, counts, to, 0));
      expect(none).toEqual([]);
      expect([full[0], full.at(-1)!.map(Math.round)]).toEqual([cardAt(phone, to, 0, counts[to]), node]);
      for (const spot of spots) {
        const [line, own] = along(wait(phone, counts, to, 0, [0, 1], 1, spot, spots));
        expect(line[0]).toEqual(cardAt(phone, to, 0, counts[to]));
        expect(own[0]).toEqual([spot[0], spot[1] + (spot[1] === spots[0][1] ? -6 : 6)]);
        for (const i of [0, 1]) expect(own.at(-1)![i]).toBeCloseTo(line.at(-1)![i]); // the pieces meet
      }
    }
  }
});

it('it keeps a little to the right of the line, and passes every lane\'s cards on the outside, at any number of them', () => {
  for (const phone of [false, true]) for (const n of [0, 1, 2, 3, 5, 8, maxLanes(phone)]) for (const lines of [1, 3, 6]) {
    const counts = [0, n, n, n, n], { stops, fans } = layout(phone);
    const cards = [1, 2, 3, 4].flatMap(s => Array.from({ length: n }, (_, j) => ({ s, j, at: cardAt(phone, s, j, n) })));
    for (let k = 0; k < lines; k++) for (const to of [2, 3, 4]) {
      const [line] = along(wait(phone, counts, to, undefined, [k, lines]));
      for (const { s, at: [x, y] } of cards.filter(c => c.s < to)) {
        const [w, h] = fans[s]!.upright ? [7, 15] : [15, 7];
        expect(line.some(([px, py]) => Math.abs(px - x) < w && Math.abs(py - y) < h), `${phone ? 'phone' : 'computer'}: ${n} cards, line ${k + 1} of ${lines} to ${to}, station ${s}`).toBe(false);
      }
      expect(line.every(([x, y]) => x > 0 && x < layout(phone).width && y > 0 && y < layout(phone).height)).toBe(true);
      // beside the line between the stations it passes, never on it
      const [sx, sy] = stops[to - 1], near = line.filter(([x, y]) => Math.abs(phone ? y - sy : x - sx) < 20);
      if (!phone && to <= 3) for (const [, y] of near) expect(y - sy).toBeGreaterThan(8);
    }
  }
});

it('each card waited on has its own distance from the line, and two that wait on one card share it, dash on dash', () => {
  for (const phone of [false, true]) {
    expect(asides(phone, 3)).toEqual(phone ? [12, 20, 28] : [12, 17, 22]);
    expect(asides(phone, 9).at(-1)).toBe(asides(phone, 9)[0] + (phone ? 16 : 14));
    const spots = chipSpots(phone, 0, 3), [a, b] = [0, 2].map(i => wait(phone, [0, 2, 1, 0, 0], 2, 0, [0, 1], 1, spots[i], spots).split(' M')[0]);
    const same = a.split(' ').filter((w, i) => w === b.split(' ')[i]).length;
    expect(same).toBeGreaterThan(a.split(' ').length - 7); // their chips' heights differ, so where they turn off
  }
});

it('zoomed in, a line passes no chip of Queued\'s, from any chip to any station, and stays under the caption and off the phone\'s small name', () => {
  for (const phone of [false, true]) for (let n = 1; n <= (phone ? 6 : 10); n++) {
    const spots = chipSpots(phone, 0, n), { stops } = layout(phone);
    for (const spot of spots) for (const to of [1, 2, 3, 4]) for (const k of [0, 2]) {
      const points = along(wait(phone, [0, 2, 2, 2, 2], to, 1, [k, 3], 1, spot, spots)).flat();
      const met = spots.filter(([x, y]) => points.some(([px, py]) => Math.abs(px - x) < 14 && Math.abs(py - y) < 5.99));
      expect(met, `${phone ? 'phone' : 'computer'}, ${n} chips, from ${spot} to ${to}`).toEqual([]);
      // the phone's small name, about 35 by 9 units beside the line out of Queued
      if (phone) expect(points.some(([x, y]) => x > stops[0][0] + 1 && x < stops[0][0] + 44 && y > stops[0][1] + 21 && y < stops[0][1] + 32)).toBe(false);
      // over the first row there are 9 units to the caption on a computer, 5 on the phone
      const row = points.filter(([px]) => spots.some(([x]) => Math.abs(px - x) <= 2)); // by the last chip's end it turns up
      if (spot[1] === spots[0][1]) expect(Math.min(...row.filter(([, y]) => y > stops[0][1] + 15).map(([, y]) => y))).toBeGreaterThan(spot[1] - 6 - (phone ? 3.5 : 7));
    }
    // each chip of a row at its own height
    for (const side of [1, -1]) expect(new Set(spots.map(spot => rowOf(phone, spot, spots, side)).map(r => r.way + ' ' + r.high)).size).toBe(n);
  }
});
