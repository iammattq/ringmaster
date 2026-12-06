// A question's thread as a chat (T230): the designer's messages (the question and each response, with their images) are
// bubbles on the right, in a tinted surface (the dialog's own, 14 % toward the primary colour, in both modes); each PM answer sits on the left, full width as Markdown, under a small "PM"
// label; a turn still waiting shows the thinking mark there ("Waiting for the PM"). Each message carries its time. The
// thread scrolls inside the dialog's body and opens on its newest message. The reply box (levain's ChatInput) is pinned
// under the actions while the thread can take a response (QuestionActions).
// levain has no chat bubble or message list (levain-ds GAPS.md): built here from its tokens.
import { ChatInput } from '@levain/ui-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BoardQuestion } from '../../../core/types';
import { DialogBody } from '../dialog';
import { Markdown } from '../markdown';
import { AnswerOptions, parseOptions, type TaskOption } from '../options';
import { lastOf } from '../apply.mjs';
import { day } from '../time';
import { ThinkingMark } from './ThinkingMark';
import { fits, Thumbs } from './TodoDialog';

/** One message in the thread: the designer's (`you`) or the PM's; a PM turn not answered yet is `waiting` (its `text`, when
 *  any, the words streamed so far: T453). `label` names the left side when it isn't the PM (a card chat's "Host"). */
export type Message = { key: string; from: 'you' | 'pm'; at: string; text: string; images?: string[]; waiting?: boolean; label?: string
  /** a waiting turn whose answerer has asked the PM and waits on the reply (T444) */ asking?: boolean
  /** an answer's question (the thread's first, or the response it answers) */ of?: BoardQuestion };

/** The thread, oldest first: the question, its answer (or the wait for it), then each response and its answer. */
export function messagesOf(q: BoardQuestion): Message[] {
  return [q, ...(q.thread ?? [])].flatMap((t): Message[] => [
    { key: t.id, from: 'you', at: t.at, text: t.text, ...(t.images?.length ? { images: t.images } : {}) },
    t.answer ? { key: t.id + '-answer', from: 'pm', at: t.answer.at, text: t.answer.text, of: t } : { key: t.id + '-waiting', from: 'pm', at: t.at, text: '', waiting: true },
  ]);
}

/** A message's time: "2:14 p.m." today, "14 Jan · 2:14 p.m." before. */
export function when(iso: string, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const time = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? time : `${day(iso)} · ${time}`;
}

const Time = ({ at, className = '' }: { at: string; className?: string }) =>
  at ? <time dateTime={at} title={new Date(at).toLocaleString('en-CA')} className={'type-caption text-[var(--color-text-faint)] ' + className}>{when(at)}</time> : null;

/** A PM answer: its Markdown, and an `Options:` block at its end as the lettered list (T238), what follows the block
 *  after it. `respond` (the thread's last answer, while it takes a response) makes the rows send their letter. */
export function Answer({ text, respond, task }: { text: string; respond?: (text: string) => unknown; task?: TaskOption }) {
  const { body, options, after } = parseOptions(text);
  if (!options.length) return <Markdown text={text} />;
  return (
    <div className="space-y-xs">
      {body && <Markdown text={body} />}
      <AnswerOptions options={options} respond={respond} task={task} />
      {after && <Markdown text={after} />}
    </div>
  );
}

export function Bubble({ m, respond, makes, task }: { m: Message; respond?: (text: string) => unknown; makes?: (m: Message) => ReactNode; task?: TaskOption }) {
  if (m.from === 'you') return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-3xs" data-message="you" data-message-id={m.key}>
      <div className="space-y-xs rounded-[var(--radius-xl)] rounded-br-[var(--radius-xs)] bg-[color-mix(in_srgb,var(--color-primary)_14%,var(--color-surface-elevated))] px-sm py-xs">
        <p className="type-body m-0 whitespace-pre-wrap text-[var(--color-text-default)]">{m.text}</p>
        <Thumbs images={m.images} />
      </div>
      {/* a brainstorm's response (T406 step 2): its pick mark beside its time */}
      <span className="flex items-baseline gap-xs pr-2xs">{makes?.(m)}<Time at={m.at} /></span>
    </div>
  );
  return (
    <div className="space-y-3xs" data-message="pm" data-message-id={m.key} data-thread-waiting={m.waiting || undefined}>
      <p className="type-caption m-0 flex items-baseline gap-2xs text-[var(--color-text-muted)]">
        <span className="font-medium">{m.label ?? 'PM'}</span>{!m.waiting && <Time at={m.at} />}
      </p>
      {/* a waiting turn shows the thinking mark until its first words arrive, then the words as they grow (T453) */}
      {m.waiting && !m.text
        ? <p className="type-body-sm m-0 text-[var(--color-text-muted)]"><ThinkingMark />{m.asking ? 'Asking the PM' : `Waiting for the ${m.label ?? 'PM'}`}</p>
        : <div data-streaming={m.waiting || undefined}><Answer text={m.text} respond={m.waiting ? undefined : respond} task={task} /></div>}
      {!m.waiting && makes?.(m)}
    </div>
  );
}

/** The live answer's Make a task (T429, D-T429opt), as the thread's own button does it: a brainstorm's makes from its last
 *  answer and is off while any card is being written (BrainstormMakes); a plain question's makes from the thread, off while
 *  its task is being written. None without the handler. */
export function taskOptionOf(q: BoardQuestion, makeTask?: (from: string) => void): TaskOption | undefined {
  if (!makeTask) return undefined;
  const from = q.brainstorm ? lastOf(q).id : q.id;
  return { make: () => makeTask(from), writing: q.writingTask ? 'task' : !q.brainstorm ? undefined : q.writing ? 'idea' : q.writingStudy ? 'study' : undefined };
}

/** Whether a change to the thread brings the newest message into view: when the reader is already at the newest, or
 *  when the newest message is the designer's own (a response just sent); never when an answer arrives while they read
 *  further up. */
export function follows(atNewest: boolean, messages: Message[]) {
  return atNewest || messages.filter(m => !m.waiting).at(-1)?.from === 'you';
}

/**
 * The thread in the dialog's scrolling body, oldest first. It opens scrolled to the newest message and stays there as
 * messages arrive or images load, until the designer scrolls up to read.
 */
export function QuestionThread({ q, respond, makes, makeTask, ...data }: { q: BoardQuestion; respond?: (text: string) => unknown
  /** the thread's Make a task (T429, D-T429opt), given the answer's question: a live answer's option asking to make a task
   *  presses it */ makeTask?: (from: string) => void
  /** under each answer (a brainstorm's, T339): its Make an idea and Make a task, and the cards made from it; under each of
   *  the designer's responses, its pick mark (T406 step 2) */ makes?: (m: Message) => ReactNode } & Record<`data-${string}`, unknown>) {
  const messages = messagesOf(q);
  const task = taskOptionOf(q, makeTask);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const toEnd = () => { const box = list.current?.closest<HTMLElement>('[data-dialog-scroll]'); if (box) box.scrollTop = box.scrollHeight; };
  // a new message brings the newest into view only when the reader is there already or it's their own (follows)
  const last = messages.at(-1);
  useLayoutEffect(() => { if (follows(stick.current, messages)) { stick.current = true; toEnd(); } }, [messages.length, last?.key, last?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = list.current, box = el?.closest<HTMLElement>('[data-dialog-scroll]');
    if (!el || !box) return;
    const onScroll = () => { stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24; };
    box.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (stick.current) toEnd(); });
    ro?.observe(el); ro?.observe(box);
    return () => { box.removeEventListener('scroll', onScroll); ro?.disconnect(); };
  }, []);
  return (
    <DialogBody className="flex flex-col" aria-label="Thread" {...data}>
      <div ref={list} className="flex flex-col gap-md" role="list" aria-label="Messages">
        {messages.map(m => <div key={m.key} role="listitem" className="flex flex-col"><Bubble m={m} respond={m === last && m.from === 'pm' && !m.waiting ? respond : undefined} makes={makes} task={task} /></div>)}
      </div>
    </DialogBody>
  );
}

/** Send's work, apart from the box (tested): the trimmed text goes to the PM, the box empties and goes off until the
 *  board shows the response waiting (no second send slips through before then); a response the network lost turns the
 *  box back on and comes back into it, unless something new was typed (T173). */
export function sendResponse(text: string, respond: (text: string) => Promise<boolean>, setText: (f: (t: string) => string) => void, setSending: (on: boolean) => void = () => {}) {
  if (!text.trim() || !fits(text)) return false;
  setSending(true);
  void respond(text.trim()).then(went => { if (!went) { setSending(false); setText(t => t || text); } });
  setText(() => '');
  return true;
}

/** How much of the layout viewport the phone's keyboard covers: the visual viewport's bottom above the layout's. */
const keyboardInset = () => {
  const v = window.visualViewport;
  return v ? Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)) : 0;
};

/**
 * The reply box, pinned under the actions (levain's ChatInput: it grows to about five lines; Enter or the arrow sends,
 * Shift+Enter is a new line). Off while the thread waits on the PM or an idea is being written. On the phone, the sheet's
 * bottom inset (--rm-bottom, board.css) takes the keyboard's height while it's up, so the box sits above it.
 */
export function ReplyBox({ id, respond, waiting, writing, turns = 0 }: { id: string; respond: (text: string) => Promise<boolean>; waiting?: boolean; writing?: 'idea' | 'task' | 'study'; turns?: number }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  // the response is on the board (waiting, or already answered when the PM was quick): the board's state rules from here
  useEffect(() => { setSending(false); }, [waiting, turns]);
  const box = useRef<HTMLTextAreaElement>(null);
  // the inset follows the visual viewport while the box is shown, not only while it has focus: a tap on Send blurs the
  // field first, and dropping the inset then would move Send from under the finger before the tap lands
  useEffect(() => {
    const sheet = box.current?.closest<HTMLElement>('[data-sheet]'), v = typeof window === 'undefined' ? null : window.visualViewport;
    if (!sheet || !v) return;
    const fit = () => { const k = keyboardInset(); if (k > 0) sheet.style.setProperty('--rm-bottom', k + 'px'); else sheet.style.removeProperty('--rm-bottom'); };
    fit();
    v.addEventListener('resize', fit); v.addEventListener('scroll', fit);
    return () => { v.removeEventListener('resize', fit); v.removeEventListener('scroll', fit); sheet.style.removeProperty('--rm-bottom'); };
  }, []);
  const off = !!waiting || !!writing || sending;
  return (
    <ChatInput ref={box} id={'respond-to-' + id} aria-label="Response" submitLabel="Send" data-reply-box
      placeholder={waiting || sending ? 'Waiting for the PM…' : writing ? `Writing the ${writing}…` : 'Respond to the PM'}
      value={text} onChange={e => setText(e.target.value)} disabled={off}
      onSubmit={() => { if (!off) sendResponse(text, respond, setText, setSending); }}
      error={fits(text) ? undefined : `This response is ${text.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
  );
}
