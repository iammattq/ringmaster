// T1105: the Flow map without PR checks, without Landing CI or without both (board/src/flow/layout.ts): the line closes up, and
// with both it is the map it was, number for number.
import { describe, expect, it } from 'vitest';
import { arrange, chipSpots, comes, isPhone, kept, lane, layout, mapOf, PM, past, refused, settled, shownOn, TODAY, type Layout, type Point } from '../board/src/flow/layout';

/** The two maps before this card (main, 9179caa92). */
const WAS = {
  phone: {"width":390,"height":1582,"stops":[[86,52,157,48,"start"],[86,184,157,180,"start"],[86,454,157,450,"start"],[86,694,157,690,"start"],[86,934,157,930,"start"],[86,1174,157,1170,"start"],[86,1288,157,1284,"start"],[86,1402,157,1398,"start"],[86,1516,157,1512,"start"]],"tracks":[[[86,52],[86,184]],null,[[86,454],[86,694]],[[86,694],[86,934]],[[86,934],[86,1174]],[[86,1174],[86,1288]],[[86,1288],[86,1402]],[[86,1402],[86,1516]]],"pm":[346,52,346,92,"middle"],"fans":{"1":{"before":[[86,184]],"a":216,"b":422,"across":86,"after":[[86,454]],"upright":true},"2":{"before":[[86,454]],"a":486,"b":662,"across":86,"after":[[86,694]],"upright":true},"3":{"before":[[86,694]],"a":726,"b":902,"across":86,"after":[[86,934]],"upright":true},"4":{"before":[[86,934]],"a":966,"b":1142,"across":86,"after":[[86,1174]],"upright":true}}},
  computer: {"width":1560,"height":620,"stops":[[104,312,104,365,"middle"],[320,152,320,220,"middle"],[688,152,688,220,"middle"],[1056,152,1056,78,"middle"],[1464,344,1414,329,"end"],[1000,488,1000,544,"middle"],[620,376,620,310,"middle"],[360,488,360,544,"middle"],[104,488,104,544,"middle"]],"tracks":[[[104,312],[104,280],[232,152],[320,152]],null,[[688,152],[1056,152]],[[1056,152],[1360,152],[1464,256],[1464,344]],[[1464,344],[1464,384],[1360,488],[1000,488]],[[1000,488],[850,488],[738,376],[620,376]],[[620,376],[530,376],[418,488],[360,488]],[[360,488],[104,488]]],"pm":[104,120,104,173,"middle"],"fans":{"1":{"before":[[320,152]],"after":[[688,152]],"across":152,"upright":false,"a":376,"b":632},"2":{"before":[[688,152]],"after":[[1056,152]],"across":152,"upright":false,"a":728,"b":1016},"3":{"before":[[1056,152]],"after":[[1360,152],[1464,256],[1464,344]],"across":152,"upright":false,"a":1096,"b":1340},"4":{"before":[[1464,344],[1464,384],[1360,488]],"after":[[1000,488]],"across":488,"upright":false,"a":1340,"b":1056}}},
};
const CHECKS = 3, LANDING = 4, sets = [[CHECKS], [LANDING], [CHECKS, LANDING]];
const both = sets.flatMap(gone => [true, false].map(phone => ({ gone, phone, name: `${phone ? 'phone' : 'computer'} without ${gone.join(' and ')}` })));
const numbers = ({ width, height, stops, tracks, pm, fans }: Layout) => ({ width, height, stops, tracks, pm, fans });
/** A station's line to the next, its own fan's where it has one. */
const lineOf = (map: Layout, i: number): Point[] => map.tracks[i] ?? [...map.fans[i]!.before, ...map.fans[i]!.after];

describe('the map with every station', () => {
  it('is what it was on the phone and on the computer', () => {
    expect(numbers(layout(true))).toEqual(WAS.phone);
    expect(numbers(layout(false))).toEqual(WAS.computer);
    expect([mapOf(true, []), mapOf(false, [])]).toEqual([true, false]);
  });
});

describe('the map with some left out', () => {
  it.each(both)('$name joins each station to the next, with nothing where the other was', ({ gone, phone }) => {
    const which = mapOf(phone, gone), map = layout(which), shown = shownOn(gone);
    expect(isPhone(which)).toBe(phone);
    expect(map.gone).toEqual(gone);
    for (const [k, i] of shown.slice(0, -1).entries()) {
      const line = lineOf(map, i);
      expect([line[0], line.at(-1)], `from ${i}`).toEqual([map.stops[i], map.stops[shown[k + 1]]].map(s => s.slice(0, 2)));
    }
    for (const i of gone) expect([map.tracks[i], map.fans[i]]).toEqual([null, undefined]);
    // the stations before Review stay, and Prod's column
    expect(map.stops.slice(0, 2)).toEqual(layout(phone).stops.slice(0, 2));
    expect(map.stops[8][0]).toBe(layout(phone).stops[8][0]);
  });
  it.each(both)('$name has its lanes on the joined line, clear of both stations', ({ gone, phone }) => {
    const which = mapOf(phone, gone), map = layout(which);
    for (const i of [2,3,4].filter(i => !gone.includes(i))) {
      const { d } = lane(which, i, 0, 1), next = map.stops[shownOn(gone)[shownOn(gone).indexOf(i) + 1]];
      expect(d.startsWith('M' + map.stops[i].slice(0, 2)) && d.endsWith('L' + next.slice(0, 2)), d).toBe(true);
      const { a, b } = map.fans[i]!;
      expect(Math.abs(b - a), 'as long as an even row needs').toBeGreaterThanOrEqual(phone ? 176 : 240);
    }
  });
  it('spaces the phone as it was and is shorter by what went', () => {
    const steps = (gone: number[]) => { const { stops } = layout(mapOf(true, gone)); return shownOn(gone).map(i => stops[i][1]).map((y, k, ys) => y - ys[k - 1]).slice(1); };
    expect(steps([CHECKS])).toEqual([132,270,240,240,114,114,114]);
    expect(steps([LANDING])).toEqual([132,270,240,240,114,114,114]);
    expect(steps([CHECKS, LANDING])).toEqual([132,270,240,114,114,114]);
    expect(sets.map(gone => layout(mapOf(true, gone)).height)).toEqual([1342, 1342, 1102]);
  });
  it('is as large on the computer, its top row even and its corners the same', () => {
    for (const gone of sets) {
      const map = layout(mapOf(false, gone)), top = shownOn(gone).filter(i => i && map.stops[i][1] === 152).map(i => map.stops[i][0]);
      expect([map.width, map.height]).toEqual([1560, 620]);
      const steps = [...top.slice(1), 1464].map((x, k) => x - top[k]); // the last goes to the corner over the right column
      expect(Math.max(...steps) - Math.min(...steps), String(steps)).toBeLessThanOrEqual(40);
    }
  });
  it.each(both)('$name keeps every chip and name on the map', ({ gone, phone }) => {
    const which = mapOf(phone, gone), { width, height, stops } = layout(which);
    for (const i of [0,5,6,7,8]) for (const [x, y] of chipSpots(which, i, 10)) expect(x > 14 && x < width - 14 && y > 6 && y < height, `${i}: ${[x, y]}`).toBe(true);
    for (const i of shownOn(gone)) expect(stops[i][3]).toBeLessThan(height);
  });
});

describe('an arranged map with some left out', () => {
  const mine = TODAY.map(([x, y]): Point => [x, y]).with(CHECKS, [1056, 312]);
  it.each(sets.map(gone => ({ gone })))('keeps the others where they were put, without $gone', ({ gone }) => {
    const map = arrange(mine, gone) as Layout;
    expect(refused(map)).toBe(false);
    for (const i of shownOn(gone)) expect(map.stops[i].slice(0, 2)).toEqual(mine[i]);
    expect(lineOf(map, 2).at(-1)).toEqual(mine[shownOn(gone)[3]]);
  });
  it('goes the way it did, past the place of the one between, where no line joins the two', () => {
    const whole = arrange(TODAY) as Layout;
    for (const gone of sets) {
      const map = past(whole, gone), shown = shownOn(gone);
      for (const i of gone) expect([map.tracks[i], map.fans[i]]).toEqual([null, undefined]);
      for (const i of gone) expect(lineOf(map, gone[0] - 1), 'through its place').toContainEqual(TODAY[i]);
      for (const [k, i] of shown.slice(0, -1).entries()) expect(lineOf(map, i).at(-1)).toEqual(TODAY[shown[k + 1]]);
      expect(lineOf(map, gone[0] - 1).filter((p, k, all) => k && String(p) === String(all[k - 1])), 'no point twice').toEqual([]);
    }
  });
  it('is kept from project to project, a returning station at its own place or the nearest free one', () => {
    for (const from of sets) for (const to of [[], ...sets]) expect(settled(comes(from), to)).toEqual(comes(from));
    // Ready was put where Landing CI is, on a project without it
    const over = TODAY.map(([x, y]): Point => [x, y]).with(5, [...TODAY[LANDING]]).with(6, [1000, 488]);
    expect(refused(arrange(over))).toBe(true);
    const text = JSON.stringify(over);
    expect(kept(text, [LANDING])).toEqual(over);
    const back = kept(text)!;
    expect(back.filter((p, i) => String(p) !== String(over[i]))).toHaveLength(1);
    expect(refused(arrange(back))).toBe(false);
    expect(PM).toBe(9);
    // and Review where PR checks is too: both are back, each by its place
    const two = comes([CHECKS, LANDING]).with(5, [...comes([CHECKS, LANDING])[LANDING]]).with(2, [...comes([CHECKS, LANDING])[CHECKS]]);
    expect(refused(arrange(two, [CHECKS, LANDING]))).toBe(false);
    const found = settled(two)!;
    expect(found.flatMap((p, i) => String(p) !== String(two[i]) ? [i] : [])).toEqual([CHECKS, LANDING]);
    expect(refused(arrange(found))).toBe(false);
  });
});
