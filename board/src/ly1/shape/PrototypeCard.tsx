// What a study is called and where it stands: a study's idea, its rows and its chat's foot. Its buttons are StudyAnswers.tsx.
import type { BoardState, Idea, Study } from '../../../../core/types';
import { studyState } from '../faces';

/** A study's name from its idea's id (core/board/ideas.mjs: `study:<name>`). */
export const studyName = (id: string) => (id.startsWith('study:') ? id.slice(6) : '');
/** The number a row and a chat head show: a study's id is its page's name, so it shows as Study. */
export const ideaNumber = (id: string) => (studyName(id) ? 'Study' : id);

/** The study an idea is, where the board lists it: open, decided or archived. */
export function studyOf(state: BoardState, idea: Idea): { study: Study; open: boolean } | null {
  const name = studyName(idea.id);
  const open = (state.studies ?? []).find(x => x.name === name);
  if (open) return { study: open, open: true };
  const shut = [...(state.studiesDecided ?? []), ...(state.studiesArchived ?? [])].find(x => x.name === name);
  return shut ? { study: shut, open: false } : null;
}

/** The open study an idea is, Parked or Active (its card open, or a look or decide of it waiting: T1024). Not one the
 *  designer said Proceed on (T909), nor a dropped or decided one a fix reopened. */
export function openStudy(state: BoardState, idea: Idea): Study | null {
  const found = idea.from === 'study' && (idea.state === 'parked' || (idea.state === 'active' && !idea.dropped && idea.prototype?.verdict?.how !== 'proceed')) ? studyOf(state, idea) : null;
  return found?.open ? found.study : null;
}

/** A study's line: its note while open, Parked or Active (its reason once parked by a verdict), went ahead or dropped once decided, and its round. */
export function studyLine(idea: Idea, study?: Study): string {
  const why = idea.reason && idea.reason !== 'study' ? idea.reason : '';
  const base = idea.state === 'parked' && idea.prototype?.verdict?.how === 'park' ? `Parked${why ? `: ${why}` : ''}`
    : idea.state === 'parked' || (idea.state === 'active' && !idea.dropped) ? (why ? `Study: ${why}` : 'An open study')
    : idea.dropped ? `Dropped${idea.reason ? `: ${idea.reason}` : ''}` : study?.decided?.how === 'go' ? studyState({ decided: study.decided }) : idea.reason ? `Done: ${idea.reason}` : 'Done';
  return study?.round ? `${base} · Round ${study.round}` : base;
}
