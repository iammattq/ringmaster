// Joining two ideas (T1031): the picker a "…" menu opens in its own place, and the chat's line that says it was done, with
// its Undo while nothing new was said since. What a join does is core/board/idea-join.mjs's.
import { Button, TextInput } from '@levain/ui-react';
import { useState, type ReactNode } from 'react';
import type { Idea } from '../../../../core/types';
import { holds, tokensOf } from '../../../../core/board/find.mjs';
import type { Message } from '../QuestionThread';
import { useShapeContext } from './context';
import { ideaNumber } from './PrototypeCard';

/** The most ideas the picker lists at once; typing finds the rest. */
const SHOWN = 6;
const nameOf = (i: Idea) => i.name ?? i.title.split('\n')[0]!;
const isNote = (i: Idea) => i.from === 'todo';

/** Whether an idea can be joined to another: any but one that is dropped, or on its way. */
export const canJoin = (i: Idea, drops?: Record<string, unknown>) => !i.dropped && !drops?.[i.id];

/** What `idea` can be joined to, by what is typed: the board's order, an Active one first. */
export function joinable(idea: Idea, ideas: Idea[], query: string, drops?: Record<string, unknown>) {
  const words = tokensOf(query);
  return ideas.filter(i => i.id !== idea.id && canJoin(i, drops) && !(isNote(i) && isNote(idea)) && holds([i.name, i.title, i.id].filter(Boolean).join(' ').toLowerCase(), words));
}

/** The picker: one press joins, since it can be taken back. It stays open, and says why, when the board refuses. */
export function JoinPicker({ idea, done }: { idea: Idea; done: () => void }) {
  const { state, m } = useShapeContext();
  const [typed, setTyped] = useState(''), [why, setWhy] = useState(''), [sending, setSending] = useState(false);
  const found = joinable(idea, state.ideas ?? [], typed, state.drops);
  const join = async (into: Idea) => {
    if (sending) return;
    setSending(true);
    const told = await m.joinIdea(idea.id, into.id);
    setSending(false);
    if (told.ok) done(); else setWhy(told.error ?? 'The join didn’t go through.');
  };
  return (
    <div className="chat-ask chat-join" data-joining>
      <TextInput size="sm" label="Join to" placeholder="Search features" role="searchbox" autoFocus autoComplete="off" enterKeyHint="search" value={typed} onChange={e => { setTyped(e.target.value); setWhy(''); }} />
      <ul className="chat-join-list" aria-label="Features to join to">
        {found.slice(0, SHOWN).map(i => <li key={i.id}><button type="button" className="chat-job" disabled={sending} onClick={() => void join(i)} data-join-to={i.id}><span>{nameOf(i)}</span><span className="chat-join-id">{ideaNumber(i.id)}</span></button></li>)}
      </ul>
      <p role="status" className="type-caption m-0">{!found.length ? 'Nothing matches.' : found.length > SHOWN ? `${found.length - SHOWN} more: type to find them.` : ''}</p>
      {why ? <p role="alert" className="type-caption m-0">{why}</p> : <p className="type-caption m-0">Both chats become one. You can undo it until something new is said.</p>}
    </div>
  );
}

/** The chat's line for a join, its Undo on it while it can be taken back. */
export function JoinLine({ idea, m: line, children }: { idea: Idea; m: Message; children: ReactNode }) {
  const { m } = useShapeContext();
  const [why, setWhy] = useState(''), [sending, setSending] = useState(false), last = idea.joins?.at(-1);
  if (!last?.undo || last.id !== line.event?.join || last.at !== line.event.at) return <>{children}</>;
  const undo = async () => {
    setSending(true);
    const told = await m.unjoinIdea(idea.id);
    setSending(false);
    if (!told.ok) setWhy(told.error ?? 'The undo didn’t go through.');
  };
  return (
    <div className="chat-event type-body-sm" data-message="event" data-join={last.id}>
      <span className="chat-event-text">{line.text}{why && <span role="alert"> · {why}</span>}</span>
      <Button size="sm" variant="ghost" disabled={sending} aria-label={`Undo: ${line.text}`} onClick={() => void undo()} data-join-undo>Undo</Button>
    </div>
  );
}
