// T783 r7. Coordinates stay in SVG user units at every camera scale.
export type Point = [number, number];
type Stop = [number, number, number, number, 'start' | 'middle' | 'end'];
/** `pm` (T808): the PM's own stop, off the line beside its start (above Queued on a computer, at the end of Queued's
 *  row on the phone), clear of the rails and Queued's chips; drawn as a station, not on a track. */
type Layout = { width: number; height: number; stops: Stop[]; tracks: (Point[] | null)[]; pm: Stop };
/** T815: the straight stretch of a station's outgoing line its cards fan out on, from `a` to `b` along the line and at
 *  `across`, with the line's points before and after it. Building's own is `branch`. */
type Fan = { before: Point[]; a: number; b: number; across: number; after: Point[] };
const ys = [52,184,454,694,934,1174,1288,1402,1516];
const fans: Record<'desktop' | 'phone', Partial<Record<number, Fan>>> = {
  desktop: {
    2: { before: [[688,152]], a: 728, b: 1016, across: 152, after: [[1056,152]] },
    3: { before: [[1056,152]], a: 1096, b: 1340, across: 152, after: [[1360,152],[1464,256],[1464,344]] },
    4: { before: [[1464,344],[1464,384],[1360,488]], a: 1340, b: 1056, across: 488, after: [[1000,488]] },
  },
  phone: Object.fromEntries([2,3,4].map(i => [i, { before: [[86,ys[i]]], a: ys[i] + 32, b: ys[i+1] - 32, across: 86, after: [[86,ys[i+1]]] }])),
};
const whole = (fan?: Fan) => [...fan!.before, ...fan!.after];
const desktop: Layout = {
  width: 1560, height: 620,
  stops: [
    [104,312,104,365,'middle'], [320,152,320,220,'middle'],
    [688,152,688,220,'middle'], [1056,152,1056,78,'middle'],
    [1464,344,1414,329,'end'], [1000,488,1000,544,'middle'],
    [620,376,620,310,'middle'], [360,488,360,544,'middle'],
    [104,488,104,544,'middle'],
  ],
  tracks: [
    [[104,312],[104,280],[232,152],[320,152]], null, whole(fans.desktop[2]), whole(fans.desktop[3]), whole(fans.desktop[4]),
    [[1000,488],[850,488],[738,376],[620,376]],
    [[620,376],[530,376],[418,488],[360,488]],
    [[360,488],[104,488]],
  ],
  pm: [104,120,104,173,'middle'],
};
const mobile: Layout = {
  width: 390, height: ys.at(-1)! + 66,
  stops: ys.map(y => [86,y,157,y-4,'start']),
  tracks: ys.slice(1).map((y,i) => i === 1 ? null : [[86,ys[i]],[86,y]]),
  pm: [346,52,346,92,'middle'],
};
export const layout = (phone: boolean) => phone ? mobile : desktop;

/** T824: Prod's node holds its version's number, so it widens with it: a ring for one character, a capsule for "v0.56.0". */
export const nodeWidth = (phone: boolean, count: string) => Math.max(phone ? 30 : 42, count.length * (phone ? 7 : 8.5) + (phone ? 14 : 22));

/** How round a line's own bends are; a fan's forks are tighter. */
export const bend = (phone: boolean) => phone ? 14 : 28;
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

export function branch(phone: boolean, index: number, count: number) {
  const gap = Math.min(phone ? 22 : 32, (phone ? 96 : 162) / Math.max(1, count - 1));
  const offset = (index - (count - 1) / 2) * gap, d = Math.abs(offset);
  const points: Point[] = phone ?
    [[86,184],[86,216],[86+offset,216+d],[86+offset,422-d],[86,422],[86,454]] :
    [[320,152],[376,152],[376+d,152+offset],[632-d,152+offset],[632,152],[688,152]];
  // A train's travel each side of the middle. The outer two start at their straight run's left end; an inner one a
  // little later, its ticket clear of the rail that forks away beside it.
  const outer = index === 0 || index === count - 1;
  const reach = phone ? outer ? 81 : 74 : outer ? 102 : 96;
  // `half` (T823): the run each side of the middle for a train's details beside it, clear of the bends
  return { d: rounded(points, phone ? 9 : 14), offset, span: Math.max(2, reach - d), inline: gap < BESIDE, half: (phone ? 103 : 128) - d - BEND };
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
export function lane(phone: boolean, station: number, index: number, count: number) {
  const { before, a, b, across, after } = fans[phone ? 'phone' : 'desktop'][station]!;
  const pitch = (spread: number) => Math.min(phone ? 22 : 32, spread / Math.max(1, count - 1));
  const one = pitch(phone ? 96 : 162), rows = one < 11.5;
  const gap = rows ? pitch(phone ? 76 : 140) : one; // two rows need a longer straight run
  const offset = (index - (count - 1) / 2) * gap, d = Math.abs(offset), way = Math.sign(b - a);
  const inline = gap < BESIDE;
  const spot = (along: number, over: number): Point => phone ? [across + over, along] : [along, across + over];
  // one card's is the line an empty station keeps; two or more have the same corners each, so a lane can ease to its next place
  const points = count > 1 ? [...before, spot(a,0), spot(a + way * d, offset), spot(b - way * d, offset), spot(b,0), ...after] : [...before, ...after];
  const fork = (i: number) => count > 1 && i >= before.length && i < before.length + 4;
  const shift = rows ? index % 2 * 55 - 35 : inline ? -9 : 0; // the name after the chip counts in what's centred
  // `straight`: how much of the lane's straight run the chip's middle has on its shorter side
  // `room` (T823): the run after the chip's middle for its details, clear of the bends; none where chips rest in two rows
  const half = Math.abs(b - a) / 2 - d;
  return { d: rounded(points, i => fork(i) ? phone ? 9 : 14 : bend(phone)), at: spot((a + b) / 2 + shift, offset), inline, straight: half - Math.abs(shift), room: rows ? 0 : half - shift - BEND };
}
/** T815: where "+3 more" goes for the cards a station has past its lanes: over the fan's middle, on the phone to its right. */
export function morePlace(phone: boolean, station: number): Point {
  const { a, b, across } = fans[phone ? 'phone' : 'desktop'][station]!;
  return phone ? [140, (a + b) / 2] : [(a + b) / 2, across - 92];
}
/** How far a lane's details end before its straight run does: the next lane out comes in at 45° there. */
const BEND = 8;
/** T823: a card's details beside its chip, its time there and its title, cut to `room` units; the time alone where the
 *  title has no room for a few letters. */
export function details(age: string, title: string, room: number) {
  const fits = Math.floor((room - 4) / LETTER), left = fits - (age ? age.length + 3 : 0);
  if (!title || left < Math.min(8, title.length)) return age.length <= fits ? age : '';
  return (age && age + ' · ') + (title.length <= left ? title : title.slice(0, left - 1).trimEnd() + '…');
}
const LETTER = 3;
export const detailsWidth = (text: string) => text.length * LETTER + 4;
/** A worker's name over its chip: how wide, in viewBox units. */
export const nameWidth = (who: string) => who.length * 3.4 + 2;

/**
 * T802: where a station's chips sit, in viewBox units, each 28×12 about its point: two rows of five (three on the
 * phone) by its label, the first `n` of them. Release's sit below its node, clear of Review's. Building's to Landing
 * CI's ride their lanes instead (T815). One viewBox for every zoom, so chips that don't meet here meet at no zoom.
 */
export function chipSpots(phone: boolean, station: number, n: number): Point[] {
  const [, y, lx, ly, anchor] = layout(phone).stops[station];
  const columns = phone ? 3 : 5;
  const left = anchor === 'start' ? 0 : -Math.min(columns, n) * (anchor === 'end' ? 32 : 16);
  const top = phone ? ly + 32 : station === 6 ? y + 40 : ly + 42;
  return Array.from({ length: Math.min(n, columns * 2) }, (_, j): Point =>
    [lx + left + 16 + j % columns * 32, top + Math.floor(j / columns) * 15]);
}
