// Idea view's panes as columns (T535): Ideas, Chat, Where it is. The desktop grid and the phone's strip both draw from
// them, so a pane is written once.
import type { ReactNode } from 'react';
import type { BoardState } from '../../../../core/types';
import type { ColumnSpec } from '../columns';
import { IdeaChat } from './IdeaChat';
import { IdeasList } from './IdeasList';
import { Track, TrackBadge } from './Track';

export const IDEAS = 'Ideas', CHAT = 'Chat', TRACK = 'Where it is';

/** The Ideas column alone: it stays beside the kanban in Project view on the desktop. */
export function ideasColumn(state: BoardState): ColumnSpec & { body: ReactNode } {
  const active = (state.ideas ?? []).filter(i => i.state === 'active');
  return { title: IDEAS, glyph: active.some(i => i.you) ? 'you' : 'todo', count: active.length, you: active.some(i => i.you), body: <IdeasList /> };
}

export function ideaColumns(state: BoardState, idea?: { messages: number; you?: true }): (ColumnSpec & { body: ReactNode })[] {
  return [
    ideasColumn(state),
    { title: CHAT, glyph: 'ask', count: idea?.messages ?? 0, body: <IdeaChat /> },
    { title: TRACK, glyph: idea?.you ? 'you' : 'stack', count: 0, hideCount: true, action: <TrackBadge />, body: <Track /> },
  ];
}
