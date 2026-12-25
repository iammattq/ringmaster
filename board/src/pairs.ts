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

/** An answer with its images (T396), or without the key when there are none. */
export const withImages = <T extends { id: string; text: string }>(a: T, images?: readonly string[]) => (images?.length ? { ...a, images: [...images] } : a);

/** What step 2's Send writes (T46): the look's held verdict with its own notes, the decide's option with its own; with no
 *  option, the decide's answer is the designer's own words (T78), as a lone decide's own-words answer is. Each half
 *  carries its own images (T396). */
export function pairAnswers(p: { look: string; decide: string }, look: { verdict: string; notes: string; images?: readonly string[] }, decide: { option: string | null; notes: string; images?: readonly string[] }): { id: string; text: string; images?: string[] }[] {
  return [
    withImages({ id: p.look, text: withNotes(look.verdict, look.notes) }, look.images),
    withImages({ id: p.decide, text: decide.option ? withNotes(decide.option, decide.notes) : decide.notes.trim() }, decide.images),
  ];
}

/** Needs work on a paired look is the whole answer (T315): it sends from step 1, the look's verdict and notes alone, and
 *  the decide goes with it (T325: the server withdraws it in the same write, core/board/actions.mjs pairEnd). Good goes
 *  on to the decide. */
export const lookEnds = (verdict: string | null) => verdict?.trim().toLowerCase() === 'needs work';
/** The revision each open item was first shown at (T782), a pair's both: kept while its dialog is open, so an edit that
 *  arrives under it doesn't count as seen; null with none open. The same object back when nothing changed. */
export type ShownRev = Readonly<Record<string, string | undefined>>;
export const holdRev = (was: ShownRev | null, open: readonly string[] | null, revs?: Readonly<Record<string, string>>): ShownRev | null =>
  open === null ? null : was && Object.keys(was).length === open.length && open.every(id => id in was) ? was
    : Object.fromEntries(open.map(id => [id, was && id in was ? was[id] : revs?.[id]]));
/** An answer with the revision its item was shown at: the open one's, else the one on the page now; none, no key. */
export const withRev = <T extends { id: string }>(a: T, open: ShownRev | null, revs?: Readonly<Record<string, string>>): T & { rev?: string } => {
  const rev = open && a.id in open ? open[a.id] : revs?.[a.id];
  return rev ? { ...a, rev } : a;
};
/** The decides a batch Send ends (T325), for its optimistic state only: a look in `sent` answered Needs work, whose
 *  decide is on the queue, unanswered and not in `sent`. The server withdraws them (actions.mjs pairEnd, the same rule);
 *  its reply replaces the optimistic state, so a decide the server keeps (an old answer, a refusal) shows again. */
export function pairEnded(queue: { decide: readonly Decision[]; look: readonly Look[] }, answers: Readonly<Record<string, string>>, sent: readonly { id: string; text: string }[]): string[] {
  return sent.flatMap(x => {
    const d = /^needs work(?::|$)/i.test(x.text.trim()) ? queue.look.find(l => l.id === x.id)?.for : undefined;
    return d && !sent.some(y => y.id === d) && !answers[d] && queue.decide.some(it => it.id === d) ? [d] : [];
  });
}
/** What step 1's Send writes (T315): the look's answer only, with its images (T382, T396). */
export const lookOnly = (look: string, verdict: string, notes: string, images?: readonly string[]): { id: string; text: string; images?: string[] }[] => [withImages({ id: look, text: withNotes(verdict, notes) }, images)];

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
 *  with a verdict held from step 1, at the decide (index 1); else at the look (0). Only Good is held (T315): a Needs
 *  work held from before opens at the look, where it sends. */
export const PAIR_STEPS = ['look', 'decide'] as const;
export const pairStart = (heldVerdict: string) => (heldVerdict && !lookEnds(heldVerdict) ? 1 : 0);

/** The pair's dialog ids on levain's stack (T54): keys only, the card's morph is the stack's `cardId` (the pair's id).
 *  Neither is the pair's id, so neither dialog carries the card's layoutId on its own. */
export const pairIds = (pairId: string) => ({ look: pairId + '/look', decide: pairId + '/decide' });

/** What the stack shows, front first: the steps from the current one on; closed, none. */
export const pairStack = <T>(steps: T[], step: number, open: boolean) => (open ? steps.slice(step) : []);
