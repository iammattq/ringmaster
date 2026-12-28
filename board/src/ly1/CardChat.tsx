// A card's chat (T453, D-T447h): on every card's sheet (an idea, a queued card, a member's work, a done line), under the
// card's details: the designer talks with the card's host (T451, answered on the card's thread), whose reply streams in
// (card-chat-delta, connection.ts). When the host hears feedback for the builder it ends with a draft note (T452): an
// editable box under that answer, its buttons by the member's state: working, Send note; stopped, Send note (it waits for
// the next round) and Wake · <price>, which asks first; no member, Add to card. A note that changes the brief says so.
// Stop (danger) shows while the member is working or idle on the card: a confirm step with an empty box for the
// designer's own words, never the draft. Each note sent shows whether it went or is held.
// The look is QuestionThread's (its Bubble and Answer) and levain's ChatInput, pinned at the sheet's foot as the
// question's reply box is; on the phone the chat opens on a tap under the card's details. A member on two cards has a
// switch between their chats.
// One thread that follows the card (T503): the same on the idea, Queued, member and Completed windows, for the card's id
// and any id it had before a rename. Its first message is the card's filed words; the card's history (its board
// questions and looks with the designer's answers, its member's started, question, done and rebased lines, the PM's
// send-backs, its merge) runs through it as small dated event lines, never bubbles; the PM's replies (`ringmaster say`)
// are bubbles labelled PM.
import { Button, ChatInput, SegmentedControl, TextArea } from '@levain/ui-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CardChatBrief, CardChatLine, CardHistoryEntry, CardHistoryKind, CardNoteStatus } from '../../../core/types';
import { cardChat } from '../api';
import { CARD_DELTA, type CardDelta } from '../connection';
import { DialogBody, useKeyboardLift } from '../dialog';
import { money } from '../statsText';
import { useReadWhileShown } from './useReadWhileShown';
import { boxScroller, Bubble, Jumps, useFollow, when, type Message } from './QuestionThread';

/** The member's state on a card (T452's memberState): running and busy, idle at its prompt, its session ended, or none
 *  (not started, or merged). */
export type MemberState = NonNullable<CardChatBrief['state']>;
/** A card's chat in brief, with T452's builder: who, its state, whether it is on this card's branch, what a Wake costs,
 *  the held notes, and `reviewing` while the PM reviews its done. */
export type ChatBrief = CardChatBrief;
/** Where a note went (T452): to the member, held for its next round, kept on the card for its brief, or to the PM. */
export type NoteStatus = CardNoteStatus;
/** A thread line: the designer's, the host's (maybe with a draft note) or a note the designer sent (T452). */
export type ChatLine = CardChatLine;
export type CardAction =
  | { kind: 'card-chat'; id: string; text: string }
  | { kind: 'question-read'; id: string }
  | { kind: 'card-note'; id: string; text: string; scope: boolean }
  | { kind: 'card-wake'; id: string }
  | { kind: 'card-stop'; id: string; words: string }
  | { kind: 'card-pause'; id: string; words: string }
  | { kind: 'card-resume'; id: string };
/** A started card's pause, by its id: the designer's pause with their words, false while it runs; a card that isn't
 *  started has none, and no Pause. */
export type Pauses = Record<string, { at: string; why: string } | false>;
/** Posts a card chat's action (the board's act): true when the board took it. */
export type CardAct = (a: CardAction) => Promise<boolean>;

/** The longest message the chat takes (core/card-chat.mjs MAX_MESSAGE). */
export const MAX_MESSAGE = 4000;

/** A thread line's message key. */
const keyOf = (l: ChatLine, i: number) => `${l.from}-${i}-${l.at}`;

// a line of a card's chat asked for before its sheet is open (T1031, the Features list's search): `n` lines down its thread
let asked: { id: string; n: number } | null = null;
/** Card `id`'s chat opens on line `n` the next time its sheet does, and not on its newest. */
export const openCardAt = (id: string, n: number) => { asked = { id, n }; };

/** What a Task or Idea card was filed with (T482): its words and images, and when, from the + window. */
export type Filed = { id: string; text: string; images?: string[]; at: string };

/** The filed words as the thread's first message, the designer's (T482): drawn from the card itself, never saved to
 *  the thread, so the chat starts where the conversation did. Its key is the card's. */
export function filedMessage(f: Filed): Message {
  return { key: `filed-${f.id}`, from: 'you', at: f.at, text: f.text, ...(f.images?.length ? { images: f.images } : {}) };
}

/** A history entry on the thread (T503): a small dated event line, never a bubble. */
export type EventItem = { key: string; from: 'event'; at: string; kind: CardHistoryKind; text: string; full?: string };
/** Where the + conversation is folded (T506): the button that shows the `hidden` rest of it. */
export type FoldItem = { key: 'talk-fold'; from: 'fold'; hidden: number };
/** Where the + conversation starts and ends on the thread (T506 round 2): a small label over it naming its question,
 *  and a divider where the card's own chat starts. */
export type MarkItem = { key: 'talk-head' | 'talk-end'; from: 'mark'; text: string };
/** The thread's items: its messages (bubbles), the card's history (event lines), the conversation's fold and marks. */
export type ThreadItem = Message | EventItem | FoldItem | MarkItem;
export const isMessage = (m: ThreadItem): m is Message => m.from !== 'event' && m.from !== 'fold' && m.from !== 'mark';

/** How many of the + conversation's lines show before its fold (T506): the first question and its answer. */
export const TALK_SHOWN = 2;
/** The + conversation the card was made from (T506, the history's `talk` entries) as bubbles, in its order: the
 *  designer's on the right, the answers on the left under PM, a Brainstorm's conclusion under Conclusion; each whole. */
export function talkMessages(history: CardHistoryEntry[]): Message[] {
  return history.filter(e => e.kind === 'talk').map((e, i) => {
    const text = e.full ?? e.text;
    return e.who === 'you' ? { key: `talk-${i}`, from: 'you', at: e.at, text } : { key: `talk-${i}`, from: 'pm', label: e.who === 'conclusion' ? 'Conclusion' : 'PM', at: e.at, text };
  });
}

/** The thread's first message (T503): the filed words from the card's history (every window has them, the member's and
 *  Completed's too), else the sheet's own (T482's, there before the thread loads); another card's never. */
export function firstWords(id: string, history: CardHistoryEntry[], filed?: Filed | null): Filed | null {
  const h = history.find(e => e.kind === 'filed');
  if (h) return { id, text: h.text, at: h.at, ...(h.images?.length ? { images: h.images } : {}) };
  return filed && filed.id === id ? filed : null;
}

/** The thread as bubbles, oldest first: the designer's messages and notes on the right, the host's answers on the left
 *  under "Host", the PM's replies (T503) under "PM". While the designer's last message waits, the host's turn: the
 *  thinking mark, or `streamed` (the words so far) once they come; "Asking the PM" while the host waits on the PM (T444,
 *  the brief's `asking`). `filed` (T482): the card's own words first (firstWords); it never makes the host's turn wait.
 *  `history` (T503): the card's events, merged in by time; its filed entry is `filed`'s business. The + conversation it
 *  was made from (T506, its `talk` entries) comes right after the filed words, folded after TALK_SHOWN lines unless
 *  `allTalk`. */
export function chatMessages(lines: ChatLine[], brief?: ChatBrief | null, streamed = '', filed?: Filed | null, history: CardHistoryEntry[] = [], allTalk = false): ThreadItem[] {
  const said: Message[] = lines.map((l, i) => (l.from === 'host'
    ? { key: keyOf(l, i), from: 'pm', label: 'Host', at: l.at, text: l.failed ? (l.text || "The host couldn't answer this time. Send it again.") : l.text }
    : l.from === 'pm' ? { key: keyOf(l, i), from: 'pm', label: 'PM', at: l.at, text: l.text }
    : { key: keyOf(l, i), from: 'you', at: l.at, text: l.text }));
  const events: EventItem[] = history.filter(e => e.kind !== 'filed' && e.kind !== 'talk').map((e, i) => ({ key: `event-${e.kind}-${i}-${e.at}`, from: 'event', at: e.at, kind: e.kind, text: e.text, ...(e.full ? { full: e.full } : {}) }));
  // the two merged by time, each kept in its own order; an open item with no time (asked, waiting on the designer) is
  // now, so after every dated message, where cardHistory put it
  const out: ThreadItem[] = [];
  const time = (at: unknown) => String(at || '\uffff');
  let a = 0, b = 0;
  while (a < said.length || b < events.length) {
    if (b >= events.length || (a < said.length && time(said[a]!.at) <= time(events[b]!.at))) out.push(said[a++]!);
    else out.push(events[b++]!);
  }
  const conv = talkMessages(history), folded = !allTalk && conv.length > TALK_SHOWN + 1;
  if (conv.length) {
    // marked off (round 2): the label says where the talk came from (the filed words above it were written after it),
    // the divider where the card's own chat and history start, when anything follows
    const qid = history.find(e => e.kind === 'talk' && e.id)?.id;
    const head: MarkItem = { key: 'talk-head', from: 'mark', text: `From the conversation${qid ? ` ${qid}` : ''}` };
    const end: MarkItem[] = out.length ? [{ key: 'talk-end', from: 'mark', text: 'This card' }] : [];
    out.unshift(head, ...(folded ? [...conv.slice(0, TALK_SHOWN), { key: 'talk-fold', from: 'fold', hidden: conv.length - TALK_SHOWN } as FoldItem] : conv), ...end);
  }
  if (filed?.text.trim()) out.unshift(filedMessage(filed));
  // the talk is the designer's and the host's: a note or a PM reply (T503) answers nothing and waits on nothing
  // (and an old id's lines, T503: the card's before a rename, never waited on here)
  const talk = lines.filter(l => (l.from === 'you' || l.from === 'host') && !l.was);
  const waits = brief ? brief.waiting : talk.at(-1)?.from === 'you';
  // the host asking the PM (T444): "Asking the PM" until the reply comes, the words it streamed (its ask) not shown
  if (waits && talk.at(-1)?.from === 'you') out.push({ key: 'host-waiting', from: 'pm', label: 'Host', at: talk.at(-1)!.at, ...(brief?.asking ? { text: '', asking: true } : { text: streamed }), waiting: true });
  return out;
}

/** The draft note still open: the newest host answer's, when no note has been sent since it and the designer hasn't
 *  moved on (a later message of theirs). Its key, words and whether it changes the brief. */
export function openDraft(lines: ChatLine[]): { key: string; text: string; scope: boolean } | null {
  // a PM reply (T503) answers nothing: the draft above it stays open; a line from the card's old id (`was`, before a
  // rename) is shown, never acted on: no draft from it
  const i = lines.findLastIndex(x => x.from !== 'pm'), l = lines[i];
  return l?.from === 'host' && !l.was && l.draft?.trim() ? { key: keyOf(l, i), text: l.draft, scope: !!l.scope } : null;
}

/** Whether the member is stopped (idle at its prompt or its session ended): a note waits for its next round. */
export const stopped = (b?: ChatBrief | null) => b?.state === 'idle' || b?.state === 'exited';

/** A draft's buttons by the member's state: a working one, Send note; a stopped one, Send note (it waits) and Wake at
 *  its price; none, Add to card (it goes into the card's brief). While the PM reviews its done, Send note goes to the PM
 *  and nothing wakes (T452 refuses Wake then). */
export function draftButtons(b?: ChatBrief | null): { send: 'Send note' | 'Add to card'; waits: boolean; wake: string | null; toPm?: true } {
  if (b?.reviewing) return { send: 'Send note', waits: false, wake: null, toPm: true };
  if (!b?.state || b.state === 'none') return { send: 'Add to card', waits: false, wake: null };
  if (b.state === 'working') return { send: 'Send note', waits: false, wake: null };
  return { send: 'Send note', waits: true, wake: typeof b.price === 'number' ? `Wake · ${money(b.price)}` : 'Wake' };
}

/** Stop shows while the member is working or idle on this card (T452 step 7). */
export const canStop = (b?: ChatBrief | null) => !!b?.member && !!b.onCard && (b.state === 'working' || b.state === 'idle');

/** A note's mark under its bubble. */
export const noteWords: Record<NoteStatus, string> = {
  sent: 'Sent',
  held: 'Held for its next round',
  cancelled: 'Cancelled by a stop',
  card: 'On the card',
  pm: 'Sent to the PM',
};

/** Which of a member's cards its chat opens on: the one its session is on, else the first. */
export function pickCode(codes: string[], chats?: Record<string, ChatBrief>) {
  return codes.find(c => chats?.[c]?.onCard) ?? codes[0] ?? '';
}

/** A card's thread, fetched when the chat opens and again on every new board state (`stamp`, the state's cardChats: a
 *  fresh object each time a data file changes), so a done line, a merge or an answered look shows while the chat stays
 *  open (T503), and whenever its line count moves; the host's words as they stream. */
function useThread(id: string, open: boolean, brief?: ChatBrief | null, stamp?: unknown) {
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [history, setHistory] = useState<CardHistoryEntry[]>([]);
  const [error, setError] = useState('');
  const [streamed, setStreamed] = useState('');
  const n = brief?.n ?? 0, waiting = !!brief?.waiting;
  useEffect(() => { setLines(null); setHistory([]); setStreamed(''); }, [id]);
  useEffect(() => {
    if (!open || !id) return;
    let gone = false;
    cardChat(id).then(t => { if (gone) return; setLines(t.lines as ChatLine[]); setHistory(t.history); setError(''); }, e => { if (!gone) setError(String((e as Error)?.message ?? e)); });
    return () => { gone = true; };
  }, [id, open, n, stamp]);
  // the answer saved: its line replaces the streamed words
  useEffect(() => { if (!waiting) setStreamed(''); }, [waiting, n]);
  useEffect(() => {
    if (!open || !id) return;
    const on = (e: Event) => { const d = (e as CustomEvent<CardDelta>).detail; if (d?.id === id) setStreamed(d.text); };
    window.addEventListener(CARD_DELTA, on);
    return () => window.removeEventListener(CARD_DELTA, on);
  }, [id, open]);
  return { lines, history, error, streamed };
}

/** The draft note under the host's answer: an editable box and its buttons by the member's state; Wake asks first. */
export function DraftNote({ id, draft, brief, act, onDone }: { id: string; draft: { key: string; text: string; scope: boolean }; brief?: ChatBrief | null; act: CardAct; onDone: () => void }) {
  const [text, setText] = useState(draft.text);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const b = draftButtons(brief), who = brief?.member ?? 'the builder';
  // with no member the note goes into the card's brief
  const label = brief?.member ? `Note for ${brief.member}` : b.send === 'Add to card' ? 'Note for the card' : 'Note for the builder';
  const words = text.trim();
  const send = async () => { if (!words || busy) return; setBusy(true); const ok = await act({ kind: 'card-note', id, text: words, scope: draft.scope }); setBusy(false); if (ok) onDone(); };
  // Wake (D-T447g): the note held, then the member woken with it; only after the designer says yes to the price
  const wake = async () => { if (busy) return; setBusy(true); const ok = (!words || await act({ kind: 'card-note', id, text: words, scope: draft.scope })) && await act({ kind: 'card-wake', id }); setBusy(false); setConfirm(false); if (ok) onDone(); };
  return (
    <div className="mt-xs flex flex-col gap-xs rounded-[var(--radius-lg)] border border-[var(--color-border-default)] p-sm" data-draft-note={draft.scope ? 'scope' : 'plain'}>
      <TextArea id={`draft-${id}`} label={label} rows={3} value={text} onChange={e => setText(e.target.value)} disabled={busy} />
      {draft.scope && <p className="type-body-sm m-0" data-scope-flag><span className="flag you">Changes the brief</span>: check the wording</p>}
      {confirm ? (
        <div className="space-y-xs" data-wake-confirm>
          <p className="type-body-sm m-0 text-[var(--color-text-secondary)]">Wake {who} now with this note? {typeof brief?.price === 'number' ? `It costs about ${money(brief.price)}.` : ''}</p>
          <div className="flex flex-wrap gap-3xs">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void wake()}>Wake {who}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Not yet</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3xs">
          <Button size="sm" variant={b.wake ? 'outline' : 'primary'} disabled={!words || busy} onClick={() => void send()} data-draft-send>{b.send}</Button>
          {b.wake && <Button size="sm" variant="primary" disabled={busy} onClick={() => setConfirm(true)} data-draft-wake>{b.wake}</Button>}
          {b.waits && <span className="type-caption text-[var(--color-text-muted)]">Send note waits for its next round</span>}
          {b.toPm && <span className="type-caption text-[var(--color-text-muted)]">Goes to the PM: its review is running</span>}
        </div>
      )}
    </div>
  );
}

/** Stop (T452 step 7, T433): a confirm step with an empty box for the designer's own words, then Stop. */
export function StopStep({ id, member, act, onClose }: { id: string; member: string; act: CardAct; onClose: () => void }) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const stop = async () => { setBusy(true); const ok = await act({ kind: 'card-stop', id, words }); setBusy(false); if (ok) onClose(); };
  return (
    <div className="space-y-xs" data-stop-step>
      <TextArea id={`stop-${id}`} label={`Stop ${member} on ${id}: what should it do instead?`} rows={2} value={words} onChange={e => setWords(e.target.value)} disabled={busy}
        placeholder="In your own words" />
      <div className="flex flex-wrap gap-3xs">
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void stop()} data-stop-confirm>Stop {member}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/** Pause: a step for the designer's reason, then Pause. Its member, if one is on it, is told to commit and stop. */
export function PauseStep({ id, act, onClose }: { id: string; act: CardAct; onClose: () => void }) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const pause = async () => { setBusy(true); const ok = await act({ kind: 'card-pause', id, words }); setBusy(false); if (ok) onClose(); };
  return (
    <div className="space-y-xs" data-pause-step>
      <TextArea id={`pause-${id}`} label={`Pause ${id}: why does it wait?`} rows={2} value={words} onChange={e => setWords(e.target.value)} disabled={busy}
        placeholder="In your own words" />
      <div className="flex flex-wrap gap-3xs">
        <Button size="sm" variant="primary" disabled={busy || !words.trim()} onClick={() => void pause()} data-pause-confirm>Pause {id}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * A card's sheet with its chat: `children` (the card's details) and the thread scroll in the sheet's body; the chat's
 * input, the held notes' Wake and Stop stay at its foot. `ids`: the cards the chat can be on (a member's codes, with a
 * switch when there are two); `narrow`: the phone, where the chat opens on a tap under the details.
 */
export function CardChat({ ids, chats, act, narrow, bodyClass = 'space-y-sm', footer, filed, pauses, children }: {
  ids: string[]; chats?: Record<string, ChatBrief>; act: CardAct; narrow?: boolean; bodyClass?: string
  /** the started cards' pauses (pausesOf): Pause and Resume are offered for a card it names */ pauses?: Pauses
  /** a Task or Idea card's own words and images (T482): the thread's first message, when the chat is on that card */ filed?: Filed
  /** the sheet's own actions, under the details (they stay at the foot, above the chat's input) */ footer?: ReactNode
  children: ReactNode
}) {
  const [picked, setPicked] = useState(() => pickCode(ids, chats));
  const id = ids.includes(picked) ? picked : pickCode(ids, chats);
  // asked for at a line (the search): the phone's chat is open at once, and it shows once the chat has loaded
  const [line, setLine] = useState(() => (asked?.id === id ? asked.n : null));
  useEffect(() => { asked = null; }, []);
  const [shown, setShown] = useState(!narrow || line !== null);
  const open = shown || !narrow;
  const brief = chats?.[id] ?? null;
  const { lines, history, error, streamed } = useThread(id, open && !!id, brief, chats);
  // on screen, it's read (T1031), on every device
  useReadWhileShown(open && lines !== null && !!brief?.unread, () => void act({ kind: 'question-read', id }));
  const first = firstWords(id, history, filed);
  // the + conversation's fold (T506), open again on another card
  const [allTalk, setAllTalk] = useState(false);
  useEffect(() => { setAllTalk(false); }, [id]);
  const messages = chatMessages(lines ?? [], brief, streamed, first, history, allTalk);
  const said = messages.filter(isMessage);
  const draft = lines ? openDraft(lines) : null;
  const [doneDraft, setDoneDraft] = useState('');
  const [stopping, setStopping] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => { setSending(false); }, [brief?.n, brief?.waiting]);
  useKeyboardLift();
  const list = useRef<HTMLDivElement>(null);
  // QuestionThread's scrolling (T619): it opens on the newest message (again on another card's chat, a member's switch,
  // and once the chat has loaded), held there through the sheet's first moments (its focus on open, its rise); a message
  // sent goes to the top and the host's answer fills in under it, never chased
  useLayoutEffect(() => { setStopping(false); }, [id]);
  const follow = useFollow(list, el => boxScroller(el.closest<HTMLElement>('[data-dialog-scroll]')), said, `${open}|${id}|${lines === null}`, { settle: 600 });
  useEffect(() => {
    if (line === null || !lines) return;
    const l = lines[line], row = l && list.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(keyOf(l, line))}"]`);
    setLine(null);
    if (row) follow.toRow(row);
  }, [line, lines]); // eslint-disable-line react-hooks/exhaustive-deps
  // the phone's tap: the chat comes into view under the details
  const openChat = useCallback(() => { setShown(true); }, []);
  const waiting = !!brief?.waiting || sending;
  const tooLong = text.trim().length > MAX_MESSAGE;
  const send = async () => {
    const words = text.trim();
    if (!words || waiting || tooLong) return;
    setSending(true);
    setText('');
    const ok = await act({ kind: 'card-chat', id, text: words });
    if (!ok) { setSending(false); setText(t => t || words); }
  };
  const noteOf = new Map((lines ?? []).map((l, i) => [keyOf(l, i), l] as const));
  const member = brief?.member;
  const pause = id ? pauses?.[id] : undefined;
  const held = stopped(brief) ? brief?.held ?? 0 : 0;
  const wakeWord = draftButtons(brief).wake;
  const [wakeAsk, setWakeAsk] = useState(false);
  // a draft with its own Wake open: the foot's Wake hides, so one Wake shows at a time
  const draftOpen = !!draft && doneDraft !== draft.key;
  const footWake = held > 0 && !!wakeWord && !draftOpen;
  // the foot's ask closes while a draft is open, so it doesn't come back unasked once the draft is sent
  useEffect(() => { if (draftOpen) setWakeAsk(false); }, [draftOpen]);
  // no card (the PM's sheet): no chat
  const chatBody = open && !!id && (
    <section className="space-y-sm border-t border-[var(--color-border-subtle)] pb-md pt-sm" aria-label={`${id}'s chat`} data-card-chat={id}>
      <div className="flex flex-wrap items-center justify-between gap-xs">
        <h3 className="type-label m-0 text-[var(--color-text-muted)]">Chat about {id}</h3>
        {/* one chat per code (a member on two cards): the switch, its own card first */}
        {ids.length > 1 && <SegmentedControl id={`card-chat-code-${ids.join('-')}`} aria-label="Which card" size="sm" value={id} onChange={v => setPicked(String(v))}
          options={ids.map(c => ({ value: c, label: chats?.[c]?.onCard ? `${c} · on it` : c }))} />}
      </div>
      <div ref={list} className="flex flex-col gap-md" role="list" aria-label="Messages" data-card-chat-list>
        {lines?.length === 0 && !waiting && messages.length === 0 && <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Nothing yet. Ask the host about {id}: it reads the card, its brief and how the work is going.</p>}
        {messages.map(m => {
          if (m.from === 'fold') return (
            <div key={m.key} role="listitem">
              <button type="button" className="ref-button type-body-sm" onClick={() => setAllTalk(true)} data-talk-fold>Show the whole conversation ({m.hidden} more)</button>
            </div>
          );
          if (m.from === 'mark') return (
            <div key={m.key} role="listitem" className="type-caption flex items-center gap-xs text-[var(--color-text-muted)]" data-talk-mark={m.key === 'talk-head' ? 'head' : 'end'}>
              <span className="h-px flex-1 bg-[var(--color-border-subtle)]" aria-hidden />
              <span className="shrink-0">{m.text}</span>
              <span className="h-px flex-1 bg-[var(--color-border-subtle)]" aria-hidden />
            </div>
          );
          if (!isMessage(m)) return <div key={m.key} role="listitem"><EventLine e={m} /></div>;
          const l = noteOf.get(m.key);
          const note = l?.from === 'note' ? l : null;
          return (
            <div key={m.key} role="listitem" className="flex flex-col" data-line={m.key} data-note={note?.status}>
              <Bubble m={m} />
              {note && <NoteMark l={note} />}
              {draft && m.key === draft.key && doneDraft !== draft.key && <DraftNote key={draft.key} id={id} draft={draft} brief={brief} act={act} onDone={() => setDoneDraft(draft.key)} />}
            </div>
          );
        })}
        {/* under the filed words (T482), which come from the card and need no load */}
        {lines === null && !error && <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Loading the chat…</p>}
        {error && <p className="type-body-sm m-0 text-[var(--color-text-muted)]" data-card-chat-error>The chat didn't load: {error}</p>}
      </div>
      <Jumps {...follow} dock />
    </section>
  );
  return (
    <>
      <DialogBody className={bodyClass}>
        {children}
        {narrow && !shown && id && (
          <button type="button" className="ref-button type-body-sm" onClick={openChat} data-card-chat-open>
            Chat about {id}{brief?.n ? ` (${brief.n})` : ''}
          </button>
        )}
        {chatBody}
      </DialogBody>
      {footer}
      {open && id && (
        <div className="space-y-xs" data-card-chat-foot>
          {pausing ? <PauseStep id={id} act={act} onClose={() => setPausing(false)} /> : stopping && member ? <StopStep id={id} member={member} act={act} onClose={() => setStopping(false)} /> : (
            (held > 0 || canStop(brief) || pause !== undefined) && (
              <div className="flex flex-wrap items-center gap-3xs" data-card-chat-member>
                {held > 0 && <span className="type-caption text-[var(--color-text-muted)]" data-held-count>{held === 1 ? '1 note' : `${held} notes`} held for {member}'s next round</span>}
                {footWake && !wakeAsk && <Button size="sm" variant="outline" onClick={() => setWakeAsk(true)} data-held-wake>{wakeWord}</Button>}
                {footWake && wakeAsk && <>
                  <Button size="sm" variant="primary" onClick={() => { setWakeAsk(false); void act({ kind: 'card-wake', id }); }} data-held-wake-confirm>Wake {member}{typeof brief?.price === 'number' ? ` for about ${money(brief.price)}` : ''}</Button>
                  <Button size="sm" variant="outline" onClick={() => setWakeAsk(false)}>Not yet</Button>
                </>}
                {pause && <span className="type-caption text-[var(--color-text-muted)]" data-card-paused>Paused: {pause.why}</span>}
                <span className="ml-auto flex flex-wrap gap-3xs">
                  {pause ? <Button size="sm" variant="primary" onClick={() => void act({ kind: 'card-resume', id })} data-card-resume>Resume</Button>
                    : pause === false && <Button size="sm" variant="outline" onClick={() => setPausing(true)} data-card-pause>Pause</Button>}
                  {canStop(brief) && <Button size="sm" variant="danger" onClick={() => setStopping(true)} data-card-stop>Stop {member}</Button>}
                </span>
              </div>
            )
          )}
          <ChatInput id={`card-chat-${id}`} aria-label={`Message about ${id}`} submitLabel="Send" data-card-chat-input
            placeholder={brief?.asking ? 'The host is asking the PM…' : waiting ? 'The host is answering…' : `Ask about ${id}, or say what should change`}
            value={text} onChange={e => setText(e.target.value)} disabled={waiting}
            onSubmit={() => void send()}
            error={tooLong ? `This message is ${text.trim().length.toLocaleString('en-CA')} characters; the most is ${MAX_MESSAGE.toLocaleString('en-CA')}.` : undefined} />
        </div>
      )}
    </>
  );
}

/** Each history kind's word on its event line (T503). */
export const eventWords: Record<CardHistoryKind, string> = {
  filed: 'Filed', taken: 'Taken into work', decide: 'You decided', look: 'Your look', asked: 'Asked you', started: 'Started', question: 'Question',
  done: 'Done', rebased: 'Rebased', blocked: 'Blocked', answer: 'PM answered', back: 'Sent back', merged: 'Merged', finished: 'Finished', closed: 'Closed', talk: 'Talk',
};

/** A history entry (T503): one small dated line across the thread, its kind's word first, the whole text a tap away when
 *  the line is cut. Never a bubble, so it reads as what happened, not as talk. */
export function EventLine({ e }: { e: EventItem }) {
  const line = (
    <span className="flex min-w-0 flex-1 items-baseline gap-2xs">
      <span className="shrink-0 font-medium text-[var(--color-text-secondary)]">{eventWords[e.kind] ?? e.kind}</span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{e.text}{e.full && <span className="ml-2xs underline decoration-dotted" data-event-more>More</span>}</span>
      {e.at && <time dateTime={e.at} title={new Date(e.at).toLocaleString('en-CA')} className="shrink-0 text-[var(--color-text-faint)]">{when(e.at)}</time>}
    </span>
  );
  return (
    <div className="type-caption border-l-2 border-[var(--color-border-default)] py-3xs pl-xs text-[var(--color-text-muted)]" data-event={e.kind}>
      {e.full ? (
        <details data-event-full>
          <summary className="flex cursor-pointer list-none items-baseline gap-2xs [&::-webkit-details-marker]:hidden">{line}</summary>
          <p className="type-body-sm m-0 mt-3xs whitespace-pre-wrap text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{e.full}</p>
        </details>
      ) : <div className="flex">{line}</div>}
    </div>
  );
}

/** A note's mark on its own row under the bubble and its time: where it went, and a scope note flagged. */
function NoteMark({ l }: { l: Extract<ChatLine, { from: 'note' }> }) {
  const status = l.status;
  return (
    <span className="type-caption mt-3xs flex max-w-[85%] flex-wrap items-baseline justify-end gap-2xs self-end pr-2xs" data-note-mark={status}>
      <span className="font-medium text-[var(--color-text-muted)]">Note{l.member ? ` to ${l.member}` : ''}</span>
      <span className={'flag ' + (status === 'held' ? 'waiting' : '')}>{noteWords[status]}</span>
      {l.scope && <span className="flag you" data-note-scope>Changes the brief</span>}
    </span>
  );
}
