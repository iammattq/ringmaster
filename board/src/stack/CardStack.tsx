// CardStack (a levain gap, built in the board for now): the designer's work as a stack (specs/BOARD.md, "The stack").
//   Header: the label, a count, and one button, Show all ⇄ Stack: the only way to spread the stack out or close it.
//   Row (desktop), stacked (D240): a horizontal row whose trailing cards pile at the right edge. Scrolling sideways
//     (a trackpad, a horizontal or Shift wheel, or dragging the row) peels cards off the right pile, right to left,
//     and the cards passed pile at the left end in reverse; positions follow the scroll through a spring (levain's
//     tiltSpring), every quantity continuous, and settle on a whole card at rest. A vertical wheel is the page's.
//     A pile shows its top card and the edges of the ones behind; a card's words show only while nothing covers it.
//     Expanded: every card in a wrapping grid.
//   Pile (phone), stacked: the top card with up to three behind it, offset and scaled; only the top card is live,
//     and swiping it sideways steps to the next. Expanded: the full list (a morph, not a swap).
// A tap opens a card (`onOpen`); while open its place keeps its size and the card itself is elsewhere (the caller's
// dialog shares its layoutId, `layoutId(key)`). Nothing in the stack drags out of it. A swipe is never a tap: past
// TAP_SLOP px it's a swipe.
// `onShown` (T252) is told the keys of the cards face up whenever they change: in the row, the ones in the open (the
// right pile's top the last of them), none under a pile; in the pile, its top card; spread out, the cards at least half
// in the window (an IntersectionObserver: one never scrolled to isn't); none once the stack leaves the page.
import { motion as motionFor, tiltSpring } from '@levain/tokens';
import { afterGone, heldOrder, unreadFirst, useUnread } from './unread';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue, type PanInfo } from 'framer-motion';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { closes } from '../windows';

export interface CardStackProps<T> {
  items: T[];
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  /** The board floats its stack at every width. Row and pile are inline variants. */
  variant: 'row' | 'pile' | 'floating';
  titleOf?: (item: T) => string;
  label: string;
  /** The stack's glyph, before its label. */
  icon?: ReactNode;
  /** A control right after the label (Your work's notifications bell, T59). */
  headExtra?: ReactNode;
  /** The card open elsewhere (its dialog), if any: its place keeps its size, empty. */
  openKey?: string | null;
  onOpen?: (key: string) => void;
  /** The layoutId a card carries (its dialog morphs from it). Default 'stack-' + key. */
  layoutId?: (key: string) => string;
  /** Told what happened, for a debug log. */
  onEvent?: (what: string) => void;
  /** The row's card width to aim for, in px (default 232): a whole number of cards near this wide share the row. */
  cardWidth?: number;
  /** Shown in the stack's place, the full width of the row, when there are no items. */
  empty?: ReactNode;
  /** Told the keys of the cards face up now, each time they change (T252). */
  onShown?: (keys: string[]) => void;
  /** Floating only (T798): where the read items are kept (the project); the bar nudges while any item is unread. */
  readScope?: string;
  /** Floating only (T804): told when the open stack closes (a press held on a card goes then). */
  onClose?: () => void;
  /** A short line in the bar's place for its lead title, while it's given (a press dropped, T804). */
  note?: string;
}

/** The row's cards face up with it scrolled to `o` (T252): those in the open, from the card at the left edge on, the
 *  last of them the right pile's top; a card under either pile isn't. `count` cards share the row, STEP apart. */
export function rowFaceUp(keys: string[], o: number, step: number, count: number) {
  const k = Math.max(0, Math.round(o / step));
  return keys.slice(k, k + count);
}
/** The pile's cards face up, stacked (T252): its top card only. */
export const pileFaceUp = (keys: string[], top: string) => (top && keys.includes(top) ? [top] : []);

/** Spread out (T252), the cards face up are those at least half in the window: watched in `box` while `on`, told in
 *  the stack's order each time one comes or goes. `again` (the keys, the open card) watches the cards afresh. */
export const SPREAD_IN = 0.5;
export function spreadFaceUp(keys: string[], ratios: Map<string, number>) {
  return keys.filter(k => (ratios.get(k) ?? 0) >= SPREAD_IN);
}
function useSpread(box: RefObject<HTMLElement | null>, on: boolean, keys: string[], again: string, tell: (k: string[]) => void) {
  useEffect(() => {
    const el = box.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') return;
    const ratios = new Map<string, number>();
    const io = new IntersectionObserver(es => {
      for (const e of es) { const k = (e.target as HTMLElement).dataset.stackCard; if (k) ratios.set(k, e.isIntersecting ? e.intersectionRatio : 0); }
      tell(spreadFaceUp(keys, ratios));
    }, { threshold: [0, SPREAD_IN, 1] });
    el.querySelectorAll('[data-stack-card]').forEach(c => io.observe(c));
    return () => io.disconnect();
  }, [on, again]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Tells `onShown` the keys, only when they change, and none as the stack leaves the page. */
function useShown(onShown: ((keys: string[]) => void) | undefined) {
  const tell = useRef(onShown);
  tell.current = onShown;
  const last = useRef('');
  useEffect(() => () => { tell.current?.([]); }, []);
  return (keys: string[]) => {
    const k = keys.join('\n');
    if (k === last.current) return;
    last.current = k;
    tell.current?.(keys);
  };
}

/** Past this many px a press is a swipe, never a tap. */
const TAP_SLOP = 8;

export function CardStack<T>(p: CardStackProps<T>) {
  if (p.variant === 'floating') return <FloatingStack {...p} />;
  return <InlineStack {...p} />;
}

function InlineStack<T>(p: CardStackProps<T>) {
  const [expanded, setExpanded] = useState(false);
  const n = p.items.length;
  const toggle = () => { setExpanded(e => !e); p.onEvent?.(expanded ? 'stacked' : 'shown all'); };
  return (
    // the head is as tall as a column's (Board.tsx Column: h-8, text centred), with the same room under it
    <section aria-label={p.label} data-stack={p.variant} data-expanded={expanded} className="space-y-3xs">
      <div className="flex h-8 items-center gap-2xs px-3xs">
        {p.icon}
        <h2 className="type-label">{p.label} <span className="text-[var(--color-text-faint)]">{n}</span></h2>
        {p.headExtra}
        {n > 1 && (
          <button type="button" onClick={toggle} aria-expanded={expanded} className="stack-toggle type-caption ml-auto rounded-full px-2xs py-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)]">
            {expanded ? 'Stack' : `Show all ${n}`}
          </button>
        )}
      </div>
      {p.variant === 'row' ? <Row {...p} expanded={expanded} /> : <Pile {...p} expanded={expanded} />}
    </section>
  );
}

/** The card a tap opens; with `swipe` it can be pulled sideways (a pile's top card). A press that travelled past TAP_SLOP is never a tap. */
function Live({ id, layoutId, open, swipe, onOpen, onEvent, onFling, children }: {
  id: string; layoutId: string; open: boolean; swipe: boolean; onOpen?: (k: string) => void
  onEvent?: (w: string) => void; onFling?: (info: PanInfo) => void; children: ReactNode
}) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const moved = useRef(false);
  const down = useRef({ x: 0, y: 0 });
  useLayoutEffect(() => { if (!open && box.current) setHeight(box.current.offsetHeight); });
  if (open) return <div style={{ height }} aria-hidden />;
  return (
    <motion.div ref={box} data-stack-card={id} layoutId={layoutId} transition={motionFor('collapse', reduce)}
      drag={swipe ? 'x' : false} dragSnapToOrigin dragElastic={0.6} whileDrag={swipe ? { scale: 1.03, zIndex: 50 } : undefined} className="cursor-pointer touch-pan-y"
      onPointerDown={e => { moved.current = false; down.current = { x: e.clientX, y: e.clientY }; }}
      onDrag={(_, info) => { if (Math.hypot(info.offset.x, info.offset.y) > TAP_SLOP) moved.current = true; }}
      onDragEnd={(_, info) => onFling?.(info)}
      // a press that travelled is never a tap, swiping or not (with swiping off, onDrag never says so)
      onTap={(_, info) => { if (moved.current || Math.hypot(info.point.x - down.current.x - window.scrollX, info.point.y - down.current.y - window.scrollY) > TAP_SLOP) return; onEvent?.(`${id} opened`); onOpen?.(id); }}>
      {children}
    </motion.div>
  );
}

/* ---------------- Row ---------------- */

const GAP = 12;
const PEEK = 9, DEPTH = 3; // how far each card behind shows, and how many show

type Geo = { left: number; right: number; W: number; STEP: number };

/** Where card i sits for scroll offset o, before covering: its slot, or in a pile at either end (d: how far under its pile's top). */
function slot(i: number, o: number, g: Geo) {
  const natural = g.left + i * g.STEP - o;
  const side = natural < g.left - 0.5 ? 'left' : 'right';
  const d = side === 'left' ? (g.left - natural) / g.STEP : Math.max(0, (natural - g.right) / g.STEP);
  const shown = Math.min(d, DEPTH), scale = 1 - shown * 0.04;
  const x = side === 'left' ? g.left - shown * PEEK : natural > g.right ? g.right + shown * PEEK : natural;
  // a piled card shrinks towards its pile's outer side, so its edge peeks out there (PEEK px per card behind)
  const lo = side === 'left' ? x : x + g.W * (1 - scale), hi = side === 'left' ? x + g.W * scale : x + g.W;
  return { side, d, x, scale, lo, hi };
}

/**
 * Where card i sits for scroll offset o (D240), and how it looks. The row's cards sit side by side; what doesn't fit
 * piles at the right; scrolling peels cards off the right pile, right to left, and the cards passed pile at the left
 * end in reverse, the most recently passed on top. A pile shows its top card and the edges of up to DEPTH behind it.
 * A card's words show only while nothing covers it, so a pile never shows a slice of a card with its text cut off.
 */
function place(i: number, o: number, n: number, g: Geo) {
  const me = slot(i, o, g);
  // what covers it: on the right, the card before it (above it); on the left, the card after it
  const j = me.side === 'left' ? i + 1 : i - 1;
  let cover = 0;
  if (j >= 0 && j < n) {
    const them = slot(j, o, g);
    if (me.side === 'right' && them.side === 'right') cover = them.hi - me.lo;
    if (me.side === 'left') cover = me.hi - them.lo;
  }
  return {
    x: me.x,
    scale: me.scale,
    opacity: me.d > DEPTH + 0.5 ? Math.max(0, 1 - (me.d - DEPTH - 0.5) * 2) : 1,
    content: Math.min(1, Math.max(0, 1 - cover / 12)),
    // the open cards over the right pile, from left to right; both over the left pile, whose latest passed is on top
    z: me.side === 'left' ? 100 + i : 1000 - i,
    // under its pile's top it takes no taps
    live: me.d < 0.5,
    origin: me.side === 'left' ? '0% 50%' : '100% 50%',
  };
}

function Row<T>({ items, getKey, renderItem, expanded, openKey, onOpen, layoutId = k => 'stack-' + k, onEvent, cardWidth = 232, empty, onShown }: CardStackProps<T> & { expanded: boolean }) {
  const reduce = useReducedMotion();
  // the row is as tall as its tallest card (they sit absolutely, so it can't size itself)
  const [rowHeight, setRowHeight] = useState(112);
  const measure = (el: HTMLElement | null) => { if (!el) return; const h = Math.max(...[...el.querySelectorAll<HTMLElement>('[data-stack-card]')].map(c => c.offsetHeight), 0); if (h && Math.abs(h - rowHeight) > 1) setRowHeight(h); };
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { setWidth(el.clientWidth); measure(el); });
    ro.observe(el);
    setWidth(el.clientWidth);
    measure(el);
    el.querySelectorAll('[data-stack-card]').forEach(c => ro.observe(c));
    return () => ro.disconnect();
  }, [expanded, items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // the box is the content width plus a pile's room at each end (it reaches into the gutters). A whole number of cards,
  // as near cardWidth wide as can be, share the content width, so at rest the last one in the open is the right pile's
  // top, whole, and nothing is cut.
  const left = DEPTH * PEEK, inner = Math.max(0, width - 2 * left);
  const count = Math.max(1, Math.round((inner + GAP) / (cardWidth + GAP)));
  const W = Math.max(1, (inner - (count - 1) * GAP) / count), STEP = W + GAP;
  const g: Geo = { left, right: left + (count - 1) * STEP, W, STEP };
  const n = items.length;
  const max = Math.max(0, (n - count) * STEP);
  const o = useMotionValue(0);
  const spring = useSpring(o, tiltSpring);
  const at = reduce ? o : spring;
  const clamp = (v: number) => Math.min(max, Math.max(0, v));
  // at rest the row sits on a whole card, so both piles show only edges
  const settle = () => o.set(clamp(Math.round(o.get() / STEP) * STEP));
  useEffect(() => { settle(); }, [max, STEP]); // eslint-disable-line react-hooks/exhaustive-deps

  // the cards face up (T252), as the row scrolls (its target, not the spring) and as cards come and go
  const shown = useShown(onShown);
  const keys = items.map(getKey), keyList = keys.join('\n');
  useEffect(() => {
    if (expanded) return;
    const tell = () => shown(width ? rowFaceUp(keys, o.get(), STEP, count) : []);
    tell();
    return o.on('change', tell);
  }, [keyList, expanded, STEP, count, width]); // eslint-disable-line react-hooks/exhaustive-deps
  const grid = useRef<HTMLDivElement>(null);
  useSpread(grid, expanded, keys, keyList + '\n' + openKey, shown);

  // a sideways wheel (a trackpad's two fingers, a tilt wheel, Shift and the wheel) scrolls the row, and it settles on
  // a whole card once the wheel stops. A vertical wheel is left alone: it scrolls the page (D242: the page scrolls as
  // one), whatever the pointer is over.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const next = clamp(o.get() + e.deltaX);
      if (next !== o.get()) { e.preventDefault(); o.set(next); }
      clearTimeout(quiet); quiet = setTimeout(settle, 160);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('wheel', wheel); clearTimeout(quiet); };
  }, [max, STEP, expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  // dragging the row scrolls it too, from its background or from a card (a press that travelled is never a tap)
  const pan = (e: React.PointerEvent) => {
    const id = e.pointerId, x0 = e.clientX, o0 = o.get();
    const move = (ev: PointerEvent) => { if (ev.pointerId === id) o.set(clamp(o0 - (ev.clientX - x0))); };
    // the browser may take the gesture for itself (a touch that turns into a page scroll): that ends the pan too
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      settle(); onEvent?.(`row at ${Math.round(o.get())}`);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const live = (it: T) => (
    <Live id={getKey(it)} layoutId={layoutId(getKey(it))} open={openKey === getKey(it)} swipe={false} onOpen={onOpen} onEvent={onEvent}>
      {renderItem(it)}
    </Live>
  );
  if (n === 0 && empty) return (
    <div ref={box} style={{ marginInline: -left, paddingInline: left, paddingBlock: 4 }}><div>{empty}</div></div>
  );
  if (expanded) return (
    <div ref={grid} role="list" className="flex flex-wrap gap-[12px]">
      {items.map(it => <div role="listitem" key={getKey(it)} style={{ width: W }}>{live(it)}</div>)}
    </div>
  );
  return (
    // isolate: the piles' z-indexes stay inside the row, never over a dialog. It reaches a pile's room into each
    // gutter, so at rest its cards line up with the columns below and the piles' edges sit in the gutters.
    <div ref={box} role="list" onPointerDown={pan} style={{ height: rowHeight + 8, marginInline: -left }} className="relative isolate cursor-grab touch-pan-y overflow-hidden active:cursor-grabbing">
      {items.map((it, i) => (
        <RowSlot key={getKey(it)} i={i} n={n} at={at} g={g}>{live(it)}</RowSlot>
      ))}
    </div>
  );
}

function RowSlot({ i, n, at, g, children }: { i: number; n: number; at: MotionValue<number>; g: Geo; children: ReactNode }) {
  const at_ = (v: number) => place(i, v, n, g);
  const x = useTransform(at, v => at_(v).x);
  const scale = useTransform(at, v => at_(v).scale);
  const opacity = useTransform(at, v => at_(v).opacity);
  const content = useTransform(at, v => at_(v).content);
  const zIndex = useTransform(at, v => at_(v).z);
  const transformOrigin = useTransform(at, v => at_(v).origin);
  // a card under its pile's top takes no press (stopped before it reaches the card)
  const inert = (e: React.PointerEvent) => { if (!at_(at.get()).live) e.stopPropagation(); };
  return (
    <motion.div role="listitem" onPointerDownCapture={inert} style={{ x, scale, opacity, zIndex, width: g.W, transformOrigin, '--stack-content': content } as never}
      className="absolute left-0 top-1 [&_[data-stack-card]>*>*]:[opacity:var(--stack-content)]">
      {children}
    </motion.div>
  );
}

/* ---------------- Pile ---------------- */

function Pile<T>({ items, getKey, renderItem, expanded, openKey, onOpen, layoutId = k => 'stack-' + k, onEvent, empty, onShown }: CardStackProps<T> & { expanded: boolean }) {
  const reduce = useReducedMotion();
  // the top card by its key, so it stays on top as cards come and go; a card new at the head (just parked) takes it
  const keys = items.map(getKey), n = items.length;
  const [topKey, setTopKey] = useState<string | null>(keys[0] ?? null);
  const [seen, setSeen] = useState(keys);
  if (keys.join() !== seen.join()) {
    setSeen(keys);
    if (keys[0] && !seen.includes(keys[0])) setTopKey(keys[0]);
  }
  const first = Math.max(0, keys.indexOf(topKey ?? ''));
  // the pile's order: the top card first, then the ones behind it
  const order = items.map((_, k) => items[(first + k) % n]!);
  const morph = motionFor('morph', reduce);
  const step = (dir: number) => { setTopKey(getKey(order[dir < 0 ? 1 : n - 1]!)); onEvent?.(`stepped ${dir < 0 ? 'on' : 'back'}`); };
  // stacked, the pile is as tall as its top card, plus the edges of the ones behind it. Watched by the top card's key
  // (T162): a top card replaced in place (its index and n unchanged) left the observer on the removed one, which
  // reports 0 as it leaves, and the pile shrank to nothing under the new card. The ref sits on a plain div (T164): on a
  // motion.div, framer-motion sets it only as the element mounts, so a card that came up to the top (a swipe, an
  // answered top) was never watched and the pile kept the old top's height
  const topBox = useRef<HTMLDivElement>(null);
  const [topHeight, setTopHeight] = useState(96);
  const top = n ? getKey(order[0]!) : '';
  useLayoutEffect(() => {
    const el = topBox.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTopHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [top]);
  // the cards face up (T252): the top one; spread out, those in the window
  const shown = useShown(onShown);
  useEffect(() => { if (!expanded) shown(pileFaceUp(keys, top)); }, [keys.join('\n'), top, expanded]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useRef<HTMLDivElement>(null);
  useSpread(list, expanded, keys, keys.join('\n') + '\n' + openKey, shown);

  // after every hook: an early return above them gave React #300 when the last item cleared
  if (n === 0 && empty) return <>{empty}</>;
  return (
    <motion.div ref={list} role="list" layout transition={morph} data-top={top}
      className={expanded ? 'flex flex-col gap-2xs' : 'relative'} style={expanded ? undefined : { height: topHeight + Math.min(n - 1, DEPTH) * 10 }}>
      {order.map((it, k) => {
        const id = getKey(it), d = Math.min(k, DEPTH), isTop = k === 0;
        return (
          // stacked: the cards behind sit lower and smaller, past the third out of sight, and take no taps
          <motion.div role="listitem" key={id} layout transition={morph} aria-hidden={!expanded && !isTop ? true : undefined}
            // a card behind takes the top card's height and shows only its edge (its words hidden): a taller one is cut, so
            // it never shows below the pile, and a shorter one grows (min-height beats a stack card's fixed height), so
            // its edge still shows under a taller top (a look and its decide, T36)
            className={expanded ? 'relative' : 'absolute inset-x-0 top-0' + (isTop ? '' : ' [&_[data-stack-card]>*]:h-(--pile-h) [&_[data-stack-card]>*]:min-h-(--pile-h) [&_[data-stack-card]>*]:overflow-hidden [&_[data-stack-card]>*>*]:opacity-0')}
            style={{ zIndex: n - k, transformOrigin: '50% 0%', pointerEvents: expanded || isTop ? 'auto' : 'none', '--pile-h': topHeight + 'px' } as never}
            animate={expanded ? { y: 0, scale: 1, opacity: 1 } : { y: d * 10, scale: 1 - d * 0.05, opacity: k > DEPTH ? 0 : 1 }}>
            <div ref={isTop ? topBox : undefined}>
              <Live id={id} layoutId={layoutId(id)} open={openKey === id} swipe={!expanded && isTop} onOpen={onOpen} onEvent={onEvent}
                // flung sideways, the top card goes to the back of the pile (it springs home behind the next one)
                onFling={info => { if (!expanded && isTop && n > 1 && (Math.abs(info.offset.x) > 90 || Math.abs(info.velocity.x) > 500)) step(Math.sign(info.offset.x)); }}>
                {renderItem(it)}
              </Live>
            </div>
          </motion.div>
        );
      })}
    </motion.div>
  );
}

/** How many cards a fan shows behind its front one: For you's. */
const BEHIND = 4;
/**
 * A vertical fan's gestures, For you's and the Flow map's Queued (T1051): the front card, `keys[index]`, falls away as the
 * next comes (a swipe down, a wheel down, ↓) or the last rises over it, round and round. `show` brings a card to the front;
 * a wheel anywhere on `layer` turns the fan. `hand` goes on the box around the cards, `card(i, press)` on each card: a
 * press on one behind brings it to the front, on the front one is `press`. A drag is never a press.
 */
function useFan(keys: string[], index: number, active: boolean, reduce: boolean | null, show: (key: string) => void, layer: RefObject<HTMLElement | null>, behind = BEHIND) {
  const n = keys.length;
  const [move, setMove] = useState({ away: '', rising: '' });
  const step = (delta: number) => {
    if (!active || n < 2) return;
    const next = keys[(index + delta + n) % n]!;
    if (!reduce) setMove({ away: delta > 0 ? keys[index]! : '', rising: delta < 0 ? next : '' });
    show(next);
  };

  // One wheel gesture per notch or trackpad burst. For you's sheet absorbs the wheel over its scrim too.
  const wheel = useRef({ at: -Infinity, sum: 0 });
  useEffect(() => {
    if (!active) return;
    const el = layer.current!;
    const turn = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      const w = wheel.current;
      if (e.timeStamp - w.at > 150) w.sum = 0;
      w.at = e.timeStamp;
      if (Number.isNaN(w.sum)) return;
      w.sum += e.deltaY * (e.deltaMode ? 40 : 1);
      if (Math.abs(w.sum) >= 40) { step(Math.sign(w.sum)); w.sum = NaN; }
    };
    el.addEventListener('wheel', turn, { passive: false });
    return () => el.removeEventListener('wheel', turn);
  }, [active, index, keys.join('\n')]);

  const drag = useRef<{ id: number; y: number; start: number; at: number; card: HTMLElement } | null>(null);
  const moved = useRef(false);
  const release = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    d.card.style.transform = '';
    d.card.style.opacity = '';
    d.card.removeAttribute('data-drag');
    const dy = d.y - d.start;
    if (moved.current && e.type === 'pointerup' && (Math.abs(dy) > Math.min(64, d.card.offsetHeight * .22)
      || Math.abs(dy) > (e.timeStamp - d.at) * .5)) step(Math.sign(dy));
  };
  const hand = {
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.start;
      if (!moved.current && Math.abs(dy) < TAP_SLOP) return;
      moved.current = true;
      d.y = e.clientY;
      d.card.setPointerCapture(e.pointerId);
      d.card.setAttribute('data-drag', '');
      d.card.style.transform = `translateY(${dy > 0 ? dy : dy * .3}px)`;
      d.card.style.opacity = String(1 - Math.min(1, Math.max(0, dy / d.card.offsetHeight)) * .5);
    },
    onPointerUp: release, onPointerCancel: release,
  };
  const card = (i: number, press: (key: string) => void) => {
    const key = keys[i]!, depth = (i - index + n) % n;
    return {
      'data-depth': depth, hidden: depth > behind && key !== move.away,
      className: 'fy-deck-card' + (key === move.away ? ' fy-away' : key === move.rising ? ' fy-rise' : ''),
      onAnimationEnd: (e: React.AnimationEvent) => { if (e.target === e.currentTarget) setMove({ away: '', rising: '' }); },
      style: { '--d': Math.min(depth, behind), zIndex: n - depth, opacity: depth > behind ? 0 : 1 } as React.CSSProperties,
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        moved.current = false;
        if (!depth && n > 1 && e.isPrimary && e.button === 0) {
          drag.current = { id: e.pointerId, start: e.clientY, y: e.clientY, at: e.timeStamp, card: e.currentTarget };
        }
      },
      onClickCapture: (e: React.MouseEvent) => {
        // a swipe or drag through the stack never presses a card's button (T804)
        if (moved.current && e.detail) { e.stopPropagation(); e.preventDefault(); }
      },
      onClick: (e: React.MouseEvent) => {
        if (moved.current && e.detail) return;
        if (depth) step(depth);
        else press(key);
      },
    };
  };
  return { step, hand, card };
}

// The board's floating stack (T792). A count increase pulses once, never on mount or removal. The bar's badge counts the
// unread items and goes once all are read (T837); its accessible name says both counts. While an item in it is
// unread (T798: not yet opened, nor the open stack's front card) the closed bar nudges every few seconds (board.css).
// Nothing waiting (T813), the bar is gone: HIDE_AFTER with none, it slides off the screen's bottom (an emptied open
// stack has closed by then), and an arrival slides it back up and nudges at once in place of the pulse. Empty at mount,
// it's simply not there. The bar stays, or comes back, while it has a `note` to show (T804's dropped press).
// The board's bottom room for it follows `data-gone` (board.css).
// Over an idea's chat it's a circle above the message box (T1045): its place and look are all board.css's, by what the
// chat says on the page's root; `data-folding` is the way back from the open stack, while the bar moves to its place.
export const HIDE_AFTER = 1000;
/** Counts the presses that go to an idea's chat. One while the stack is open ("Go to its card", a prototype's option, an
 *  idea's chip, an answer's Drop, which asks in the chat) closes it (T1045: it's on Ideas as well, so it doesn't go by
 *  itself). An idea the board picks by itself, one just sent, isn't counted: the stack is still in use. */
export const WentToIdea = createContext(0);
function FloatingStack<T>(p: CardStackProps<T>) {
  const reduce = useReducedMotion();
  const bar = useRef<HTMLButtonElement>(null);
  const n = p.items.length;
  const last = useRef(n);
  const [expanded, setExpanded] = useState(false);
  const open = expanded && n > 0;
  const [wasOpen, setWasOpen] = useState(open), [folding, setFolding] = useState(false);
  if (open !== wasOpen) { setWasOpen(open); setFolding(wasOpen); }
  useEffect(() => {
    if (!folding) return;
    const t = setTimeout(() => setFolding(false), 500);
    return () => clearTimeout(t);
  }, [folding]);
  const went = useContext(WentToIdea);
  useLayoutEffect(() => { if (went && expanded) { setExpanded(false); p.onClose?.(); } }, [went]); // eslint-disable-line react-hooks/exhaustive-deps
  const idle = !n && !p.note;
  const [gone, setGone] = useState(idle);
  const [arrived, setArrived] = useState(false);
  useLayoutEffect(() => {
    const el = bar.current!;
    if (!n) setExpanded(false);
    if (n > last.current || !n) {
      el.classList.remove('fy-pulse');
      if (n && gone) {
        setGone(false);
        setArrived(true);
      } else if (n) {
        setArrived(false);
        void el.offsetWidth;
        el.classList.add('fy-pulse');
      }
    }
    last.current = n;
  }, [n]);
  useLayoutEffect(() => { if (!idle) setGone(false); }, [idle]);
  useEffect(() => {
    if (!idle || gone) return;
    const t = setTimeout(() => { setGone(true); setArrived(false); }, HIDE_AFTER);
    return () => clearTimeout(t);
  }, [idle, gone]);
  const deck = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState('');
  // unread first (T805); open, the order it opened with holds (`held`), so reading a card never moves it under the finger,
  // and so do its amber edges (`marked`, the unread as it opened): the front card is read as it shows, and its edge stays
  const [held, setHeld] = useState<string[]>([]);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const raw = p.items.map(p.getKey);
  const active = open && !p.openKey;
  const opened = open ? heldOrder(held, raw) : null;
  const front = opened?.[Math.max(0, opened.indexOf(current))];
  const reading = [...(p.openKey && raw.includes(p.openKey) ? [p.openKey] : []), ...(active && front ? [front] : [])];
  const unreadKeys = useUnread(p.readScope, raw, reading), unread = new Set(unreadKeys);
  const keys = opened ?? unreadFirst(raw, unreadKeys);
  const items = keys.map(k => p.items[raw.indexOf(k)]!);
  // the front card answered and gone (T804): the one after it comes to the front, not the first
  const was = useRef<string[]>([]);
  const index = keys.includes(current) ? keys.indexOf(current) : Math.max(0, keys.indexOf(afterGone(was.current, current, keys) ?? ''));
  const top = keys[index];
  useEffect(() => { was.current = keys; if (open && top && top !== current) setCurrent(top); });
  const shown = useShown(p.onShown);
  useEffect(() => { shown(active && top ? [top] : []); }, [active, top]);
  useLayoutEffect(() => {
    if (!active) return;
    deck.current?.focus({ preventScroll: true });
  }, [active, top]);
  // a card's button pressed and gone with the press (T804: its answers give way to Undo, and Undo to them): the deck
  // keeps the focus, so the keys still work
  useLayoutEffect(() => {
    if (active && (!document.activeElement || document.activeElement === document.body)) deck.current?.focus({ preventScroll: true });
  });
  const close = () => {
    setExpanded(false);
    p.onClose?.();
    bar.current?.focus({ preventScroll: true });
  };
  const openCard = (key: string) => p.onOpen?.(key);
  const layer = useRef<HTMLElement>(null);
  const { step, hand, card } = useFan(keys, index, active, reduce, setCurrent, layer);
  const lead = n ? p.titleOf?.(items[0]!) : 'Nothing waiting';
  const name = `${p.label}, ${n ? `${n} item${n > 1 ? 's' : ''}` : 'nothing waiting'}${unread.size ? `, ${unread.size} unread` : ''}`;
  return (
    <section ref={layer} data-stack="floating" className="fy-floating" data-open={open} aria-label={gone ? undefined : p.label}
      data-gone={gone || undefined} data-folding={folding || undefined} data-arrived={arrived || undefined}
      role={open ? 'dialog' : undefined} aria-modal={open || undefined} inert={!!p.openKey}
      onKeyDown={e => {
        if (!active) return;
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowDown') step(1);
        else if (e.key === 'ArrowUp') step(-1);
        else if ((e.key === 'Enter' || e.key === ' ') && e.target === deck.current) openCard(top!);
        else if (e.key === 'Tab') {
          const stops = [bar.current!, deck.current!, ...deck.current!.querySelectorAll<HTMLElement>('[data-depth="0"] button')];
          stops[(stops.indexOf(e.target as HTMLElement) + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
        } else return;
        e.preventDefault();
      }}>
      <div className="fy-scrim" onClick={closes('for-you', close)} aria-hidden />
      <button type="button" ref={bar} className="fy-bar" aria-label={name} aria-expanded={open} disabled={!n} data-empty={!n} data-unread={unread.size > 0}
        onAnimationEnd={e => { if (e.animationName === 'fy-pulse') e.currentTarget.classList.remove('fy-pulse'); }}
        onClick={() => {
          if (open) return close();
          setHeld(keys);
          setMarked(unread);
          setArrived(false); // the nudge's own 1.2 s delay again from here (T813)
          setCurrent(keys[0] ?? '');
          setExpanded(true);
        }}>
        <span className="fy-bar-glyph">{p.icon}</span>
        <span className="fy-bar-word">{p.label}</span>
        {unread.size > 0 && <span className="fy-bar-n">{unread.size}</span>}
        {/* T814: folded away at rest; a hover, keyboard focus, a note or the open stack unfolds it (board.css) */}
        <span className="fy-bar-more"><span className="fy-bar-in">
          {p.note ? <span className="fy-bar-lead" role="status" data-stack-note>{p.note}</span> : <span className="fy-bar-lead">{lead}</span>}
          <span className="fy-bar-up" aria-hidden>⌃</span>
        </span></span>
      </button>
      <div ref={deck} className="fy-deck" inert={!open} tabIndex={0} role="group"
        aria-label="Up and down arrows change cards. Enter opens the front card."
        {...hand}>
        <span className="sr-only" aria-live="polite">{active && `${index + 1} of ${n}. ${p.titleOf?.(items[index]!)}`}</span>
        {items.map((item, i) => {
          const key = keys[i]!, depth = (i - index + n) % n;
          return (
            <div key={key} {...card(i, openCard)} data-unread={marked.has(key) || (unread.has(key) && !held.includes(key)) || undefined} aria-hidden={depth !== 0}>
              {p.openKey !== key && <motion.div data-stack-card={key} inert={depth !== 0}
                layoutId={open && !depth ? p.layoutId?.(key) : undefined} transition={motionFor('collapse', reduce)}
                onClickCapture={e => {
                  if ((e.target as Element).closest('[data-idea]')) close();
                }}>
                {p.renderItem(item)}
              </motion.div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The window's height, as it changes. */
const windowHeight = (update: () => void) => { window.addEventListener('resize', update); return () => window.removeEventListener('resize', update); };
/**
 * A fan of low cards in a panel (T1051: the Flow map's Queued), each one a button named `nameOf`: For you's gestures, with
 * nothing over the page and nothing unread. It opens on `start`, takes the focus so ↑ and ↓ work at once, and keeps its
 * place while a card's window is open over it. As many cards show behind the front one as the window has room for, up to
 * five and none on a phone on its side; the rest are in the fan for a screen reader too, unseen.
 */
export function FanStack<T>({ items, getKey, nameOf, renderItem, label, start, onOpen, onClose }: {
  items: T[]; getKey: (item: T) => string; nameOf: (item: T) => string; renderItem: (item: T, front: boolean) => ReactNode;
  label: string; start?: string; onOpen: (key: string) => void; onClose?: () => void;
}) {
  const reduce = useReducedMotion(), box = useRef<HTMLElement>(null);
  const keys = items.map(getKey), n = keys.length;
  const [current, setCurrent] = useState(start ?? keys[0] ?? '');
  // the front card gone from the queue: the one after it comes to the front, as in For you
  const was = useRef<string[]>([]);
  const index = keys.includes(current) ? keys.indexOf(current) : Math.max(0, keys.indexOf(afterGone(was.current, current, keys) ?? ''));
  const top = keys[index];
  useEffect(() => { was.current = keys; if (top && top !== current) setCurrent(top); });
  const behind = Math.min(5, Math.max(0, Math.floor((useSyncExternalStore(windowHeight, () => window.innerHeight, () => 900) - 400) / 54)));
  const { step, hand, card } = useFan(keys, index, n > 1, reduce, setCurrent, box, behind);
  const front = () => box.current?.querySelector<HTMLElement>('[data-depth="0"]')?.focus({ preventScroll: true });
  // never from where the designer types: only from the map (its panel is in it), or from nowhere
  useLayoutEffect(() => { const now = document.activeElement; if (!now || now === document.body || now.closest('.flow-map')) front(); }, []);
  // the focus goes with the front card, only while it is in the fan, or was on one that has just left it
  const held = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const now = document.activeElement;
    if (box.current?.contains(now) || now === document.body && held.current && !held.current.isConnected) front();
  }, [top]);
  return <section ref={box} className="low-fan" data-stack="fan" aria-label={label} style={{ '--behind': Math.min(n - 1, behind) } as React.CSSProperties} {...hand}
    onFocus={e => { held.current = e.target; }}
    onKeyDown={e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowUp') step(-1);
      else if (e.key === 'Escape' && onClose) onClose();
      else return;
      e.preventDefault();
    }}>
    {items.map((item, i) => {
      const { hidden: _, onClick, ...props } = card(i, onOpen), key = keys[i]!, depth = props['data-depth'];
      return <button key={key} type="button" {...props} data-row={key} aria-label={nameOf(item)} tabIndex={depth ? -1 : 0}
        // pressed with no pointer (a screen reader's press), one behind opens too
        onClick={e => { if (depth && !e.detail) { setCurrent(key); onOpen(key); } else onClick(e); }}>
        {renderItem(item, !depth)}
      </button>;
    })}
  </section>;
}
