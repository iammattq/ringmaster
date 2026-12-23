// A side thread (T872, T853 card 11; T869 keeps and answers it): a short conversation of its own about one line of the
// idea's chat, which the chat's agent is told nothing of but the line brought back. It opens where This idea does, in the
// same levain SidePanel (IdeaSide.tsx): beside the chat, or over it on a phone. Its reply box is the only one in use while
// it is open (IdeaThread puts the chat's out of use, in its place, so the chat doesn't move under the reader).
//
// Picking "Start a side thread" (Highlights.tsx) makes nothing yet: the thread is made by its first message, so backing out
// leaves no empty one. What is typed is kept in this browser, as the chat's own reply is: for its line until
// the thread is made, then for the thread, so two on one line keep a reply each.
//
// Which one is open is a module's own state, as the chat's jumps are (Highlights' goTo): the chat, its picked words and the
// panel all ask for it. Another idea picked closes it.
import './side.css';
import { Button, ChatInput, Transcript, TranscriptMessage } from '@levain/ui-react';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { BoardQuestion, Idea, SideThread } from '../../../../core/types';
import { MarkdownBlocks } from '../../markdown';
import { useDraft } from '../../update';
import { Time, waitingFor } from '../QuestionThread';
import { ThinkingMark } from '../ThinkingMark';
import { fits } from '../TodoDialog';
import { useShapeContext } from './context';

/** A thread not made yet: the line it will be on, and the threads the idea had by then (`before`), so its own is told from them. */
export type NewSide = { idea: string; on: string; by: 'you' | 'answer'; line: string; before: string[] };
type Shown = { idea: string; id: string } | NewSide;

let shown: Shown | null = null;
const told = new Set<() => void>();
const show = (s: Shown | null) => { if (s === shown) return; shown = s; told.forEach(f => f()); };
export const openSideThread = (s: Shown) => show(s);
export const closeSide = () => show(null);
const useShown = () => useSyncExternalStore(f => { told.add(f); return () => { told.delete(f); }; }, () => shown, () => null);

/** An idea's side threads that still have their messages. */
const live = (q?: BoardQuestion) => (q?.sides ?? []).filter(s => !s.removed);
/** Whether an idea takes a message: a done one (but one its cards finished) and a dropped one don't (the server's ideaTalks). */
export const takesTalk = (idea: Idea) => !idea.dropped && (idea.state !== 'done' || !!idea.cardsDone);

/** The side thread open on `idea`: its line, and the thread once it's made; null with none, or once it's removed. */
export function useSide(idea?: Idea | null, q?: BoardQuestion): { line: Pick<NewSide, 'on' | 'by' | 'line'>; side?: SideThread; fresh?: NewSide } | null {
  const s = useShown();
  if (!s || !idea || s.idea !== idea.id) return null;
  if ('id' in s) { const side = live(q).find(x => x.id === s.id); return side ? { line: side, side } : null; }
  // the one its first message made: the newest on that message's words that wasn't there before
  const side = live(q).findLast(x => x.on === s.on && x.by === s.by && !s.before.includes(x.id));
  return { line: side ?? s, side, fresh: s };
}

/** Under a message: the side threads on its lines that have brought nothing back yet. */
export function SideButtons({ idea, q, message }: { idea: Idea; q?: BoardQuestion; message: string }) {
  const on = live(q).filter(s => !s.back && message === s.on + (s.by === 'answer' ? '-answer' : ''));
  return <>{on.map(s => (
    <button key={s.id} type="button" className="side-open type-caption" data-side-open={s.id} onClick={() => openSideThread({ idea: idea.id, id: s.id })}>
      <span className="side-open-line">Side thread: “{s.line}”</span>
    </button>
  ))}</>;
}

/** The line a side thread brought back, in the chat: its thread behind Open, until that is removed. */
export function SideLine({ idea, side }: { idea: Idea; side: SideThread }) {
  return (
    <div className="chat-event side-line type-body-sm" data-side-line={side.id}>
      <span className="chat-event-text"><span><span className="side-from">From a side thread: </span>{side.back?.text}</span></span>
      {!side.removed && <button type="button" className="text-action chat-open" aria-label="Open the side thread" onClick={() => openSideThread({ idea: idea.id, id: side.id })}>Open</button>}
    </div>
  );
}

/** The panel's contents while a side thread is open on `idea`, or null. `who` answers it. */
export function useSidePanel(idea: Idea | null | undefined, q: BoardQuestion | undefined, who: string): { body: ReactNode; footer: ReactNode } | null {
  const { state, m } = useShapeContext();
  const at = useSide(idea, q), entry = useShown();
  const [text, setText] = useDraft(state.project.name, at?.side ? `side-${at.side.id}` : at ? `side-${at.line.on}-${at.line.by}-${at.line.line.slice(0, 80)}` : 'side-none');
  const [busy, setBusy] = useState(false), [refused, setRefused] = useState('');
  // another idea picked, or New: closed for good, not waiting for the way back
  useEffect(() => { if (entry && entry.idea !== idea?.id) closeSide(); }, [entry, idea?.id]);
  // another thread opens clean
  const thread = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), sent = useRef(false);
  useEffect(() => { setRefused(''); setBusy(false); sent.current = false; }, [entry]);
  const side = at?.side, last = side?.turns.at(-1), waiting = !!last && !last.answer, off = waiting || busy || !!side?.bringing;
  // the box is off while its message goes and is answered: focus waits on the thread (so Escape still closes it), and
  // goes back to the box after, but on a touch screen, where that would bring the keyboard up over the answer
  useEffect(() => {
    if (!sent.current) return;
    const at = document.activeElement;
    if (off) { if (at === box.current || at === document.body) thread.current?.focus({ preventScroll: true }); }
    else if (at === thread.current && !window.matchMedia?.('(pointer: coarse)').matches) box.current?.focus({ preventScroll: true });
  }, [off]);
  if (!at || !idea) return null;

  const { line } = at;
  /** Whether the board took it. By then another thread may be open: what came of this one is said, and done, only on it. */
  const run = async (went: Promise<{ ok: boolean; error?: string }>, then?: () => void) => {
    const from = shown;
    thread.current?.focus({ preventScroll: true });
    setBusy(true); setRefused('');
    const r = await went;
    if (shown !== from) return r.ok !== false;
    setBusy(false);
    if (r.ok !== false) then?.();
    if (r.ok === false) setRefused(r.error?.trim() || 'The board didn’t take it. Try again.');
    return r.ok !== false;
  };
  const send = async () => {
    const words = text.trim();
    if (!words || off || !fits(text)) return;
    setText(''); sent.current = true;
    if (!(await run(side ? m.saySide(idea.id, side.id, words) : m.openSide(idea.id, { on: line.on, by: line.by, line: line.line }, words)))) setText(words);
  };

  const body = (
    <div ref={thread} className="side-body" data-side-thread={side?.id ?? 'new'} tabIndex={-1}>
      <blockquote className="side-quote type-body-sm">{line.line}</blockquote>
      {side ? (
        <Transcript label="Side thread">
          {side.turns.map(t => (
            <Fragment key={t.id}>
              <TranscriptMessage id={`side-${t.id}`} own speaker="You" time={<Time at={t.at} />}><p className="whitespace-pre-wrap">{t.text}</p></TranscriptMessage>
              {t.answer
                ? <TranscriptMessage id={`side-${t.id}-answer`} speaker={who} time={<Time at={t.answer.at} />}><MarkdownBlocks text={t.answer.text} prose /></TranscriptMessage>
                : <p className="type-body-sm side-quiet"><ThinkingMark />{waitingFor(who)}</p>}
            </Fragment>
          ))}
        </Transcript>
      ) : <p className="type-body-sm side-quiet">Ask about this line. The main chat hears nothing of it until you bring a line back.</p>}
      {side?.back && <p className="type-body-sm side-brought" data-side-brought>Brought back: {side.back.text}</p>}
    </div>
  );
  const footer = (
    <div className="side-foot">
      <p role="status" className="chat-refused type-caption" data-side-refused={refused ? '' : undefined}>{refused}</p>
      {takesTalk(idea) ? (
        <ChatInput ref={box} id="side-reply" aria-label="Reply in the side thread" submitLabel="Send" autoFocus={!!at.fresh && !side}
          placeholder={side?.bringing ? 'Writing the line to bring back…' : waiting || busy ? `Waiting for ${who}…` : 'Reply in this side thread…'}
          value={text} onChange={e => setText(e.target.value)} disabled={off} onSubmit={() => void send()}
          error={fits(text) ? undefined : `This is ${text.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
      ) : <p className="type-body-sm side-quiet">This feature is done: it takes no messages.</p>}
      {side && (
        <div className="side-acts">
          {takesTalk(idea) && <Button size="sm" variant="outline" disabled={off || !side.turns.some(t => t.answer && !(side.back && t.at <= side.back.at))} onClick={() => { sent.current = false; void run(m.bringBack(idea.id, side.id)); }} data-side-back>{side.bringing ? 'Bringing back…' : 'Bring back'}</Button>}
          <Button size="sm" variant="ghost" disabled={busy || !!side.bringing} onClick={() => void run(m.removeSide(idea.id, side.id), closeSide)} data-side-remove>Remove</Button>
        </div>
      )}
    </div>
  );
  return { body, footer };
}
