// T173: the board on a bad connection. Pure, so the tests reach it (test/board-connection.test.ts); api.ts, update.ts
// and the header (ly1/Board.tsx) use it.
//
// The page keeps the last board it had and says it's offline after OFFLINE_LINE_MS without the live socket. The socket
// retries with a backoff capped at SOCKET_RETRY.max (so it's live again within a few seconds of the network's return,
// sooner on the browser's `online` and on coming back into view), and is taken for dead when nothing arrives for
// SILENT_MS (the server's pulse comes every 3 s; a socket on a dropped link can stay "open" for minutes) or it doesn't
// open within OPEN_TIMEOUT_MS. An action the network loses says so where the designer is, and what was typed stays.
import type { BoardAction } from '../../core/types';

/** How long the socket may be down before the header says so: a blip, a server restart, says nothing. */
export const OFFLINE_LINE_MS = 3000;
/** The header's line. */
export const OFFLINE_TEXT = 'Offline, reconnecting…';
/** Silence on an open socket this long and it's taken for dead (two missed pulses and some slack). */
export const SILENT_MS = 8000;
/** A socket that hasn't opened in this long is given up on and asked again at once (the wait was its backoff): on a
 *  dropped link a new connection hangs rather than fails, so this bounds the return once the link is back. */
export const OPEN_TIMEOUT_MS = 6000;
/** The first load's request: the whole board, so longer than an open (a slow link). */
export const LOAD_TIMEOUT_MS = 20_000;
/** An action with no answer in this long is reported as maybe lost; its text stays. */
export const ACTION_TIMEOUT_MS = 20_000;
/** The socket's retries, and the first load's. */
export const SOCKET_RETRY = { base: 500, max: 5000 };
/** How long a press no board answered is sent again for (T908), and the waits between: nothing listened for up to 2.7 s in a
 *  hand-over when this was measured. */
export const PRESS_AGAIN_MS = 6000;
export const PRESS_RETRY = { base: 250, max: 1000 };
/** The update check's retries after the new page didn't answer (update.ts). */
export const UPDATE_RETRY = { base: 1000, max: 30_000 };

/** The wait before the next try after `failures` failures in a row: base, doubling, capped at max. */
export function retryAfter(failures: number, { base, max }: { base: number; max: number }): number {
  return Math.min(max, base * 2 ** Math.max(0, failures - 1));
}

/** Whether a socket that last heard something at `lastHeard` should be dropped and asked again. */
export const silent = (lastHeard: number, now: number) => now - lastHeard >= SILENT_MS;

/** Why an action didn't go through: no network (refused at once, or the request failed), or no answer in time. */
export type Lost = 'offline' | 'timeout';

/** What the designer was doing, for the line that says it didn't go through; `typed`: there's text the page kept. */
function what(a: BoardAction): { it: string; typed: boolean } {
  // a card chat's actions (T451, T453; T452's note, wake and stop): not in BoardAction's union before them
  const c = a as unknown as { kind: string; id?: string };
  switch (c.kind) {
    case 'card-chat': return { it: `Your message on ${c.id}`, typed: true };
    case 'card-note': return { it: `Your note to ${c.id}'s builder`, typed: true };
    case 'card-wake': return { it: `Wake on ${c.id}`, typed: false };
    case 'card-stop': return { it: `Stop on ${c.id}`, typed: true };
    case 'card-pause': return { it: `Pause on ${c.id}`, typed: true };
    case 'card-resume': return { it: `Resume on ${c.id}`, typed: false };
  }
  switch (a.kind) {
    case 'answer': return { it: `Your answer to ${a.id}`, typed: true };
    case 'answers': return { it: `Your answers to ${a.answers.map(x => x.id).join(' and ')}`, typed: true };
    case 'todo': return { it: 'Your new feature', typed: true };
    case 'task': return { it: 'Your new task', typed: true };
    // the edit dialog has closed with its text: nothing kept to claim
    case 'edit': return { it: `Your edit to ${a.id}`, typed: false };
    case 'question':
      if ('followUp' in a) return { it: `Your response on ${a.followUp}`, typed: true };
      if ('about' in a) return { it: `Assess on ${a.about}`, typed: false };
      if ('makeIdea' in a) return { it: `Make a feature from ${a.makeIdea}`, typed: false };
      if ('makeTask' in a) return { it: `Make a task from ${a.makeTask}`, typed: false };
      if ('makeStudy' in a) return { it: `Make a study from ${a.makeStudy}`, typed: false };
      return { it: 'Your question', typed: true };
    case 'idea-model': return { it: `Your change of model on ${a.id}`, typed: false };
    case 'idea-join': return { it: `Joining ${a.id} to ${a.into}`, typed: false };
    case 'idea-unjoin': return { it: `Undoing the join of ${a.id}`, typed: false };
    case 'idea-rename': return { it: `The title of ${a.id}`, typed: true };
    default: return { it: 'That change', typed: false };
  }
}

/** The line for an action the network lost: what it was, that it didn't go through, why, and that the text is kept. */
export function lostLine(a: BoardAction, why: Lost): string {
  const { it, typed } = what(a);
  if (why === 'timeout') {
    return `${it} may not have gone through: the board didn't answer.` + (typed ? ' What you typed is kept; check the board before sending it again.' : ' Check the board before trying again.');
  }
  return `${it} didn't go through: the board can't be reached.` + (typed ? ' What you typed is kept; send it again once the board is back.' : ' Try again once the board is back.');
}

/** A card host's reply so far (T451's `card-chat-delta`), passed on to the open card chat (T453) as a window event of this
 *  name, its detail { id, text }. */
export const CARD_DELTA = 'rm-card-chat-delta';
export type CardDelta = { id: string; text: string };

/** A live message that is a card chat's delta, as { id, text }; anything else null. */
export function cardDeltaOf(m: unknown): CardDelta | null {
  const d = m as { type?: unknown; id?: unknown; text?: unknown } | null;
  return d && d.type === 'card-chat-delta' && typeof d.id === 'string' && typeof d.text === 'string' ? { id: d.id, text: d.text } : null;
}

/** Passes a card chat's delta on to the page (`to`: the window); true when it was one. */
export function passDelta(m: unknown, to: EventTarget): boolean {
  const d = cardDeltaOf(m);
  if (d) to.dispatchEvent(new CustomEvent<CardDelta>(CARD_DELTA, { detail: d }));
  return !!d;
}

/** On `online` or coming back into view, a socket not heard from in this long (more than one pulse) is asked again now. */
export const WAKE_STALE_MS = 4500;

/** What keepLive needs of a WebSocket (the tests pass a fake). */
export interface SocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  close(code?: number): void;
}
const CONNECTING = 0, OPEN = 1;
/** Why the page let a socket go, as its close code (T908): the server's journal says it (core/board/ws.mjs PAGE_CLOSED). */
const CLOSED = { silent: 4001, offline: 4002, woke: 4003 };

export interface LiveOptions {
  /** The first load (GET /api/state): true when it brought a board (the socket starts), false when the reply wasn't one
   *  (it stops: the caller says why); a rejection is retried with the backoff. Null when the board is in hand. */
  load: (() => Promise<boolean>) | null;
  /** A new socket to the server. */
  open: () => SocketLike;
  onMessage: (data: unknown) => void;
  /** The socket opened (true) or is gone (false). */
  onConnected: (up: boolean) => void;
  /** The first load failed; it's asked again. */
  onLoadError: (e: unknown) => void;
  /** Where `online`, `offline` and `visibilitychange` arrive: the window and the document. */
  win: EventTarget;
  doc: EventTarget & { visibilityState: string };
}

/**
 * The board's link to the server, kept up on a bad connection (T173): the first load, asked again until it answers; then
 * the live socket, asked again with a backoff (SOCKET_RETRY) whenever it closes or goes silent for SILENT_MS, and at once
 * when it doesn't open in OPEN_TIMEOUT_MS; and at once on `online` or on coming back into view when it hasn't been heard from in
 * WAKE_STALE_MS. `offline` drops it at once (the header can say so). Returns the stop.
 */
export function keepLive(o: LiveOptions): () => void {
  let ws: SocketLike | null = null, stopped = false, started = !o.load, loading = false, failures = 0, lastHeard = Date.now();
  let wait: ReturnType<typeof setTimeout> | undefined;
  const later = () => { clearTimeout(wait); if (!stopped) wait = setTimeout(go, retryAfter(++failures, SOCKET_RETRY)); };
  /** Lets go of the socket without its close asking again (the caller decides when). */
  const drop = (code?: number) => {
    const w = ws;
    ws = null;
    if (w) { w.onopen = w.onmessage = w.onclose = null; try { w.close(code); } catch {} o.onConnected(false); }
  };
  const connect = () => {
    drop();
    const me = o.open();
    ws = me;
    const opening = setTimeout(() => { if (ws === me && me.readyState !== OPEN) { drop(); clearTimeout(wait); go(); } }, OPEN_TIMEOUT_MS);
    me.onmessage = ev => { lastHeard = Date.now(); o.onMessage(ev.data); };
    me.onopen = () => { clearTimeout(opening); failures = 0; lastHeard = Date.now(); o.onConnected(true); };
    me.onclose = () => { clearTimeout(opening); if (ws !== me) return; ws = null; o.onConnected(false); later(); };
  };
  function go() {
    if (stopped) return;
    // once there's a board, each socket brings the state as it connects
    if (started) { connect(); return; }
    if (loading || !o.load) return;
    loading = true;
    o.load().then(ok => { loading = false; if (stopped || !ok) return; started = true; failures = 0; connect(); },
      e => { loading = false; if (stopped) return; o.onLoadError(e); later(); });
  }
  // the network back, or the page back in view (a Home Screen app resumed): asked again now, not at the backoff's end
  const wake = () => {
    if (stopped || o.doc.visibilityState === 'hidden') return;
    if (ws?.readyState === OPEN && Date.now() - lastHeard < WAKE_STALE_MS) return;
    if (ws?.readyState === CONNECTING) return;
    failures = 0;
    clearTimeout(wait);
    drop(CLOSED.woke);
    go();
  };
  // the browser knows it's offline: said now; the retries go on
  const offline = () => { if (stopped || !ws) return; drop(CLOSED.offline); later(); };
  // an open socket gone silent is dead (a dropped link can leave it "open" for minutes)
  const watchdog = setInterval(() => { if (ws?.readyState === OPEN && silent(lastHeard, Date.now())) { drop(CLOSED.silent); later(); } }, 1000);
  o.win.addEventListener('online', wake);
  o.win.addEventListener('offline', offline);
  o.doc.addEventListener('visibilitychange', wake);
  go();
  return () => {
    stopped = true;
    clearTimeout(wait);
    clearInterval(watchdog);
    o.win.removeEventListener('online', wake);
    o.win.removeEventListener('offline', offline);
    o.doc.removeEventListener('visibilitychange', wake);
    const w = ws;
    ws = null;
    if (w) { w.onopen = w.onmessage = w.onclose = null; w.close(); }
  };
}
