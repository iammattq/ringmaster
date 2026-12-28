import { useContext, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { duration } from '@levain/tokens';
import { useMap } from './Arrange';
import { bend, branch, chipSpots, isPhone, lane, layout, nameWidth, past, rounded, shownOn, timeWidth, type Point, type Which } from './layout';
import { chipsOf, elapsed, overdue, placeAt, seated, type Card, type stations } from './model';
import { CardsContext, Peek } from './Peek';
import { asides, waitPath, waitRoute } from './waits';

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
    // the group its lane or line places, over the surge's (T1091)
    const host = chip.closest('.lane-chip > g, .train > g') as SVGGElement, box = chip.querySelector('rect')!.getBoundingClientRect();
    if (!box.width || chip.closest('.lane-chip, .train')!.matches('[data-off], [data-arriving]') || host.style.opacity === '0') continue;
    const dx = Math.abs(x - (box.left + box.right) / 2), dy = Math.abs(y - (box.top + box.bottom) / 2);
    if (dx > Math.max(box.width, REACH) / 2 || dy > Math.max(box.height, REACH) / 2) continue;
    const gap = Math.hypot(Math.max(0, dx - box.width / 2), Math.max(0, dy - box.height / 2)), middle = Math.hypot(dx, dy);
    if (!nearest || gap < nearest.gap || gap === nearest.gap && middle < nearest.middle) nearest = { id: chip.getAttribute('data-chip')!, gap, middle };
  }
  return nearest?.id;
}

/** T815: who works on a card, over its chip, once zoomed in (flow.css), and T942: the step it's at, `lean` along from the
 *  chip's middle. `at`: the name along the lane instead, from there on, where there's no room for its step. */
function Who({ name, steps, at, lean = 0 }: { name?: string; steps?: string; at?: number; lean?: number }) {
  const over = at === undefined, words = over ? overChip(name, steps) : name;
  if (!words) return null;
  const width = nameWidth(words);
  return <g className="who" transform={`translate(${over ? lean : at + width / 2} ${over ? -9 : 0})`}>
    {!over && <rect x={-width / 2} y="-4" width={width} height="8" />}
    <text textAnchor="middle" dy=".35em">{words}</text>
  </g>;
}
const overChip = (name?: string, steps?: string) => [name, steps].filter(Boolean).join(' · ');

/** A card's chip on a line: its ID, who works on it and its step. */
function Face({ card, at, nameless, lean }: { card: Card; at?: number; nameless?: boolean; lean?: number }) {
  return <>
    <rect x="-15" y="-5.5" width="30" height="11" rx="2" />
    <text textAnchor="middle" dy=".35em">{card.id}</text>
    <Who name={nameless ? undefined : card.who} steps={card.steps} at={at} lean={lean} />
  </>;
}

/** How many times its stage's usual time a card may take: an outside builder's half as long again (T834). */
const allowed = (card: Card) => card.outsider ? 1.5 : 1;
/** Past that; never a failed card (T836) or one in Review that an outside session has (T852). */
const late = (card: Card) => !card.failed && !card.outside && !!card.ride && overdue(card.ride, Date.now(), allowed(card));
/** T942: a card's own colour, car and chip at every zoom: red once it has stopped or its line has (a paused landing), yellow
 *  over its usual time, else green, whatever the other cards at its station make its `line`. An outside builder's is its line's,
 *  as before T942: only its time says it is late. */
const toneOf = (card: Card, line: string) => card.failed || line === 'stop' ? 'stop' : card.outsider ? line : late(card) ? 'late' : 'good';
/** Its chip is filled yellow (flow.css). */
const filled = (card: Card, tone: string) => (tone === 'late' && !card.outsider) || undefined;
/** T823: a card's time beside its chip, from about 2.4 times the full map (flow.css), if `room` holds it. `x`: its near end. Its own
 *  part, not the chip's: unseen, it must not widen where the chip takes a hover or centres its preview. */
function Time({ card, tone, room, x, before, onClick }: { card: Card; tone: string; room: number; x: number; before?: boolean; onClick?: (e: MouseEvent) => void }) {
  const text = elapsed(card.age), width = timeWidth(text, room);
  if (!width) return null;
  return <g className="member" onClick={onClick} transform={`translate(${before ? x - width : x} 0)`}>
    <rect y="-5" width={width} height="10" />
    <text x={width / 2} textAnchor="middle" dy=".35em" data-overdue={(tone !== 'stop' && late(card)) || undefined}>{text}</text>
  </g>;
}

/**
 * T834: the run a card moves along on its lane, Building to Landing CI: its middle, how far a chip goes each side of it
 * clear of the bends, which way it travels on the screen (`way`, 1 to the right or down; `upright`, up or down), and
 * `half`, the run each side for its time. Chips resting in
 * two rows (ten or more on the phone, over fifteen on a computer) have no run: they stay in their rows.
 */
function track(which: Which, station: number, index: number, count: number) {
  if (station === 1) {
    const { at, span, inline, half, way, upright, tight } = branch(which, index, count);
    return { middle: at, span, inline, half, way, upright, tight };
  }
  const own = lane(which, station, index, count), only = lane(which, station, 0, 1), { way, upright, tight } = own, across = upright ? 0 : 1;
  if (!own.room) return { middle: own.at, span: 0, inline: own.inline, half: 0, way, upright, tight };
  const middle: Point = [...only.at], off = Math.abs(own.at[across] - only.at[across]);
  middle[across] = own.at[across];
  // the same clearance as Building's trains have
  return { middle, span: Math.max(2, only.straight - off - (isPhone(which) ? 22 : 26)), inline: own.inline, half: only.room - off, way, upright, tight };
}
/** A card's place on its run now: how far its chip is from the middle, to the right or down; its name and time go on
 *  its roomier side, `x` and on (`before`: back from `x`), in `room` units. On a short line its name goes where it doesn't
 *  fit on the lane (T878). */
function seatOf(run: ReturnType<typeof track>, card: Card, now = Date.now()) {
  const along = run.span * (2 * (card.ride ? placeAt(card.ride, now) : 0) - 1), at = run.way * along;
  const before = at > 0, near = before && card.history?.backs.length ? 32 : 16;
  // T942: the words over a chip that are wider than it lean to the run's middle, clear of the lane that forks away beside it
  const over = run.inline ? 0 : Math.max(0, overChip(card.who, card.steps).length * 2.5 / 2 - 15), lean = card.steps && over ? Math.round(-2 * over * at / run.span) / 2 : 0;
  const size = run.inline && card.who ? nameWidth(card.who) : 0, fits = !run.tight || size <= run.half + Math.abs(at) - near, nameSpan = fits ? size : 0;
  return { along, at, before, room: Math.max(0, run.half + Math.abs(at) - near - nameSpan),
    x: before ? -near - nameSpan : near + nameSpan, name: run.inline ? before ? -near - nameSpan : near : undefined, nameless: !fits, lean };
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
/** A chip's own render as it glides: when its time changes sides, gets more or less room or runs over, or its step leans on. */
function useLooks(card: Card, run: ReturnType<typeof track>, instant: boolean) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  // with Reduce Motion nothing glides to notice it run over (T942)
  const over = card.ride && card.ride.since + allowed(card) * card.ride.usual * 60000;
  useEffect(() => {
    const left = over! - Date.now();
    if (!instant || !(left > 0)) return;
    const timer = window.setTimeout(again, left + 50);
    return () => clearTimeout(timer);
  }, [instant, over]);
  const looks = () => {
    const { before, room, lean } = seatOf(run, card);
    return [before, Math.round(timeWidth(elapsed(card.age), room)), late(card), lean].join();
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
  const run = track(useMap(phone), station, index, count), { x, before, room, name, nameless, lean } = seatOf(run, card);
  const car = useRef<SVGGElement>(null), last = useRef<number>(undefined), own = toneOf(card, tone);
  const look = useLooks(card, run, instant);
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
  return <g className="lane-chip" data-tone={own} data-over={filled(card, own)} style={{ transform: `translate(${run.middle[0]}px,${run.middle[1]}px) rotate(${run.upright ? 90 : 0}deg)` }}>
    <g ref={car}>
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} reason={card.reason} on={peek} placement={run.upright ? 'right' : 'bottom'}><g className="ticket parked" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <Face card={card} at={name} nameless={nameless} lean={lean} />
      </g></Peek>
      <Time card={card} tone={own} room={room} x={x} before={before} onClick={chip(card.id, opens).onClick} />
    </g>
  </g>;
}
/** T878: the cards a short line has no lane for, a count on its last lane at every zoom: a click opens its station's details. */
export function Fold({ cards, all, tone, station, index, count, phone }: { cards: Card[]; all: boolean; tone: string; station: number; index: number; count: number; phone: boolean }) {
  const { middle, upright } = track(useMap(phone), station, index, count);
  return <g className="fold" data-fold={station} data-tone={cards.some(c => c.failed) ? 'stop' : tone} transform={`translate(${middle}) rotate(${upright ? 90 : 0})`}>
    <title>{cards.map(named).join('\n')}</title>
    <rect x="-14" y="-6" width="28" height="12" rx="6" />
    <text textAnchor="middle" dy=".35em">{all ? '' : '+'}{cards.length}</text>
  </g>;
}
export const named = (card: Card) => card.id + (card.who ? ', ' + card.who : '') + (card.steps ? ', ' + card.steps : '') + ': ' + card.title + (card.reason ? '. ' + card.reason : '');

/** T1091: a train at work surges this far forward along its lane, in viewBox units, and eases back, this often (ms). */
export const SURGE = 6;
const EVERY = 2000, EASE = 400;
/** How far off its place a train is `t` ms into its surge: out quickly, back slowly, and never more than `room` ahead of
 *  it, the run left before its end: what it lacks there it takes behind. */
export function surge(t: number, room: number) {
  const p = (t % EVERY) / EVERY, out = p < .35 ? smooth(p / .35) : 1 - smooth((p - .35) / .65);
  return out * SURGE - (SURGE - Math.min(SURGE, Math.max(0, room)));
}
/** Where in its surge a card starts: each a little out of step with the next, and the same at every push. */
export const offbeat = (id: string) => (Number(id.replace(/\D/g, '')) * .618 % 1) * EVERY;
/** Moves `part` while `on`, easing in and out of it; `still` puts it at its place at once (Reduce Motion, arranging). Held
 *  where it is while `hold` says so: under the pointer, in focus or held open. Its clock is its own, so a push never
 *  starts it over. `way`: forward along the lane, in the car's own x. */
function useSurge(part: { current: SVGGElement | null }, { on, still, id, way, room, hold }: { on: boolean; still: boolean; id: string; way: number; room: () => number; hold: () => boolean }) {
  const state = useRef({ clock: offbeat(id), much: 0 }), latest = useRef({ way, room, hold });
  useLayoutEffect(() => { latest.current = { way, room, hold }; });
  useLayoutEffect(() => {
    const g = part.current!, now = state.current;
    const rest = () => { now.much = 0; g.removeAttribute('transform'); };
    if (still) return rest();
    let frame = 0, last: number | undefined;
    function draw(time: number) {
      const passed = last === undefined ? 0 : Math.min(100, time - last);
      last = time;
      if (!latest.current.hold()) {
        now.much = clamp(now.much + (on ? passed : -passed) / EASE);
        if (!on && !now.much) return rest();
        now.clock += passed;
        g.setAttribute('transform', `translate(${(latest.current.way * smooth(now.much) * surge(now.clock, latest.current.room())).toFixed(2)} 0)`);
      }
      frame = requestAnimationFrame(draw);
    }
    if (on || now.much) frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [on, still]);
}

// Each train owns its frame handle. Camera gestures never reset a trip, and
// board pushes adjust a destination without replaying the departure.
// `placed` (T878): it's put at its place and never sets out: while the stations are arranged, and back from a count.
export function Train({ card, phone, index, count, instant, ready, peek, opens, placed = false, arranging = false }: {
  card: Card; phone: boolean; index: number; count: number; instant: boolean; ready: boolean; peek: boolean; opens: boolean; placed?: boolean; arranging?: boolean;
}) {
  const { chip, pinned } = useContext(CardsContext);
  /** T1091: it has set out and not yet come to its place: no surge until then */
  const [out, setOut] = useState(!instant && !placed);
  const lively = useRef<SVGGElement>(null);
  const path = useRef<SVGPathElement>(null), train = useRef<SVGGElement>(null);
  const map = useMap(phone), line = branch(map, index, count), run = track(map, 1, index, count);
  const { along, x, before, room, name, nameless, lean } = seatOf(run, card), { since, usual, steps } = card.ride ?? {}, done = steps?.done ?? 0;
  const backs = card.history?.backs.length ?? 0;
  const look = useLooks(card, run, instant), tone = toneOf(card, 'good');
  const trip = useRef({ backs: -1, start: 0, distance: 0, along: 0, path: '', done });
  useSurge(lively, { on: !!card.working && ready && !out, still: instant, id: card.id, way: run.way,
    room: () => run.span - trip.current.along,
    hold: () => { const g = train.current!; return pinned === card.id || !!g.parentElement!.hasAttribute('data-arriving')
      || !!g.querySelector(':focus-visible') || (g.matches(':hover') && matchMedia('(hover:hover)').matches); } });
  useLayoutEffect(() => {
    const rail = path.current!, car = train.current!, prev = trip.current;
    if (placed && prev.backs < 0) { prev.backs = backs; prev.start = -Infinity; }
    // T878: straight to its run, which is level or upright: nothing is measured along its line in a drag
    if (arranging) {
      const [mx, my] = run.middle, { at } = seatOf(run, card);
      car.setAttribute('transform', `translate(${run.upright ? mx : mx + at} ${run.upright ? my + at : my}) rotate(${run.upright ? 90 : 0})`);
      car.classList.remove('returning');
      car.style.opacity = '1';
      prev.backs = backs; prev.start = -Infinity; prev.path = ''; prev.along = seatOf(run, card).along;
      return;
    }
    const length = rail.getTotalLength();
    // T846: an arranged line can bend before its run or after it
    const middle = typeof map === 'object' ? nearest(rail, run.middle) : length / 2;
    // T834: its end moves on with time; each frame reads it
    const endNow = () => middle + seatOf(run, card).along, fraction = card.ride ? placeAt(card.ride, Date.now()) : 0;
    if (!ready && !instant) {
      car.style.opacity = '0';
      const timer = window.setTimeout(() => {
        const p = rail.getPointAtLength(endNow());
        car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${run.upright ? 90 : 0})`);
        car.style.opacity = '1';
      }, duration.arrival);
      return () => clearTimeout(timer);
    }
    const now = performance.now();
    if (ready && prev.backs !== backs) {
      prev.backs = backs;
      prev.start = now + index * duration.quick;
      // T1100: a step reported while it's still on its way in takes it from where it is to the step's mark
    } else if (ready && done > prev.done) prev.start = -Infinity;
    prev.done = done;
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
      // T1091: on its way in or back, not while a push only moves its end
      setOut(!settle && t < depart + ride);
      if (progress === 1 && Math.abs(d - drawn) < .05) return false;
      prev.distance = drawn = d;
      prev.along = d - middle;
      const p = rail.getPointAtLength(d), a = rail.getPointAtLength(d-1), b = rail.getPointAtLength(d+1);
      let angle = Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;
      // T846: its ID is never upside down: to the left it reads as to the right, and up as down
      const least = run.upright ? -40 : -60;
      if (angle < least) angle += 180; else if (angle > least + 180) angle -= 180;
      car.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${angle})`);
      car.classList.toggle('returning', returning);
      car.style.opacity = String(clamp((Math.min(d,length-d)-(phone ? 22 : 30))/15));
      return progress < 1;
    }
    if (instant) { draw(now); return; }
    return keep(draw);
    // one that only gets placed is placed at each render
  }, [line.d, line.span, index, since, usual, done, steps?.of, steps?.at, phone, backs, instant, ready, instant && along, arranging, arranging && String(run.middle)]);
  return <g className="train" data-tone={tone} data-over={filled(card, tone)} data-progress={card.ride ? placeAt(card.ride, Date.now()) : 0}>
    <path ref={path} fill="none" d={line.d} />
    <g ref={train}>
      {!peek && <title>{card.id} · {card.member} · {elapsed(card.age)}{card.steps && ' · ' + card.steps}{card.reason && ' · ' + card.reason}</title>}
      {/* T1091: all of the train, about its place */}
      <g ref={lively} className="surge" data-working={card.working || undefined}>
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} reason={card.reason} on={peek} placement={run.upright ? 'right' : 'bottom'}><g className="ticket" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <Face card={card} at={name} nameless={nameless} lean={lean} />
      </g></Peek>
      <Time card={card} tone={tone} room={room} x={x} before={before} onClick={chip(card.id, opens).onClick} />
      {!!backs && <g transform={run.upright ? 'translate(-24 0) rotate(-90)' : 'translate(-24 0)'}>
        <circle r="7" fill="var(--stop)" /><text textAnchor="middle" dy=".35em" fontSize="7.9" fill="var(--ground)">{backs}</text>
      </g>}
      </g>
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

/** Where a card is: its station, its place there, and its chip's middle (none past the chips a station shows). `over`: its tone
 *  is late for its own time, not its station's (Queued's, Ready's). */
type Place = { card: Card; station: number; index: number; tone: string; over: boolean; node: Point; spot?: Point; onLine: boolean; turn: number; name?: number; nameless?: boolean; lean?: number };
type Stops = ReturnType<typeof stations>;
export function places(stops: Stops, which: Which) {
  const all = new Map<string, Place>(), { stops: nodes, fans } = layout(which);
  stops.forEach(({ cards, tone, rest }, station) => {
    const shown = chipsOf(cards, station), onLine = station >= 1 && station <= 4, seats = onLine ? seated(which, station, shown) : undefined;
    const spots = onLine ? [] : chipSpots(which, station, shown.length);
    const [x, y] = nodes[station];
    // the cards on lanes, the ones folded into a count on the last (T878), then the ones past the lanes
    const seat = (card: Card, i: number) => { const j = seats!.cards.indexOf(card); return j >= 0 ? j : seats!.folded.length ? seats!.count - 1 : i; };
    shown.forEach((card, i) => {
      const index = seats ? seat(card, i) : i, folded = !!seats?.folded.includes(card);
      // T834: on a lane it moves on by itself: where it is when asked
      const run = seats && index < seats.count ? track(which, station, index, seats.count) : undefined, own = run && seatOf(run, card);
      const at: Place = { card, station, index, get tone() { return onLine ? toneOf(card, station === 1 ? 'good' : rest) : tone; }, get over() { return onLine && !!filled(card, this.tone); }, node: [x, y], onLine, turn: onLine && fans[station]!.upright ? 90 : 0,
        name: own?.name, nameless: own?.nameless, lean: own?.lean,
        get spot(): Point | undefined {
          if (!run) return spots[index];
          const [mx, my] = run.middle, at = folded ? 0 : seatOf(run, card).at;
          return run.upright ? [mx, my + at] : [mx + at, my];
        } };
      all.set(card.id, at);
    });
  });
  return all;
}
/** The lines drawn out of a station. */
function linesOf(which: Which, stops: Stops, station: number) {
  const n = station >= 1 && station <= 4 ? seated(which, station, stops[station].cards).count : 0;
  if (station === 1) return Array.from({ length: Math.max(1, n) }, (_, j) => branch(which, j, Math.max(1, n)).d);
  if (n) return Array.from({ length: n }, (_, j) => lane(which, station, j, n).d);
  return [rounded(layout(which).tracks[station]!, bend(which))];
}
/** How far along a path the point nearest to `at` is. */
function nearest(path: SVGPathElement, [x, y]: Point) {
  const length = path.getTotalLength(), steps = 80;
  let best = 0, least = Infinity;
  const look = (at: number) => {
    const p = path.getPointAtLength(at), far = Math.hypot(p.x - x, p.y - y);
    if (far < least - .01) { least = far; best = at; }
  };
  for (let k = 0; k <= steps; k++) look(length * k / steps);
  const near = best;
  for (let k = -20; k <= 20; k++) look(Math.min(length, Math.max(0, near + length * k / steps / 20)));
  return best;
}

/** `way`: the stations it goes by, from where it is to where it stops (T1105: the ones the map had when it set off; it keeps
 *  them). `now`: where its moving chip is, once it has set off. `near`: zoomed in, where the chips beside a station show.
 *  `rolling`: it goes on from where an earlier trip had it, so no chip leaves. */
type Trip = { id: string; from: Place; to: number; way: number[]; start: number; hops: number; near: boolean; rolling?: boolean; now?: Place };
/** T1105: the map for a card's `way`: a station that came after it set off is no stop of its, only a place its line goes past. */
function wayMap(which: Which, way: number[]): Which {
  const more = shownOn(layout(which).gone).filter(i => i > way[0] && i < way.at(-1)! && !way.includes(i));
  return more.length ? past(layout(which), more) : which;
}
const seat = (place: Place, near: boolean) => place.spot && (place.onLine || near) ? place.spot : place.node;

/** One card on its way. Its arriving chip stays hidden until the moving one stops there (flow.css data-arriving). */
function Moving({ trip, place, stops, map: drawn, done }: { trip: Trip; place: Place; stops: Stops; map: Which; done: () => void }) {
  const { id, from, to, way, hops, near } = trip, map = wayMap(drawn, way);
  const slide = useRef<{ x: number; y: number; since: number; over: number }>(undefined);
  const layer = useRef<SVGGElement>(null), last = useRef<Point>(undefined);
  const start = seat(from, near), end = seat(place, near);
  // The line out of each station on its way, then the one it stops on. It leaves on the drawn one that was its own, or
  // the next to it, and passes a station on the middle one.
  const rides = !hops ? [] : Array.from({ length: hops }, (_, k) => {
    const lines = linesOf(map, stops, way[k]);
    const index = k ? lines.length - 1 >> 1 : Math.min(from.index, lines.length - 1);
    return { index, d: lines[index] };
  });
  if (hops && place.onLine && place.spot) rides.push({ index: place.index, d: linesOf(map, stops, to)[place.index] });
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
    // T1105: while a station comes or goes the line moves a little at each frame, and the card with it
    if (first && !(slide.current && layout(map).mix)) slide.current = { x: was[0] - first.x, y: was[1] - first.y, since, over };
    let frame = 0;
    function draw(time: number) {
      const m = moment(time - trip.start, hops), leaving = trip.rolling ? 0 : m.leaving;
      if (ghost) ghost.style.opacity = String(leaving);
      arriving?.style.setProperty('--arrive', String(m.here));
      if (car) {
        const p = at(time), off = slide.current!, slip = 1 - smooth((time - off.since) / off.over);
        const x = p.x + off.x * slip, y = p.y + off.y * slip;
        last.current = [x, y];
        car.setAttribute('transform', `translate(${x} ${y})`);
        car.style.opacity = String(trip.rolling ? 1 - m.here : m.moving);
        const turn = from.turn + (place.turn - from.turn) * (m.hop + m.along) / hops;
        car.style.setProperty('--turn', String(turn));
        if (time > trip.start || trip.rolling) trip.now = { ...place, station: way[p.leg], index: rides[p.leg].index, spot: [x, y], onLine: true, turn };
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
    {!trip.rolling && from.spot && <g className="leaving" data-leaving={id} data-tone={from.tone} data-over={from.over || undefined} transform={`translate(${from.spot}) rotate(${from.turn})`}>
      {from.onLine && <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />}
      <g className="ticket"><Face card={from.card} at={from.name} nameless={from.nameless} lean={from.lean} /></g>
    </g>}
    {!!hops && <g className="moving" data-moving={id} data-tone={place.tone} data-over={place.over || undefined}><g className="ticket"><Face card={place.card} at={place.name} nameless={place.nameless} lean={place.lean} /></g></g>}
  </g>;
}

// Travel between observed stations only. Never infer a deployment or an
// unobserved return from a missing card. Building handles its own returns.
// A trip outlives the pushes that come while it runs: only its own card's next move changes it (T833).
// `ways` (T1105): the ones there are, for what stations must stay (coming.ts); `landed`: one is done.
export function Transfers({ stops, phone, reduced, ways, landed }: { stops: Stops; phone: boolean; reduced: boolean; ways?: RefObject<number[][]>; landed?: () => void }) {
  const layer = useRef<SVGGElement>(null);
  const map = useMap(phone), now = places(stops, map);
  const previous = useRef(now);
  const [trips, setTrips] = useState<Trip[]>([]);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = now;
    const going = trips.filter(t => now.get(t.id)?.station === t.to);
    const moved = [...now.values()].filter(p => p.station > (before.get(p.card.id)?.station ?? Infinity));
    if (!moved.length && going.length === trips.length) return;
    const at = performance.now(), gap = beat(moved.length);
    const near = +layer.current!.ownerSVGElement!.style.getPropertyValue('--items') > .5;
    const next = [...going, ...moved.map(({ card: { id }, station: to }, k): Trip => {
      const old = trips.find(t => t.id === id);
      const go = (from: Place) => { const way = shownOn(layout(map).gone).filter(i => i >= from.station && i <= to); return { from, to, way, hops: reduced ? 0 : way.length - 1 }; };
      // it moves again on its way: on from where it is, to its new station; not set off yet, straight there
      if (old?.now) return { id, ...go(old.now), start: at, near, rolling: true };
      if (old) return { ...old, ...go(old.from) };
      return { id, ...go({ ...before.get(id)! }), start: at + k * gap, near }; // from where it is now
    })];
    if (ways) ways.current = next.map(t => t.way);
    setTrips(next);
  });
  // the other size's map has none of these trips (Flow's key): no station waits for one
  useLayoutEffect(() => () => { if (ways) ways.current = []; }, []);
  // before the map's own effect, so a station goes once its last card is out
  const count = trips.length, had = useRef(0);
  useLayoutEffect(() => { if (count < had.current) { if (ways) ways.current = trips.map(t => t.way); landed?.(); } had.current = count; }, [count]);
  return <g ref={layer} className="flow-transfers" aria-hidden="true">
    {trips.map(t => now.get(t.id)?.station === t.to && <Moving key={`${t.id} ${t.to} ${t.start}`} trip={t} place={now.get(t.id)!}
      stops={stops} map={map} done={() => setTrips(all => all.filter(x => x !== t))} />)}
  </g>;
}

/** T847: a thin dashed line from each held card to every card it waits on that has left Queued (T879) and hasn't landed,
 *  along the subway line (waits.ts), each card waited on with its own distance from it. T914: blue where a
 *  team rule holds the card, apart from the red ones to the same card. Under the cards and the stations, cut where it would cross a station's name or caption, and never a click's. Its ends are read from the drawn
 *  chips, so it goes where they go; a card with no chip on the map (Queued's on the full map, one past its station's
 *  chips) is at its station. */
export function WaitLines({ stops, phone }: { stops: Stops; phone: boolean }) {
  const which = useMap(phone), layer = useRef<SVGGElement>(null), mask = useId(), { width, height } = layout(which), all = places(stops, which);
  const lines = [...all.values()].flatMap(from => (from.card.waitsOn ?? []).flatMap(id => {
    const to = all.get(id);
    return to && to.station >= 1 && to.station <= 4 ? [{ key: from.card.id + ' ' + id, from, to, rule: from.card.rule, way: id + (from.card.rule ? ' rule' : '') }] : [];
  }));
  const spots = [...all.values()].flatMap(p => p.station || !p.spot ? [] : [p.spot]);
  const counts = stops.map(({ cards }, i) => { const all = chipsOf(cards, i); return i >= 1 && i <= 4 ? seated(which, i, all).count : all.length; });
  // the line that goes farthest is the farthest out, and to lanes side by side each in their order: none crosses another
  const right = ({ station, index }: Place) => { const { a, b, upright } = layout(which).fans[station]!; return index * (b > a !== upright ? 1 : -1); };
  const blockers = [...new Map(lines.map(l => [l.way, l.to]))].sort(([, p], [, q]) => p.station - q.station || right(p) - right(q));
  const apart = asides(which, blockers.length), ways = new Map(blockers.map(([way, p], k) => [way, { aside: apart[k], route: waitRoute(which, p.station, p.index, counts, apart[k]) }]));
  useLayoutEffect(() => {
    if (!lines.length) return;
    const g = layer.current!, map = g.ownerSVGElement!, paths = [...g.querySelectorAll<SVGPathElement>('[data-waits]')];
    const gaps = g.querySelector<SVGPathElement>('[data-gaps]')!, round = (n: number) => Math.round(n * 10) / 10;
    const labels = [...map.querySelectorAll<SVGGraphicsElement>('.station-label > text, .compact')];
    let frame = 0, timer = 0;
    type Screen = { a: number; e: number; f: number } | null | undefined;
    /** A point of the window on the map, which only slides and scales. */
    const on = ({ a, e, f }: NonNullable<Screen>, x: number, y: number): Point => [(x - e) / a, (y - f) / a];
    function end(place: Place, near: number, screen: Screen): Point {
      const id = place.card.id;
      const chip = map.querySelector(`[data-moving="${id}"] rect`) ?? map.querySelector(`[data-chip="${id}"] > rect`)
        ?? (place.onLine && map.querySelector(`[data-fold="${place.station}"] > rect`)); // T878: in its station's count
      // a train not set out yet (Train's `ready`) has no place of its own
      if (!chip || !near || chip.closest('.train > g:not([transform])')) return place.node;
      const box = chip.getBoundingClientRect(), [nx, ny] = place.node;
      // T1091: to its place, not where a surge has it, or the line would be redrawn at each frame
      const part = chip.closest<SVGGElement>('.surge'), by = part?.getAttribute('transform') ? part.transform.baseVal.consolidate()!.matrix.e : 0;
      const along = by ? (part!.parentNode as SVGGElement).getScreenCTM()! : null;
      const [x, y] = screen ? on(screen, (box.left + box.right) / 2 - (along?.a ?? 0) * by, (box.top + box.bottom) / 2 - (along?.b ?? 0) * by) : place.spot!;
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
    // at each frame while an end moves, else ten times a second, as the cards' own way is drawn (keep). T878: also under a stop
    // in hand, which draws it at each step of the grid itself: only the gap by its name moves between them
    function draw() {
      const screen = (g.parentNode as SVGGElement).getScreenCTM?.(), items = +map.style.getPropertyValue('--items') || 0;
      let moved = false;
      const set = (path: SVGPathElement, d: string) => { if (path.getAttribute('d') !== d) { path.setAttribute('d', d); moved = true; } };
      lines.forEach(({ from, to, way }, k) => {
        const at = (place: Place) => end(place, place.onLine ? 1 : items, screen);
        const { route, aside } = ways.get(way)!;
        set(paths[k], waitPath(which, route, aside, at(from), at(to), items, from.spot, spots));
      });
      set(gaps, cuts(screen));
      if (moved && !map.querySelector('.stop[data-held]')) frame = requestAnimationFrame(draw);
      else timer = window.setTimeout(draw, 100);
    }
    draw();
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  });
  return <g ref={layer} className="flow-waits" data-tone="stop" aria-hidden="true">
    <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
      <rect width={width} height={height} fill="white" /><path data-gaps="" fill="black" />
    </mask>
    <g mask={`url(#${mask})`}>{lines.map(({ key, rule }) => <path key={key} data-waits={key} data-tone={rule && 'rule'} />)}</g>
  </g>;
}
