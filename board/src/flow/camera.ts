// T823: the Flow map's camera, free as a whiteboard's. The view stays where a gesture leaves it: no station, no level.
// T831: on the phone as on the computer. The canvas is what the window has left and the page never scrolls under it, so one
// finger pans at every scale and the map moves only as the hand does.
import { useLayoutEffect, useRef, useState } from 'react';
import { duration } from '@levain/tokens';
import { stationAt } from './Arrange';
import { layout, PITCH } from './layout';
import { clamp, smooth } from './Trains';

/** The world group's transform, in viewBox units. */
export type View = { x: number; y: number; scale: number };
const whole: View = { x: 0, y: 0, scale: 1 };
export const isWhole = (v: View) => !v.x && !v.y && v.scale === 1;

/** The canvas, less what the For you bar covers, in viewBox units. */
export type Room = { left: number; right: number; top: number; bottom: number };
/** A map's own size (an arranged one can be larger, T846, T901), or how far the camera goes. */
export type Size = { width: number; height: number };

const MOST = 4;
/** The least scale: 0.6 of the fitted map, or less where the phone's whole map needs it to fit its screen. */
export function least(phone: boolean, room: Room, height = layout(phone).height) {
  return phone ? Math.min(.6, Math.max(.3, (room.bottom - room.top) / height)) : .6;
}

/** To `scale`, with the point of the map under `at` staying under it. */
export function zoomAt(v: View, [px, py]: readonly [number, number], scale: number): View {
  const k = scale / v.scale;
  return { x: px - (px - v.x) * k, y: py - (py - v.y) * k, scale };
}

/** T901: how much smaller a map this large is fitted in a canvas than the one that comes: 1 for that one. What shows at a
 *  scale, and how far in the camera goes, is by a station's size on the screen, so a larger map's scales are this times it. */
export function fitted(size: Size, base: Size, canvas: Size) {
  const fit = (map: Size) => Math.min(canvas.width / map.width, canvas.height / map.height);
  return canvas.width > 0 && canvas.height > 0 ? fit(base) / fit(size) : 1;
}

/** The next scale the keys stop at, in (1) or out (-1): the whole map, a station as large as on the map that comes when
 *  that's well further in (T901, `by`: `fitted`), and on from there. */
export function step(scale: number, way: number, min: number, by = 1) {
  const stops = [min, 1, ...by > 1.3 ? [by] : [], 1.7 * by, 2.8 * by, MOST * by];
  return (way > 0 ? stops.find(s => s > scale * 1.02) : stops.findLast(s => s < scale / 1.02)) ?? scale;
}

/** How far inside the canvas the phone's line, or the top row's rings, are held. */
const INSIDE = 16;
/** Keeps the middle of the canvas over the map. The view it has `now` may already be past that (the bar changed under a
 *  gesture): then it goes no further out, but never jumps back in under the hand.
 *  The phone's map is a line down its left side, blank beside it but for the PM's stop at the end of the top row. So the
 *  line stays in view at every scale, or else the top row: past the line's end sideways the map stops going down, and
 *  below the top row it stops going sideways. Which one stops is where it comes from. */
export function bound(v: View, phone: boolean, room: Room, now?: View, { width, height }: Size = layout(phone)): View {
  if (room.right <= room.left || room.bottom <= room.top) return v; // not on screen
  const { stops, pm } = layout(phone), pad = phone ? 40 : 80, half = (room.right - room.left) / 2 / v.scale;
  const line = stops[0][0], right = phone ? Math.min(width - pad, Math.max(line + half - INSIDE / v.scale, pm[0] + 34 - half)) : width - pad;
  const hold = (axis: 'x' | 'y', most: number, middle: number) => {
    const over = (view: View) => (middle - view[axis]) / view.scale, was = now ? over(now) : pad;
    const to = Math.min(Math.max(most, was), Math.max(Math.min(pad, was), over(v)));
    return to === over(v) ? v[axis] : middle - to * v.scale;
  };
  const to = { x: hold('x', right, (room.left + room.right) / 2), y: hold('y', height - pad, (room.top + room.bottom) / 2), scale: v.scale };
  const ends = ({ scale }: View) => ({ x: room.left + INSIDE - line * scale, y: room.top + INSIDE - pm[1] * scale }), end = ends(v);
  if (!phone || to.x >= end.x || to.y >= end.y) return to;
  const was = now && ends(now), onLine = !!was && now.x >= was.x, onTop = !!was && now.y >= was.y;
  return (onLine === onTop ? end.x - to.x <= end.y - to.y : onLine) ? { ...to, x: end.x } : { ...to, y: end.y };
}

/** T903: how near each other the grid's dots get on the screen, in pixels, and how large a dot is there at every scale. */
const NEAREST = 12, DOT = 1;
/** The grid at a view, `unit` pixels to a viewBox unit: how far apart its dots are, in viewBox units, and where one of them
 *  is. Zoomed in there's one at every spot the stations snap to; further out at every second, then every fourth. */
export function gridAt({ x, y, scale }: View, unit: number) {
  let step = PITCH;
  while (step * scale * unit < NEAREST) step *= 2;
  // the spots are half a step off the map's corner (layout.ts FIELD)
  return { gap: step * scale, x: x + PITCH / 2 * scale, y: y + PITCH / 2 * scale };
}

/** What shows at a scale, each 0 to 1 over a short stretch of it: chips for cars about 1.4×, who works on each card
 *  from 1.5×, each card's time about 2.4×. */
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

/** T802: chips fade out off the canvas and back in as they return, after each camera frame. T823: by their own place, never
 *  their station's: the camera goes where its node isn't.
 *  T815: once the phone's map is still, no chip on a lane is left partly past its bottom or under the For you bar, `over`
 *  (T816: the bar floats over the map, so what's beside it shows). While it moves, one goes only once none of it is on the
 *  map, and comes in only if it also stays at `rest`, where the move ends: no chip fades both ways. */
function cull(map: SVGSVGElement | null, over: DOMRect | undefined, phone: boolean, now: View, rest: View, moving: boolean) {
  if (!map?.isConnected) return;
  const box = map.getBoundingClientRect(), matrix = map.getScreenCTM?.();
  const { top, bottom: end } = box;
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
  // a chip on a lane, and its time once that shows
  const timed = +map.style.getPropertyValue('--detail') > 0;
  for (const chip of map.querySelectorAll('.lane-chip'))
    judge(chip, [chip.querySelector('.ticket > rect'), timed ? chip.querySelector('.member') : null], phone);
}

/** `size`: the map's. `canvas` (T901): how far the camera goes, past the map while its stations are arranged. */
export function useCamera(phone: boolean, instant: boolean, size: Size = layout(phone), canvas = size) {
  const { width, height } = size;
  const svg = useRef<SVGSVGElement>(null), sized = useRef(size), field = useRef(canvas);
  // `fitted`, for the map and the canvas there are now
  const by = useRef(1);
  const view = useRef(whole);
  // Where a running ease ends: the next press of a key or notch of a wheel goes on from there.
  const goal = useRef<View | null>(null);
  // Where the running ease, and the drag or pinch in hand, set out from.
  const origin = useRef(whole), held = useRef(whole);
  const frame = useRef(0);
  const moving = useRef(false);
  /** T901: Arrange went off under a hand's gesture, so the view is brought back over the map when it ends. */
  const astray = useRef(false);
  // When a drag last moved the map. The click that ends it is no tap.
  const dragged = useRef(-Infinity);
  /** T828: hands the map the gestures that set out from a card's face held open over it (Peek.tsx Pinned). */
  const grab = useRef<(face: HTMLElement) => void>(() => {});
  // What React knows of the camera: nothing while it moves but that it does, so no gesture waits for a render.
  const [still, setStill] = useState(true);
  const [level, setLevel] = useState(0);

  /** Client coordinates to the svg's viewBox, and how many pixels a unit is. */
  function lens() {
    const m = svg.current!.getScreenCTM?.();
    const unit = m?.a || 1, left = m?.e ?? 0, top = m?.f ?? 0;
    return { unit, left, top, at: (x: number, y: number) => [(x - left) / unit, (y - top) / unit] as const };
  }
  /** What a gesture works in: the canvas, less the room the For you bar takes at its bottom (flow.css --cover). */
  function room(): Room {
    const map = svg.current!, cover = parseFloat(getComputedStyle(map).paddingBottom) || 0, box = map.getBoundingClientRect(), { at } = lens();
    const [left, top] = at(box.left, box.top), [right, bottom] = at(box.right, box.bottom - cover);
    return { left, right, top, bottom };
  }

  function refit() {
    const map = svg.current!, { width, height } = map.getBoundingClientRect(), cover = parseFloat(getComputedStyle(map).paddingBottom) || 0;
    // T1105: the phone's map fits its width, however long it is
    by.current = fitted(sized.current, phone ? sized.current : layout(false), { width, height: height - cover });
  }

  /** The phone's For you bar; none of it is over the map once it has slid away. */
  const forYou = useRef<Element | null>(null);
  const hide = () => cull(svg.current, forYou.current?.closest('[data-gone]') ? undefined : forYou.current?.getBoundingClientRect(), phone, view.current, goal.current ?? view.current, moving.current);
  /** T903: the dots for the view there is, over the whole canvas: a frame's work is a few attributes, no render. */
  function grid() {
    const map = svg.current!, { unit, at } = lens(), box = map.getBoundingClientRect(), { gap, x, y } = gridAt(view.current, unit);
    const [left, top] = at(box.left, box.top), r = DOT / unit;
    const set = (part: string, to: Record<string, number | string>) => { const e = map.querySelector(part)!; for (const [name, value] of Object.entries(to)) e.setAttribute(name, String(value)); };
    // a pixel more on each side, so no rounding leaves an edge bare
    set('.flow-grid', { x: left - r, y: top - r, width: box.width / unit + 2 * r, height: box.height / unit + 2 * r });
    // a whole dot in the tile's corner, the tile that much up and to the left of its spot
    set('#flow-grid', { width: gap, height: gap, patternTransform: `translate(${x - r} ${y - r})` });
    set('#flow-grid circle', { cx: r, cy: r, r });
  }
  const drawn = useRef(0);
  function draw() {
    const map = svg.current;
    if (!map) return;
    const { x, y, scale } = view.current;
    map.querySelector('g')!.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
    const seen = scale / by.current;
    if (seen !== drawn.current) {
      drawn.current = seen;
      const near = Math.max(1, seen), shown = detail(seen);
      const vars = { ...shown, type: near ** -.6, thin: near ** -.8 };
      for (const [name, value] of Object.entries(vars)) map.style.setProperty('--' + name, String(+value.toFixed(4)));
    }
    grid();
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
    setLevel(levelOf(view.current.scale / by.current));
    setStill(true);
    hide();
    if (astray.current) back();
  }
  /** T901: eases a view, or where it was easing to, back over the map. */
  function back() {
    astray.current = false;
    const to = goal.current ?? view.current;
    if (!isWhole(to)) ease(bound(to, phone, room(), undefined, field.current), duration.shift);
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
    // a scale already past an end (the room changed) stays there until it's changed
    return zoomAt(v, at, Math.min(Math.max(MOST * by.current, v.scale), Math.max(Math.min(least(phone, seen, sized.current.height), v.scale), scale)));
  }
  /** A gesture's next view, in bounds. */
  const reach = (next: View) => bound(next, phone, room(), view.current, field.current);
  /** The + and - keys: a step in or out about the middle of what you see. A step out past the full map shows all of it. */
  function zoom(way: number) {
    const seen = room(), now = goal.current ?? view.current;
    const to = bound(scaled(view.current, [(seen.left + seen.right) / 2, (seen.top + seen.bottom) / 2], step(now.scale, way, least(phone, seen, height), by.current), seen), phone, seen, view.current, canvas);
    if (to.scale < 1) {
      to.x = Math.max(seen.left, Math.min(seen.right - width * to.scale, to.x));
      to.y = Math.max(seen.top, Math.min(seen.bottom - height * to.scale, to.y));
    }
    ease(to, duration.shift);
  }
  function home() { ease(whole, duration.travel); }
  /** The arrow keys, in pixels: a station out of view is within reach of the keyboard too. */
  function nudge(dx: number, dy: number) {
    const { unit } = lens(), now = goal.current ?? view.current;
    ease(bound({ ...now, x: now.x + dx / unit, y: now.y + dy / unit }, phone, room(), now, canvas), duration.quick);
  }

  // new chips and stations (a board push) start right
  // T878: under a stop in hand they stay as they are till it's set down, or each step of a drag would measure every chip
  useLayoutEffect(() => { if (!svg.current?.querySelector('.stop[data-held]')) hide(); });
  useLayoutEffect(() => {
    // a window that changes size keeps the view, and the map in it
    const resized = () => {
      refit();
      if (!moving.current && !isWhole(view.current)) view.current = bound(view.current, phone, room(), undefined, field.current);
      draw();
      if (!moving.current) settle();
    };
    window.addEventListener('resize', resized);
    // T815: a chip eased to a new place on its station's lanes (a board push) counts from where it lands
    const landed = (e: TransitionEvent) => { if (e.propertyName === 'transform') hide(); };
    const map = svg.current!;
    map.addEventListener('transitionend', landed);
    return () => { window.removeEventListener('resize', resized); map.removeEventListener('transitionend', landed); };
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
    const wider = new ResizeObserver(hide);
    wider.observe(bar);
    hide();
    return () => { forYou.current = null; leaving.disconnect(); wider.disconnect(); holder.removeEventListener('transitionend', slid); };
  }, [phone]);

  // T816: the For you bar slides in or out (T813) or the landing line wraps, so the map has less or more room to
  // fit in. The full map eases to its new fit (flow.css); one you've zoomed or panned stays where it is on the screen, also
  // under a drag, a pinch or an ease: what they set out from and where they go shift with it.
  type Fit = { width: number; unit: number; left: number; top: number; middle: View };
  const fit = useRef<Fit>(undefined);
  /** A new fit: the view stays where it is on the screen, and so do a gesture's start and an ease's ends, but for the whole map. */
  function keep(old: Fit, now: Fit) {
    const { unit } = now;
    const kept = ({ x, y, scale }: View) => ({ x: (old.left + x * old.unit - now.left) / unit, y: (old.top + y * old.unit - now.top) / unit, scale: scale * old.unit / unit });
    view.current = kept(view.current);
    held.current = kept(held.current);
    origin.current = kept(origin.current);
    if (goal.current && !isWhole(goal.current)) goal.current = kept(goal.current);
    return kept;
  }
  // T846: an arranged map can be larger than the one before: the same, and the whole map eases to its new fit
  useLayoutEffect(() => {
    if (sized.current.width === width && sized.current.height === height) return;
    sized.current = size;
    refit();
    const old = fit.current, box = svg.current!.getBoundingClientRect(), { unit, left, top } = lens();
    if (!old || !box.width) return;
    const full = isWhole(goal.current ?? view.current), now = { ...old, unit, left: left - box.left, top: top - box.top };
    keep(old, now);
    fit.current = now;
    draw();
    if (full) home();
    else if (!moving.current) settle();
  }, [width, height]);
  // T901: Arrange is over with the view past the map: it eases back over it; T1105: so too when the phone's gets shorter
  useLayoutEffect(() => {
    field.current = canvas;
    if (moving.current && !goal.current) astray.current = true;
    else back();
  }, [canvas.width, canvas.height]);
  useLayoutEffect(() => {
    const map = svg.current!;
    const middle = (r: Room): View => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, scale: 1 });
    const observer = new ResizeObserver(() => {
      refit();
      const box = map.getBoundingClientRect(), { unit, left, top } = lens();
      const now = { width: box.width, unit, left: left - box.left, top: top - box.top, middle: middle(room()) };
      const was = fit.current, moved = was && (was.unit !== unit || was.left !== now.left || was.top !== now.top);
      if (was && moved && was.width === now.width && (moving.current || !isWhole(view.current))) {
        const old = was, kept = keep(old, now);
        if (!moving.current) {
          // the scale and the ends are of the fit, so a new fit can put it past them; one a pinch out had left past an
          // end already (bound) goes no further, but isn't pulled back
          const { x, y, scale } = view.current, m = now.middle, from = kept(old.middle);
          const next = zoomAt(view.current, [m.x, m.y], Math.min(MOST * by.current, Math.max(least(phone, room(), sized.current.height), scale)));
          view.current = bound(next, phone, room(), { x: x + m.x - from.x, y: y + m.y - from.y, scale }, field.current);
        }
        draw();
        if (!moving.current && old.unit !== unit) settle();
      } else grid(); // a new canvas under the same view
      fit.current = now;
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
    refit();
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
      if (e.target instanceof Element && e.target.closest('[data-arranging]') && stationAt(e.target)) return; // T846: it moves the station
      if (frame.current) { stop(); draw(); } // caught mid-ease
      down = { id: e.pointerId, x: e.clientX, y: e.clientY };
      held.current = view.current;
    };
    const drag = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      if (!panning) {
        const far = Math.hypot(e.clientX - down.x, e.clientY - down.y), slop = e.pointerType === 'mouse' ? 3 : 6;
        if (far < slop) return;
        panning = true;
        root.setPointerCapture?.(e.pointerId);
        // the drag starts here: the map doesn't catch up on the wobble a tap is allowed
        down.x += (e.clientX - down.x) * slop / far;
        down.y += (e.clientY - down.y) * slop / far;
      }
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      dragged.current = performance.now();
      const { unit } = lens();
      const from = held.current, to = { ...from, x: from.x + dx / unit, y: from.y + dy / unit }, next = reach(to);
      // an end forgets what the hand went past it, or the map would leap that far where the end lets go (bound's corner)
      held.current = { ...from, x: from.x + next.x - to.x, y: from.y + next.y - to.y };
      follow(next);
    };
    const lift = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      if (panning) dragged.current = performance.now();
      panning = false;
      if (moving.current) settle();
    };

    // One stream of wheel events is one gesture, whatever its later deltas look like: a fast swipe's grow past a notch's.
    // T844: turned or scrolled up and down it zooms, and only sideways does it pan. `lean` is which of the two its last few
    // steps were, sideways below 0: a hand's drift neither pans a zoom nor zooms a pan.
    let stream: 'smooth' | 'notch' | null = null, quiet = 0, lean = 0;
    const roll = (e: WheelEvent) => {
      // T807: a plain wheel over the panel scrolls its list only, never the map
      if (!e.ctrlKey && e.target instanceof Element && e.target.closest('.flow-panel')) {
        if (!scrolls(e.target, e.deltaY)) e.preventDefault();
        return;
      }
      e.preventDefault();
      if (down) return;
      const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1;
      let dx = e.deltaX * lines, dy = e.deltaY * lines;
      if (e.shiftKey && !e.ctrlKey && !dx) [dx, dy] = [dy, 0]; // most browsers turn shift's wheel sideways themselves
      lean = e.ctrlKey ? 0 : lean * .8 + Math.abs(dy) - Math.abs(dx);
      // a mouse wheel turns in notches of about 100 px, in lines, or in Chrome's 120s whatever the page's zoom makes of the
      // pixels (a pinch says 120 too); a trackpad or a smooth wheel streams small steps, each -3 times its pixels there, which
      // can make 120 too. A notch is eased, small steps are smooth as they come
      const turn = e.ctrlKey ? 0 : (e as { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      stream ??= !dx && (e.deltaMode || Math.abs(dy) >= 90 || turn && turn % 120 === 0 && turn !== -3 * dy) ? 'notch' : 'smooth';
      clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        stream = null;
        lean = 0;
        if (moving.current && !goal.current) settle();
      }, 160);
      const { unit, at } = lens(), here = at(e.clientX, e.clientY);
      const turned = 1.25 ** Math.min(2, Math.max(-2, -dy / 120));
      if (lean < 0) follow(reach({ ...view.current, x: view.current.x - dx / unit }));
      else if (stream === 'notch') ease(reach(scaled(view.current, here, (goal.current ?? view.current).scale * turned)), duration.quick);
      else follow(reach(scaled(view.current, here, view.current.scale * (e.ctrlKey ? Math.exp(-dy / 100) : turned))));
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
      const zoomed = scaled(v, to, v.scale * ratio), next = reach(zoomed), k = next.scale / v.scale;
      // as a drag's ends do
      held.current = { ...held.current, x: held.current.x + (next.x - zoomed.x) / k, y: held.current.y + (next.y - zoomed.y) / k };
      follow(next);
    };
    const end = (e: TouchEvent) => {
      if (!grip) return;
      dragged.current = performance.now();
      if (e.touches.length) { grip = hold(e.touches); held.current = view.current; return; }
      grip = null;
      if (moving.current) settle();
    };
    const hear = (how: 'addEventListener' | 'removeEventListener', hand: HTMLElement | SVGSVGElement, around: HTMLElement) => {
      hand[how]('pointerdown', press as EventListener);
      hand[how]('pointermove', drag as EventListener);
      around[how]('wheel', roll as EventListener, { passive: false });
      around[how]('touchstart', start as EventListener, { passive: false });
      around[how]('touchmove', move as EventListener, { passive: false });
      around[how]('touchend', end as EventListener);
      around[how]('touchcancel', end as EventListener);
    };
    hear('addEventListener', root, map);
    // never taken off: the map's first move puts the face away, and a finger's events go on to where it was put down
    grab.current = face => hear('addEventListener', face, face);
    // let go off the map before it's a drag: no capture brings that here
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    return () => {
      clearTimeout(quiet);
      if (moving.current) settle();
      hear('removeEventListener', root, map);
      window.removeEventListener('pointerup', lift);
      window.removeEventListener('pointercancel', lift);
    };
  }, [phone, instant]);

  /** Whether a click or tap is one, not the end of a drag or a pinch. */
  const tapped = () => performance.now() - dragged.current > 250;
  return { svg, still, level, zoom, home, nudge, tapped, grab };
}
