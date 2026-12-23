// The idea's chat (T538, T506 step two): the picked idea's whole conversation as the middle pane of Idea view. Its head
// (the idea's line, its title, Park), the thread (QuestionThread's own list and bubbles, with the idea's events between
// the messages as boxed lines that open what they name), and at its foot the composer (levain's ChatInput) over one row
// of tools: Start a job, Summarize to doc, Make a task; under each of the designer's responses, Use as conclusion. A
// Parked or Done idea is the same thread, read only, with one bar in the composer's place (Drop and Pick up on a Parked
// one; a study's outcomes and makes on a study's, T541). New is the same pane with no idea yet: its first message starts one.
//
// Desktop: the thread scrolls inside the pane, the head and the composer fixed (the recorded exception to D242); it
// lands on its newest message and follows it only from the bottom ("Newest ↓" otherwise). T619: a message sent goes to
// the top of the pane (the page on the phone) and its answer fills in under it, never chased; "↑ Top of reply" brings
// the answer's start back (useFollow and Jumps, QuestionThread's).
// Phone: the page scrolls (D242 holds); the composer is pinned to the screen's bottom, above the home indicator and the
// keyboard, and travels with its column as the strip is swiped (a transform from the column's place, on the strip's
// scroll); the + is hidden while Chat is the column in view. levain's ColumnStrip has no hook for a column's place
// during a swipe (a design-system gap): the strip's own scroll events are read here.
import './chat.css';
import { Button, ChatInput, Popover } from '@levain/ui-react';
import { ChevronDown } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { BoardQuestion, BoardReview, Idea, IdeaEvent, IdeaOpen } from '../../../../core/types';
import { lastOf } from '../../apply.mjs';
import { watchKeyboard } from '../../dialog';
import { useDraft } from '../../update';
import { modelLabel } from '../modelLabel';
import { kindWord, VIEW_NAMES } from '../pageTitle';
import { jobRows, PickMark, type JobRow } from '../QuestionActions';
import { atNewest, boxScroller, Jumps, messagesOf, ResponseInput, actsOf, settleActs, ThreadList, useFollow, type Message, type Scroller } from '../QuestionThread';
import { StatusIcon } from '../status';
import { ThinkingMark } from '../ThinkingMark';
import { fits, ImageField } from '../TodoDialog';
import { useShapeContext } from './context';
import { ideaNumber, ParkDialog } from './ParkDialog';
import { StudyBar } from './StudyBar';
import { TrackOpenContext } from './Track';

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

// New in Features and older brainstorms have no saved choice.
export const ANSWERER = 'Opus';
export const answererOf = (q?: BoardQuestion) =>
  q?.featurePick ? modelLabel(q.featurePick) : q && !q.brainstorm ? 'Sonnet' : ANSWERER;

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
      .map(m => (m.from === 'you' ? { ...m, label: 'You' } : m.from === 'pm' ? { ...m, label: m.label ?? answererOf(q) } : m))
    : [{ key: i.id, from: 'you', at: i.at, text: i.title, label: 'You' }];
  const reviews = new Map((q?.reviews ?? []).map(r => [r.id, r]));
  // an event's key: its time and words, and a count when the same words come again at the same moment (T558)
  const seen = new Map<string, number>();
  const keyOf = (e: IdeaEvent) => { const k = `event-${e.at}-${e.text}`, n = seen.get(k) ?? 0; seen.set(k, n + 1); return n ? `${k}#${n + 1}` : k; };
  // what the bar in the composer's place says ("Parked: …", "Dropped: …") is said there, not again as the thread's last
  // event (T558). A parked study's bar is its own (StudyBar: "Study: …"), so its events stay
  const rest = i.from === 'study' && i.state === 'parked' ? undefined : restLine(i)?.text, said = rest ? i.events.findLastIndex(e => e.text === rest) : -1;
  const events = i.events.flatMap((e, n): Message[] => {
    if (n === said) return [];
    const r = e.open?.kind === 'review' ? reviews.get(e.open.id) : undefined;
    // a review this board knows: only its last event, and only once it's back (its running line is the thread's)
    if (r && (!r.answer || i.events.findLastIndex(x => x.open?.kind === 'review' && x.open.id === r.id) !== n)) return [];
    return [{ key: keyOf(e), from: 'event', at: e.at, text: e.text + (r ? reviewEnd(r) : ''), event: e }];
  });
  return events.reduce((l, e) => {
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

/** A draft's key in the browser: one for each idea, one for a new idea's first message. */
export const draftId = (idea?: string) => 'idea-chat-' + (idea ?? 'new');

/** What stands in the composer's place on an idea that takes no response, or over it on a Parked one: its reason (with
 *  Drop and Pick up; a study has its own bar, StudyBar), a shipped one's release, a dropped one's reason. */
export function restLine(i: Idea): { text: string; pickUp?: true; drop?: true } | null {
  // a To do note an idea made (T661) is that idea's card: no Park or Pick up of its own (its row has Start and Drop)
  if (i.state === 'parked' && i.of) return { text: `Parked: ${i.reason ?? 'no reason given'} · a card of ${i.of}` };
  if (i.state === 'parked') return { text: `Parked: ${i.reason ?? 'no reason given'}`, ...(i.from === 'study' ? {} : { drop: true as const, pickUp: true as const }) };
  // a Done idea whose cards are done (T632) keeps its composer: writing in it brings it back to Active
  if (i.state !== 'done' || i.cardsDone) return null;
  if (i.dropped) return { text: `Dropped: ${i.reason ?? 'no reason given'}` };
  return { text: i.release ? `Shipped in ${i.release}` : i.reason ? `Done: ${i.reason}` : 'Done' };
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

/** The messages that arrived while this idea was in view (not the ones it opened with): they fade in as the board's
 *  content does. Returns the class for a message's row. */
function useArrivals(swap: string, messages: Message[]) {
  const seen = useRef<{ swap: string; at: Map<string, number> } | null>(null);
  const now = Date.now();
  if (!seen.current || seen.current.swap !== swap) seen.current = { swap, at: new Map(messages.map(m => [m.key, 0])) };
  const at = seen.current.at;
  for (const m of messages) if (!at.has(m.key)) at.set(m.key, now);
  return (m: Message) => (now - (at.get(m.key) ?? 0) < 1000 ? 'chat-fresh' : undefined);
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
function Frame({ kind, id, head, foot, messages = NONE, swap = '', children }: {
  kind: string; id?: string; head?: ReactNode; foot?: ReactNode; messages?: Message[]; swap?: string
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
  const follow = useFollow(list, () => (phone ? pageScroller() : boxScroller(box.current)), messages, `${swap}|${phone}`, { lands: !phone });
  // phone: where the pane ends on the page, and the page put there (only ever down to it: a short thread stays put)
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
    if (top !== null) window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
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
    landed.current = false;
    const place = () => {
      const r = page.getBoundingClientRect(), f = footBox.current;
      fill();
      inView.current = Math.abs(r.left) < r.width / 2;
      here.current = Math.abs(r.left) <= 1 && !body?.style.transform;
      root.toggleAttribute('data-chat-in-view', inView.current);
      if (!f) return;
      f.style.transform = `translate3d(${r.left}px, 0, 0)`;
      f.style.width = `${r.width}px`;
      root.style.setProperty('--rm-chat-height', `${f.offsetHeight}px`);
      el.style.setProperty('--chat-foot-h', `${f.offsetHeight}px`);
      // the first time this idea's chat is the column in view: the page lands on the thread's newest
      if (here.current && !landed.current) {
        landed.current = true; stick.current = true; toPaneEnd(true);
        // and stays there while the page settles round it (the strip's own scroll memory, fonts, images), until the
        // reader touches it
        settling.current = true;
        const timer = window.setTimeout(() => settled.current(), 1500);
        settled.current = () => { settling.current = false; window.clearTimeout(timer); for (const k of HANDS) window.removeEventListener(k, settled.current); settled.current = () => {}; };
        for (const k of HANDS) window.addEventListener(k, settled.current, { passive: true });
      }
      else if (here.current && stick.current && !follow.held()) toPaneEnd();
    };
    place();
    strip.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (footBox.current) ro?.observe(footBox.current);
    // the pinned pills too (T599): a pill that wraps changes their height, and with it the column's room
    ro?.observe(strip); ro?.observe(el); if (pills) ro?.observe(pills);
    const mo = body && typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (body) mo?.observe(body, { attributes: true, attributeFilter: ['style'] });
    return () => { if (column) column.style.minHeight = ''; settled.current(); stop(); ro?.disconnect(); mo?.disconnect(); strip.removeEventListener('scroll', place); window.removeEventListener('resize', place); root.removeAttribute('data-chat-in-view'); root.style.removeProperty('--rm-chat-height'); };
  }, [phone, swap]); // eslint-disable-line react-hooks/exhaustive-deps

  // phone: the page follows a new message only from the thread's end, while Chat is the column in view. The end is
  // the pane's (its padding clears the pinned foot), not the page's: a taller column beside it makes the page longer.
  useEffect(() => {
    if (!phone) return;
    const onScroll = () => {
      if (settling.current && here.current) return toPaneEnd();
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

  const footEl = foot && <div ref={footBox} className="chat-foot" data-chat-foot data-phone={phone || undefined} role={phone ? 'group' : undefined} aria-label={phone ? 'Chat: respond' : undefined}>
    {/* the phone's "↑ Top of reply" (T619) rides over the pinned foot; no "Newest ↓" there */}
    {phone && <Jumps {...follow} newest={false} />}{foot}</div>;
  return (
    <section ref={pane} className="chat-pane" data-pane="chat" data-chat={kind} data-idea={id} data-phone={phone || undefined} aria-label="Chat">
      {head && <header className="chat-head" data-chat-head>{head}</header>}
      <div className="chat-body">
        <div ref={box} className="chat-scroll" data-chat-scroll data-scrolls={scrolls || undefined} tabIndex={scrolls && !phone ? 0 : undefined}>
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

/** The tools' row: Start a job ▾, Summarize to doc, Make a task. One row; on the phone it scrolls sideways. A question
 *  the designer asked (T639) has Ask's makes alone: A study under Start a job, and Make a task; a Fable review and a
 *  summary are a Brainstorm's (its third turn makes it one, as in Ask). */
function Tools({ q }: { q: BoardQuestion }) {
  const { m } = useShapeContext();
  const waiting = !lastOf(q).answer;
  const summarizing = !!q.concepts?.some(c => c.writing);
  const busy = !!(q.writing || q.writingTask || q.writingStudy);
  return (
    <div className="chat-tools" data-chat-tools>
      <StartJob q={q} />
      {q.brainstorm && (
        <Button size="sm" variant="outline" disabled={waiting || summarizing} onClick={() => void m.summarize(q.id)} data-summarize={summarizing ? 'writing' : 'ready'}>
          {summarizing ? <><ThinkingMark />Summarizing…</> : 'Summarize to doc'}
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={waiting || busy} onClick={() => void m.makeTask(q.id, lastOf(q).id)} data-make-task={q.writingTask ? 'writing' : undefined}>
        {q.writingTask ? <><ThinkingMark />Writing the task…</> : 'Make a task'}
      </Button>
    </div>
  );
}

/** Start a job ▾ (levain's Popover): what the idea can start in the background. Raise asks first, in the panel. */
function StartJob({ q }: { q: BoardQuestion }) {
  const { m } = useShapeContext();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<JobRow | null>(null);
  const change = (on: boolean) => { setOpen(on); if (!on) setAsking(null); };
  const pick = (r: JobRow) => {
    if (r.asks) return setAsking(r);
    if (r.value === 'review') void m.startReview(q.id); else if (r.value === 'study') void m.makeStudy(q.id, lastOf(q).id);
    change(false);
  };
  return (
    <Popover label="Start a job" open={open} onOpenChange={change} role="menu" placement="top" align="start" sideOffset={6} className="chat-jobs" data-chat-jobs=""
      trigger={p => <Button {...p} size="sm" variant="outline" data-start-job>Start a job<ChevronDown size={14} aria-hidden /></Button>}>
      {asking?.asks ? (
        <div className="chat-ask" data-chat-raise>
          <p className="type-body-sm m-0">{asking.asks.line}</p>
          <div className="flex items-center gap-3xs">
            <Button size="sm" variant="primary" onClick={() => { void m.raiseJobs(q.id); change(false); }}>{asking.asks.go}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Not now</Button>
          </div>
        </div>
      ) : jobRows(q).filter(r => q.brainstorm || r.value === 'study').map(r => (
        <button key={r.value} type="button" role="menuitem" className="chat-job" disabled={r.disabled} data-job={r.value} onClick={() => pick(r)}>{r.label}</button>
      ))}
    </Popover>
  );
}

/** The composer on an idea that takes a response: the box (its words kept for this idea), then the tools once the
 *  idea has an answer (none while it's Parked, or its thread is shut: a response is all it takes then, T858). Off while the thread waits on its answer or a card is being written from it. */
function Composer({ idea, q }: { idea: Idea; q: BoardQuestion }) {
  const { state, m } = useShapeContext();
  const [text, setText] = useDraft(state.project.name, draftId(idea.id));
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
      <ResponseInput id={'idea-chat-' + idea.id} text={text} setText={setText} off={off} setSending={setSending}
        respond={(...a) => m.respond(q.id, ...a)}
        placeholder={waiting || sending ? `Waiting for ${answererOf(q)}…` : writing ? `Writing the ${kindWord(writing)}…` : 'Respond…'} />
      {q.answer && idea.state !== 'parked' && !isShut(q) && <Tools q={q} />}
    </div>
  );
}

/** A To do note's composer (T858): its first message picks the note up as Pick up does, and starts its chat. The page
 *  then shows the idea it became (Shape.tsx, `note`), which has a composer of its own. */
function NoteComposer({ idea }: { idea: Idea }) {
  const { state, m } = useShapeContext();
  const [text, setText] = useDraft(state.project.name, draftId(idea.id));
  const [sending, setSending] = useState(false);
  return (
    <div className="chat-composer" data-chat-composer="note">
      <ResponseInput id={'idea-chat-' + idea.id} text={text} setText={setText} off={sending} setSending={setSending}
        respond={(...a) => m.talkOnNote(idea.id, ...a)} placeholder={sending ? `Waiting for ${ANSWERER}…` : 'Respond…'} />
    </div>
  );
}

/** On a Parked idea, over its composer, or in the composer's place on a Done one: what it is, and Drop and Pick up on a Parked one (Drop opens
 *  Park's No, T541: D-T541homes2 (c)). A study's is its own bar (StudyBar). */
function Rest({ idea, drop }: { idea: Idea; drop: () => void }) {
  const { m } = useShapeContext();
  if (idea.from === 'study') return <StudyBar idea={idea} drop={drop} />;
  const line = restLine(idea);
  if (!line) return null;
  return (
    <div className="chat-rest" data-chat-rest={idea.state}>
      <p className="type-body-sm m-0 min-w-0 flex-1 [overflow-wrap:anywhere]">{line.text}</p>
      {line.drop && <Button size="sm" variant="outline" onClick={drop} data-drop>Drop</Button>}
      {line.pickUp && <Button size="sm" variant="primary" onClick={() => void m.pickUpIdea(idea.id, idea.shelved?.map(c => c.id))} data-pick-up>Pick up</Button>}
    </div>
  );
}

/** Whether the designer has touched idea `id`'s chat (T633 review 1): a press or a key in its pane, or in its composer
 *  (the phone's is a portal on the body). Listened for on the page, so the pane's layout stays as it is. */
function useTouched(id: string) {
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    const on = (e: Event) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('[data-pane="chat"]')?.getAttribute('data-idea') === id || t?.closest('[data-chat-composer]')) setTouched(true);
    };
    // not focus: a chat that focuses its own box would read itself
    const kinds = ['pointerdown', 'keydown'] as const;
    for (const k of kinds) document.addEventListener(k, on, true);
    return () => { for (const k of kinds) document.removeEventListener(k, on, true); };
  }, [id, touched]);
  return touched;
}

/** Runs `read` while `unread`, the page in front: at once, or when the page comes back in front (a board left open in
 *  another tab doesn't read an answer that comes meanwhile). */
function useReadWhileShown(unread: boolean, read: () => void) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (!unread) return;
    const go = () => { if (document.visibilityState === 'visible') latest.current(); };
    go();
    document.addEventListener('visibilitychange', go);
    return () => document.removeEventListener('visibilitychange', go);
  }, [unread]);
}

/** An idea's chat: its thread, and its composer (Active, Done by its cards, or Parked under its bar) or its bar (Done). */
function IdeaThread({ idea }: { idea: Idea }) {
  const { state, m, open, chatSeen, picked } = useShapeContext();
  const q = threadOf(idea, state.questions);
  const messages = paneMessages(idea, q);
  // the chat on screen marks its last answer read (T633): the Ideas row's dot goes; one that comes while it's open too.
  // Not the idea the page opened on by itself (T633 review 1): its dot stays until it's picked or its chat touched
  const touched = useTouched(idea.id);
  const unread = chatSeen && (picked || touched) && !!q && idea.state !== 'done' && !q.read && !!lastOf(q).answer;
  useReadWhileShown(unread, () => void m.markRead(idea.id));
  // the composer on an Active idea, on one Done because its cards are (T632: a response brings it back), and on a Parked
  // one, which stays parked (T858). A question made into a card takes one too: the talk goes on, on the same idea (T858)
  const active = idea.state === 'active', parked = idea.state === 'parked', live = active || idea.cardsDone || parked ? q : undefined;
  const [parking, setParking] = useState(false), [dropping, setDropping] = useState(false);
  const arrival = useArrivals(idea.id, messages);
  // under each of the designer's responses in an open Brainstorm (not a question's, T639): Use as conclusion (T541: D-T541homes2 (a), Q16),
  // which Park's Decided (Done) starts from
  const pickMark = live?.brainstorm && !parked && !live.closed && !live.archived ? (msg: Message) => <PickMark m={msg} q={live} pick={from => void m.pickConclusion(live.id, from)} /> : undefined;
  // an answer's Park:, Drop: and Decided: options (T858; no Park on a Parked one: it's a plain reply there), and its
  // Task:, Study: and Idea: ones where its tools show
  const acts = live && actsOf(live, { ...settleActs((from, o) => void m.settleIdea(idea.id, from, o), parked),
    ...(parked || isShut(live) ? {} : { task: (from, o) => void m.makeTask(live.id, from, o), study: (from, o) => void m.makeStudy(live.id, from, o), idea: (from, o) => void m.makeIdea(live.id, from, o) }) });
  return (
    <>
      <Frame kind={idea.state} id={idea.id} swap={idea.id} messages={messages}
        head={<Head label={`Feature · ${ideaNumber(idea.id)}`} title={idea.title} action={active && idea.from !== 'study' && <Button size="sm" variant="outline" onClick={() => setParking(true)} data-park>Park</Button>} />}
        foot={parked && (live || isNote(idea)) ? <div className="chat-parked"><Rest idea={idea} drop={() => setDropping(true)} />{live ? <Composer idea={idea} q={live} /> : <NoteComposer idea={idea} />}</div> : live ? <Composer idea={idea} q={live} /> : active ? <div className="chat-rest" data-chat-rest="plain"><p className="type-body-sm m-0 text-[var(--color-text-muted)]">This feature has no chat to respond to.</p></div> : <Rest idea={idea} drop={() => setDropping(true)} />}>
        {list => (
          <ThreadList listRef={list} messages={messages} itemClass={arrival}
            respond={live ? text => m.respond(live.id, text) : undefined}
            acts={acts} makes={pickMark}
            saveConcept={q ? m.saveConcept : undefined}
            line={e => <EventLine m={e} open={open} />} />
        )}
      </Frame>
      {active && idea.from !== 'study' && <ParkDialog idea={idea} open={parking} onClose={() => setParking(false)} />}
      {idea.state === 'parked' && <ParkDialog idea={idea} open={dropping} onClose={() => setDropping(false)} drop />}
    </>
  );
}

/** The idea New's message started (T558): a Brainstorm the board didn't have when it was sent, whose first words are
 *  the ones sent. Another made at the same moment (an Ask's) has other words. */
export function madeBy(sent: { text: string; before: Set<string> }, ideas: Idea[], questions: BoardQuestion[]): Idea | undefined {
  return ideas.find(i => i.from === 'brainstorm' && !sent.before.has(i.id) && questions.find(q => q.id === i.id)?.text.trim() === sent.text);
}

/**
 * New: no idea yet. The thread's place holds one line; the box is focused; no tools until there's an answer. Send
 * starts the idea (today's brainstorm action); the words show as sent, waiting on their answer, until the board has
 * the idea, which is then the one in view. A send the network lost puts the words back in the box (T173).
 */
function NewIdea() {
  const { state, m, pickIdea } = useShapeContext();
  const [text, setText] = useDraft(state.project.name, draftId());
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ text: string; images: string[]; at: string; before: Set<string> } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const now = useRef(text);
  now.current = text;
  const ideas = state.ideas ?? [];
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  // the board has the idea this message started: it's the one in view from here. Its own: a new Brainstorm whose words
  // are the ones sent, never one an Ask made at the same moment (T558)
  useEffect(() => {
    const made = sent && madeBy(sent, ideas, state.questions);
    if (made) pickIdea(made.id);
  }, [ideas, sent]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = () => {
    const words = text.trim();
    if (!words || !fits(words) || busy || sent) return;
    const mine = images;
    setSent({ text: words, images: mine, at: new Date().toISOString(), before: new Set(ideas.map(i => i.id)) });
    setText(''); setImages([]);
    void m.brainstorm(words, mine).then(went => {
      if (went) return;
      setSent(null);
      if (!now.current.trim()) setText(words);
      setImages(im => (im.length ? im : mine));
    });
  };
  const messages: Message[] = sent ? [
    { key: 'new', from: 'you', at: sent.at, text: sent.text, label: 'You', ...(sent.images.length ? { images: sent.images } : {}) },
    { key: 'new-waiting', from: 'pm', at: sent.at, text: '', waiting: true, label: ANSWERER },
  ] : NONE;
  return (
    // (swap: the thread's list is drawn only once the message is sent, so useFollow binds to it then, T558)
    <Frame kind="new" head={<Head title="New feature" />} messages={messages} swap={sent ? 'sent' : ''}
      foot={(
        <div className="chat-composer" data-chat-composer="new">
          <ChatInput ref={box} id="idea-chat-new" aria-label="A new feature" submitLabel="Send" data-reply-box
            placeholder={sent ? `Waiting for ${ANSWERER}…` : 'What’s on your mind?'} value={text} onChange={e => setText(e.target.value)} disabled={!!sent} onSubmit={send}
            error={fits(text) ? undefined : `This is ${text.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
          {!sent && <ImageField images={images} onImages={setImages} onBusy={setBusy} holds="A feature" />}
        </div>
      )}>
      {list => (sent
        ? <ThreadList listRef={list} messages={messages} />
        : <p className="chat-empty" data-chat-empty>Start anywhere. One line is enough.</p>)}
    </Frame>
  );
}

export function IdeaChat() {
  const { idea, fresh } = useShapeContext();
  if (fresh) return <NewIdea />;
  if (!idea) return (
    <Frame kind="none">
      {() => <p className="chat-empty" data-chat-empty>No feature picked. Pick one from {VIEW_NAMES.idea}, or press New.</p>}
    </Frame>
  );
  // keyed by the idea: its box, its Park dialog and its arrivals are its own
  return <IdeaThread key={idea.id} idea={idea} />;
}
