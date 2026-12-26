// Restart PM in the PM's vitals (T50): at the right end of the PM strip's head (T139, PmVitals.tsx). Shown only while
// offered (the context is red, and only then, T150: vitals.ts, restartView) and while a
// restart runs or has just finished. Offered, it is red and loops (T139): one full turn of the icon, then T76's burst
// rays round it in red, about 3 s still, again (board.css); Reduce Motion: red and still.
// - The offer (D-T50what): the bare restart icon, no border or outline at rest or on hover (a keyboard focus ring
//   only), named "Restart PM" and with the board's tooltip on hover or keyboard focus (the In progress tab's kind:
//   levain has no Tooltip, a design-system gap). In the popover's row the icon has its words beside it.
// - Pressing it opens levain's ConfirmationModal ("Restart the PM?", what happens, Cancel / Restart); Restart sends the
//   board's `restart` action. On the phone the same words and buttons in levain's BottomSheet (T93): ConfirmationModal
//   has no phone sheet of its own (a design-system gap). A refusal says why in place, beside the offer.
// - While the doorbell carries it out, a status in place of the offer: a spinner and the step, short in the header's
//   line (Waiting…, Handoff…, Restarting…, D-T50words) with the full words as its title and name, full in the popover's
//   row; then the outcome for two minutes. The line shows no cost at all (T625, PmVitals.tsx).
// - Restart anyway (T172): a stuck PM (pm.stuck: 5 minutes at a prompt or dialog, or an `asked` nobody picked up) is
//   offered "Restart anyway" in place of the offer, red with its words beside the icon (at 402 too), still: no turn, no
//   rays. Its confirmation (danger) says why the PM is stuck, what happens and what is lost (vitals.ts, forceWords); the
//   press sends `pm-restart-force` (onForce), and the board's steps follow as T50's do (Ending…, Opening…, then
//   "Fresh PM opened"). The stuck-PM alarm's dialog (Board.tsx, W-pm-prompt) offers the same confirmation.
import { BottomSheet, Button, ConfirmationModal, useIsPhone } from '@levain/ui-react';
import { Check, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PmStuck, PmVitals } from '../../../core/types';
import { forceWords, restartOffered, restartView } from '../vitals';
import { placeTip } from './stageTip';
import { ThinkingMark } from './ThinkingMark';
import { closes } from '../windows';

/** Posts the restart: "" when the board took it, else why not. */
export type OnRestart = () => Promise<string>;
/** A refusal and when it came: held by the vitals (PmCentre), so the measured line has it too. */
export type Refused = { why: string; at: number } | null;

const SHOW_MS = 2 * 60_000;

/** The confirmation (levain's ConfirmationModal; it portals to the page). Rendered by whoever stays mounted: the line's
 *  RestartPm itself, or PmIcon for the popover's row, since the popover closes as the dialog opens. */
export function RestartConfirm({ open, onClose, onConfirm, stuck }: { open: boolean; onClose: () => void; onConfirm: () => Promise<void>; stuck?: PmStuck }) {
  const phone = useIsPhone();
  const words = stuck ? FORCE : PLAIN;
  const message = stuck ? <ForceMessage stuck={stuck} /> : RESTART_MESSAGE;
  if (phone) return <RestartSheet open={open} onClose={onClose} onConfirm={onConfirm} words={words} message={message} />;
  return (
    <ConfirmationModal isOpen={open} onClose={closes('restart', onClose)} onConfirm={onConfirm} variant={stuck ? 'danger' : 'warning'}
      title={words.title} message={message} confirmButtonText={words.confirm} cancelButtonText="Cancel" />
  );
}
type Words = { title: string; confirm: string; danger?: boolean };
const PLAIN: Words = { title: 'Restart the PM?', confirm: 'Restart' };
const FORCE: Words = { title: 'Restart the PM anyway?', confirm: 'Restart anyway', danger: true };
const RESTART_MESSAGE = 'The PM writes its handoff first, then starts a fresh conversation from it.';
/** Restart anyway's words (T172): why, what happens, what is lost (its own line, so it reads as the warning). */
function ForceMessage({ stuck }: { stuck: PmStuck }) {
  const w = forceWords(stuck);
  return (
    <span className="block space-y-2xs [overflow-wrap:anywhere]" data-force-message>
      <span className="block">{w.why}</span>
      <span className="block">{w.what}</span>
      <span className="block font-medium text-[var(--color-text-default)]" data-force-lost>{w.lost}</span>
    </span>
  );
}

/** The phone's confirmation: ConfirmationModal's words, buttons and behaviour (Restart waits, then closes; a throw keeps
 *  it open) in levain's BottomSheet. */
function RestartSheet({ open, onClose, onConfirm, words, message }: { open: boolean; onClose: () => void; onConfirm: () => Promise<void>; words: Words; message: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    try { await onConfirm(); onClose(); } catch { /* stays open: the caller says why */ } finally { setBusy(false); }
  };
  return (
    <BottomSheet open={open} onClose={closes('restart', onClose)} title={words.title}>
      <div className="type-body-sm text-[var(--color-text-muted)]">{message}</div>
      <div className="flex justify-end gap-3 pt-2" data-restart-sheet>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant={words.danger ? 'danger' : 'primary'} onClick={confirm} disabled={busy} loading={busy}>{words.confirm}</Button>
      </div>
    </BottomSheet>
  );
}

/** The board's tooltip around a control (as the phone's In progress tab has it): after 300 ms of a mouse's hover, or at
 *  once on keyboard focus; gone on leave, blur, a press or Escape. Off while `text` is empty. */
function Tip({ text, children }: { text: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>();
  const wrap = useRef<HTMLSpanElement>(null), tip = useRef<HTMLDivElement>(null), timer = useRef(0);
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { if (!text) hide(); }, [text]);
  useLayoutEffect(() => {
    if (!open) { setPos(undefined); return; }
    const a = wrap.current?.getBoundingClientRect(), t = tip.current;
    if (a && t) setPos(placeTip(a, { width: t.offsetWidth, height: t.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [open]);
  return (
    <span ref={wrap} className="inline-flex"
      onPointerEnter={e => { if (text && e.pointerType === 'mouse') { clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(true), 300); } }}
      onPointerLeave={hide} onPointerDown={hide} onBlur={hide}
      onFocus={e => { if (text && (e.target as HTMLElement).matches(':focus-visible')) setOpen(true); }}>
      {children}
      {open && text && createPortal(
        <div ref={tip} role="tooltip" data-restart-tip className="stage-tip" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}>{text}</div>,
        document.body,
      )}
    </span>
  );
}

/** T76's burst rays (Switcher.tsx's mark), drawn round the offered icon: after each full turn they draw outward and fade
 *  (board.css, rm-restart-*). T150: smaller and thinner again (T148's were still too thick and large): the burst sits in
 *  1.25rem (was 1.75rem) and the rays start closer to the icon, 2.25 of 16 from 5.75 out (were 2.5 from 5.5; the
 *  arrow's foot sits just inside 5.75), still ending at the box's edge; thinner in board.css. */
const RAYS = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4 + Math.PI / 8, c = Math.cos(a), sn = Math.sin(a), r = (n: number) => +n.toFixed(2);
  return `M${r(8 + 5.75 * c)} ${r(8 + 5.75 * sn)} L${r(8 + 8 * c)} ${r(8 + 8 * sn)}`;
});
const RestartRays = () => (
  <svg className="pm-restart-rays" viewBox="0 0 16 16" aria-hidden data-restart-rays>
    {RAYS.map(d => <path key={d} className="ray" d={d} pathLength="1" />)}
  </svg>
);

export function RestartPm({ pm, now, onRestart, onForce, measure, short, refused: given, onRefused, onAsk }: {
  pm: PmVitals; now: number; onRestart?: OnRestart; measure?: boolean; short?: boolean; refused?: Refused; onRefused?: (r: Refused) => void
  /** Restart anyway (T172): posts `pm-restart-force` */
  onForce?: OnRestart
  /** The popover's row: the press goes to PmIcon, which closes the popover and owns the confirmation. */
  onAsk?: () => void
}) {
  const [asking, setAsking] = useState(false);
  // from the confirmation until the pulse carries the doorbell's first step (a few seconds at most)
  const [sent, setSent] = useState(0);
  const [own, setOwn] = useState<Refused>(null);
  const refused = given === undefined ? own : given, setRefused = onRefused ?? setOwn;
  const view = restartView(pm, now);
  const refusal = refused && now - refused.at < SHOW_MS && view?.kind !== 'running' ? refused.why : null;
  if (!view && !refusal) return null;

  const stuck = pm.stuck;
  const confirm = async () => {
    const send = stuck ? onForce : onRestart;
    if (!send) return;
    setRefused(null);
    setSent(Date.now());
    const why = await send().catch(e => String(e));
    if (why) { setSent(0); setRefused({ why, at: Date.now() }); }
  };

  const note = (tone: 'ok' | 'stop', text: string, full = text) => (
    <span data-pm-restart={tone === 'ok' ? 'done' : 'stopped'} role={measure ? undefined : 'status'} className="pm-restart-note"
      {...(full !== text ? { title: full, 'aria-label': full } : {})}>
      {tone === 'ok' ? <Check aria-hidden size={14} /> : <TriangleAlert aria-hidden size={14} className="warn" />}
      <span>{text}</span>
    </span>
  );
  if (view?.kind === 'done') {
    if (view.start) return note('ok', short ? 'Started' : 'PM started', 'PM started');
    const full = view.forced ? 'Fresh PM opened from its handoff' : 'PM restarted from its handoff';
    return note('ok', short ? 'Restarted' : full, full);
  }
  const pending = sent && now - sent < 6000;
  // between the press and the pulse's first step: a forced restart starts by ending the PM, T50's by waiting for it
  const first = stuck ? ['Ending the stuck PM…', 'Ending…'] : ['Waiting for the PM…', 'Waiting…'];
  const full = view?.kind === 'running' ? view.text : pending ? first[0] : null;
  if (full) {
    const text = view?.kind === 'running' ? (short ? view.short : view.text) : short ? first[1] : first[0];
    return (
      <span className="pm-restart-step" data-pm-restart="running" role={measure ? undefined : 'status'} aria-hidden={measure || undefined}
        {...(text !== full ? { title: full, 'aria-label': full } : {})}>
        {view?.kind === 'running' ? <Loader2 aria-hidden size={14} className="spin" /> : <ThinkingMark />}<span>{text}</span>
      </span>
    );
  }
  // a refusal or a stopped restart says why beside the offer, which stays while Restart is offered: press again
  const why = refusal ? `Can't restart: ${refusal}` : view?.kind === 'stopped' ? `Restart stopped: ${view.why}` : null;
  const offered = restartOffered(pm);
  if (why && !offered) return note('stop', why);
  // the red context's offer turns, with its rays; a stuck PM's is still, with its words (T172)
  const turning = offered && !stuck, label = stuck ? 'Restart anyway' : 'Restart PM';
  const offer = (
    <span className="pm-restart" data-pm-restart={stuck ? 'force' : 'offer'} aria-hidden={measure || undefined}>
      <Tip text={short && !stuck && !measure ? label : ''}>
        <button type="button" className="pm-restart-icon" data-short={short || undefined} data-offered={turning || undefined} data-stuck={stuck ? '' : undefined} tabIndex={measure ? -1 : undefined}
          aria-label={label} aria-haspopup="dialog" onClick={() => (onAsk ? onAsk() : setAsking(true))}>
          <span className="pm-restart-turn"><RotateCcw aria-hidden size={15} />{turning && <RestartRays />}</span>
          {(!short || stuck) && <span>{label}</span>}
        </button>
      </Tip>
      {!measure && !onAsk && <RestartConfirm open={asking} onClose={() => setAsking(false)} onConfirm={confirm} stuck={stuck} />}
    </span>
  );
  return why ? <>{offer}{note('stop', why)}</> : offer;
}
