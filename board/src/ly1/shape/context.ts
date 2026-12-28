// What every pane of the new shape reads (T535): the board's state and model, the idea in view, the view, and what
// opens a thing. Shape.tsx provides it; a pane never reaches into Board.tsx.
import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import type { BoardState, ChatModel, Idea, IdeaOpen } from '../../../../core/types';
import type { useBoardModel } from '../../model';

export type ShapeView = 'idea' | 'project' | 'market' | 'knowledge' | 'metrics';
/** A new idea's first message, sent: `before`, the ideas there were; `failed`, the network lost it, and its words go back in the box. */
export interface Started { project: string; text: string; images: string[]; at: string; before: Set<string>; failed?: boolean; /** the model picked for it (T1095); none for Opus */ model?: ChatModel }
export interface ShapeValue {
  state: BoardState
  m: ReturnType<typeof useBoardModel>
  /** the idea in view: none while the chat is a new idea's, or when the one picked isn't on this board */
  idea: Idea | undefined
  /** the idea asked for, whether or not the board has it: one that was dropped says so (T1028) */
  picked?: string
  /** shows an idea's chat, in Idea view (the phone pages to it); `going`: a press that means to go there from wherever it
   *  is, so For you's open stack closes (T1045). An idea picked by itself as the board receives it isn't one */
  pickIdea: (id: string, going?: boolean) => void
  /** no idea is picked (T866: how Idea view opens, and what New goes back to): the chat is a new idea's */
  fresh: boolean
  /** how many times New was pressed: each press focuses the new idea's box; opening Idea view doesn't */
  newAsked: number
  /** the first-feature guide is on its first step (T960): the + window opens on Feature */
  guideAdd?: boolean
  /** how many times the guide's own button asked for the + window */
  addAsked?: number
  /** a new idea's first message while it waits for the board to have the idea, kept while Idea view is away (T866) */
  started: Started | null
  setStarted: Dispatch<SetStateAction<Started | null>>
  /** New: the chat becomes a new idea's first message (the phone pages to Chat); `text` is added to its draft (a
   *  study's New brainstorm, T541) */
  newIdea: (text?: string) => void
  /** the + window's Task tab, opened with `text` added to its draft (a study's New task, T541) */
  newTask: (text: string) => void
  view: ShapeView
  /** the chat is on screen (T633): Idea view, and on the phone its Chat column; opening it marks its answer read */
  chatSeen: boolean
  /** "This idea" (T866, IdeaSide.tsx): the panel that opens from the chat's head */
  about: boolean
  setAbout: (on: boolean) => void
  setView: (v: ShapeView) => void
  /** In-market with that report open (T1083): a For you item's own */
  toReport: (id: string) => void
  /** opens what a track item, an event or a card names, in today's dialogs; `plain`: opened plainly, not grown from
   *  the track's item (the chat's Open) */
  /** `line`: a landed row's own words, since a card and its later fix can share a number (T1060); `version`: the one it's in,
   *  since two old lines can share their words (T1064) */
  open: (target: IdeaOpen & { line?: string; version?: string | null }, plain?: boolean) => void
}

/** The idea a pick names: its own id, the one it was joined to (T1031), or the To do note it was picked up from (T858), so
 *  a note's chat stays on screen as the note becomes an idea. */
export const pickedIdea = (picked: string | null, ideas: Idea[] = [], joined: Record<string, string> = {}) => (picked ? ideas.find(i => i.id === picked) ?? ideas.find(i => i.id === joined[picked]) ?? ideas.find(i => i.note === picked) : undefined);

export const ShapeContext = createContext<ShapeValue | null>(null);
export function useShapeContext(): ShapeValue {
  const v = useContext(ShapeContext);
  if (!v) throw new Error('a pane of the new shape outside Shape');
  return v;
}
