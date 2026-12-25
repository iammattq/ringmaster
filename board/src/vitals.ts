// The PM's vitals in the header (specs/BOARD.md, "PM vitals in the header"; D273, D274): what the words, glyph and
// colours are for a state from the server (core/board/pm.mjs). The line itself is ly1/PmVitals.tsx.
import type { BoardState, Live, PmStuck, PmVitals } from '../../core/types';
import type { Status } from './ly1/status';

/** The state's glyph (status.tsx) and word: working turns, idle is still, waiting on you is amber. */
export const PM_STATE: Record<PmVitals['state'], { status: Status; word: string }> = {
  working: { status: 'active', word: 'working' },
  idle: { status: 'idle', word: 'idle' },
  waiting: { status: 'you', word: 'waiting on you' },
  // T172: no PM session while Restart anyway runs (the old one ended, the fresh one not yet live) or just after
  down: { status: 'idle', word: 'not running' },
};

/** T63 (replacing D322's red at 350k and T47's 500k cap): the context is amber from 250k tokens, red from 300k; the ring
 *  and bar fill against CAP, 350k. (The PM compacts itself from 200k, D-T81context.) */
export const AMBER = 250_000, RED = 300_000, CAP = 350_000;
export const tokenTone = (n: number): 'red' | 'amber' | null => (n >= RED ? 'red' : n >= AMBER ? 'amber' : null);
/** How full the context is, 0 to 1, against CAP: past the cap it stays full. */
export const contextFill = (n: number) => Math.min(1, Math.max(0, n / CAP));

/** "142k", "1.2M"; under a thousand as it is. */
export function tokens(n: number) {
  if (n < 1000) return String(n);
  if (n < 999_500) return Math.round(n / 1000) + 'k';
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
}

/** The conversation's cost so far (D303): "$3.20", "$148" from $100 up. */
export const dollars = (n: number) => (n >= 100 ? '$' + Math.round(n) : '$' + n.toFixed(2));

/** The newer of the two readings: the state's (when it was read) or the pulse's (every few seconds). */
export function pmOf(state: BoardState, live: Live | null): PmVitals | null {
  if (live && live.pm !== undefined && live.at * 1000 >= Date.parse(state.at) - 1000) return live.pm;
  return state.pm ?? null;
}

/** Restart PM (T50): what the vitals show for it. Offered only when the context is red (T150; D327's offer after the
 *  session's second compaction is gone); while a restart runs, its step (the doorbell writes it, doorbell/hooks/restart.ts); its outcome for two
 *  minutes after. A running step not written again for a minute is a restart nobody is carrying out any more.
 *  T172: a stuck PM (pm.stuck: 5 minutes at a prompt or dialog, or an `asked` nobody picked up) is offered Restart anyway
 *  instead, whatever its context; a forced restart's steps (`ending`, `opening`) are the board's own, so a stale one is
 *  the board's silence, not the doorbell's. */
export type RestartView =
  | { kind: 'offer' }
  | { kind: 'stuck'; stuck: PmStuck }
  | { kind: 'running'; text: string; short: string }
  | { kind: 'done'; forced?: boolean; start?: boolean }
  | { kind: 'stopped'; why: string }
  | null;
type Running = 'asked' | 'waiting' | 'handoff' | 'restarting' | 'ending' | 'opening';
export const RESTART_STEP: Record<Running, string> = {
  asked: 'Waiting for the PM…',
  waiting: 'Waiting for the PM…',
  handoff: 'Updating the handoff…',
  restarting: 'Restarting…',
  ending: 'Ending the stuck PM…',
  opening: 'Opening a fresh PM…',
};
/** D-T50words: the same steps in the header's line, short enough that the line never drops to the icon at 1440; the
 *  full words stay in the button's title and accessible name, and in the popover's row. */
export const RESTART_SHORT: typeof RESTART_STEP = { asked: 'Waiting…', waiting: 'Waiting…', handoff: 'Handoff…', restarting: 'Restarting…', ending: 'Ending…', opening: 'Opening…' };
const RECENT_MS = 2 * 60_000, STALE_MS = 60_000;
export const restartOffered = (pm: PmVitals) => !!pm.stuck || (pm.tokens ?? 0) >= RED;
export function restartView(pm: PmVitals, now: number): RestartView {
  const r = pm.restart;
  // Start the PM's record (T954): its steps are StartPm's (startView), only its end shows here
  if (r?.start) {
    if (r.step === 'done' && pm.state !== 'down' && now - Date.parse(r.updated) < RECENT_MS) return { kind: 'done', start: true };
  } else if (r) {
    const age = now - Date.parse(r.updated || r.at);
    if (r.step in RESTART_STEP) {
      if (age < STALE_MS) { const k = r.step as Running; return { kind: 'running', text: RESTART_STEP[k], short: RESTART_SHORT[k] }; }
      if (age < STALE_MS + RECENT_MS) return { kind: 'stopped', why: r.forced ? 'Nothing heard from the board for a minute' : r.step === 'asked' ? "The PM's doorbell didn't pick it up" : "Nothing heard from the PM's doorbell for a minute" };
    } else if (age < RECENT_MS) {
      return r.step === 'done' ? { kind: 'done', ...(r.forced ? { forced: true } : {}) } : { kind: 'stopped', why: r.why || 'It stopped' };
    }
  }
  if (pm.stuck) return { kind: 'stuck', stuck: pm.stuck };
  return restartOffered(pm) ? { kind: 'offer' } : null;
}

/** Start the PM (T954): what the strip shows under its head. Offered with no PM running; its steps while the board opens
 *  the window (`opened`: it named the window's unit, or OPENED_MS passed: where there is no systemd nothing names it, and
 *  one that didn't open has said so by then); why, once it stopped. Null while a PM runs, or a restart opens one. */
export type StartView = { kind: 'offer' } | { kind: 'starting'; opened: boolean } | { kind: 'stopped'; why: string } | null;
const OPENED_MS = 7000;
export function startView(pm: PmVitals | null, now: number): StartView {
  if (!pm) return { kind: 'offer' };
  if (pm.state !== 'down') return null;
  const r = pm.restart;
  if (!r || r.step === 'done') return { kind: 'offer' };
  const running = r.step in RESTART_STEP, stale = running && now - Date.parse(r.updated) >= STALE_MS;
  if (!r.start) return running && !stale ? null : { kind: 'offer' };
  if (stale) return { kind: 'stopped', why: 'Nothing heard from the board for a minute.' };
  if (running) return { kind: 'starting', opened: !!r.unit || now - Date.parse(r.at) >= OPENED_MS };
  // the launcher's words are a restart's (core/pm-restart.mjs): here there was no PM before it
  return { kind: 'stopped', why: (r.why || 'It stopped').replace(/^The restart failed/, 'The start failed').replace(/\bfresh PM/g, 'PM') };
}
/** Start the PM's press, on the page it was pressed on: the start's record when it was pressed (startKey), when the board
 *  took it (Infinity until its reply), and why it didn't. */
export type StartPress = { seen: string; sent: number; why: string };
/** From the reply until the vitals carry the board's first step (the reply has it; a few seconds at most). */
const SENT_MS = 6000;
export const startKey = (pm: PmVitals | null) => (pm?.restart ? `${pm.restart.at} ${pm.restart.step}` : '');
/** No reply came to a press: the board may have taken it, so this offers no command to run by hand. */
export const START_UNHEARD = 'Nothing heard from the board, so the PM may be starting: look for its window on your computer before you press again.';
/** A press with no network: it never left this screen. */
export const START_OFFLINE = "This screen is offline, so nothing was sent to the board: press again once it's back.";
/** startView with this page's own press on top: starting from the press on, and a refusal only until the board has
 *  something newer to say (the PM ran, or a start's record moved on). */
export function startShown(pm: PmVitals | null, press: StartPress | null, now: number): StartView {
  const view = startView(pm, now), same = press?.seen === startKey(pm);
  if (!press || !view || view.kind === 'starting' || (view.kind === 'stopped' && !same)) return view;
  if (now - press.sent < SENT_MS) return { kind: 'starting', opened: false };
  return press.why && same ? { kind: 'stopped', why: press.why } : view;
}
/** The state's word, "starting" while Start the PM runs (T954). */
export const pmWord = (pm: PmVitals, now = Date.now()) => (startView(pm, now)?.kind === 'starting' ? 'starting' : PM_STATE[pm.state].word);

/** "14:53" today, "24 Nov 14:53" before: the designer's clock. */
const clock = (ms: number) => {
  const d = new Date(ms), t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${t}`;
};
/** Restart anyway's confirmation (T172): why the PM is stuck, what happens, and what is lost (the open prompt, the doorbell's
 *  prompt queued behind it, anything since the handoff was last written). */
export function forceWords(stuck: PmStuck): { why: string; what: string; lost: string } {
  const at = stuck.what && stuck.dialog ? stuck.what.replace(/^a question: /, '') : stuck.what;
  const why = stuck.why === 'unpicked'
    ? `Restart PM was pressed at ${clock(stuck.since)}, but the PM's doorbell never picked it up, so it can't restart itself.`
    : `The PM has been stuck at ${stuck.dialog ? 'a question' : 'a permission prompt'} in its window since ${clock(stuck.since)}${at ? ` (${at})` : ''}, so Restart PM can't reach it.`;
  const what = "The board ends the PM's Claude and opens a fresh PM in a new window. It starts from its handoff and the board files; your answers, questions and cards waiting there ring in it.";
  const since = stuck.handoffAt ? `anything it did since its handoff was written at ${clock(stuck.handoffAt)}` : 'everything it did: it has no handoff';
  const lost = stuck.why === 'prompt'
    ? `Lost: the open ${stuck.dialog ? 'question' : 'prompt'}, what the doorbell had queued behind it, and ${since}.`
    : `Lost: ${since}.`;
  return { why, what, lost };
}
