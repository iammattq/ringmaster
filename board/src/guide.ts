// The first-feature guide's facts (T960), read from the board's own state and never from a timer: whether a project has
// a task yet, the view it opens on, and which of the guide's four steps a feature is on. The bar is ly1/shape/GuideBar.tsx.
import type { BoardState } from '../../core/types';
import { newestGuide } from '../../core/board/guide.mjs';
import { lastOf } from './apply.mjs';
import { viewOf } from './ly1/pageTitle';

type Facts = Pick<BoardState, 'next' | 'progress' | 'inReview' | 'completed'>;
type Told = Facts & Pick<BoardState, 'questions' | 'ideas' | 'cardIdea'>;

/** Whether the project has a task: queued, started, in review or done. A note kept for later isn't one, nor is a card put
 *  back or closed unmerged: the board isn't sent those. */
export const hasTask = (s: Facts): boolean => !!(s.next?.length || s.progress?.started?.length || Object.keys(s.progress?.stages ?? {}).length
  || s.inReview?.length || s.completed?.lines?.length || s.completed?.releases?.length);

/** The codes of those tasks. */
const taskIds = (s: Facts) => new Set([...(s.next ?? []), ...(s.progress?.started ?? []), ...(s.inReview ?? []), ...(s.completed?.lines ?? [])].map(t => t.id).concat(Object.keys(s.progress?.stages ?? {})));

/** The view the board opens on: the address's; with none in it, Ideas on a project with no task yet, else Build and Deploy. */
export const openingView = (search: string, s: Facts) => (new URLSearchParams(search).has('tab') || hasTask(s) ? viewOf(search) : 'idea');

/** A guide under way, kept in this browser per project. `first`: it started by itself, on a project with no task. `before`:
 *  the features there were when it was asked for on a board with work, so only one started since moves it on. */
export type Guide = { first: boolean; before: string[] };
/** What is kept: a guide under way, that it was closed, or nothing yet. */
export function keptGuide(raw: string): Guide | 'closed' | null {
  if (raw === 'closed') return raw;
  try {
    const g = JSON.parse(raw);
    return g && Array.isArray(g.before) ? { first: !!g.first, before: g.before.map(String) } : null;
  } catch { return null; }
}
/** The guide to show: the one kept; with nothing kept, one starts by itself on a project with no task. Null: the link alone. */
export function guideOf(raw: string, s: Facts): Guide | null {
  const kept = keptGuide(raw);
  return kept === 'closed' ? null : kept ?? (hasTask(s) ? null : { first: true, before: [] });
}
/** A guide asked for by its link. */
export const askedGuide = (s: Told): Guide => (hasTask(s) ? { first: false, before: s.questions.filter(q => q.brainstorm).map(q => q.id) } : { first: true, before: [] });

/** 1: say what you want. 2: talk it through. 3: its build guide is there to queue (T1030). 4: the task is there. */
export type GuideStep = 1 | 2 | 3 | 4;
export interface GuideAt { step: GuideStep; /** the feature being followed */ feature?: string; /** the PM's answer is on its way */ waiting?: boolean }

/** Where a guide is: the step of the feature furthest along (the newest of equals), of those it follows. One archived, or
 *  no longer active, with no task made isn't followed. */
export function guideAt(g: Guide, s: Told): GuideAt {
  // the features with a task: cardIdea holds a feature's saved notes too, which are none
  const ids = taskIds(s), carded = new Set(Object.entries(s.cardIdea ?? {}).filter(([id]) => ids.has(id)).map(([, idea]) => idea));
  let at: GuideAt = { step: 1 }, since = '';
  for (const q of s.questions) {
    if (!q.brainstorm || g.before.includes(q.id)) continue;
    // a card is listed on the answer it was made from
    const made = !!q.task || carded.has(q.id) || [q, ...(q.thread ?? [])].some(t => !!t.tasks?.length);
    const idea = s.ideas?.find(i => i.id === q.id);
    if (!made && (q.archived || q.closed || (idea && idea.state !== 'active'))) continue;
    const guide = newestGuide(q), writing = !!q.writingTask || !!guide?.queued, waiting = !lastOf(q).answer || writing;
    const step: GuideStep = made ? 4 : writing || (!waiting && guide) ? 3 : 2;
    if (step > at.step || (step === at.step && q.at >= since)) { at = { step, feature: q.id, waiting }; since = q.at; }
  }
  // a project's first task counts however it was made (Add's Task tab too)
  return g.first && at.step < 4 && hasTask(s) ? { ...at, step: 4 } : at;
}
