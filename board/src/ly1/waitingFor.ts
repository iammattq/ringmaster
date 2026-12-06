// What a held Queued card waits for (T116, D-T116: show only): the cards its hold names (`ringmaster next hold …
// --after T87,T108`, or an automatic hold's one card, T104), each with its state now, all read from the board's state:
//   queued / held   it's on the queue (next.json), held or not
//   progress        started: taken or carried by a member, not yet done (`who`: the member)
//   review          its member reported done, or a decide or look names it (Review, For you)
//   checks          its PR is open at its head, its checks running or done (Checks, T494)
//   merged          a merge on main names it, or it's off every live list: a code the hold accepted (core/tiers.mjs
//                   knownCodes) that's no longer queued, started or carried was finished (its taken card's finished or
//                   closed). Never a done line: a code reused in an old one isn't this card finishing (T131)
import type { BoardState, Todo } from '../../../core/types';

export type WaitState = 'queued' | 'held' | 'progress' | 'review' | 'checks' | 'merged';
export type Waiting = { id: string; state: WaitState; who?: string };

/** The cards a hold waits for: its `after`, else an automatic hold's one card; none for a plain hold. */
export const afterOf = (hold: Todo['hold']): string[] => hold?.after?.length ? hold.after : hold?.auto?.after ? [hold.auto.after] : [];

type From = Pick<BoardState, 'next' | 'progress'>;

/** Each card `after` names, with its state now. */
export function waitingFor(after: string[], state: From): Waiting[] {
  const stages = state.progress?.stages ?? {};
  const started = new Set((state.progress?.started ?? []).map(t => t.id));
  const carried = new Set(Object.values(state.progress?.members ?? {}).flat());
  return after.map(id => {
    const queued = state.next.find(t => t.id === id);
    if (queued) return { id, state: queued.hold ? 'held' : 'queued' };
    const s = stages[id];
    if (!s || s.stage === 'merged' || !(started.has(id) || carried.has(id))) return { id, state: 'merged' };
    const who = s.who ? { who: s.who } : {};
    return { id, state: s.stage === 'review' || s.stage === 'you' ? 'review' : s.stage === 'checks' ? 'checks' : 'progress', ...who };
  });
}

/** A chip's words: "in progress · eng2", "merged". */
export const waitWord = (w: Waiting) =>
  ({ queued: 'queued', held: 'held', progress: 'in progress', review: 'in review', checks: 'in checks', merged: 'merged' })[w.state] + (w.who && w.state === 'progress' ? ' · ' + w.who : '');

/** Every one merged: the hold has nothing left to wait for, and the PM should lift it. */
export const allMerged = (ws: Waiting[]) => ws.length > 0 && ws.every(w => w.state === 'merged');
