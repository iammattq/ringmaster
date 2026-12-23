// "This idea" (T539, T506 step two; T866: "Where it is" until then, a third column): the picked idea's seven stages, always all seven, each with what is on it
// (its reviews, concepts and cards), one live line for each, and the stage that needs the designer marked. Stages are
// groups, not a progress rail (ideas pivot): a stage's glyph says what is true of its own items, so an empty stage is
// the dashed ring wherever it sits, never a tick.
//
// The glyphs are the board's status rings (status.tsx); an item is the folded Ask line's row (`.ask-row`), a button
// when it opens something, growing into its dialog as a card does (a shared layoutId, `collapse`). Nothing scrolls
// inside the track: levain's SidePanel, opened from the chat's head, scrolls it (T866).
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { morphId, SidePanel } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import type { BoardQuestion, Idea, IdeaItem, IdeaOpen, IdeaStage } from '../../../../core/types';
import { Guard, maybeThrow } from '../../boundary';
import { StatusIcon, type Status } from '../status';
import { useShapeContext } from './context';
import { runningAge } from './ReviewDialog';
import './track.css';

export const STAGES: IdeaStage[] = ['Talk', 'Review', 'Concept', 'Cards', 'Build', 'In review', 'Done'];

/** What an item is doing: finished, running (a review, a member), waiting (a draft, a queued card), or the designer's. */
export type ItemState = 'done' | 'running' | 'waiting' | 'you';

/**
 * An item's state, from its stage and its live line (core/board/ideas.mjs words them; the fixture's are the
 * prototype's): the item carries no state of its own.
 *  - Talk's chat is finished once anything came of it (a later stage holds something) or the idea is done.
 *  - A review: "done", "failed", "didn't come back" are finished; "running" runs.
 *  - A concept: "saved", "updated" are finished; "writing" runs; a draft, one not saved or lost waits.
 *  - Under Cards a card with no line was made and has moved on (finished); a queued, briefed, saved or shelved one waits.
 *  - Under Build "built by …" is finished; anything else has a member on it.
 *  - In review something is reading or testing it, unless it waits on the designer.
 *  - What is under Done is finished.
 */
export function itemState(stage: IdeaStage, item: IdeaItem, idea: Pick<Idea, 'state' | 'track'>): ItemState {
  if (item.you) return 'you';
  const line = (item.line ?? '').toLowerCase();
  switch (stage) {
    case 'Talk': return idea.state === 'done' || STAGES.some(s => s !== 'Talk' && idea.track[s]?.length) ? 'done' : 'waiting';
    case 'Review': return line.startsWith('running') ? 'running' : 'done';
    case 'Concept': return line === 'writing' ? 'running' : line === 'saved' || line === 'updated' ? 'done' : 'waiting';
    case 'Cards': return line ? 'waiting' : 'done';
    case 'Build': return line.startsWith('built') ? 'done' : line.includes('in review') ? 'waiting' : 'running';
    case 'In review': return 'running';
    case 'Done': return 'done';
  }
}

/** Talk always has its chat, whatever the track holds. */
export const stageItems = (idea: Pick<Idea, 'track' | 'messages'>, stage: IdeaStage): IdeaItem[] => {
  const items = idea.track[stage] ?? [];
  return stage === 'Talk' && !items.length ? [{ text: 'This chat', line: idea.messages === 1 ? '1 message' : `${idea.messages} messages` }] : items;
};

/**
 * A stage's glyph, one of the board's rings: nothing on it → `todo` (the dashed ring); something there waits on the
 * designer → `you`; every item finished → `done`; something running → `active` (the ring turns), still `idle` on an
 * idea that isn't Active (nothing turns on a Parked or Done one); else `idle`.
 */
export function stageGlyph(idea: Pick<Idea, 'state' | 'track' | 'messages'>, stage: IdeaStage): Extract<Status, 'todo' | 'you' | 'done' | 'active' | 'idle'> {
  const states = stageItems(idea, stage).map(x => itemState(stage, x, idea));
  if (!states.length) return 'todo';
  if (states.includes('you')) return 'you';
  if (states.every(s => s === 'done')) return 'done';
  return states.includes('running') && idea.state === 'active' ? 'active' : 'idle';
}
/**
 * A running review's row says how long it has run from the review's own start, as its dialog does (runningAge, T560):
 * the state's line was worded when the state was read, the dialog's when it is drawn. Any other item as it comes.
 */
export function liveItem(item: IdeaItem, questions: Pick<BoardQuestion, 'reviews'>[] = [], now = Date.now()): IdeaItem {
  if (item.open?.kind !== 'review') return item;
  const r = questions.flatMap(q => q.reviews ?? []).find(x => x.id === item.open!.id);
  return r?.running && !r.answer ? { ...item, line: runningAge(r, now) } : item;
}
const GLYPH_WORD: Record<ReturnType<typeof stageGlyph>, string> = { todo: 'nothing yet', you: 'needs you', done: 'finished', active: 'running', idle: 'here now' };

/** The note over the stages: the idea's badge; a Parked idea's reason; how a Done one ended. */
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
function Item({ item, i, morph, open, onOpen }: { item: IdeaItem; i: number; morph?: string; open: boolean; onOpen?: () => void }) {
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
    'data-track-item': item.open?.kind ?? (onOpen ? 'chat' : ''), 'data-id': item.open?.id, 'data-you': item.you || undefined,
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

function Stages({ idea }: { idea: Idea }) {
  const { open, pickIdea, setAbout, state } = useShapeContext();
  const { opened, keyOf, opens } = useContext(TrackOpenContext);
  const reduce = useReducedMotion();
  maybeThrow('track');
  // Talk's item: the panel closes (T866) on the idea's chat at its newest message (the phone pages to Chat: pickIdea), the page to the pane's end
  // and the pane's own box to the thread's end (T619: out of a pinned send too, the way a thread reopens)
  const toChat = () => {
    setAbout(false);
    pickIdea(idea.id);
    requestAnimationFrame(() => {
      const behavior = reduce ? 'auto' : 'smooth';
      document.querySelector('[data-pane="chat"]')?.lastElementChild?.scrollIntoView({ block: 'end', behavior });
      const box = document.querySelector<HTMLElement>('[data-pane="chat"]:not([data-phone]) [data-chat-scroll]');
      box?.scrollTo({ top: box.scrollHeight, behavior });
    });
  };
  // one item for each dialog grows into it: a card listed under two stages has one dialog
  const morphs = new Set<string>();
  let n = 0;
  return (
    <div className="track" data-pane="track" data-idea={idea.id} data-idea-state={idea.state}>
      {STAGES.map(s => {
        const items = stageItems(idea, s).map(x => liveItem(x, state.questions)), glyph = stageGlyph(idea, s);
        return (
          <section key={s} className="track-stage" aria-label={s} data-stage={s} data-glyph={glyph}>
            <div className="track-rail" aria-hidden><StatusIcon status={glyph} decorative /><i /></div>
            <div className="track-body">
              <h3 className="track-name">{s}{glyph === 'you' && <span className="track-you">needs you</span>}<span className="sr-only">{glyph === 'you' ? '' : `, ${GLYPH_WORD[glyph]}`}</span></h3>
              {items.map((x, k) => {
                const key = x.open ? keyOf(x.open) : undefined;
                const morph = key && !morphs.has(key) ? key : undefined;
                if (morph) morphs.add(morph);
                const onOpen = x.open ? (opens(x.open) ? () => open(x.open!) : undefined) : s === 'Talk' ? toChat : undefined;
                return <Item key={`${k}-${x.text}`} item={x} i={n++} morph={morph} open={!!morph && opened === morph} onOpen={onOpen} />;
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** The panel (T866): beside the chat from 1024 px up, over the page below it (levain's SidePanel). */
export const ABOUT = 'This idea';
export function ThisIdea() {
  const { idea, about, setAbout } = useShapeContext();
  // closing gives the focus back to the button that opened it (levain's); after another pick that button is gone with
  // its chat, so the new chat's own takes it
  useEffect(() => {
    if (!about && document.activeElement?.closest('[data-side-panel]')) document.querySelector<HTMLElement>('[data-this-idea]')?.focus({ preventScroll: true });
  }, [about]);
  return (
    <SidePanel open={about && !!idea} onClose={() => setAbout(false)} title={ABOUT} className="rm-this-idea">
      <TrackBadge /><Track />
    </SidePanel>
  );
}

export function Track() {
  const { idea } = useShapeContext();
  if (!idea) return null;
  return <Guard where={ABOUT} reset={idea}><Stages idea={idea} /></Guard>;
}
