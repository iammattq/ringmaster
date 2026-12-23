// What an idea's track is made of (T539; core/board/ideas.mjs words it): the note over it and an item's row, which
// opens what it names. The rows are drawn in "This idea" (IdeaSide.tsx, T868); what the board has open
// (TrackOpenContext) is Flow's and the chat's too.
//
// An item is the folded Ask line's row (`.ask-row`), a button when it opens something, growing into its dialog as a
// card does (a shared layoutId, `collapse`).
import { createContext, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { morphId } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import type { BoardQuestion, Idea, IdeaItem, IdeaOpen, IdeaStage } from '../../../../core/types';
import { useShapeContext } from './context';
import { runningAge } from './ReviewDialog';
import './track.css';

/** Talk always has its chat, whatever the track holds. */
export const stageItems = (idea: Pick<Idea, 'track' | 'messages'>, stage: IdeaStage): IdeaItem[] => {
  const items = idea.track[stage] ?? [];
  return stage === 'Talk' && !items.length ? [{ text: 'This chat', line: idea.messages === 1 ? '1 message' : `${idea.messages} messages` }] : items;
};

/**
 * A running review's row says how long it has run from the review's own start, as its dialog does (runningAge, T560):
 * the state's line was worded when the state was read, the dialog's when it is drawn. Any other item as it comes.
 */
export function liveItem(item: IdeaItem, questions: Pick<BoardQuestion, 'reviews'>[] = [], now = Date.now()): IdeaItem {
  if (item.open?.kind !== 'review') return item;
  const r = questions.flatMap(q => q.reviews ?? []).find(x => x.id === item.open!.id);
  return r?.running && !r.answer ? { ...item, line: runningAge(r, now) } : item;
}

/** The note over its parts: the idea's badge; a Parked idea's reason; how a Done one ended. */
export function trackNote(i: Pick<Idea, 'state' | 'badge' | 'reason' | 'release' | 'dropped'>): string {
  if (i.state === 'parked') return i.reason ? `Parked: ${i.reason}` : 'Parked';
  if (i.state === 'done') return i.badge ?? (i.dropped ? (i.reason ? `Dropped: ${i.reason}` : 'Dropped') : i.release ? `Shipped ${i.release}` : 'Done');
  return i.badge ?? '';
}

/** That note as drawn: muted, amber when the idea waits on the designer. */
export function TrackBadge() {
  const { idea } = useShapeContext();
  const note = idea ? trackNote(idea) : '';
  if (!note) return null;
  return <span className={'track-note' + (idea!.you && idea!.state === 'active' ? ' you' : '')} data-badge title={note}>{note}</span>;
}

/**
 * What the board has open from the track, and each target's dialog (Board.tsx provides it round the shape): `keyOf`
 * names the dialog a review, a concept or a card opens in (its StatusCardDialog id), so the item can grow into it;
 * `opened` is the one open now, whose item gives up its place while it is; `opens` says whether a target has anything
 * to open (a card that left the board with no done line has not: its item is plain words, not a button).
 */
export interface TrackOpen { opened: string | null; keyOf: (t: IdeaOpen) => string | undefined; opens: (t: IdeaOpen) => boolean }
export const TrackOpenContext = createContext<TrackOpen>({ opened: null, keyOf: () => undefined, opens: () => true });

const LONG_PRESS = 500;
/** An item's row: its words cut to one line, its live line at the right; whole on hover (its title) and on a long
 *  press (which then opens nothing), as a card's status line is (faces.tsx StatusLine). */
export function Item({ item, i, morph, open, onOpen }: { item: IdeaItem; i: number; morph?: string; open: boolean; onOpen?: () => void }) {
  const reduce = useReducedMotion();
  const [full, setFull] = useState(false);
  const timer = useRef<number>(undefined), pressed = useRef(false);
  const box = useRef<HTMLElement | null>(null);
  const height = useRef<number>(undefined);
  if (morph && open) return <div style={{ height: height.current }} aria-hidden data-track-held />;
  const whole = item.line ? `${item.text} · ${item.line}` : item.text;
  const rest = {
    ref: (el: HTMLElement | null) => { box.current = el; if (el) height.current = el.offsetHeight; },
    className: 'ask-row track-item' + (full ? ' full' : ''), title: whole, style: { '--i': i } as CSSProperties,
    'data-idea-item': '', 'data-track-item': item.open?.kind ?? (onOpen ? 'chat' : ''), 'data-id': item.open?.id, 'data-you': item.you || undefined,
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType !== 'mouse') { pressed.current = false; timer.current = window.setTimeout(() => { pressed.current = true; setFull(f => !f); }, LONG_PRESS); } },
    onPointerUp: () => window.clearTimeout(timer.current), onPointerCancel: () => window.clearTimeout(timer.current), onPointerLeave: () => window.clearTimeout(timer.current),
    onContextMenu: (e: React.MouseEvent) => { if (pressed.current) e.preventDefault(); },
    // the long press's own click: never the item's tap
    onClickCapture: (e: React.MouseEvent) => { if (pressed.current) { pressed.current = false; e.stopPropagation(); e.preventDefault(); } },
  };
  const words: ReactNode = <><span className="track-words">{item.text}</span>{item.line && <span className={'track-live' + (item.you ? ' you' : '')}>{item.line}</span>}</>;
  if (!onOpen) return <div {...rest} data-plain="">{words}</div>;
  return morph
    ? <motion.button type="button" layoutId={morphId(morph)} transition={motionFor('collapse', reduce)} {...rest} aria-label={whole} onClick={onOpen}>{words}</motion.button>
    : <button type="button" {...rest} aria-label={whole} onClick={onOpen}>{words}</button>;
}

/** The panel's name, and its button's (T866; IdeaSide.tsx). */
export const ABOUT = 'This idea';
