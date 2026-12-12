// T231: each phone column keeps its own scroll position, and paging never moves the page by itself. The page scrolls as
// one (D242: Safari's toolbar collapses, pull to refresh works) and levain's ColumnStrip is as tall as the column in view,
// so a swipe from deep in a long column to a short one shrank the page and the browser clamped its scroll: the screen
// jumped. Around the strip, never in it (levain's ColumnStrip is unchanged):
//   - each column's offset into itself (how far the page is scrolled past the point the pills pin) is saved as it's left;
//   - the columns out of view are shifted (a transform on their body) so each shows where it will land: its saved offset,
//     clamped to its height; a column never visited (or any, while the page is above the pills) from its top;
//   - in the frame the strip settles on a new column (levain clips the others: its section loses its max-height), the
//     shift comes off and the page's scroll is set to the same place, before the browser paints;
//   - a column too short to reach that place gets a floor (a min-height on its body) so the page can scroll there; the
//     floor only shrinks, as the page scrolls back up, so the page's end follows the screen's bottom and never clamps.
//
// T537 (the new shape's two strips, one per view): a column can land at its end the first time it is seen (Chat: its
// newest message), and a strip that is taken away and put back (the view switched, and back) comes back on the column
// it was on, at the place it was: `opts` on the hook, one hook per view. Without `opts` nothing here changes.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

/** How far the page is scrolled into the column in view: 0 until the pills pin (`s0`). */
export const offsetOf = (y: number, s0: number) => Math.max(0, y - s0);

/** The deepest offset a column of `height` can rest at with the screen filled: the room under the pinned pills is `view`. */
export const maxOffset = (height: number, view: number) => Math.max(0, height - view);

/** Where the page lands on a column: at the page's top part (the pills not yet pinned) it stays; with the pills pinned
 *  (a column from its top on: the place a fresh column lands, so 1 px of rounding counts as pinned), the column comes in
 *  at its saved offset (none: its top; or, a column that lands at its `end` (T537: Chat), its deepest offset, so its
 *  last line is at the screen's bottom), clamped to its height. */
export const landing = (y: number, s0: number, saved: number | undefined, max: number, end = false) =>
  y < s0 - 1 ? y : s0 + Math.min(Math.max(0, saved ?? (end ? max : 0)), max);

/** The column height (from the strip's top, `top` in the page) that lets the page scroll to `y` with the screen filled. */
export const floorFor = (y: number, top: number, inner: number) => Math.max(0, y + inner - top);

/** The page the strip rests on (within 1 px of a whole page), by key; null between pages. */
export const restingPage = (scrollLeft: number, width: number, keys: readonly string[]) => {
  if (width <= 0) return null;
  const i = Math.round(scrollLeft / width);
  return Math.abs(scrollLeft - i * width) <= 1 ? keys[i] ?? null : null;
};

/** Where levain says nothing (its clip never seen), the strip quiet on another page than the settled one settles there. */
export const STRIP_QUIET = 250;
export const settleTo = (settled: string, resting: string | null) => (resting && resting !== settled ? resting : null);

/** Saved offsets, per column. */
export class Positions {
  private at = new Map<string, number>();
  save(key: string, offset: number) { this.at.set(key, Math.max(0, offset)); }
  get(key: string) { return this.at.get(key); }
  /** Where the page lands paging to `key` from `y`, the column `height` tall. */
  land(key: string, y: number, s0: number, height: number, view: number, end = false) { return landing(y, s0, this.get(key), maxOffset(height, view), end); }
  /** Forgets a column's place (T537: its contents are another idea's now), so it lands as one never seen. */
  forget(key: string) { this.at.delete(key); }
}

type Geometry = { s0: number; top: number; view: number; inner: number };

/**
 * Wires the above to the phone's strip while `on` (the work tab: the strip is mounted). `at` is the column in view when it
 * mounts. Returns a ref for each column's body (the strip's column content, by key): the shift and floor go on it.
 */
export function useColumnScroll(at: string, on: boolean, opts?: { /** the columns that land at their end the first time (Chat) */ end?: readonly string[] }) {
  const bodies = useRef(new Map<string, HTMLElement>());
  const positions = useRef(new Positions());
  const first = useRef(at);
  first.current = at;
  // T537: a strip that comes and goes (one per view) keeps its place across it
  const kept = !!opts;
  const ends = useRef(opts?.end);
  ends.current = opts?.end;
  const isEnd = (key: string) => !!ends.current?.includes(key);
  /** the page's scroll as last heard, so a strip arriving reads where the page was before the swap (the browser clamps
   *  the scroll when the page gets shorter, and says so only afterwards) */
  const pageY = useRef(0);
  /** the floors in force, by column: the arriving strip's own is set before the main effect runs */
  const floors = useRef(new Map<string, number>()).current;
  const refs = useMemo(() => new Map<string, (el: HTMLElement | null) => void>(), []);
  const body = (key: string) => {
    let r = refs.get(key);
    if (!r) refs.set(key, r = el => { if (el) bodies.current.set(key, el); else bodies.current.delete(key); });
    return r;
  };

  useEffect(() => {
    if (!kept) return;
    const hear = () => { pageY.current = window.scrollY; };
    hear();
    window.addEventListener('scroll', hear, { passive: true });
    return () => window.removeEventListener('scroll', hear);
  }, [kept]);

  // T537: the strip arrives (the view switched to it): before the browser paints, the page is put where its column in
  // view lands (its saved place; Chat the first time: its end), with a floor under it when the column is too short
  useLayoutEffect(() => {
    if (!on || !kept) return;
    const key = first.current, el = bodies.current.get(key);
    const strip = el?.closest<HTMLElement>('[data-strip]');
    const pills = strip?.parentElement?.querySelector<HTMLElement>('[data-pills]');
    if (!el || !strip || !pills) return;
    const y = pageY.current;
    const pinned = (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight;
    const top = strip.getBoundingClientRect().top + window.scrollY;
    const natural = (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? el.offsetHeight;
    const land = positions.current.land(key, y, top - pinned, natural, window.innerHeight - pinned, isEnd(key));
    const h = floorFor(land, top, window.innerHeight);
    if (h > natural) { floors.set(key, h); el.style.minHeight = `${h}px`; }
    if (land !== window.scrollY) window.scrollTo({ top: land, behavior: 'instant' as ScrollBehavior });
    pageY.current = land;
  }, [on, kept]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!on) return;
    const els = bodies.current;
    const strip = [...els.values()][0]?.closest<HTMLElement>('[data-strip]');
    const pills = strip?.parentElement?.querySelector<HTMLElement>('[data-pills]');
    if (!strip || !pills) return;
    // the strip's page a body is on (levain's section; a column may hold sections of its own)
    const section = (el: HTMLElement) => el.parentElement;
    const rail = section([...els.values()][0]!)?.parentElement;
    // the strip's pages in order, by the key of the body on each
    const keys = () => [...(rail?.children ?? [])].map(page => [...els].find(([, el]) => el.parentElement === page)?.[0] ?? '');
    // the column levain shows (the one it leaves unclipped), else the first in view
    const shown = () => {
      const open = [...els].filter(([, el]) => !section(el)?.style.maxHeight);
      return open.length === 1 ? open[0]![0] : null;
    };
    let settled = shown() ?? first.current;
    let lastY = window.scrollY;
    const shifts = new Map<string, number>();
    const natural = (el: HTMLElement) => (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? el.offsetHeight;
    const geometry = (): Geometry => {
      const pinned = (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight;
      const top = strip.getBoundingClientRect().top + window.scrollY;
      return { s0: top - pinned, top, view: window.innerHeight - pinned, inner: window.innerHeight };
    };
    const floor = (key: string, el: HTMLElement, h: number | undefined) => {
      if (h === undefined || h <= natural(el)) { floors.delete(key); el.style.minHeight = ''; } else { floors.set(key, h); el.style.minHeight = `${h}px`; }
    };
    const shift = (key: string, el: HTMLElement, d: number) => {
      if (d) { shifts.set(key, d); el.style.transform = `translateY(${d}px)`; } else { shifts.delete(key); el.style.transform = ''; }
    };
    // the strip at rest on the column in view (no swipe, no pill's slide): only then do the columns out of view move
    const atRest = () => {
      const page = els.get(settled)?.parentElement;
      const i = page?.parentElement ? [...page.parentElement.children].indexOf(page) : -1;
      return i >= 0 && Math.abs(strip.scrollLeft - i * strip.clientWidth) <= 1;
    };
    const place = (y: number) => {
      if (!strip.isConnected) return; // T537: the strip was taken away (the view switched); its last places stand
      const g = geometry();
      if (kept && atRest()) positions.current.save(settled, offsetOf(y, g.s0));
      const own = els.get(settled), f = floors.get(settled);
      // the column in view: its floor follows the page back up, never down
      if (own && f !== undefined) floor(settled, own, Math.min(f, floorFor(y, g.top, g.inner)));
      if (!atRest()) return;
      for (const [key, el] of els) {
        if (key === settled) continue;
        const land = positions.current.land(key, y, g.s0, natural(el), g.view, isEnd(key));
        shift(key, el, y - land);
        // tall enough to reach `land` once it's in view, and meanwhile to cover the screen (levain clips a column out
        // of view to its own height, so a body shifted past it would show nothing)
        floor(key, el, floorFor(Math.max(land, y), g.top, g.inner));
      }
    };
    // the page's scroll now, not the last scroll event's: the page may still be coasting
    const swap = (now: string) => {
      const g = geometry();
      const from = settled, y = Math.max(0, window.scrollY);
      positions.current.save(from, offsetOf(y, g.s0));
      settled = now;
      // the page goes where the incoming column already shows: its shift comes off and the scroll takes its place
      const land = y - (shifts.get(now) ?? 0);
      const el = els.get(now)!;
      shift(now, el, 0);
      if (land !== window.scrollY) window.scrollTo({ top: land, behavior: 'instant' as ScrollBehavior });
      lastY = land;
      // its floor now only what lets the page rest there
      floor(now, el, floorFor(land, g.top, g.inner));
      place(land);
    };
    // levain's settle: the column it leaves unclipped
    const settle = () => { const now = shown(); if (now && now !== settled) swap(now); };
    const onScroll = () => { lastY = window.scrollY; place(lastY); };
    // the strip coming to rest on its page (scrollend, or levain's settle) lets the columns out of view take their places
    // and, should levain's clip never be seen, the strip quiet on another page settles there all the same
    let quiet = 0;
    const onStrip = () => {
      if (atRest()) place(lastY);
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        const to = settleTo(settled, restingPage(strip.scrollLeft, strip.clientWidth, keys()));
        if (to) swap(to);
      }, STRIP_QUIET);
    };
    // only levain's pages (their clip), not what's in them: the shifts and floors written here, cards' own motion
    const mo = new MutationObserver(settle);
    for (const page of rail?.children ?? []) mo.observe(page, { attributes: true, attributeFilter: ['style'] });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place(lastY));
    for (const el of els.values()) if (el.firstElementChild) ro?.observe(el.firstElementChild);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    strip.addEventListener('scroll', onStrip, { passive: true });
    place(lastY);
    return () => {
      mo.disconnect(); ro?.disconnect(); window.clearTimeout(quiet);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      strip.removeEventListener('scroll', onStrip);
      for (const el of els.values()) { el.style.transform = ''; el.style.minHeight = ''; }
      floors.clear();
    };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps

  // T537: `forget(key)`: the column's contents changed (another idea's chat), so it lands as one never seen
  return Object.assign(body, { forget: (key: string) => positions.current.forget(key) });
}
