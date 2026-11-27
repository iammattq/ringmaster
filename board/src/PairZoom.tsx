// T227: the side-by-side pair (T217's PairViewer) zooms by itself, as levain's ImageViewer zooms one image: the pair
// had no zoom, so in the Home Screen app (the page's zoom locked, T175) a pinch did nothing, and in a Safari tab it
// zoomed the whole page. levain's zoom surface (ImageViewer's Stage, zoomAt, clampZoom) isn't exported, so the board
// has its own small one here (a gap on levain's list: export it, and this file goes).
// - One surface with touch-action: none (every touch is the surface's: the page never pinches, app or tab), read from
//   pointer events only. Two fingers pinch about their midpoint and pan as it moves; one finger (or a mouse drag)
//   pans, at 1x too: the stacked pair is taller than a phone's screen, and the pan is its scroll; the wheel pans,
//   ctrl+wheel (a trackpad's pinch) zooms about the cursor.
// - A double tap on the pair zooms to 2.5x about the tap, and from a zoom back to 1x about it (staying where it is in
//   the stack). A single tap on an image still opens it alone (T217), a double tap's wait (300 ms) later.
// - 1x-5x; the content's edges never come inside the screen on an axis it overflows, and an axis it fits is centred.
// - The content's top-left is its origin (transform-origin 0 0), so at rest (1x, 0, 0) its top shows.
import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

/** The content's scale and its top-left on screen, px from the surface's top-left. */
export type PairZoomState = { scale: number; x: number; y: number };
/** The content's size at 1x (w, h) and the surface's (W, H), px. */
export type PairBox = { w: number; h: number; W: number; H: number };
type Point = { x: number; y: number };

export const PAIR_ZOOM = { min: 1, max: 5, double: 2.5, slop: 8, doubleMs: 300, doublePx: 30 } as const;
export const PAIR_REST: PairZoomState = { scale: 1, x: 0, y: 0 };

const within = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** `z` in range: the scale 1x-5x; on each axis the content fills the screen edge to edge when it overflows, else centred. */
export function clampPair(z: PairZoomState, b: PairBox): PairZoomState {
  const scale = within(z.scale, PAIR_ZOOM.min, PAIR_ZOOM.max);
  const axis = (t: number, size: number, screen: number) => {
    const s = size * scale;
    return (s <= screen ? (screen - s) / 2 : within(t, screen - s, 0)) || 0; // || 0: no -0
  };
  return { scale, x: axis(z.x, b.w, b.W), y: axis(z.y, b.h, b.H) };
}

/** From `z`, to `scale`, with the content point that was under `from` now under `to` (a pinch whose midpoint moved;
 *  `to` left out: the point under `from` stays put), clamped. */
export function zoomPair(z: PairZoomState, scale: number, from: Point, b: PairBox, to: Point = from): PairZoomState {
  const s = within(scale, PAIR_ZOOM.min, PAIR_ZOOM.max);
  const px = (from.x - z.x) / z.scale, py = (from.y - z.y) / z.scale;
  return clampPair({ scale: s, x: to.x - px * s, y: to.y - py * s }, b);
}

/** `z` moved by (dx, dy), clamped. */
export const panPair = (z: PairZoomState, dx: number, dy: number, b: PairBox) => clampPair({ ...z, x: z.x + dx, y: z.y + dy }, b);

/** A double tap at `at`: from 1x to 2.5x about it, from a zoom back to 1x about it. */
export const doubleTapPair = (z: PairZoomState, at: Point, b: PairBox) => zoomPair(z, z.scale > 1 ? 1 : PAIR_ZOOM.double, at, b);

/** ctrl+wheel's zoom for one event: a trackpad's pinch sends small deltas; a mouse's notch (100 px) is held to the
 *  same as 10 px, about x1.1, not x2.7. */
export const wheelFactor = (deltaY: number) => Math.exp(within(-deltaY, -10, 10) * 0.01);

export const pairTransform = (z: PairZoomState) => `translate(${z.x}px, ${z.y}px) scale(${z.scale})`;

/** What a click on the pair does: let it through, or stop it (a drag's or a pinch's, or a tap on an image waiting
 *  out a double tap). */
export type ClickVerdict = 'pass' | 'stop';
type Timers = { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void };

/**
 * The pair's taps and clicks, apart from the DOM: a tap on an image opens it (`open`, with the button) a double tap's
 * wait later, unless a second tap comes (a zoom) or the pair closes (`cancel`); a click after a drag or a pinch is no
 * tap; a key's click (detail 0) opens at once.
 */
export function tapGate<B>(open: (button: B) => void, timers: Timers = { set: (f, ms) => setTimeout(f, ms), clear: t => clearTimeout(t as number) }) {
  let pending: unknown, swallow = false, last: { t: number; x: number; y: number } | null = null;
  const cancel = () => { if (pending !== undefined) timers.clear(pending); pending = undefined; };
  return {
    /** A finger or button down: a new gesture. */
    down: () => { swallow = false; },
    /** The gesture became a drag or a pinch: its click is no tap. */
    dragged: () => { swallow = true; },
    /** A tap lifted on the pair's images at (x, y), at time t: true when it is a double tap (the zoom's to toggle). */
    tap: (t: number, x: number, y: number) => {
      if (last && t - last.t <= PAIR_ZOOM.doubleMs && Math.hypot(x - last.x, y - last.y) <= PAIR_ZOOM.doublePx) {
        last = null; cancel(); swallow = true;
        return true;
      }
      last = { t, x, y };
      return false;
    },
    /** A click: `button` the image's button it landed on (null: elsewhere), `detail` the click count (0: a key). */
    click: (button: B | null, detail: number): ClickVerdict => {
      if (swallow) { swallow = false; return 'stop'; }
      if (button === null) return 'pass';
      if (detail === 0) { cancel(); open(button); return 'stop'; }
      cancel();
      pending = timers.set(() => { pending = undefined; open(button); }, PAIR_ZOOM.doubleMs);
      return 'stop';
    },
    /** The pair closed: a waiting open is called off. */
    cancel,
  };
}

type Gesture =
  | { kind: 'press'; id: number; x0: number; y0: number; z0: PairZoomState; moved: boolean }
  | { kind: 'pinch'; d0: number; m0: Point; z0: PairZoomState };

/**
 * The zoom surface: fills its parent; `children` is the content (the pair, its padding included), at least the
 * surface's height. A tap on an image's button goes to `onOpen` once no second tap has come; unmounted, a waiting one
 * is called off.
 */
export function PairZoom({ children, onOpen }: {
  children: ReactNode;
  /** An image's button tapped (once no second tap came): what it opens. The caller drops it once the pair has closed:
   *  levain's Modal keeps the last children through its exit, so their props don't change then (T227 review 2). */
  onOpen: (button: HTMLButtonElement) => void;
}) {
  const surface = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [zoom, setZoomState] = useState<PairZoomState>(PAIR_REST);
  const [eased, setEased] = useState(false);
  const zoomRef = useRef(zoom);
  const set = useCallback((z: PairZoomState, ease = false) => { zoomRef.current = z; setEased(ease); setZoomState(z); }, []);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const [gate] = useState(() => tapGate<HTMLButtonElement>(b => openRef.current(b)));

  /** The box now, and a client point as a surface point. */
  const measure = useCallback(() => {
    const r = surface.current!.getBoundingClientRect(), c = content.current!;
    return { box: { w: c.offsetWidth, h: c.offsetHeight, W: r.width, H: r.height }, at: (x: number, y: number): Point => ({ x: x - r.left, y: y - r.top }) };
  }, []);

  useEffect(() => {
    const el = surface.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { box, at } = measure(), z = zoomRef.current;
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.H : 1;
      set(e.ctrlKey ? zoomPair(z, z.scale * wheelFactor(e.deltaY * k), at(e.clientX, e.clientY), box) : panPair(z, -e.deltaX * k, -e.deltaY * k, box));
    };
    const onResize = () => set(clampPair(zoomRef.current, measure().box));
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    return () => { el.removeEventListener('wheel', onWheel); window.removeEventListener('resize', onResize); gate.cancel(); };
  }, [measure, set, gate]);

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()], { at } = measure();
    const pa = at(a.x, a.y), pb = at(b.x, b.y);
    gesture.current = { kind: 'pinch', d0: Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1, m0: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }, z0: zoomRef.current };
  };
  const startPress = (id: number, p: Point, moved: boolean) => { gesture.current = { kind: 'press', id, x0: p.x, y0: p.y, z0: zoomRef.current, moved }; };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    gate.down();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      startPinch();
      gate.dragged();
      for (const id of pointers.current.keys()) surface.current?.setPointerCapture?.(id);
    } else startPress(e.pointerId, { x: e.clientX, y: e.clientY }, false);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const { box, at } = measure();
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (!b) return;
      const pa = at(a.x, a.y), pb = at(b.x, b.y);
      set(zoomPair(g.z0, (g.z0.scale * Math.hypot(pb.x - pa.x, pb.y - pa.y)) / g.d0, g.m0, box, { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }));
      return;
    }
    if (g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) > PAIR_ZOOM.slop) { g.moved = true; surface.current?.setPointerCapture?.(e.pointerId); }
    if (g.moved) set(panPair(g.z0, dx, dy, box));
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      const rest = [...pointers.current.entries()];
      if (rest.length >= 2) startPinch();
      else if (rest.length === 1) startPress(rest[0][0], rest[0][1], true);
      else gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!g || g.id !== e.pointerId) return;
    if (g.moved) { gate.dragged(); return; }
    if (e.type !== 'pointerup' || !(e.target as Element).closest('[data-pair-image]')) return;
    // a tap on the pair: the second of two close together toggles the zoom (and the first one's open is called off)
    if (gate.tap(Date.now(), e.clientX, e.clientY)) {
      const { box, at } = measure();
      set(doubleTapPair(zoomRef.current, at(e.clientX, e.clientY), box), true);
    }
  };

  // Clicks, before the pair's own (tapGate): a tap on an image's button opens it through onOpen, never its own click.
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('[data-pair-image] button');
    if (gate.click(button, e.detail) === 'stop') { e.stopPropagation(); e.preventDefault(); }
  };

  return (
    <div ref={surface} data-pair-zoom="" data-zoom={zoom.scale}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
      onClickCapture={onClickCapture}
      className="absolute inset-0 touch-none select-none overflow-hidden">
      <div ref={content} data-pair-zoom-content=""
        style={{ transform: pairTransform(zoom), transition: eased ? 'transform var(--duration-shift) var(--ease-spring-out)' : 'none' }}
        className="flex min-h-full w-full origin-top-left will-change-transform motion-reduce:!transition-none">
        {children}
      </div>
    </div>
  );
}
