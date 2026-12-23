// T846: the designer's own composition of the map. While Arrange is on, a drag that sets out from a station moves it: it
// snaps to the grid, and stays where it last fit when layout.ts refuses the spot. The rest of the map still pans. Kept in
// this browser; Reset goes back to the map as it comes. The computer's map only: the phone's is one line.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { busy } from '../update';
import { arrange, kept, layout, PITCH, refused, snap, TODAY, type Layout, type Point, type Refused, type Which } from './layout';

/** The arranged map, for what is drawn on it; none on the phone or until a station is moved. */
export const Arranged = createContext<Layout | undefined>(undefined);
/** The map to draw on, for layout.ts. */
export const useMap = (phone: boolean): Which => useContext(Arranged) ?? phone;

export const ARRANGE_KEY = 'rm-flow-stations';
const load = () => { try { return kept(localStorage.getItem(ARRANGE_KEY)); } catch { return undefined; } };
const save = (places?: readonly Point[]) => {
  try { if (places) localStorage.setItem(ARRANGE_KEY, JSON.stringify(places)); else localStorage.removeItem(ARRANGE_KEY); } catch { /* kept for this page only */ }
};

/** The station a press on `target` takes: its ring, its name or the chips parked by it, not the cards on its lanes. */
export const stationAt = (target: Element) => target.closest('.lanes') ? null : target.closest('[data-station]');

/** Why a spot was refused, in the stations' `names`. */
export function reason({ why, station, other }: Refused, names: string[]) {
  const [one, two] = [names[station], other === undefined ? '' : names[other]];
  return why === 'close' ? `${one} and ${two} are too close`
    : why === 'run' ? `${one}’s cards need a longer line`
    : why === 'through' ? `${one}’s line would run through ${two}`
    : why === 'along' ? `${one}’s line would lie on ${two}’s`
    : why === 'lanes' ? `${one}’s and ${two}’s cards would overlap`
    : `No room for the line from ${one}`;
}

/** A spot the station in hand can't have. */
type No = { at: Point; why: Refused };
export function useArrange(box: RefObject<HTMLElement | null>, phone: boolean, visible: boolean) {
  const [places, setPlaces] = useState(load), [wanted, setOn] = useState(false), on = wanted && !phone;
  const [no, setNo] = useState<No>(), [held, setHeld] = useState<number>();
  const map = useMemo(() => phone || !places ? undefined : arrange(places) as Layout, [phone, places]);
  // the canvas keeps its height under a drag; it takes its new one when the station is let go
  const height = (map ?? layout(phone)).height, calm = useRef(height);
  if (held === undefined) calm.current = height;
  const latest = useRef(places);
  useLayoutEffect(() => { latest.current = places; });

  useEffect(() => {
    if (!on || !visible) return;
    const root = box.current!.querySelector<SVGSVGElement>(':scope > svg')!;
    let hand: { id: number; station: number; x: number; y: number; off: Point; before?: Point[]; tried: string; moving: boolean } | undefined;
    /** A point of the window on the map. */
    const world = (e: PointerEvent): Point => {
      const m = root.querySelector('g')!.getScreenCTM()!;
      return [(e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d];
    };
    const press = (e: PointerEvent) => {
      if (!e.isPrimary) return drop(); // a pinch
      const stop = e.button === 0 && stationAt(e.target as Element);
      if (!stop) return;
      const station = +stop.getAttribute('data-station')!, [x, y] = world(e), [sx, sy] = (latest.current ?? TODAY)[station];
      hand = { id: e.pointerId, station, x: e.clientX, y: e.clientY, off: [sx - x, sy - y], before: latest.current, tried: '', moving: false };
    };
    const move = (e: PointerEvent) => {
      if (!hand || e.pointerId !== hand.id) return;
      if (!hand.moving) {
        if (Math.hypot(e.clientX - hand.x, e.clientY - hand.y) < 3) return;
        hand.moving = true;
        root.setPointerCapture?.(e.pointerId);
        setHeld(hand.station);
      }
      const [x, y] = world(e), { station, off } = hand, now = latest.current ?? TODAY;
      const at = snap([x + off[0], y + off[1]], [...now.filter((_, i) => i !== station), (hand.before ?? TODAY)[station], TODAY[station]]);
      if (hand.tried === String(at)) return;
      hand.tried = String(at);
      const next = now.map((p, i): Point => i === station ? at : [p[0], p[1]]), made = arrange(next);
      // too close: the one in hand is named first
      if (refused(made)) return setNo({ at, why: made.other === station && made.why === 'close' ? { ...made, station, other: made.station } : made });
      setNo(undefined);
      setPlaces(latest.current = next);
    };
    /** The station stays where it last fit. */
    const drop = () => {
      if (hand?.moving) save(latest.current);
      hand = undefined;
      setNo(undefined);
      setHeld(undefined);
    };
    const lift = (e: PointerEvent) => { if (hand?.id === e.pointerId) drop(); };
    // Escape puts a station in hand back, then leaves Arrange
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || busy().dialog) return;
      e.preventDefault();
      if (!hand?.moving) return setOn(false);
      setPlaces(latest.current = hand.before);
      drop();
    };
    root.addEventListener('pointerdown', press);
    root.addEventListener('pointermove', move);
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    window.addEventListener('keydown', key);
    return () => {
      drop();
      root.removeEventListener('pointerdown', press);
      root.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', lift);
      window.removeEventListener('pointercancel', lift);
      window.removeEventListener('keydown', key);
    };
  }, [on, visible, box]);

  const moved = !!places && String(places) !== String(TODAY);
  return { on, setOn, map, height: calm.current, no, moved, reset: () => { save(); setPlaces(undefined); } };
}

/** The grid the stations snap to, and the spot the one in hand can't have. Under the lines. */
export function Grid({ height, no, radius }: { height: number; no?: No; radius: number }) {
  return <g className="arrange-grid" aria-hidden="true">
    <pattern id="flow-grid" width={PITCH * 2} height={PITCH * 2} patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r="1.2" /></pattern>
    <rect x="-780" y="-620" width="3120" height={height + 1240} fill="url(#flow-grid)" />
    {no && <circle className="refused" cx={no.at[0]} cy={no.at[1]} r={radius} />}
  </g>;
}
