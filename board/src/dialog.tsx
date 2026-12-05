// Every dialog fits the screen (T87; ly1/board.css, "every dialog fits the screen"): a dialog's body goes in a
// DialogBody, which gives way and scrolls between the header and the actions. Once it scrolls it says so (data-scrolls:
// a hairline above and below) and takes a keyboard stop, so it can be scrolled without a pointer.
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';

type Viewport = { height: number; offsetTop: number; scale?: number };
type Box = { top: number; bottom: number };

/** How much of the layout viewport the phone's keyboard covers: the visual viewport's bottom above the layout's. A
 *  pinch zoom shrinks the visual viewport too; that isn't a keyboard. */
export const keyboardInset = ({ innerHeight, visualViewport: v }: { innerHeight: number; visualViewport?: Viewport | null }) =>
  v && Math.abs((v.scale ?? 1) - 1) < 0.01 ? Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) : 0;

/** How far a sheet's body scrolls so `field` shows: its bottom above the body's bottom padding (which holds the
 *  keyboard's height, board.css), its top below the body's top. Positive scrolls down. */
export const revealBy = (field: Box, body: Box, padBottom: number) => {
  const below = field.bottom - (body.bottom - padBottom);
  if (below > 0) return Math.min(below, field.top - body.top);
  return field.top < body.top ? field.top - body.top : 0;
};

/**
 * T448: a sheet keeps its answers above the phone's keyboard. levain's sheet docks to the layout viewport's bottom, and
 * iOS's keyboard (and its form bar) shrinks only the visual viewport, so the sheet's actions sat under it. While the
 * keyboard is up the page carries its height (--rm-keyboard) and how far iOS panned the page (--rm-keyboard-top); the
 * sheet's body takes the first as bottom padding and the sheet's cap takes the second (board.css), and the focused
 * field is scrolled into what's left. One watcher for the page, however many dialogs ask for it.
 */
let users = 0;
let stop: (() => void) | undefined;
export function watchKeyboard() {
  const v = window.visualViewport;
  if (!v) return () => {};
  if (users++ === 0) {
    const root = document.documentElement.style;
    const fit = () => {
      const k = keyboardInset(window);
      if (!k) { root.removeProperty('--rm-keyboard'); root.removeProperty('--rm-keyboard-top'); return; }
      root.setProperty('--rm-keyboard', k + 'px');
      root.setProperty('--rm-keyboard-top', Math.max(0, Math.round(v.offsetTop)) + 'px');
      const f = document.activeElement;
      const body = f instanceof HTMLElement && f.matches('textarea, input') ? f.closest<HTMLElement>('[data-sheet-body]') : null;
      if (f && body) body.scrollTop += revealBy(f.getBoundingClientRect(), body.getBoundingClientRect(), parseFloat(getComputedStyle(body).paddingBottom) || 0);
    };
    fit();
    v.addEventListener('resize', fit); v.addEventListener('scroll', fit); document.addEventListener('focusin', fit);
    stop = () => {
      v.removeEventListener('resize', fit); v.removeEventListener('scroll', fit); document.removeEventListener('focusin', fit);
      root.removeProperty('--rm-keyboard'); root.removeProperty('--rm-keyboard-top');
    };
  }
  return () => { if (--users === 0) { stop?.(); stop = undefined; } };
}

type Win = Pick<Window, 'innerHeight' | 'innerWidth' | 'scrollX' | 'scrollY' | 'setTimeout' | 'clearTimeout' | 'requestAnimationFrame' | 'cancelAnimationFrame'> & { visualViewport?: (Viewport & EventTarget) | null; scrollTo(o: ScrollToOptions): void };
type Doc = EventTarget & { activeElement: Element | null; documentElement: { scrollHeight: number; style: { minHeight: string } } };

/** More than a browser's toolbars ever take from the layout viewport: a layout viewport this much shorter than the
 *  tallest seen at this width is a keyboard's shrink that stayed. */
export const SHRUNK = 150;

/** The viewport iOS left where the keyboard had it (T449), read with nothing being typed in: the visual viewport still
 *  panned or short of the layout viewport, or the layout viewport itself still a keyboard short of `tall` (the tallest
 *  seen at this width). A pinch zoom pans and shortens the visual viewport too; that isn't stuck. */
export const viewportStuck = ({ innerHeight, visualViewport: v }: { innerHeight: number; visualViewport?: Viewport | null }, tall = 0) =>
  !!v && Math.abs((v.scale ?? 1) - 1) < 0.01 && (v.offsetTop > 0.5 || innerHeight - v.height > 0.5 || tall - innerHeight > SHRUNK);

const typing = (el: Element | null) => !!el && typeof (el as HTMLElement).matches === 'function' &&
  (el as HTMLElement).matches('textarea, input, select, [contenteditable]:not([contenteditable="false"])');

/** How long the keyboard takes to go, then the checks after it: a nudge at each while the viewport is still stuck. */
export const UNSTICK_AT = [350, 800, 1500];

/** How long after the keyboard closes a shrink still reads as the keyboard's, never as the window's new height. */
export const KEYBOARD_GRACE = 5000;

/**
 * T449: iOS (26, and again 27: WebKit 297779) can leave the viewport where the keyboard had it once the keyboard closes:
 * every fixed and sticky part of the page (the sheet, the + button, the pinned column pills) keeps anchoring to the
 * shrunk, panned viewport and rides up the screen with the page, until something makes WebKit lay the viewport out
 * again. A 1px scroll and back does: the 1px held for two frames, so WebKit lays it out before the scroll goes back (a
 * page too short to scroll is made 1px taller for those frames; a page scrolled meanwhile, a fling, isn't sent back).
 * When typing ends (focus leaves a text field for something that isn't one) or a dialog closes after its field was
 * typed in (Safari sends no focusout when a sheet goes with its field focused: Escape, a swipe; the watcher keeps its
 * own note of the typing, as the field is gone by the time the dialog's cleanup runs), the page is nudged once the
 * keyboard is down, and again at each later check while the viewport still reads stuck; a stuck viewport seen with no
 * typing (a resize of the visual viewport) gets the same checks. A shrink the nudges didn't clear, well after any
 * keyboard, is taken as the new tallest, so a window made shorter isn't read stuck for good. One watcher for the page;
 * returns its stop and `check` (what a dialog's close calls).
 */
export function unstickViewport(win: Win = window, doc: Doc = document) {
  const v = win.visualViewport;
  if (!v) return { stop: () => {}, check: () => {} };
  let timers: number[] = [];
  // the tallest layout viewport seen at this width with nothing typed in and the viewport reading right
  let tall = 0, wide = win.innerWidth;
  const note = () => {
    if (win.innerWidth !== wide) { wide = win.innerWidth; tall = 0; }
    if (!typing(doc.activeElement) && !viewportStuck(win)) tall = Math.max(tall, win.innerHeight);
  };
  note();
  const clear = () => { for (const t of timers) win.clearTimeout(t); timers = []; };
  const instant = 'instant' as ScrollBehavior;
  // the nudge under way: its frame and what ends it (the scroll back, unless the page moved, and the page's height)
  let frame = 0, finish: (() => void) | undefined;
  const nudge = () => {
    if (finish) return;
    const left = win.scrollX, top = win.scrollY, root = doc.documentElement, was = root.style.minHeight;
    // nowhere to scroll: 1px more page for the nudge's frames
    const short = top < 1 && root.scrollHeight - win.innerHeight < 1;
    if (short) root.style.minHeight = `${win.innerHeight + 1}px`;
    const to = top > 0 ? top - 1 : top + 1;
    finish = () => {
      finish = undefined;
      // scrolled since (a fling, a finger): it stays where that left it
      if (Math.abs(win.scrollY - to) < 0.5) win.scrollTo({ left, top, behavior: instant });
      if (short) root.style.minHeight = was;
    };
    win.scrollTo({ left, top: to, behavior: instant });
    frame = win.requestAnimationFrame(() => { frame = win.requestAnimationFrame(() => { frame = 0; finish?.(); }); });
  };
  // typed in since the keyboard last went (focusin on a field; a dialog closing over it sends no focusout in Safari)
  let typed = false, closedAt = -Infinity;
  // `always` (the keyboard closing): the first check nudges even if the numbers agree (iOS can shrink the layout
  // viewport with the visual one)
  const settle = (always: boolean) => {
    // checks already under way stand: a dialog closing ms after its field's focusout mustn't drop the keyboard's nudge
    if (!always && timers.length) return;
    clear();
    if (always) { typed = false; closedAt = Date.now(); }
    timers = UNSTICK_AT.map((at, i) => win.setTimeout(() => {
      const last = i === UNSTICK_AT.length - 1;
      if (last) timers = [];
      if (typing(doc.activeElement)) return clear();
      const stuck = viewportStuck(win, tall);
      if ((always && i === 0) || stuck) nudge();
      // still a keyboard short after every nudge, well after any keyboard: that's this window's height now
      if (last && stuck && !viewportStuck(win) && Date.now() - closedAt > KEYBOARD_GRACE) tall = win.innerHeight;
      note();
    }, at));
  };
  const onBlur = (e: Event) => {
    if (typing(e.target as Element | null) && !typing((e as FocusEvent).relatedTarget as Element | null)) settle(true);
  };
  const onFocus = (e: Event) => { if (typing(e.target as Element | null)) typed = true; };
  const onResize = () => { note(); if (!timers.length && !typing(doc.activeElement) && viewportStuck(win, tall)) settle(false); };
  doc.addEventListener('focusin', onFocus);
  doc.addEventListener('focusout', onBlur);
  v.addEventListener('resize', onResize);
  return {
    stop: () => {
      clear(); if (frame) win.cancelAnimationFrame(frame); frame = 0; finish?.();
      doc.removeEventListener('focusin', onFocus); doc.removeEventListener('focusout', onBlur); v.removeEventListener('resize', onResize);
    },
    // a dialog closing: after typing with no focusout since, the keyboard is going too; otherwise only a stuck viewport
    // is nudged
    check: () => settle(typed || typing(doc.activeElement)),
  };
}
/** The page's watcher: phones only (a coarse pointer), where a keyboard comes and goes over the page. */
let page: ReturnType<typeof unstickViewport> | undefined;
if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) page = unstickViewport();
// a hot reload replaces this module: its old watcher goes with it (dev only)
(import.meta as { hot?: { dispose(f: () => void): void } }).hot?.dispose(() => page?.stop());
/** A dialog closed: the same checks as typing ending (T449). */
export const viewportCheck = () => page?.check();

/** Keeps the open dialog's answers above the phone's keyboard (T448). DialogBody calls it; so does a dialog's step. */
export const useKeyboardLift = () => useEffect(() => { const stop = watchKeyboard(); return () => { stop(); viewportCheck(); }; }, []);

export function DialogBody({ children, className = 'space-y-sm', ...rest }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, unknown>) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useKeyboardLift();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    check();
    return () => ro.disconnect();
  });
  return (
    <div ref={box} data-dialog-scroll data-scrolls={scrolls || undefined} tabIndex={scrolls ? 0 : undefined} className={className} {...rest}>
      {children}
    </div>
  );
}
