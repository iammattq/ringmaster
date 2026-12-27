// The workers, in the PM's panel under their settings' row (T733, T1060): how many are busy and free and, while some are
// free, why, always in view; a press opens each busy one's state, its card and what it waits on.
import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { BoardState } from '../../../../core/types';
import { poolLine } from './poolLine';

export function WorkerList({ state, watch, member }: {
  state: BoardState
  /** opens Watch on a worker, for one that can be watched. Only a worker whose card's window has no Watch is a press here: one
   *  with no card, or on a card no one holds (merged, or not started yet) */
  watch?: (who: string) => (() => void) | undefined
  /** opens the window of one of those that can't be watched: what it says, and what it waits on */
  member?: (who: string) => (() => void) | undefined
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const pool = poolLine(state), slots = state.poolSlots;
  // null is a count that failed; an older state has none at all
  if (slots === null) return <div className="pm-workers-wrap"><p className="pm-pool" data-pool-line="">Worker count unavailable</p></div>;
  if (!pool || !slots) return null;
  // a reason's ids and versions don't break at their hyphens
  const summary = <span><strong>{pool.count}</strong>{pool.reason && <>: <span className="pm-pool-why">{pool.reason.split(/(\s+)/).map((word, i) =>
    word.includes('-') ? <span key={i}>{word}</span> : word)}</span></>}</span>;
  if (!slots.rows) return <div className="pm-workers-wrap"><p className="pm-pool" data-pool-line="">{summary}</p></div>;
  return (
    <div className="pm-workers-wrap">
      <button type="button" className="pm-pool" data-pool-line="" aria-controls={id} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {summary}<ChevronDown size={12} aria-hidden />
      </button>
      <ul id={id} hidden={!open} className="pm-pool-list" aria-label="Worker status">
        {slots.rows.filter(r => r.status !== 'free').map(r => {
          const held = r.code && state.holders?.[r.code], onWatch = held ? undefined : watch?.(r.who);
          const press = onWatch ?? (held ? undefined : member?.(r.who)), what = onWatch ? `Watch ${r.who}` : 'Open its details';
          const head = <><strong>{r.who}</strong> · {r.status}</>;
          return (
            <li key={r.who} data-worker={r.who}>
              {press ? <button type="button" className="pm-pool-watch" title={what} aria-label={`${r.who}, ${r.status}. ${what}`} onClick={press}>{head}</button> : head}
              {r.code && <div>{r.code}{r.title && r.title !== r.code && ' · ' + r.title}</div>}
              {r.reason && <div className="pm-pool-reason">{r.reason}</div>}
            </li>
          );
        })}
        {!!slots.free && <li>{slots.free} free</li>}
      </ul>
    </div>
  );
}
