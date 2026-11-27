// The startup page's hand-off (T185). index.html draws the page (#rm-startup, its look in startup.css) from the first
// frame and shows the connecting line after a second; React never redraws it, so its loop runs on unbroken. Before
// the first state, an error is a quiet second line under the connecting one (the page stays: the board's line, kept
// from what it said before); when the state arrives, the page leaves and is removed.
// T208: the page leaves at a loop's end (the line gone into the right tunnel, T210), never mid-motion and never before one whole
// loop from first paint: index.html's loop puts its start on the page (data-loop-start, on performance.now()'s clock).
// The leave is a soft-edged wipe from left to right, the line's way (startup.css's mask on [data-leaving]); under
// Reduce Motion there's no loop, so it leaves at once with a short fade.
import { useEffect } from 'react';

/** One loop of index.html's launch motion (its LOOP). */
export const LOOP_MS = 4200;
/** The wipe's length: startup.css's rm-su-wipe on [data-leaving]. */
export const WIPE_MS = 600;
/** Reduce Motion's leave: startup.css's opacity transition. */
export const FADE_MS = 240;

/** What the hand-off touches on the page (an HTMLElement, or a stand-in in the tests). */
export type StartupPage = {
  hasAttribute(n: string): boolean;
  getAttribute(n: string): string | null;
  setAttribute(n: string, v: string): void;
  remove(): void;
  querySelector(s: string): { textContent: string | null; removeAttribute(n: string): void } | null;
};

/** How long until the page may leave: the end of the loop in progress, but no sooner than one whole loop from its start
 *  (no loop: at once). */
export function leaveIn(start: number | null, now: number) {
  if (start === null || !Number.isFinite(start)) return 0;
  const loops = Math.max(1, Math.ceil((now - start) / LOOP_MS));
  return start + loops * LOOP_MS - now;
}

type LeaveClock = { later?: (f: () => void, ms: number) => unknown; now?: () => number; reduced?: boolean; atOnce?: boolean };
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const waiting = new WeakSet<StartupPage>();

/** At the loop's end, wipe the page off (Reduce Motion: fade it at once) and remove it once gone; atOnce skips the wait
 *  (a crash's leave). Again is a no-op. */
export function leaveStartup(page: StartupPage | null, { later = setTimeout, now = () => performance.now(), reduced = reducedMotion(), atOnce = false }: LeaveClock = {}) {
  if (!page || page.hasAttribute('data-leaving') || waiting.has(page)) return;
  const go = () => {
    waiting.delete(page);
    page.setAttribute('data-leaving', '');
    later(() => page.remove(), reduced ? FADE_MS : WIPE_MS);
  };
  const at = page.getAttribute('data-loop-start');
  const wait = reduced || atOnce ? 0 : leaveIn(at === null ? null : Number(at), now());
  if (wait <= 0) return go();
  waiting.add(page);
  later(go, wait);
}

/** The error under the connecting line (and the line itself shown at once), or none. */
export function noteStartup(page: StartupPage | null, note: string | null) {
  const el = page?.querySelector('.note');
  if (!page || !el) return;
  el.textContent = note ?? '';
  if (note) { page.setAttribute('data-late', ''); page.querySelector('.line')?.removeAttribute('aria-hidden'); }
}

/** The page's own leave, for whatever can't wait for a state: the page Guard's fallback (boundary.tsx's PageFallback),
 *  since a crash before the first state takes App, and useStartup with it, down. At once, as before T208: the Reload
 *  shouldn't wait out a loop. */
export function clearStartup() {
  leaveStartup(typeof document === 'undefined' ? null : document.getElementById('rm-startup'), { atOnce: true });
}

/** The page follows the board: noted while there's no state, gone once there is. */
export function useStartup(ready: boolean, note: string | null) {
  useEffect(() => {
    const page = document.getElementById('rm-startup');
    if (ready) leaveStartup(page); else noteStartup(page, note);
  }, [ready, note]);
}
