// Idea view's panes as columns (T535): Ideas, Chat, Where it is. The desktop grid and the phone's strip both draw from
// them, so a pane is written once.
import { useRef, useState, type ReactNode } from 'react';
import type { BoardState } from '../../../../core/types';
import type { ColumnSpec } from '../columns';
import { VIEW_NAMES } from '../pageTitle';
import { IdeaChat } from './IdeaChat';
import { IdeasList } from './IdeasList';
import { Track, TrackBadge } from './Track';

export const IDEAS = VIEW_NAMES.idea, CHAT = 'Chat', TRACK = 'Where it is';

/** The Ideas column alone (the desktop's Features pane, with its New). */
export function ideasColumn(state: BoardState): ColumnSpec & { body: ReactNode } {
  const active = (state.ideas ?? []).filter(i => i.state === 'active');
  return { title: IDEAS, glyph: active.some(i => i.you) ? 'you' : 'todo', count: active.length, you: active.some(i => i.you), body: <IdeasList /> };
}

export function ideaColumns(state: BoardState, idea?: { messages: number; you?: true }): (ColumnSpec & { body: ReactNode })[] {
  return [
    ideasColumn(state),
    { title: CHAT, glyph: 'ask', count: idea?.messages ?? 0, body: <IdeaChat /> },
    { title: TRACK, glyph: idea?.you ? 'you' : 'stack', count: 0, hideCount: true, action: <TrackBadge />, body: <Track /> },
  ];
}

// ---- the Features list's width on the desktop (T634, T644) ----
// The designer drags the list's right edge (or uses the arrow keys on it) so longer titles show. It opens at 300 px
// (T644: wider than T634's 220, which stays the least); the most is 30% of the window, never over 420 px. The width is
// kept in this browser (a kept width under the default stays: it was someone's choice); a window made narrower later is
// clamped in CSS (Shape's grid), the kept width untouched.
export const IDEAS_W = 300, IDEAS_MIN = 220, IDEAS_MAX = 420, IDEAS_STEP = 16;
export const IDEAS_W_KEY = 'rm-ideas-width';
/** The widest the list may be in a window `windowW` wide. */
export const ideasMax = (windowW: number) => Math.min(IDEAS_MAX, Math.max(IDEAS_MIN, Math.floor(windowW * 0.3)));
/** `w` held between the least and the window's most, in whole pixels. */
export const clampIdeas = (w: number, windowW: number) => Math.round(Math.min(ideasMax(windowW), Math.max(IDEAS_MIN, w)));
/** The grid's track for a kept width: the same clamp in CSS, so a window resize never needs a render. */
export const ideasTrack = (w: number) => `clamp(${IDEAS_MIN}px, ${w}px, min(${IDEAS_MAX}px, 30vw))`;
/** The kept width (the default when none, or storage is out of reach). */
export function storedIdeasW(): number {
  try { const v = Number(localStorage.getItem(IDEAS_W_KEY)); return Number.isFinite(v) && v >= IDEAS_MIN ? Math.min(v, IDEAS_MAX) : IDEAS_W; } catch { return IDEAS_W; }
}
export function storeIdeasW(w: number) {
  try { if (w === IDEAS_W) localStorage.removeItem(IDEAS_W_KEY); else localStorage.setItem(IDEAS_W_KEY, String(w)); } catch { /* kept for this page only */ }
}
/** The key's new width, or undefined for a key the edge doesn't take. */
export function ideasKey(key: string, w: number, windowW: number): number | undefined {
  const to = key === 'ArrowLeft' ? w - IDEAS_STEP : key === 'ArrowRight' ? w + IDEAS_STEP : key === 'Home' ? IDEAS_MIN : key === 'End' ? IDEAS_MAX : undefined;
  return to === undefined ? undefined : clampIdeas(to, windowW);
}

/** The list's width and its setter; `keep` writes it to storage (a drag's end, a key). */
export function useIdeasWidth(): [number, (w: number, keep?: boolean) => void] {
  const [w, setW] = useState(storedIdeasW);
  return [w, (to, keep) => { setW(to); if (keep) storeIdeasW(to); }];
}

/** The list's right edge (levain has no splitter: a local one, the smallest that works): a vertical separator in the
 *  grid's gap, dragged with the pointer or moved with the arrow keys (Home and End: the least and the most). */
export function IdeasEdge({ width, onWidth }: { width: number; onWidth: (w: number, keep?: boolean) => void }) {
  const from = useRef<{ x: number; w: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const shown = typeof window === 'undefined' ? width : clampIdeas(width, window.innerWidth);
  const at = (x: number) => clampIdeas(from.current!.w + x - from.current!.x, window.innerWidth);
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!from.current) return;
    onWidth(e.type === 'lostpointercapture' ? from.current.last : at(e.clientX), true);
    from.current = null; setDragging(false);
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={`${IDEAS} width`} tabIndex={0} data-ideas-edge="" data-dragging={dragging || undefined}
      aria-valuenow={shown} aria-valuemin={IDEAS_MIN} aria-valuemax={typeof window === 'undefined' ? IDEAS_MAX : ideasMax(window.innerWidth)}
      className="rm-ideas-edge"
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.preventDefault(); // no text selection while dragging; that also stops the click's own focus, so focus it here (arrow keys work after a click)
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, w: shown, last: shown }; setDragging(true);
      }}
      onPointerMove={e => { if (from.current) onWidth((from.current.last = at(e.clientX))); }}
      // capture lost some other way (the window left mid-drag): the drag ends where it was, so no unpressed move resizes
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onKeyDown={e => { const to = ideasKey(e.key, shown, window.innerWidth); if (to !== undefined) { e.preventDefault(); onWidth(to, true); } }} />
  );
}
