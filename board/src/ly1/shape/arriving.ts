// The way to a prototype's card (T872): its look in For you opens the idea at the card, whether or not the idea's chat is
// on screen yet. The card (PrototypeCard.tsx) says it is there; one asked for before that is kept until it does. On its
// own, with no imports, since For you's items and the chat both use it.
let wanted = '';
const there = new Map<string, () => void>();

/** Take the designer to idea `id`'s prototype card, now or as soon as its chat shows it. */
export function toPrototype(id: string) {
  const go = there.get(id);
  wanted = go ? '' : id;
  go?.();
}

/** Idea `id`'s card is on screen, and `go` brings it into view; called at once when it was asked for. Returns its undo. */
export function prototypeThere(id: string, go: () => void) {
  there.set(id, go);
  if (wanted === id) { wanted = ''; go(); }
  return () => { if (there.get(id) === go) there.delete(id); };
}
