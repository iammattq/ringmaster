// T846: the designer's own composition of the map. While Arrange is on, a drag that sets out from a station, or from the PM's
// stop (T878), moves it: it follows the pointer, the lines go to the grid's nearest spot, and let go it is there, or where it
// last fit when layout.ts refuses the spot. The rest of the map still pans. Kept in this browser; Reset goes back to the map as
// it comes. The computer's map only: the phone's is one line.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { busy } from '../update';
import { arrange, kept, LARGEST, layout, PM, refused, snap, TODAY, type Layout, type Point, type Refused, type Which } from './layout';

/** The arranged map, for what is drawn on it; none on the phone or until a station is moved. */
export const Arranged = createContext<Layout | undefined>(undefined);
/** The map to draw on, for layout.ts. */
export const useMap = (phone: boolean): Which => useContext(Arranged) ?? phone;

export const ARRANGE_KEY = 'rm-flow-stations';

/** The station a press on `target` takes, or the PM's stop: its ring, its name or the chips parked by it, not the cards on its lanes. */
export const stationAt = (target: Element) => target.closest('.lanes') ? null : target.closest<SVGGElement>('[data-station], .pm-stop');

/** Why a spot was refused, in the stations' `names`, the PM's last. */
export function reason({ why, station, other }: Refused, names: string[]) {
  const [one, two] = [names[station], other === undefined ? '' : names[other]];
  return why === 'close' ? `${one} and ${two} are too close`
    : why === 'through' ? `${one}’s line would run through ${two}`
    : why === 'along' ? `${one}’s line would lie on ${two}’s`
    : why === 'lanes' ? `${one}’s and ${two}’s cards would overlap`
    : `No room for the line from ${one}`;
}

/** A spot the station in hand can't have. */
type No = { at: Point; why: Refused };
/** Where the stations are, the PM's stop last once it was moved, and their map. */
type Made = { places: Point[]; map: Layout };
const load = (): Made | undefined => {
  try {
    const places = kept(localStorage.getItem(ARRANGE_KEY));
    return places && { places, map: arrange(places) as Layout };
  } catch { return undefined; }
};
const save = (places?: readonly Point[]) => {
  try { if (places) localStorage.setItem(ARRANGE_KEY, JSON.stringify(places)); else localStorage.removeItem(ARRANGE_KEY); } catch { /* kept for this page only */ }
};

export function useArrange(box: RefObject<HTMLElement | null>, phone: boolean, visible: boolean) {
  const [made, setMade] = useState(load), [wanted, setOn] = useState(false), on = wanted && !phone;
  const [no, setNo] = useState<No>(), [held, setHeld] = useState(false);
  const map = phone ? undefined : made?.map;
  // the canvas keeps its size under a drag; it takes its new one when the station is let go
  const drawnOn = map ?? layout(phone), calm = useRef(drawnOn);
  if (!held) calm.current = drawnOn;
  const { width, height } = calm.current;
  const latest = useRef(made);
  useLayoutEffect(() => { latest.current = made; });
  /** Lets go of the station in hand, for a Reset from the keyboard. */
  const letGo = useRef<() => void>(undefined);

  useEffect(() => {
    if (!on || !visible) return;
    const root = box.current!.querySelector<SVGSVGElement>(':scope > svg')!;
    let hand: { id: number; stop: SVGGElement; station: number; x: number; y: number; off: Point; before?: Made; tried: string; moving: boolean } | undefined, frame = 0;
    /** Where a station is drawn, or the PM's stop. */
    const drawn = (i: number, from = latest.current?.map ?? layout(false)): Point => { const [x, y] = i === PM ? from.pm : from.stops[i]; return [x, y]; };
    let screen: { m: DOMMatrix; view: string | null } | undefined;
    /** A point of the window on the map. T878: the map's place in the window is read once a hold, and again if the camera moves:
     *  read at every frame, it would lay the page out one time more. */
    const world = ({ x, y }: { x: number; y: number }): Point => {
      const g = root.querySelector('g')!, view = g.getAttribute('transform');
      if (screen?.view !== view) screen = { m: g.getScreenCTM()!, view };
      const { m } = screen!;
      return [(x - m.e) / m.a, (y - m.f) / m.d];
    };
    /** T878: the stop in hand is this far from where it's drawn: at the pointer, between the grid's steps and over a spot it
     *  can't have. Set down, it eases there (flow.css). On each part, not a variable of the stop's: every name in it would
     *  take its style anew at each frame. */
    const lean = (stop: SVGGElement, x: number, y: number) => { for (const part of stop.children) if (!part.classList.contains('lanes')) (part as SVGElement).style.setProperty('translate', `${x}px ${y}px`); };
    const press = (e: PointerEvent) => {
      if (!e.isPrimary) return drop(); // a pinch
      const stop = e.button === 0 && stationAt(e.target as Element);
      if (!stop) return;
      screen = undefined;
      const station = stop.hasAttribute('data-station') ? +stop.getAttribute('data-station')! : PM, [x, y] = world(e), [sx, sy] = drawn(station);
      hand = { id: e.pointerId, stop, station, x: e.clientX, y: e.clientY, off: [sx - x, sy - y], before: latest.current, tried: '', moving: false };
    };
    const move = (e: PointerEvent) => {
      if (!hand || e.pointerId !== hand.id) return;
      if (!hand.moving) {
        if (Math.hypot(e.clientX - hand.x, e.clientY - hand.y) < 3) return;
        hand.moving = true;
        root.setPointerCapture?.(e.pointerId);
        hand.stop.setAttribute('data-held', '');
        setHeld(true);
      }
      hand.x = e.clientX; hand.y = e.clientY;
      frame ||= requestAnimationFrame(follow);
    };
    /** T878: once a frame, however many moves came: the stop goes to the pointer, and at a new spot of the grid the lines and
     *  the names with it, in the same frame. */
    function follow() {
      frame = 0;
      if (!hand?.moving) return;
      const { station, off, before, stop } = hand, [x, y] = world(hand), to: Point = [x + off[0], y + off[1]];
      const now = latest.current?.places ?? TODAY.map(([x, y]): Point => [x, y]);
      const at = snap(to, [...now.filter((_, i) => i !== station), drawn(station, before?.map ?? layout(false)), drawn(station, layout(false))]);
      if (hand.tried !== String(at)) {
        hand.tried = String(at);
        const places = station < now.length ? now.map((p, i) => i === station ? at : p) : [...now, at], map = arrange(places);
        // first, as what is drawn then measures the names (WaitLines)
        const [sx, sy] = drawn(station, refused(map) ? undefined : map);
        lean(stop, to[0] - sx, to[1] - sy);
        flushSync(() => {
          // too close: the one in hand is named first
          if (refused(map)) return setNo({ at, why: map.other === station && map.why === 'close' ? { ...map, station, other: map.station } : map });
          setNo(undefined);
          setMade(latest.current = { places, map });
        });
        return;
      }
      const [sx, sy] = drawn(station);
      lean(stop, to[0] - sx, to[1] - sy);
    }
    /** The station stays where it last fit. */
    const drop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (hand?.moving) {
        save(latest.current?.places);
        hand.stop.removeAttribute('data-held');
        lean(hand.stop, 0, 0);
      }
      hand = undefined;
      setNo(undefined);
      setHeld(false);
    };
    letGo.current = drop;
    const lift = (e: PointerEvent) => {
      if (hand?.id !== e.pointerId) return;
      if (frame) { cancelAnimationFrame(frame); follow(); } // the last move of a quick drag
      drop();
    };
    // Escape puts a station in hand back, then leaves Arrange
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || busy().dialog) return;
      e.preventDefault();
      if (!hand?.moving) return setOn(false);
      setMade(latest.current = hand.before);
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

  const moved = !!made && String(made.places) !== String(TODAY);
  // T901: while Arrange is on the camera goes as far as a station can
  return { on, setOn, map, size: { width, height }, canvas: on ? LARGEST : { width, height }, no, moved, reset: () => { letGo.current?.(); save(); setMade(latest.current = undefined); } };
}

/** T903: the map's grid, its dots at the spots the stations snap to. It is no part of what the camera scales: camera.ts puts
 *  the dots in their places, as large on the screen at every scale, and has it fill the canvas. */
export const Grid = () => <>
  <pattern id="flow-grid" patternUnits="userSpaceOnUse"><circle /></pattern>
  <rect className="flow-grid" fill="url(#flow-grid)" aria-hidden="true" />
</>;

/** The spot the station in hand can't have. Under the lines. */
export const NoRoom = ({ no, radius }: { no: No; radius: number }) => <g className="arrange-grid" aria-hidden="true">
  <circle className="refused" cx={no.at[0]} cy={no.at[1]} r={radius} />
</g>;
