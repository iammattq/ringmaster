import { useContext, useId, useLayoutEffect, useReducer, useRef, useState, type MouseEvent } from 'react';
import { duration } from '@levain/tokens';
import { bend, branch, chipSpots, lane, layout, maxLanes, nameWidth, rounded, timeWidth, type Point } from './layout';
import { chipsOf, elapsed, overdue, placeAt, type Card, type stations } from './model';
import { CardsContext, Peek } from './Peek';

export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

/** T827: the least a card on a lane takes a tap in, px: a car on the phone's whole map is 24 by 14. */
const REACH = 32;
/** A card's chip on the map: its box is its car's too. */
export const chipOf = (map: Element, id: string) => [...map.querySelectorAll('[data-chip]')].find(c => c.getAttribute('data-chip') === id);
/** T827: the card on a lane at a point of the window, car or chip, by its box grown to REACH: the nearest one, as the
 *  phone's lanes are closer than that. None that has faded off the map, is out of sight at its lane's end or is still on
 *  its way there (T833). */
export function cardAt(map: Element, x: number, y: number) {
  let nearest: { id: string; gap: number; middle: number } | undefined;
  for (const chip of map.querySelectorAll('.car ~ [data-chip]')) {
    const host = chip.parentElement as unknown as SVGGElement, box = chip.querySelector('rect')!.getBoundingClientRect();
    if (!box.width || chip.closest('.lane-chip, .train')!.matches('[data-off], [data-arriving]') || host.style.opacity === '0') continue;
    const dx = Math.abs(x - (box.left + box.right) / 2), dy = Math.abs(y - (box.top + box.bottom) / 2);
    if (dx > Math.max(box.width, REACH) / 2 || dy > Math.max(box.height, REACH) / 2) continue;
    const gap = Math.hypot(Math.max(0, dx - box.width / 2), Math.max(0, dy - box.height / 2)), middle = Math.hypot(dx, dy);
    if (!nearest || gap < nearest.gap || gap === nearest.gap && middle < nearest.middle) nearest = { id: chip.getAttribute('data-chip')!, gap, middle };
  }
  return nearest?.id;
}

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

/** Its time takes the overdue tone (T834); a failed card's counts from its stop, and its lane and chip are red already (T836). */
const late = (card: Card) => !card.failed && !!card.ride && overdue(card.ride, Date.now());
/** T823: a card's time beside its chip, from about 2.4 times the full map (flow.css), if `room` holds it. `x`: its near end. Its own
 *  part, not the chip's: unseen, it must not widen where the chip takes a hover or centres its preview. */
function Time({ card, room, x, before, onClick }: { card: Card; room: number; x: number; before?: boolean; onClick?: (e: MouseEvent) => void }) {
  const text = elapsed(card.age), width = timeWidth(text, room);
  if (!width) return null;
  return <g className="member" onClick={onClick} transform={`translate(${before ? x - width : x} 0)`}>
    <rect y="-5" width={width} height="10" />
    <text x={width / 2} textAnchor="middle" dy=".35em" data-overdue={late(card) || undefined}>{text}</text>
  </g>;
}

/**
 * T834: the run a card moves along on its lane, Building to Landing CI: its middle, how far a chip goes each side of it
 * clear of the bends, which way it travels on the screen, and `half`, the run each side for its time. Chips resting in
 * two rows (ten or more on the phone, over fifteen on a computer) have no run: they stay in their rows.
 */
function track(phone: boolean, station: number, index: number, count: number) {
  if (station === 1) {
    const { offset, span, inline, half } = branch(phone, index, count), [a, b] = layout(phone).stops.slice(1);
    const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { middle: (phone ? [x + offset, y] : [x, y + offset]) as Point, span, inline, half, way: 1 };
  }
  const own = lane(phone, station, index, count), only = lane(phone, station, 0, 1), across = phone ? 0 : 1;
  if (!own.room) return { middle: own.at, span: 0, inline: own.inline, half: 0, way: 1 };
  const middle: Point = [...only.at], off = Math.abs(own.at[across] - only.at[across]);
  middle[across] = own.at[across];
  // the same clearance as Building's trains have
  return { middle, span: Math.max(2, only.straight - off - (phone ? 22 : 26)), inline: own.inline, half: only.room - off,
    way: !phone && station === 4 ? -1 : 1 };
}
/** A card's place on its run now: how far its chip is from the middle, to the right or down; its name and time go on
 *  its roomier side, `x` and on (`before`: back from `x`), in `room` units. */
function seatOf(run: ReturnType<typeof track>, card: Card, now = Date.now()) {
  const along = run.span * (2 * (card.ride ? placeAt(card.ride, now) : 0) - 1), at = run.way * along;
  const before = at > 0, near = before && card.history?.backs.length ? 32 : 16;
  const nameSpan = run.inline && card.who ? nameWidth(card.who) : 0;
  return { along, at, before, room: Math.max(0, run.half + Math.abs(at) - near - nameSpan),
    x: before ? -near - nameSpan : near + nameSpan, name: run.inline ? before ? -near - nameSpan : near : undefined };
}

/** Draws at each frame until `draw` is done easing, then about ten times a second: a card's own way takes minutes. */
function keep(draw: (time: number) => boolean) {
  let frame = 0, timer = 0;
  const step = (time: number) => {
    if (draw(time)) frame = requestAnimationFrame(step);
    else timer = window.setInterval(() => draw(performance.now()), 100);
  };
  step(performance.now());
  return () => { cancelAnimationFrame(frame); clearInterval(timer); };
}
/** A chip's own render as it glides: when its time changes sides, gets more or less room or turns overdue. */
function useLooks(card: Card, run: ReturnType<typeof track>) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const looks = () => {
    const { before, room } = seatOf(run, card);
    return [before, Math.round(timeWidth(elapsed(card.age), room)), late(card)].join();
  };
  const shown = looks(), latest = useRef({ looks, shown });
  useLayoutEffect(() => { latest.current = { looks, shown }; });
  return () => { if (latest.current.looks() !== latest.current.shown) again(); };
}

/** T815: a card on its lane in Review, PR checks or Landing CI: a car on the full map, its chip zoomed in. The lane's
 *  place is its own; T834: along it the card glides by the time it's been there. */
export function LaneChip({ card, tone, phone, station, index, count, instant, peek, opens }: {
  card: Card; tone: string; phone: boolean; station: number; index: number; count: number; instant: boolean; peek: boolean; opens: boolean;
}) {
  const { chip } = useContext(CardsContext);
  const run = track(phone, station, index, count), { x, before, room, name } = seatOf(run, card);
  const car = useRef<SVGGElement>(null), last = useRef<number>(undefined);
  const look = useLooks(card, run);
  useLayoutEffect(() => {
    const start = performance.now(), from = last.current;
    function glide(time: number) {
      const end = seatOf(run, card).at, k = instant || from === undefined ? 1 : smooth((time - start) / duration.travel);
      const at = k < 1 ? from! + (end - from!) * k : end;
      if (last.current === undefined || Math.abs(at - last.current) > .05) car.current!.setAttribute('transform', `translate(${last.current = at} 0)`);
      look();
      return k < 1;
    }
    if (instant) { glide(start); return; }
    return keep(glide);
  });
  return <g className="lane-chip" data-tone={tone} style={{ transform: `translate(${run.middle[0]}px,${run.middle[1]}px) rotate(${phone ? 90 : 0}deg)` }}>
    <g ref={car}>
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} reason={card.reason} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket parked" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <Face card={card} at={name} />
      </g></Peek>
      <Time card={card} room={room} x={x} before={before} onClick={chip(card.id, opens).onClick} />
    </g>
  </g>;
}
export const named = (card: Card) => card.id + (card.who ? ', ' + card.who : '') + ': ' + card.title + (card.reason ? '. ' + card.reason : '');

// Each train owns its frame handle. Camera gestures never reset a trip, and
// board pushes adjust a destination without replaying the departure.
export function Train({ card, phone, index, count, instant, ready, peek, opens }: {
  card: Card; phone: boolean; index: number; count: number; instant: boolean; ready: boolean; peek: boolean; opens: boolean;
}) {
  const { chip } = useContext(CardsContext);
  const path = useRef<SVGPathElement>(null), train = useRef<SVGGElement>(null);
  const line = branch(phone, index, count), run = track(phone, 1, index, count);
  const { along, x, before, room, name } = seatOf(run, card), { since, usual, step } = card.ride ?? {};
  const backs = card.history?.backs.length ?? 0;
  const look = useLooks(card, run);
  const trip = useRef({ backs: -1, start: 0, distance: 0, path: '' });
  useLayoutEffect(() => {
    const rail = path.current!, car = train.current!, length = rail.getTotalLength();
    // T834: its end moves on with time; each frame reads it
    const endNow = () => length / 2 + seatOf(run, card).along, fraction = card.ride ? placeAt(card.ride, Date.now()) : 0;
    if (!ready && !instant) {
      car.style.opacity = '0';
      const timer = window.setTimeout(() => {
        const p = rail.getPointAtLength(endNow());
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
    const ride = duration.shift * 5 + duration.travel * 4 * fraction;
    let drawn = NaN;
    const from = prev.path === line.d ? prev.distance : endNow();
    prev.path = line.d;
    const updating = now - prev.start >= depart + ride;
    function draw(time: number) {
      // T833: one that travels here from another station is brought to its place, it doesn't set out again
      const brought = car.parentElement!.hasAttribute('data-arriving');
      if (brought) prev.start = -Infinity;
      const t = time - prev.start;
      const settle = instant || !ready || brought;
      const returning = !settle && backs > 0 && t < reverse;
      const progress = settle ? 1 : updating ? smooth((time-now)/duration.travel) : smooth((t-depart)/ride);
      const d = returning ? length * (1-smooth(t/reverse)) : endNow() * progress + (updating ? from * (1-progress) : 0);
      look();
      if (progress === 1 && Math.abs(d - drawn) < .05) return false;
      prev.distance = drawn = d;
      const p = rail.getPointAtLength(d), a = rail.getPointAtLength(d-1), b = rail.getPointAtLength(d+1);
      const angle = Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;
      car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${angle})`);
      car.classList.toggle('returning', returning);
      car.style.opacity = String(clamp((Math.min(d,length-d)-(phone ? 22 : 30))/15));
      return progress < 1;
    }
    if (instant) { draw(now); return; }
    return keep(draw);
    // one that only gets placed is placed at each render
  }, [line.d, line.span, index, since, usual, step, phone, backs, instant, ready, instant && along]);
  return <g className="train" data-tone={card.failed ? 'stop' : 'good'} data-progress={card.ride ? placeAt(card.ride, Date.now()) : 0}>
    <path ref={path} fill="none" d={line.d} />
    <g ref={train}>
      {!peek && <title>{card.id} · {card.member} · {elapsed(card.age)}{card.reason && ' · ' + card.reason}</title>}
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} reason={card.reason} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <Face card={card} at={name} />
      </g></Peek>
      <Time card={card} room={room} x={x} before={before} onClick={chip(card.id, opens).onClick} />
      {!!backs && <g transform={phone ? 'translate(-24 0) rotate(-90)' : 'translate(-24 0)'}>
        <circle r="7" fill="var(--stop)" /><text textAnchor="middle" dy=".35em" fontSize="7.9" fill="var(--ground)">{backs}</text>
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
    const shown = chipsOf(cards, station), n = Math.min(shown.length, maxLanes(phone));
    const onLine = station >= 1 && station <= 4, spots = onLine ? [] : chipSpots(phone, station, shown.length);
    const [x, y] = nodes[station];
    shown.forEach((card, index) => {
      // T834: on a lane it moves on by itself: where it is when asked
      const run = onLine && (station === 1 || index < n) ? track(phone, station, index, station === 1 ? shown.length : n) : undefined;
      const at: Place = { card, station, index, tone: station === 1 ? 'good' : tone, node: [x, y], onLine, turn: onLine && phone ? 90 : 0,
        name: run && seatOf(run, card).name,
        get spot(): Point | undefined {
          if (!run) return spots[index];
          const [mx, my] = run.middle, { at } = seatOf(run, card);
          return phone ? [mx, my + at] : [mx + at, my];
        } };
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
      const from = { ...before.get(id)! }; // where it is now
      return { id, from, to, start: at + k * gap, hops: hops(from), near };
    })]);
  });
  return <g ref={layer} className="flow-transfers" aria-hidden="true">
    {trips.map(t => now.get(t.id)?.station === t.to && <Moving key={`${t.id} ${t.to} ${t.start}`} trip={t} place={now.get(t.id)!}
      stops={stops} phone={phone} done={() => setTrips(all => all.filter(x => x !== t))} />)}
  </g>;
}

/** T847: from a held card to one it waits on, round the stations' names. On a computer it goes under Building, Review and
 *  PR checks, each at the height that clears the names; on the phone every station is on one line, so it swings out to the
 *  left of the lanes. `near`: how far zoomed in to Queued's chips it is, where it first runs along its chip's own `row`. */
const DIPS = [0, 440, 580, 500, 400];
type Row = { way: number; high: number; end: number };
export function waitPath(phone: boolean, [x, y]: Point, [tx, ty]: Point, to: number, near = 0, row?: Row) {
  const mix = (far: number, close: number) => far + (close - far) * near;
  let start = `M${x} ${y}`, out = phone ? (80 - tx) / 3 : x + 160, down = phone ? y + (ty - y) / 3 : y + 120, swing = (80 - x) / 3;
  if (near && row) {
    const edge = mix(y, y + 6 * row.way), beside = mix(y, y + (6 + row.high) * row.way), end = mix(x, row.end);
    start = `M${x} ${edge} Q${x} ${beside} ${x + Math.sign(row.end - x) * 4 * near} ${beside} H${end}`;
    out = mix(out, end + (phone ? -10 : 90)); // the phone's turns down before Queued's small name
    swing = mix(swing, 10);
    down = mix(down, beside);
  }
  const [bx, by] = phone ? [swing, ty - (ty - y) / 3] : [tx, DIPS[to]];
  return `${start} C${out} ${down} ${bx} ${by} ${tx} ${ty}`;
}
/** Beside its row, a line passes no other chip: over the first row or under the second (`way`), each chip's at its own
 *  height, the farthest from the way out highest, and past all the chips (`end`) before it turns off to its station. */
export function rowOf(phone: boolean, spot: Point, spots: Point[]): Row {
  const side = phone ? -1 : 1, passed = spots.filter(([x, y]) => y === spot[1] && (x - spot[0]) * side > 0).length;
  return { way: wayOf(phone, spot), high: phone ? 1 + passed : 1.5 + passed * 1.3, end: side * Math.max(...spots.map(([x]) => x * side)) + side * 16 };
}
/** Up or down from one of Queued's chips: away from its other row. */
const wayOf = (phone: boolean, spot?: Point) => spot && spot[1] > chipSpots(phone, 0, 1)[0][1] ? 1 : -1;
/** T847: between two of Queued's chips, from edge to edge: an arc just over the first row or just under the second, and
 *  from one row to the other through the gap between them. */
export function waitArc(phone: boolean, [x, y]: Point, [tx, ty]: Point) {
  if (y !== ty) { const way = Math.sign(ty - y) * 6; return `M${x} ${y + way} L${tx} ${ty - way}`; }
  const way = wayOf(phone, [x, y]), edge = y + 6 * way;
  return `M${x} ${edge} Q${(x + tx) / 2} ${edge + 10 * way} ${tx} ${edge}`;
}

/** T847: a thin dashed line from each held card to every card it waits on that hasn't landed. Under the cards and the
 *  stations, cut where it would cross a station's name or caption, and never a click's. Its ends are read from the drawn
 *  chips, so it goes where they go; a card with no chip on the map (Queued's on the full map, one past its station's
 *  chips) is at its station. Between two queued cards there's a line only while their chips show. */
export function WaitLines({ stops, phone, visible }: { stops: Stops; phone: boolean; visible: boolean }) {
  const layer = useRef<SVGGElement>(null), mask = useId(), { width, height } = layout(phone), all = places(stops, phone);
  const lines = [...all.values()].flatMap(from => (from.card.waitsOn ?? []).flatMap(id => {
    const to = all.get(id);
    return to && to !== from && to.station <= 4 ? [{ key: from.card.id + ' ' + id, from, to }] : [];
  }));
  const spots = [...all.values()].flatMap(p => p.station || !p.spot ? [] : [p.spot]);
  useLayoutEffect(() => {
    if (!visible || !lines.length) return;
    const g = layer.current!, map = g.ownerSVGElement!, paths = [...g.querySelectorAll<SVGPathElement>('[data-waits]')];
    const gaps = g.querySelector<SVGPathElement>('[data-gaps]')!, round = (n: number) => Math.round(n * 10) / 10;
    const labels = [...map.querySelectorAll<SVGGraphicsElement>('.station-label > text, .compact')];
    let frame = 0, timer = 0;
    type Screen = { a: number; e: number; f: number } | null | undefined;
    /** A point of the window on the map, which only slides and scales. */
    const on = ({ a, e, f }: NonNullable<Screen>, x: number, y: number): Point => [(x - e) / a, (y - f) / a];
    function end(place: Place, near: number, screen: Screen): Point {
      const id = place.card.id;
      const chip = map.querySelector(`[data-moving="${id}"] rect`) ?? map.querySelector(`[data-chip="${id}"] > rect`);
      // a train not set out yet (Train's `ready`) has no place of its own
      if (!chip || !near || chip.closest('.train > g:not([transform])')) return place.node;
      const box = chip.getBoundingClientRect(), [nx, ny] = place.node;
      const [x, y] = screen ? on(screen, (box.left + box.right) / 2, (box.top + box.bottom) / 2) : place.spot!;
      return [round(nx + (x - nx) * near), round(ny + (y - ny) * near)];
    }
    /** The box of each name and caption you see, a little larger. */
    function cuts(screen: Screen) {
      if (!screen) return '';
      return labels.filter(e => +getComputedStyle(e.closest('.station-label') ?? e).opacity > 0).map(e => {
        const box = e.getBoundingClientRect(), [left, top] = on(screen, box.left, box.top), [right, bottom] = on(screen, box.right, box.bottom);
        return box.width ? `M${round(left - 4)} ${round(top - 1)}H${round(right + 4)}V${round(bottom + 1)}H${round(left - 4)}Z` : '';
      }).join('');
    }
    // at each frame while an end moves, else ten times a second, as the cards' own way is drawn (keep)
    function draw() {
      const screen = (g.parentNode as SVGGElement).getScreenCTM?.(), items = +map.style.getPropertyValue('--items') || 0;
      let moved = false;
      const set = (path: SVGPathElement, d: string) => { if (path.getAttribute('d') !== d) { path.setAttribute('d', d); moved = true; } };
      lines.forEach(({ from, to }, k) => {
        paths[k].style.opacity = to.station ? '' : String(items); // a queued blocker's line stays when it starts
        if (to.station) {
          const at = (place: Place) => end(place, place.onLine ? 1 : items, screen);
          return set(paths[k], waitPath(phone, at(from), at(to), to.station, from.spot ? items : 0, from.spot && rowOf(phone, from.spot, spots)));
        }
        set(paths[k], items && from.spot && to.spot ? waitArc(phone, from.spot, to.spot) : '');
      });
      set(gaps, cuts(screen));
      if (moved) frame = requestAnimationFrame(draw);
      else timer = window.setTimeout(draw, 100);
    }
    draw();
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  });
  return <g ref={layer} className="flow-waits" data-tone="stop" aria-hidden="true">
    <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
      <rect width={width} height={height} fill="white" /><path data-gaps="" fill="black" />
    </mask>
    <g mask={`url(#${mask})`}>{lines.map(({ key }) => <path key={key} data-waits={key} />)}</g>
  </g>;
}
