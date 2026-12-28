// T1105: PR checks and Landing CI are on the map of a project that uses them (the state's mapStations), and on any other
// while a card is there: at it, or on its way in or out. One comes before the card that needs it sets off, and goes once the
// last one is out; the line opens and closes by drawing the map between the two.
import { useLayoutEffect, useReducer, useRef, type RefObject } from 'react';
import { duration } from '@levain/tokens';
import type { BoardState } from '../../../core/types';
import { layout, OPTIONAL, past, type Layout, type Mix, type Point } from './layout';
import type { stations } from './model';

type Stops = ReturnType<typeof stations>;
/** How long the line takes to open or close. */
const TIME = duration.morph;
const ease = (x: number) => Math.min(1, Math.max(0, x)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, x)));

/** The stations a project doesn't use, by its board's state; none where an older server doesn't say. */
export const unusedBy = ({ mapStations: uses }: Pick<BoardState, 'mapStations'>) => uses ? OPTIONAL.filter((_, i) => !(i ? uses.landing : uses.checks)) : [];
/** The ones of them with no card: at it, or on a `ways` of the cards on the move (each the stations it goes by). */
export const emptyOf = (unused: number[], stops: Pick<Stops[number], 'cards'>[], ways: number[][]) =>
  unused.filter(i => !stops[i].cards.length && !ways.some(way => way.includes(i)));

/** The stops to draw and the stations the map is without, `gone`. While one comes or goes `from` is the map it was without,
 *  `along` how far on it is, 0 to 1, and the stops stay the ones it set out with. */
export type Shown = { stops: Stops; gone: number[]; from?: number[]; along: number };
/** `live`: the board's stops now. `ways`: the cards' on the move, kept by Transfers, which calls `landed` when one is done.
 *  `atOnce`: with Reduce Motion, or while the stations are arranged. */
export function useComing(live: Stops, unused: number[], ways: RefObject<number[][]>, atOnce: RefObject<boolean>): Shown & { landed: () => void } {
  const [, landed] = useReducer((n: number) => n + 1, 0);
  const now = useRef<Shown>(undefined), frame = useRef(0);
  const next = () => emptyOf(unused, live, ways.current);
  const shown = now.current ??= { stops: live, gone: next(), along: 1 };
  // one that has to come: till it's there the stops are the ones before, and the card then sets off for it
  const waits = !!shown.from || shown.gone.some(i => !next().includes(i));
  const stops = waits ? shown.stops : live;
  useLayoutEffect(() => {
    now.current = { ...now.current!, stops };
    if (shown.from) return;
    // Transfers' own effect ran before this one: a card that just left is on its way
    const free = next(), gone = shown.gone.filter(i => free.includes(i)), to = gone.length < shown.gone.length ? gone : free;
    if (String(to) === String(shown.gone)) return;
    const put = (along: number) => { now.current = { stops, gone: to, from: along < 1 ? shown.gone : undefined, along }; landed(); };
    if (atOnce.current) return put(1);
    const start = performance.now();
    put(0);
    const tick = (time: number) => {
      const u = atOnce.current ? 1 : (time - start) / TIME;
      // the whole way is drawn before the stops change with it
      if (now.current!.along === 1) { now.current = { ...now.current!, from: undefined }; landed(); return; }
      now.current = { ...now.current!, along: ease(u) };
      landed();
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  });
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);
  return { ...shown, stops, landed };
}

const far = ([a, b]: Point, [x, y]: Point) => Math.hypot(x - a, y - b);
/** A line without the corners that turn nothing: a bend is as round as the straight runs beside it are long. */
const tidy = (points: Point[]) => points.reduce<Point[]>((kept, p, i) => {
  const was = kept.at(-1), next = points[i + 1];
  if (!was || !next) return [...kept, p];
  const [ax, ay, bx, by] = [p[0] - was[0], p[1] - was[1], next[0] - p[0], next[1] - p[1]];
  return far(was, p) < .5 || far(p, next) < .5 || Math.abs(ax * by - ay * bx) < .01 && ax * bx + ay * by > 0 ? kept : [...kept, p];
}, []);

/** Two lines' corners in pairs, for one to turn into the other: the ends, the most they have at the same places, in order,
 *  and the ones between by their share of the way. A corner one line has more of comes out of the other's next. */
export function pairs(p: Point[], q: Point[]): [Point, Point][] {
  const most = (i: number, j: number): [number, number][] => {
    if (i === p.length || j === q.length) return [];
    if (!far(p[i], q[j])) return [[i, j], ...most(i + 1, j + 1)];
    const [one, two] = [most(i + 1, j), most(i, j + 1)];
    return two.length > one.length ? two : one;
  };
  const all: [Point, Point][] = [[p[0], q[0]]];
  let i = 0, j = 0;
  for (const [k, l] of [...most(0, 0), [p.length - 1, q.length - 1]]) {
    if (k < i || l < j || k === i && l === j) continue;
    const m = Math.max(0, k - i - 1), n = Math.max(0, l - j - 1), more = Math.max(m, n);
    for (let g = 0; g < more; g++) all.push([p[m ? i + 1 + Math.floor(g * m / more) : k], q[n ? j + 1 + Math.floor(g * n / more) : l]]);
    all.push([p[k], q[l]]);
    i = k; j = l;
  }
  return all;
}

/** The map `t` of the way from one to another that is the same but for PR checks or Landing CI. The one that comes or goes has
 *  no line or lanes of its own here, as it has no card: the line of the one before goes on past it. */
export function between(from: Layout, to: Layout, t: number): Layout {
  const gone = OPTIONAL.filter(i => from.gone?.includes(i) || to.gone?.includes(i));
  const joined = (map: Layout) => past(map, gone.filter(i => !map.gone?.includes(i)));
  const a = joined(from), b = joined(to), near = t < .5 ? a : b, swap = Math.abs(2 * t - 1);
  const mid = (p: number, q: number) => t === 1 ? q : p + (q - p) * t, at = ([p, q]: Point | Layout['pm'], [x, y]: Point | Layout['pm']): Point => [mid(p, x), mid(q, y)];
  const line = (p: Point[], q: Point[]) => pairs(p, q).map(([one, two]) => at(one, two));
  const mix: Mix = { from, to, shown: {}, named: {}, laid: {} };
  const stops = a.stops.map((p, i): Layout['pm'] => {
    const q = b.stops[i], comes = !!from.gone?.includes(i), goes = !!to.gone?.includes(i), [x, y] = at(p, q);
    const name = comes ? q : goes ? p : near.stops[i];
    if (comes !== goes) mix.shown[i] = ease((comes ? t : 1 - t) * 1.6 - .6);
    else if (p[4] !== q[4] || p[2] - p[0] !== q[2] - q[0] || p[3] - p[1] !== q[3] - q[1]) mix.named[i] = swap;
    return [x, y, x + name[2] - name[0], y + name[3] - name[1], name[4]];
  });
  const fans: Layout['fans'] = {};
  for (const key of Object.keys(a.fans)) {
    const i = +key, p = a.fans[i]!, q = b.fans[i]!;
    if (p.upright !== q.upright || Math.sign(p.b - p.a) !== Math.sign(q.b - q.a)) { fans[i] = near.fans[i]; mix.laid[i] = swap; continue; }
    const one = mid(p.a, q.a), two = mid(p.b, q.b), across = mid(p.across, q.across), spot = (along: number): Point => p.upright ? [across, along] : [along, across];
    fans[i] = { a: one, b: two, across, upright: p.upright,
      before: tidy([...line(p.before, q.before), spot(one)]).slice(0, -1), after: tidy([spot(two), ...line(p.after, q.after)]).slice(1) };
  }
  const tracks = a.tracks.map((p, i) => {
    const q = b.tracks[i], fan = fans[i];
    return p && q && (fan ? [...fan.before, ...fan.after] : tidy(line(p, q)));
  });
  return { ...b, gone, mix, stops, tracks, fans, width: Math.max(a.width, b.width), height: Math.max(a.height, b.height) };
}
/** The map for what is shown, `of` a set of stations gone. */
export const mapAt = ({ gone, from, along }: Shown, of: (gone: number[]) => Layout) => from ? between(of(from), of(gone), along) : of(gone);
