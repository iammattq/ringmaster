// The type of the state's `cardTitles` (T1064, card-titles.mjs): the short titles the Flow map's lists give their cards.
import type { BoardState } from "../types";

export type CardTitles = {
  /** each card at a stop past Queued, by its code: its brief's title (absent with none) */
  now: Record<string, string>;
  /** each landed card whose number means one line alone, by its code */
  landed: Record<string, string>;
};
export type StateWithTitles = BoardState & { cardTitles?: CardTitles };
