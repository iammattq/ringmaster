// An answered question's actions and an idea's link back to its question (T69); the PM's Make an idea (T105); the reply
// box under them (T230). An Ask's only since T541: a Brainstorm is an idea, in its chat (shape/IdeaChat.tsx), and the
// old Brainstorm dialog's foot (Close with conclusion, Archive, Dismiss, its Makes under each answer) is gone with it.
import { Button } from '@levain/ui-react';
import { Reply } from 'lucide-react';
import { useContext } from 'react';
import type { BoardQuestion, DiscoveryRun, Todo } from '../../../core/types';
import { lastOf } from '../apply.mjs';
import { AnswerLetters, parseOptions } from '../options';
import { actsOf, ReplyBox, settleActs } from './QuestionThread';
import { kindWord } from './pageTitle';
import { ShapeContext } from './shape/context';
import { Ended, isLive, Making } from './shape/Making';
import { StudyAnswer, studyRows } from './shape/StudyAnswers';
import { ThinkingMark } from './ThinkingMark';

/** An idea's link back to the question it was made from (T69): a tap opens the question and its answer. */
export function FromQuestion({ id, known, onOpen }: { id: string; known: boolean; onOpen: (id: string) => void }) {
  return (
    <p className="type-body-sm text-[var(--color-text-muted)]" data-from-question>
      Made from {known ? <button type="button" className="ref-button" onClick={() => onOpen(id)}>{id} and its answer</button> : <>{id} and its answer</>}
    </p>
  );
}

/** A Brainstorm's jobs and their caps (core/board/questions.mjs JOBS, T507): a review's cap, the limit until raised, the
 *  least that must be left to start one, and what Raise adds. */
export const JOBS = { cap: 4, limit: 10, floor: 1, raise: 10 };
const usd = (n: number) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** One row of the idea chat's … menu (T538, T868). `asks`: what it says before it goes ahead (Raise). */
export type JobRow = { value: 'review' | 'raise'; label: string; disabled?: boolean; asks?: { line: string; go: string } };

/** The Fable review's row in the idea chat's … menu (T538, T868), as the server will take them: the Fable review with its cap; "Fable
 *  review running", off, while one runs; "Raise the limit…" once the idea's job money is spent (it asks first). */
export function jobRows(q: BoardQuestion): JobRow[] {
  const j = q.jobs ?? { spent: 0, limit: JOBS.limit, left: JOBS.limit };
  const review: JobRow = q.reviews?.some(r => r.running) ? { value: 'review', label: 'Fable review running', disabled: true }
    : j.left < JOBS.floor ? { value: 'raise', label: 'Raise the limit…', asks: { line: `${usd(j.spent)} of this feature’s ${usd(j.limit)} for jobs is spent. Raise the limit to ${usd(j.limit + JOBS.raise)}?`, go: `Raise to ${usd(j.limit + JOBS.raise)}` } }
      : { value: 'review', label: `Fable review · cap ${usd(Math.min(JOBS.cap, j.left))}` };
  return [review];
}

/** What discovery workers make and made in a plain question's chat (T1042), over its actions: being made with Stop, each page
 *  with its study's buttons, and why the last one stopped when it has none. */
function MadeHere({ q, work }: { q: BoardQuestion; work: DiscoveryRun[] }) {
  const shape = useContext(ShapeContext);
  if (!shape) return null;
  const { state, m } = shape, idea = state.ideas?.find(i => i.id === q.id), last = work.at(-1)!;
  return (
    <>
      {idea && studyRows(state, idea).filter(r => r.run && r.url).map(r => <StudyAnswer key={r.name} idea={idea} row={r} project={state.project.name} />)}
      {!isLive(last) && !last.url && <Ended r={last} />}
      <Making q={q} stop={m.stopMaking} />
    </>
  );
}

/**
 * An answered question's actions, on its thread's last answer (T69, T105, T230, T251): Make an idea, Make a task,
 * Archive, Dismiss, and under them the reply box (QuestionThread's ReplyBox), pinned at the dialog's foot: what the
 * designer writes goes to the PM as a response in the thread, answered under it. Make an idea asks the PM to write the
 * idea from the answer (D-T105): "Writing…" until it lands in To do, linked back, and the question goes to the archive.
 * Make a task (T251) does the same with a task, queued in Queued. One of each per question: once made, the link to it
 * instead, and the other still offered, in the archive too. While a response waits on the PM only Archive and Dismiss
 * show (a lost turn never strands the thread), the box off; once made into either, no box (until a message from its idea's chat reopens it, T858); an archived question is
 * read only: Unarchive, the links, and the other Make while it wasn't made. Dismiss takes the answer off For you and keeps
 * the thread, in Ideas when it is listed there: not an Assess, nor the PM's answer to a queued card (T1048).
 * A chat (`brainstorm`) makes one of each kind for each message of the designer's (T1053, `madeSince`): the link to it
 * instead of its Make, until they write there again.
 */
export function QuestionActions({ q, idea, task, study, onOpenIdea, archive, unarchive, dismiss, makeIdea, makeTask, makeStudy, settle, parked, respond, reply, openCard }: {
  q: BoardQuestion; idea?: Todo; task?: Todo; study?: Todo; onOpenIdea: (id: string) => void
  archive: () => void; unarchive: () => void; dismiss: () => void
  /** each Make, given the answer's option picked to make it (T646), or none (its button) */ makeIdea: (option?: string) => void
  makeTask: (option?: string) => void; makeStudy: (option?: string) => void
  /** the last answer's Park: or Drop: option, or an old one's Decided: (T858, T1027), on a thread that is an idea's */ settle?: (option: string) => void
  /** that idea is parked: no Park */ parked?: boolean; respond: (text: string, images?: string[]) => Promise<boolean>
  /** on its For you card (T806): a Reply button that opens the full card for typing, in the reply box's place */ reply?: () => void
  /** what opens a chat's card, wherever it is by now (T1053); none once it's off the board */ openCard?: (id: string) => (() => void) | undefined
}) {
  // the card that stands where each Make would: a plain question's own, a chat's since the designer's last message (T1053)
  const has = q.brainstorm ? q.madeSince ?? {} : q;
  // made into an idea, a task or a study (T406) already: the link to each, never its Make again; `card` is it while it's on the board
  const link = (kind: 'idea' | 'task' | 'study', card: Todo | undefined) => {
    const id = has[kind] ?? q[kind], open = !id ? undefined : q.brainstorm && openCard ? openCard(id) : card && (() => onOpenIdea(id));
    return id && <p className="type-body-sm ml-xs text-[var(--color-text-muted)]" data-question-made={kind}>
      Made into {open ? <button type="button" className="ref-button" onClick={open}>{kindWord(kind)} {id}</button> : <>{kindWord(kind)} {id}</>}
    </p>;
  };
  const madeInto = <>{link('idea', idea)}{link('task', task)}{link('study', study)}</>;
  // one a message reopened since (T858) is a Brainstorm that takes more: its options and its box are back, the link stays
  const made = !q.brainstorm && !!(q.idea || q.task || q.study);
  const ideaButton = !has.idea && <Button size="sm" variant="primary" disabled={!!q.writing} onClick={() => makeIdea()} data-make-idea={q.writing ? 'writing' : undefined}>{q.writing ? <><ThinkingMark />Writing…</> : 'Save for later'}</Button>;
  const taskButton = !has.task && <Button size="sm" variant={has.idea ? 'primary' : 'outline'} disabled={!!q.writingTask} onClick={() => makeTask()} data-make-task={q.writingTask ? 'writing' : undefined}>{q.writingTask ? <><ThinkingMark />Writing…</> : 'Make a task'}</Button>;
  // Make a study (T406), beside Make a task: a research card that publishes a page
  const studyButton = !has.study && !q.studySince && <Button size="sm" variant="outline" disabled={!!q.writingStudy} onClick={() => makeStudy()} data-make-study={q.writingStudy ? 'writing' : undefined}>{q.writingStudy ? <><ThinkingMark />Writing…</> : 'Make a study'}</Button>;
  const writingWhat = q.writing ? 'idea' : q.writingTask ? 'task' : q.writingStudy ? 'study' : undefined;
  // archived: Unarchive; the other Makes while one was made (a plain Archive offers neither: unarchive first; nor a
  // closed one, T858: the server refuses it)
  if (q.archived) return (
    <div className="flex flex-wrap items-center gap-3xs" data-question-actions="archived">
      {made && !q.closed && <>{ideaButton}{taskButton}{studyButton}</>}
      <Button size="sm" variant="outline" onClick={unarchive}>Unarchive</Button>
      {madeInto}
    </div>
  );
  // a response waiting on the PM: nothing to make an idea from yet, but the thread can still be put away
  const last = lastOf(q), waiting = !last.answer;
  // the last answer's Options block (T238): its letter buttons send "b. <text>" as a response, while the thread takes one;
  // a Task:, Study: or Idea: option's (T646) presses that Make with the option
  const options = !waiting && !made ? parseOptions(last.answer!.text).options : [];
  return (
    <div className="space-y-xs" data-question-foot>
      {!!q.work?.length && <MadeHere q={q} work={q.work} />}
      {options.length > 0 && <AnswerLetters options={options} respond={respond} picks={q.picks?.filter(x => x.on === last.id)} acts={actsOf(q, { task: (_, o) => makeTask(o), study: (_, o) => makeStudy(o), idea: (_, o) => makeIdea(o), ...(settle ? settleActs((_, o) => settle(o), parked) : {}) })} />}
      {waiting ? (
        <div className="flex flex-wrap items-center gap-3xs" data-question-actions="waiting">
          <Button size="sm" variant="outline" onClick={archive}>Archive</Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3xs" data-question-actions="answered">
          {ideaButton}
          {taskButton}
          {studyButton}
          <Button size="sm" variant={has.idea && has.task ? 'primary' : 'outline'} onClick={archive}>Archive</Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
          {!made && reply && <Button size="sm" variant="ghost" Icon={Reply} onClick={reply} data-reply-open>Reply</Button>}
          {madeInto}
        </div>
      )}
      {!made && !reply && <ReplyBox id={q.id} respond={respond} waiting={waiting} writing={writingWhat} turns={q.thread?.length ?? 0} />}
    </div>
  );
}
