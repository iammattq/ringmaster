// The line an idea leaves behind (T1027): when a row leaves its group, that group says where it went, whoever moved it and
// from wherever they pressed: each state the board gives is held against the one before it.
import { useLayoutEffect, useRef, useState } from 'react';
import type { BoardState, Idea } from '../../../../core/types';

/** The list's four places: its three groups, and the closed line at its foot. */
export type Place = 'active' | 'parked' | 'done' | 'line';
export const placeOf = (i: Pick<Idea, 'state' | 'aside'>): Place => (i.aside ? 'line' : i.state);
export const OLD_ONES = 'Questions and old studies';

/** A row that left `from`: its name, where it is now in words, and the idea its link shows (none: it is no row any more). */
export type Move = { id: string; from: Place; name: string; words: string; to?: string };

const nameOf = (i: Idea) => i.name ?? (i.title.length > 60 ? i.title.slice(0, 59).trimEnd() + '…' : i.title);
const went = (from: Place, i: Idea) => ({
  active: from === 'line' ? 'now in Active' : 'back in Active', parked: 'now in Parked', done: i.dropped ? 'dropped, in Done' : 'now in Done', line: `now in ${OLD_ONES}`,
})[placeOf(i)];

/** What moved between two states of the board. A row that is gone is the idea it became (a picked-up note) or joined (a
 *  study's page), a card in Queued, or off To do. */
export function movesOf(was: Idea[], now: Idea[], next: { id?: string }[] = [], dropped: string[] = [], joined: Record<string, string> = {}): Move[] {
  return was.flatMap((o): Move[] => {
    const from = placeOf(o), same = now.find(i => i.id === o.id), move = { id: o.id, from, name: nameOf(o) };
    if (same) return placeOf(same) === from ? [] : [{ ...move, words: went(from, same), to: o.id }];
    // deleted (T1028): nothing to show, and no idea it went to
    if (dropped.includes(o.id)) return [{ ...move, words: 'dropped' }];
    const into = now.find(i => i.id === joined[o.id]);
    if (into) return [{ ...move, words: `joined to “${nameOf(into)}”`, to: into.id }]; // T1031
    const became = now.find(i => i.note === o.id), shares = !became && now.find(i => o.cards.some(c => i.cards.includes(c)));
    if (became) return placeOf(became) === from ? [] : [{ ...move, words: went(from, became), to: became.id }];
    if (shares) return [{ ...move, words: `now on “${nameOf(shares)}”`, to: shares.id }];
    return [{ ...move, words: next.some(t => t.id === o.id) ? 'now in Queued' : o.from === 'todo' ? 'off To do' : 'no longer in Ideas' }];
  });
}

/** Each group's line: the last row that left it, until another does, that row is back, or its link is pressed (`clear`).
 *  `last` is the newest one, for a screen reader. */
export function useMoves(state: BoardState) {
  const ideas = state.ideas ?? [], seen = useRef(ideas);
  const [lines, setLines] = useState<Partial<Record<Place, Move>>>({});
  const [last, setLast] = useState<Move>();
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = ideas;
    const moves = was === ideas ? [] : movesOf(was, ideas, state.next, state.dropped, state.joined);
    if (!moves.length) return;
    const moved = new Set(moves.map(x => x.id));
    setLines(at => ({ ...Object.fromEntries(Object.entries(at).filter(([, x]) => x && !moved.has(x.id) && !moved.has(x.to ?? ''))), ...Object.fromEntries(moves.map(x => [x.from, x])) }));
    setLast(moves.at(-1));
  });
  return { lines, last, clear: (p: Place) => setLines(({ [p]: _, ...at }) => at) };
}
