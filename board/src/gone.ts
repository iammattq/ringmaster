// T292: a card the designer has open never vanishes without a word. Every dialog on the board followed its item: when
// the item left its list (the PM withdrew it, a look went stale, a look paired with its decide and the slot took the
// look's id, a Queued card was taken, an idea was queued) the dialog closed under the designer as they read it. Now the
// dialog keeps the last thing it showed and says where it went; a slot that only changed its id (a pair forming or
// splitting) is followed. Pure, so the tests reach it.
import type { BoardState, Todo } from '../../core/types';
import { answerWords } from './decisionText';
import { slotIds } from './viewed';

/** An open dialog's item (T292): whether it's open, and whether its item has gone from the list. `shown` is the last
 *  one the dialog showed (`idOf` names it): while it is the open one, a dialog whose item went stays open (gone) and
 *  says why until the designer closes it. An id never found (a stale link) opens nothing. */
export function held<T>(open: string | null, found: T | null, shown: T | null, idOf: (t: T) => string | undefined) {
  const gone = open !== null && !found && shown !== null && idOf(shown) === open;
  return { open: !!found || gone, gone };
}

type SlotLike = { kind: string; id: string; title?: string; decide?: { id: string }; look?: { title: string } };
/** A slot's title: a pair's is its look's. */
const titleOf = (s: SlotLike) => s.title ?? s.look?.title ?? '';

/** The slot now holding everything `shown` held, under another id (a look that paired with the open decide): the
 *  dialog follows it. When any part of it left (a pair's decide withdrawn or answered, its look gone stale), it doesn't:
 *  the dialog says why instead of quietly becoming the part that's left. */
export function followSlot<S extends SlotLike>(shown: SlotLike | null, slots: S[]): S | null {
  if (!shown) return null;
  const ids = slotIds(shown);
  const now = new Set(slots.flatMap(slotIds));
  if (!ids.every(id => now.has(id))) return null;
  return slots.find(s => s.id !== shown.id && slotIds(s).some(id => ids.includes(id))) ?? null;
}

/** Whether `id` reads as a re-post of `old` (D-T289m → D-T289m2, D-T2 → D-T2b): its id with a mark on the end that
 *  can't be the old number running on (D-T2 → D-T29 is another item). */
export const reposted = (old: string, id: string) => id.startsWith(old) && id !== old && (/\d$/.test(old) ? /^[a-z]+\d*$/ : /^\d+$/).test(id.slice(old.length));

/** Why a Your work item left, read from the state: answered (on another device, or by the PM for the designer), hidden
 *  by the look gate, or taken off by the PM (its withdraw line, while the PM's log still has it); `next` the item that
 *  replaced it (a withdraw and re-post: an id that starts with the old one, or the same title). Only a slot new since
 *  the dialog last saw its item (`seen`: every id on the list then) can be its replacement: withdrawing D-T246 never
 *  offers D-T246m, there all along. */
export type Gone = { why: string; next?: { id: string; title: string } };
export function slotGone(shown: SlotLike, state: Pick<BoardState, 'answers' | 'queue' | 'pmLog'>, slots: SlotLike[], seen: readonly string[] = []): Gone {
  const ids = slotIds(shown);
  const next = slots.find(s => !ids.includes(s.id) && !seen.includes(s.id) && (ids.some(id => reposted(id, s.id)) || (!!titleOf(shown) && titleOf(s) === titleOf(shown))));
  const answered = ids.find(id => id in (state.answers ?? {}));
  const hidden = ids.find(id => state.queue.hidden?.[id]);
  const line = (state.pmLog ?? []).map(l => /^Withdrew (\S+)(?: \(.*?\))?: (.*)$/.exec(l.text)).find(m => m && ids.includes(m[1]!));
  const why = answered ? `Answered: ${answerWords(state.answers[answered]!)}`
    : hidden ? `Hidden until the PM checks it again: ${state.queue.hidden![hidden]}`
    : line ? `The PM took this off: ${line[2]}`
    : 'The PM took this off.';
  return { why, ...(next ? { next: { id: next.id, title: titleOf(next) } } : {}) };
}

/** Where a Queued card went (T292): started (In progress), parked (a Parked idea), or off the board. */
export function ticketGone(t: Todo, state: Pick<BoardState, 'todo' | 'progress'>): string {
  const id = t.id ?? '';
  const st = state.progress?.stages?.[id];
  if (state.todo.some(x => x.id === id)) return "Parked: it's a Parked feature now.";
  if (st?.stage === 'merged') return 'Done: it has merged.';
  if (st && st.stage !== 'queued') return `Started${st.who ? ` by ${st.who}` : ''}: it's in In progress now.`;
  return 'The PM took this off Queued.';
}

/** Where an idea went (T292): queued, started, or off the board. Edits typed after it went aren't saved. */
export function ideaGone(t: Todo, state: Pick<BoardState, 'next' | 'progress'>): string {
  const id = t.id ?? '';
  const st = state.progress?.stages?.[id];
  if (state.next.some(x => x.id === id)) return "Queued: it's in Queued now.";
  if (st && st.stage !== 'queued') return `Started${st.who ? ` by ${st.who}` : ''}: it's in In progress now.`;
  return 'Taken off the board.';
}
