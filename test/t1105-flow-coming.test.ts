// @vitest-environment jsdom
// T1105: PR checks and Landing CI come to the Flow map of a project that doesn't use them with a card, and go once it is out.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARRANGE_KEY } from '../board/src/flow/Arrange';
import { between, emptyOf, pairs, unusedBy } from '../board/src/flow/coming';
import { Flow } from '../board/src/flow/Flow';
import { arrange, layout, mapOf, past, shownOn, TODAY, type Layout, type Point } from '../board/src/flow/layout';
import { historySignals } from '../board/src/flow/Signal';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const REVIEW = 2, CHECKS = 3, LANDING = 4, READY = 5;
const at = '2026-12-27T09:00:00Z';
const LIST = [0, 1, 2, 3, 4, 5, 6, 7, 8], without = (...gone: number[]) => LIST.filter(i => !gone.includes(i));
type Uses = BoardState['mapStations'];
/** A made-up project with cards at these stages. */
const board = (cards: Record<string, string>, uses?: Uses) => ({
  project: { name: 'lantern' }, next: [], mapStations: uses,
  progress: { started: Object.keys(cards).map(id => ({ id, text: 'Lantern', at })), members: {},
    stages: Object.fromEntries(Object.entries(cards).map(([id, stage]) => [id, { stage, who: 'eng1', since: at }])) },
}) as unknown as BoardState;
const NEITHER = { checks: false, landing: false };

describe('the stations a project doesn’t use', () => {
  it('are the ones its state says, and none where an older server doesn’t', () => {
    expect([undefined, { checks: true, landing: true }, { checks: false, landing: true }, { checks: true, landing: false }, NEITHER].map(mapStations => unusedBy({ mapStations })))
      .toEqual([[], [], [CHECKS], [LANDING], [CHECKS, LANDING]]);
  });
  it('are empty with no card at them, and none on its way in, out or past', () => {
    const stops = LIST.map(i => ({ cards: i === LANDING ? [{}] : [] })) as never;
    expect(emptyOf([CHECKS, LANDING], stops, [])).toEqual([CHECKS]);
    expect(emptyOf([CHECKS, LANDING], stops, [[2, 3, 5]])).toEqual([]);
    expect(emptyOf([CHECKS, LANDING], stops, [[2, 5]])).toEqual([CHECKS]);
  });
});

describe('a card’s history', () => {
  it('tells what was at PR checks as at Review where the project has none', () => {
    const history = { backs: [{ at, why: 'conflict', notice: null }], queue: [{ at, state: 'gone' }], rounds: [] };
    expect([[], [LANDING], [CHECKS], [CHECKS, LANDING]].map(gone => historySignals(history, gone).map(s => s.station))).toEqual([[0, CHECKS], [0, CHECKS], [0, REVIEW], [0, REVIEW]]);
  });
});

describe('the map between two', () => {
  const mine = TODAY.map(([x, y]): Point => [x, y]).with(REVIEW, [264, 664]), sets = [[], [CHECKS], [LANDING], [CHECKS, LANDING]];
  const kinds: [string, (gone: number[]) => Layout][] = [['the computer’s', gone => layout(mapOf(false, gone))], ['the phone’s', gone => layout(mapOf(true, gone))], ['an arranged one', gone => arrange(mine, gone) as Layout]];
  const length = (line: Point[]) => line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]), 0);
  it.each(kinds)('starts as the one and ends as the other: %s', (_, of) => {
    for (const from of sets) for (const to of sets) {
      if (from === to) continue;
      const [a, b] = [of(from), of(to)];
      for (const [t, end] of [[0, a], [1, b]] as const) {
        const map = between(a, b, t), hidden = [...from, ...to], one = past(end, hidden.filter(i => !end.gone?.includes(i)));
        for (const i of shownOn(end.gone)) expect(map.stops[i].slice(0, 2)).toEqual(end.stops[i].slice(0, 2));
        for (const i of LIST.slice(0, 8)) {
          expect([!!map.tracks[i], !!map.fans[i]], `${from} ${to} ${i}`).toEqual([!!one.tracks[i], !!one.fans[i]]);
          if (map.tracks[i]) expect(length(map.tracks[i]!)).toBeCloseTo(length(one.tracks[i]!), 3);
        }
      }
    }
  });
  it.each(kinds)('has every line whole all the way, with no station’s ring moving on by a jump: %s', (_, of) => {
    for (const from of sets) for (const to of sets) {
      if (from === to) continue;
      let last: Layout | undefined;
      for (let t = 0; t <= 1.0001; t += .02) {
        const map = between(of(from), of(to), Math.min(1, t)), line = LIST.filter(i => !from.includes(i) && !to.includes(i));
        line.slice(0, -1).forEach((i, k) => {
          const track = map.tracks[i];
          if (track) [track[0], track.at(-1)!].forEach((p, e) => p.forEach((v, axis) => expect(v).toBeCloseTo(map.stops[line[k + e]][axis] as number, 3)));
        });
        if (last) for (const i of LIST) expect(Math.hypot(map.stops[i][0] - last.stops[i][0], map.stops[i][1] - last.stops[i][1])).toBeLessThan(30);
        last = map;
      }
    }
  });
  it('pairs the corners in order, from end to end', () => {
    expect(pairs([[0, 0], [9, 0]], [[0, 0], [4, 0], [5, 1], [9, 0]])).toEqual([[[0, 0], [0, 0]], [[9, 0], [4, 0]], [[9, 0], [5, 1]], [[9, 0], [9, 0]]]);
  });
  it('is quick enough to draw at every frame', () => {
    const start = performance.now();
    for (let k = 0; k < 100; k++) between(kinds[2][1]([]), kinds[2][1]([CHECKS, LANDING]), k / 100);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('the Flow map', () => {
  let host: HTMLDivElement, root: Root, still = false, phone = false;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear(); still = phone = false;
    vi.useFakeTimers({ now: Date.parse(at) + 60000, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    window.matchMedia = (q => ({ matches: still && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async () => { throw Error('offline'); });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 1560, 620));
    Object.assign(SVGElement.prototype, { getScreenCTM: () => ({ a: 1, d: 1, e: 0, f: 0 }), getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
    for (const k of ['getScreenCTM', 'getTotalLength', 'getPointAtLength']) delete (SVGElement.prototype as unknown as Record<string, unknown>)[k];
  });
  const show = (state: BoardState) => act(async () => root.render(createElement(ShapeContext.Provider,
    { value: { state, m: { deployGo() {}, cut: null }, open() {} } as unknown as ShapeValue }, createElement(Flow, { state, phone }))));
  /** In small steps: what is set in one `act` is drawn at its end. */
  const pass = async (ms: number) => { for (; ms > 0; ms -= 50) await act(async () => { await vi.advanceTimersByTimeAsync(50); }); };
  const stations = () => [...host.querySelectorAll<SVGElement>('[data-station]')].map(s => +s.dataset.station!);
  const coming = () => host.querySelector('.flow-map')!.hasAttribute('data-coming');
  const lanes = () => [...new Set([...host.querySelectorAll<SVGElement>('.line-reach')].map(s => +s.dataset.line!))];
  const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

  it.each([[undefined, LIST], [{ checks: true, landing: true }, LIST], [{ checks: false, landing: true }, without(CHECKS)], [{ checks: true, landing: false }, without(LANDING)], [NEITHER, without(CHECKS, LANDING)]] as [Uses, number[]][])(
    'has the stations of a project that uses %o', async (uses, drawn) => {
      for (phone of [false, true]) {
        await show(board({ T1: 'building' }, uses));
        expect(stations()).toEqual(drawn);
        expect(lanes()).toEqual([1, 2, 3, 4].filter(i => drawn.includes(i)));
        await act(async () => root.unmount()); root = createRoot(host);
      }
    });
  it('has one from the start with a card at it, though the project doesn’t use it', async () => {
    await show(board({ T1: 'landing' }, NEITHER));
    expect([stations(), coming()]).toEqual([without(CHECKS), false]);
  });
  it('opens for a card, which then sets off for it, and closes once the card is out', async () => {
    await show(board({ T1: 'review' }, NEITHER)); await pass(1000);
    await show(board({ T1: 'landing' }, NEITHER));
    expect(coming()).toBe(true);
    await pass(200);
    expect(host.querySelector(`[data-station="${REVIEW}"]`)!.getAttribute('aria-label')).toContain('1');
    expect(host.querySelector('[data-moving]')).toBe(null);
    await pass(500);
    expect([stations(), coming()]).toEqual([without(CHECKS), false]);
    expect(host.querySelector('[data-moving]')).not.toBe(null);
    await pass(8000);
    expect(host.querySelector('[data-moving]')).toBe(null);
    await show(board({ T1: 'merged' }, NEITHER));
    await pass(300);
    expect([stations(), coming()], 'still on its way out').toEqual([without(CHECKS), false]);
    let waited = 0;
    while (!coming() && (waited += 50) < 8000) await pass(50);
    expect(coming()).toBe(true);
    expect(host.querySelector('[data-moving]')).toBe(null);
    await pass(700);
    expect([stations(), coming()]).toEqual([without(CHECKS, LANDING), false]);
  });
  it('leaves no station waiting for a card that was on its way when the window became the phone’s', async () => {
    await show(board({ T1: 'landing' }, NEITHER)); await pass(1000);
    await show(board({ T1: 'merged' }, NEITHER)); await pass(300);
    expect([host.querySelector('[data-moving]') !== null, stations()]).toEqual([true, without(CHECKS)]);
    phone = true;
    await show(board({ T1: 'merged' }, NEITHER)); await pass(1500);
    expect([stations(), coming()]).toEqual([without(CHECKS, LANDING), false]);
  });
  it('comes and goes at once with Reduce Motion', async () => {
    still = true;
    await show(board({ T1: 'review' }, NEITHER));
    await show(board({ T1: 'checks' }, NEITHER));
    expect([stations(), coming()]).toEqual([without(LANDING), false]);
    await pass(3000);
    await show(board({ T1: 'merged' }, NEITHER)); await pass(3000);
    expect([stations(), coming()]).toEqual([without(CHECKS, LANDING), false]);
  });
  it('closes the details of a station that goes, and keeps the keyboard on the map', async () => {
    await show(board({ T1: 'landing' }, NEITHER)); await pass(500);
    await key(host.querySelector(`[data-station="${LANDING}"]`)!, 'Enter');
    expect(host.querySelector('.flow-panel')).not.toBe(null);
    await act(async () => host.querySelector<HTMLElement>('.flow-panel button')!.focus());
    await show(board({ T1: 'merged' }, NEITHER)); await pass(9000);
    expect(host.querySelector('.flow-panel')).toBe(null);
    expect(stations()).not.toContain(LANDING);
    expect(document.activeElement).toBe(host.querySelector('.flow-map > svg'));
  });
  it('keeps an arranged map’s stations where they were put, and the hidden one’s place for when it is back', async () => {
    const mine = TODAY.map(([x, y]): Point => [x, y]).with(REVIEW, [264, 664]).with(LANDING, [1464, 376]);
    localStorage.setItem(ARRANGE_KEY, JSON.stringify(mine));
    const spots = () => Object.fromEntries([...host.querySelectorAll<SVGElement>('[data-station]')].map(s => { const r = s.querySelector('.ring')!; return [s.dataset.station, [+r.getAttribute('x')! + 21, +r.getAttribute('y')! + 21]]; }));
    const put = (drawn: number[]) => Object.fromEntries(drawn.map(i => [i, mine[i]]));
    await show(board({}, NEITHER));
    expect(spots()).toEqual(put(without(CHECKS, LANDING)));
    await show(board({ T1: 'landing' }, NEITHER)); await pass(1000);
    expect(spots()).toEqual(put(without(CHECKS)));
    await show(board({}, { checks: true, landing: true })); await pass(1000);
    expect(spots()).toEqual(put(LIST));
    expect(JSON.parse(localStorage.getItem(ARRANGE_KEY)!)).toEqual(mine);
  });
  it('takes a card straight from Review to Ready where neither is used', async () => {
    await show(board({ T1: 'review' }, NEITHER)); await pass(1000);
    await show(board({ T1: 'merged' }, NEITHER)); await pass(100);
    expect([stations(), coming()]).toEqual([without(CHECKS, LANDING), false]);
    await pass(8000);
    expect(host.querySelector(`[data-station="${READY}"]`)!.getAttribute('aria-label')).toContain('1');
  });
});
