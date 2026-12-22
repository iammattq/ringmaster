// T823: the Flow map's camera, free as a whiteboard's. The view stays where a gesture leaves it: no station, no level.
import { useLayoutEffect, useRef, useState } from 'react';
import { duration } from '@levain/tokens';
import { layout } from './layout';
import { clamp, smooth } from './Trains';

/** The world group's transform, in viewBox units. */
export type View = { x: number; y: number; scale: number };
const whole: View = { x: 0, y: 0, scale: 1 };
export const isWhole = (v: View) => !v.x && !v.y && v.scale === 1;

/** The part of the svg you can see, in viewBox units, and how far the page scrolls above and below where it is. */
export type Room = { left: number; right: number; top: number; bottom: number; above: number; below: number };

const MOST = 4;
/** Up to here the phone's map is as good as whole: one finger scrolls the page. A pinch back out seldom ends at 1 exactly. */
const PAGED = 1.05;
/** The least scale: 0.6 of the fitted map, or less where the phone's whole map needs it to fit its screen. */
export function least(phone: boolean, room: Room) {
  return phone ? Math.min(.6, Math.max(.3, (room.bottom - room.top) / layout(phone).height)) : .6;
}

/** To `scale`, with the point of the map under `at` staying under it. */
export function zoomAt(v: View, [px, py]: readonly [number, number], scale: number): View {
  const k = scale / v.scale;
  return { x: px - (px - v.x) * k, y: py - (py - v.y) * k, scale };
}

/** The next scale the buttons and keys stop at, in (1) or out (-1). */
export function step(scale: number, way: number, min: number) {
  const stops = [min, 1, 1.7, 2.8, MOST];
  return (way > 0 ? stops.find(s => s > scale * 1.02) : stops.findLast(s => s < scale / 1.02)) ?? scale;
}

/**
 * Keeps the map from leaving the screen: the middle of what you see stays over the map. On the phone, whose full map
 * scrolls with the page, that loosens in from exactly the page's own reach (PAGED), so zooming back out meets the full map.
 */
export function bound(v: View, phone: boolean, room: Room): View {
  if (room.right <= room.left || room.bottom <= room.top) return v; // not on screen
  const { width, height } = layout(phone), pad = phone ? 40 : 80, s = v.scale;
  const loose = phone ? clamp((s - PAGED) / .45) : 1;
  const hold = (at: number, size: number, middle: number, first: number, last: number) => {
    const tight = [Math.min(first, last), Math.max(first, last)], wide = [middle - (size - pad) * s, middle - pad * s];
    const [lo, hi] = tight.map((t, i) => t + (wide[i] - t) * loose);
    return Math.min(hi, Math.max(lo, at)) || 0; // never -0
  };
  return {
    x: hold(v.x, width, (room.left + room.right) / 2, 0, width * (1 - s)),
    y: hold(v.y, height, (room.top + room.bottom) / 2, room.above, height * (1 - s) - room.below),
    scale: s,
  };
}

/** What shows at a scale, each 0 to 1 over a short stretch of it: chips for cars about 1.4×, who works on each card
 *  from 1.5×, each card's details about 2.4×. */
export function detail(scale: number) {
  const fade = (from: number, to: number) => smooth((scale - from) / (to - from));
  return { items: fade(1.25, 1.55), names: fade(1.5, 1.8), detail: fade(2.2, 2.6) };
}
/** The same as a whole number, for what is either on or off once the map is still (a chip's click, the peeks). */
export const levelOf = (scale: number) => scale < 1.4 ? 0 : scale < 2.4 ? 1 : 2;

/** T807: whether the panel's list under `target` can still scroll by `dy` (down when positive). */
function scrolls(target: Element, dy: number) {
  const list = target.closest('.flow-panel-body');
  if (!list || !dy) return false;
  return dy > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0;
}

const barOf = (map: Element) => map.parentElement?.previousElementSibling;
/** T802: chips fade out off the visible map (above its bar's bottom, past the window's bottom, beside it), and back in as
 *  they return: after each camera frame, each page scroll. T823: by their own place, never their station's: the camera
 *  goes where its node isn't.
 *  T815: once the phone's map is still, no chip on a lane is left partly past its bottom or under the For you bar, `over`
 *  (T816: the bar floats over the map, so what's beside it shows). While it moves, one goes only once none of it is on the
 *  map, and comes in only if it also stays at `rest`, where the move ends: no chip fades both ways. */
function cull(map: SVGSVGElement | null, over: DOMRect | undefined, phone: boolean, now: View, rest: View, moving: boolean) {
  if (!map?.isConnected) return;
  const box = map.getBoundingClientRect(), matrix = map.getScreenCTM?.();
  const bar = barOf(map)?.getBoundingClientRect().bottom ?? box.top;
  const top = Math.max(box.top, bar), end = Math.min(box.bottom, innerHeight);
  type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
  const onMap = (r: Box) => r.right > box.left && r.left < box.right && r.bottom > top && r.top < end;
  const atRest = (r: Box): Box => {
    if (rest === now || !matrix) return r;
    const { a, e, f } = matrix, k = rest.scale / now.scale;
    const x = (v: number) => e + a * (rest.x + ((v - e) / a - now.x) * k), y = (v: number) => f + a * (rest.y + ((v - f) / a - now.y) * k);
    return { left: x(r.left), right: x(r.right), top: y(r.top), bottom: y(r.bottom) };
  };
  const judge = (host: Element, parts: (Element | null)[], whole = false) => {
    const boxes = parts.flatMap(part => part ? [part.getBoundingClientRect()] : []), ends = boxes.map(atRest);
    const cut = ({ left, right, top, bottom }: Box) => bottom > end && top < end || !!over && bottom > over.top && left < over.right && right > over.left;
    const stays = ends.some(onMap) && !(whole && cut(ends[0]));
    host.toggleAttribute('data-off', !(moving ? boxes.some(onMap) && (stays || !host.hasAttribute('data-off')) : stays));
  };
  for (const chips of map.querySelectorAll('.stop > .chips')) judge(chips.parentElement!, [chips]);
  // a chip on a lane, and its title once that shows
  const titled = +map.style.getPropertyValue('--detail') > 0;
  for (const chip of map.querySelectorAll('.lane-chip'))
    judge(chip, [chip.querySelector('.ticket > rect'), titled ? chip.querySelector('.member') : null], phone);
}

/** Where the details panel sits, whatever the camera does: under the flow bar's stuck place (flow.css, sticky), and no
 *  taller than the map you can see (T807), less the strip the For you bar and + float in (flow.css). */
function place(map: SVGSVGElement | null) {
  const bar = map && barOf(map);
  if (!bar) return;
  const box = map.getBoundingClientRect(), stuck = (parseFloat(getComputedStyle(bar).top) || 0) + bar.getBoundingClientRect().height;
  const style = map.parentElement!.style;
  style.setProperty('--bar-end', stuck + 'px');
  style.setProperty('--panel-room', Math.min(box.bottom, innerHeight) - Math.max(box.top + 16, stuck + 8) - 8 + 'px');
}

export function useCamera(phone: boolean, instant: boolean) {
  const svg = useRef<SVGSVGElement>(null);
  /** The scale as a percentage, on the home button. */
  const readout = useRef<HTMLSpanElement>(null);
  const view = useRef(whole);
  // Where a running ease ends: the next press of a button or notch of a wheel goes on from there.
  const goal = useRef<View | null>(null);
  // Where the running ease, and the drag or pinch in hand, set out from.
  const origin = useRef(whole), held = useRef(whole);
  const frame = useRef(0);
  const moving = useRef(false);
  // When a drag last moved the map. The click that ends it is no tap.
  const dragged = useRef(-Infinity);
  // What React knows of the camera: nothing while it moves but that it does, so no gesture waits for a render.
  const [still, setStill] = useState(true);
  const [rest, setRest] = useState({ level: 0, free: false, least: false, most: false });
  /** The page has the finger: the phone's map, whole or smaller. */
  const paged = (v: View) => phone && v.scale <= PAGED;

  /** Client coordinates to the svg's viewBox, and how many pixels a unit is. */
  function lens() {
    const m = svg.current!.getScreenCTM();
    const unit = m?.a || 1, left = m?.e ?? 0, top = m?.f ?? 0;
    return { unit, left, top, at: (x: number, y: number) => [(x - left) / unit, (y - top) / unit] as const };
  }
  /** What a gesture works in: the map on screen, less the room the For you bar takes at its bottom (flow.css --cover). */
  function room(): Room {
    const map = svg.current!, cover = parseFloat(getComputedStyle(map).paddingBottom) || 0, box = map.getBoundingClientRect(), { unit, at } = lens();
    const [left, top] = at(box.left, Math.max(box.top, barOf(map)?.getBoundingClientRect().bottom ?? box.top));
    const [right, end] = at(box.right, Math.min(box.bottom, innerHeight) - cover);
    const page = document.documentElement;
    return { left, right, top, bottom: end, above: scrollY / unit, below: Math.max(0, page.scrollHeight - innerHeight - scrollY) / unit };
  }

  /** The phone's For you bar; none of it is over the map once it has slid away. */
  const forYou = useRef<Element | null>(null);
  const hide = () => cull(svg.current, forYou.current?.closest('[data-gone]') ? undefined : forYou.current?.getBoundingClientRect(), phone, view.current, goal.current ?? view.current, moving.current);
  const drawn = useRef(0);
  function draw() {
    const map = svg.current;
    if (!map) return;
    const { x, y, scale } = view.current;
    map.querySelector('g')!.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
    if (scale !== drawn.current) {
      drawn.current = scale;
      const near = Math.max(1, scale), shown = detail(scale);
      const vars = { ...shown, type: near ** -.6, thin: near ** -.8 };
      for (const [name, value] of Object.entries(vars)) map.style.setProperty('--' + name, String(+value.toFixed(4)));
      if (readout.current) readout.current.textContent = Math.round(scale * 100) + '%';
    }
    hide();
  }
  function stop() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    goal.current = null;
  }
  function begin() {
    if (moving.current) return;
    moving.current = true;
    setStill(false);
  }
  /** The map is where it was left. */
  function settle() {
    if (!svg.current) return;
    if (frame.current) { stop(); draw(); }
    moving.current = false;
    let v = view.current;
    // Back at the phone's full map: hand what's panned past its place to the page's own scroll. Nothing moves.
    const slack = layout(phone).height * (1 - v.scale), y = Math.min(Math.max(0, slack), Math.max(Math.min(0, slack), v.y));
    if (paged(v) && y !== v.y) {
      const { unit } = lens(), was = scrollY;
      scrollTo({ top: was + (y - v.y) * unit, behavior: 'instant' });
      const left = v.y + (scrollY - was) / unit; // the page may not go as far
      v = view.current = { ...v, y: Math.abs(left - y) * unit < 1 ? y : left };
      draw();
    }
    setRest({ level: levelOf(v.scale), free: phone ? !paged(v) : !isWhole(v), least: v.scale <= least(phone, room()) * 1.02, most: v.scale >= MOST / 1.02 });
    setStill(true);
    hide();
  }
  /** Follows a gesture: many moves in a frame are one drawing. */
  function follow(next: View) {
    begin();
    goal.current = null;
    view.current = next;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { frame.current = 0; draw(); });
  }
  function ease(target: View, ms: number) {
    const { x, y, scale } = view.current;
    if (!moving.current && x === target.x && y === target.y && scale === target.scale) return;
    begin();
    cancelAnimationFrame(frame.current);
    const start = performance.now();
    origin.current = view.current;
    goal.current = target;
    // x, y and scale move as one: a point still under the pointer at both ends is under it all the way
    const tick = (now: number) => {
      const u = instant ? 1 : 1 - (1 - clamp((now - start) / ms)) ** 3;
      const mix = (a: number, b: number) => u === 1 ? b : a + (b - a) * u;
      const from = origin.current, to = goal.current!;
      view.current = { x: mix(from.x, to.x), y: mix(from.y, to.y), scale: mix(from.scale, to.scale) };
      draw();
      if (u < 1) { frame.current = requestAnimationFrame(tick); return; }
      stop();
      settle();
    };
    if (instant) tick(start); else frame.current = requestAnimationFrame(tick);
  }
  function scaled(v: View, at: readonly [number, number], scale: number, seen = room()) {
    return zoomAt(v, at, Math.min(MOST, Math.max(least(phone, seen), scale)));
  }
  /** A gesture's next view, in bounds. The page may have scrolled the phone's zoomed-out map past them: it goes no
   *  further out, but it never jumps back in under the fingers. */
  function reach(next: View): View {
    const to = bound(next, phone, room()), now = view.current;
    if (!phone || now.scale >= 1) return to;
    return { ...to, y: next.y < to.y ? Math.max(next.y, Math.min(to.y, now.y)) : Math.min(next.y, Math.max(to.y, now.y)) };
  }
  /** The buttons and keys: a step in or out about the middle of what you see. */
  function zoom(way: number) {
    const seen = room(), now = goal.current ?? view.current;
    ease(bound(scaled(view.current, [(seen.left + seen.right) / 2, (seen.top + seen.bottom) / 2], step(now.scale, way, least(phone, seen)), seen), phone, seen), duration.shift);
  }
  function home() { ease(whole, duration.travel); }
  /** The arrow keys, in pixels: a station out of view is within reach of the keyboard too. */
  function nudge(dx: number, dy: number) {
    const { unit } = lens(), now = goal.current ?? view.current;
    ease(bound({ ...now, x: now.x + dx / unit, y: now.y + dy / unit }, phone, room()), duration.quick);
  }

  // new chips and stations (a board push) start right
  useLayoutEffect(() => { hide(); place(svg.current); });
  useLayoutEffect(() => {
    const again = () => { hide(); place(svg.current); };
    // a window that changes size keeps the view, and the map in it
    const resized = () => {
      if (!moving.current && !isWhole(view.current) && !paged(view.current)) view.current = bound(view.current, phone, room());
      draw();
      place(svg.current);
      if (!moving.current) settle();
    };
    window.addEventListener('scroll', again, { passive: true });
    window.addEventListener('resize', resized);
    // T815: a chip eased to a new place on its station's lanes (a board push) counts from where it lands
    const landed = (e: TransitionEvent) => { if (e.propertyName === 'transform') again(); };
    const map = svg.current!;
    map.addEventListener('transitionend', landed);
    return () => { window.removeEventListener('scroll', again); window.removeEventListener('resize', resized); map.removeEventListener('transitionend', landed); };
  }, [phone]);

  useLayoutEffect(() => {
    if (!phone) return;
    // the phone's chips under the For you bar show as it slides away and fade as it is back (T813, T815)
    const bar = forYou.current = svg.current!.closest('[data-shape]')?.querySelector('.fy-bar') ?? null;
    const holder = bar?.closest('.fy-floating');
    if (!bar || !holder) return;
    const leaving = new MutationObserver(hide);
    leaving.observe(holder, { attributeFilter: ['data-gone'] });
    const slid = (e: Event) => { if (e.target === bar && (e as TransitionEvent).propertyName === 'translate') hide(); };
    holder.addEventListener('transitionend', slid);
    // and it covers more of them open, or with a note
    const sized = new ResizeObserver(hide);
    sized.observe(bar);
    hide();
    return () => { forYou.current = null; leaving.disconnect(); sized.disconnect(); holder.removeEventListener('transitionend', slid); };
  }, [phone]);

  // T816: the For you bar slides in or out (T813) or the landing line wraps, so the map has less or more room to
  // fit in. The full map eases to its new fit (flow.css); one you've zoomed or panned stays where it is on the screen, also
  // under a drag, a pinch or an ease: what they set out from and where they go shift with it.
  useLayoutEffect(() => {
    const map = svg.current!;
    let was: { width: number; unit: number; left: number; top: number } | undefined;
    const observer = new ResizeObserver(() => {
      const box = map.getBoundingClientRect(), { unit, left, top } = lens();
      const now = { width: box.width, unit, left: left - box.left, top: top - box.top };
      const moved = was && (was.unit !== unit || was.left !== now.left || was.top !== now.top);
      if (was && moved && was.width === now.width && (moving.current || !isWhole(view.current))) {
        const old = was;
        const kept = ({ x, y, scale }: View) => ({ x: (old.left + x * old.unit - now.left) / unit, y: (old.top + y * old.unit - now.top) / unit, scale: scale * old.unit / unit });
        view.current = kept(view.current);
        held.current = kept(held.current);
        origin.current = kept(origin.current);
        if (goal.current && !isWhole(goal.current)) goal.current = kept(goal.current);
        if (!moving.current && !paged(view.current)) {
          // the scale is of the fit, so a new fit can put it past its ends
          const seen = room();
          view.current = bound(scaled(view.current, [(seen.left + seen.right) / 2, (seen.top + seen.bottom) / 2], view.current.scale, seen), phone, seen);
        }
        draw();
        if (!moving.current && old.unit !== unit) settle();
      }
      was = now;
      place(map);
    });
    observer.observe(map);
    // the line's room can move the fit without resizing it: then only the box around it changes
    observer.observe(map.parentElement!);
    return () => observer.disconnect();
  }, [phone]);

  // The phone's map and the computer's are two layouts: a view of one says nothing of the other.
  useLayoutEffect(() => {
    stop();
    view.current = whole;
    draw();
    settle();
  }, [phone]);

  useLayoutEffect(() => {
    // A pinch can straddle the panel's edge. Its two starts and moves must reach the same listener, including when the
    // second finger hits a row.
    const root = svg.current!, map = root.parentElement!;
    let down: { id: number; x: number; y: number } | null = null, panning = false;
    const press = (e: PointerEvent) => {
      // a second finger is a pinch: the touch listeners below take it
      if (!e.isPrimary) { down = null; panning = false; return; }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // the phone's full map scrolls with the page; a finger pans only once zoomed
      if (e.pointerType !== 'mouse' && paged(view.current)) return;
      if (frame.current) { stop(); draw(); } // caught mid-ease
      down = { id: e.pointerId, x: e.clientX, y: e.clientY };
      held.current = view.current;
    };
    const drag = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!panning) {
        if (Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 3 : 6)) return;
        panning = true;
        root.setPointerCapture?.(e.pointerId);
      }
      dragged.current = performance.now();
      const { unit } = lens();
      const from = held.current;
      follow(reach({ ...from, x: from.x + dx / unit, y: from.y + dy / unit }));
    };
    const lift = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      if (panning) dragged.current = performance.now();
      panning = false;
      if (moving.current) settle();
    };

    // One stream of wheel events is one gesture, whatever its later deltas look like: a fast swipe's grow past a notch's.
    let stream: 'swipe' | 'notch' | null = null, quiet = 0;
    const roll = (e: WheelEvent) => {
      // T807: a plain wheel over the panel scrolls its list only: never the map, nor the page past its ends
      if (!e.ctrlKey && e.target instanceof Element && e.target.closest('.flow-panel')) {
        if (!scrolls(e.target, e.deltaY)) e.preventDefault();
        return;
      }
      if (!e.ctrlKey && paged(view.current)) return; // the page's own scroll
      e.preventDefault();
      if (down) return;
      const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1;
      const dx = e.deltaX * lines, dy = e.deltaY * lines;
      // a mouse wheel turns in notches of about 100 px, in lines, or in Chrome's 120s whatever the page's zoom makes of the
      // pixels (a pinch says 120 too); a trackpad streams small steps, each -3 times its pixels there, which can make 120 too
      const turn = e.ctrlKey ? 0 : (e as { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      stream ??= !dx && (e.deltaMode || Math.abs(dy) >= 90 || turn && turn % 120 === 0 && turn !== -3 * dy) ? 'notch' : 'swipe';
      clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        stream = null;
        if (moving.current && !goal.current) settle();
      }, 160);
      const { unit, at } = lens(), here = at(e.clientX, e.clientY);
      if (stream === 'notch') {
        const now = goal.current ?? view.current;
        ease(reach(scaled(view.current, here, now.scale * 1.25 ** Math.min(2, Math.max(-2, -dy / 120)))), duration.quick);
      } else if (e.ctrlKey) follow(reach(scaled(view.current, here, view.current.scale * Math.exp(-dy / 100))));
      else follow(reach({ ...view.current, x: view.current.x - dx / unit, y: view.current.y - dy / unit }));
    };

    // A pinch: the map holds to both fingers, then to the one left, until the last lifts.
    let grip: { x: number; y: number; span: number } | null = null;
    const hold = (touches: TouchList) => {
      const [a, b = a] = touches;
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, span: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    };
    const start = (e: TouchEvent) => {
      swipeY = e.touches[0]?.clientY ?? 0;
      if (!grip && e.touches.length !== 2) return;
      // a pinch is no drag, even when its second finger lands on the panel (outside the svg, where press never hears it)
      down = null;
      panning = false;
      if (frame.current) { stop(); draw(); }
      grip = hold(e.touches);
      held.current = view.current;
      e.preventDefault();
    };
    // T807: a swipe over the panel stays in it. Its own scroll (overscroll contain) or nothing.
    let swipeY = 0;
    const move = (e: TouchEvent) => {
      if (!grip) {
        const target = e.target instanceof Element && e.target.closest('.flow-panel') ? e.target : null;
        if (!target || e.touches.length !== 1) return;
        const y = e.touches[0].clientY, dy = swipeY - y;
        swipeY = y;
        if (!scrolls(target, dy)) e.preventDefault();
        return;
      }
      if (e.cancelable) e.preventDefault();
      const now = hold(e.touches), { at } = lens(), from = at(grip.x, grip.y), to = at(now.x, now.y);
      dragged.current = performance.now();
      const ratio = grip.span ? now.span / grip.span : 1;
      const v = { ...held.current, x: held.current.x + to[0] - from[0], y: held.current.y + to[1] - from[1] };
      follow(reach(scaled(v, to, v.scale * ratio)));
    };
    const end = (e: TouchEvent) => {
      if (!grip) return;
      dragged.current = performance.now();
      if (e.touches.length) { grip = hold(e.touches); held.current = view.current; return; }
      grip = null;
      if (moving.current) settle();
    };
    root.addEventListener('pointerdown', press);
    root.addEventListener('pointermove', drag);
    // let go off the map before it's a drag: no capture brings that here
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    map.addEventListener('wheel', roll, { passive: false });
    map.addEventListener('touchstart', start, { passive: false });
    map.addEventListener('touchmove', move, { passive: false });
    map.addEventListener('touchend', end);
    map.addEventListener('touchcancel', end);
    return () => {
      clearTimeout(quiet);
      if (moving.current) settle();
      root.removeEventListener('pointerdown', press);
      root.removeEventListener('pointermove', drag);
      window.removeEventListener('pointerup', lift);
      window.removeEventListener('pointercancel', lift);
      map.removeEventListener('wheel', roll);
      map.removeEventListener('touchstart', start);
      map.removeEventListener('touchmove', move);
      map.removeEventListener('touchend', end);
      map.removeEventListener('touchcancel', end);
    };
  }, [phone, instant]);

  /** Whether a click or tap is one, not the end of a drag or a pinch. */
  const tapped = () => performance.now() - dragged.current > 250;
  return { svg, readout, still, ...rest, zoom, home, nudge, tapped };
}
