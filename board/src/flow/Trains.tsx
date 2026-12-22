import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { duration } from '@levain/tokens';
import { bend, branch, chipSpots, lane, layout, maxLanes, nameWidth, rounded, timeWidth, type Point } from './layout';
import { elapsed, type Card, type stations } from './model';
import { Peek, useChipOpen } from './Peek';

export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

/** T815: who works on a card, over its chip, once zoomed in (flow.css). `at`: along the lane instead, from there on. */
function Who({ name, at }: { name?: string; at?: number }) {
  if (!name) return null;
  const width = nameWidth(name);
  return <g className="who" transform={`translate(${at === undefined ? 0 : at + width / 2} ${at === undefined ? -9 : 0})`}>
    {at !== undefined && <rect x={-width / 2} y="-4" width={width} height="8" />}
    <text textAnchor="middle" dy=".35em">{name}</text>
  </g>;
}

/** A card's chip on a line: its ID, and who works on it. */
function Face({ card, at }: { card: Card; at?: number }) {
  return <>
    <rect x="-15" y="-5.5" width="30" height="11" rx="2" />
    <text textAnchor="middle" dy=".35em">{card.id}</text>
    <Who name={card.who} at={at} />
  </>;
}

/** T823: a card's time beside its chip, from about 2.4 times the full map (flow.css), if `room` holds it. `x`: its near end. Its own
 *  part, not the chip's: unseen, it must not widen where the chip takes a hover or centres its preview. */
function Time({ text, room, x, before, onClick }: { text: string; room: number; x: number; before?: boolean; onClick?: (e: MouseEvent) => void }) {
  const width = timeWidth(text, room);
  if (!width) return null;
  return <g className="member" onClick={onClick} transform={`translate(${before ? x - width : x} 0)`}>
    <rect y="-5" width={width} height="10" />
    <text x={width / 2} textAnchor="middle" dy=".35em">{text}</text>
  </g>;
}

/** T815: a card at rest on its lane in Review, PR checks or Landing CI: a car on the full map, its chip zoomed in. */
export function LaneChip({ card, tone, phone, station, index, count, peek, opens }: {
  card: Card; tone: string; phone: boolean; station: number; index: number; count: number; peek: boolean; opens: boolean;
}) {
  const chip = useChipOpen();
  const { at: [x, y], inline, room } = lane(phone, station, index, count);
  const end = 16 + (inline && card.who ? nameWidth(card.who) : 0);
  return <g className="lane-chip" data-tone={tone} style={{ transform: `translate(${x}px,${y}px) rotate(${phone ? 90 : 0}deg)` }}>
    <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
    <Peek id={card.id} reason={card.reason} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket parked" data-chip={card.id} role="button"
      tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
      <Face card={card} at={inline ? 16 : undefined} />
    </g></Peek>
    <Time text={elapsed(card.age)} room={room - end} x={end} onClick={chip(card.id, opens).onClick} />
  </g>;
}
const named = (card: Card) => card.id + (card.who ? ', ' + card.who : '') + ': ' + card.title + (card.reason ? '. ' + card.reason : '');

// Each train owns its frame handle. Camera gestures never reset a trip, and
// board pushes adjust a destination without replaying the departure.
export function Train({ card, phone, index, count, instant, ready, peek, opens }: {
  card: Card; phone: boolean; index: number; count: number; instant: boolean; ready: boolean; peek: boolean; opens: boolean;
}) {
  const chip = useChipOpen();
  const path = useRef<SVGPathElement>(null), train = useRef<SVGGElement>(null);
  const line = branch(phone, index, count);
  const fraction = card.progress ?? 0;
  // its time beside the chip, on its roomier side; in tight lanes the name comes first there (T815)
  const backs = card.history?.backs.length ?? 0;
  const before = fraction > .5, near = before ? backs ? 32 : 16 : 16;
  const nameSpan = line.inline && card.who ? nameWidth(card.who) : 0;
  const room = line.half - near - nameSpan + (before ? 1 : -1) * line.span * (2 * fraction - 1);
  const trip = useRef({ backs: -1, start: 0, distance: 0, path: '' });
  useLayoutEffect(() => {
    const rail = path.current!, car = train.current!, length = rail.getTotalLength();
    const end = length / 2 + line.span * (2 * fraction - 1);
    if (!ready && !instant) {
      car.style.opacity = '0';
      const timer = window.setTimeout(() => {
        const p = rail.getPointAtLength(end);
        car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${phone ? 90 : 0})`);
        car.style.opacity = '1';
      }, duration.arrival);
      return () => clearTimeout(timer);
    }
    const prev = trip.current;
    const now = performance.now();
    if (ready && prev.backs !== backs) {
      prev.backs = backs;
      prev.start = now + index * duration.quick;
    }
    const reverse = duration.travel * 7.5;
    const depart = backs ? reverse + duration.travel * 2 : 0;
    const run = duration.shift * 5 + duration.travel * 4 * fraction;
    let frame = 0;
    const from = prev.path === line.d ? prev.distance : end;
    prev.path = line.d;
    const updating = now - prev.start >= depart + run;
    function draw(time: number) {
      // T833: one that travels here from another station is brought to its place, it doesn't set out again
      const brought = car.parentElement!.hasAttribute('data-arriving');
      if (brought) prev.start = -Infinity;
      const t = time - prev.start;
      const settle = instant || !ready || brought;
      const returning = !settle && backs > 0 && t < reverse;
      const progress = settle ? 1 : updating ? smooth((time-now)/duration.travel) : smooth((t-depart)/run);
      const d = returning ? length * (1-smooth(t/reverse)) : end * progress + (updating ? from * (1-progress) : 0);
      prev.distance = d;
      const p = rail.getPointAtLength(d), a = rail.getPointAtLength(d-1), b = rail.getPointAtLength(d+1);
      const angle = Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;
      car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${angle})`);
      car.classList.toggle('returning', returning);
      car.style.opacity = String(clamp((Math.min(d,length-d)-(phone ? 22 : 30))/15));
      if (progress < 1) frame = requestAnimationFrame(draw);
    }
    draw(now);
    return () => cancelAnimationFrame(frame);
  }, [line.d, line.span, index, fraction, phone, backs, instant, ready]);
  return <g className="train" data-tone={card.failed ? 'stop' : 'good'} data-progress={fraction}>
    <path ref={path} fill="none" d={line.d} />
    <g ref={train}>
      {!peek && <title>{card.id} · {card.member} · {elapsed(card.age)}{card.reason && ' · ' + card.reason}</title>}
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} reason={card.reason} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <Face card={card} at={line.inline ? before ? -near - nameSpan : near : undefined} />
      </g></Peek>
      <Time text={elapsed(card.age)} room={room} x={before ? -near - nameSpan : near + nameSpan} before={before} onClick={chip(card.id, opens).onClick} />
      {!!backs && <g transform={phone ? 'translate(-24 0) rotate(-90)' : 'translate(-24 0)'}>
        <circle r="7" fill="var(--stop)" /><text textAnchor="middle" dy=".35em" fontSize="9" fill="var(--ground)">{backs}</text>
      </g>}
    </g>
  </g>;
}

/** T833: how a card that changed station travels: about 1.8 s from one station to the next, stopping at each; a longer way
 *  in shorter hops, under 4 s with its fades. Cards that move at once set off a beat apart, the last within 2 s. */
const FADE = 200, HOP = duration.arrival * 3, LONGEST = 3700;
export const hopTime = (hops: number) => Math.min(HOP, LONGEST / hops);
export const beat = (cards: number) => Math.min(250, 2000 / Math.max(1, cards - 1));
/** `t` ms after it set off: the hop it is on, how far along it, and how much shows of the chip that leaves, the one that
 *  moves and the one that arrives, together never more than one. No hops (Reduce Motion): it fades out, then in. */
export function moment(t: number, hops: number) {
  const each = hops ? hopTime(hops) : FADE, travel = Math.max(1, hops) * each;
  const out = clamp(t / FADE), here = clamp((t - travel) / FADE);
  const hop = Math.min(Math.max(1, hops) - 1, Math.max(0, Math.floor(t / each)));
  return { hop, along: smooth(t / each - hop), leaving: 1 - out, moving: hops ? out - here : 0, here };
}

/** Where a card is: its station, its place there, and its chip's middle (none past the chips a station shows). */
type Place = { card: Card; station: number; index: number; tone: string; node: Point; spot?: Point; onLine: boolean; turn: number; name?: number };
type Stops = ReturnType<typeof stations>;
export function places(stops: Stops, phone: boolean) {
  const all = new Map<string, Place>(), nodes = layout(phone).stops;
  stops.forEach(({ cards, tone }, station) => {
    const shown = cards.filter(c => !c.plain), n = Math.min(shown.length, maxLanes(phone));
    const onLine = station >= 1 && station <= 4, spots = onLine ? [] : chipSpots(phone, station, shown.length);
    const [x, y] = nodes[station];
    shown.forEach((card, index) => {
      const at: Place = { card, station, index, tone, node: [x, y], spot: spots[index], onLine, turn: onLine && phone ? 90 : 0 };
      if (station === 1) {
        // as Train rests
        const line = branch(phone, index, shown.length), progress = card.progress ?? 0, along = line.span * (2 * progress - 1);
        const mx = (x + nodes[2][0]) / 2, my = (y + nodes[2][1]) / 2;
        at.spot = phone ? [mx + line.offset, my + along] : [mx + along, my + line.offset];
        at.tone = 'good';
        if (line.inline && card.who) at.name = progress > .5 ? -(card.history?.backs.length ? 32 : 16) - nameWidth(card.who) : 16;
      } else if (onLine && index < n) {
        const line = lane(phone, station, index, n);
        at.spot = line.at;
        if (line.inline) at.name = 16;
      }
      all.set(card.id, at);
    });
  });
  return all;
}
/** The lines drawn out of a station. */
function linesOf(phone: boolean, stops: Stops, station: number) {
  const count = stops[station].cards.length, n = Math.min(count, maxLanes(phone));
  if (station === 1) return Array.from({ length: Math.max(1, count) }, (_, j) => branch(phone, j, Math.max(1, count)).d);
  if (station >= 2 && station <= 4 && n) return Array.from({ length: n }, (_, j) => lane(phone, station, j, n).d);
  return [rounded(layout(phone).tracks[station]!, bend(phone))];
}
/** How far along a path the point nearest to `at` is. */
function nearest(path: SVGPathElement, [x, y]: Point) {
  const length = path.getTotalLength(), steps = 80;
  let best = 0, least = Infinity;
  for (let k = 0; k <= steps; k++) {
    const p = path.getPointAtLength(length * k / steps), far = Math.hypot(p.x - x, p.y - y);
    if (far < least - .01) { least = far; best = length * k / steps; }
  }
  return best;
}

/** `now`: where its moving chip is, once it has set off. `near`: zoomed in, where the chips beside a station show.
 *  `rolling`: it goes on from where an earlier trip had it, so no chip leaves. */
type Trip = { id: string; from: Place; to: number; start: number; hops: number; near: boolean; rolling?: boolean; now?: Place };
const seat = (place: Place, near: boolean) => place.spot && (place.onLine || near) ? place.spot : place.node;

/** One card on its way. Its arriving chip stays hidden until the moving one stops there (flow.css data-arriving). */
function Moving({ trip, place, stops, phone, done }: { trip: Trip; place: Place; stops: Stops; phone: boolean; done: () => void }) {
  const { id, from, to, hops, near } = trip;
  const layer = useRef<SVGGElement>(null), last = useRef<Point>(undefined);
  const start = seat(from, near), end = seat(place, near);
  // The line out of each station on its way, then the one it stops on. It leaves on the drawn one that was its own, or
  // the next to it, and passes a station on the middle one.
  const rides = !hops ? [] : Array.from({ length: hops }, (_, k) => {
    const lines = linesOf(phone, stops, from.station + k);
    const index = k ? lines.length - 1 >> 1 : Math.min(from.index, lines.length - 1);
    return { index, d: lines[index] };
  });
  if (hops && place.onLine && place.spot) rides.push({ index: place.index, d: linesOf(phone, stops, to)[place.index] });
  useLayoutEffect(() => {
    const g = layer.current!;
    const chip = [...g.ownerSVGElement!.querySelectorAll<SVGElement>('[data-chip]')].find(e => e.dataset.chip === id);
    const arriving = chip?.closest<SVGElement>('.lane-chip, .train') ?? chip;
    arriving?.setAttribute('data-arriving', '');
    const ghost = g.querySelector<SVGGElement>('.leaving'), car = g.querySelector<SVGGElement>('.moving');
    const legs = [...g.querySelectorAll('path')].map((path, k) => {
      const a = k ? 0 : nearest(path, start);
      return { path, a, size: (k === hops ? nearest(path, end) : path.getTotalLength()) - a };
    });
    /** On the rails, `u` of the way through a hop; the last goes on to where the card's chip rests. */
    function rail(hop: number, u: number) {
      const mine = hop === hops - 1 ? legs.slice(hop) : [legs[hop]];
      let left = u * mine.reduce((sum, l) => sum + l.size, 0), k = 0;
      while (k < mine.length - 1 && left > mine[k].size) left -= mine[k++].size;
      const { x, y } = mine[k].path.getPointAtLength(mine[k].a + left);
      return { leg: hop + k, x, y };
    }
    const stop = hops ? rail(hops - 1, 1) : undefined;
    function at(time: number) {
      const { hop, along } = moment(time - trip.start, hops), p = rail(hop, along);
      const off = hop === hops - 1 ? smooth(2 * along - 1) : 0; // from the line to a chip beside it
      return { ...p, x: p.x + (end[0] - stop!.x) * off, y: p.y + (end[1] - stop!.y) * off };
    }
    // Eases from where the card was to its line: from its old chip, and when a push moves the lines under it.
    const since = last.current ? performance.now() : trip.start, over = last.current ? FADE : hopTime(hops || 1) / 2;
    const was = last.current ?? start, first = hops ? at(since) : undefined;
    let frame = 0;
    function draw(time: number) {
      const m = moment(time - trip.start, hops), leaving = trip.rolling ? 0 : m.leaving;
      if (ghost) ghost.style.opacity = String(leaving);
      arriving?.style.setProperty('--arrive', String(m.here));
      if (car) {
        const p = at(time), slip = 1 - smooth((time - since) / over);
        const x = p.x + (was[0] - first!.x) * slip, y = p.y + (was[1] - first!.y) * slip;
        last.current = [x, y];
        car.setAttribute('transform', `translate(${x} ${y})`);
        car.style.opacity = String(trip.rolling ? 1 - m.here : m.moving);
        const turn = from.turn + (place.turn - from.turn) * (m.hop + m.along) / hops;
        car.style.setProperty('--turn', String(turn));
        if (time > trip.start || trip.rolling) trip.now = { ...place, station: from.station + p.leg, index: rides[p.leg].index, spot: [x, y], onLine: true, turn };
      }
      if (m.here < 1) frame = requestAnimationFrame(draw);
      else done();
    }
    draw(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      arriving?.removeAttribute('data-arriving');
      arriving?.style.removeProperty('--arrive');
    };
  }, [rides.map(r => r.d).join(), String(end)]);
  return <g ref={layer}>
    {rides.map((r, k) => <path key={k} fill="none" d={r.d} />)}
    {!trip.rolling && from.spot && <g className="leaving" data-leaving={id} data-tone={from.tone} transform={`translate(${from.spot}) rotate(${from.turn})`}>
      {from.onLine && <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />}
      <g className="ticket"><Face card={from.card} at={from.name} /></g>
    </g>}
    {!!hops && <g className="moving" data-moving={id} data-tone={place.tone}><g className="ticket"><Face card={place.card} at={place.name} /></g></g>}
  </g>;
}

// Travel between observed stations only. Never infer a deployment or an
// unobserved return from a missing card. Building handles its own returns.
// A trip outlives the pushes that come while it runs: only its own card's next move changes it (T833).
export function Transfers({ stops, phone, still, reduced }: { stops: Stops; phone: boolean; still: boolean; reduced: boolean }) {
  const layer = useRef<SVGGElement>(null);
  const now = places(stops, phone);
  const previous = useRef(now);
  const [trips, setTrips] = useState<Trip[]>([]);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = now;
    if (still) { if (trips.length) setTrips([]); return; }
    const going = trips.filter(t => now.get(t.id)?.station === t.to);
    const moved = [...now.values()].filter(p => p.station > (before.get(p.card.id)?.station ?? Infinity));
    if (!moved.length && going.length === trips.length) return;
    const at = performance.now(), gap = beat(moved.length);
    const near = +layer.current!.ownerSVGElement!.style.getPropertyValue('--items') > .5;
    setTrips([...going, ...moved.map(({ card: { id }, station: to }, k): Trip => {
      const old = trips.find(t => t.id === id), hops = (from: Place) => reduced ? 0 : to - from.station;
      // it moves again on its way: on from where it is, to its new station; not set off yet, straight there
      if (old?.now) return { id, from: old.now, to, start: at, hops: hops(old.now), near, rolling: true };
      if (old) return { ...old, to, hops: hops(old.from) };
      const from = before.get(id)!;
      return { id, from, to, start: at + k * gap, hops: hops(from), near };
    })]);
  });
  return <g ref={layer} className="flow-transfers" aria-hidden="true">
    {trips.map(t => now.get(t.id)?.station === t.to && <Moving key={`${t.id} ${t.to} ${t.start}`} trip={t} place={now.get(t.id)!}
      stops={stops} phone={phone} done={() => setTrips(all => all.filter(x => x !== t))} />)}
  </g>;
}
