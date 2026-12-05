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
import { Button, ChatInput, SegmentedControl, TextArea } from '@levain/ui-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CardChatBrief, CardChatLine, CardNoteStatus } from '../../../core/types';
import { cardChat } from '../api';
import { CARD_DELTA, type CardDelta } from '../connection';
import { DialogBody, useKeyboardLift } from '../dialog';
import { money } from '../statsText';
import { Bubble, follows, type Message } from './QuestionThread';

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
  | { kind: 'card-note'; id: string; text: string; scope: boolean }
  | { kind: 'card-wake'; id: string }
  | { kind: 'card-stop'; id: string; words: string };
/** Posts a card chat's action (the board's act): true when the board took it. */
export type CardAct = (a: CardAction) => Promise<boolean>;

/** The longest message the chat takes (core/card-chat.mjs MAX_MESSAGE). */
export const MAX_MESSAGE = 4000;

/** A thread line's message key. */
const keyOf = (l: ChatLine, i: number) => `${l.from}-${i}-${l.at}`;

/** The thread as bubbles, oldest first: the designer's messages and notes on the right, the host's answers on the left
 *  under "Host". While the designer's last message waits, the host's turn: the thinking mark, or `streamed` (the words
 *  so far) once they come. */
export function chatMessages(lines: ChatLine[], brief?: ChatBrief | null, streamed = ''): Message[] {
  const out: Message[] = lines.map((l, i) => (l.from === 'host'
    ? { key: keyOf(l, i), from: 'pm', label: 'Host', at: l.at, text: l.failed ? (l.text || "The host couldn't answer this time. Send it again.") : l.text }
    : { key: keyOf(l, i), from: 'you', at: l.at, text: l.text }));
  const talk = lines.filter(l => l.from !== 'note');
  const waits = brief ? brief.waiting : talk.at(-1)?.from === 'you';
  if (waits && talk.at(-1)?.from === 'you') out.push({ key: 'host-waiting', from: 'pm', label: 'Host', at: talk.at(-1)!.at, text: streamed, waiting: true });
  return out;
}

/** The draft note still open: the newest host answer's, when no note has been sent since it and the designer hasn't
 *  moved on (a later message of theirs). Its key, words and whether it changes the brief. */
export function openDraft(lines: ChatLine[]): { key: string; text: string; scope: boolean } | null {
  const i = lines.length - 1, l = lines[i];
  return l?.from === 'host' && l.draft?.trim() ? { key: keyOf(l, i), text: l.draft, scope: !!l.scope } : null;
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
export const noteWords: Record<NoteStatus, string> = { sent: 'Sent', held: 'Held for its next round', card: 'On the card', pm: 'Sent to the PM' };

/** Which of a member's cards its chat opens on: the one its session is on, else the first. */
export function pickCode(codes: string[], chats?: Record<string, ChatBrief>) {
  return codes.find(c => chats?.[c]?.onCard) ?? codes[0] ?? '';
}

/** A card's thread, fetched when the chat opens and again whenever its line count moves; the host's words as they stream. */
function useThread(id: string, open: boolean, brief?: ChatBrief | null) {
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [error, setError] = useState('');
  const [streamed, setStreamed] = useState('');
  const n = brief?.n ?? 0, waiting = !!brief?.waiting;
  useEffect(() => { setLines(null); setStreamed(''); }, [id]);
  useEffect(() => {
    if (!open || !id) return;
    let gone = false;
    cardChat(id).then(l => { if (gone) return; setLines(l as ChatLine[]); setError(''); }, e => { if (!gone) setError(String((e as Error)?.message ?? e)); });
    return () => { gone = true; };
  }, [id, open, n]);
  // the answer saved: its line replaces the streamed words
  useEffect(() => { if (!waiting) setStreamed(''); }, [waiting, n]);
  useEffect(() => {
    if (!open || !id) return;
    const on = (e: Event) => { const d = (e as CustomEvent<CardDelta>).detail; if (d?.id === id) setStreamed(d.text); };
    window.addEventListener(CARD_DELTA, on);
    return () => window.removeEventListener(CARD_DELTA, on);
  }, [id, open]);
  return { lines, error, streamed };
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

/**
 * A card's sheet with its chat: `children` (the card's details) and the thread scroll in the sheet's body; the chat's
 * input, the held notes' Wake and Stop stay at its foot. `ids`: the cards the chat can be on (a member's codes, with a
 * switch when there are two); `narrow`: the phone, where the chat opens on a tap under the details.
 */
export function CardChat({ ids, chats, act, narrow, bodyClass = 'space-y-sm', footer, children }: {
  ids: string[]; chats?: Record<string, ChatBrief>; act: CardAct; narrow?: boolean; bodyClass?: string
  /** the sheet's own actions, under the details (they stay at the foot, above the chat's input) */ footer?: ReactNode
  children: ReactNode
}) {
  const [picked, setPicked] = useState(() => pickCode(ids, chats));
  const id = ids.includes(picked) ? picked : pickCode(ids, chats);
  const [shown, setShown] = useState(!narrow);
  const open = shown || !narrow;
  const brief = chats?.[id] ?? null;
  const { lines, error, streamed } = useThread(id, open && !!id, brief);
  const messages = chatMessages(lines ?? [], brief, streamed);
  const draft = lines ? openDraft(lines) : null;
  const [doneDraft, setDoneDraft] = useState('');
  const [stopping, setStopping] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => { setSending(false); }, [brief?.n, brief?.waiting]);
  useKeyboardLift();
  const list = useRef<HTMLDivElement>(null);
  // open on the newest message (QuestionThread's): stuck to the end until the reader scrolls up
  const stick = useRef(true);
  // another card's chat (a member's switch): it opens on its newest message too
  // (a layout effect, before the one below that follows the newest)
  useLayoutEffect(() => { setStopping(false); stick.current = true; }, [id]);
  const toEnd = () => { const box = list.current?.closest<HTMLElement>('[data-dialog-scroll]'); if (box) box.scrollTop = box.scrollHeight; };
  // the newest in view when the reader is there already or the designer just sent (QuestionThread's follows); the words
  // streaming in keep it there
  const last = messages.at(-1);
  useLayoutEffect(() => { if (follows(stick.current, messages)) { stick.current = true; toEnd(); } }, [messages.length, last?.key, last?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (stick.current && streamed) toEnd(); }, [streamed]);
  useEffect(() => {
    const el = list.current, box = el?.closest<HTMLElement>('[data-dialog-scroll]');
    if (!el || !box) return;
    // the sheet's first moments (its focus on open, its rise) scroll the body too: held at the end through them
    const settled = performance.now() + 600;
    const onScroll = () => {
      if (performance.now() < settled) { if (stick.current) toEnd(); return; }
      stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    // the thread loading, a draft opening, the sheet resizing: still at the end while stuck there
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (stick.current) toEnd(); });
    ro?.observe(el); ro?.observe(box);
    const late = setTimeout(() => { if (stick.current) toEnd(); }, 650);
    return () => { box.removeEventListener('scroll', onScroll); ro?.disconnect(); clearTimeout(late); };
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // the phone's tap: the chat comes into view under the details
  const openChat = useCallback(() => { setShown(true); stick.current = true; requestAnimationFrame(toEnd); }, []);
  const waiting = !!brief?.waiting || sending;
  const tooLong = text.trim().length > MAX_MESSAGE;
  const send = async () => {
    const words = text.trim();
    if (!words || waiting || tooLong) return;
    setSending(true); stick.current = true;
    setText('');
    const ok = await act({ kind: 'card-chat', id, text: words });
    if (!ok) { setSending(false); setText(t => t || words); }
  };
  const noteOf = new Map((lines ?? []).map((l, i) => [keyOf(l, i), l] as const));
  const member = brief?.member;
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
        {lines === null && !error && <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Loading the chat…</p>}
        {error && <p className="type-body-sm m-0 text-[var(--color-text-muted)]" data-card-chat-error>The chat didn't load: {error}</p>}
        {lines?.length === 0 && !waiting && <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Nothing yet. Ask the host about {id}: it reads the card, its brief and how the work is going.</p>}
        {messages.map(m => {
          const l = noteOf.get(m.key);
          const note = l?.from === 'note' ? l : null;
          return (
            <div key={m.key} role="listitem" className="flex flex-col" data-note={note?.status}>
              <Bubble m={m} />
              {note && <NoteMark l={note} />}
              {draft && m.key === draft.key && doneDraft !== draft.key && <DraftNote key={draft.key} id={id} draft={draft} brief={brief} act={act} onDone={() => setDoneDraft(draft.key)} />}
            </div>
          );
        })}
      </div>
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
          {stopping && member ? <StopStep id={id} member={member} act={act} onClose={() => setStopping(false)} /> : (
            (held > 0 || canStop(brief)) && (
              <div className="flex flex-wrap items-center gap-3xs" data-card-chat-member>
                {held > 0 && <span className="type-caption text-[var(--color-text-muted)]" data-held-count>{held === 1 ? '1 note' : `${held} notes`} held for {member}'s next round</span>}
                {footWake && !wakeAsk && <Button size="sm" variant="outline" onClick={() => setWakeAsk(true)} data-held-wake>{wakeWord}</Button>}
                {footWake && wakeAsk && <>
                  <Button size="sm" variant="primary" onClick={() => { setWakeAsk(false); void act({ kind: 'card-wake', id }); }} data-held-wake-confirm>Wake {member}{typeof brief?.price === 'number' ? ` for about ${money(brief.price)}` : ''}</Button>
                  <Button size="sm" variant="outline" onClick={() => setWakeAsk(false)}>Not yet</Button>
                </>}
                {canStop(brief) && <span className="ml-auto"><Button size="sm" variant="danger" onClick={() => setStopping(true)} data-card-stop>Stop {member}</Button></span>}
              </div>
            )
          )}
          <ChatInput id={`card-chat-${id}`} aria-label={`Message about ${id}`} submitLabel="Send" data-card-chat-input
            placeholder={waiting ? 'The host is answering…' : `Ask about ${id}, or say what should change`}
            value={text} onChange={e => setText(e.target.value)} disabled={waiting}
            onSubmit={() => void send()}
            error={tooLong ? `This message is ${text.trim().length.toLocaleString('en-CA')} characters; the most is ${MAX_MESSAGE.toLocaleString('en-CA')}.` : undefined} />
        </div>
      )}
    </>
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
