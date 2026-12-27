// A card's idea, on the card (T535; Q5 of the step-two plan, built to the recommendation): the board's `.meta .cat`
// pill holding a lightbulb and the idea's title cut short, its number and whole title as its tooltip and its name. A
// button: it shows that idea in Idea view. A card with no idea says "quick task". S4 and S5 place it; neither restyles
// it. It sits on a card's `.meta` line (board.css).
import { Lightbulb } from 'lucide-react';
import { useShapeContext } from './context';

export const CHIP_TITLE = 24;
/** A title cut to `n` characters, the last an ellipsis. */
export const cut = (title: string, n = CHIP_TITLE) => (title.length > n ? title.slice(0, n - 1).trimEnd() + '…' : title);

/** `id`: a card's code (its idea is state.cardIdea's), or a look's or decide's id (state.itemIdea's: the idea it names,
 *  else its card's); `idea`: the idea itself. */
export function IdeaChip({ id, idea }: { id?: string; idea?: string }) {
  const { state, pickIdea } = useShapeContext();
  const of = idea ?? (id ? state.cardIdea?.[id] ?? state.itemIdea?.[id] : undefined);
  const i = of ? (state.ideas ?? []).find(x => x.id === of) : undefined;
  if (!i) return <span className="idea-none text-[var(--color-text-muted)]">quick task</span>;
  const title = i.name ?? i.title, name = `${i.id}: ${title}`; // the name its row and its chat have (T1031)
  return (
    <button type="button" className="cat" data-idea={i.id} title={name} aria-label={name}
      onClick={e => { e.stopPropagation(); pickIdea(i.id, true); }}>
      <Lightbulb aria-hidden size={11} strokeWidth={2} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 3 }} />{cut(title)}
    </button>
  );
}

/** A card's idea in its dialog's head (T539), one of the head's markers: the chip, or "quick task". `ids`: a member's
 *  cards, one chip for each idea among them. */
export function cardIdeaMarker(state: { cardIdea?: Record<string, string> }, ids: (string | undefined)[]) {
  const ideas = [...new Set(ids.map(id => (id ? state.cardIdea?.[id] : undefined)).filter(Boolean))] as string[];
  return { label: <span className="meta idea-meta" data-item-idea>{ideas.length ? ideas.map(i => <IdeaChip key={i} idea={i} />) : <IdeaChip />}</span> };
}
