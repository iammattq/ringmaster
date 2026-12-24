// The way to a prototype's card (T872): its look in For you opens the idea at the card, whether or not the idea's chat is
// on screen yet. The card (PrototypeCard.tsx) says it is there; one asked for before that is kept until it does. On its
// own, with no imports, since For you's items and the chat both use it.
// A look's own option pressed in its dialog comes along (T933): the card opens its box with the option's words in it, to go
// with the verdict given there. `of` is every option, so a second one pressed takes the first one's place, and
// Needs work, with no words, takes it out.
export type Carried = { words: string; of: string[] };
type Go = (carried?: Carried) => void;
let wanted: { id: string; carried?: Carried } | null = null;
// a pick beside the list draws the idea's chat twice for a moment, in the pane that is leaving too (Shape's AnimatePresence),
// so every card of an idea is told, and one asked for is kept this long after the first card takes it
const SETTLED_MS = 600;
const there = new Map<string, Set<Go>>();

/** Take the designer to idea `id`'s prototype card, now or as soon as its chat shows it. */
export function toPrototype(id: string, carried?: Carried) {
  const cards = [...(there.get(id) ?? [])];
  wanted = cards.length ? null : { id, carried };
  for (const go of cards) go(carried);
}

/** The box's words with an option's brought in: an option's own paragraph goes, the designer's words stay, and this one's come last. */
export function carryIn(was: string, { words, of }: Carried) {
  const parts = was.split(/\n{2,}/), kept = parts.filter(s => !of.includes(s.trim()));
  if (!words && kept.length === parts.length) return was;
  return [kept.join('\n\n').trimEnd(), words].filter(Boolean).join('\n\n');
}

/** Idea `id`'s card is on screen, and `go` brings it into view; called at once when it was asked for. Returns its undo. */
export function prototypeThere(id: string, go: Go) {
  const cards = there.get(id) ?? new Set<Go>();
  there.set(id, cards.add(go));
  const asked = wanted;
  if (asked?.id === id) {
    setTimeout(() => { if (wanted === asked) wanted = null; }, SETTLED_MS);
    go(asked.carried);
  }
  return () => { cards.delete(go); };
}
