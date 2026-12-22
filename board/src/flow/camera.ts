import { useLayoutEffect, useRef, useState } from 'react';
import { duration } from '@levain/tokens';
import { aim, layout } from './layout';
import { clamp, smooth } from './Trains';

type Focus = { station: number; level: number };

/** T807: whether the panel's list under `target` can still scroll by `dy` (down when positive). */
function scrolls(target: Element, dy: number) {
  const list = target.closest('.flow-panel-body');
  if (!list || !dy) return false;
  return dy > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0;
}

type Pose = { x: number; y: number; scale: number; level: number };
/** T802: each station's chips fade out while its node is off the visible map (above its bar's bottom, past the page's
 *  bottom or the phone's For you bar, beside it), and back in when it returns. T815: a chip on a lane fades at its own
 *  place, off once any of it is, its station's node may be well off the map.
 *  Judged where the map comes to rest (`rest`; drawn at `now`), so an ease fades each chip one way only. While a hand
 *  moves the map (`moving`), a chip goes once none of it is on the map, and comes in only if it also stays at `rest`:
 *  letting go at once never takes back what the move began to show. */
function cull(map: SVGSVGElement | null, bottom: number, now: Pose, rest: Pose, moving: boolean) {
  if (!map?.isConnected) return;
  const box = map.getBoundingClientRect(), matrix = map.getScreenCTM?.();
  const bar = map.parentElement?.previousElementSibling?.getBoundingClientRect().bottom ?? box.top;
  const top = Math.max(box.top, bar), end = Math.min(box.bottom, bottom), k = rest.scale / now.scale;
  for (const mark of map.querySelectorAll<SVGElement>('.stop .ring, .lane-chip > .ticket')) {
    const r = mark.getBoundingClientRect(), chip = mark.classList.contains('ticket'), host = mark.parentElement!;
    const at = (v: number, side: 'x' | 'y') => {
      const [a, e] = matrix ? side === 'x' ? [matrix.a, matrix.e] : [matrix.d, matrix.f] : [1, 0];
      return e + a * (rest[side] + ((v - e) / a - now[side]) * k);
    };
    const [l, t, right, b] = [at(r.left, 'x'), at(r.top, 'y'), at(r.right, 'x'), at(r.bottom, 'y')];
    const x = (l + right) / 2, y = (t + b) / 2;
    const stays = chip ? l >= box.left && right <= box.right && t >= top && b <= end : x >= box.left && x <= box.right && y >= top && y <= end;
    const seen = r.right > box.left && r.left < box.right && r.bottom > top && r.top < end;
    host.toggleAttribute('data-off', !(moving ? seen && (stays || !host.hasAttribute('data-off')) : stays));
  }
}
const home: Pose = { x: 0, y: 0, scale: 1, level: 0 };
export function useCamera(phone: boolean, instant: boolean, dense: boolean) {
  const svg = useRef<SVGSVGElement>(null);
  const [focus, setFocus] = useState<Focus>({ station: 1, level: 0 });
  const current = useRef(home);
  // Where the map comes to rest, and whether a drag has it now.
  const goal = useRef(home);
  const panning = useRef(false);
  const gesture = useRef(false);
  // The running ease, so a drag can take the map from wherever it is.
  const frame = useRef(0);
  // When a drag last moved the map. The click that ends it is no station tap.
  const dragged = useRef(-Infinity);
  // Where the camera puts its station, in viewBox units: a drag settles on
  // the station nearest this point.
  const anchor = useRef<[number, number]>([0, 0]);
  const [preview, setPreview] = useState<Focus | null>(null);
  const [settled, setSettled] = useState<Focus | null>(null);
  const [phoneBottom, setPhoneBottom] = useState<number>();
  const { stops, width, height } = layout(phone);
  // The visible map's bottom edge, for cull: the phone's For you bar, else the window's.
  const edge = () => phone ? phoneBottom ?? innerHeight : innerHeight;
  useLayoutEffect(() => {
    if (!phone) return;
    const floating = svg.current!.closest('[data-shape]')?.querySelector('.fy-bar');
    const holder = floating?.closest('.fy-floating');
    const viewport = window.visualViewport;
    const refit = () => setPhoneBottom(Math.min(
      // T813: with nothing waiting the bar slides away
      (holder?.hasAttribute('data-gone') ? undefined : floating?.getBoundingClientRect().top) ?? innerHeight,
      viewport ? viewport.offsetTop + viewport.height : innerHeight,
    ));
    const observer = new ResizeObserver(refit);
    if (floating) observer.observe(floating);
    const leaving = new MutationObserver(refit);
    if (holder) leaving.observe(holder, { attributeFilter: ['data-gone'] });
    const slid = (e: Event) => { if (e.target === floating && (e as TransitionEvent).propertyName === 'translate') refit(); };
    floating?.addEventListener('transitionend', slid);
    window.addEventListener('resize', refit);
    viewport?.addEventListener('resize', refit);
    refit();
    return () => {
      observer.disconnect();
      leaving.disconnect();
      floating?.removeEventListener('transitionend', slid);
      window.removeEventListener('resize', refit);
      viewport?.removeEventListener('resize', refit);
    };
  }, [phone]);

  useLayoutEffect(() => {
    if (phone) return;
    const map = svg.current!;
    const size = () => map.style.setProperty('--map-top', (map.getBoundingClientRect().top + scrollY) + 'px');
    const observer = new ResizeObserver(size);
    observer.observe(map.parentElement!.previousElementSibling!);
    size();
    return () => observer.disconnect();
  }, [phone, instant]);

  /** The camera at rest on a station at a level (between levels, on its way there), and the visible map's edges. */
  function pose(station: number, level: number) {
    const map = svg.current!;
    const [x,y] = aim(phone, station);
    const box = map.getBoundingClientRect();
    const bar = map.parentElement!.previousElementSibling!;
    const visibleTop = Math.max(0, bar.getBoundingClientRect().bottom - box.top);
    const visibleBottom = Math.max(visibleTop, Math.min(box.height, edge() - box.top));
    const center = (visibleTop + visibleBottom) / 2;
    const cy = phone && box.height ? center * height / box.height : height / 2;
    // Interpolate all three camera poses as a gesture crosses a level.
    const items = clamp(level), detail = clamp(level-1);
    // With Your work still above us, fit both ends of the Building branch.
    const room = phone && station === 1 && box.height
      ? Math.max(1, (visibleBottom-visibleTop)*height/box.height/344) : Infinity;
    const close = phone ? Math.min(room,dense ? 1.12 : 1.4) : station === 1 ? 1.89 : 2.25;
    const middle = phone ? Math.min(room,1.62) : 1.85;
    const scale = middle + (close-middle)*detail;
    // Center the Building branch when it fits. On a short screen keep the
    // selected ring in view even when the rest of the branch has to scroll.
    const branchOffset = phone && station === 1 && box.height
      ? Math.min(135, Math.max(0, (center-visibleTop)*height/box.height/scale - 24)) : 0;
    const cx = phone ? 98 - 33*detail : width/2 + (560-width/2)*detail;
    const at: Pose = {
      scale: 1 + items*(scale-1),
      x: items * (cx - scale * x),
      y: items * (cy - scale * (y + branchOffset)),
      level,
    };
    return { at, anchor: [cx, cy] as [number, number], center, visibleTop, visibleBottom };
  }
  /** Where a drag settles, let go now: the station nearest the camera's anchor, at this level. */
  function landing(): Focus {
    const v = current.current, [ax,ay] = anchor.current;
    return { station: focus.level ? nearestTo({ x: (ax-v.x)/v.scale, y: (ay-v.y)/v.scale }) : 1, level: focus.level };
  }
  const fade = () => {
    if (!svg.current) return;
    const to = panning.current ? landing() : preview && { station: preview.station, level: Math.round(preview.level) };
    cull(svg.current, edge(), current.current, to ? pose(to.level ? to.station : 1, to.level).at : goal.current, !!to);
  };
  const latest = useRef(fade);
  latest.current = fade;

  // Keep the SVG's viewport fixed. All positions, strokes and text are
  // rerasterized together from the current transform, even on a reversal.
  useLayoutEffect(() => {
    const map = svg.current!, world = map.querySelector('g')!;
    setSettled(null);
    const { station, level } = preview ?? focus;
    const { at: target, anchor: point, center, visibleTop, visibleBottom } = pose(station, level);
    anchor.current = point;
    goal.current = target;
    if (level === 2) {
      map.parentElement!.style.setProperty('--panel-top', Math.max(12, center - 235, visibleTop + 8) + 'px');
      // T807: the panel ends where the visible map does, and scrolls inside itself
      map.parentElement!.style.setProperty('--panel-bottom', visibleBottom + 'px');
    }
    const from = current.current, start = performance.now();
    const remaining = Math.max(Math.abs(from.x-target.x)/width, Math.abs(from.y-target.y)/height, Math.abs(from.level-level));
    const travel = duration.travel * Math.min(1, Math.sqrt(remaining));
    function draw(time: number) {
      const u = instant || preview || travel < 1 ? 1 : smooth((time-start)/travel);
      const mix = (a: number,b: number) => a+(b-a)*u;
      const v = current.current = { x: mix(from.x,target.x), y: mix(from.y,target.y), scale: mix(from.scale,target.scale), level: mix(from.level,level) };
      world.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.scale})`);
      const items = clamp(v.level), details = clamp(v.level-1);
      map.style.setProperty('--items',String(items));
      map.style.setProperty('--detail',String(details));
      map.style.setProperty('--thin',String(1 - items*.35 - details*.2));
      // Fade routes behind the sheet, including the strip beyond its edge.
      if (!phone) map.style.maskImage = details ? `linear-gradient(to right, black 64%, rgba(0,0,0,${1-details}) 69%)` : '';
      if (u < 1) frame.current = requestAnimationFrame(draw);
      else {
        latest.current();
        if (!preview) setSettled(focus);
      }
    }
    draw(start);
    return () => cancelAnimationFrame(frame.current);
  }, [preview, focus, phone, phoneBottom, stops, height, width, instant, dense]);
  // each render, after the camera has its new goal: an ease fades at its start, new chips and stations (a board push) start right
  useLayoutEffect(() => latest.current());
  useLayoutEffect(() => {
    const again = () => latest.current();
    window.addEventListener('scroll', again, { passive: true });
    window.addEventListener('resize', again);
    // T815: a chip eased to a new place on its station's lanes (a board push) counts from where it lands
    const landed = (e: TransitionEvent) => { if (e.propertyName === 'transform') again(); };
    const map = svg.current!;
    map.addEventListener('transitionend', landed);
    return () => { window.removeEventListener('scroll', again); window.removeEventListener('resize', again); map.removeEventListener('transitionend', landed); };
  }, []);

  function nearestTo(p: { x: number; y: number }) {
    const distance = (i: number) => { const [x,y] = aim(phone, i); return Math.hypot(x-p.x,(phone && i === 1 ? 319 : y)-p.y); };
    return stops.reduce((best,_,i) => distance(i) < distance(best) ? i : best, 0);
  }
  function nearest(clientX: number, clientY: number) {
    return nearestTo(new DOMPoint(clientX,clientY).matrixTransform(svg.current!.querySelector('g')!.getScreenCTM()!.inverse()));
  }
  function zoom(delta: number, at?: number) {
    const station = at ?? (phone && !focus.level && scrollY > 60 ? nearest(innerWidth/2,innerHeight/2) : focus.station);
    const level = Math.min(2,Math.max(0,focus.level+delta));
    setFocus({ station: level ? station : 1, level });
  }
  function select(station: number) {
    if (!gesture.current && performance.now() - dragged.current > 250) setFocus({ station, level: focus.level && station === focus.station ? 2 : 1 });
  }
  useLayoutEffect(() => {
    // A pinch can straddle the panel edge. Its two starts and moves must
    // reach the same listener, including when the second finger hits a row.
    const map = svg.current!.parentElement!, root = svg.current!, world = root.querySelector('g')!;
    let span = 0, station = focus.station, level = focus.level, timer = 0;
    // Pan (T794, D-T794flow): the map follows a drag or a plain swipe, then
    // eases onto the station nearest the camera's anchor at this level.
    let swipe = 0, down: { id: number; x: number; y: number; from: typeof home } | null = null;
    // A second finger takes over: the map rests where the drag left it until the pinch moves it.
    function drop() {
      if (panning.current) goal.current = current.current;
      down = null;
      panning.current = false;
    }
    function hold() {
      if (panning.current) return;
      panning.current = true;
      cancelAnimationFrame(frame.current);
      setSettled(null);
    }
    function panTo(base: typeof home, dx: number, dy: number) {
      // Screen pixels to viewBox units. The world scale is applied inside.
      const unit = root.getScreenCTM()?.a || 1;
      dragged.current = performance.now();
      const v = current.current = { ...base, x: base.x + dx/unit, y: base.y + dy/unit };
      world.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.scale})`);
      latest.current();
    }
    function settle() {
      if (!panning.current) return;
      panning.current = false;
      dragged.current = performance.now();
      setFocus(landing());
    }
    const press = (e: PointerEvent) => {
      // A second finger is a pinch: the touch listeners below take it.
      if (!e.isPrimary) { drop(); return; }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // The phone's full map scrolls with the page; a finger pans only once zoomed.
      if (e.pointerType !== 'mouse' && !focus.level) return;
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, from: current.current };
    };
    const drag = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!panning.current) {
        if (Math.hypot(dx,dy) < 6) return;
        hold();
        root.setPointerCapture?.(e.pointerId);
      }
      e.preventDefault();
      panTo(down.from, dx, dy);
    };
    const lift = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      settle();
    };
    function follow(next: number) {
      level = Math.min(2, Math.max(0, next));
      if (!instant) setPreview({ station, level });
    }
    function snap() {
      clearTimeout(timer);
      timer = 0;
      const target = Math.round(level);
      setPreview(null);
      setFocus({ station:target ? station : 1, level:target });
    }
    const roll = (e: WheelEvent) => {
      // T807: a plain wheel over the panel scrolls its list only: never the map, nor the page past its ends
      const panel = !e.ctrlKey && e.target instanceof Element && e.target.closest('.flow-panel');
      if (panel) {
        if (!scrolls(e.target as Element, e.deltaY)) e.preventDefault();
        return;
      }
      if (!e.ctrlKey && !focus.level) return;
      e.preventDefault();
      if (!focus.level && !timer) station = nearest(e.clientX,e.clientY);
      const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      const delta = e.deltaY * lines;
      // A plain trackpad swipe pans. A coarse mouse detent still zooms.
      if (!e.ctrlKey && !timer && (panning.current || e.deltaX || Math.abs(delta) < 90)) {
        if (!panning.current) hold();
        panTo(current.current, -e.deltaX*lines, -delta);
        clearTimeout(swipe);
        swipe = window.setTimeout(settle, 160);
        return;
      }
      if (!timer && ((level === 2 && delta <= 0) || (level === 0 && delta >= 0))) return;
      // A coarse mouse detent animates. Trackpad streams follow the fingers.
      if (!timer && Math.abs(delta) >= 90) {
        zoom(-Math.sign(delta), station);
        return;
      }
      follow(level - delta / (e.ctrlKey ? 55 : 100));
      clearTimeout(timer);
      timer = window.setTimeout(snap, 100);
    };
    const distance = (a: Touch,b: Touch) => Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
    const start = (e: TouchEvent) => {
      gesture.current = false;
      if (e.touches.length !== 2) return;
      // A pinch is no drag, even when its second finger lands on the panel (outside the svg, where press never hears it)
      drop();
      const [a,b] = e.touches;
      span = distance(a,b);
      if (!focus.level) station = nearest((a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2);
      gesture.current = true;
      e.preventDefault();
    };
    // T807: a swipe over the panel stays in it. Its own scroll (overscroll contain) or nothing.
    let swipeY = 0;
    const touchY = (e: TouchEvent) => { swipeY = e.touches[0]?.clientY ?? 0; };
    const swipePanel = (e: TouchEvent) => {
      const target = e.target instanceof Element && e.target.closest('.flow-panel') ? e.target : null;
      if (!target || e.touches.length !== 1) return;
      const y = e.touches[0].clientY, dy = swipeY - y;
      swipeY = y;
      if (!scrolls(target, dy)) e.preventDefault();
    };
    const move = (e: TouchEvent) => {
      swipePanel(e);
      if (!span || e.touches.length !== 2) return;
      e.preventDefault();
      const ratio = distance(e.touches[0],e.touches[1])/span;
      follow(focus.level + Math.log(ratio) / Math.log(1.8));
    };
    const end = () => {
      if (!span) return;
      span = 0;
      gesture.current = false;
      snap();
    };
    root.addEventListener('pointerdown',press);
    root.addEventListener('pointermove',drag);
    root.addEventListener('pointerup',lift);
    root.addEventListener('pointercancel',lift);
    map.addEventListener('touchcancel',end);
    map.addEventListener('touchend',end);
    map.addEventListener('wheel', roll, { passive:false });
    map.addEventListener('touchstart', start, { passive:false });
    map.addEventListener('touchstart', touchY, { passive:true });
    map.addEventListener('touchmove', move, { passive:false });
    return () => {
      clearTimeout(timer);
      clearTimeout(swipe);
      gesture.current = false;
      panning.current = false;
      setPreview(null);
      root.removeEventListener('pointerdown',press);
      root.removeEventListener('pointermove',drag);
      root.removeEventListener('pointerup',lift);
      root.removeEventListener('pointercancel',lift);
      map.removeEventListener('touchcancel',end);
      map.removeEventListener('touchend',end);
      map.removeEventListener('wheel',roll);
      map.removeEventListener('touchstart',start);
      map.removeEventListener('touchstart',touchY);
      map.removeEventListener('touchmove',move);
    };
  }, [phone, focus, instant]);
  return { svg, focus, settled: !preview && settled === focus, zoom, select, home: () => zoom(-2) };
}
