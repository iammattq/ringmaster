// T783 r7. Coordinates stay in SVG user units at every camera scale.
// T846: the computer's map is worked out from where its stations are: the lines between them, the lanes on those lines, the
// names and the PM's stop. TODAY is the map as it comes; `arrange` makes one of any other places, or says why it can't.
export type Point = [number, number];
type Anchor = 'start' | 'middle' | 'end';
type Stop = [number, number, number, number, Anchor];
/** T815: the straight stretch of a station's outgoing line its cards fan out on, from `a` to `b` along the line and at
 *  `across`, with the line's points before and after it. `upright`: it runs up or down, `along` being y. */
type Fan = { before: Point[]; a: number; b: number; across: number; after: Point[]; upright: boolean };
/** `pm` (T808): the PM's own stop, off the line beside its start (above Queued on a computer, at the end of Queued's
 *  row on the phone), clear of the rails and Queued's chips; drawn as a station, not on a track. `fans`: Building's to
 *  Landing CI's, by station. */
export type Layout = { width: number; height: number; stops: Stop[]; tracks: (Point[] | null)[]; pm: Stop; fans: Partial<Record<number, Fan>> };
/** The phone's map or the computer's as it comes, or one that was arranged. */
export type Which = boolean | Layout;

const ys = [52,184,454,694,934,1174,1288,1402,1516];
const mobile: Layout = {
  width: 390, height: ys.at(-1)! + 66,
  stops: ys.map(y => [86,y,157,y-4,'start']),
  tracks: ys.slice(1).map((y,i) => i === 1 ? null : [[86,ys[i]],[86,y]]),
  pm: [346,52,346,92,'middle'],
  fans: Object.fromEntries([1,2,3,4].map(i => [i, { before: [[86,ys[i]]], a: ys[i] + 32, b: ys[i+1] - 32, across: 86, after: [[86,ys[i+1]]], upright: true }])),
};

/** Where the stations are on the map as it comes. */
export const TODAY: readonly Point[] = [[104,312],[320,152],[688,152],[1056,152],[1464,344],[1000,488],[620,376],[360,488],[104,488]];
const WIDTH = 1560, HEIGHT = 620;
/** The stations stay in here, so their lanes and names stay on the map. T901: it goes on well to the right of TODAY's map and
 *  below it. The map is only as large as its stations make it: BESIDE_LAST past the rightmost, BELOW the lowest. */
const FIELD = { left: 104, top: 104, right: 2904, bottom: 1608 };
const BESIDE_LAST = 96, BELOW = 132;
/** T901: the largest map there can be, to pan over while the stations are arranged. */
export const LARGEST = { width: FIELD.right + BESIDE_LAST, height: FIELD.bottom + BELOW };
/** The grid the stations snap to, in map units. */
export const PITCH = 16;
/** The least from one station to the next, six steps of the grid (T901): their names still find a side each, and between two
 *  lane stations there is just the run one lane needs (LEAST), its cards in the count. */
const APART = 96;
/** The least straight line at a station: its ring, the ground around it and a little rail. */
const RUN = 32;
/** The straight run a lane station's most cards need (maxLanes), and Building's: chips and all, clear of the bends. T878: on
 *  a shorter one they squeeze closer, then fold into a count (`seats`). */
const LANES = 240, BRANCHES = 224;
/** And the most they get: on a longer line the lanes are in its middle, or by one end if a station is in their way.
 *  Building's have all of it (T878), and less only where something is in their way. */
const LONGEST = 288;
/** How far from its own station and from the next a station's fan keeps, and from a bend. */
const LEADS: Record<number, [number, number]> = { 1: [56,56], 2: [40,40], 3: [40,40], 4: [40,56] };
const OFF_BEND = 20;
/** T878: the least of each on a line too short for that, and the least run: one chip's, most of it. */
const LEAD = 36, OFF = 12, LEAST = 24;
/** T878: and the shorter fans tried on a run where the longest would be in something's way. */
const SHORTER = [LONGEST, 224, 160, 104];
/** The most a fan's outer lanes are from its middle. */
const SPREAD = 81;

type Way = 'left' | 'right' | 'up' | 'down';
const ACROSS: Record<Way, Way[]> = { left: ['up','down'], right: ['up','down'], up: ['left','right'], down: ['left','right'] };
/** One way to draw the line from a station to the next: `cost` 0 is straight. */
type Route = { points: Point[]; out: Way; in: Way; cost: number; fan?: Fan };

/**
 * T846: the ways a line can go from a point to another: straight, or in straight runs with 45° bends, one corner cut or a
 * step aside. A lane station's (1 to 4) has a straight run long enough for its lanes, where they fan out. T878:
 * Building's fan has all of its run, or with `part` a part of a long one; with `tight` a run may also be too short for all
 * the lanes, at a cost. With `less` a fan has the longest part of its run that is clear of what is by the line.
 */
type Room = { part?: boolean; tight?: boolean; less?: boolean };
export function routes(from: Point, to: Point, station = 0, { part, tight, less }: Room = {}): Route[] {
  const leads = LEADS[station], need = station === 1 ? BRANCHES : LANES, all: Route[] = [];
  const by = [to[0] - from[0], to[1] - from[1]], sign = by.map(Math.sign), size = by.map(Math.abs);
  const way = (axis: number) => (axis ? sign[1] < 0 ? 'up' : 'down' : sign[0] < 0 ? 'left' : 'right');
  for (const main of [0,1]) {
    const other = 1 - main, m = size[main], n = size[other];
    /** The point `p` along the main way and `q` along the other. */
    const at = (p: number, q: number): Point => main ? [from[0] + sign[0] * q, from[1] + sign[1] * p] : [from[0] + sign[0] * p, from[1] + sign[1] * q];
    /** Its fan on the leg from point `k`, `start` and `end` in from the leg's ends. */
    const add = (points: Point[], last: number, cost: number, k = -1, start = 0, end = 0) => {
      const route: Route = { points, out: way(main), in: way(last), cost };
      if (k < 0) { all.push(route); return; }
      const p = points[k], q = points[k + 1], axis = p[0] === q[0] ? 1 : 0, s = Math.sign(q[axis] - p[axis]), leg = Math.abs(q[axis] - p[axis]);
      const short = Math.max(0, start + need + end - leg);
      if (short) {
        // its ends give way first, then its lanes
        start = Math.max(start === OFF_BEND ? OFF : LEAD, start - short / 2);
        end = Math.max(end === OFF_BEND ? OFF : LEAD, end - short / 2);
      }
      const room = leg - start - end, most = station > 1 || part && !less ? Math.min(room, LONGEST) : room, runs = [most];
      if (less && part && station === 1) for (let r = most - 64; r > LONGEST; r -= 64) runs.push(r);
      if (less) runs.push(...(tight ? SHORTER : [LONGEST]).filter(r => r < most));
      for (const run of runs) {
        const spare = room - run, cost = route.cost + 2 * Math.min(1, Math.max(short, need - run) / need);
        for (const u of spare ? [.5,0,1] : [0])
          all.push({ ...route, cost, fan: { before: points.slice(0, k + 1), after: points.slice(k + 1), across: p[1 - axis], upright: !!axis,
            a: p[axis] + s * (start + spare * u), b: q[axis] - s * (end + spare * (1 - u)) } });
      }
    };
    if (!m) continue;
    /** The leg its lanes need, and the least it takes. */
    const full = (lead: number) => lead + need + OFF_BEND, least = (lead: number) => tight ? LEAD + LEAST + OFF : full(lead);
    if (!n) {
      if (!leads) add([at(0,0), at(m,0)], main, 0);
      else if (tight || m >= leads[0] + need + leads[1]) add([at(0,0), at(m,0)], main, 0, 0, ...leads);
      continue;
    }
    // a step aside: along, 45° across, along again
    const rest = m - n, step = (leave: number) => [at(0,0), at(leave,0), at(leave + n, n), at(m,n)];
    if (!leads) { if (rest >= 2 * RUN) add(step(Math.min(rest / 2 + 16, rest - RUN)), main, 1); }
    else {
      if (rest >= least(leads[0]) + RUN) add(step(Math.max(Math.min(full(leads[0]), rest - RUN), rest - 88)), main, 1, 0, leads[0], OFF_BEND);
      if (rest >= RUN + least(leads[1])) add(step(Math.min(40, Math.max(RUN, rest - full(leads[1])))), main, 1, 2, OFF_BEND, leads[1]);
    }
    // one corner, cut at 45°: a long last run, a cut that isn't tiny, and a lane station's keeps its run long
    const corner = (most: number, k?: number, start?: number, end?: number) => {
      const cut = Math.min(m - RUN, n - RUN, Math.max(40, n - 88), most);
      if (cut >= 24) add([at(0,0), at(m - cut, 0), at(m, cut), at(m,n)], other, 1, k, start, end);
    };
    if (!leads) corner(Infinity);
    else {
      const most = (leg: number, lead: number) => Math.min(104, tight ? Math.max(leg - full(lead), Math.min(40, leg - least(lead))) : leg - full(lead));
      corner(most(m, leads[0]), 0, leads[0], OFF_BEND);
      corner(most(n, leads[1]), 2, OFF_BEND, leads[1]);
    }
  }
  return all;
}

type Box = { x: number; y: number; w: number; h: number };
const box = (x: number, y: number, w = 0, h = w): Box => ({ x, y, w, h });
const meet = (a: Box, b: Box, room = 0) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + room && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + room;
/** Whether a box comes within `room` of a fan's lanes, its most cards'. */
function onFan({ a, b, across, upright }: Fan, { x, y, w, h }: Box, room: number) {
  const along = upright ? y : x, over = upright ? x : y, half = (upright ? h : w) / 2, deep = (upright ? w : h) / 2;
  const from = Math.min(a,b), to = Math.max(a,b), nearest = Math.min(along + half, Math.max(along - half, (from + to) / 2));
  return Math.max(0, Math.abs(over - across) - deep) < Math.min(SPREAD, nearest - from, to - nearest) + room;
}
/** How many points along a line, a few units apart, are within `room` of a fan's lanes. */
function dots(points: readonly Point[], fan: Fan, room: number) {
  let on = 0;
  const dot = box(0,0);
  for (let i = 1; i < points.length; i++) {
    const [px,py] = points[i - 1], [x,y] = points[i], n = Math.ceil(Math.hypot(x - px, y - py) / 8);
    for (let k = 0; k <= n; k++) {
      dot.x = px + (x - px) * k / n; dot.y = py + (y - py) * k / n;
      if (onFan(fan, dot, room)) on++;
    }
  }
  return on;
}
/** Whether the straight piece from `a` to `b` comes within `room` of a box. */
function hits(a: Point, b: Point, { x, y, w, h }: Box, room: number) {
  let from = 0, to = 1;
  // the part of the piece between the box's sides, then of that the part between its top and bottom
  for (let i = 0; i < 2; i++) {
    const mid = i ? y : x, half = (i ? h : w) / 2 + room, d = b[i] - a[i];
    if (!d) { if (Math.abs(a[i] - mid) >= half) return false; continue; }
    const one = (mid - half - a[i]) / d, two = (mid + half - a[i]) / d;
    from = Math.max(from, Math.min(one, two)); to = Math.min(to, Math.max(one, two));
    if (from >= to) return false;
  }
  return true;
}
/** Whether a line, its lanes too, comes within `room` of a box. */
const onRoute = ({ points, fan }: Pick<Route, 'points' | 'fan'>, b: Box, room: number) =>
  !!fan && onFan(fan, b, room) || points.some((p, i) => i > 0 && hits(points[i - 1], p, b, room));
/** Whether two stations' lanes would run over each other. */
const cross = (p: Fan, q: Fan) => [[p,q],[q,p]].some(([one, two]) => [-SPREAD, 0, SPREAD].some(over => {
  const way = Math.sign(one.b - one.a), d = Math.abs(over), spot = (along: number, o: number): Point => one.upright ? [one.across + o, along] : [along, one.across + o];
  return dots([spot(one.a, 0), spot(one.a + way * d, over), spot(one.b - way * d, over), spot(one.b, 0)], two, 12) > 0;
}));

/** How far two straight pieces lie side by side, less than `room` apart; 0 where they only cross. */
function beside([a,b]: Point[], [c,d]: Point[], room: number) {
  const n = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.hypot(d[0] - c[0], d[1] - c[1]), [ux,uy] = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
  if (Math.abs(ux * (d[1] - c[1]) - uy * (d[0] - c[0])) > m * .02 || Math.abs((c[0] - a[0]) * uy - (c[1] - a[1]) * ux) >= room) return 0;
  const [from, to] = [c,d].map(p => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy).sort((p, q) => p - q);
  return Math.max(0, Math.min(n, to) - Math.max(0, from));
}
/** Whether a line would lie along another one or along its lanes, so the two read as one. Lines may cross. */
function along(p: Route, q: Route) {
  const pieces = ({ points }: Route) => points.slice(1).map((to, i) => [points[i], to]);
  /** On its lanes for a while, side by side with them: they widen from the line, so by onFan. */
  const onLanes = ({ fan }: Route, r: Route) => !!fan && pieces(r).some(([a,b]) => (fan.upright ? a[0] === b[0] : a[1] === b[1])
    && dots([a,b], fan, 0) > 4);
  return pieces(p).some(one => pieces(q).some(two => beside(one, two, 12) > 24)) || onLanes(p, q) || onLanes(q, p);
}

/** The PM's place among the stations', once it has one of its own (T878). */
export const PM = TODAY.length;
/** Why the stations can't be where they are: two too close, no way for a line, one that would run through a station or along
 *  another line, or two stations' lanes that would meet. `other` can be the PM's stop. */
export type Refused = { why: 'close' | 'line' | 'through' | 'along' | 'lanes'; station: number; other?: number };

/** The lines for the stations' places: the ones with the fewest turns, no line going back over the one it came by. */
function join(places: readonly Point[], room: Room): Route[] | Refused {
  let ends: { cost: number; line: Route[] }[] = [{ cost: 0, line: [] }];
  for (let i = 0; i < TODAY.length - 1; i++) {
    const all = routes(places[i], places[i + 1], i, room);
    if (!all.length) return { why: 'line', station: i };
    const through = (r: Route) => places.findIndex(([x,y], k) => k !== i && k !== i + 1 && onRoute(r, box(x,y,42), 14));
    const free = all.filter(r => through(r) < 0);
    if (!free.length) return { why: 'through', station: i, other: through(all[0]) };
    const next = free.flatMap(route => {
      const from = ends.filter(({ line }) => { const came = line.at(-1)?.in; return !came || came === route.out || ACROSS[came].includes(route.out); })
        .map(e => ({ cost: e.cost + route.cost + (e.line.length && e.line.at(-1)!.in !== route.out ? 1 : 0), line: [...e.line, route] }));
      return from.length ? [from.reduce((best, e) => e.cost < best.cost ? e : best)] : [];
    });
    if (!next.length) return { why: 'line', station: i };
    ends = next;
  }
  return ends.reduce((best, e) => e.cost < best.cost ? e : best).line;
}

/** Where a station's name can go, from its middle: on TODAY's map each is where the first one is. */
const under: [number, number, Anchor] = [0,68,'middle'], over: [number, number, Anchor] = [0,-74,'middle'];
const left: [number, number, Anchor] = [-50,-15,'end'], right: [number, number, Anchor] = [50,-15,'start'];
/** Where a line or lanes take all four: beside the line up or down. */
const corners: [number, number, Anchor][] = [[-14,56,'end'], [14,56,'start'], [-14,-66,'end'], [14,-66,'start']];
const NAMES: [number, number, Anchor][] = [[0,53,'middle'], under, under, over, left, [0,56,'middle'], [0,-66,'middle'], [0,56,'middle'], [0,56,'middle']];
/** And the PM's stop, from Queued. */
const BESIDE_QUEUED: Point[] = [[0,-192],[0,-160],[-176,0],[176,0],[0,192],[-160,-128],[160,-128],[-160,128],[160,128]];

/** A name's box, with what is written or parked under it: `below` high. */
function named([x, y, lx, ly, anchor]: Stop, below = 0): Box[] {
  const mid = anchor === 'start' ? lx + 75 : anchor === 'end' ? lx - 75 : lx;
  return [box(mid, ly + 6, 150, 42), ...below ? [box(mid, (ly < y - 40 ? y + 32 : ly + 34) + below / 2, 160, below)] : []];
}

/**
 * T846: the computer's map with its stations at these places, or why they can't be there. Each name goes where TODAY's is,
 * or on the first side of its station that is clear of the lines, the lanes, the other stations and their names. T878: the
 * PM's stop is at its own place, if there is one after the stations'; else by Queued. The lanes have all their room if they can.
 */
export function arrange(places: readonly Point[]): Layout | Refused {
  for (const [i, [x,y]] of places.entries()) for (let k = 0; k < i; k++)
    if (Math.hypot(x - places[k][0], y - places[k][1]) < APART) return { why: 'close', station: i, other: k };
  let made = draw(places, {});
  for (const room of [{ part: true, less: true }, { part: true }, { tight: true, less: true }, { tight: true }, { part: true, tight: true }]) if (refused(made)) made = draw(places, room);
  return made;
}
function draw(all: readonly Point[], room: Room): Layout | Refused {
  const line = join(all, room), places = all.slice(0, TODAY.length);
  if (!Array.isArray(line)) return line;
  const fans: Layout['fans'] = Object.fromEntries(line.flatMap((r, i) => r.fan ? [[i, r.fan]] : []));
  for (let i = 2; i <= 4; i++) for (let k = 1; k < i; k++) if (cross(fans[i]!, fans[k]!)) return { why: 'lanes', station: i, other: k };
  for (let i = 1; i < line.length; i++) for (let k = 0; k < i; k++) if (along(line[i], line[k])) return { why: 'along', station: i, other: k };

  const width = Math.max(WIDTH, ...all.map(p => p[0] + BESIDE_LAST)), height = Math.max(HEIGHT, ...all.map(p => p[1] + BELOW));
  const rings = all.map(([x,y]) => box(x,y,42));
  /** The names there are, each at one of its `spots`. */
  type Name = { spots: Stop[]; boxes: (stop: Stop) => Box[]; stop: Stop; taken: Box[] };
  const names: Name[] = [];
  const clashes = (boxes: Box[], own?: Name) => boxes.reduce((sum, b) => sum
    + 3 * +(b.x < b.w / 2 || b.x > width - b.w / 2 || b.y < b.h / 2 || b.y > height - b.h / 2)
    + 3 * rings.filter(r => meet(b, r, 4)).length + 2 * names.reduce((n, o) => o === own ? n : n + o.taken.filter(t => meet(b, t, 4)).length, 0) + line.filter(r => onRoute(r, b, 4)).length, 0);
  /** The first of `spots` with the fewest clashes. */
  const best = (spots: Stop[], boxes: Name['boxes'], own?: Name) => {
    const [stop, count] = spots.map(s => [s, clashes(boxes(s), own)] as const).reduce((a, b) => b[1] < a[1] ? b : a);
    return { stop, count, taken: boxes(stop) };
  };
  const place = (spots: Stop[], boxes: Name['boxes']) => { const { stop, taken } = best(spots, boxes); names.push({ spots, boxes, stop, taken }); };
  const sides = ([x,y]: Point, first: readonly [number, number, Anchor]) => [first, under, over, left, right, ...corners].map(([dx,dy,anchor]): Stop => [x, y, x + dx, y + dy, anchor]);
  // Queued's chips and Ready's to Prod's park under their names, and under Building's its returns are listed
  places.forEach((p, i) => place(sides(p, NAMES[i]), stop => named(stop, i === 1 ? 110 : i > 1 && i < 5 ? 0 : 32)));
  const [x,y] = places[0], own = all[PM];
  if (own) place(sides(own, [0,53,'middle']), stop => named(stop));
  else place(BESIDE_QUEUED.map(([dx,dy]): Stop => [x + dx, y + dy, x + dx, y + dy + 53, 'middle']), stop => [box(stop[0], stop[1], 58), ...named(stop)]);
  // T901: one placed before a name that came to lie on it may have another side free. The PM's stop by Queued stays: it would
  // move, not its name alone.
  for (const name of own ? names : names.slice(0, PM)) {
    if (!names.some(o => o !== name && o.taken.some(t => name.taken.some(b => meet(b, t, 4))))) continue;
    const { count, ...at } = best(name.spots, name.boxes, name);
    if (count < clashes(name.taken, name)) Object.assign(name, at);
  }
  const pm = names[PM].stop, stops = names.slice(0, PM).map(n => n.stop);
  return { width, height, stops, tracks: line.map((r, i) => i === 1 ? null : r.points), pm, fans };
}
export const refused = (made: Layout | Refused): made is Refused => 'why' in made;

/** The nearest spot of the grid in the field, or a station's own row or column when that is nearer: the places on TODAY's
 *  map aren't all on the grid, and a line between two in a row is straight. */
export function snap([x,y]: Point, places: readonly Point[]): Point {
  const near = (v: number, from: number, to: number, lines: number[]) => {
    const at = Math.min(to, Math.max(from, v));
    return lines.reduce((best, l) => Math.abs(l - at) < Math.abs(best - at) ? l : best, from + Math.round((at - from) / PITCH) * PITCH);
  };
  return [near(x, FIELD.left, FIELD.right, places.map(p => p[0])), near(y, FIELD.top, FIELD.bottom, places.map(p => p[1]))];
}
/** The map kept from an earlier visit; none if it isn't one, or the stations no longer fit there. One without a place for the
 *  PM's stop has it by Queued. */
export function kept(text: string | null): Point[] | undefined {
  try {
    const places = JSON.parse(text ?? '') as Point[];
    if (!Array.isArray(places) || places.length !== TODAY.length && places.length !== PM + 1) return;
    if (!places.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
      && p[0] >= FIELD.left && p[0] <= FIELD.right && p[1] >= FIELD.top && p[1] <= FIELD.bottom)) return;
    return refused(arrange(places)) ? undefined : places;
  } catch { return; }
}

const desktop = arrange(TODAY) as Layout;
export const layout = (which: Which) => typeof which === 'object' ? which : which ? mobile : desktop;

/** How round a line's own bends are; a fan's forks are tighter. */
export const bend = (which: Which) => which === true ? 14 : 28;
export function rounded(points: Point[], cut: number | ((i: number) => number)) {
  let d = 'M' + points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const [x,y] = points[i];
    const size = typeof cut === 'number' ? cut : cut(i);
    const toward = ([a,b]: Point) => {
      const k = Math.min(.45, size / Math.hypot(a-x,b-y));
      return [x+(a-x)*k,y+(b-y)*k];
    };
    d += ' L' + toward(points[i-1]) + ' Q' + [x,y] + ' ' + toward(points[i+1]);
  }
  return d + ' L' + points.at(-1);
}
/** A fan's lane, `offset` from its line: its path, its spot `along` it, and `way`, 1 to the right or down it. */
function fork(which: Which, station: number, offset: number, split = true) {
  const { before, a, b, across, after, upright } = layout(which).fans[station]!;
  const d = Math.abs(offset), way = Math.sign(b - a);
  const spot = (along: number, over = offset): Point => upright ? [across + over, along] : [along, across + over];
  const points = split ? [...before, spot(a,0), spot(a + way * d), spot(b - way * d), spot(b,0), ...after] : [...before, ...after];
  const forks = (i: number) => split && i >= before.length && i < before.length + 4;
  return { d: rounded(points, i => forks(i) ? which === true ? 9 : 14 : bend(which)), spot, way, upright, middle: (a + b) / 2, half: Math.abs(b - a) / 2 };
}

/** T878: how long a station's fan is on an arranged map where it hasn't the room for its most cards; none where it has. */
function short(which: Which, station: number) {
  const { a, b } = layout(which).fans[station]!, run = Math.abs(b - a);
  return which !== true && run < (station === 1 ? BRANCHES : LANES) ? run : undefined;
}
/** The least from one lane to the next: a chip's height and a hair. */
const CLOSEST = 11.5;
/** The most lanes a station's fan has: on a short one (`folds`) as many as keep a chip's length straight on the outer ones,
 *  the last for the count of the cards past them (model.ts seated). */
export function laneRoom(which: Which, station: number) {
  const run = short(which, station);
  return run === undefined ? { most: station === 1 ? Infinity : maxLanes(which === true), folds: false }
    : { most: Math.min(15, Math.max(1, 1 + Math.floor((run - 34) / CLOSEST))), folds: true };
}
/** From one of `count` lanes to the next. On a short fan they squeeze: first as far apart as leaves the outer cards some way
 *  to go, then only as far as each has its name on its own lane. */
function gapOf(which: Which, station: number, count: number) {
  const phone = which === true, run = short(which, station), full = (phone ? 96 : 162) / Math.max(1, count - 1), most = Math.min(phone ? 22 : 32, full);
  if (run === undefined || count < 2) return most;
  return Math.max(Math.min(most, (run - 62) / (count - 1)), Math.min(BESIDE, full, (run - 34) / (count - 1)));
}

export function branch(which: Which, index: number, count: number) {
  const phone = which === true;
  const gap = gapOf(which, 1, count);
  const offset = (index - (count - 1) / 2) * gap, d = Math.abs(offset), own = fork(which, 1, offset);
  // A train's travel each side of the middle. The outer two start at their straight run's left end; an inner one a
  // little later, its ticket clear of the rail that forks away beside it.
  const outer = index === 0 || index === count - 1;
  const reach = own.half - (phone ? outer ? 22 : 29 : outer ? 26 : 32);
  // `half` (T823): the run each side of the middle for a train's time beside it, clear of the bends
  return { d: own.d, at: own.spot(own.middle), tight: short(which, 1) !== undefined, way: own.way, upright: own.upright, offset, span: Math.max(2, reach - d), inline: gap < BESIDE, half: own.half - d - BEND };
}

/** The least space between lanes that holds a chip, the name over it and the next lane's chip. Below it the name sits
 *  on its own lane, after the chip. */
const BESIDE = 17.5;
/** The most cards a station fans out: past it two rows of chips would meet. The rest are counted beside the fan. */
export const maxLanes = (phone: boolean) => phone ? 14 : 24;
/**
 * T815: a card's lane in Review, PR checks or Landing CI, `index` of `count` cards, forking and merging as Building's
 * branches do: its path, and where its chip rests, midway. Lanes closer than a chip's height put their chips in two rows.
 */
export function lane(which: Which, station: number, index: number, count: number) {
  const phone = which === true;
  const one = gapOf(which, station, count), tight = short(which, station) !== undefined, rows = !tight && one < CLOSEST;
  const gap = rows ? (phone ? 76 : 140) / (count - 1) : one; // two rows need a longer straight run
  const offset = (index - (count - 1) / 2) * gap;
  const inline = gap < BESIDE;
  // one card's is the line an empty station keeps; two or more have the same corners each, so a lane can ease to its next place
  const own = fork(which, station, offset, count > 1);
  const shift = rows ? index % 2 * 55 - 35 : inline ? -9 : 0; // the name after the chip counts in what's centred
  // `straight`: how much of the lane's straight run the chip's middle has on its shorter side
  // `room` (T823): the run after the chip's middle for its time, clear of the bends; none where chips rest in two rows
  const half = own.half - Math.abs(offset);
  return { d: own.d, at: own.spot(own.middle + shift), tight, way: own.way, upright: own.upright, offset, inline, straight: half - Math.abs(shift), room: rows ? 0 : half - shift - BEND };
}
/** T815: where "+3 more" goes for the cards a station has past its lanes: over the fan's middle, or right of one that runs
 *  up or down (Flow.tsx starts it there), left of it where the map ends. */
export function morePlace(which: Which, station: number): Point {
  const { fans, width } = layout(which), { a, b, across, upright } = fans[station]!, phone = which === true;
  return upright ? [across + (phone ? 54 : across > width - 140 ? -132 : 92), (a + b) / 2] : [(a + b) / 2, across - 92];
}
/** How far a lane's time ends before its straight run does: the next lane out comes in at 45° there. */
const BEND = 8;
/** T843: a lane says a card's time beside its chip, never its title or why it stopped: those are in its preview. How wide
 *  the time is with its space around it, in viewBox units, more of it where the lane has the `room`; 0 where it doesn't fit. */
export function timeWidth(time: string, room: number) {
  const least = time.length * 3 + 4;
  return !time || least > room ? 0 : Math.min(room, least + (time.endsWith('m') ? 5 : 2)); // an m is wider than the rest
}
/** A worker's name over its chip: how wide, in viewBox units. */
export const nameWidth = (who: string) => who.length * 3.4 + 2;

/**
 * T802: where a station's chips sit, in viewBox units, each 28×12 about its point: two rows of five (three on the
 * phone) by its label, the first `n` of them; below its node where its name is over it. Building's to Landing
 * CI's ride their lanes instead (T815). One viewBox for every zoom, so chips that don't meet here meet at no zoom.
 */
export function chipSpots(which: Which, station: number, n: number): Point[] {
  const phone = which === true, [, y, lx, ly, anchor] = layout(which).stops[station];
  const columns = phone ? 3 : 5;
  const left = anchor === 'start' ? 0 : -Math.min(columns, n) * (anchor === 'end' ? 32 : 16);
  const top = phone ? ly + 32 : ly < y - 40 ? y + 40 : ly + 42;
  return Array.from({ length: Math.min(n, columns * 2) }, (_, j): Point =>
    [lx + left + 16 + j % columns * 32, top + Math.floor(j / columns) * 15]);
}
/** Where Building's returns are listed: under its name, or under it where its name is over it. */
export function returnsPlace(which: Which): { at: Point; anchor: Anchor } {
  if (which === true) return { at: [157,291], anchor: 'start' };
  const [x, y, lx, ly, anchor] = layout(which).stops[1];
  return ly < y - 40 ? { at: [x, y + 58], anchor: 'middle' } : { at: [lx, ly + 55], anchor };
}
