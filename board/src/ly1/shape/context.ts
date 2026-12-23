// What every pane of the new shape reads (T535): the board's state and model, the idea in view, the view, and what
// opens a thing. Shape.tsx provides it; a pane never reaches into Board.tsx.
import { createContext, useContext } from 'react';
import type { BoardState, Idea, IdeaOpen } from '../../../../core/types';
import type { useBoardModel } from '../../model';

export type ShapeView = 'idea' | 'project' | 'market' | 'metrics';
export interface ShapeValue {
  state: BoardState
  m: ReturnType<typeof useBoardModel>
  /** the idea in view (none on a board with no ideas) */
  idea: Idea | undefined
  /** shows an idea: Idea view, its chat and its track (the phone pages to Chat) */
  pickIdea: (id: string) => void
  /** New was pressed (T537's New in the Ideas pane, T538's chat): no idea is in view (`idea` is undefined) and the chat is a new idea's, until one is picked */
  fresh: boolean
  /** New: the chat becomes a new idea's first message (the phone pages to Chat); `text` is added to its draft (a
   *  study's New brainstorm, T541) */
  newIdea: (text?: string) => void
  /** the + window's Task tab, opened with `text` added to its draft (a study's New task, T541) */
  newTask: (text: string) => void
  view: ShapeView
  /** the chat is on screen (T633): Idea view, and on the phone its Chat column; opening it marks its answer read */
  chatSeen: boolean
  /** the idea in view was picked (its row, or the address's ?idea), not opened on load as the first idea (T633 review
   *  1): only a picked chat, or one the designer touches, reads its answer */
  picked: boolean
  setView: (v: ShapeView) => void
  /** opens what a track item, an event or a card names, in today's dialogs; `plain`: opened plainly, not grown from
   *  the track's item (the chat's Open) */
  open: (target: IdeaOpen, plain?: boolean) => void
}

export const ShapeContext = createContext<ShapeValue | null>(null);
export function useShapeContext(): ShapeValue {
  const v = useContext(ShapeContext);
  if (!v) throw new Error('a pane of the new shape outside Shape');
  return v;
}
