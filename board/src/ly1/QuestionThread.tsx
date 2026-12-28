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
import { ArrowDown, ArrowUp, ExternalLink } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { BoardConcept, BoardQuestion, BoardReview, IdeaEvent, OptionPick, SaidElsewhere } from '../../../core/types';
import { knowledgeUrl, project } from '../api';
import { CARD_DELTA, type CardDelta } from '../connection';
import { DialogBody } from '../dialog';
import { Markdown } from '../markdown';
import { settles } from '../../../core/board/options.mjs';
import { turnsOf } from '../../../core/board/unread.mjs';
import { readHeader, splitHeader } from '../../../core/okf.mjs';
import { AnswerOptions, parseOptions, type ActKind, type MakeKind, type OptionActs } from '../options';
import { lastOf } from '../apply.mjs';
import { FromRule, passageOf, type Passage } from '../passage';
import { day } from '../time';
import { modelLabel } from './modelLabel';
import { kindWord } from './pageTitle';
import { ThinkingMark } from './ThinkingMark';
import { fits, ImageField, Thumbs } from './TodoDialog';
import './shape/chat.css';

/** One message in the thread: the designer's (`you`) or the PM's; a PM turn not answered yet is `waiting` (its `text`, when
 *  any, the words streamed so far: T453). `label` names the left side when it isn't the PM (a card chat's "Host"). */
export type Message = { key: string; from: 'you' | 'pm' | 'review' | 'concept' | 'event'; at: string; text: string; images?: string[]; waiting?: boolean; label?: string
  /** something that happened to an idea (T538), drawn by the thread's host (ThreadList's `line`), never as a bubble */ event?: IdeaEvent
  /** what was said in one other place (T1030), drawn by the thread's host too */ said?: SaidElsewhere[]
  /** a waiting turn the asker answers (T899): its question's id, the model on it, and what that was doing when the board was read */ turn?: { id: string; model: string; activity?: string }
  /** the question's Knowledge rule (T874) */ passage?: Passage
  /** a waiting turn whose answerer has asked the PM and waits on the reply (T444) */ asking?: boolean
  /** an answer's question (the thread's first, or the response it answers) */ of?: BoardQuestion
  /** an answer's options picked to make a card (T646) */ picks?: OptionPick[]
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

// New in Features and older brainstorms have no saved choice.
export const ANSWERER = 'Opus';
/** The model that answers a thread; with `turn`, the one that message was asked of (T900: an idea's model can be picked
 *  as it goes, and a turn asked before a pick keeps its own). */
export const answererOf = (q?: BoardQuestion, turn?: BoardQuestion) =>
  turn?.model ? modelLabel({ model: turn.model }) : q?.featurePick ? modelLabel(q.featurePick) : q && !q.brainstorm ? 'Sonnet' : ANSWERER;

/** The thread, oldest first: the question, its answer (or the wait for it), then each response and its answer. */
/** The options picked on answer `id` to make a card (T646), as a message's field. */
const picksOn = (q: BoardQuestion, id: string) => { const picks = q.picks?.filter(p => p.on === id); return picks?.length ? { picks } : {}; };

export function messagesOf(q: BoardQuestion): Message[] {
  const said = turnsOf(q), answering = said.find(t => !t.answer)?.id; // turns are answered in order: the PM is asked for this one
  const turns = said.flatMap((t): Message[] => [
    { key: t.id, from: 'you', at: t.at, text: t.text, ...(t.images?.length ? { images: t.images } : {}), ...(passageOf(t) ? { passage: passageOf(t) } : {}) },
    t.answer ? { key: t.id + '-answer', from: 'pm', ...(t.answer.by === 'board' ? { label: 'The board' } : {}), at: t.answer.at, text: t.answer.text, of: t, ...picksOn(q, t.id) } : { key: t.id + '-waiting', from: 'pm', at: t.at, text: '', waiting: true, ...(q.asking && t.id === answering ? { asking: true } : {}), turn: { id: t.id, model: answererOf(q, t), ...(t.activity ? { activity: t.activity } : {}) } },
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

export const Time = ({ at, className = '' }: { at: string; className?: string }) =>
  at ? <time dateTime={at} title={new Date(at).toLocaleString('en-CA')} className={'type-caption text-[var(--color-text-faint)] ' + className}>{when(at)}</time> : null;

/** A PM answer: its Markdown, and an `Options:` block at its end as the lettered list (T238), what follows the block
 *  after it. `respond` (the thread's last answer, while it takes a response) makes the rows send their letter. */
export function Answer({ text, respond, acts, picks }: { text: string; respond?: (text: string) => unknown; acts?: OptionActs; picks?: OptionPick[] }) {
  const { body, options, after } = parseOptions(text);
  if (!options.length) return <Markdown text={text} />;
  return (
    <div className="space-y-xs">
      {body && <Markdown text={body} />}
      <AnswerOptions options={options} respond={respond} acts={acts} picks={picks} />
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
      {r.answer && <div className={`border-l-2 border-[var(--color-border-default)] pl-sm ${TEXT}`}><Markdown text={r.answer.text} /></div>}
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
  const { header, body } = splitHeader(text);
  return header === null ? { type: '', body: text } : { type: readHeader(header).fields.find(f => f.key === 'type')?.value ?? '', body: body.replace(/^\n+/, '') };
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

/** What the model is doing (T899), as the waiting line says it: "Opus is reading core/asker.mjs", "Opus is writing…". */
export const doingLine = (model: string, activity: string) => `${model} is ${activity}${/\s/.test(activity) ? '' : '…'}`;

// What the socket last said each turn's model is doing, kept while no thread shows it: a chat closed and opened again
// mid-turn has the newest line, not the board's state from before it. Two projects may each have a Q3.
const hearing = (id: string) => `${project()} ${id}`;
const heard = new Map<string, string>();
if (typeof window !== 'undefined') window.addEventListener(CARD_DELTA, e => { const d = (e as CustomEvent<CardDelta>).detail; if (/^Q\d+$/.test(d?.id ?? '')) heard.set(hearing(d.id), d.text); });

/** What the model is doing on `turn` now: the newer of the board's state and what the socket said since ("" for nothing). */
function useActivity(turn?: Message['turn']) {
  const id = turn?.id, known = turn?.activity ?? '', key = id ? hearing(id) : '', was = useRef({ key, known });
  const [now, setNow] = useState(heard.get(key) ?? known);
  useEffect(() => {
    const same = was.current.key === key, news = same && was.current.known !== known;
    was.current = { key, known };
    if (news && key) heard.set(key, known);
    if (news || !same) setNow(heard.get(key) ?? known);
  }, [key, known]);
  useEffect(() => {
    if (!id) return;
    const on = (e: Event) => { const d = (e as CustomEvent<CardDelta>).detail; if (d?.id === id) setNow(d.text); };
    window.addEventListener(CARD_DELTA, on);
    return () => window.removeEventListener(CARD_DELTA, on);
  }, [id]);
  return now;
}

/** A turn with no words yet: the thinking mark and one line, cut to the thread's width, saying what the model is doing
 *  (T899), or who is waited for until its first event. */
export function WaitingLine({ m }: { m: Message }) {
  const doing = useActivity(m.turn);
  const line = m.asking ? 'Asking the PM' : m.turn && doing ? doingLine(m.turn.model, doing) : waitingFor(m.label);
  return <p className="type-body-sm m-0 truncate text-[var(--color-text-muted)]" title={doing && !m.asking ? line : undefined} data-waiting-line><ThinkingMark />{line}</p>;
}

/** Selectable text in a thread (T628): the phone's page turns selection off (Shape.tsx, so a hold on a button selects
 *  nothing); a message's words turn it back on, with iOS's copy menu. `TEXT_MD`: only the Markdown inside (an answer's
 *  option buttons stay unselectable). */
export const TEXT = 'select-text [-webkit-touch-callout:default]';
export const TEXT_MD = '[&_.md]:select-text [&_.md]:[-webkit-touch-callout:default]';

export function Bubble({ m, respond, makes, acts, saveConcept }: { m: Message; respond?: (text: string) => unknown; makes?: (m: Message) => ReactNode; acts?: OptionActs; saveConcept?: SaveConcept }) {
  if (m.from === 'review') return <ReviewLine m={m} />;
  if (m.from === 'concept') return <ConceptLine m={m} save={saveConcept} />;
  if (m.from === 'you') return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-3xs" data-message="you" data-message-id={m.key}>
      {/* the idea chat names both sides (T538); a dialog's thread names only the answerer */}
      {m.label && <span className="type-caption pr-2xs font-medium text-[var(--color-text-muted)]">{m.label}</span>}
      <div className="space-y-xs rounded-[var(--radius-xl)] rounded-br-[var(--radius-xs)] bg-[color-mix(in_srgb,var(--color-primary)_14%,var(--color-surface-elevated))] px-sm py-xs">
        {/* (a response may be a long paste's chip alone, T669: no words) */}
        {m.text && <p className={`type-body m-0 whitespace-pre-wrap text-[var(--color-text-default)] ${TEXT}`}>{m.text}</p>}
        <Thumbs images={m.images} />
        <FromRule of={m} />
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
        ? <WaitingLine m={m} />
        : <div data-streaming={m.waiting || undefined} className={TEXT_MD}><Answer text={m.text} respond={m.waiting ? undefined : respond} acts={acts} picks={m.picks} /></div>}
      {!m.waiting && makes?.(m)}
    </div>
  );
}

/** A thread's Make handlers, by kind: each given the answer's question it's made from, and the option picked (T646). */
export type ThreadMakes = Partial<Record<ActKind, (from: string, option?: string) => void>>;
/** One handler for an answer's Park: and Drop: options, and an old one's Decided: (T858, T1027): the server reads which from the option. None for
 *  Park on an idea `parked` already: the server refuses it, so its option is a plain reply. */
export const settleActs = (settle: (from: string, option: string) => void, parked = false): ThreadMakes => {
  const on = (from: string, option?: string) => { if (option) settle(from, option); };
  return { ...(parked ? {} : { park: on }), drop: on, decided: on };
};
/** The live answer's Makes (T429, D-T429opt; T646: a task, a study or an idea from a picked option), as the thread's own
 *  buttons do them: a brainstorm's makes from its last answer and waits while any card is being written (BrainstormMakes);
 *  a plain question's makes from the thread, each kind waiting while its own is written. A Park or Drop, or an old Decided (T858), is the last answer's in either: its option is
 *  read there. None without a handler. */
export function actsOf(q: BoardQuestion, makes: ThreadMakes = {}): OptionActs | undefined {
  const kinds = (Object.keys(makes) as ActKind[]).filter(k => makes[k]);
  if (!kinds.length) return undefined;
  const last = lastOf(q).id, from = q.brainstorm ? last : q.id;
  const make = Object.fromEntries(kinds.map(k => [k, (option?: string) => makes[k]!(settles(k) ? last : from, option)]));
  const writing: MakeKind | undefined = q.writingTask ? 'task' : q.writing ? 'idea' : q.writingStudy ? 'study' : undefined;
  return { make, ...(writing ? { writing } : {}), ...(q.brainstorm ? { one: true } : {}) };
}

/** Whether a change to the thread brings the newest message into view: when the reader is already at the newest, or
 *  when the newest message is the designer's own (a response just sent); never when an answer arrives while they read
 *  further up. */
export function follows(atNewest: boolean, messages: Message[]) {
  return atNewest || messages.filter(m => !m.waiting).at(-1)?.from === 'you';
}

/** The messages that take a response: the thread's turns, a review (T507), a concept (T508) or an event (T538) aside. */
const isTurn = (m: Message) => m.from === 'you' || m.from === 'pm';

/** How a thread holds its place (T619, as ChatGPT and Claude do): `end` keeps the newest in view (on open, while the
 *  thread settles: images, fonts, the sheet's rise); `pin` keeps the designer's just-sent message at the top while the
 *  answer fills in under it; `free` is wherever the reader left it. Only `end` ever follows the thread's growth, and
 *  never while an answer streams in. */
export type FollowMode = 'end' | 'pin' | 'free';

/** The designer's newest message, when it is the newest one not waiting (a response just sent, its answer to come). */
export const sentKey = (messages: Message[]) => { const m = messages.filter(x => !x.waiting).at(-1); return m?.from === 'you' ? m.key : undefined; };

/** The latest reply: the thread's last PM (or host) turn, waiting or answered. */
export const latestReply = (messages: Message[]) => messages.filter(m => m.from === 'pm').at(-1)?.key;

/** What a change to the thread's messages does (T619). A response the designer just sent (one not `seen` before) goes
 *  to the top; once pinned it stays pinned. An answer or a waiting turn never moves the thread (the view doesn't chase
 *  it) and takes it off the end, so the answer's growth can't drag it down. Anything else (an event, a review) comes
 *  into view only from the end (follows). */
export function onMessages(mode: FollowMode, atEnd: boolean, messages: Message[], seen?: string): { mode: FollowMode; move?: 'pin' | 'end' } {
  const sent = sentKey(messages);
  if (sent && sent !== seen) return { mode: 'pin', move: 'pin' };
  if (mode === 'pin') return { mode };
  const last = messages.at(-1);
  if (last && (last.from === 'pm' || last.waiting)) return { mode: mode === 'end' ? 'free' : mode };
  return follows(atEnd, messages) ? { mode: 'end', move: 'end' } : { mode };
}

/** What the thread growing under the reader does (T619): from the end it goes to the new end, unless an answer is
 *  streaming in; pinned, it puts the sent message back at the top (something above it settled); free, nothing. */
export const onGrow = (mode: FollowMode, streaming: boolean): 'end' | 'pin' | undefined =>
  mode === 'end' ? (streaming ? undefined : 'end') : mode === 'pin' ? 'pin' : undefined;

/** The mode after a scroll the thread didn't make (T619). `set` is where the thread last put itself: a scroll event
 *  still on it is the thread's own (or the thread grew under it: a font, an image), which is not the reader leaving. */
export function afterScroll(mode: FollowMode, top: number, set: number, atEnd: boolean): FollowMode {
  if (mode === 'pin' && Math.abs(top - set) <= 1) return 'pin';
  if (atEnd || (mode === 'end' && top >= set - 1)) return 'end';
  return 'free';
}

/** Where a message pins (T619): the scroll that puts its top at the visible top, and the room under the thread (`pad`,
 *  its bottom padding) that lets it get there when the thread below it is shorter than the box. `max` is the furthest
 *  the box scrolls now, `pad` included. */
export function pinPlace({ top, itemTop, viewTop, max, pad }: { top: number; itemTop: number; viewTop: number; max: number; pad: number }) {
  const to = Math.max(0, Math.round(top + itemTop - viewTop));
  return { to, pad: Math.max(0, Math.ceil(to - (max - pad))) };
}

/** Whether the latest reply's start is above the visible area (T619's "↑ Top of reply" shows). */
export const replyAbove = (replyTop: number, viewTop: number) => replyTop < viewTop - 4;

/** Whether a scrolling box rests on its newest message: within 24 px of its end. */
export const atNewest = (scrollHeight: number, scrollTop: number, clientHeight: number) => scrollHeight - scrollTop - clientHeight < 24;

/** Whatever scrolls a thread (T619): a box (a dialog's body, the idea chat's pane) or, on the phone's idea chat, the
 *  page. `max` is how far it scrolls; `viewTop` is where its visible area starts on the screen. */
export type Scroller = { on: EventTarget; pos: () => number; max: () => number; viewTop: () => number; set: (top: number, smooth: boolean) => void };

/** A scrolling box as a Scroller: its visible area starts inside its top padding. */
export const boxScroller = (box: HTMLElement | null | undefined): Scroller | null => box ? {
  on: box, pos: () => box.scrollTop, max: () => Math.max(0, box.scrollHeight - box.clientHeight),
  viewTop: () => box.getBoundingClientRect().top + (parseFloat(getComputedStyle(box).paddingTop) || 0),
  set: (top, smooth) => { if (smooth && typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: 'smooth' }); else box.scrollTop = top; },
} : null;

/** The keys that scroll a box: one pressed mid-glide is the reader taking over (T619). */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/** Under Reduce Motion every scroll the thread makes is instant (T619). */
const glides = () => !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** A message's row in the list (its label and time with it), by its key. */
const rowOf = (list: HTMLElement | null, key?: string) => {
  if (!list || !key) return null;
  const m = [...list.querySelectorAll<HTMLElement>('[data-message-id]')].find(e => e.dataset.messageId === key);
  return m?.closest<HTMLElement>('[role="listitem"]') ?? m ?? null;
};

/**
 * How a thread scrolls (T230, T538; T619: as ChatGPT and Claude do), for whichever thing scrolls it (a dialog's body, the
 * chat pane's box, the phone's page). It lands on the newest message when it opens and when `swap` changes (another idea,
 * a loaded chat: before the paint, so no scroll is seen), and stays there while the thread settles, until the reader
 * scrolls up. A response the designer sends goes to the top of the view, with room below it (the list's bottom padding)
 * even when the thread is short, and stays there while the answer fills in under it: the view never chases a streaming
 * answer. `behind` says the newest is below the view (`toEnd` goes there); `above` says the latest reply's start is above
 * it (`toReply` puts that start at the top). `lands: false` leaves landing and following the end to the caller (the
 * phone's page, IdeaChat's Frame); `settle` holds the end through a sheet's first moments (its focus, its rise).
 */
export function useFollow(list: RefObject<HTMLElement | null>, scrollerOf: (el: HTMLElement) => Scroller | null, messages: Message[], swap = '', { lands = true, settle = 0 }: { lands?: boolean; settle?: number } = {}) {
  const mode = useRef<FollowMode>('end'), set = useRef(0), moving = useRef(0), pad = useRef(0), seen = useRef<string | undefined>(undefined), pinned = useRef<string | undefined>(undefined), sig = useRef('');
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [behind, setBehind] = useState(false), [above, setAbove] = useState(false);
  const now = useRef(messages); now.current = messages;
  const scroller = () => (list.current ? scrollerOf(list.current) : null);
  const last = messages.at(-1);
  const signature = `${messages.length}|${last?.key}|${last?.waiting}`;
  // the thread puts itself somewhere: a glide's own scroll events are not the reader's until it gets there
  const go = (s: Scroller, top: number, glide = false) => {
    const to = Math.max(0, Math.min(top, s.max()));
    set.current = to;
    if (Math.abs(s.pos() - to) <= 1) return;
    moving.current = glide ? performance.now() + 900 : 0;
    const from = s.pos();
    s.set(to, glide);
    // when the glide's window ends: one something cut off where it began (the phone page's viewport nudge, an instant
    // scroll of its own) is finished at once; one that ended anywhere else was taken by the reader, and is theirs
    clearTimeout(retry.current);
    if (glide) retry.current = setTimeout(() => {
      moving.current = 0;
      const pos = s.pos();
      if (set.current !== to || Math.abs(pos - to) <= 1) return;
      if (mode.current === 'pin' && Math.abs(pos - from) <= 2) s.set(to, false);
      else { mode.current = afterScroll(mode.current, pos, set.current, s.max() - pos < 24); if (mode.current !== 'free') set.current = pos; look(); }
    }, 950);
  };
  // the reader's own hand (a wheel, a touch, a scrolling key) ends a glide's window: what it scrolls is theirs
  const taken = () => { if (moving.current) { moving.current = 0; clearTimeout(retry.current); } };
  // the arrows: something newer below, the latest reply's start above
  const look = () => {
    const s = scroller();
    if (!s) return;
    setBehind(s.max() - s.pos() >= 24);
    const reply = rowOf(list.current, latestReply(now.current));
    setAbove(!!reply && replyAbove(reply.getBoundingClientRect().top, s.viewTop()));
  };
  // the room under the thread that lets the pinned message reach the top; `move` puts it there
  const pin = (move: boolean, glide = false) => {
    const s = scroller(), row = rowOf(list.current, pinned.current), el = list.current;
    if (!s || !row || !el) return;
    const p = pinPlace({ top: s.pos(), itemTop: row.getBoundingClientRect().top, viewTop: s.viewTop(), max: s.max(), pad: pad.current });
    if (p.pad !== pad.current) { pad.current = p.pad; el.style.paddingBottom = p.pad ? `${p.pad}px` : ''; }
    if (move) go(s, p.to, glide);
  };
  const toEnd = (glide = false) => {
    const s = scroller();
    mode.current = 'end';
    if (s) go(s, s.max(), glide);
    setBehind(false);
  };
  const toReply = () => {
    const s = scroller(), row = rowOf(list.current, latestReply(now.current));
    if (!s || !row) return;
    mode.current = 'free';
    go(s, s.pos() + row.getBoundingClientRect().top - s.viewTop(), glides());
  };
  // a line asked for (T1031): it goes to the top, and what lands or grows meanwhile moves nothing
  const toRow = (row: HTMLElement) => {
    const s = scroller();
    if (!s) return;
    mode.current = 'free';
    go(s, s.pos() + row.getBoundingClientRect().top - s.viewTop());
    look();
  };
  const streaming = () => now.current.some(m => m.waiting);

  // open (or another idea, a loaded chat): on the newest, nothing pinned, no room added
  useLayoutEffect(() => {
    mode.current = 'end'; moving.current = 0; pinned.current = undefined; seen.current = sentKey(messages); sig.current = signature;
    if (list.current && pad.current) list.current.style.paddingBottom = '';
    pad.current = 0;
    if (lands) toEnd(); else { const s = scroller(); set.current = s ? s.pos() : 0; }
    look();
  }, [swap]); // eslint-disable-line react-hooks/exhaustive-deps
  // a message comes or an answer lands: onMessages says what the thread does
  useLayoutEffect(() => {
    if (sig.current === signature) return;
    sig.current = signature;
    const s = scroller();
    const d = onMessages(mode.current, !!s && s.max() - s.pos() < 24, messages, seen.current);
    seen.current = sentKey(messages);
    mode.current = d.mode;
    if (d.move === 'pin') { pinned.current = seen.current; pin(true, glides()); }
    else if (d.move === 'end' && lands) toEnd();
    look();
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = list.current, s = el && scroller();
    if (!el || !s) return;
    const until = performance.now() + settle;
    const onScroll = () => {
      const pos = s.pos();
      if (moving.current && performance.now() < moving.current && Math.abs(pos - set.current) > 1) return look();
      moving.current = 0;
      // the sheet's first moments scroll its body too (its focus, its rise): held at the end through them
      if (lands && mode.current === 'end' && performance.now() < until) { toEnd(); return look(); }
      mode.current = afterScroll(mode.current, pos, set.current, s.max() - pos < 24);
      if (mode.current !== 'free') set.current = pos;
      look();
    };
    s.on.addEventListener('scroll', onScroll, { passive: true });
    const keyed = (e: Event) => { if (SCROLL_KEYS.has((e as KeyboardEvent).key) && !(e.target instanceof HTMLElement && e.target.closest('textarea, input, [contenteditable]'))) taken(); };
    s.on.addEventListener('wheel', taken, { passive: true }); s.on.addEventListener('touchstart', taken, { passive: true }); s.on.addEventListener('keydown', keyed);
    // the thread growing (an answer streaming in, an image loading) or the box resizing
    const grew = () => {
      const g = onGrow(mode.current, streaming());
      if (g === 'end' && lands) toEnd();
      else pin(g === 'pin' && !(moving.current && performance.now() < moving.current));
      look();
    };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(grew);
    ro?.observe(el); if (s.on instanceof HTMLElement) ro?.observe(s.on);
    const late = settle ? setTimeout(() => { if (lands && mode.current === 'end') toEnd(); }, settle + 50) : undefined;
    return () => { s.on.removeEventListener('scroll', onScroll); s.on.removeEventListener('wheel', taken); s.on.removeEventListener('touchstart', taken); s.on.removeEventListener('keydown', keyed); ro?.disconnect(); clearTimeout(late); clearTimeout(retry.current); };
  }, [swap]); // eslint-disable-line react-hooks/exhaustive-deps
  /** whether the caller's own following (the phone's page) holds off: pinned, read up, or an answer streaming */
  const held = () => mode.current !== 'end' || streaming();
  return { behind, above, toEnd: () => toEnd(glides()), toReply, toRow, held };
}

/** The buttons of an idea's answers in its chat: a study's, a build guide's (T1030). */
const ANSWERS = '[data-chat-scroll] .study-acts :is(button, a)';
/** The thread's arrows (T619), over its foot: "↑ Top of reply" while the latest reply's start is above the view,
 *  beside "Newest ↓" while something newer is below (`newest: false` leaves that one out: the phone's idea chat). In a
 *  dialog's body they ride a sticky dock at the box's foot (`dock`); the idea chat's pane places them itself. */
export function Jumps({ behind, above, toEnd, toReply, newest = true, dock = false }: { behind: boolean; above: boolean; toEnd: () => void; toReply: () => void; newest?: boolean; dock?: boolean }) {
  const down = newest && behind, shown = above || down;
  // gone while an answer's button is under it (T1030)
  const pill = useRef<HTMLDivElement>(null), [over, setOver] = useState(false);
  useLayoutEffect(() => {
    if (!shown) return;
    const look = () => {
      const r = pill.current?.getBoundingClientRect();
      setOver(!!r && Array.from(document.querySelectorAll(ANSWERS), b => b.getBoundingClientRect()).some(b => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top));
    };
    look();
    window.addEventListener('scroll', look, { passive: true, capture: true }); window.addEventListener('resize', look);
    return () => { window.removeEventListener('scroll', look, { capture: true }); window.removeEventListener('resize', look); };
  }, [shown, above, down]);
  const jumps = shown && (
    <div ref={pill} className="chat-jumps" data-chat-jumps data-over={over || undefined}>
      {above && <button type="button" className="chat-jump" data-chat-top-of-reply onClick={toReply}><ArrowUp size={12} aria-hidden /> Top of reply</button>}
      {down && <button type="button" className="chat-jump" data-chat-newest onClick={toEnd}>Newest <ArrowDown size={12} aria-hidden /></button>}
    </div>
  );
  return dock ? <div className="chat-dock" data-chat-dock>{jumps}</div> : jumps || null;
}

/**
 * The thread's messages, oldest first, as a list (T538: the dialog's body and the chat pane both hold it). `line` draws
 * what a Bubble doesn't (the idea chat's events); `itemClass` adds to a message's row (its arrival).
 */
export function ThreadList({ messages, listRef, respond, makes, acts, saveConcept, line, itemClass }: {
  messages: Message[]; listRef?: RefObject<HTMLDivElement | null>; respond?: (text: string) => unknown; makes?: (m: Message) => ReactNode; acts?: OptionActs; saveConcept?: SaveConcept
  line?: (m: Message) => ReactNode; itemClass?: (m: Message) => string | undefined
}) {
  // the answer that takes a response: the thread's last turn
  const live = messages.filter(isTurn).at(-1);
  return (
    <div ref={listRef} className="flex flex-col gap-md" role="list" aria-label="Messages">
      {messages.map(m => (
        <div key={m.key} role="listitem" className={'flex flex-col' + (itemClass?.(m) ? ' ' + itemClass(m) : '')}>
          {m.from === 'event' ? line?.(m) : <Bubble m={m} respond={m === live && m.from === 'pm' && !m.waiting ? respond : undefined} makes={makes} acts={acts} saveConcept={saveConcept} />}
        </div>
      ))}
    </div>
  );
}

/**
 * The thread in the dialog's scrolling body, oldest first. It opens scrolled to the newest message and stays there as
 * images load, until the designer scrolls up to read; a response sent goes to the top with its answer filling in under
 * it (T619), and the arrows (Jumps) sit at the body's foot.
 */
export function QuestionThread({ q, respond, makes, make, saveConcept, ...data }: { q: BoardQuestion; respond?: (text: string) => unknown
  /** Save on a Brainstorm's concept draft (T508) */ saveConcept?: SaveConcept
  /** the thread's Makes (T429, D-T429opt; T646), given the answer's question and the option picked: a live answer's option
   *  that makes a card presses its kind's */ make?: ThreadMakes
  /** under each answer (a brainstorm's, T339): its Make an idea and Make a task, and the cards made from it; under each of
   *  the designer's responses, its pick mark (T406 step 2) */ makes?: (m: Message) => ReactNode } & Record<`data-${string}`, unknown>) {
  const messages = messagesOf(q);
  const list = useRef<HTMLDivElement>(null);
  const follow = useFollow(list, el => boxScroller(el.closest<HTMLElement>('[data-dialog-scroll]')), messages);
  return (
    <DialogBody className="flex flex-col" aria-label="Thread" {...data}>
      <ThreadList messages={messages} listRef={list} respond={respond} makes={makes} acts={actsOf(q, make)} saveConcept={saveConcept} />
      <Jumps {...follow} dock />
    </DialogBody>
  );
}

/** A response's chips (T669: long pastes kept as files) and their setter, for sendResponse. */
export type Chips = { images: string[]; setImages: (f: (im: string[]) => string[]) => void };
/** Send's work, apart from the box (tested): the trimmed text goes to the PM, the box empties and goes off until the
 *  board shows the response waiting (no second send slips through before then); a response the network lost turns the
 *  box back on and comes back into it, unless something new was typed (T173). With `chips` (T669), they go with it
 *  (alone, when no words were typed), leave with the words, and come back with them, unless new ones were added. */
export function sendResponse(text: string, respond: (text: string, images?: string[]) => Promise<boolean>, setText: (f: (t: string) => string) => void, setSending: (on: boolean) => void = () => {}, chips?: Chips) {
  const images = chips?.images ?? [];
  if ((!text.trim() && !images.length) || !fits(text)) return false;
  setSending(true);
  void (images.length ? respond(text.trim(), images) : respond(text.trim())).then(went => {
    if (went) return;
    setSending(false); setText(t => t || text);
    chips?.setImages(im => (im.length ? im : images));
  });
  setText(() => '');
  chips?.setImages(() => []);
  return true;
}

/**
 * A chat's message box (T1095), a new idea's and every ResponseInput's: levain's ChatInput inside the one box ImageField
 * draws (chat.css .chat-box). Its pictures and long pastes are over the words; under them, one row: a + (Add image),
 * `tools` (an idea's model) and send. ChatInput has no place for controls in its row, so its parts are placed in the
 * box's grid (a design-system gap). `off`: nothing can be typed, and the + goes. `busy`, or an `error`: the arrow is greyed
 * and Enter sends nothing, though typing goes on (T742). `alone`: pictures can go with no words: ChatInput turns its own
 * arrow off while its field is empty (another gap), so one of ours stands in its place, and Enter sends too.
 */
export function ChatBox({ id, boxRef, label, text, setText, placeholder, error, off, busy, onBusy, images, onImages, holds, alone = false, tools, send }: {
  id: string; boxRef?: RefObject<HTMLTextAreaElement | null>; label: string; text: string; setText: (t: string) => void; placeholder: string; error?: string
  off: boolean; busy: boolean; onBusy: (busy: boolean) => void; images: string[]; onImages: (images: string[]) => void; holds: string; alone?: boolean; tools?: ReactNode; send: () => void
}) {
  const chipsOnly = alone && !off && !text.trim() && images.length > 0;
  return (
    <ImageField images={images} onImages={onImages} onBusy={onBusy} holds={holds} off={off} box={<>
      <ChatInput ref={boxRef} id={id} className="chat-box-input" aria-label={label} submitLabel="Send" data-reply-box placeholder={placeholder}
        value={text} onChange={e => setText(e.target.value)} disabled={off} submitDisabled={busy || !!error} onSubmit={send} error={error}
        onKeyDown={e => { if (chipsOnly && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      {tools && <div className="chat-box-tools">{tools}</div>}
      {chipsOnly && <Button size="xs" variant="primary" iconOnly Icon={ArrowUp} aria-label="Send" className="chat-box-send" disabled={busy} onClick={send} data-send-chips />}
    </>} />
  );
}

/**
 * A chat's response box (T669, T680): the message box, whose Send sends the typed words with the pictures and long
 * pastes, or those alone. None is queued for when an upload lands (T742). A pasted image is the box's only while focus is
 * in it (`data-paste-focused`), so another field on the page never takes it too.
 */
export function ResponseInput({ id, boxRef, text, setText, placeholder, off, holdSend, respond, setSending, kept, tools }: {
  id: string; boxRef?: RefObject<HTMLTextAreaElement | null>; text: string; setText: (t: string) => void; placeholder: string; off: boolean
  /** nothing can be sent just now, though typing goes on (T900: a model's pick on its way) */ holdSend?: boolean
  respond: (text: string, images?: string[]) => Promise<boolean>; setSending: (on: boolean) => void
  /** the images kept with the words by the caller (T868: an idea's draft); without it they're the box's own. `stored`: the
   *  draft as it's kept now, for a send that fails after this box has gone: more may have been typed in another since */
  kept?: { images: string[]; setImages: (images: string[]) => void; stored: () => { text: string; images: string[] } }
  /** left of Send, and there while the box is off too (T900: an idea's model picker) */
  tools?: ReactNode
}) {
  const own = useState<string[]>([]);
  const images = kept ? kept.images : own[0], setImagesNow = kept ? kept.setImages : own[1];
  const [uploading, setBusy] = useState(false), busy = uploading || !!holdSend;
  const now = useRef(text), shown = useRef(images);
  now.current = text; shown.current = images;
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const latest = () => (gone.current && kept ? kept.stored() : { text: now.current, images: shown.current });
  const setImages = (f: (im: string[]) => string[]) => setImagesNow(f(latest().images));
  const send = () => { if (!off && !busy) sendResponse(text, respond, f => setText(f(latest().text)), setSending, { images, setImages }); };
  return (
    <div data-response-input data-paste-focused>
      <ChatBox id={id} boxRef={boxRef} label="Response" text={text} setText={setText} placeholder={placeholder} off={off} busy={busy} onBusy={setBusy}
        images={images} onImages={setImagesNow} holds="A response" alone tools={tools} send={send}
        error={fits(text) ? undefined : `This response is ${text.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
    </div>
  );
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
export function ReplyBox({ id, respond, waiting, writing, turns = 0 }: { id: string; respond: (text: string, images?: string[]) => Promise<boolean>; waiting?: boolean; writing?: 'idea' | 'task' | 'study'; turns?: number }) {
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
    <ResponseInput boxRef={box} id={'respond-to-' + id} text={text} setText={setText} off={off} respond={respond} setSending={setSending}
      placeholder={waiting || sending ? 'Waiting for the PM…' : writing ? `Writing the ${kindWord(writing)}…` : 'Respond to the PM'} />
  );
}
