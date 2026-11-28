// A visual decision (T36): a look `for` a decide on the queue is pinned over it in Your work, one slot, answered in one
// batch. Pure, so the server-side tests reach it (test/board-pairs.test.ts).
import type { Decision, Look } from '../../core/types';

type Base = { kind: string; id: string };
export type Pair<D, L> = { kind: 'pair'; id: string; look: L; decide: D };

/** Your work's slots: each look `for` a decide still shown takes that decide's place, the two as one pair (id: the
 *  look's); every other item stays as it is, in its order. */
export function pairUp<T extends Base & ({ kind: 'decide'; d: Decision } | { kind: 'look'; l: Look } | { kind: string })>(items: T[]) {
  const decides = new Map(items.flatMap(it => (it.kind === 'decide' ? [[it.id, it] as const] : [])));
  const lookFor = new Map<string, T>();
  for (const it of items) {
    const f = it.kind === 'look' ? (it as { l: Look }).l.for : undefined;
    if (f && decides.has(f) && !lookFor.has(f)) lookFor.set(f, it);
  }
  const paired = new Set([...lookFor.values()].map(l => l.id));
  const out: (T | Pair<T, T>)[] = [];
  for (const it of items) {
    if (paired.has(it.id)) continue;
    const look = it.kind === 'decide' ? lookFor.get(it.id) : undefined;
    out.push(look ? { kind: 'pair', id: look.id, look, decide: it } : it);
  }
  return out;
}

/** An answer word with the designer's notes after it ("Merge: after the switcher"), or the word alone (T28). */
export const withNotes = (word: string, notes: string) => (notes.trim() ? word + ': ' + notes.trim() : word);

/** What step 2's Send writes (T46): the look's held verdict with its own notes, the decide's option with its own; with no
 *  option, the decide's answer is the designer's own words (T78), as a lone decide's own-words answer is. */
export function pairAnswers(p: { look: string; decide: string }, look: { verdict: string; notes: string }, decide: { option: string | null; notes: string }) {
  return [{ id: p.look, text: withNotes(look.verdict, look.notes) }, { id: p.decide, text: decide.option ? withNotes(decide.option, decide.notes) : decide.notes.trim() }];
}

/** "Needs work" (a look's verdict, or a decide's option that reads so) never goes without words saying what (T113):
 *  true when `option` is that and `words` are empty or only spaces. */
export const needsWords = (option: string | null, words: string) => option?.trim().toLowerCase() === 'needs work' && !words.trim();
/** The line that asks for them (T113). */
export const NEEDS_WORDS = 'Say what needs work';
/** The caption beside a disabled Needs work (T291). */
export const WRITE_FIRST = 'Write what needs work first';

/** Step 2's Send is on with an option picked or own words typed (T78); an option "Needs work" only with words (T113). */
export const pairCanSend = (option: string | null, words: string) => (!!option || !!words.trim()) && !needsWords(option, words);

/** The pair's dialogs, front first (T46): the look's, then its decide's. A pair opens at the first one not yet answered:
 *  with a verdict held from step 1, at the decide (index 1); else at the look (0). */
export const PAIR_STEPS = ['look', 'decide'] as const;
export const pairStart = (heldVerdict: string) => (heldVerdict ? 1 : 0);

/** The pair's dialog ids on levain's stack (T54): keys only, the card's morph is the stack's `cardId` (the pair's id).
 *  Neither is the pair's id, so neither dialog carries the card's layoutId on its own. */
export const pairIds = (pairId: string) => ({ look: pairId + '/look', decide: pairId + '/decide' });

/** What the stack shows, front first: the steps from the current one on; closed, none. */
export const pairStack = <T>(steps: T[], step: number, open: boolean) => (open ? steps.slice(step) : []);
