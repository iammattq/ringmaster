// @vitest-environment jsdom
// T846: the Flow map's stations can be arranged on the computer: the lines, lanes and names are worked out from where they are.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARRANGE_KEY } from '../board/src/flow/Arrange';
import { Flow } from '../board/src/flow/Flow';
import { arrange, branch, chipSpots, kept, lane, layout, maxLanes, morePlace, PITCH, refused, returnsPlace, snap, TODAY, type Layout, type Point } from '../board/src/flow/layout';
import { places as cardPlaces } from '../board/src/flow/Trains';
import { asides, waitPath, waitRoute } from '../board/src/flow/waits';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const BUILDING = 1, REVIEW = 2, CHECKS = 3;
/** TODAY's stations, some elsewhere. */
const put = (moved: Record<number, Point>): Point[] => TODAY.map((p, i) => moved[i] ?? [...p] as Point);
const made = (moved: Record<number, Point>) => {
  const map = arrange(put(moved));
  if (refused(map)) throw Error(JSON.stringify(map));
  return map;
};
/** Straight up, down or across, or at 45°. */
const true45 = ([ax, ay]: Point, [bx, by]: Point) => ax === bx || ay === by || Math.abs(Math.abs(ax - bx) - Math.abs(ay - by)) < 1e-6;
const ends = (d: string) => { const n = d.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number); return [n.slice(0, 2), n.slice(-2)]; };

const REVIEW_BELOW: Record<number, Point> = { [REVIEW]: [264, 664] };
const FAR: Record<number, Point> = { [REVIEW]: [264, 664], [CHECKS]: [1464, 696] };

describe('the map as it comes', () => {
  it('has the lines, names and PM stop it was drawn with by hand', () => {
    const { stops, tracks, pm, width, height, fans } = layout(false);
    expect([width, height, pm]).toEqual([1560, 620, [104, 120, 104, 173, 'middle']]);
    expect(stops).toEqual([[104,312,104,365,'middle'], [320,152,320,220,'middle'], [688,152,688,220,'middle'], [1056,152,1056,78,'middle'],
      [1464,344,1414,329,'end'], [1000,488,1000,544,'middle'], [620,376,620,310,'middle'], [360,488,360,544,'middle'], [104,488,104,544,'middle']]);
    expect(tracks[0]).toEqual([[104,312],[104,280],[232,152],[320,152]]);
    expect(tracks[1]).toBe(null);
    expect(tracks.slice(5)).toEqual([[[1000,488],[850,488],[738,376],[620,376]], [[620,376],[530,376],[418,488],[360,488]], [[360,488],[104,488]]]);
    expect(fans[3]).toEqual({ before: [[1056,152]], a: 1096, b: 1340, across: 152, after: [[1360,152],[1464,256],[1464,344]], upright: false });
    expect(fans[4]).toEqual({ before: [[1464,344],[1464,384],[1360,488]], a: 1340, b: 1056, across: 488, after: [[1000,488]], upright: false });
  });
  it('lists Building’s returns where they were, on both maps', () => {
    expect(returnsPlace(false)).toEqual({ at: [320, 275], anchor: 'middle' });
    expect(returnsPlace(true)).toEqual({ at: [157, 291], anchor: 'start' });
  });
});

describe('an arranged map', () => {
  it.each([['Review below Building', REVIEW_BELOW], ['and PR checks far right', FAR]])('joins its stations in straight runs and 45° bends: %s', (_, moved) => {
    const map = made(moved), places = put(moved);
    map.tracks.forEach((track, i) => {
      if (i === BUILDING) return expect(track).toBe(null);
      expect([track![0], track!.at(-1)]).toEqual([places[i], places[i + 1]]);
      for (let k = 1; k < track!.length; k++) expect(true45(track![k - 1], track![k])).toBe(true);
    });
  });
  it.each([['Review below Building', REVIEW_BELOW], ['and PR checks far right', FAR]])('fans each station’s most cards from it to the next, on a run with room for them: %s', (_, moved) => {
    const map = made(moved), places = put(moved);
    for (let i = 1; i <= 4; i++) {
      const count = i === 1 ? 10 : maxLanes(false);
      for (let j = 0; j < count; j++) {
        const own = i === 1 ? branch(map, j, count) : lane(map, i, j, count);
        expect(ends(own.d)).toEqual([places[i], places[i + 1]]);
        if (i > 1) expect((own as ReturnType<typeof lane>).straight).toBeGreaterThan(0);
        expect((own.upright ? own.at[1] : own.at[0])).not.toBeNaN();
      }
    }
  });
  it('runs Building’s lanes down to a Review below it, its cards along them', () => {
    const map = made(REVIEW_BELOW), [a, b] = [branch(map, 0, 2), branch(map, 1, 2)];
    expect(a.upright).toBe(true);
    expect(a.way).toBe(1);
    expect(a.at[1]).toBe(b.at[1]);
    expect(b.at[0] - a.at[0]).toBe(32);
    const card = { id: 'T1', title: '', member: '', age: NaN, wait: '' };
    const stops = Array.from({ length: 9 }, (_, i) => ({ name: '', cards: i === BUILDING ? [card] : [], rows: [], tone: 'good', rest: 'good', caption: '', count: 0 }));
    expect(cardPlaces(stops as never, map).get('T1')).toMatchObject({ turn: 90, spot: branch(map, 0, 1).at.map((v, i) => i ? expect.any(Number) : v) });
  });
  it('keeps a name off the lines where one of its other sides is clear', () => {
    // PR checks' line down passes right of Ready: its name goes below, to the left
    expect(made(REVIEW_BELOW).stops[5]).toEqual([1000, 488, 986, 544, 'end']);
  });
  // T847's dashed lines, from Queued or one of its chips to the station of the card it waits on
  it.each([['Review below Building', REVIEW_BELOW], ['and PR checks far right', FAR], ['Queued at the bottom', { 0: [600, 664] }], ['Queued right of Building', { 0: [840, 312] }]] as [string, Record<number, Point>][])(
    'takes a held card’s dashed line to a moved station, on the map and past Queued’s chips: %s', (_, moved) => {
      const map = made(moved), queued = map.stops[0].slice(0, 2) as Point, spots = chipSpots(map, 0, 10), counts = [10, 3, 4, 3, 2];
      for (const to of [1, 2, 3, 4]) for (const aside of asides(map, 3)) for (let j = 0; j < counts[to]; j++) {
        const { at } = to === 1 ? branch(map, j, counts[to]) : lane(map, to, j, counts[to]), route = waitRoute(map, to, j, counts, aside);
        expect(ends(waitPath(map, route, aside, queued, at))).toEqual([at, queued]);
        for (const [k, [px, py]] of route.slice(1).map((c, i) => [i, c.at] as const)) // straight runs, up, down, across or at 45°
          expect(Math.min(...[px - route[k].at[0], py - route[k].at[1]].map(Math.abs), Math.abs(Math.abs(px - route[k].at[0]) - Math.abs(py - route[k].at[1])))).toBeLessThan(1e-6);
        for (const spot of spots) {
          const line = waitPath(map, route, aside, spot, at, 1, spot, spots), corners = [...line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
          expect(line.split(' M')).toHaveLength(2);
          for (const [x, y] of corners) expect(x >= 0 && x <= map.width && y >= 0 && y <= map.height, `${line} on the map`).toBe(true);
          for (const piece of line.split('M').slice(1)) {
            const all = [...piece.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
            all.slice(1).forEach(([bx, by], i) => { for (let t = 0; t <= 1; t += .02) {
              const [x, y] = [all[i][0] + (bx - all[i][0]) * t, all[i][1] + (by - all[i][1]) * t];
              expect(spots.some(([cx, cy]) => Math.abs(x - cx) < 14 && Math.abs(y - cy) < 5.9), `${line} behind a chip`).toBe(false);
            } });
          }
        }
      }
    });
  it('takes a dashed line on past its card where the line crosses that card’s lanes, by the station and back along the lane', () => {
    // Queued's line to Building runs through Building's own lanes, close by the second card
    const map = made(FAR), [x, y] = map.stops[BUILDING], queued = map.stops[0].slice(0, 2) as Point, { b, a } = map.fans[BUILDING]!, way = Math.sign(b - a);
    for (let n = 1; n <= 10; n++) for (let j = 0; j < n; j++) for (const aside of asides(map, 3)) {
      const { at } = branch(map, j, n), line = waitPath(map, waitRoute(map, BUILDING, j, [0, n, 1, 1, 1], aside), aside, queued, at);
      const corners = [...line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
      expect(Math.min(...corners.map(([cx, cy]) => Math.hypot(cx - x, cy - y))), `card ${j + 1} of ${n}: ${line}`).toBeLessThan(70);
      expect((at[1] - corners[1][1]) * way, `card ${j + 1} of ${n} is reached along its lane`).toBeGreaterThan(0);
    }
  });
  it('draws a dashed line on a line with a repeated corner, or one that turns back', () => {
    const map = made(FAR), twice = <T,>(all: T[]) => all.flatMap(p => [p, p]), fans = Object.fromEntries(Object.entries(map.fans).map(([i, f]) => [i, { ...f!, before: twice(f!.before), after: twice(f!.after) }]));
    const seen = (route: ReturnType<typeof waitRoute>) => route.map(c => c.at.map(v => Math.round(v * 10) / 10).join()).filter((p, i, all) => p !== all[i - 1]);
    const doubled = waitRoute({ ...map, tracks: map.tracks.map(t => t && twice(t)), fans }, 3, 0, [0, 3, 3, 2, 1], 12);
    expect(seen(doubled)).toEqual(seen(waitRoute(map, 3, 0, [0, 3, 3, 2, 1], 12)));
    const [first, second, ...rest] = map.tracks[0]!, back = waitRoute({ ...map, tracks: [[first, second, first, second, ...rest]] }, 1, 0, [0, 1], 12);
    for (const { at: [px, py] } of back) expect(px >= 0 && px <= map.width && py >= 0 && py <= map.height).toBe(true);
    expect(Math.hypot(back[1].at[0] - second[0], back[1].at[1] - second[1])).toBeLessThan(13);
  });
  it.each([90, 120, 135, 154, 170, 179])('keeps a dashed line’s corner within twice its distance where the line turns by %i°, to either hand', turn => {
    const map = made(FAR), corner: Point = [600, 400];
    for (const hand of [1, -1]) for (const aside of asides(map, 3)) {
      const to = hand * turn * Math.PI / 180, next: Point = [600 + 200 * Math.cos(to), 400 + 200 * Math.sin(to)];
      const [before, at] = waitRoute({ ...map, tracks: [[[400, 400], corner, next]] }, 1, 0, [0, 1], aside).map(c => c.at), out = Math.hypot(at[0] - 600, at[1] - 400);
      expect(before).toEqual([400, 400 + aside]);
      expect(out).toBeCloseTo(aside * Math.min(2, 1 / Math.cos(turn * Math.PI / 360)));
      // on the line's right as it comes, and as it goes on
      expect(at[1]).toBeGreaterThan(400);
      expect((at[1] - 400) * Math.cos(to) - (at[0] - 600) * Math.sin(to)).toBeGreaterThan(0);
    }
  });
  it('is as high as its lowest station needs, and never less than it comes', () => {
    expect(made(REVIEW_BELOW).height).toBeGreaterThan(664 + 80);
    expect(made({ 0: [104, 296] }).height).toBe(620);
  });
  it('counts the cards past a fan that runs down beside it, not over it', () => {
    const map = made(REVIEW_BELOW), fan = map.fans[1]!;
    expect(morePlace(map, 1)).toEqual([fan.across + 92, (fan.a + fan.b) / 2]);
    const edge = made(FAR); // PR checks' run up the map's right edge
    expect(edge.fans[3]!.upright).toBe(true);
    expect(morePlace(edge, 3)[0]).toBe(edge.fans[3]!.across - 132);
  });
});

describe('the spots it refuses', () => {
  it('one too close to another station, one too near for the lanes, one with a line through a station', () => {
    expect(arrange(put({ [REVIEW]: [400, 152] }))).toEqual({ why: 'close', station: REVIEW, other: BUILDING });
    expect(arrange(put({ [REVIEW]: [520, 152] }))).toEqual({ why: 'run', station: BUILDING });
    expect(arrange(put({ [REVIEW]: [320, 680] }))).toMatchObject({ why: 'through', station: BUILDING, other: 7 });
    // the next would lie on another line, and on Landing CI's cards
    expect(arrange(put({ 7: [776, 424] }))).toEqual({ why: 'along', station: 7, other: 5 });
    expect(arrange(put({ 0: [1400, 536] }))).toMatchObject({ why: 'along' });
  });
  it('takes the ones that fit', () => {
    for (const moved of [REVIEW_BELOW, FAR]) expect(refused(arrange(put(moved)))).toBe(false);
  });
  it('snaps to the grid or to another station’s row or column, inside the map', () => {
    expect(snap([270, 660], [])).toEqual([104 + PITCH * 10, 104 + PITCH * 35]);
    expect(snap([322, 660], TODAY)).toEqual([320, 664]);
    expect(snap([-500, 5000], [])).toEqual([104, 824]);
  });
  it('drops a kept map that is not one, or no longer fits', () => {
    const good = put(REVIEW_BELOW);
    expect(kept(JSON.stringify(good))).toEqual(good);
    for (const bad of [null, '', '{', '[]', '{"a":1}', JSON.stringify(good.slice(1)), JSON.stringify(put({ [REVIEW]: [400, 152] })),
      JSON.stringify(put({ [REVIEW]: [264, 9000] })), JSON.stringify(good.map(() => ['a', 1]))]) expect(kept(bad)).toBeUndefined();
  });
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const state = { project: { name: 'sample' }, next: [], progress: { started: [], members: {}, stages: {} } } as unknown as BoardState;
describe('Arrange', () => {
  let host: HTMLDivElement, root: Root;
  const show = (phone = false) => act(async () => root.render(createElement(ShapeContext.Provider,
    { value: { state, m: { deployGo() {}, cut: null }, open() {} } as unknown as ShapeValue }, createElement(Flow, { state, phone, visible: true }))));
  beforeEach(async () => {
    localStorage.clear();
    window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async () => { throw Error('offline'); });
    vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId = 1; isPrimary = true; pointerType = 'mouse'; });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 1560, 620));
    // one unit a pixel, and rails that are only as long as they need to be here
    Object.assign(SVGElement.prototype, { getScreenCTM: () => ({ a: 1, d: 1, e: 0, f: 0 }), getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await show();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.flow-arrange button')].find(b => b.textContent === name);
  const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  const send = (el: EventTarget, type: string, [clientX, clientY]: Point) => act(async () => { el.dispatchEvent(new PointerEvent(type, { clientX, clientY, bubbles: true, cancelable: true })); });
  const ring = (i: number) => host.querySelector(`[data-station="${i}"] .ring`)!;
  const at = (i: number) => [+ring(i).getAttribute('x')! + 21, +ring(i).getAttribute('y')! + 21];
  const drag = async (i: number, to: Point, drop = true) => {
    const from = at(i) as Point;
    await send(ring(i), 'pointerdown', from);
    await send(ring(i), 'pointermove', to);
    if (drop) await send(window, 'pointerup', to);
  };
  const words = () => host.querySelector('.flow-arrange [role=status]')?.textContent;

  it('moves a station by a drag, to the grid, keeps it over a reload, and Reset puts the map back', async () => {
    await click(button('Arrange')!);
    await drag(REVIEW, [267, 661]);
    expect(at(REVIEW)).toEqual([264, 664]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    expect(at(REVIEW)).toEqual([264, 664]);
    expect(button('Reset')).toBeUndefined();
    await click(button('Arrange')!);
    await click(button('Reset')!);
    expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
    expect(localStorage.getItem(ARRANGE_KEY)).toBe(null);
  });
  it('leaves it where it last fit when the spot is refused, and says why', async () => {
    await click(button('Arrange')!);
    await drag(REVIEW, [400, 152], false);
    expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
    expect(words()).toBe('Review and Building are too close');
    expect(host.querySelector('.arrange-grid .refused')).not.toBe(null);
    await send(window, 'pointerup', [400, 152]);
    await drag(BUILDING, [600, 152], false);
    expect(words()).toBe('Building and Review are too close');
    await send(window, 'pointerup', [400, 152]);
    expect(words()).toBe('Drag a station to move it');
    expect(host.querySelector('.arrange-grid .refused')).toBe(null);
  });
  it('opens nothing by a tap; Escape puts a station in hand back, then leaves', async () => {
    const escape = () => act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    const svg = () => host.querySelector('.flow-map > svg')!;
    await click(button('Arrange')!);
    await click(ring(REVIEW));
    expect(host.querySelector('.flow-panel')).toBe(null);
    await drag(REVIEW, [264, 664], false);
    expect(at(REVIEW)).toEqual([264, 664]);
    // the board's closed add menu stays in the page, inert: no open dialog
    host.insertAdjacentHTML('beforeend', '<div aria-hidden="true" inert><div role="dialog"></div></div>');
    await escape();
    expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
    expect(button('Arrange')!.getAttribute('aria-pressed')).toBe('true');
    await escape();
    expect(button('Arrange')!.getAttribute('aria-pressed')).toBe('false');
  });
  it('moves no station outside Arrange, and the phone has no Arrange and its own map', async () => {
    await drag(REVIEW, [264, 664]);
    expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
    localStorage.setItem(ARRANGE_KEY, JSON.stringify(put(REVIEW_BELOW)));
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(true);
    expect(host.querySelector('.flow-arrange')).toBe(null);
    expect(+ring(REVIEW).getAttribute('x')! + 15).toBe((layout(true) as Layout).stops[REVIEW][0]);
  });
});
