// ?debug on the phone preview: the build, the browser, and a live log of what the browser did with the touch (whether
// moves could be and were cancelled, pointer cancels, selections, scrolls, lifts and drops). One screenshot from a
// real phone then says why a drag did or didn't happen. Plain text, out of the finger's way.
import { useEffect, useState } from 'react';

// T227: and what a pinch on an image does: each pointer down, up and cancel (its id, kind and what it landed on), how
// many fingers each touch saw, WebKit's gesture events (their scale, whether the zoom lock prevented them), the page's
// own zoom (visualViewport.scale) and the viewer's (data-zoom), with the zoom lock's state and the touch-action under
// the finger. The Home Screen app has no address bar for ?debug, and keeps its own storage, so five taps on the phone
// menu's Version row within 3 s turn it on (or off) there, remembered (rm-debug) and reloaded.
declare const __BUILD__: string;
const KEY = 'rm-debug';
const stored = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const DEBUG = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('debug') || stored());

/** The taps kept after one at `t` (ms): those within the last 3 s; five of them turn debug over. */
export const debugTaps = (taps: number[], t: number) => [...taps.filter(x => t - x < 3000), t];
let taps: number[] = [];
/** One tap on the Version row: the fifth within 3 s turns the remembered debug flag over and reloads. */
export function versionTap() {
  taps = debugTaps(taps, Date.now());
  if (taps.length < 5) return;
  taps = [];
  try { if (stored()) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '1'); } catch { return; }
  location.reload();
}

type Logger = (line: string) => void;
let log: Logger = () => {};
/** Adds a line to the overlay, when it's on. */
export const debugLog = (line: string) => log(line);

export function DebugOverlay() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const t0 = performance.now();
    log = l => setLines(ls => [...ls.slice(-24), `${((performance.now() - t0) / 1000).toFixed(2)} ${l}`]);
    const at = (e: Element | null) => (e?.closest('[role="listitem"]') ? 'card' : e?.closest('[data-sortable-handle]') ? 'grip'
      : e?.closest('[role="slider"]') ? 'handle' : e?.closest('[data-pair-zoom]') ? `pair ${e.tagName.toLowerCase()}`
      : e?.closest('[data-image-viewer]') ? `viewer ${e.tagName.toLowerCase()}` : e?.tagName.toLowerCase() ?? '?');
    const viewerZoom = () => [...document.querySelectorAll('[data-image-viewer], [data-pair-zoom]')].map(v => v.getAttribute('data-zoom')).pop() ?? '-';
    // the touch-action from the finger's element up to the root, each one set (not auto)
    const actions = (e: Element | null) => {
      const out: string[] = [];
      for (let el = e; el; el = el.parentElement) { const a = getComputedStyle(el).touchAction; if (a && a !== 'auto') out.push(`${el === document.documentElement ? 'html' : el.tagName.toLowerCase()}:${a}`); }
      return out.join(' < ') || 'auto';
    };
    log(`lock ${document.documentElement.hasAttribute('data-zoom-lock') ? 'on' : 'off'}; viewport "${document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '-'}"`);
    const moved = new Map<number, number>();
    const pdown = (e: PointerEvent) => { moved.set(e.pointerId, 0); log(`pdown #${e.pointerId} ${e.pointerType} on ${at(e.target as Element)} (${moved.size} down)`); };
    const pmove = (e: PointerEvent) => { if (moved.has(e.pointerId)) moved.set(e.pointerId, moved.get(e.pointerId)! + 1); };
    const pend = (e: PointerEvent) => {
      if (e.type === 'pointercancel') return;
      log(`pup #${e.pointerId} after ${moved.get(e.pointerId) ?? 0} moves; zoom ${viewerZoom()}, page ${(visualViewport?.scale ?? 1).toFixed(2)}`);
      moved.delete(e.pointerId);
    };
    const gesture = (e: Event) => setTimeout(() => {
      const g = e as Event & { scale?: number };
      if (e.type !== 'gesturechange' || !gestured) log(`${e.type} scale ${g.scale?.toFixed(2)} prevented ${e.defaultPrevented}`);
      gestured = e.type === 'gesturechange';
    });
    let gestured = false;
    let pageScale = visualViewport?.scale ?? 1;
    const vv = () => { const s = visualViewport?.scale ?? 1; if (Math.abs(s - pageScale) > 0.05) { pageScale = s; log(`page zoom ${s.toFixed(2)}`); } };
    let moves = 0, lastMove = '';
    const start = (e: TouchEvent) => {
      moves = 0; lastMove = '';
      log(`touchstart on ${at(e.target as Element)}, ${e.touches.length} finger${e.touches.length === 1 ? '' : 's'}${e.touches.length === 1 ? `, touch-action ${actions(e.target as Element)}` : ''}`);
    };
    // read after every listener has run: was the move cancellable, and did anyone cancel it?
    const move = (e: TouchEvent) => setTimeout(() => {
      moves++;
      const s = `cancelable ${e.cancelable}, prevented ${e.defaultPrevented}`;
      if (s !== lastMove) { log(`touchmove #${moves}: ${s}`); lastMove = s; }
    });
    const end = (e: TouchEvent) => log(`${e.type} after ${moves} moves`);
    const pcancel = (e: PointerEvent) => { moved.delete(e.pointerId); log(`pointercancel #${e.pointerId} (the browser took the gesture)`); };
    const sel = () => { const t = getSelection()?.toString() ?? ''; if (t) log(`selection: "${t.slice(0, 24)}"`); };
    const menu = () => log('contextmenu');
    let scrolled = 0;
    const scroll = (e: Event) => { const n = performance.now(); if (n - scrolled > 400) { scrolled = n; log(`scroll ${e.target === document ? 'page' : 'strip'}`); } };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', end, { passive: true });
    window.addEventListener('pointercancel', pcancel, true);
    window.addEventListener('pointerdown', pdown, true);
    window.addEventListener('pointermove', pmove, true);
    window.addEventListener('pointerup', pend, true);
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) window.addEventListener(g, gesture, { passive: true });
    visualViewport?.addEventListener('resize', vv);
    window.addEventListener('contextmenu', menu);
    document.addEventListener('selectionchange', sel);
    document.addEventListener('scroll', scroll, { capture: true, passive: true });
    return () => {
      log = () => {};
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
      window.removeEventListener('pointercancel', pcancel, true);
      window.removeEventListener('pointerdown', pdown, true);
      window.removeEventListener('pointermove', pmove, true);
      window.removeEventListener('pointerup', pend, true);
      for (const g of ['gesturestart', 'gesturechange', 'gestureend']) window.removeEventListener(g, gesture);
      visualViewport?.removeEventListener('resize', vv);
      window.removeEventListener('contextmenu', menu);
      document.removeEventListener('selectionchange', sel);
      document.removeEventListener('scroll', scroll, { capture: true });
    };
  }, []);
  return (
    <pre aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] m-0 max-h-[45dvh] overflow-hidden whitespace-pre-wrap break-all bg-black/80 px-2xs pt-3xs pb-[max(env(safe-area-inset-bottom),0.25rem)] font-mono text-[10px] leading-tight text-white">
      {`build ${__BUILD__}\n${navigator.userAgent}\n${lines.join('\n')}`}
    </pre>
  );
}
