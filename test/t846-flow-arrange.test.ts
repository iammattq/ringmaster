// @vitest-environment jsdom
// T846: the Flow map's stations can be arranged on the computer: the lines, lanes and names are worked out from where they are.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARRANGE_KEY } from '../board/src/flow/Arrange';
import { Flow } from '../board/src/flow/Flow';
import { arrange, branch, chipSpots, kept, lane, LARGEST, layout, maxLanes, morePlace, PITCH, PM, refused, returnsPlace, snap, TODAY, type Layout, type Point } from '../board/src/flow/layout';
import { seated, type Card } from '../board/src/flow/model';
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
  it.each([90, 135, 179])('keeps a dashed line’s corner within twice its distance where the line turns by %i°, to either hand', turn => {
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

// T878: one unit of the map a pixel at 1440, near enough
const card = (id: string, more: Partial<Card> = {}): Card => ({ id, title: id, wait: '', age: NaN, who: 'eng1', ...more });
const cards = (n: number) => Array.from({ length: n }, (_, i) => card('T' + (i + 1)));
const SHORT: Record<number, Point> = { [REVIEW]: [520, 152] };
describe('the room a line has for its cards', () => {
  it.each([['short', SHORT, 36], ['default', {}, 56], ['long', { [REVIEW]: [888, 152] }, 56]] as [string, Record<number, Point>, number][])(
    'fans Building’s branches out over the whole of a %s leg to Review, less the curves at its ends', (_, moved, lead) => {
      const map = made(moved), { a, b } = map.fans[BUILDING]!;
      expect([a, b]).toEqual([320 + lead, put(moved)[REVIEW][0] - lead]);
      // its cards have all of it too: an outer one goes from the start of its straight run to the end
      const { span, offset } = branch(map, 0, 5);
      expect(span).toBeCloseTo(Math.max(2, (b - a) / 2 - 26 - Math.abs(offset)));
    });
  it('fans out over part of a long line where a station is by the rest of it, not on a stub at its end', () => {
    // Prod is over Landing CI's line to Ready: all its lanes would run over it
    const map = made({ 6: [1160, 296] }), { a, b } = map.fans[4]!;
    expect(Math.abs(b - a)).toBeGreaterThanOrEqual(224);
    expect(seated(map, 4, cards(12)).folded).toEqual([]);
  });
  it('keeps Building’s branches on the longest part that is clear of a stop by a long line', () => {
    const far = put({ [REVIEW]: [1000, 152], [CHECKS]: [1464, 152], 4: [1464, 488] });
    const { a, b } = (arrange([...far, [500, 220]]) as Layout).fans[BUILDING]!;
    expect(b).toBe(1000 - 56);
    expect(b - a).toBeGreaterThan(350);
  });
  it('squeezes the lanes on a short line, never closer than a chip is high, and folds the cards past that into a count', () => {
    const map = made(SHORT), all = [1, 2, 3, 4].flatMap(station => {
      const { most, run } = { most: seated(map, station, cards(40)).count, run: Math.abs(map.fans[station]!.b - map.fans[station]!.a) };
      return Array.from({ length: most }, (_, i) => ({ station, count: i + 1, run }));
    });
    for (const { station, count } of all.filter(x => x.station > CHECKS - 1)) expect(lane(map, station, 0, count)).toEqual(lane(false, station, 0, count)); // those lines are as they were
    for (const { count, run } of all.filter(x => x.station === 1 && x.count > 1)) {
      const [one, two] = [branch(map, 0, count), branch(map, 1, count)];
      expect(two.offset - one.offset).toBeGreaterThanOrEqual(11.5 - 1e-9);
      expect(two.offset - one.offset).toBeLessThanOrEqual(32);
      expect(run - 2 * Math.abs(one.offset), 'a chip’s length straight').toBeGreaterThanOrEqual(34 - 1e-9);
    }
    const ten = seated(map, BUILDING, cards(10));
    expect([ten.cards.length, ten.folded.map(c => c.id), ten.count]).toEqual([8, ['T9', 'T10'], 9]);
    expect(seated(map, BUILDING, cards(9)).folded).toEqual([]);
    expect(seated(false, BUILDING, cards(30))).toMatchObject({ count: 30, folded: [] });
    expect(seated(false, REVIEW, cards(30))).toMatchObject({ count: maxLanes(false), folded: [] });
  });
  it('folds a card the PM or you have to act on last', () => {
    const map = made(SHORT), all = cards(14).map((c, i) => i === 13 ? { ...c, failed: true } : i === 12 ? { ...c, who: 'PM' } : i === 11 ? { ...c, who: undefined } : c);
    expect(seated(map, BUILDING, all).cards.map(c => c.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T12', 'T13', 'T14']);
  });
  it('has a folded card on the count, for a line to it or its own way there', () => {
    const map = made(SHORT), stops = Array.from({ length: 9 }, (_, i) => ({ name: '', cards: i === BUILDING ? cards(12) : [], rows: [], tone: 'good', rest: 'good', caption: '', count: 0 }));
    const at = cardPlaces(stops as never, map);
    expect(at.get('T12')).toMatchObject({ index: 8, spot: branch(map, 8, 9).at });
  });
  it.each([['Landing CI', { 4: [1240, 488] }], ['Review', SHORT]] as [string, Record<number, Point>][])('takes a spot that once needed a longer line: %s', (_, moved) => {
    expect(refused(arrange(put(moved)))).toBe(false);
  });
});

describe('the PM’s stop', () => {
  it('is where it was with no place of its own, and at its own place with one, its name beside it', () => {
    expect(made({}).pm).toEqual([104, 120, 104, 173, 'middle']);
    const map = arrange([...put({}), [840, 312]]) as Layout;
    expect(map.pm.slice(0, 2)).toEqual([840, 312]);
    expect(map.tracks).toEqual(layout(false).tracks);
  });
  it('is refused as a station is: too close to one, or on a line or lanes that can’t go another way', () => {
    expect(arrange([...put({}), [184, 312]])).toEqual({ why: 'close', station: PM, other: 0 });
    expect(arrange([...put({}), [184, 488]])).toMatchObject({ why: 'close' });
    expect(arrange([...put({}), [230, 488]])).toMatchObject({ why: 'through', other: PM });
    expect(arrange([...put({}), [500, 152]])).toMatchObject({ why: 'through', other: PM });
    // under the line, by the lanes: they are on less of it
    const { a, b } = (arrange([...put({}), [500, 220]]) as Layout).fans[BUILDING]!;
    expect(b - a).toBeLessThan(TODAY[REVIEW][0] - TODAY[BUILDING][0] - 112);
    // the line goes round it where it has another way, as it does round a station
    expect((arrange([...put({}), [1200, 152]]) as Layout).tracks[CHECKS]).not.toEqual(layout(false).tracks[CHECKS]);
  });
  it('is kept with the stations; an older map without it still loads', () => {
    const older = put(REVIEW_BELOW), newer = [...older, [840, 312] as Point];
    expect(kept(JSON.stringify(older))).toEqual(older);
    expect(kept(JSON.stringify(newer))).toEqual(newer);
    for (const bad of [[...older, [104, 330]], [...newer, [840, 600]], [...older, null]]) expect(kept(JSON.stringify(bad))).toBeUndefined();
  });
});

describe('a larger map (T901)', () => {
  const CORNER: Point = [2904, 1608];
  /** All the stations spread over it, one in its far corner. */
  const WIDE: Point[] = [[104,200], [504,200], [1304,200], [2104,200], CORNER, [2104,1608], [1304,1608], [1304,1000], [504,1000]];
  it('has a station in its far corner, kept, and is as wide and high as its stations make it', () => {
    expect(snap([9000, 9000], TODAY)).toEqual(CORNER);
    const places = put({ 4: CORNER }), map = made({ 4: CORNER });
    expect(kept(JSON.stringify(places))).toEqual(places);
    expect([map.width, map.height]).toEqual([3000, 1740]);
    expect([LARGEST.width, LARGEST.height]).toEqual([3000, 1740]);
    expect(made({ 4: [2104, 344] })).toMatchObject({ width: 2200, height: 620 });
    expect(made({ 4: [1304, 344] }).width, 'never narrower than the one that comes').toBe(1560);
    expect((arrange([...put({}), CORNER]) as Layout).width, 'the PM’s stop counts').toBe(3000);
  });
  it('has the names, the lanes and the count of what they have no room for on it, spread out to its ends', () => {
    const map = arrange(WIDE) as Layout;
    expect(refused(map)).toBe(false);
    for (const [, y, lx, ly, anchor] of [...map.stops, map.pm]) {
      const left = anchor === 'start' ? lx : anchor === 'end' ? lx - 150 : lx - 75;
      expect([left >= 0, left + 150 <= map.width, Math.min(y, ly) > 0, ly + 27 <= map.height]).toEqual([true, true, true, true]);
    }
    for (const i of [1, 2, 3, 4]) for (const [x, y] of [lane(map, i, 0, 4).at, morePlace(map, i)])
      expect([x > 0, x < map.width, y > 0, y < map.height]).toEqual([true, true, true, true]);
  });
  it('puts a count right of a fan past the old edge, where the map goes on, and left of it at the new one', () => {
    // PR checks’ lanes run down to Landing CI
    const count = (x: number) => { const map = made({ [CHECKS]: [x, 152], 4: [x, 744] }); expect(map.fans[CHECKS]!.upright).toBe(true); return morePlace(map, CHECKS)[0] - x; };
    expect(count(1464)).toBe(-132);
    expect(count(2904)).toBe(-132);
    const map = arrange([...put({ [CHECKS]: [1464, 152], 4: [1464, 744] }), [2104, 312]]) as Layout;
    expect(morePlace(map, CHECKS)[0] - 1464).toBe(92);
  });
});

describe('stations close together (T901)', () => {
  const DEPLOY = 7, PROD = 8;
  /** The names that lie on another or on a ring, by their boxes. */
  const clashes = ({ stops, pm }: Layout) => {
    const all = [...stops, pm], boxes = all.map(([, , lx, ly, anchor]) => [anchor === 'start' ? lx + 75 : anchor === 'end' ? lx - 75 : lx, ly + 6, 150, 42]), rings = all.map(([x, y]) => [x, y, 42, 42]);
    const meet = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) < (a[2] + b[2]) / 2 && Math.abs(a[1] - b[1]) < (a[3] + b[3]) / 2;
    return boxes.flatMap((b, i) => all.flatMap((_, k) => k !== i && (meet(b, rings[k]) || k > i && meet(b, boxes[k])) ? [`${i} on ${k}`] : []));
  };
  it.each([
    ['Deploy by Prod', { [DEPLOY]: [200, 488] }, { [DEPLOY]: [184, 488] }],
    ['Prod under Queued', { [PROD]: [104, 408] }, { [PROD]: [104, 392] }],
  ] as [string, Record<number, Point>, Record<number, Point>][])('takes two at six steps of the grid, their names clear, and none a step nearer: %s', (_, near, nearer) => {
    expect(clashes(made(near))).toEqual([]);
    expect(arrange(put(nearer))).toMatchObject({ why: 'close' });
    expect(kept(JSON.stringify(put(near)))).toEqual(put(near));
  });
  it('takes the PM’s stop as near', () => {
    const map = arrange([...put({}), [200, 312]]) as Layout;
    expect([refused(map), clashes(map)]).toEqual([false, []]);
    expect(arrange([...put({}), [184, 312]])).toMatchObject({ why: 'close' });
  });
  it('counts all the cards but one lane’s on the least line, and draws the one', () => {
    const map = made({ [REVIEW]: [416, 152] }), all = cards(5);
    expect(seated(map, BUILDING, all)).toMatchObject({ cards: [], count: 1 });
    expect(seated(map, BUILDING, all).folded).toHaveLength(5);
    expect(seated(map, BUILDING, all.slice(0, 1)).cards).toHaveLength(1);
  });
});

describe('the spots it refuses', () => {
  it('one too close to another station, one with a line through a station or along another', () => {
    expect(arrange(put({ [REVIEW]: [400, 152] }))).toEqual({ why: 'close', station: REVIEW, other: BUILDING });
    expect(arrange(put({ [REVIEW]: [616, 536] }))).toMatchObject({ why: 'through', station: BUILDING, other: 6 });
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
    expect(snap([-500, 5000], [])).toEqual([104, 1608]);
    expect(snap([5000, -500], [])).toEqual([2904, 104]);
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
  let host: HTMLDivElement, row: HTMLDivElement, root: Root, board = state;
  const opened = vi.fn();
  const show = (phone = false) => act(async () => root.render(createElement(ShapeContext.Provider,
    { value: { state, m: { deployGo() {}, cut: null }, open() {} } as unknown as ShapeValue }, createElement(Flow, { state: board, phone, arrangeAt: row, // the row above the map (Shape.tsx)
      pm: { vitals: null, open: false, onToggle: opened, onClose() {}, stop: { current: null } } }))));
  beforeEach(async () => {
    localStorage.clear(); board = state; opened.mockClear();
    window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async () => { throw Error('offline'); });
    vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId = 1; isPrimary = true; pointerType = 'mouse'; });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 1560, 620));
    // one unit a pixel, and rails that are only as long as they need to be here
    Object.assign(SVGElement.prototype, { getScreenCTM: () => ({ a: 1, d: 1, e: 0, f: 0 }), getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    row = document.createElement('div'); host = document.createElement('div'); document.body.append(row, host); root = createRoot(host);
    await show();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); row.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const button = (name: string) => name === 'Arrange' ? row.querySelector<HTMLButtonElement>('button[aria-label="Arrange"]') ?? undefined
    : [...host.querySelectorAll<HTMLButtonElement>('.flow-arrange button')].find(b => b.textContent === name);
  const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  const send = (el: EventTarget, type: string, [clientX, clientY]: Point) => act(async () => {
    el.dispatchEvent(new PointerEvent(type, { clientX, clientY, bubbles: true, cancelable: true }));
    if (type === 'pointermove') await new Promise(requestAnimationFrame); // the drag is drawn once a frame
  });
  const ring = (i: number) => host.querySelector(i === PM ? '.pm-stop .ring' : `[data-station="${i}"] .ring`)!;
  const at = (i: number) => i === PM ? ['cx', 'cy'].map(k => +ring(i).getAttribute(k)!) : [+ring(i).getAttribute('x')! + 21, +ring(i).getAttribute('y')! + 21];
  /** How far a stop is drawn from its spot. */
  const lean = (i: number) => (ring(i) as SVGElement).style.getPropertyValue('translate').split(' ');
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
  it('draws the station in hand at the pointer, its lines at the grid’s spot or the last that fit, and lets it go there', async () => {
    await click(button('Arrange')!);
    await drag(REVIEW, [267, 661], false);
    expect([at(REVIEW), lean(REVIEW)]).toEqual([[264, 664], ['3px', '-3px']]);
    await send(ring(REVIEW), 'pointermove', [300, 200]);
    expect([at(REVIEW), lean(REVIEW)]).toEqual([[264, 664], ['36px', '-464px']]);
    expect(host.querySelector('.stop[data-held]')).toBe(ring(REVIEW).closest('.stop'));
    await send(window, 'pointerup', [300, 200]);
    expect([at(REVIEW), lean(REVIEW), host.querySelector('.stop[data-held]')]).toEqual([[264, 664], ['0px', '0px'], null]);
  });
  it('works out a frame’s moves once, and the last one before the button is let go', async () => {
    await click(button('Arrange')!);
    await send(ring(REVIEW), 'pointerdown', at(REVIEW) as Point);
    await act(async () => {
      for (const [clientX, clientY] of [[680, 300], [400, 500], [264, 664]]) ring(REVIEW).dispatchEvent(new PointerEvent('pointermove', { clientX, clientY, bubbles: true }));
      expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 264, clientY: 664 }));
    });
    expect(at(REVIEW)).toEqual([264, 664]);
  });
  it('moves the PM’s stop as it does a station: to the grid, kept, refused with why, back by Reset, and opens no panel', async () => {
    await click(button('Arrange')!);
    expect(at(PM)).toEqual([104, 120]);
    await drag(PM, [842, 309]);
    expect(at(PM)).toEqual([840, 312]);
    await click(ring(PM));
    expect(opened).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(ARRANGE_KEY)!)).toEqual([...TODAY, [840, 312]]);
    await drag(PM, [184, 312], false);
    expect([at(PM), words()]).toEqual([[840, 312], 'PM and Queued are too close']);
    await send(window, 'pointerup', [184, 312]);
    await drag(REVIEW, [840, 232], false);
    expect(words()).toBe('Review and PM are too close');
    await send(window, 'pointerup', [840, 232]);
    await drag(PM, [500, 152]);
    expect(at(PM)).toEqual([840, 312]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    expect(at(PM)).toEqual([840, 312]);
    await click(button('Arrange')!);
    await click(button('Reset')!);
    expect(at(PM)).toEqual([104, 120]);
    expect(localStorage.getItem(ARRANGE_KEY)).toBe(null);
  });
  it('ends a drag by a Reset from the keyboard: letting the button go then moves and keeps nothing', async () => {
    await click(button('Arrange')!);
    await drag(REVIEW, [264, 664], false);
    await click(button('Reset')!);
    expect([at(REVIEW), host.querySelector('.stop[data-held]')]).toEqual([TODAY[REVIEW], null]);
    await send(ring(REVIEW), 'pointermove', [264, 696]);
    await send(window, 'pointerup', [264, 696]);
    expect([at(REVIEW), localStorage.getItem(ARRANGE_KEY)]).toEqual([TODAY[REVIEW], null]);
  });
  it('places a card that comes out of the count, and one that was in it once sets out again when it comes back', async () => {
    window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    localStorage.setItem(ARRANGE_KEY, JSON.stringify(put(SHORT)));
    const building = async (ids: string[]) => {
      board = { ...state, progress: { started: ids.map(id => ({ id, text: id })), members: {}, stages: {} } } as unknown as BoardState;
      await show();
    };
    const along = (id: string) => +/translate\(([-\d.]+)/.exec(host.querySelector(`[data-chip="${id}"]`)!.closest('[transform]')!.getAttribute('transform')!)![1];
    await act(async () => root.unmount());
    root = createRoot(host);
    const twelve = cards(12).map(c => c.id);
    await building(twelve);
    expect(host.querySelector('[data-chip="T12"]')).toBe(null);
    await building(['T1', 'T12']);
    expect(along('T12'), 'on its run').toBeGreaterThan(20);
    await building(['T1']);
    await building(['T1', 'T12']);
    expect(along('T12'), 'at the start of its line').toBeLessThan(20);
  });
  it('counts the cards a short line has no room for, and a click on the count opens their station', async () => {
    board = { ...state, progress: { started: cards(12).map(c => ({ id: c.id, text: c.title })), members: {}, stages: {} } } as unknown as BoardState;
    await show();
    expect(host.querySelectorAll('.train')).toHaveLength(12);
    expect(host.querySelector('.fold')).toBe(null);
    await click(button('Arrange')!);
    await drag(REVIEW, [520, 152]);
    expect(at(REVIEW)).toEqual([520, 152]);
    expect(host.querySelectorAll('.train')).toHaveLength(8);
    expect(host.querySelector('.fold text')!.textContent).toBe('+4');
    expect(host.querySelector('.fold title')!.textContent).toContain('T12');
    expect(host.querySelector(`[data-station="${BUILDING}"] .count`)!.textContent).toBe('12');
    await click(button('Arrange')!);
    await click(host.querySelector('.fold rect')!);
    expect(host.querySelectorAll('.flow-panel .queue-card')).toHaveLength(12);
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
  it('takes its new size once a station is let go past the old edge, and has it after a reload (T901)', async () => {
    const box = () => host.querySelector('.flow-map > svg')!.getAttribute('viewBox');
    await click(button('Arrange')!);
    await drag(4, [2905, 1607], false);
    expect([at(4), box()]).toEqual([[2904, 1608], '0 0 1560 620']);
    await send(window, 'pointerup', [2905, 1607]);
    expect(box()).toBe('0 0 3000 1740');
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    expect([at(4), box()]).toEqual([[2904, 1608], '0 0 3000 1740']);
    await click(button('Arrange')!);
    await click(button('Reset')!);
    expect(box()).toBe('0 0 1560 620');
  });
  it('pans as far as a station can go while Arrange is on, and back over the map once it’s off (T901)', async () => {
    const svg = host.querySelector('.flow-map > svg')!, view = () => svg.querySelector('g')!.getAttribute('transform');
    const pan = async (by: Point) => { await send(svg, 'pointerdown', [700, 600]); await send(svg, 'pointermove', [700 + by[0], 600 + by[1]]); await send(window, 'pointerup', [0, 0]); };
    await pan([-9000, 0]);
    expect(view(), 'the middle of the window over the map').toBe('translate(-700 0) scale(1)');
    await click(button('Arrange')!);
    await pan([-9000, -9000]);
    expect(view()).toBe(`translate(${780 - (3000 - 80)} ${310 - (1740 - 80)}) scale(1)`);
    await click(button('Arrange')!);
    expect(view()).toBe('translate(-700 -230) scale(1)');
  });
  it.each(['pan', 'ease'])('comes back over the map when Arrange goes off in the middle of a %s (T901)', async how => {
    const svg = host.querySelector('.flow-map > svg')!, view = () => svg.querySelector('g')!.getAttribute('transform');
    const key = (key: string) => act(async () => { svg.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    if (how === 'ease') { // with motion, so an arrow key's step is still going when Arrange goes off
      window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
      await show();
    }
    await click(button('Arrange')!);
    await send(svg, 'pointerdown', [700, 600]);
    await send(svg, 'pointermove', [-8300, -8400]);
    if (how === 'ease') { await send(window, 'pointerup', [0, 0]); await key('ArrowLeft'); }
    await key('Escape');
    expect(button('Arrange')!.getAttribute('aria-pressed')).toBe('false');
    await send(window, 'pointerup', [0, 0]);
    await act(() => vi.waitFor(() => expect(view()).toBe('translate(-700 -230) scale(1)'), 3000));
  });
  it('keeps the places of another project’s map as they were by a drag put back or refused (T1105)', async () => {
    // Ready where Landing CI is: put there on a project without it
    const spot = TODAY[4].slice(0, 2) as Point, mine = JSON.stringify(put({ 4: spot, 5: spot, 6: [1000, 488] })), kept = () => localStorage.getItem(ARRANGE_KEY);
    localStorage.setItem(ARRANGE_KEY, mine);
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    const landing = at(4), last = at(8) as Point;
    expect([at(5), String(landing) === String(spot)]).toEqual([spot, false]);
    await click(button('Arrange')!);
    await drag(8, at(7) as Point);
    expect([at(8), kept()], 'refused').toEqual([last, mine]);
    await drag(8, [104, 616], false);
    expect(at(8)).toEqual([104, 616]);
    await act(async () => { host.querySelector('.flow-map > svg')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect([at(8), at(4), kept()], 'put back').toEqual([last, landing, mine]);
    await drag(8, [104, 616]);
    expect(JSON.parse(kept()!)[8]).toEqual([104, 616]);
  });
  it('keeps nothing when a station, or the PM’s stop, is put back where the map has it as it comes (T1105)', async () => {
    const kept = () => localStorage.getItem(ARRANGE_KEY), reset = () => button('Reset')!.disabled;
    const uses = (checks: boolean) => { board = { ...state, mapStations: { checks, landing: true } } as unknown as BoardState; return show(); };
    await uses(false);
    const [review, last, pm] = [REVIEW, 8, PM].map(i => at(i) as Point);
    expect(review).not.toEqual(TODAY[REVIEW]);
    await click(button('Arrange')!);
    for (const [i, from, to] of [[8, last, [104, 616]], [PM, pm, [104, 104]]] as [number, Point, Point][]) {
      await drag(i, to);
      expect([at(i), kept() !== null, reset()]).toEqual([to, true, false]);
      await drag(i, from);
      expect([at(i), kept(), reset()], 'put back').toEqual([from, null, true]);
    }
    await uses(true);
    expect([at(REVIEW), at(CHECKS)], 'the map with them all is as it comes').toEqual([TODAY[REVIEW], TODAY[CHECKS]]);
    // arranged there, and put back here
    await drag(8, [104, 616]);
    await uses(false);
    expect([at(REVIEW), reset()], 'arranged').toEqual([TODAY[REVIEW], false]);
    await drag(8, last);
    expect([at(REVIEW), at(8), kept(), reset()], 'put back on the whole map’s spot').toEqual([review, last, null, true]);
    // kept so by a version before this
    localStorage.setItem(ARRANGE_KEY, JSON.stringify(TODAY));
    await act(async () => root.unmount());
    root = createRoot(host);
    await uses(false);
    expect(at(REVIEW)).toEqual(review);
  });
  it('moves no station outside Arrange, and the phone has no Arrange and its own map', async () => {
    await drag(REVIEW, [264, 664]);
    expect(at(REVIEW)).toEqual(TODAY[REVIEW]);
    localStorage.setItem(ARRANGE_KEY, JSON.stringify(put(REVIEW_BELOW)));
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(true);
    expect([host.querySelector('.flow-arrange'), row.children.length]).toEqual([null, 0]);
    expect(+ring(REVIEW).getAttribute('x')! + 15).toBe((layout(true) as Layout).stops[REVIEW][0]);
  });
});
