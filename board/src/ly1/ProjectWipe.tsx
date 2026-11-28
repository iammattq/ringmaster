// T260: switching projects. Everything under the bar wipes away along a 45° diagonal, top-left to bottom-right, with a
// soft edge (a feathered band, the board inside it blurred): a Star Wars wipe. If the new project's board is there by
// the time the old one has gone, it wipes in the same way at once; if not, the cleared area shows the launch loop's
// ring (RingLoader) until it is, and for no less than LOADER_MIN_MS once shown (the line has filled the ring), then the
// new board wipes in over it. The bar never moves: only the area under it is masked.
//
// The board shown is held here (useProjectWipe): the old project's state stays on screen while it wipes out, even when
// the new one has already arrived (a fast switch), and the new one takes its place as the wipe-in starts. A refused
// switch (api.ts drops `switching` and the board stays the old project's) wipes the old board back in from where it
// is. A second pick mid-transition retargets: a wipe-out runs on, a wipe-in turns back the way it came; nothing queues.
//
// The motion is a plain mask-image on the area's wrapper, a 135° gradient whose stops move, set per frame from one
// motion value (framer's animate, so any phase can start from wherever the last one is). The gradient is laid out on the
// visible part of the area (the window under the bar), whatever the page's scroll, so the edge crosses the screen
// corner to corner in the same time on a long board as on a short one; what's off screen is hidden for the wipe's
// length. The blur is a fixed layer over that same box with backdrop-filter, masked to the band alone.
// Reduce Motion: no wipe and no blur: the boards cross-fade quickly (duration.quick each way), and the loader is the
// still ring.
import { duration, ease } from '@levain/tokens';
import { animate, cubicBezier, useMotionValue, useReducedMotion } from 'framer-motion';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RingLoader } from './RingLoader';

/** Each wipe's length: levain's arrival (620), not morph (460): the designer found morph too fast for the project switch,
 *  and arrival is the next step up the same scale. */
export const WIPE_MS = duration.arrival;
/** Reduce Motion's cross-fade, each way. */
export const FADE_MS = duration.quick;
/** The feathered band, in % of the gradient's diagonal. */
export const BAND = 12;
/** Once the loader shows, the least it stays: until the launch loop's line first fills the ring (RingLoader's FILL_MS),
 *  so it never just flashes (D-T260loader: the wipe-in may then go over it wherever the loop is). */
export const LOADER_MIN_MS = 1500;
/** The blur inside the band, in px. */
export const BLUR_PX = 8;

/**
 * Where a switch is:
 * - idle: the board shown is the live one; no mask.
 * - out: the shown board wipes away (held as it was when the pick came).
 * - back: a refused switch caught mid wipe-out: it wipes back in from where it is.
 * - loader: the area is clear, the new board not there yet (or the loader's least time not yet up).
 * - in: the new board wipes in.
 * - retreat: a new pick caught mid wipe-in: it turns back to clear the area, then waits as `out` would.
 */
export type Phase = 'idle' | 'out' | 'back' | 'loader' | 'in' | 'retreat';
type Named = { project: { name: string } };
export type WipeState<S extends Named> = { phase: Phase; shown: S; loaderAt: number | null };
/** What the board says now: its live state, the project a switch is on its way to (api.ts `switching`), the clock. */
export type WipeInput<S extends Named> = { live: S; switching: string | null; now: number };

const same = <S extends Named>(a: S, b: S) => a.project.name === b.project.name;

export const startWipe = <S extends Named>(live: S): WipeState<S> => ({ phase: 'idle', shown: live, loaderAt: null });

/** The board said something new (a pick, a state, a refusal, or the clock for the loader's least time). Returns the
 *  same object when nothing changes, so the hook can run it in render. */
export function onInput<S extends Named>(w: WipeState<S>, i: WipeInput<S>): WipeState<S> {
  const settled = i.switching === null;
  switch (w.phase) {
    case 'idle':
      if (!settled) return { phase: 'out', shown: w.shown, loaderAt: null };
      return w.shown === i.live ? w : { ...w, shown: i.live };
    // refused (or picked back) while wiping out: the board shown is the live one again; it wipes back
    case 'out': return settled && same(i.live, w.shown) ? { phase: 'back', shown: i.live, loaderAt: null } : w;
    case 'back':
      if (!settled) return { phase: 'out', shown: w.shown, loaderAt: null };
      return w.shown === i.live ? w : { ...w, shown: i.live };
    // the loader's start goes on with the wipe-in (loaderAt): a wipe-in turned back returns to the same loader, not a new one
    case 'loader': return settled && i.now - (w.loaderAt ?? i.now) >= LOADER_MIN_MS ? { phase: 'in', shown: i.live, loaderAt: w.loaderAt } : w;
    case 'in':
      if (!settled) return { ...w, phase: 'retreat' };
      return w.shown === i.live ? w : { ...w, shown: i.live };
    // picked back to the board coming in: it comes in again from where it is
    case 'retreat': return settled && same(i.live, w.shown) ? { phase: 'in', shown: i.live, loaderAt: w.loaderAt } : w;
  }
}

/** The running wipe reached its end. */
export function onEnd<S extends Named>(w: WipeState<S>, i: WipeInput<S>): WipeState<S> {
  switch (w.phase) {
    case 'out': case 'retreat':
      // back in the loader after a retreat, it keeps its first start: its least time isn't owed twice
      return i.switching === null ? { phase: 'in', shown: i.live, loaderAt: w.loaderAt } : { phase: 'loader', shown: w.shown, loaderAt: w.loaderAt ?? i.now };
    case 'back': case 'in': return { phase: 'idle', shown: i.live, loaderAt: null };
    default: return w;
  }
}

/** How long the loader must still stay (0: it may go). */
export const loaderLeft = (w: WipeState<Named>, now: number) => (w.phase === 'loader' && w.loaderAt !== null ? Math.max(0, LOADER_MIN_MS - (now - w.loaderAt)) : 0);

/** Each phase's wipe: which way the mask reads ('out': the board after the edge shows; 'in': before it) and where the
 *  edge is going (0: the board all shown in 'out', all hidden in 'in'; 1: the reverse). */
export const leg = (p: Phase): { mode: 'out' | 'in'; to: 0 | 1 } | null =>
  p === 'out' ? { mode: 'out', to: 1 } : p === 'back' ? { mode: 'out', to: 0 } : p === 'in' ? { mode: 'in', to: 1 } : p === 'retreat' ? { mode: 'in', to: 0 } : null;

/** The edge's place along the diagonal, in %, at progress p: from the band wholly before the corner (p 0) to wholly past
 *  the far one (p 1). */
const edge = (p: number) => p * (100 + BAND);
const curve = ([a, b, c, d]: readonly [number, number, number, number]) => cubicBezier(a, b, c, d);
const pc = (n: number) => `${+n.toFixed(2)}%`;
/** The board's mask at progress p: 'out' shows what's past the edge, 'in' what's before it. */
export function boardMask(mode: 'out' | 'in', p: number) {
  const e = edge(p);
  return mode === 'out'
    ? `linear-gradient(135deg, transparent ${pc(e - BAND)}, #000 ${pc(e)})`
    : `linear-gradient(135deg, #000 ${pc(e - BAND)}, transparent ${pc(e)})`;
}
/** The blur's mask: the band alone, strongest at its middle (where the board is half gone). */
export function bandMask(p: number) {
  const e = edge(p);
  return `linear-gradient(135deg, transparent ${pc(e - BAND)}, #000 ${pc(e - BAND / 2)}, transparent ${pc(e)})`;
}

/** The switch's held board and phase, from the live state and api.ts's `switching`. */
export function useProjectWipe<S extends Named>(live: S, switching: string | null) {
  const [w, setW] = useState(() => startWipe(live));
  const input = { live, switching, now: performance.now() };
  const latest = useRef(input);
  latest.current = input;
  // run in render: the board shown never lags the live one by a commit
  const next = onInput(w, input);
  if (next !== w) setW(next);
  const cur = next;
  // the loader's least time: once it's up, the board that's waiting comes in
  const wait = loaderLeft(cur, input.now);
  useEffect(() => {
    if (!wait || cur.phase !== 'loader') return;
    const t = setTimeout(() => setW(x => onInput(x, { ...latest.current, now: performance.now() })), wait + 1);
    return () => clearTimeout(t);
  }, [cur.phase, cur.loaderAt, wait > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const ended = (phase: Phase) => setW(x => (x.phase === phase ? onEnd(x, { ...latest.current, now: performance.now() }) : x));
  return { phase: cur.phase, shown: cur.shown, ended };
}

type Box = { top: number; width: number; height: number };
/** The visible part of the area under the bar, in the window's coordinates: from the bar's bottom to the window's. */
function viewBox(bar: Element | null): Box {
  const top = Math.max(0, bar?.getBoundingClientRect().bottom ?? 0);
  return { top, width: document.documentElement.clientWidth, height: Math.max(1, window.innerHeight - top) };
}

/**
 * The area under the bar, wiped by `phase` (useProjectWipe's). `bar` is the bar above it (its bottom is the area's top).
 * The loader is drawn under the board's layer, in the cleared box's middle; as the new board wipes in, the loader is
 * masked the other way, so the board covers it as the edge passes.
 */
export function ProjectWipe({ phase, ended, bar, className, children }: { phase: Phase; ended: (p: Phase) => void; bar: () => Element | null; className?: string; children: ReactNode }) {
  const reduce = !!useReducedMotion();
  const area = useRef<HTMLDivElement>(null), blur = useRef<HTMLDivElement>(null), loader = useRef<HTMLDivElement>(null);
  const p = useMotionValue(0);
  const mode = useRef<'out' | 'in'>('out');
  const [box, setBox] = useState<Box | null>(null);
  // the loader goes on showing under the board wiping in, and through a wipe-in turned back, only when it was up (a
  // fast switch never shows it); one element throughout, so its loop runs on and never starts again from 0
  const hadLoader = useRef(false);
  if (phase === 'loader') hadLoader.current = true;
  else if (phase === 'idle' || phase === 'out' || phase === 'back') hadLoader.current = false;
  const last = useRef<Phase>('idle');

  // one frame of the wipe: the board's mask (laid on the window's box, wherever the page is scrolled), the band's blur,
  // and, coming in, the loader masked to what the board hasn't covered yet
  const paint = () => {
    const el = area.current;
    if (!el) return;
    const v = p.get(), m = mode.current, on = phase !== 'idle';
    const s = el.style;
    if (!on) {
      for (const k of ['maskImage', 'webkitMaskImage', 'maskSize', 'webkitMaskSize', 'maskPosition', 'webkitMaskPosition', 'maskRepeat', 'webkitMaskRepeat', 'opacity'] as const) s[k as 'opacity'] = '';
      return;
    }
    if (reduce) {
      s.opacity = String(m === 'out' ? 1 - v : v);
      if (loader.current) loader.current.style.opacity = phase === 'in' || phase === 'retreat' ? String(1 - v) : '';
      return;
    }
    const b = viewBox(bar()), r = el.getBoundingClientRect();
    const img = phase === 'loader' ? 'linear-gradient(transparent, transparent)' : boardMask(m, v);
    const size = `${b.width}px ${b.height}px`, pos = `${-r.left}px ${b.top - r.top}px`;
    s.maskImage = s.webkitMaskImage = img;
    s.maskSize = s.webkitMaskSize = size;
    s.maskPosition = s.webkitMaskPosition = pos;
    s.maskRepeat = s.webkitMaskRepeat = 'no-repeat';
    const band = blur.current?.style;
    if (band) { const bm = phase === 'loader' ? 'none' : bandMask(v); band.maskImage = band.webkitMaskImage = bm; }
    const l = loader.current?.style;
    if (l) { const lm = phase === 'in' || phase === 'retreat' ? boardMask('out', v) : 'none'; l.maskImage = l.webkitMaskImage = lm; }
  };
  useEffect(() => p.on('change', paint));

  useLayoutEffect(() => {
    if (phase === 'idle') { last.current = phase; setBox(null); paint(); return; }
    setBox(viewBox(bar()));
    const l = leg(phase);
    if (!l) { last.current = phase; paint(); return; }
    // a fresh wipe-out starts with the board whole; any other leg runs on from where the last one is. A leg changes the
    // mask's way only at an end (out's 1 and in's 0 are both the cleared area)
    const from = last.current;
    last.current = phase;
    if (phase === 'out' && from === 'idle') p.set(0);
    else if (l.mode !== mode.current) p.set(1 - p.get());
    mode.current = l.mode;
    paint();
    const ms = reduce ? FADE_MS : WIPE_MS;
    const left = Math.abs(l.to - p.get());
    if (left < 1e-3) { p.set(l.to); ended(phase); return; }
    const a = animate(p, l.to, { duration: (ms * left) / 1000, ease: curve(l.mode === 'out' ? ease.away : ease.springOut), onComplete: () => ended(phase) });
    return () => a.stop();
  }, [phase, reduce]); // eslint-disable-line react-hooks/exhaustive-deps

  const on = phase !== 'idle';
  const fixed = box ? { top: box.top, height: box.height, width: box.width } : undefined;
  return (
    <>
      {/* the loader, under the board's layer, in the middle of the cleared box */}
      {(phase === 'loader' || ((phase === 'in' || phase === 'retreat') && hadLoader.current)) && fixed && (
        <div ref={loader} data-wipe-loader className="rm-wipe-loader" style={fixed}><RingLoader still={reduce} /></div>
      )}
      <div ref={area} data-wipe={phase} className={'rm-wipe ' + (className ?? '')} style={on ? { pointerEvents: 'none', position: 'relative', zIndex: 1 } : undefined} aria-busy={on || undefined}>
        {children}
      </div>
      {/* the band's blur, over the board, under the bar */}
      {on && !reduce && phase !== 'loader' && fixed && <div ref={blur} aria-hidden data-wipe-blur className="rm-wipe-blur" style={{ ...fixed, ['--rm-wipe-blur' as string]: `${BLUR_PX}px` }} />}
    </>
  );
}
