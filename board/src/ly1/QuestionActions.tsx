// An answered question's actions and an idea's link back to its question (T69); the PM's Make an idea (T105); the reply
// box under them (T230).
import { Button } from '@levain/ui-react';
import type { BoardQuestion, Todo } from '../../../core/types';
import { lastOf } from '../apply.mjs';
import { AnswerLetters, parseOptions } from '../options';
import { ReplyBox } from './QuestionThread';
import { ThinkingMark } from './ThinkingMark';

/** An idea's link back to the question it was made from (T69): a tap opens the question and its answer. */
export function FromQuestion({ id, known, onOpen }: { id: string; known: boolean; onOpen: (id: string) => void }) {
  return (
    <p className="type-body-sm text-[var(--color-text-muted)]" data-from-question>
      Made from {known ? <button type="button" className="ref-button" onClick={() => onOpen(id)}>{id} and its answer</button> : <>{id} and its answer</>}
    </p>
  );
}

/**
 * An answered question's actions, on its thread's last answer (T69, T105, T230): Make an idea, Archive, Dismiss, and under
 * them the reply box (QuestionThread's ReplyBox), pinned at the dialog's foot: what the designer writes goes to the PM as
 * a response in the thread, answered under it. Make an idea asks the PM to write the idea from the answer (D-T105):
 * "Writing…" until it lands in To do, linked back, and the question goes to the archive. While a response waits on the
 * PM only Archive and Dismiss show (a lost turn never strands the thread), the box off; once made into an idea, the link
 * to it and no box; an archived question is read only: its idea, if it was made into one, and Unarchive.
 */
export function QuestionActions({ q, idea, onOpenIdea, archive, unarchive, dismiss, makeIdea, respond }: {
  q: BoardQuestion; idea?: Todo; onOpenIdea: (id: string) => void
  archive: () => void; unarchive: () => void; dismiss: () => void; makeIdea: () => void; respond: (text: string) => Promise<boolean>
}) {
  // made into an idea already (one idea per question): the link to it, never Make an idea again
  const madeInto = q.idea && (
    <p className="type-body-sm ml-xs text-[var(--color-text-muted)]" data-question-idea>
      Made into {idea ? <button type="button" className="ref-button" onClick={() => onOpenIdea(q.idea!)}>idea {q.idea}</button> : <>idea {q.idea}</>}
    </p>
  );
  if (q.archived) return (
    <div className="flex flex-wrap items-center gap-3xs" data-question-actions="archived">
      <Button size="sm" variant="outline" onClick={unarchive}>Unarchive</Button>
      {madeInto}
    </div>
  );
  // a response waiting on the PM: nothing to make an idea from yet, but the thread can still be put away
  const last = lastOf(q), waiting = !last.answer;
  // the last answer's Options block (T238): its letter buttons send "b. <text>" as a response, while the thread takes one
  const options = !waiting && !q.idea ? parseOptions(last.answer!.text).options : [];
  return (
    <div className="space-y-xs" data-question-foot>
      {options.length > 0 && <AnswerLetters options={options} respond={respond} />}
      {waiting ? (
        <div className="flex flex-wrap items-center gap-3xs" data-question-actions="waiting">
          <Button size="sm" variant="outline" onClick={archive}>Archive</Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3xs" data-question-actions="answered">
          {!q.idea && <Button size="sm" variant="primary" disabled={!!q.writing} onClick={makeIdea} data-make-idea={q.writing ? 'writing' : undefined}>{q.writing ? <><ThinkingMark />Writing…</> : 'Make an idea'}</Button>}
          <Button size="sm" variant={q.idea ? 'primary' : 'outline'} onClick={archive}>Archive</Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
          {madeInto}
        </div>
      )}
      {!q.idea && <ReplyBox id={q.id} respond={respond} waiting={waiting} writing={!!q.writing} turns={q.thread?.length ?? 0} />}
    </div>
  );
}
