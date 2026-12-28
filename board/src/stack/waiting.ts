// Whether a For you card's item still waits on the designer, by the board's own state (T804): asked of a fresh state just
// before a held press is sent, since a page whose socket went quiet still shows an item answered on another screen, and
// the server would take the press over that answer.
import { releaseItem } from '../../../core/board/release-item.mjs';
import { answerWaits as waits, toldNews } from '../../../core/board/unread.mjs';
import type { BoardQuestion, BoardState } from '../../../core/types';
import { lastOf } from '../apply.mjs';
import type { Check } from './hold';

/** An Ask thread's answer still on For you: answered, and nothing done with it yet, opened or not (core/board/unread.mjs has the rule). */
export const answerWaits = (q: BoardQuestion) => !q.brainstorm && waits(q, newestAnswer(q));

/** The newest thing said to the designer in thread `q`: its last answer, or the PM's to words sent it from there (T1107). */
export function newestAnswer(q: BoardQuestion): { at: string; text: string; pm?: true } | undefined {
  const a = lastOf(q).answer, told = toldNews(q);
  return told && !(a && Date.parse(a.at) > Date.parse(told.at)) ? { ...told, pm: true } : a;
}

/** `key`: the card's (an item's id, `answer-<question>`, `alarm-<run>`). */
export function stillWaiting(s: BoardState, key: string): boolean {
  if (key.startsWith('alarm-')) return (s.watch?.runs ?? []).some(r => 'alarm-' + r.id === key);
  if (key.startsWith('answer-')) return (s.questions ?? []).some(q => 'answer-' + q.id === key && answerWaits(q));
  if (key in s.answers) return false;
  return [...s.queue.decide, ...s.queue.look, ...(s.queue.run ?? [])].some(it => it.id === key) || releaseItem(s.next, s.releases?.cut)?.id === key;
}

/** The bar's line for a press that was dropped (`paired`: its item still waits, on one card with a look that came for it). */
export const droppedLine = (key: string, label: string, paired = false) =>
  `“${label}” not sent: ${key.replace(/^(answer|alarm)-/, '')} ${key.startsWith('alarm-') ? 'has cleared' : paired ? 'now has a look with it' : 'was answered elsewhere'}`;

/** A held press's check: `fresh` is the board's state now (null: it couldn't be had, so the press isn't sent blind). */
export const waitingCheck = (key: string, fresh: () => Promise<BoardState | null>, gone: () => void, lost: () => void): Check => async () => {
  const s = await fresh();
  return !s ? lost : stillWaiting(s, key) ? null : gone;
};
