// An answered question's actions and an idea's link back to its question (T69); the PM's Make an idea (T105); the reply
// box under them (T230).
import { Button, Menu, TextArea } from '@levain/ui-react';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { BoardQuestion, Todo } from '../../../core/types';
import { lastOf } from '../apply.mjs';
import { AnswerLetters, parseOptions, type TaskOption } from '../options';
import { ReplyBox, taskOptionOf, type Message } from './QuestionThread';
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
 * An answered question's actions, on its thread's last answer (T69, T105, T230, T251): Make an idea, Make a task,
 * Archive, Dismiss, and under them the reply box (QuestionThread's ReplyBox), pinned at the dialog's foot: what the
 * designer writes goes to the PM as a response in the thread, answered under it. Make an idea asks the PM to write the
 * idea from the answer (D-T105): "Writing…" until it lands in To do, linked back, and the question goes to the archive.
 * Make a task (T251) does the same with a task, queued in Queued. One of each per question: once made, the link to it
 * instead, and the other still offered, in the archive too. While a response waits on the PM only Archive and Dismiss
 * show (a lost turn never strands the thread), the box off; once made into either, no box; an archived question is
 * read only: Unarchive, the links, and the other Make while it wasn't made.
 */
/**
 * A brainstorm's Make an idea and Make a task (T339, D-T339), under each of its answers: as many as the designer likes,
 * each card made from that answer and listed under it (`ideas`, `tasks`); the brainstorm stays on its list. One card is
 * written at a time: while one is, both are off. An archived brainstorm shows only the links.
 */
export function BrainstormMakes({ m, q, cardOf, onOpenIdea, makeIdea, makeTask, makeStudy }: {
  m: Message; q: BoardQuestion; cardOf: (id: string) => Todo | undefined; onOpenIdea: (id: string) => void
  makeIdea: (from: string) => void; makeTask: (from: string) => void; makeStudy: (from: string) => void
}) {
  const of = m.of;
  if (!of) return null;
  const made = [...(of.ideas ?? []).map(id => ['idea', id] as const), ...(of.tasks ?? []).map(id => ['task', id] as const), ...(of.studies ?? []).map(id => ['study', id] as const)];
  const busy = !!(q.writing || q.writingTask || q.writingStudy);
  return (
    // ruled off from the answer above it (T429): the board's own actions, apart from the answer's options (replies)
    <div className="mt-2xs flex flex-wrap items-center gap-3xs border-t border-[var(--color-border-default)] pt-xs" data-brainstorm-makes={of.id}>
      {!q.archived && <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => makeIdea(of.id)} data-make-idea={q.writing ? 'writing' : undefined}>Save for later</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => makeTask(of.id)} data-make-task={q.writingTask ? 'writing' : undefined}>Make a task</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => makeStudy(of.id)} data-make-study={q.writingStudy ? 'writing' : undefined}>Make a study</Button>
      </>}
      {made.map(([kind, id]) => (
        <span key={id} className="type-body-sm ml-xs text-[var(--color-text-muted)]" data-question-made={kind}>
          Made into {cardOf(id) ? <button type="button" className="ref-button" onClick={() => onOpenIdea(id)}>{kind} {id}</button> : <>{kind} {id}</>}
        </span>
      ))}
    </div>
  );
}

/** A Brainstorm's jobs and their caps (core/board/questions.mjs JOBS, T507): a review's cap, the limit until raised, the
 *  least that must be left to start one, and what Raise adds. */
export const JOBS = { cap: 4, limit: 10, floor: 1, raise: 10 };
const usd = (n: number) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Start a job's rows (T507), as the server will take them: the Fable review (its cap: $4, or what's left of the
 *  Brainstorm's limit if less), off while one runs; past the limit, the review row shows the total and Raise follows. */
export function jobItems(q: BoardQuestion) {
  const j = q.jobs ?? { spent: 0, limit: JOBS.limit, left: JOBS.limit };
  if (q.reviews?.some(r => r.running)) return [{ value: 'review', label: 'Fable review · one is running', disabled: true }];
  if (j.left < JOBS.floor) return [
    { value: 'review', label: `Limit reached · ${usd(j.spent)} of ${usd(j.limit)} spent`, disabled: true },
    { value: 'raise', label: `Raise this Brainstorm’s limit to ${usd(j.limit + JOBS.raise)}` },
  ];
  return [{ value: 'review', label: `Fable review · up to ${usd(Math.min(JOBS.cap, j.left))} · about 5 min` }];
}

/** Start a job ▾ (T507): a menu of what this Brainstorm can start in the background; the result posts back in the thread. */
export function StartJob({ q, start, raise }: { q: BoardQuestion; start: () => unknown; raise: () => unknown }) {
  return (
    <Menu label="Start a job" items={jobItems(q)} onSelect={v => { if (v === 'review') start(); else if (v === 'raise') raise(); }} placement="top" align="end"
      trigger={p => <Button {...p} size="sm" variant="outline" data-start-job>Start a job<ChevronDown size={14} aria-hidden /></Button>} />
  );
}

/** The longest a conclusion may be (core/board/questions.mjs CONCLUSION_MAX, a question's). */
export const CONCLUSION_MAX = 2000;

/**
 * An open brainstorm's foot (T339, T406 step 2): its conclusion line (the last pick, or "No conclusion yet"), the last
 * answer's letter buttons (a letter is a pick), Close with conclusion, Archive, Dismiss, and the reply box. Close with
 * conclusion opens its box above the buttons: the conclusion, prefilled from the pick, editable and required; Close
 * writes it to decided.md and the brainstorm leaves the open list. Pressed again, or Cancel, the box closes, its words
 * kept. Off while a card is being written from it.
 */
function BrainstormFoot({ q, archive, dismiss, respond, close, writing, task, startReview, raiseJobs, summarize }: {
  q: BoardQuestion; archive: () => void; dismiss: () => void; respond: (text: string) => Promise<boolean>
  close: (text: string) => Promise<boolean>; writing?: 'idea' | 'task' | 'study'; task?: TaskOption
  /** Start a job → Fable review, and Raise from its refusal (T507) */ startReview?: () => unknown; raiseJobs?: () => unknown
  /** Summarize to doc (T508) */ summarize?: () => unknown
}) {
  const [closing, setClosing] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const last = lastOf(q), waiting = !last.answer;
  const summarizing = !!q.concepts?.some(c => c.writing);
  const options = waiting ? [] : parseOptions(last.answer!.text).options;
  // the box starts from the pick; what the designer types stays until it's sent
  const words = text ?? q.conclusion?.text ?? '';
  const line = words.replace(/\s+/g, ' ').trim();
  const tooLong = line.length > CONCLUSION_MAX;
  const can = !!line && !tooLong && !sending && !writing;
  const send = async () => {
    if (!can) return;
    setSending(true);
    const ok = await close(line);
    setSending(false);
    if (ok) { setText(null); setClosing(false); }
  };
  return (
    <div className="space-y-xs" data-question-foot>
      <p className={'type-body-sm m-0 ' + (q.conclusion ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-text-faint)]')} data-conclusion={q.conclusion ? 'set' : 'none'}>
        {q.conclusion ? <><span className="font-medium text-[var(--color-text-default)]">Conclusion:</span> {q.conclusion.text}</> : 'No conclusion yet: pick an option, or mark a response of yours as the pick'}
      </p>
      {options.length > 0 && <AnswerLetters options={options} respond={respond} task={task} />}
      {closing && (
        <div className="space-y-2xs mt-sm!" data-close-box>
          <TextArea id={`conclusion-${q.id}`} label="The conclusion (it goes in decided.md, and the brainstorm closes)" rows={3} value={words}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
            error={tooLong ? `A conclusion is at most ${CONCLUSION_MAX.toLocaleString('en-CA')} characters (this one is ${line.length.toLocaleString('en-CA')})` : undefined} />
          <div className="flex flex-wrap items-center gap-3xs">
            <Button size="sm" variant="primary" disabled={!can} onClick={() => void send()} data-close-send>Close</Button>
            <Button size="sm" variant="ghost" onClick={() => setClosing(false)}>Cancel</Button>
            {writing && <span className="type-caption text-[var(--color-text-muted)]">The {writing} is being written: close it once it’s made</span>}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3xs" data-question-actions={waiting ? 'waiting' : 'answered'}>
        <Button size="sm" variant="outline" aria-expanded={closing} onClick={() => setClosing(v => !v)} data-close-brainstorm>Close with conclusion</Button>
        <Button size="sm" variant="outline" onClick={archive}>Archive</Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
        {/* Summarize to doc (T508): the session writes a concept draft into the thread; off while the thread waits or one is written */}
        {summarize && <Button size="sm" variant="outline" disabled={waiting || summarizing} onClick={summarize} data-summarize={summarizing ? 'writing' : 'ready'}>{summarizing ? <><ThinkingMark />Writing the concept…</> : 'Summarize to doc'}</Button>}
        {/* Start a job (T507), beside Respond: the box under it stays usable while a job runs */}
        {startReview && <span className="ml-auto"><StartJob q={q} start={startReview} raise={raiseJobs ?? (() => {})} /></span>}
      </div>
      <ReplyBox id={q.id} respond={respond} waiting={waiting} writing={writing} turns={q.thread?.length ?? 0} />
    </div>
  );
}

/**
 * Under each of the designer's responses in an open brainstorm (T406 step 2): "Use as conclusion" makes it the
 * conclusion line (a later pick replaces it); the response that is the pick says so instead.
 */
export function PickMark({ m, q, pick }: { m: Message; q: BoardQuestion; pick: (from: string) => void }) {
  if (m.from !== 'you' || m.key === q.id || q.archived) return null;
  if (q.conclusion?.from === m.key) return <span className="type-caption text-[var(--color-text-muted)]" data-pick-mark="picked">The conclusion</span>;
  return <button type="button" className="ref-button type-caption" onClick={() => pick(m.key)} data-pick-mark={m.key}>Use as conclusion</button>;
}

export function QuestionActions({ q, idea, task, study, onOpenIdea, archive, unarchive, dismiss, makeIdea, makeTask, makeStudy, respond, close = async () => false, startReview, raiseJobs, summarize }: {
  q: BoardQuestion; idea?: Todo; task?: Todo; study?: Todo; onOpenIdea: (id: string) => void
  archive: () => void; unarchive: () => void; dismiss: () => void; makeIdea: () => void
  /** Make a task; a brainstorm's live-answer task option (T429) passes the answer's question */ makeTask: (from?: string) => void; makeStudy: () => void; respond: (text: string) => Promise<boolean>
  /** Close with conclusion on a brainstorm (T406 step 2) */ close?: (text: string) => Promise<boolean>
  /** a brainstorm's Start a job → Fable review, and Raise its job limit (T507) */ startReview?: () => unknown; raiseJobs?: () => unknown
  /** a brainstorm's Summarize to doc (T508) */ summarize?: () => unknown
}) {
  // made into an idea, a task or a study (T406) already: the link to each, never its Make again; `card` is it while it's on the board
  const link = (kind: 'idea' | 'task' | 'study', id: string | undefined, card: Todo | undefined) => id && (
    <p className="type-body-sm ml-xs text-[var(--color-text-muted)]" data-question-made={kind}>
      Made into {card ? <button type="button" className="ref-button" onClick={() => onOpenIdea(id)}>{kind} {id}</button> : <>{kind} {id}</>}
    </p>
  );
  const madeInto = <>{link('idea', q.idea, idea)}{link('task', q.task, task)}{link('study', q.study, study)}</>;
  const made = !!(q.idea || q.task || q.study);
  const ideaButton = !q.idea && <Button size="sm" variant="primary" disabled={!!q.writing} onClick={makeIdea} data-make-idea={q.writing ? 'writing' : undefined}>{q.writing ? <><ThinkingMark />Writing…</> : 'Save for later'}</Button>;
  const taskButton = !q.task && <Button size="sm" variant={q.idea ? 'primary' : 'outline'} disabled={!!q.writingTask} onClick={() => makeTask()} data-make-task={q.writingTask ? 'writing' : undefined}>{q.writingTask ? <><ThinkingMark />Writing…</> : 'Make a task'}</Button>;
  // Make a study (T406), beside Make a task: a research card that publishes a page
  const studyButton = !q.study && <Button size="sm" variant="outline" disabled={!!q.writingStudy} onClick={makeStudy} data-make-study={q.writingStudy ? 'writing' : undefined}>{q.writingStudy ? <><ThinkingMark />Writing…</> : 'Make a study'}</Button>;
  const writingWhat = q.writing ? 'idea' : q.writingTask ? 'task' : q.writingStudy ? 'study' : undefined;
  // a brainstorm (T339): its Makes sit under each answer (BrainstormMakes); here its conclusion line (T406 step 2), Close
  // with conclusion, Archive, Dismiss and the reply box, which stays while it's open, however many cards it made
  if (q.brainstorm) {
    if (q.archived) return (
      <div className="space-y-xs" data-question-foot>
        {q.closed && <p className="type-body-sm m-0 text-[var(--color-text-muted)]" data-conclusion="closed"><span className="font-medium text-[var(--color-text-default)]">Closed with conclusion:</span> {q.conclusion?.text}</p>}
        {/* a closed one stays closed: its conclusion is in decided.md */}
        {!q.closed && <div className="flex flex-wrap items-center gap-3xs" data-question-actions="archived">
          <Button size="sm" variant="outline" onClick={unarchive}>Unarchive</Button>
        </div>}
      </div>
    );
    return <BrainstormFoot q={q} archive={archive} dismiss={dismiss} respond={respond} close={close} writing={writingWhat} task={taskOptionOf(q, makeTask)} startReview={startReview} raiseJobs={raiseJobs} summarize={summarize} />;
  }
  // archived: Unarchive; the other Makes while one was made (a plain Archive offers neither: unarchive first)
  if (q.archived) return (
    <div className="flex flex-wrap items-center gap-3xs" data-question-actions="archived">
      {made && <>{ideaButton}{taskButton}{studyButton}</>}
      <Button size="sm" variant="outline" onClick={unarchive}>Unarchive</Button>
      {madeInto}
    </div>
  );
  // a response waiting on the PM: nothing to make an idea from yet, but the thread can still be put away
  const last = lastOf(q), waiting = !last.answer;
  // the last answer's Options block (T238): its letter buttons send "b. <text>" as a response, while the thread takes one
  const options = !waiting && !made ? parseOptions(last.answer!.text).options : [];
  return (
    <div className="space-y-xs" data-question-foot>
      {options.length > 0 && <AnswerLetters options={options} respond={respond} task={taskOptionOf(q, () => makeTask())} />}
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
          <Button size="sm" variant={q.idea && q.task ? 'primary' : 'outline'} onClick={archive}>Archive</Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
          {madeInto}
        </div>
      )}
      {!made && <ReplyBox id={q.id} respond={respond} waiting={waiting} writing={writingWhat} turns={q.thread?.length ?? 0} />}
    </div>
  );
}
