// The way to a prototype's card (T872): "Go to its card" in its look's dialog opens the idea at the card, whether or not
// the idea's chat is on screen yet. The card (PrototypeCard.tsx) says it is there; one asked for before that is kept until
// it does. On its own, with no imports, since For you's items and the chat both use it.
// A look's own option pressed in its dialog comes along (T933): the card opens its box with the option's words in it, to go
// with the verdict given there. `of` is every option, so a second one pressed takes the first one's place, and
// Needs work, with no words, takes it out.
export type Carried = { words: string; of: string[] };
type Go = (carried?: Carried) => void;
// `look`: which of the idea's cards (T1028: each study with an open look has one); none is the one that leads
type Card = { go: Go; look?: string; lead?: boolean };
let wanted: { id: string; carried?: Carried; look?: string } | null = null;
const isIt = (c: Card, look?: string) => (look ? c.look === look : !!c.lead);
// a pick beside the list draws the idea's chat twice for a moment, in the pane that is leaving too (Shape's AnimatePresence),
// so every card of an idea is told, and one asked for is kept this long after the first card takes it
const SETTLED_MS = 600;
const there = new Map<string, Set<Card>>();

/** Take the designer to idea `id`'s prototype card, now or as soon as its chat shows it. */
export function toPrototype(id: string, carried?: Carried, look?: string) {
  const cards = [...(there.get(id) ?? [])].filter(c => isIt(c, look));
  wanted = cards.length ? null : { id, carried, look };
  for (const c of cards) c.go(carried);
}

/** The box's words with an option's brought in: an option's own paragraph goes, the designer's words stay, and this one's come last. */
export function carryIn(was: string, { words, of }: Carried) {
  const parts = was.split(/\n{2,}/), kept = parts.filter(s => !of.includes(s.trim()));
  if (!words && kept.length === parts.length) return was;
  return [kept.join('\n\n').trimEnd(), words].filter(Boolean).join('\n\n');
}

/** Idea `id`'s card is on screen, and `go` brings it into view; called at once when it was asked for. Returns its undo. */
export function prototypeThere(id: string, go: Go, which: Omit<Card, 'go'> = { lead: true }) {
  const cards = there.get(id) ?? new Set<Card>(), card = { ...which, go };
  there.set(id, cards.add(card));
  const asked = wanted;
  if (asked?.id === id && isIt(card, asked.look)) {
    setTimeout(() => { if (wanted === asked) wanted = null; }, SETTLED_MS);
    go(asked.carried);
  }
  return () => { cards.delete(card); };
}

// An answer's Drop option pressed outside the idea's chat (T1028) never drops: the idea opens (`show`, Shape's) with the ask in
// its chat, as soon as that is on screen.
let show: ((id: string) => void) | null = null, asking: string | null = null;
const askers = new Map<string, Set<() => void>>();
export const showsIdea = (f: (id: string) => void) => { show = f; return () => { if (show === f) show = null; }; };
export function askDropIn(id: string) {
  asking = id;
  show?.(id);
  const here = [...(askers.get(id) ?? [])];
  if (here.length) asking = null;
  for (const go of here) go();
}
/** Idea `id`'s chat is on screen: `go` opens its ask, at once when it was pressed for. Returns its undo. */
export function dropAskThere(id: string, go: () => void) {
  const all = askers.get(id) ?? new Set<() => void>();
  askers.set(id, all.add(go));
  if (asking === id) { setTimeout(() => { if (asking === id) asking = null; }, SETTLED_MS); go(); }
  return () => { all.delete(go); };
}
