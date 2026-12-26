// A Fable review, in a dialog of its own (T539): until now it showed only inside its Brainstorm's thread. Opened from
// the track's Review stage and the chat's event (ctx.open, { kind: 'review' }). Its head says what it cost of its cap
// (reviewLabel's words, as the thread's line does; what stopped it only in its notice, T560); its body is the review as Markdown. While it runs: the thinking
// mark and how long it has run. One that failed, was stopped at its cap or never came back says so, with what there is.
import { Notice, StatusCardDialog } from '@levain/ui-react';
import type { BoardReview } from '../../../../core/types';
import { DialogBody } from '../../dialog';
import { Markdown } from '../../markdown';
import { reviewLabel } from '../QuestionThread';
import { StatusLabel } from '../status';
import { ThinkingMark } from '../ThinkingMark';
import { closes } from '../../windows';

/** The review's dialog, by its id: the track's item has its layoutId, so the row grows into it. */
export const reviewKey = (id: string) => 'review-' + id;
const cap$ = (n: number) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));

export type ReviewState = 'running' | 'lost' | 'failed' | 'capped' | 'done';
export const reviewState = (r: BoardReview): ReviewState =>
  !r.answer ? (r.running ? 'running' : 'lost') : r.answer.failed ? 'failed' : r.answer.stopped ? 'capped' : 'done';

/** "running · 3 min": how long a review has run, from when it started (T560: its dialog and its track row both say this). */
export function runningAge(r: Pick<BoardReview, 'at'>, now = Date.now()) {
  const min = Math.max(1, Math.round((now - Date.parse(r.at)) / 60_000));
  return `running · ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`}`;
}
/** "running · 3 min · cap $4": how long, and what it may spend. */
export const runningLine = (r: BoardReview, now = Date.now()) => `${runningAge(r, now)} · cap ${cap$(r.cap)}`;

export function ReviewDialog({ review: r, of, open, onClose, plain }: { /** opened from the chat: not grown from the track's item */ plain?: boolean; review: BoardReview; /** its idea's number */ of?: string; open: boolean; onClose: () => void }) {
  const state = reviewState(r), text = r.answer?.text?.trim() ?? '';
  return (
    <StatusCardDialog id={reviewKey(r.id) + (plain ? '-plain' : '')} open={open} onClose={closes('review', onClose)} number={of}
      kind={{ label: <StatusLabel status={state === 'running' ? 'active' : state === 'done' || state === 'capped' ? 'done' : 'idle'}>Review</StatusLabel> }} title={reviewLabel(r, { why: state !== 'capped' })}>
      <DialogBody data-review={state}>
        {state === 'running' && (
          <div className="flex items-center gap-xs" data-review-running>
            <ThinkingMark />
            <p className="type-body-sm m-0 text-[var(--color-text-muted)]">{runningLine(r)}</p>
          </div>
        )}
        {state === 'lost' && <Notice tone="caution">The review didn’t come back. Nothing was written.</Notice>}
        {state === 'failed' && <Notice tone="caution">The review failed{text ? '. What it wrote before it did:' : ', and wrote nothing.'}</Notice>}
        {state === 'capped' && <Notice tone="caution">{r.answer!.stopped === 'cap' ? `Stopped at its ${cap$(r.cap)} cap.` : 'Stopped at its time limit.'} {text ? 'What it had written:' : 'It had written nothing.'}</Notice>}
        {text && <div data-review-text><Markdown text={text} /></div>}
      </DialogBody>
    </StatusCardDialog>
  );
}
