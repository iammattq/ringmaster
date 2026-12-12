// A question's thread as a chat (T230): the designer's messages (the question and each response, with their images) are
// bubbles on the right, in a tinted surface (the dialog's own, 14 % toward the primary colour, in both modes); each PM answer sits on the left, full width as Markdown, under a small "PM"
// label; a turn still waiting shows the thinking mark there ("Waiting for the PM"). Each message carries its time. The
// thread scrolls inside the dialog's body and opens on its newest message. The reply box (levain's ChatInput) is pinned
// under the actions while the thread can take a response (QuestionActions).
// levain has no chat bubble or message list (levain-ds GAPS.md): built here from its tokens.
// T538: the thread also sits in a pane (the new shape's idea chat, shape/IdeaChat.tsx). The list (ThreadList) and how it
// keeps to its newest message (useFollow, given the box that scrolls) are apart from the dialog's body, so the dialog
// and the pane draw the same thread.
import { Button, ChatInput, TextArea, TextInput } from '@levain/ui-react';
import { ExternalLink } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { BoardConcept, BoardQuestion, BoardReview, IdeaEvent } from '../../../core/types';
import { knowledgeUrl } from '../api';
import { DialogBody } from '../dialog';
import { Markdown } from '../markdown';
import { AnswerOptions, parseOptions, type TaskOption } from '../options';
import { lastOf } from '../apply.mjs';
import { day } from '../time';
import { ThinkingMark } from './ThinkingMark';
import { fits, Thumbs } from './TodoDialog';

/** One message in the thread: the designer's (`you`) or the PM's; a PM turn not answered yet is `waiting` (its `text`, when
 *  any, the words streamed so far: T453). `label` names the left side when it isn't the PM (a card chat's "Host"). */
export type Message = { key: string; from: 'you' | 'pm' | 'review' | 'concept' | 'event'; at: string; text: string; images?: string[]; waiting?: boolean; label?: string
  /** something that happened to an idea (T538), drawn by the thread's host (ThreadList's `line`), never as a bubble */ event?: IdeaEvent
  /** a waiting turn whose answerer has asked the PM and waits on the reply (T444) */ asking?: boolean
  /** an answer's question (the thread's first, or the response it answers) */ of?: BoardQuestion
  /** a Brainstorm's Fable review (T507): its line in the thread, running or back */ review?: BoardReview
  /** a Brainstorm's concept draft (T508, Summarize to doc): being written, back, saving or saved */ concept?: BoardConcept };

/** Save on a concept draft (T508): the draft's id, the slug and the (edited) text. */
export type SaveConcept = (draft: string, slug: string, text: string) => Promise<boolean>;

/** Dollars to the cent, as a review's line says them: "$0.84", "$4.00". */
export const cents = (n: number) => '$' + n.toFixed(2);
/** Whole dollars when they're whole: "$4", "$2.50". */
const cap$ = (n: number) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** A review's line (T507): "Fable review · $0.84 of $4.00", "stopped at its $4 cap" when its cap stopped it (its real
 *  cost shown, past the cap too); "Fable review failed · $0.00 of $4.00" when its call failed; "Fable review running · cap $4" while it runs; "didn't come back" when it never did. */
export function reviewLabel(r: BoardReview, { why: says = true }: { /** false: leave out what stopped it (the review's dialog says it in its notice, T560) */ why?: boolean } = {}) {
  const a = r.answer;
  if (!a) return r.running ? `Fable review running · cap ${cap$(r.cap)}` : 'Fable review · didn’t come back';
  if (a.failed) return `Fable review failed · ${cents(a.cost)} of ${cents(r.cap)}`;
  const why = !says ? '' : a.stopped === 'cap' ? ` · stopped at its ${cap$(r.cap)} cap` : a.stopped === 'time' ? ' · stopped at its time limit' : '';
  return `Fable review · ${cents(a.cost)} of ${cents(r.cap)}${why}`;
}

/** A Brainstorm's reviews as thread lines (T507), each placed by when it came back (a running one by when it started). */
const reviewMessages = (q: BoardQuestion): Message[] => (q.reviews ?? []).map(r => ({ key: r.id, from: 'review', at: r.answer?.at ?? r.at, text: r.answer?.text ?? '', review: r, ...(r.running ? { waiting: true } : {}) }));

/** A Brainstorm's concept drafts as thread lines (T508), each placed by when it came back (one being written by when it
 *  was asked). */
const conceptMessages = (q: BoardQuestion): Message[] => (q.concepts ?? []).map(c => ({ key: c.id, from: 'concept', at: c.draft?.at ?? c.at, text: c.draft?.text ?? '', concept: c, ...(c.writing ? { waiting: true } : {}) }));

/** The thread, oldest first: the question, its answer (or the wait for it), then each response and its answer. */
export function messagesOf(q: BoardQuestion): Message[] {
  const turns = [q, ...(q.thread ?? [])].flatMap((t): Message[] => [
    { key: t.id, from: 'you', at: t.at, text: t.text, ...(t.images?.length ? { images: t.images } : {}) },
    t.answer ? { key: t.id + '-answer', from: 'pm', at: t.answer.at, text: t.answer.text, of: t } : { key: t.id + '-waiting', from: 'pm', at: t.at, text: '', waiting: true },
  ]);
  // a review (T507) or a concept (T508) goes in before the first turn that came after it; a turn still waiting stays last
  return [...reviewMessages(q), ...conceptMessages(q)].reduce((l, r) => {
    const i = l.findIndex(m => !m.waiting && Date.parse(m.at) > Date.parse(r.at));
    return i < 0 ? [...l, r] : [...l.slice(0, i), r, ...l.slice(i)];
  }, turns);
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

/** A review's line in the thread (T507): its label with its cost (or the running row), then the review as Markdown. */
function ReviewLine({ m }: { m: Message }) {
  const r = m.review!;
  return (
    <div className="space-y-3xs" data-message="review" data-message-id={m.key} data-review={r.answer ? (r.answer.failed ? 'failed' : r.answer.stopped ? 'stopped' : 'back') : r.running ? 'running' : 'lost'}>
      <p className="type-caption m-0 flex flex-wrap items-baseline gap-x-2xs text-[var(--color-text-muted)]">
        {/* on the phone it breaks only between its parts ("· stopped at its $4 cap" whole), and the time never splits */}
        {r.running && <ThinkingMark />}<span className="font-medium min-w-0">{reviewLabel(r).split(' · ').map((part, i) => <Fragment key={i}>{i > 0 && ' · '}<span className="whitespace-nowrap">{part}</span></Fragment>)}</span>{r.answer && <Time at={r.answer.at} className="whitespace-nowrap" />}
      </p>
      {r.answer && <div className="border-l-2 border-[var(--color-border-default)] pl-sm"><Markdown text={r.answer.text} /></div>}
    </div>
  );
}

/** Where a concept stands (T508): its state for data-concept, and the line above it. */
export function conceptState(c: BoardConcept): { state: string; label: string } {
  const s = c.save, file = `knowledge/${s?.slug ?? c.slug}.md`;
  if (c.writing) return { state: 'writing', label: 'Writing the concept…' };
  if (c.lost) return { state: 'lost', label: 'Concept · didn’t come back' };
  if (!s) return { state: 'draft', label: 'Concept draft · edit it, then Save' };
  if (s.error) return { state: 'error', label: `Not saved: ${s.error}` };
  if (s.saved) return { state: 'saved', label: `Saved: ${file}` };
  if (s.branch) return { state: 'branch', label: `Saved on branch ${s.branch.name}: ${file} goes to main once it merges` };
  return { state: 'saving', label: `Saving to ${file}…` };
}

/**
 * A concept draft in the thread (T508): its line (writing, a draft, saving, saved), then the concept as Markdown. A draft
 * (or one whose save failed) has Edit, which opens it as text with its file name; Save sends it to the PM. Once saved it
 * links to the file.
 */
/** A concept's frontmatter type and its body, for reading: the type shows as a caption, the frontmatter itself never does. */
export function conceptBody(text: string): { type: string; body: string } {
  const f = /^---\n([\s\S]*?)\n---\n+/.exec(text);
  return f ? { type: /^type:\s*(\S+)/m.exec(f[1])?.[1] ?? '', body: text.slice(f[0].length) } : { type: '', body: text };
}

function ConceptText({ text }: { text: string }) {
  const { type, body } = conceptBody(text);
  return (
    <div className="space-y-3xs border-l-2 border-[var(--color-border-default)] pl-sm">
      {type && <p className="type-caption m-0 text-[var(--color-text-faint)]" data-concept-type={type}>{type}</p>}
      <Markdown text={body} />
    </div>
  );
}

function ConceptLine({ m, save }: { m: Message; save?: SaveConcept }) {
  const c = m.concept!;
  const { state, label } = conceptState(c);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const words = text ?? c.draft?.text ?? '', name = slug ?? c.save?.slug ?? c.slug ?? '';
  const canSave = !!save && !!c.draft && (state === 'draft' || state === 'error');
  const badSlug = !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name);
  const send = async () => {
    if (!save || badSlug || sending) return;
    setSending(true);
    const ok = await save(c.id, name, words);
    setSending(false);
    if (ok) setEditing(false);
  };
  return (
    <div className="space-y-3xs" data-message="concept" data-message-id={m.key} data-concept={state}>
      {/* the label may wrap at 390; its time stays whole, on the next line when it doesn't fit (T508 r1) */}
      <p className="type-caption m-0 flex flex-wrap items-baseline gap-x-2xs text-[var(--color-text-muted)]">
        {(state === 'writing' || state === 'saving') && <ThinkingMark />}<span className="min-w-0 font-medium">{label}</span>{c.draft && <span className="whitespace-nowrap"><Time at={c.draft.at} /></span>}
      </p>
      {c.draft && (editing ? (
        <div className="space-y-2xs" data-concept-edit>
          <TextArea id={`concept-${c.id}`} label="The concept" rows={14} value={words} onChange={e => setText(e.target.value)} />
          <TextInput size="sm" aria-label="File name" value={name} autoComplete="off" spellCheck={false} onChange={e => setSlug(e.target.value.trim())}
            error={badSlug ? 'Lower-case letters, digits and hyphens' : undefined} />
        </div>
      ) : <ConceptText text={words} />)}
      {canSave && (
        <div className="flex flex-wrap items-center gap-3xs [&>span]:min-w-0 [&>span]:max-w-full">
          {/* one line at the pane's width: a long file name ends in … (its whole name in the tip), T558. levain's Button
              sits in a wrapper span (the row's item), so the row holds that to its width; the label's span shrinks */}
          <Button size="sm" variant="primary" disabled={badSlug || sending} onClick={() => void send()} title={`Save as knowledge/${name}.md`}
            className="min-w-0 max-w-full [&>span]:min-w-0 [&>span]:max-w-full" data-concept-save><span className="min-w-0 truncate">Save as knowledge/{name}.md</span></Button>
          <Button size="sm" variant="outline" aria-expanded={editing} onClick={() => setEditing(v => !v)} data-concept-edit-toggle>{editing ? 'Done editing' : 'Edit'}</Button>
        </div>
      )}
      {state === 'saved' && (
        <a href={knowledgeUrl(c.save!.slug)} target="_blank" rel="noreferrer" data-concept-link
          className="type-caption inline-flex items-center gap-3xs rounded-full bg-[var(--color-surface-section)] px-2xs py-3xs text-[var(--color-text-muted)]">
          <ExternalLink size={12} aria-hidden /> knowledge/{c.save!.slug}.md
        </a>
      )}
    </div>
  );
}

/** The waiting line: a role takes "the" (the PM, the Host); a model is named plainly ("Waiting for Opus…"). */
export const waitingFor = (label = 'PM') => (/^(PM|Host)$/.test(label) ? `Waiting for the ${label}` : `Waiting for ${label}…`);

export function Bubble({ m, respond, makes, task, saveConcept }: { m: Message; respond?: (text: string) => unknown; makes?: (m: Message) => ReactNode; task?: TaskOption; saveConcept?: SaveConcept }) {
  if (m.from === 'review') return <ReviewLine m={m} />;
  if (m.from === 'concept') return <ConceptLine m={m} save={saveConcept} />;
  if (m.from === 'you') return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-3xs" data-message="you" data-message-id={m.key}>
      {/* the idea chat names both sides (T538); a dialog's thread names only the answerer */}
      {m.label && <span className="type-caption pr-2xs font-medium text-[var(--color-text-muted)]">{m.label}</span>}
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
        ? <p className="type-body-sm m-0 text-[var(--color-text-muted)]"><ThinkingMark />{m.asking ? 'Asking the PM' : waitingFor(m.label)}</p>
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

/** The messages that take a response: the thread's turns, a review (T507), a concept (T508) or an event (T538) aside. */
const isTurn = (m: Message) => m.from === 'you' || m.from === 'pm';

/**
 * Keeps a thread at its newest message (T230; T538: for whichever box scrolls it, a dialog's body or the chat pane). It
 * lands there when it opens and when `swap` changes (another idea: before the paint, so no scroll is seen), and stays
 * there as messages arrive or images load, until the reader scrolls up; then a new message leaves the place alone
 * (follows) and `behind` says there is something newer below. `toEnd` goes there.
 */
export function useFollow(list: RefObject<HTMLElement | null>, boxOf: (el: HTMLElement) => HTMLElement | null, messages: Message[], swap = '') {
  const stick = useRef(true), top = useRef(0);
  const [behind, setBehind] = useState(false);
  const toEnd = () => {
    const box = list.current && boxOf(list.current);
    if (box) { box.scrollTop = box.scrollHeight; top.current = box.scrollTop; }
    stick.current = true;
    setBehind(false);
  };
  const last = messages.at(-1);
  useLayoutEffect(() => { toEnd(); }, [swap]); // eslint-disable-line react-hooks/exhaustive-deps
  // a new message brings the newest into view only when the reader is there already or it's their own (follows)
  useLayoutEffect(() => { if (follows(stick.current, messages)) toEnd(); else setBehind(true); }, [messages.length, last?.key, last?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = list.current, box = el && boxOf(el);
    if (!el || !box) return;
    // the reader left the newest only by scrolling up from where the thread was put: its own scroll's event can land
    // after the thread grew under it (a font, an image, the pane's height settling), which is not the reader leaving
    const onScroll = () => {
      stick.current = atNewest(box.scrollHeight, box.scrollTop, box.clientHeight) || (stick.current && box.scrollTop >= top.current - 1);
      if (stick.current) { top.current = box.scrollTop; setBehind(false); }
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (stick.current) toEnd(); });
    ro?.observe(el); ro?.observe(box);
    return () => { box.removeEventListener('scroll', onScroll); ro?.disconnect(); };
  }, [swap]); // eslint-disable-line react-hooks/exhaustive-deps
  return { behind, toEnd };
}

/** Whether a scrolling box rests on its newest message: within 24 px of its end. */
export const atNewest = (scrollHeight: number, scrollTop: number, clientHeight: number) => scrollHeight - scrollTop - clientHeight < 24;

/**
 * The thread's messages, oldest first, as a list (T538: the dialog's body and the chat pane both hold it). `line` draws
 * what a Bubble doesn't (the idea chat's events); `itemClass` adds to a message's row (its arrival).
 */
export function ThreadList({ messages, listRef, respond, makes, task, saveConcept, line, itemClass }: {
  messages: Message[]; listRef?: RefObject<HTMLDivElement | null>; respond?: (text: string) => unknown; makes?: (m: Message) => ReactNode; task?: TaskOption; saveConcept?: SaveConcept
  line?: (m: Message) => ReactNode; itemClass?: (m: Message) => string | undefined
}) {
  // the answer that takes a response: the thread's last turn
  const live = messages.filter(isTurn).at(-1);
  return (
    <div ref={listRef} className="flex flex-col gap-md" role="list" aria-label="Messages">
      {messages.map(m => (
        <div key={m.key} role="listitem" className={'flex flex-col' + (itemClass?.(m) ? ' ' + itemClass(m) : '')}>
          {m.from === 'event' ? line?.(m) : <Bubble m={m} respond={m === live && m.from === 'pm' && !m.waiting ? respond : undefined} makes={makes} task={task} saveConcept={saveConcept} />}
        </div>
      ))}
    </div>
  );
}

/**
 * The thread in the dialog's scrolling body, oldest first. It opens scrolled to the newest message and stays there as
 * messages arrive or images load, until the designer scrolls up to read.
 */
export function QuestionThread({ q, respond, makes, makeTask, saveConcept, ...data }: { q: BoardQuestion; respond?: (text: string) => unknown
  /** Save on a Brainstorm's concept draft (T508) */ saveConcept?: SaveConcept
  /** the thread's Make a task (T429, D-T429opt), given the answer's question: a live answer's option asking to make a task
   *  presses it */ makeTask?: (from: string) => void
  /** under each answer (a brainstorm's, T339): its Make an idea and Make a task, and the cards made from it; under each of
   *  the designer's responses, its pick mark (T406 step 2) */ makes?: (m: Message) => ReactNode } & Record<`data-${string}`, unknown>) {
  const messages = messagesOf(q);
  const list = useRef<HTMLDivElement>(null);
  useFollow(list, el => el.closest<HTMLElement>('[data-dialog-scroll]'), messages);
  return (
    <DialogBody className="flex flex-col" aria-label="Thread" {...data}>
      <ThreadList messages={messages} listRef={list} respond={respond} makes={makes} task={taskOptionOf(q, makeTask)} saveConcept={saveConcept} />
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
