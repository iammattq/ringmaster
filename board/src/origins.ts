// Where a decide or look came from (T73): the words the board says about the designer's cards it answers
// (core/board/origins.mjs finds them). Pure, so the server-side tests reach it (test/board-origins.test.ts).
import type { Origin } from '../../core/types';

/** The closed card's one line: "From your card T57", "From your cards T50, T63"; only the designer's own cards count
 *  (a done or ledger fallback isn't one), "" for none. */
export function originLine(origins?: Origin[]) {
  const cards = (origins ?? []).filter(o => o.from === 'card');
  return cards.length ? `From your card${cards.length > 1 ? 's' : ''} ${cards.map(o => o.code).join(', ')}` : '';
}

/** A section's head, before its date: "From your card T57"; an archived card's line says what it is instead. */
export const originHead = (o: Origin) =>
  (o.from === 'card' ? 'From your card ' : o.from === 'done' ? 'Done line for ' : 'Decided about ') + o.code;
