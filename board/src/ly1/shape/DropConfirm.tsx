// The ask before a Drop (T1028): what goes, in the server's words, then Drop or Keep. One ask for a row, an idea's chat, one of
// its studies and an answer's Drop option. Drop carries the key of the list it showed: when something was added since, the
// server refuses, and this asks again with the new list.
import { Button } from '@levain/ui-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { BoardState, DropAsk } from '../../../../core/types';
import { useShapeContext } from './context';

export type DropTarget = { id: string; study?: string };
type Asked = DropAsk | { ok: false; error: string };
export const FAILED = 'The board didn’t take it, so nothing was dropped: try again.';

/** What the Drop of `target` would delete, asked for as it opens; `drop` sends it, and `close` ends the ask once it is taken. */
export function useDropAsk(target: DropTarget | null, close: () => void) {
  const { m } = useShapeContext();
  const of = target ? `${target.id} ${target.study ?? ''}` : '', now = useRef(of);
  now.current = of;
  const [asked, setAsked] = useState<Asked | null>(null), [refused, setRefused] = useState(''), [sending, setSending] = useState(false);
  const look = async (t: DropTarget) => { const r = await m.askDrop(t.id, t.study); if (now.current === of) setAsked(r); return r; };
  useEffect(() => { now.current = of; setAsked(null); setRefused(''); setSending(false); if (target) void look(target); return () => { now.current = ''; }; }, [of]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = asked?.ok ? asked : null;
  const drop = async () => {
    if (!target || !list || sending) return;
    setSending(true); setRefused('');
    const went = await m.dropIdea(target.id, target.study, list.key);
    if (now.current !== of) return;
    if (went.ok) return close();
    // what goes may be another list now: it is asked again with that one
    const r = await look(target);
    if (now.current !== of) return;
    setRefused(r.ok ? went.error?.trim() || FAILED : ''); setSending(false);
  };
  const title = list?.title ?? (target?.study ? (asked ? 'It can’t be discarded' : 'Discard it?') : asked ? 'It can’t be dropped' : 'Drop it?');
  // the board's own word for it: an idea's only study goes with its idea, so that one is a Drop
  const word = list?.button ?? (target?.study ? 'Discard' : 'Drop');
  return { title, word, lines: list?.lines ?? [], error: asked && !asked.ok ? asked.error : refused, loading: !asked, can: !!list, sending, drop };
}

/** The ask's words: a row draws its own buttons under them. */
export function DropWords({ ask, id }: { ask: ReturnType<typeof useDropAsk>; id?: string }) {
  return (
    <div className="drop-words" id={id} data-drop-confirm aria-busy={ask.loading || undefined}>
      <p className="type-body-sm drop-title"><strong>{ask.title}</strong></p>
      {ask.loading && <p className="type-body-sm drop-line">Looking at what goes with it…</p>}
      {ask.lines.map(l => <p key={l} className="type-body-sm drop-line">{l}</p>)}
      {ask.error && <p className="type-body-sm chat-refused" role="alert" data-drop-refused>{ask.error}</p>}
    </div>
  );
}

/** The whole ask, in an idea's chat or on a study's card. The focus comes to it, and goes back where it was with Keep. */
export function DropConfirm({ target, close }: { target: DropTarget; close: () => void }) {
  const ask = useDropAsk(target, close), box = useRef<HTMLDivElement>(null), words = useId();
  useEffect(() => {
    const from = document.activeElement;
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: 'nearest' });
    return () => { if (from instanceof HTMLElement && from.isConnected && (!document.activeElement || document.activeElement === document.body)) from.focus({ preventScroll: true }); };
  }, []);
  return (
    <div ref={box} className="drop-ask" role="group" aria-label={ask.title} aria-describedby={words} tabIndex={-1} data-drop-ask={target.study ?? target.id}
      onKeyDown={e => { if (e.key === 'Escape' && !ask.sending) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <DropWords ask={ask} id={words} />
      <div className="drop-acts">
        {(ask.can || ask.loading) && <Button size="sm" variant="danger" disabled={!ask.can || ask.sending} onClick={() => void ask.drop()} data-drop-yes>{ask.sending ? (ask.word === 'Drop' ? 'Dropping…' : 'Discarding…') : ask.word}</Button>}
        <Button size="sm" variant="ghost" disabled={ask.sending} onClick={close} data-drop-no>{ask.can || ask.loading ? 'Keep' : 'Close'}</Button>
      </div>
    </div>
  );
}

/** What a Drop that failed says. */
export const dropFailed = (why: string) => `Nothing was dropped. ${why.replace(/[.\s]*$/, '.')}`;

/** What a Drop still going on says: the one study it is of, or the idea. */
export function dropGoing(state: BoardState, id: string): string {
  const study = state.drops?.[id]?.study, title = study && state.ideas?.find(i => i.id === id)?.studies?.find(s => s.name === study)?.title;
  return title ? `Discarding the study “${title}”…` : study ? 'Discarding a study…' : 'Dropping…';
}

/** A Drop the board is still at, or one that failed with nothing deleted (`state.drops`): said until it is tried again or kept. */
export function DropState({ id, again }: { id: string; again: (t: DropTarget) => void }) {
  const { state, m } = useShapeContext(), d = state.drops?.[id];
  if (!d) return null;
  return (
    <div className="drop-ask" role="status" data-drop-state={d.why ? 'failed' : 'going'}>
      <p className="type-body-sm drop-line">{d.why ? dropFailed(d.why) : dropGoing(state, id)}</p>
      {d.why && <div className="drop-acts">
        <Button size="sm" variant="outline" onClick={() => again({ id, ...(d.study ? { study: d.study } : {}) })} data-drop-again>{d.study ? 'Discard again' : 'Drop again'}</Button>
        <Button size="sm" variant="ghost" onClick={() => void m.keepIdea(id)} data-drop-keep>Keep</Button>
      </div>}
    </div>
  );
}
