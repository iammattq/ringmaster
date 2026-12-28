// The idea's chat (T538, T506 step two): the picked idea's whole conversation, Idea view's second panel (T866). Its head
// is the idea's line, its title, Done on an Active one (T1027), "This idea" (IdeaSide.tsx's panel) and a "…" menu: the Fable review and
// Summarize to doc, a study's makes, and Park and Drop (Done, on a Parked one).
// The thread is plain text (T868, levain's Transcript), with the idea's events between the messages as boxed lines that
// open what they name; an idea with a summary opens on it, the messages it covers folded (T870); under it one reply box, its words and images kept for each idea. A task or a study is made from the options
// the agent offers. A Parked or a Done idea has its line and Pick up over its box: writing in it brings it back (T1027). A
// dropped one is read only, with one bar in the box's place (a study's on a study's, T541). New is the same pane with no idea yet: its first message starts one.
//
// Desktop: the thread scrolls inside the pane, the head and the composer fixed (the recorded exception to D242); it
// lands on its newest message (its summary, when folded) and follows it only from the bottom ("Newest ↓" otherwise). T619: a message sent goes to
// the top of the pane (the page on the phone) and its answer fills in under it, never chased; "↑ Top of reply" brings
// the answer's start back (useFollow and Jumps, QuestionThread's).
// Phone: the page scrolls (D242 holds); the composer is pinned to the screen's bottom, above the home indicator and the
// keyboard, and travels with its column as the strip is swiped (a transform from the column's place, on the strip's
// scroll); the + is hidden while Chat is the column in view. levain's ColumnStrip has no hook for a column's place
// during a swipe (a design-system gap): the strip's own scroll events are read here.
import './chat.css';
import { Button, Popover, Prose, TextInput, Transcript, TranscriptItem, TranscriptMessage } from '@levain/ui-react';
import { Ellipsis } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { BoardQuestion, BoardReview, ChatModel, Idea, IdeaEvent, IdeaOpen, SaidElsewhere } from '../../../../core/types';
import { droppedSaid, wasDropped } from '../../../../core/board/drop-words.mjs';
import { looksOf, TITLE_MAX } from '../../../../core/board/idea-extras.mjs';
import { actionOf } from '../../../../core/board/options.mjs';
import { draftKey } from '../../../../core/board/reload.mjs';
import { lastOf } from '../../apply.mjs';
import { watchKeyboard } from '../../dialog';
import { MarkdownBlocks } from '../../markdown';
import { AnswerOptions, parseOptions, type OptionActs } from '../../options';
import { FromRule } from '../../passage';
import { day } from '../../time';
import { useDraft } from '../../update';
import { modelLabel } from '../modelLabel';
import { studyText } from '../AddMenu';
import { kindWord } from '../pageTitle';
import { jobRows, type JobRow } from '../QuestionActions';
import { actsOf, ANSWERER, answererOf, atNewest, boxScroller, Bubble, ChatBox, Jumps, messagesOf, ResponseInput, settleActs, Time, useFollow, WaitingLine, type Message, type SaveConcept, type Scroller } from '../QuestionThread';
import { StatusIcon } from '../status';
import { ThinkingMark } from '../ThinkingMark';
import { fits, Thumbs } from '../TodoDialog';
import { dropAskThere, toPrototype } from './arriving';
import { pickedIdea, useShapeContext, type Started } from './context';
import { DropConfirm, DropState, type DropTarget } from './DropConfirm';
import { showPlace, useJumps, useKeeping, opensAt, useOpenAt, type Place } from './Highlights';
import { useReadWhileShown } from '../useReadWhileShown';
import { unreadOf } from './IdeasList';
import { ModelMenu, ModelPicker, picksModel } from './ModelPicker';
import { cut } from './IdeaChip';
import { ideaNumber, studyLine, studyOf } from './PrototypeCard';
import { closeSide, SideButtons, SideLine, useSide } from './SideThread';
import { BuildGuide } from './BuildGuide';
import { Said, useSaid } from './Said';
import { AnswerList, StudyAnswer, studyRows } from './StudyAnswers';
import { canJoin, JoinLine, JoinPicker } from './JoinPicker';
import { Ended, isLive, Making, newestEnded, standsAt } from './Making';
import { ABOUT, TrackOpenContext } from './Track';
import { closes } from '../../windows';

export type ChatLine = { at: string; who: 'you' | 'model' | 'event'; text: string; event?: IdeaEvent };

/** An idea's chat lines: its Brainstorm's turns (the question, each response, each answer) and its events, by time; a
 *  note's own words; a study's title. (T535's plain list; the pane draws paneMessages.) */
export function chatLines(i: Idea, questions: BoardQuestion[]): ChatLine[] {
  const q = threadOf(i, questions);
  const turns = q ? [q, ...(q.thread ?? [])].flatMap(t => [
    { at: t.at, who: 'you' as const, text: t.text },
    ...(t.answer ? [{ at: t.answer.at, who: 'model' as const, text: t.answer.text }] : []),
  ]) : [{ at: i.at, who: 'you' as const, text: i.title }];
  const events = i.events.map(e => ({ at: e.at, who: 'event' as const, text: e.text, event: e }));
  // a stable sort: a turn before an event of the same moment. A turn with no time (an old record) keeps its place in
  // the chat: it sorts as the turn before it does; an event with none leads, as the idea's events already have it
  let last = '';
  const timed = [...turns.map(l => ({ l, key: (last = l.at || last) })), ...events.map(l => ({ l, key: l.at ?? '' }))];
  return timed.map((x, n) => ({ ...x, n })).sort((a, b) => a.key.localeCompare(b.key) || a.n - b.n).map(x => x.l);
}

export { answererOf }; // for IdeaSide

/** The thread an idea's chat is: a Brainstorm's, or a question's the designer asked (T639); a note and a study have none. */
export const threadOf = (i: Idea, questions: BoardQuestion[]) =>
  i.from === 'brainstorm' || i.from === 'question' ? questions.find(x => x.id === i.id) : undefined;

/** Whether a thread makes no card until a response opens it again (T858): archived or closed, or a question already made
 *  into one. */
export const isShut = (q: BoardQuestion) => !!q.archived || !!q.closed || (!q.brainstorm && !!(q.task ?? q.study ?? q.idea));

/** Whether an idea is a plain To do note (T858): no thread yet, but a reply box, whose first message picks it up. A note
 *  an idea made is that idea's card, so it has none. */
export const isNote = (i: Idea) => i.from === 'todo' && i.state === 'parked' && !i.of;

/** What a review's event says once it's back: the event's words, and what stopped it when something did. */
const reviewEnd = (r: BoardReview) => (r.answer?.stopped === 'cap' ? ` · stopped at its $${Number.isInteger(r.cap) ? r.cap : r.cap.toFixed(2)} cap` : r.answer?.stopped === 'time' ? ' · stopped at its time limit' : '');

/**
 * The pane's thread, oldest first: the Brainstorm's messages as QuestionThread has them (both sides named: "You"
 * and the thread's model), with the idea's events placed among them by time (an event after the turn of the same moment; a turn still
 * waiting stays last). Nothing is said twice: a review that is back and a concept that is saved are their event (Open
 * shows them); a review still running, one that never came back, and a concept draft not saved yet stay as
 * QuestionThread draws them, and their "started" events are left out. An idea with no Brainstorm (a note, a study) is
 * its title and its events.
 */
export function paneMessages(i: Idea, q?: BoardQuestion): Message[] {
  const opens = (kind: IdeaOpen['kind'], id: string) => i.events.some(e => e.open?.kind === kind && e.open.id === id);
  const turns: Message[] = q
    ? messagesOf(q)
      .filter(m => (m.review ? !(m.review.answer && opens('review', m.review.id)) : m.concept ? !((m.concept.save?.saved || m.concept.save?.branch) && opens('concept', m.concept.id)) : true))
      .map(m => (m.from === 'you' ? { ...m, label: 'You' } : m.from === 'pm' ? { ...m, label: m.label ?? m.turn?.model ?? answererOf(q, m.of) } : m))
    : [{ key: i.id, from: 'you', at: i.at, text: i.title, label: 'You' }];
  const reviews = new Map((q?.reviews ?? []).map(r => [r.id, r]));
  // an event's key: its time and words, and a count when the same words come again at the same moment (T558)
  const seen = new Map<string, number>();
  const keyOf = (e: IdeaEvent) => { const k = `event-${e.at}-${e.text}`, n = seen.get(k) ?? 0; seen.set(k, n + 1); return n ? `${k}#${n + 1}` : k; };
  // what the bar in the composer's place says ("Parked: …", "Dropped: …") is said there, not again as the thread's last
  // event (T558). A parked study's line is its own (studyLine: "Study: …"), so its events stay
  const rest = i.from === 'study' && i.state === 'parked' ? undefined : restLine(i)?.text, said = rest ? i.events.findLastIndex(e => e.text === rest) : -1;
  const events = i.events.flatMap((e, n): Message[] => {
    if (n === said) return [];
    const r = e.open?.kind === 'review' ? reviews.get(e.open.id) : undefined;
    // a review this board knows: only its last event, and only once it's back (its running line is the thread's)
    if (r && (!r.answer || i.events.findLastIndex(x => x.open?.kind === 'review' && x.open.id === r.id) !== n)) return [];
    return [{ key: keyOf(e), from: 'event', at: e.at, text: e.text + (r ? reviewEnd(r) : ''), event: e }];
  });
  // the lines side threads brought back (T872), where they came back
  const brought = (q?.sides ?? []).flatMap((s): Message[] => (s.back ? [{ key: SIDE + s.id, from: 'event', at: s.back.at, text: s.back.text }] : []));
  // what discovery workers made here (T1042), where it ended
  const made = (q?.work ?? []).flatMap((r): Message[] => (isLive(r) ? [] : [{ key: MADE + r.id, from: 'event', at: r.endedAt ?? r.at, text: `${standsAt(r)}: ${r.title}` }]));
  return [...events, ...brought, ...made].reduce((l, e) => {
    // an event with no time leads, in its own order, as chatLines has it (T549, T573)
    if (Number.isNaN(Date.parse(e.at))) {
      const lead = l.findIndex(m => !(m.from === 'event' && Number.isNaN(Date.parse(m.at))));
      const k = lead < 0 ? l.length : lead;
      return [...l.slice(0, k), e, ...l.slice(k)];
    }
    const at = l.findIndex(m => !m.waiting && Date.parse(m.at) > Date.parse(e.at));
    // none later: at the end, before the turns still waiting
    const end = l.length - [...l].reverse().findIndex(m => !m.waiting);
    const k = at < 0 ? (end > l.length ? 0 : end) : at;
    return [...l.slice(0, k), e, ...l.slice(k)];
  }, turns);
}

/** `messages` with what was said about the idea elsewhere (T1030) among them by time, each run in one place one row, and
 *  without the events that say the same words cut short. */
export function withSaid(messages: Message[], rows: SaidElsewhere[]): Message[] {
  if (!rows.length) return messages;
  const items = new Set(rows.flatMap(r => (r.place === 'study' ? [r.look ?? ''] : [r.id])).filter(Boolean));
  // a Refine's event is its verdict's, the study's row the same words sent in the same moment
  const twice = (e?: IdeaEvent) => !!e?.item && (items.has(e.item) || rows.some(r => r.place === 'study' && `study:${r.id}` === e.item && Math.abs(Date.parse(r.at) - Date.parse(e.at)) < 5000));
  const out: Message[] = [];
  let n = 0;
  const upTo = (t: number) => {
    for (; n < rows.length && !(Date.parse(rows[n]!.at) >= t); n++) {
      const r = rows[n]!, last = out.at(-1);
      if (last?.said && last.said[0]!.place === r.place && last.said[0]!.id === r.id) out[out.length - 1] = { ...last, said: [...last.said, r] };
      else out.push({ key: `said-${r.place}-${r.id}-${r.at}`, from: 'event', at: r.at, text: r.text, said: [r] });
    }
  };
  for (const m of messages) {
    if (twice(m.event)) continue;
    const t = Date.parse(m.at);
    if (m.waiting) upTo(Infinity); else if (!Number.isNaN(t)) upTo(t);
    out.push(m);
  }
  upTo(Infinity);
  return out;
}

/** The key of a brought-back line's message, before its side thread's ID. */
const SIDE = 'side-';
/** The key of what a discovery worker made, before its run's ID. */
const MADE = 'made-';

/** A draft's key in the browser: one for each idea, one for a new idea's first message. */
export const draftId = (idea?: string) => 'idea-chat-' + (idea ?? 'new');

/** What stands over the composer on a Parked or a Done idea, or in its place on one that takes no response: how it is put
 *  away, with its reason if it has one (T1027 asks for none), what still goes on under it, and Pick up. */
export function restLine(i: Idea): { text: string; pickUp?: true; still?: string } | null {
  const why = i.reason ? `: ${i.reason}` : '', still = i.still ? { still: i.still } : {};
  // a To do note an idea made (T661) is that idea's card: no Park or Pick up of its own (its row has Start and Drop)
  if (i.state === 'parked' && i.of) return { text: `Parked${why} · a card of ${i.of}` };
  if (i.state === 'parked') return { text: `Parked${why}`, pickUp: true, ...still };
  // one in the closed line isn't put away: a question nothing was made from takes a message like any other
  if (i.state !== 'done' || i.aside) return null;
  if (i.dropped) return { text: `Dropped${why}`, ...still };
  return { text: i.release ? `Shipped in ${i.release}` : `Done${why}`, pickUp: true, ...still };
}

/**
 * An event in the thread: one line in a box with a dashed edge, Open at its right when it names something. One that
 * waits on the designer has a solid edge in the board's amber and the `you` glyph before its words (D-amber: the edge
 * and the glyph, never a fill; the words stay the text's colour).
 */
function EventLine({ m, open }: { m: Message; open: (t: IdeaOpen, plain?: boolean) => void }) {
  const e = m.event!;
  // Open only where there is something to open (a release already shipped has nothing), and opened plainly (T539)
  const { opens } = useContext(TrackOpenContext);
  return (
    <div className="chat-event type-body-sm" data-message="event" data-you={e.you || undefined}>
      <span className="chat-event-text">{e.you && <StatusIcon status="you" decorative />}{m.text}</span>
      {e.open && opens(e.open) && <button type="button" className="text-action chat-open" aria-label={`Open: ${m.text}`} onClick={() => open(e.open!, true)}>Open</button>}
    </div>
  );
}

/** The look or decide the idea's badge counts (T982), over the reply box: in view wherever the chat is scrolled, folded or
 *  not. A prototype's look goes to its card, which gives its verdict; any other opens where it is answered. Gone once
 *  Your work has nothing to open for it (it was just answered). */
export function NeedsYou({ idea, open }: { idea: Idea; open: (t: IdeaOpen, plain?: boolean) => void }) {
  const { opens } = useContext(TrackOpenContext);
  const n = idea.you && idea.needs;
  if (!n || !opens({ kind: n.kind, id: n.id })) return null;
  const card = looksOf(idea).includes(n.id), lead = idea.prototype?.look === n.id, word = n.kind === 'look' ? 'Look' : 'Decide';
  return (
    <section className="chat-needs" data-needs-you={n.kind} aria-label={`${word} needs you`}>
      <StatusIcon status="you" decorative />
      <p className="type-body-sm m-0 min-w-0 flex-1"><strong>{word} needs you</strong><span className="chat-needs-title">{n.title}</span></p>
      <Button size="sm" variant="outline" onClick={() => (card ? toPrototype(idea.id, lead ? undefined : n.id) : open({ kind: n.kind, id: n.id }, true))}>{card ? 'Go to its card' : `Open the ${n.kind}`}</Button>
    </section>
  );
}

/** The messages that arrived while this idea was in view (not the ones it opened with): they fade in as the board's
 *  content does. Returns the class for a message's row. */
function useArrivals(swap: string, messages: Message[]) {
  const seen = useRef<{ swap: string; at: Map<string, number> } | null>(null);
  const now = Date.now();
  if (!seen.current || seen.current.swap !== swap) seen.current = { swap, at: new Map(messages.map(m => [m.key, 0])) };
  const at = seen.current.at;
  for (const m of messages) if (!at.has(m.key)) at.set(m.key, m.said ? 0 : now); // (what was said elsewhere is read after the chat opens)
  return (m: Message) => (now - (at.get(m.key) ?? 0) < 1000 ? 'chat-fresh' : undefined);
}

/** What a screen reader is told once a reply has ended (T868): "Opus has replied", from the moment a turn that was waiting
 *  is answered until the next send (`hush`). An idea opened on an answer already there says nothing. */
function useReplied(messages: Message[]): [string, () => void] {
  const [said, setSaid] = useState('');
  const last = messages.filter(m => m.from === 'pm').at(-1), waited = useRef(!!last?.waiting);
  useEffect(() => {
    if (last?.waiting) setSaid('');
    else if (waited.current && last) setSaid(`${last.label ?? 'PM'} has replied`);
    waited.current = !!last?.waiting;
  }, [last?.key, last?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  return [said, () => setSaid('')];
}

/** Where what the designer asked for is (T1031): a link to that idea's chat, or to the one it was joined to since. A link a
 *  browser can copy or open apart; none once the idea is gone. */
export function FoundLink({ id }: { id: string }) {
  const { state, pickIdea } = useShapeContext(), to = pickedIdea(id, state.ideas ?? [], state.joined);
  if (!to) return null;
  return (
    <p className="chat-found">
      <a href={`?idea=${encodeURIComponent(to.id)}`} data-found={to.id} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); pickIdea(to.id, true); }}>
        Open “{to.name ?? to.title}”
      </a>
    </p>
  );
}

/** An answer in the transcript: its Markdown as Prose's own elements, an `Options:` block at its end as the lettered
 *  list (T238, QuestionThread's Answer in a dialog). */
function Reply({ m, respond, acts, hold, guide }: { m: Message; respond?: (text: string) => unknown; acts?: OptionActs; hold?: boolean; /** the build guide of turn `on` (T1030) */ guide?: (on: string) => ReactNode }) {
  const at = m.of?.answer?.guide;
  // a build guide is its own card where it stands in the answer, the words before and after it as any answer's
  if (at && guide) {
    const lead = m.text.slice(0, at.from).trim(), tail = at.to === undefined ? '' : m.text.slice(at.to).trim();
    return <>{lead && <MarkdownBlocks text={lead} prose />}{guide(m.of!.id)}{tail && <Reply m={{ ...m, text: tail, of: undefined }} respond={respond} acts={acts} hold={hold} />}</>;
  }
  const { body, options, after } = parseOptions(m.text);
  if (!options.length) return <MarkdownBlocks text={m.text} prose />;
  return (
    <>
      {body && <MarkdownBlocks text={body} prose />}
      <div className="not-prose chat-options" inert={hold}><AnswerOptions options={options} respond={respond} acts={acts} picks={m.picks} /></div>
      {after && <MarkdownBlocks text={after} prose />}
    </>
  );
}

/**
 * The conversation as plain text (T868): levain's Transcript, each turn under a line saying who and when, no bubbles; a
 * review, a concept draft and the idea's events between them. A turn still waiting is a message once it has words, and
 * one line until then. Each row's wrapper carries what the scroll rules find it by (useFollow) and its arrival.
 */
function Conversation({ listRef, id, label, messages, itemClass, respond, hold, acts, kept, saveConcept, line, guide }: {
  guide?: (on: string) => ReactNode
  listRef: RefObject<HTMLDivElement | null>; id: string; label: string; messages: Message[]; itemClass?: (m: Message) => string | undefined
  respond?: (text: string) => unknown; /** its options can't be pressed just now */ hold?: boolean; acts?: OptionActs; /** a message's kept lines (T870) */ kept?: (m: Message) => ReactNode; saveConcept?: SaveConcept; line?: (m: Message) => ReactNode
}) {
  // the answer that takes a response: the thread's last turn
  const live = messages.filter(m => m.from === 'you' || m.from === 'pm').at(-1);
  return (
    <div ref={listRef} className="chat-transcript">
      <Transcript label={label}>
        {messages.map(m => {
          const fresh = itemClass?.(m);
          if (m.from === 'event') return <div key={m.key} className={fresh}><TranscriptItem>{line?.(m)}</TranscriptItem></div>;
          if (m.from === 'review' || m.from === 'concept') return <div key={m.key} className={fresh}><TranscriptItem><Bubble m={m} saveConcept={saveConcept} /></TranscriptItem></div>;
          const own = m.from === 'you';
          return (
            <div key={m.key} className={fresh} data-message={m.from} data-message-id={m.key} data-thread-waiting={m.waiting || undefined}>
              {m.waiting && !m.text
                ? <WaitingLine m={m} />
                : <TranscriptMessage id={`chat-${id}-${m.key}`} own={own} speaker={m.label ?? 'PM'} time={m.waiting ? undefined : <Time at={m.at} />}>
                    {own ? <>
                      {/* (a response may be a long paste's chip alone, T669: no words) */}
                      {m.text && <p className="whitespace-pre-wrap">{m.text}</p>}
                      {!!m.images?.length && <div className="not-prose"><Thumbs images={m.images} /></div>}
                      <FromRule of={m} />
                    </> : <><Reply m={m} respond={m === live && !m.waiting ? respond : undefined} acts={acts} hold={hold} guide={guide} />{m.of?.answer?.found && <FoundLink id={m.of.answer.found} />}</>}
                  </TranscriptMessage>}
              {!m.waiting && kept?.(m)}
            </div>
          );
        })}
      </Transcript>
    </div>
  );
}

/** Where an idea you come back to is folded (T870): the last message its summary covers, or null to open whole (no
 *  summary). An answer not read yet stays in sight with the message it answers, though the summary covers it too. */
export function foldedAt(idea: Idea, messages: Message[], unread: boolean): string | null {
  const upTo = Date.parse(idea.summary?.upTo ?? '');
  const covered = messages.findLastIndex(m => !m.waiting && Date.parse(m.at) <= upTo) + 1;
  const n = unread ? Math.min(covered, Math.max(0, messages.findLastIndex(m => m.from === 'you'))) : covered;
  return messages[n - 1]?.key ?? null;
}

/** What stands for the older messages of an idea you come back to (T870): its summary, what was decided, and the way to
 *  the whole chat. `more`: there are newer ones under it. */
function Fold({ summary, older, more, open }: { summary: NonNullable<Idea['summary']>; older: Message[]; more: boolean; open: () => void }) {
  const turns = older.filter(m => m.from === 'you' || m.from === 'pm'), n = turns.length;
  return (
    <section className="chat-fold" data-chat-fold aria-label="Summary">
      <Prose size="sm">
        <MarkdownBlocks text={summary.text} prose />
        {summary.decisions.length > 0 && <>
          <p><strong>Decided</strong></p>
          <ul>{summary.decisions.map((d, i) => <li key={i}>{d.what}</li>)}</ul>
        </>}
      </Prose>
      <div className="chat-fold-foot">
        <p className="type-caption m-0 text-[var(--color-text-muted)]">{n} {n === 1 ? 'message' : 'messages'} {more ? 'before this' : 'so far'}, the last on {day(turns.at(-1)?.at ?? summary.upTo)}</p>
        <Button size="sm" variant="ghost" onClick={open} data-chat-unfold>Show the whole chat</Button>
      </div>
    </section>
  );
}

/** The pane's head: a caption line over the title (two lines at most), an action at the right. */
function Head({ label, title, action }: { label?: string; title: string; action?: ReactNode }) {
  return (
    <>
      <div className="min-w-0 flex-1">
        {label && <p className="type-caption m-0 text-[var(--color-text-muted)]" data-chat-label>{label}</p>}
        <h3 className="chat-title" data-chat-title>{title}</h3>
      </div>
      {action}
    </>
  );
}

/**
 * The phone's landing rule: where the page goes so the pane's end (its newest message) sits at the screen's foot, or
 * null to stay. Following (`land` false) only ever moves down; a landing (an idea just come into view) goes there up
 * as well as down, but never above the strip's top (`stripTop`, T568: above it the other columns share the page), and
 * a thread short enough to fit from the page's top stays put.
 */
export function landingTop({ paneEnd, screen, scrollY, stripTop, land }: { paneEnd: number; screen: number; scrollY: number; stripTop: number; land: boolean }): number | null {
  const top = Math.max(paneEnd - screen, land ? stripTop : 0);
  return top > scrollY || (land && top > 0) ? top : null;
}

/**
 * The pane's frame: the head, the thread's box and the foot. On the desktop the box scrolls (a hairline under the head
 * and over the foot once it does) and keeps to its newest message; on the phone (inside levain's strip) the page
 * scrolls and the foot is pinned to the screen, moving with its column.
 */
function Frame({ kind, id, head, under, foot, messages = NONE, swap = '', asked = 0, top = false, children }: {
  /** opens at its top, not on its newest: the idea's summary is there (T870) */
  top?: boolean
  /** each new count puts the focus in the foot's box (New) */
  asked?: number
  kind: string; id?: string; head?: ReactNode; /** between the head and the thread: the idea's studies (T1030) */ under?: ReactNode; foot?: ReactNode; messages?: Message[]; swap?: string
  children: (list: RefObject<HTMLDivElement | null>) => ReactNode
}) {
  const pane = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), footBox = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(false);
  const [scrolls, setScrolls] = useState(false);
  const inView = useRef(false);
  // (T568: the page moves for the chat only once its column is at rest and T537's column memory has swapped it in, its
  // shift gone; mid-swipe a scroll here would be saved as the column it is leaving's place)
  const here = useRef(false);
  // T619: the box scrolls the thread on the desktop, the page on the phone (whose landing and end stay this Frame's own)
  const pageScroller = (): Scroller => {
    const pills = pane.current?.closest<HTMLElement>('[data-strip]')?.parentElement?.querySelector<HTMLElement>('[data-pills]');
    return { on: window, pos: () => window.scrollY, max: () => Math.max(0, paneEnd() - window.innerHeight),
      viewTop: () => (pills ? (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight : 0),
      set: (top, smooth) => window.scrollTo({ top, behavior: (smooth ? 'smooth' : 'instant') as ScrollBehavior }) };
  };
  const follow = useFollow(list, () => (phone ? pageScroller() : boxScroller(box.current)), messages, `${swap}|${phone}|${top}`, { lands: !phone && !top });
  // phone: where the pane ends on the page, and the page put there (only ever down to it: a short thread stays put)
  // (`ended`: left at its end, with these messages: back to that end, whatever came to stand over the box since, T1045)
  const newest = `${messages.length}|${messages.at(-1)?.key}|${messages.at(-1)?.waiting}`, thread = useRef(newest); thread.current = newest;
  const ended = useRef(''), short = useRef(NaN);
  const stick = useRef(false), landed = useRef(false), settling = useRef(false), settled = useRef(() => {});
  const paneEnd = () => (pane.current ? pane.current.getBoundingClientRect().bottom + window.scrollY : 0);
  // (`land`: an idea just come into view goes to its end from wherever the page was left, up as well as down)
  // (T568: a landing never goes above the strip's top, under its pinned pills: above it T537's columns share the page,
  // so going up there would wipe the other columns' places)
  const stripTop = () => {
    const strip = pane.current?.closest<HTMLElement>('[data-strip]'), pills = strip?.parentElement?.querySelector<HTMLElement>('[data-pills]');
    return strip && pills ? strip.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(pills).top) || 0) - pills.offsetHeight : 0;
  };
  const toPaneEnd = (land = false) => {
    const top = landingTop({ paneEnd: paneEnd(), screen: window.innerHeight, scrollY: window.scrollY, stripTop: land ? stripTop() : 0, land });
    short.current = NaN;
    if (top === null) return;
    window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
    // (T1045: the strip grows after the pane: until it has, the page stops short. That stop isn't the reader's)
    if (window.scrollY < top - 1) short.current = window.scrollY;
  };

  // where an idea just come into view goes: its newest message, or its top when it opens on its summary (T870)
  const opensAtTop = useRef(top); opensAtTop.current = top;
  // (or the place it was opened at, T1031)
  const at = useRef<Place | null>(null);
  const land = (first = false) => {
    if (at.current) return showPlace(at.current);
    if (!opensAtTop.current) return toPaneEnd(first);
    const to = Math.max(0, stripTop());
    if (Math.abs(window.scrollY - to) > 1) window.scrollTo({ top: to, behavior: 'instant' as ScrollBehavior });
  };

  // desktop: the pane is as tall as the window has room for under where it is on the screen (S2's shell may say:
  // --shape-pane-h). Its column sticks under the bar, so that place is the column's own on the screen, never higher
  // than where it sticks: a banner above pushes the pane down and it gets shorter, a scrolled page lets it come up to
  // its sticking place and it gets taller. Measured again when the page scrolls, the window changes, or what is above
  // the pane in main or over main changes its height.
  useLayoutEffect(() => {
    const el = pane.current, main = el?.closest<HTMLElement>('main'), column = el?.closest<HTMLElement>('.column');
    if (!el || !main || el.closest('[data-strip]')) return;
    let was = '';
    const fit = () => {
      const p = el.getBoundingClientRect(), c = column?.getBoundingClientRect() ?? p;
      const cs = column ? getComputedStyle(column) : null;
      const sticks = cs?.position === 'sticky' ? parseFloat(cs.top) || 0 : 0;
      const h = Math.max(420, Math.round(window.innerHeight - (Math.max(c.top, sticks) + (p.top - c.top)) - 32)) + 'px';
      if (h !== was) el.style.setProperty('--chat-h', (was = h));
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    const watch = () => { ro?.disconnect(); for (const box of [main, ...Array.from(main.children), ...Array.from(main.parentElement?.children ?? [])]) if (box !== column) ro?.observe(box); };
    watch();
    // a banner that comes or goes (T173's lost line) is a new child: watched from then on
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => { watch(); fit(); });
    mo?.observe(main, { childList: true });
    if (main.parentElement) mo?.observe(main.parentElement, { childList: true });
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    return () => { ro?.disconnect(); mo?.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit); };
  }, []);

  // whether the thread's box scrolls (DialogBody's check): its hairlines, and a keyboard stop. One observer for the
  // pane's life (T558): what the box holds is watched again when it changes (New's line giving way to its thread)
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    const ro = new ResizeObserver(check);
    const watch = () => { ro.disconnect(); ro.observe(el); for (const c of Array.from(el.children)) ro.observe(c); };
    watch();
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => { watch(); check(); });
    mo?.observe(el, { childList: true });
    check();
    return () => { ro.disconnect(); mo?.disconnect(); };
  }, []);

  // phone: the foot pinned to the screen follows its column's place in the strip, and the keyboard's height is watched
  useLayoutEffect(() => {
    const el = pane.current, strip = el?.closest<HTMLElement>('[data-strip]');
    setPhone(!!strip);
    const page = strip && [...(strip.querySelector('[data-rail]')?.children ?? [])].find(p => p.contains(el!));
    const body = page && [...page.children].find(c => c.contains(el!)) as HTMLElement | undefined;
    if (!el || !strip || !page) return;
    const stop = watchKeyboard();
    const root = document.documentElement;
    // (T558) a short thread's column still reaches the screen's foot, under the pinned composer: no band of the page
    // between the column's end and the composer. Its room is the screen below the pinned pills, less the column's
    // place on its page, so the page's scroll doesn't change it
    const column = el.closest<HTMLElement>('.column');
    const pills = strip.parentElement?.querySelector<HTMLElement>('[data-pills]');
    let reach = '';
    const fill = () => {
      if (!column || !pills) return;
      const pinned = (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight;
      const h = `${Math.max(0, Math.round(window.innerHeight - pinned - (column.getBoundingClientRect().top - page.getBoundingClientRect().top)))}px`;
      if (h !== reach) column.style.minHeight = reach = h;
    };
    // another idea in the same pane lands afresh: the page was left where the last one's thread ended
    landed.current = false; ended.current = '';
    const place = () => {
      const r = page.getBoundingClientRect(), f = footBox.current;
      fill();
      inView.current = Math.abs(r.left) < r.width / 2;
      const was = here.current;
      here.current = Math.abs(r.left) <= 1 && !body?.style.transform;
      if (was && !here.current) ended.current = stick.current && !follow.held() ? thread.current : '';
      root.toggleAttribute('data-chat-in-view', inView.current);
      // T1045: For you changes place halfway between the list and the chat, where it has faded to nothing
      const way = r.width ? Math.min(1, Math.abs(r.left) / r.width) : 0, between = way > 0.01 && way < 0.99;
      root.toggleAttribute('data-chat-moving', between);
      if (between) root.style.setProperty('--rm-chat-moving', Math.abs(1 - 2 * way).toFixed(3)); else root.style.removeProperty('--rm-chat-moving');
      if (!f) return;
      f.style.transform = `translate3d(${r.left}px, 0, 0)`;
      f.style.width = `${r.width}px`;
      root.style.setProperty('--rm-chat-height', `${f.offsetHeight}px`);
      el.style.setProperty('--chat-foot-h', `${f.offsetHeight}px`);
      // the first time this idea's chat is the column in view: the page lands on the thread's newest
      if (here.current && (!landed.current || (!was && opensAt(id)))) {
        settled.current();
        landed.current = true; at.current = opensAt(id); stick.current = !opensAtTop.current && !at.current; land(true);
        // and stays there while the page settles round it (the strip's own scroll memory, fonts, images), until the
        // reader touches it
        settling.current = true;
        const timer = window.setTimeout(() => settled.current(), 1500);
        settled.current = () => { settling.current = false; at.current = null; window.clearTimeout(timer); for (const k of HANDS) window.removeEventListener(k, settled.current); settled.current = () => {}; };
        for (const k of HANDS) window.addEventListener(k, settled.current, { passive: true });
      }
      else if (here.current && ((stick.current && !follow.held()) || (!was && ended.current === thread.current))) { stick.current = true; toPaneEnd(); }
    };
    place();
    strip.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (footBox.current) ro?.observe(footBox.current);
    // the pinned pills too (T599): a pill that wraps changes their height, and with it the column's room
    // (the pane with its padding: the room it keeps for For you comes and goes, T1045)
    ro?.observe(strip); ro?.observe(el, { box: 'border-box' }); if (pills) ro?.observe(pills);
    const mo = body && typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (body) mo?.observe(body, { attributes: true, attributeFilter: ['style'] });
    return () => { if (column) column.style.minHeight = ''; settled.current(); stop(); ro?.disconnect(); mo?.disconnect(); strip.removeEventListener('scroll', place); window.removeEventListener('resize', place); root.removeAttribute('data-chat-in-view'); root.removeAttribute('data-chat-moving'); root.style.removeProperty('--rm-chat-moving'); root.style.removeProperty('--rm-chat-height'); };
  }, [phone, swap]); // eslint-disable-line react-hooks/exhaustive-deps

  // phone: the page follows a new message only from the thread's end, while Chat is the column in view. The end is
  // the pane's (its padding clears the pinned foot), not the page's: a taller column beside it makes the page longer.
  useEffect(() => {
    if (!phone) return;
    const onScroll = () => {
      if (settling.current && here.current) return land();
      if (here.current && stick.current && Math.abs(window.scrollY - short.current) <= 1) return;
      stick.current = here.current && atNewest(paneEnd(), window.scrollY, window.innerHeight);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = messages.at(-1);
  // (T619: a response sent is useFollow's to pin, an answer never chased: held)
  useLayoutEffect(() => {
    if (phone && here.current && stick.current && !follow.held()) toPaneEnd();
  }, [messages.length, last?.key, last?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // on the phone's first draw too, once the foot has moved to the screen (`phone`), which draws its box anew
  useEffect(() => { if (asked) footBox.current?.querySelector('textarea')?.focus({ preventScroll: true }); }, [asked, phone]);

  const footEl = foot && <div ref={footBox} className="chat-foot" data-chat-foot data-phone={phone || undefined} role={phone ? 'group' : undefined} aria-label={phone ? 'Chat: respond' : undefined}>
    {/* the phone's "↑ Top of reply" (T619) rides over the pinned foot; no "Newest ↓" there */}
    {phone && <Jumps {...follow} newest={false} />}{foot}</div>;
  return (
    <section ref={pane} className="chat-pane" data-pane="chat" data-chat={kind} data-idea={id} data-phone={phone || undefined} aria-label="Chat">
      {head && <header className="chat-head" data-chat-head>{head}</header>}
      {under}
      <div className="chat-body">
        <div ref={box} className="chat-scroll" data-chat-scroll data-scrolls={scrolls || undefined} {...(scrolls && !phone ? { tabIndex: 0, role: 'region', 'aria-label': 'Messages' } : {})}>
          {children(list)}
        </div>
        {!phone && <Jumps {...follow} />}
      </div>
      {footEl && (phone ? createPortal(footEl, document.body) : footEl)}
    </section>
  );
}
const NONE: Message[] = [];
/** What a reader's hand does to a page: the landing stops holding the thread's end once one of these happens. */
const HANDS = ['touchstart', 'wheel', 'keydown', 'pointerdown'] as const;

/** The chat's "…" menu (T868, T872, T1027). `q`: a Brainstorm's jobs, a Fable review with its spending limit (Raise asks
 *  first, in the panel) and Summarize to doc. `study`: New task opens the + window's Task tab, New brainstorm the chat's New,
 *  each with the study named and linked in its draft. Then the idea's own moves: Park and Drop on an Active one, Done on a
 *  Parked one (an Active one's Done is in the head). Rename (T1031) is on every chat but a dropped one, and Join to another
 *  idea on a To do note too; each asks in the menu's place. */
export function More({ idea, q, study, drop }: { idea: Idea; q?: BoardQuestion; study?: { title: string; url: string }; drop?: () => void }) {
  const { state, m, newTask, newIdea } = useShapeContext();
  const [open, setOpen] = useState(false), [joining, setJoining] = useState(false);
  const [asking, setAsking] = useState<JobRow | null>(null), [naming, setNaming] = useState(false);
  const change = (on: boolean) => { setOpen(on); if (!on) { setAsking(null); setNaming(false); setJoining(false); } };
  const pick = (r: JobRow) => {
    if (r.asks) return setAsking(r);
    void m.startReview(q!.id);
    change(false);
  };
  const make = (start: (text: string) => void) => { change(false); start(studyText(study!.title, study!.url)); };
  const summarizing = !!q?.concepts?.some(c => c.writing), moves = idea.state === 'active' || (idea.state === 'parked' && idea.from !== 'todo');
  const names = idea.from !== 'todo' && !(idea.dropped && idea.state === 'done'); // a note has no chat to name, and a dropped one is read only
  const joins = canJoin(idea, state.drops);
  if (!q && !study && !moves && !names && !joins) return null;
  const move = (how: string, label: string, go: () => void) => <button type="button" role="menuitem" className={'chat-job' + (how === 'drop' ? ' rm-idea-danger' : '')} data-move={how} onClick={() => { change(false); go(); }}>{label}</button>;
  return (
    <Popover label="More" open={open} onOpenChange={closes(asking ? 'raise' : 'more', change)} role={naming || joining ? 'dialog' : 'menu'} placement="bottom" align="end" sideOffset={6} className="chat-jobs" data-chat-jobs=""
      trigger={p => <Button {...p} size="sm" variant="ghost" aria-label="More" data-chat-more><Ellipsis size={16} aria-hidden /></Button>}>
      {naming ? <Rename idea={idea} done={() => change(false)} /> : joining ? <JoinPicker idea={idea} done={() => change(false)} /> : asking?.asks && q ? (
        <div className="chat-ask" data-chat-raise>
          <p className="type-body-sm m-0">{asking.asks.line}</p>
          <div className="flex items-center gap-3xs">
            <Button size="sm" variant="primary" onClick={() => { void m.raiseJobs(q.id); change(false); }}>{asking.asks.go}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Not now</Button>
          </div>
        </div>
      ) : <>
        {q && jobRows(q).map(r => <button key={r.value} type="button" role="menuitem" className="chat-job" disabled={r.disabled} data-job={r.value} onClick={() => pick(r)}>{r.label}</button>)}
        {q && <button type="button" role="menuitem" className="chat-job" disabled={!lastOf(q).answer || summarizing} data-summarize={summarizing ? 'writing' : 'ready'}
          onClick={() => { void m.summarize(q.id); change(false); }}>{summarizing ? <><ThinkingMark />Summarizing…</> : 'Summarize to doc'}</button>}
        {study && <button type="button" role="menuitem" className="chat-job" onClick={() => make(newTask)}>New task</button>}
        {study && <button type="button" role="menuitem" className="chat-job" onClick={() => make(newIdea)}>New brainstorm</button>}
        {names && <button type="button" role="menuitem" className="chat-job" onClick={() => setNaming(true)} data-rename>Rename</button>}
        {joins && <button type="button" role="menuitem" className="chat-job" onClick={() => setJoining(true)} data-join>Join to another idea</button>}
        {moves && (<>
          {idea.state === 'parked' ? move('done', 'Done', () => void m.doneIdea(idea.id)) : move('park', 'Park', () => void m.parkIdea(idea.id))}
          {drop && move('drop', 'Drop', drop)}
        </>)}
      </>}
    </Popover>
  );
}

/** A chat's title, the designer's to write (T1031): it stands over what the agent calls it. One they wrote can be given back,
 *  and the agent names the chat again. It stays open with their words while the board has none of it, and says why. */
function Rename({ idea, done }: { idea: Idea; done: () => void }) {
  const { m } = useShapeContext();
  const [title, setTitle] = useState(idea.name ?? cut(idea.title, TITLE_MAX)), [why, setWhy] = useState(''), [sending, setSending] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.querySelector('input')?.select(); }, []);
  const save = async (to: string) => {
    if (sending) return;
    setSending(true);
    const told = await m.renameIdea(idea.id, to);
    setSending(false);
    if (told.ok) done(); else setWhy(told.error ?? 'The title didn’t go through.');
  };
  return (
    <form ref={box} className="chat-ask" data-renaming onSubmit={e => { e.preventDefault(); if (title.trim()) void save(title); }}>
      <TextInput size="sm" label="Title" maxLength={TITLE_MAX} autoFocus autoComplete="off" enterKeyHint="done" value={title} onChange={e => setTitle(e.target.value)} />
      {why && <p role="alert" className="type-caption m-0">{why}</p>}
      <div className="flex items-center gap-3xs">
        <Button type="submit" size="sm" variant="primary" disabled={!title.trim() || sending}>Rename</Button>
        {idea.renamed && <Button size="sm" variant="ghost" disabled={sending} onClick={() => void save('')} data-rename-back>Let the agent name it</Button>}
      </div>
    </form>
  );
}

/** A reply's words and images, kept in the browser until they're sent (T868): the images one path a line beside the
 *  words' own draft, as an answer's are (items.tsx). */
function useReply(project: string, id: string) {
  const [text, setText] = useDraft(project, id), [paths, setPaths] = useDraft(project, id + '#images');
  const list = (l: string) => (l ? l.split('\n') : []);
  const read = (k: string) => { try { return localStorage.getItem(draftKey(project, k)) ?? ''; } catch { return ''; } };
  return { text, setText, images: list(paths), setImages: (l: string[]) => setPaths(l.join('\n')), stored: () => ({ text: read(id), images: list(read(id + '#images')) }) };
}

/** The composer on an idea that takes a response: one box, its words and images kept for this idea. Off while the thread
 *  waits on its answer or a card is being written from it. */
function Composer({ idea, q, respond }: { idea: Idea; q: BoardQuestion; respond: (text: string, images?: string[]) => Promise<boolean> }) {
  const { state, m } = useShapeContext();
  const { text, setText, ...kept } = useReply(state.project.name, draftId(idea.id));
  const [sending, setSending] = useState(false);
  const waiting = !lastOf(q).answer, turns = q.thread?.length ?? 0;
  const writing = q.writingTask ? 'task' : q.writing ? 'idea' : q.writingStudy ? 'study' : undefined;
  // the response is on the board (waiting, or answered already): the board's state rules from here; another idea starts clean
  useEffect(() => { setSending(false); }, [waiting, turns, idea.id]);
  // (the composer is this idea's alone: IdeaThread is keyed by the idea)
  const off = waiting || !!writing || sending;
  // a send the network lost puts the words and the chips back (T173, T669, T680), unless something new is there
  return (
    <div className="chat-composer" data-chat-composer>
      <ResponseInput id={'idea-chat-' + idea.id} text={text} setText={setText} off={off} holdSend={m.picking[q.id]} setSending={setSending} kept={kept}
        respond={respond} tools={picksModel(q) && <ModelPicker q={q} onPick={model => void m.setIdeaModel(q.id, model)} />}
        placeholder={waiting || sending ? `Waiting for ${sending && q.chatModel ? modelLabel({ model: q.chatModel }) : answererOf(q, lastOf(q))}…` : writing ? `Writing the ${kindWord(writing)}…` : 'Respond…'} />
    </div>
  );
}

/** The composer of a To do note (T858) or a study with no chat (T1030): its first message starts the chat. The page then
 *  shows the idea it became (Shape.tsx, `note`), which has a composer of its own. */
function NoteComposer({ idea }: { idea: Idea }) {
  const { state, m } = useShapeContext();
  const { text, setText, ...kept } = useReply(state.project.name, draftId(idea.id));
  const [sending, setSending] = useState(false);
  return (
    <div className="chat-composer" data-chat-composer="note">
      <ResponseInput id={'idea-chat-' + idea.id} text={text} setText={setText} off={sending} setSending={setSending} kept={kept}
        respond={(...a) => m.talkOnNote(idea.id, ...a)} placeholder={sending ? `Waiting for ${ANSWERER}…` : 'Respond…'} />
    </div>
  );
}

/** Over the composer on a Parked or a Done idea, or in its place on one with no chat: what it is, what still goes on under
 *  it, and Pick up. A study's says its own line; its verdict is the prototype's card's (T872). */
function Rest({ idea }: { idea: Idea }) {
  const { state, m } = useShapeContext();
  const study = idea.from === 'study', line = restLine(idea);
  if (!line && !study) return null;
  return (
    <div className="chat-rest" data-chat-rest={idea.state} data-chat-study={study ? '' : undefined}>
      <p className="type-body-sm m-0 min-w-0 flex-1 [overflow-wrap:anywhere]"><span data-study-line={study ? '' : undefined}>{study ? studyLine(idea, studyOf(state, idea)?.study) : line!.text}</span>
        {line?.still && <span className="chat-rest-still" data-still>{line.still}</span>}</p>
      {line?.pickUp && <Button size="sm" variant="primary" onClick={() => void m.pickUpIdea(idea.id, idea.shelved?.map(c => c.id))} data-pick-up>Pick up</Button>}
    </div>
  );
}

/** The chat's own reply box and its tools, out of use while a side thread is open: its is the one in use (T872). They keep
 *  their room and what is typed in them, so the chat stays where it was. */
function Hold({ on, children }: { on: boolean; children: ReactNode }) {
  return <div className="side-hold"><div inert={on}>{children}</div>{on && <p className="side-held type-body-sm">Replying in the side thread</p>}</div>;
}

/** An idea's chat: its thread, and its composer, under its bar when Parked or Done, or the bar alone (dropped, or no chat). */
function IdeaThread({ idea }: { idea: Idea }) {
  const { state, m, open, chatSeen, about, setAbout, newIdea } = useShapeContext();
  const q = threadOf(idea, state.questions);
  const messages = withSaid(paneMessages(idea, q), useSaid(idea, state.cardChats)), side = useSide(idea, q);
  // the chat on screen marks its last answer read (T633): the Ideas row's dot goes; one that comes while it's open too
  const unread = chatSeen && unreadOf(idea, state.questions);
  useReadWhileShown(unread, () => void m.markRead(idea.id));
  // the composer on every idea with a chat but a dropped one: writing in a Parked or a Done one brings it back (T1027). A
  // question made into a card takes one too: the talk goes on, on the same idea (T858)
  const active = idea.state === 'active', away = !active && !idea.aside, live = active || !idea.dropped ? q : undefined;
  // one with no chat yet, whose first message starts it: a To do note, or a study that isn't dropped (T1030)
  const first = !q && (isNote(idea) || (idea.from === 'study' && !idea.dropped));
  const study = idea.from === 'study' ? studyOf(state, idea)?.study ?? idea.prototype : undefined, rows = studyRows(state, idea);
  const [said, hush] = useReplied(messages);
  const respond = live && ((...a: [text: string, images?: string[]]) => { hush(); return m.respond(live.id, ...a); });
  const arrival = useArrivals(idea.id, messages);
  // T870: decided once, as the idea opens: a summary that comes meanwhile folds nothing under the reader
  const [folded, setFolded] = useState(() => foldedAt(idea, messages, unreadOf(idea, state.questions)));
  const from = folded === null ? 0 : messages.findIndex(x => x.key === folded) + 1;
  // unfolded: on to the newest of the older messages, the rest of them above it and the new ones below
  const [goal, setGoal] = useState<Place | null>(null);
  useLayoutEffect(() => { if (goal) showPlace(goal); }, [goal]);
  const unfold = (p: Place) => { setFolded(null); setGoal({ ...p }); };
  // a topic or a kept line pressed in This idea: the older messages open only when it's one of them
  const to = (p: Place) => (messages.findIndex(x => x.key === p.key) < from ? unfold(p) : setGoal({ ...p }));
  useJumps(to);
  useOpenAt(idea.id, to); // the list's search opens the chat at what it matched (T1031)
  // T870: words picked in the chat, kept on the idea; whatever state it's in, as long as it has a chat
  const keeping = useKeeping(idea, !!q);
  // an answer's Park: and Drop: options, and an old one's Decided: (T858; no Park on a Parked one, and none on a Done one: a plain reply there), and its
  // Study: and Idea: ones while the idea makes cards. A Task: one is a plain question's alone (T1030): an idea's work is queued from its build guide
  // a Drop asks over the reply box (T1028), from the menu or an answer's option; one of its studies' asks on that study
  const [asking, setAsking] = useState<DropTarget | null>(null);
  const drop = () => setAsking({ id: idea.id });
  useEffect(() => dropAskThere(idea.id, drop), [idea.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const settle = (from: string, o: string) => { if (actionOf(o).kind === 'drop') drop(); else void m.settleIdea(idea.id, from, o); };
  const acts = live && actsOf(live, { ...(away && idea.state === 'done' ? {} : settleActs(settle, away)),
    ...(away || isShut(live) ? {} : { ...(live.brainstorm ? {} : { task: (from: string, o?: string) => void m.makeTask(live.id, from, o) }), study: (from, o) => void m.makeStudy(live.id, from, o), idea: (from, o) => void m.makeIdea(live.id, from, o) }) });
  return (
    <>
      <Frame kind={idea.state} id={idea.id} swap={idea.id} messages={messages} top={from > 0}
        head={<Head label={`Feature · ${ideaNumber(idea.id)}`} title={idea.name ?? idea.title} action={<div className="chat-head-acts">
          {/* a new idea, the form Ideas' New opens (T900) */}
          <Button size="sm" variant="subtle" onClick={() => newIdea()} data-new-chat>New chat</Button>
          <Button size="sm" variant="subtle" aria-expanded={!!about && !side} onClick={() => { closeSide(); setAbout(!!side || !about); }} data-this-idea>{ABOUT}</Button>
          {active && <Button size="sm" variant="outline" onClick={() => void m.doneIdea(idea.id)} data-chat-done>Done</Button>}
          {/* a question the designer asked (T639) has no jobs until its third turn makes it a Brainstorm */}
          <More idea={idea} q={live?.brainstorm && live.answer && !away && !isShut(live) ? live : undefined} study={study} drop={!active || idea.tasks?.length || state.drops?.[idea.id] ? undefined : drop} />
        </div>} />}
        under={<AnswerList key={idea.id} idea={idea} q={q} />}
        foot={<><Making q={q} stop={m.stopMaking} /><NeedsYou idea={idea} open={open} />{asking ? <DropConfirm key={asking.study ?? ''} target={asking} close={() => setAsking(null)} /> : <DropState id={idea.id} again={setAsking} />}{keeping.foot(<Hold on={!!side}>{first || (away && live) ? <div className="chat-parked"><Rest idea={idea} />{live ? <Composer idea={idea} q={live} respond={respond!} /> : <NoteComposer idea={idea} />}</div> : live ? <Composer idea={idea} q={live} respond={respond!} /> : active ? <div className="chat-rest" data-chat-rest="plain"><p className="type-body-sm m-0 text-[var(--color-text-muted)]">This feature has no chat to respond to.</p></div> : <Rest idea={idea} />}</Hold>)}</>}>
        {list => <>
          {from > 0 && idea.summary && <Fold summary={idea.summary} older={messages.slice(0, from)} more={from < messages.length} open={() => unfold({ key: messages.slice(0, from).findLast(x => x.from === 'you' || x.from === 'pm')?.key ?? folded! })} />}
          <Conversation listRef={list} id={idea.id} label={`Chat about ${idea.name ?? idea.title}`} messages={from ? messages.slice(from) : messages} itemClass={arrival} respond={respond} hold={!!live && m.picking[live.id]}
            acts={acts} kept={x => <>{keeping.line(x)}<SideButtons idea={idea} q={q} message={x.key} /></>}
            saveConcept={q ? m.saveConcept : undefined} guide={q ? on => <BuildGuide idea={idea} q={q} on={on} /> : undefined}
            line={e => {
              if (e.said) return <Said rows={e.said} open={open} />;
              const run = q?.work?.find(x => MADE + x.id === e.key);
              if (run) {
                const its = run.url && newestEnded(q, run) ? rows.find(r => r.name === run.name) : undefined;
                return its ? <StudyAnswer idea={idea} row={its} project={state.project.name} /> : <Ended r={run} />;
              }
              const s = q?.sides?.find(x => SIDE + x.id === e.key), look = e.event?.open?.kind === 'look' ? e.event.open.id : '';
              // a study whose look waits has its buttons where it was asked too (T1030); with no chat, the list over it is open
              const row = q && look && messages.findLast(x => x.event?.open?.kind === 'look' && x.event.open.id === look) === e ? rows.find(r => r.look === look) : undefined;
              return s ? <SideLine idea={idea} side={s} /> : row ? <StudyAnswer idea={idea} row={row} project={state.project.name} /> : e.event?.join ? <JoinLine idea={idea} m={e}><EventLine m={e} open={open} /></JoinLine> : <EventLine m={e} open={open} />;
            }} />
        </>}
      </Frame>
      {keeping.layer}
      {/* outside the transcript, whose log says a message only as it stands when it arrives (T868) */}
      <div role="status" className="sr-only" data-chat-said>{said}</div>
    </>
  );
}

/** The idea New's message started (T558): a Brainstorm the board didn't have when it was sent, whose first words are
 *  the ones sent. Another made at the same moment (an Ask's) has other words. */
export function madeBy(sent: { text: string; before: Set<string> }, ideas: Idea[], questions: BoardQuestion[]): Idea | undefined {
  return ideas.find(i => i.from === 'brainstorm' && !sent.before.has(i.id) && questions.find(q => q.id === i.id)?.text.trim() === sent.text);
}

/**
 * New: no idea yet, as Idea view opens (T866). The thread's place holds one line; a press on New focuses the box; no
 * tools until there's an answer. Send starts the idea (today's brainstorm action); the words show as sent, waiting on their
 * answer, until the board has the idea, which is then the one in view; leaving Idea view meanwhile keeps them (`started`,
 * the shape's). A send the network lost puts the words back in the box (T173), then or on the way back. Its model
 * (T1095) is Opus unless another is picked, kept with the words, sent with them (`featurePick`) and back with them.
 */
function NewIdea() {
  const { state, m, pickIdea, newAsked, started, setStarted } = useShapeContext();
  const { text, setText, images, setImages } = useReply(state.project.name, draftId());
  const [kept, setKept] = useDraft(state.project.name, draftId() + '#model');
  const [busy, setBusy] = useState(false);
  const sent = started?.failed ? null : started;
  const picked = ((sent ? sent.model : kept) || 'opus') as ChatModel, answerer = modelLabel({ model: picked });
  const ideas = state.ideas ?? [];
  // the board has the idea this message started: it's the one in view from here. Its own: a new Brainstorm whose words
  // are the ones sent, never one an Ask made at the same moment (T558)
  useEffect(() => {
    const made = sent && madeBy(sent, ideas, state.questions);
    if (made) pickIdea(made.id);
  }, [ideas, sent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!started?.failed) return;
    // (its model comes back with its words only: words typed since keep the model picked for them)
    if (!text.trim()) { setText(started.text); setKept(started.model ?? ''); }
    if (!images.length) setImages(started.images);
    setStarted(null);
  }, [started]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = () => {
    const words = text.trim();
    if (!words || !fits(words) || busy || sent) return;
    const mine: Started = { project: state.project.name, text: words, images, at: new Date().toISOString(), before: new Set(ideas.map(i => i.id)), ...(picked === 'opus' ? {} : { model: picked }) };
    setStarted(mine);
    setText(''); setImages([]); setKept('');
    void (mine.model ? m.brainstorm(words, images, { agent: 'claude', model: mine.model }) : m.brainstorm(words, images)).then(went => { if (!went) setStarted({ ...mine, failed: true }); });
  };
  const messages: Message[] = sent ? [
    { key: 'new', from: 'you', at: sent.at, text: sent.text, label: 'You', ...(sent.images.length ? { images: sent.images } : {}) },
    { key: 'new-waiting', from: 'pm', at: sent.at, text: '', waiting: true, label: answerer },
  ] : NONE;
  return (
    // (swap: the thread's list is drawn only once the message is sent, so useFollow binds to it then, T558)
    <Frame kind="new" head={<Head title="New feature" />} messages={messages} swap={sent ? 'sent' : ''} asked={newAsked}
      foot={(
        <div className="chat-composer" data-chat-composer="new">
          <ChatBox id="idea-chat-new" label="A new feature" text={text} setText={setText} placeholder={sent ? `Waiting for ${answerer}…` : 'What’s on your mind?'}
            off={!!sent} busy={busy} onBusy={setBusy} images={images} onImages={setImages} holds="A feature" send={send}
            tools={<ModelMenu now={picked} name={answerer} off={!!sent} onPick={model => setKept(model === 'opus' ? '' : model)} />}
            error={fits(text) ? undefined : `This is ${text.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
        </div>
      )}>
      {list => (sent
        ? <Conversation listRef={list} id="new" label="Chat about the new feature" messages={messages} />
        : <p className="chat-empty" data-chat-empty>Start anywhere. One line is enough.</p>)}
    </Frame>
  );
}

export function IdeaChat() {
  const { state, idea, fresh, picked } = useShapeContext();
  if (fresh) return <NewIdea key={state.project.name} />;
  if (!idea) return (
    <Frame kind="none">
      {() => <p className="chat-empty" data-chat-empty data-was-dropped={wasDropped(state.dropped, picked) ? '' : undefined}>{wasDropped(state.dropped, picked) ? `${droppedSaid(wasDropped(state.droppedAlone, picked))}.` : 'This feature isn’t on the board.'} Pick another from the list, or press New.</p>}
    </Frame>
  );
  // keyed by the idea: its box, its Park dialog and its arrivals are its own
  return <IdeaThread key={idea.id} idea={idea} />;
}
