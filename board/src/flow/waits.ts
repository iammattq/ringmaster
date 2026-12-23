// T847: the dashed line from a held card to the one it waits on, in viewBox units. T846 (L-T846): it runs along the subway
// line, a little to its right as the line goes, in the line's own straight runs and rounded bends.
import { bend, branch, chipSpots, lane, layout, rounded, type Point, type Which } from './layout';

/** A line's corners, `tight` where it forks or turns off as the lanes do; `last` where the lane of the card waited on starts. */
export type Route = { at: Point; tight?: boolean; last?: boolean }[];
/** The straight bit on the card's own lane before the card: a chip is 15 to each side of its middle, a station's ring 21. */
const LAST = 20;
/** How far the names over the chips reach on a line that goes left or up: they are on its right there. */
const NAMES = 8;
/** What a 45° bend adds to a line beside it. */
const TURN = Math.tan(Math.PI / 8);

/** How far from the subway line each of `n` dashed lines runs, one for each card waited on: clear of the cards on the
 *  line, and apart as far as there's room. The phone's whole map is drawn at half the size. */
export function asides(which: Which, n: number) {
  const [most, room] = which === true ? [8, 16] : [5, 14], step = Math.min(most, room / Math.max(1, n - 1));
  return Array.from({ length: n }, (_, k) => 12 + k * step);
}

/** A line `aside` to the right of this one, as it goes: a corner for each of its corners, a repeated one too. At a
 *  turn sharper than 120° the two sides meet far out, so the corner stops at twice `aside`; a line that turns right back
 *  has none, and keeps to the way it came. */
function beside(points: Point[], aside: number): Point[] {
  const ways = points.slice(1).map(([x,y], i): Point | undefined => {
    const [px,py] = points[i], n = Math.hypot(x - px, y - py);
    return n > 1e-6 ? [(py - y) / n, (x - px) / n] : undefined;
  });
  return points.map(([x,y], i) => {
    const came = ways.slice(0, i).filter(w => w).at(-1), goes = ways.slice(i).find(w => w);
    const [ax,ay] = came ?? goes ?? [0,0], [bx,by] = goes ?? [ax,ay], meet = 1 + ax * bx + ay * by;
    const k = aside * Math.min(1 / meet, Math.sqrt(2 / meet));
    return meet < 1e-6 ? [x + ax * aside, y + ay * aside] : [x + (ax + bx) * k, y + (ay + by) * k];
  });
}

/** Where a card's lane is off its station's line, and how far to the next lane. */
function off(which: Which, station: number, index: number, count: number) {
  const at = (j: number) => station === 1 ? branch(which, j, count).offset : lane(which, station, j, count).offset;
  return { offset: at(index), gap: count > 1 ? at(1) - at(0) : Infinity };
}

/**
 * The way from Queued to station `to` and on along lane `index` there, `aside` of the line. It passes the stations between
 * outside their last lane, so it runs behind no card of theirs. `counts`: how many lanes each station has. Without an
 * `index` (a card past its station's lanes) it passes `to` too: the line ends at its ring.
 */
export function waitRoute(which: Which, to: number, index: number | undefined, counts: number[], aside: number): Route {
  const { tracks, fans, width, height } = layout(which), line: Point[] = [...tracks[0]!], bumps = new Map<number, Route>();
  let last = 0;
  for (let s = 1; s <= to; s++) {
    const { before, a, b, across, after, upright } = fans[s]!, way = Math.sign(b - a), right = upright ? -way : way, count = counts[s] || 1;
    let over: number;
    if (s === to && index !== undefined && index < count) {
      const { offset, gap } = off(which, s, index, count);
      over = offset * right + Math.min(aside, gap / 2);
    } else over = Math.abs(off(which, s, 0, count).offset) + aside + (way < 0 && counts[s] ? NAMES : 0);
    const more = over - aside, lead = way * TURN * aside * Math.sign(more), run = way * Math.abs(more);
    const at = (along: number, o: number) => ({ at: (upright ? [across + o * right, along] : [along, across + o * right]) as Point, tight: true });
    if (index === undefined) last = line.length - 1; // its ring
    line.push(...before.slice(1));
    if (index !== undefined) last = line.length - 1;
    if (Math.abs(more) > .5) bumps.set(line.length - 1, [at(a - lead, aside), at(a - lead + run, over), at(b + lead - run, over), at(b + lead, aside)]);
    line.push(...after);
  }
  const inside = ([x,y]: Point): Point => [Math.min(width - 3, Math.max(3, x)), Math.min(height - 3, Math.max(3, y))];
  return beside(line, aside).flatMap((at, i): Route => [{ at, last: i === last }, ...bumps.get(i) ?? []]).map(c => ({ ...c, at: inside(c.at) }));
}

type Spot = { run: number; gap: number; way: Point };
const sizes = (route: Route) => route.slice(1).map(({ at: [x,y] }, i) => Math.hypot(x - route[i].at[0], y - route[i].at[1]));
/** The spot of a route nearest to a point: how far along it, how far off it, and which way the route goes there. A card on
 *  its lane is by the lane's own part, `aside` of it at most, though on an arranged map the line may pass nearer on its way
 *  there; a card still on its way is by any part. */
function nearest(route: Route, [x,y]: Point, aside: number): Spot {
  let best: Spot = { run: 0, gap: Infinity, way: [0,0] }, own = best, run = 0, last = false;
  sizes(route).forEach((size, i) => {
    last ||= !!route[i].last;
    if (!size) return;
    const [ax,ay] = route[i].at, [bx,by] = route[i + 1].at, way: Point = [(bx - ax) / size, (by - ay) / size];
    const t = Math.min(size, Math.max(0, (x - ax) * way[0] + (y - ay) * way[1])), gap = Math.hypot(ax + way[0] * t - x, ay + way[1] * t - y);
    if (gap < best.gap - 1e-6) best = { run: run + t, gap, way };
    if (last && gap < own.gap - 1e-6) own = { run: run + t, gap, way };
    run += size;
  });
  return own.gap < aside + 1 ? own : best;
}
/** The route from `from` to `to` along it. */
function part(route: Route, from: number, to: number): Route {
  const all: Route = [];
  let run = 0;
  sizes(route).forEach((size, i) => {
    const [ax,ay] = route[i].at, [bx,by] = route[i + 1].at;
    const at = (n: number): Point => [ax + (bx - ax) * (n - run) / size, ay + (by - ay) * (n - run) / size];
    if (size && from <= run + size && to >= run) {
      if (!all.length) all.push({ at: at(Math.max(from, run)), tight: true });
      all.push(to <= run + size ? { at: at(to), tight: true } : route[i + 1]);
    }
    run += size;
  });
  return all;
}

/** Up or down from one of Queued's chips: away from its other row. */
const wayOf = (which: Which, spot: Point) => spot[1] > chipSpots(which, 0, 1)[0][1] ? 1 : -1;
/** Beside its row, a line passes no other chip: over the first row or under the second (`way`), each chip's at its own
 *  height, the farthest from the way out highest, and past all the chips (`end`) before it turns off. `side`: 1 to the
 *  right. On a computer's to the left they keep between the others' heights. */
export function rowOf(which: Which, spot: Point, spots: Point[], side: number) {
  const passed = spots.filter(([x,y]) => y === spot[1] && (x - spot[0]) * side > 0).length;
  return { way: wayOf(which, spot), high: which === true ? 1 + passed : (side < 0 ? 2.15 : 1.5) + passed * 1.3, end: side * Math.max(...spots.map(([x]) => x * side)) + side * 21 };
}
/** From one of Queued's chips to its route, zoomed in: beside its row, then straight on to the route or up or down to it,
 *  the shorter; by the station's ring if neither meets it. `run`: where along the route it comes in. */
function wayOut(which: Which, spot: Point, spots: Point[], route: Route, aside: number): { points: Point[]; run: number } {
  const [nx,ny,lx,,anchor] = layout(which).stops[0], all = sizes(route), early = layout(which).tracks[0]!.length;
  const name = anchor === 'middle' ? [lx - 75, lx + 75] : anchor === 'start' ? [lx, lx + 150] : [lx - 150, lx];
  let best: { points: Point[]; run: number; size: number } | undefined, ring: typeof best;
  for (const side of [1, -1]) {
    const row = rowOf(which, spot, spots, side), y = spot[1] + (6 + row.high) * row.way, past = name[side > 0 ? 1 : 0] + side * 5; // the station's name too
    const end = side * Math.max(row.end * side, past * side) + side * (aside - 12);
    const start: Point = [spot[0], y], corner: Point = [end, y];
    const tries: { from: Point; way: Point; via: Point[] }[] = [{ from: start, way: [side,0], via: [start] }, ...[-1,1].map((up): { from: Point; way: Point; via: Point[] } => ({ from: corner, way: [0,up], via: [start, corner] }))];
    for (const { from, way, via } of tries) {
      let run = 0;
      for (let i = 0; i < early; i++) {
        const [ax,ay] = route[i].at, [bx,by] = route[i + 1].at, size = all[i], u = [(bx - ax) / size, (by - ay) / size];
        const turn = way[0] * u[1] - way[1] * u[0];
        // on the way there `n`, on the route `t`; never a turn back
        const n = ((ax - from[0]) * u[1] - (ay - from[1]) * u[0]) / turn, t = ((ax - from[0]) * way[1] - (ay - from[1]) * way[0]) / turn;
        const length = n + Math.abs(via.at(-1)![0] - start[0]);
        if (Math.abs(turn) > 1e-6 && n > 0 && t >= 0 && t <= size && way[0] * u[0] + way[1] * u[1] > -.01 && !(best && best.size <= length))
          best = { points: via, run: run + t, size: length };
        run += size;
      }
    }
    const size = Math.abs(end - start[0]) + Math.abs(end - nx);
    if (!ring || size < ring.size) ring = { points: [start, corner, [end, ny]], run: aside, size };
  }
  return best ?? ring!;
}

/**
 * A held card's line along its `route`, drawn from the card it waits on (`end`) back to it (`from`): the lines of two that
 * wait on the same card are one, dash on dash, up to Queued. On the full map it ends at Queued's ring; `near`: how far
 * zoomed in to Queued's chips it is, where a second piece goes from the edge of its own chip, at `spot`, to meet the first:
 * so the two lines of a card that waits on two are also dash on dash beside its row.
 */
export function waitPath(which: Which, route: Route, aside: number, from: Point, end: Point, near = 0, spot?: Point, spots: Point[] = []) {
  const node = layout(which).stops[0], close = nearest(route, end, aside), stop = close.run - close.gap - LAST, phone = which === true;
  const mix = ([x,y]: Point): Point => [node[0] + (x - node[0]) * near, node[1] + (y - node[1]) * near];
  let start = aside, lead: Route = [{ at: from }], own: Route = [];
  if (near && spot) {
    const out = wayOut(which, spot, spots, route, aside);
    lead = [[from[0], from[1] + 6 * wayOf(which, spot) * near] as Point, ...out.points.map(mix)].map(at => ({ at, tight: true }));
    start += (out.run - start) * near;
  }
  const rest: Route = [{ at: end }];
  if (stop > start) {
    rest.unshift(...part(route, start, stop), { at: [end[0] - close.way[0] * LAST, end[1] - close.way[1] * LAST], tight: true });
    if (near && spot) {
      // the pieces meet on the last straight run before the route, clear of its bend
      const [px,py] = lead.at(-1)!.at, [x,y] = rest[0].at, k = Math.max(.5, 1 - (phone ? 20 : 32) / Math.hypot(x - px, y - py));
      const seam = { at: [px + (x - px) * k, py + (y - py) * k] as Point };
      own = [...lead, seam];
      lead = [seam];
    }
  }
  const draw = (line: Route) => {
    const all = line.map(c => ({ ...c, at: c.at.map(n => Math.round(n * 10) / 10) as Point }))
      .filter(({ at }, i, all) => !i || i === all.length - 1 || Math.hypot(at[0] - all[i - 1].at[0], at[1] - all[i - 1].at[1]) > .2);
    return rounded(all.map(c => c.at), i => !all[i].tight ? bend(which) : phone ? 9 : 14);
  };
  return draw([...lead, ...rest].reverse()) + (own.length ? ' ' + draw(own) : '');
}

/** Between two of Queued's chips, from edge to edge: just over the first row or just under the second, and from one row to
 *  the other through the gap between them. */
export function waitArc(which: Which, [x,y]: Point, [tx,ty]: Point) {
  if (y !== ty) { const way = Math.sign(ty - y) * 6; return `M${x} ${y + way} L${tx} ${ty - way}`; }
  const way = wayOf(which, [x,y]), edge = y + 6 * way, over = edge + 5 * way, side = Math.sign(tx - x) * 5;
  return rounded([[x,edge], [x + side, over], [tx - side, over], [tx,edge]], 5);
}
