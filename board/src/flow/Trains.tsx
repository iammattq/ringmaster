import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { duration } from '@levain/tokens';
import { bend, branch, details, detailsWidth, lane, layout, maxLanes, nameWidth, rounded } from './layout';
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

/** T823: a card's time and title beside its chip, from about 2.4 times the full map (flow.css). `x`: its near end. Its own
 *  part, not the chip's: unseen, it must not widen where the chip takes a hover or centres its preview. */
function Details({ text, x, before, onClick }: { text: string; x: number; before?: boolean; onClick?: (e: MouseEvent) => void }) {
  if (!text) return null;
  const width = detailsWidth(text);
  return <g className="member" onClick={onClick} transform={`translate(${before ? x - width : x} 0)`}>
    <rect y="-5" width={width} height="10" />
    <text x={width / 2} textAnchor="middle" dy=".35em">{text}</text>
  </g>;
}
const titleOf = (card: Card) => card.title === card.id ? '' : card.title;

/** T815: a card at rest on its lane in Review, PR checks or Landing CI: a car on the full map, its chip zoomed in. */
export function LaneChip({ card, phone, station, index, count, peek, opens }: {
  card: Card; phone: boolean; station: number; index: number; count: number; peek: boolean; opens: boolean;
}) {
  const chip = useChipOpen();
  const { at: [x, y], inline, room } = lane(phone, station, index, count);
  const end = 16 + (inline && card.who ? nameWidth(card.who) : 0);
  return <g className="lane-chip" style={{ transform: `translate(${x}px,${y}px) rotate(${phone ? 90 : 0}deg)` }}>
    <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
    <Peek id={card.id} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket parked" data-chip={card.id} role="button"
      tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
      <rect x="-15" y="-5.5" width="30" height="11" rx="2" />
      <text textAnchor="middle" dy=".35em">{card.id}</text>
      <Who name={card.who} at={inline ? 16 : undefined} />
    </g></Peek>
    <Details text={details(elapsed(card.age), titleOf(card), room - end)} x={end} onClick={chip(card.id, opens).onClick} />
  </g>;
}
const named = (card: Card) => card.id + (card.who ? ', ' + card.who : '') + ': ' + card.title;

// Each train owns its frame handle. Camera gestures never reset a trip, and
// board pushes adjust a destination without replaying the departure.
export function Train({ card, phone, index, count, instant, ready, peek, opens }: {
  card: Card; phone: boolean; index: number; count: number; instant: boolean; ready: boolean; peek: boolean; opens: boolean;
}) {
  const chip = useChipOpen();
  const path = useRef<SVGPathElement>(null), train = useRef<SVGGElement>(null);
  const line = branch(phone, index, count);
  const fraction = card.progress ?? 0;
  // its details beside the chip, on its roomier side; in tight lanes the name comes first there (T815)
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
      const t = time - prev.start;
      const settle = instant || !ready;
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
  return <g className="train" data-tone="good" data-progress={fraction}>
    <path ref={path} fill="none" d={line.d} />
    <g ref={train}>
      {!peek && <title>{card.id} · {card.member} · {elapsed(card.age)}</title>}
      <rect className="car" x="-12" y="-7" width="24" height="14" rx="4" />
      <Peek id={card.id} on={peek} placement={phone ? 'right' : 'bottom'}><g className="ticket" data-chip={card.id} role="button"
        tabIndex={peek ? 0 : -1} aria-label={named(card)} {...chip(card.id, opens)}>
        <rect x="-15" y="-5.5" width="30" height="11" rx="2" />
        <text textAnchor="middle" dy=".35em">{card.id}</text>
        <Who name={card.who} at={line.inline ? before ? -near - nameSpan : near : undefined} />
      </g></Peek>
      <Details text={details(elapsed(card.age), titleOf(card), room)} x={before ? -near - nameSpan : near + nameSpan} before={before} onClick={chip(card.id, opens).onClick} />
      {!!backs && <g transform={phone ? 'translate(-24 0) rotate(-90)' : 'translate(-24 0)'}>
        <circle r="7" fill="var(--stop)" /><text textAnchor="middle" dy=".35em" fontSize="9" fill="var(--ground)">{backs}</text>
      </g>}
    </g>
  </g>;
}

// Travel between observed stations only. Never infer a deployment or an
// unobserved return from a missing card. Building handles its own returns.
export function Transfers({ stops, phone, instant }: { stops: ReturnType<typeof stations>; phone: boolean; instant: boolean }) {
  const layer = useRef<SVGGElement>(null);
  const previous = useRef(new Map<string, number>());
  const locations = stops.map(s => s.cards.map(c => c.id));
  const key = JSON.stringify(locations);
  useLayoutEffect(() => {
    const before = previous.current;
    const after = new Map<string, number>();
    locations.forEach((ids,i) => ids.forEach(id => after.set(id,i)));
    previous.current = after;
    if (instant) return;
    const svg = layer.current!, ns = svg.namespaceURI;
    const tracks = layout(phone).tracks;
    const jobs: { path: SVGPathElement; car: SVGGElement; start: number }[] = [];
    for (const [id,i] of after) {
      const old = before.get(id);
      if (old === undefined || i <= old) continue;
      for (let j = old; j < i; j++) {
        const path = document.createElementNS(ns, 'path') as SVGPathElement;
        // T815: along a lane that's drawn, the middle one, where the station fans out
        const n = j >= 2 && j <= 4 ? Math.min(locations[j].length, maxLanes(phone)) : 0;
        path.setAttribute('d', n ? lane(phone, j, n - 1 >> 1, n).d : tracks[j] ? rounded(tracks[j]!, bend(phone)) : branch(phone,0,1).d);
        path.setAttribute('fill','none');
        const car = document.createElementNS(ns, 'g') as SVGGElement;
        const rect = document.createElementNS(ns,'rect'), text = document.createElementNS(ns,'text');
        rect.setAttribute('x','-17'); rect.setAttribute('y','-8'); rect.setAttribute('width','34'); rect.setAttribute('height','16'); rect.setAttribute('rx','4');
        text.textContent = id; text.setAttribute('text-anchor','middle'); text.setAttribute('dy','.35em');
        car.append(rect,text); svg.append(path,car);
        jobs.push({ path, car, start: performance.now() + (j-old)*duration.arrival });
      }
    }
    if (!jobs.length) return;
    let frame = 0;
    function draw(now: number) {
      let left = false;
      for (const { path, car, start } of jobs) {
        const u = smooth((now-start)/duration.arrival);
        const p = path.getPointAtLength(u*path.getTotalLength());
        car.setAttribute('transform',`translate(${p.x} ${p.y})`);
        car.style.opacity = String(clamp(Math.min(u,1-u)*6));
        if (u < 1) left = true;
      }
      if (left) frame = requestAnimationFrame(draw);
      else svg.replaceChildren();
    }
    draw(performance.now());
    return () => { cancelAnimationFrame(frame); svg.replaceChildren(); };
  }, [key, instant, phone]);
  return <g ref={layer} className="flow-transfers" />;
}
