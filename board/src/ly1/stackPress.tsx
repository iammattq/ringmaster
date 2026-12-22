// Answering from a For you card (T804, T806): the card's buttons are its full card's, and a press is held 5 s in the page
// with an Undo before it goes (stack/hold.ts). The board gives the faces what a press does through this context; without
// it (any other place a face shows) the buttons are plain words and a tap opens the card, as before.
import { createContext, useContext, type ReactNode } from 'react';
import type { BoardQuestion, Run } from '../../../core/types';
import type { Choice, Item } from '../items';
import { useSecondsLeft, type Pending } from '../stack/hold';

export type StackPress = {
  /** The press waiting to go, if any: its card shows it with Undo. */
  pending: Pending | null;
  undo: () => void;
  /** An item's choice pressed on its card `key` (a pair's look is in its pair's card: `alone` false opens it). */
  press: (key: string, it: Item, choice: Choice, alone: boolean) => void;
  /** An Ask answer's actions on its card (T806): the full card's QuestionActions, each press held. */
  answerActions: (q: BoardQuestion) => ReactNode;
  /** An alarm's actions on its card: its full card's Silence, Restart anyway and Dismiss (Dismiss held). */
  alarmActions: (r: Run) => ReactNode;
};
export const StackPressContext = createContext<StackPress | null>(null);
export const useStackPress = () => useContext(StackPressContext);

/** A press on a card that hasn't gone yet: what was pressed, the seconds left, and Undo. */
export function PendingLine({ p, undo }: { p: Pending; undo: () => void }) {
  const left = useSecondsLeft(p);
  return (
    <div className="fy-sent" role="status" data-pending={p.key}>
      <span className="fy-sent-what">“{p.label}”</span>
      <span className="fy-sent-when">Sending in {left} s</span>
      <button type="button" className="fy-sent-undo" onClick={e => { e.stopPropagation(); undo(); }}>Undo</button>
    </div>
  );
}

/** A click on one of a card's buttons is the button's, never the card's (which opens it). */
export const ownClick = (e: React.MouseEvent) => { if ((e.target as Element).closest('button')) e.stopPropagation(); };
