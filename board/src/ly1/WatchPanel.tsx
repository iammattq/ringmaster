// Watch (T289): a hidden member's screen, read-only, in a panel over the board. It asks the server for the screen
// (GET /api/screen, tmux capture-pane with colours) when it opens and every 3 s while it stays open, never otherwise.
// Esc or a tap outside closes it. It never scrolls sideways (T299): where the box is wide enough (a large screen, in
// the dialog's 6xl width) the text is sized so all the pane's columns (160) fit; where it isn't (the phone), the lines
// wrap. On the laptop, Open terminal attaches a real terminal to it. On the phone, the PM's (T618) offers Open in Termius
// (an ssh:// link to the laptop, with the tmux attach command to paste) while the laptop takes SSH, else how to turn it on.
//
// Watch on a card (T570; opened by Watch in the card's window, WatchCard below): who has the card now on top (its
// holder line), then the card's member's screen as above only while that member is working on it now (the card's holder
// is its member, alive and running hidden), else the card's story (GET /api/story, core/board/holder.mjs cardStory):
// newest first, each line at its local time. Read again on every state, so once the member reports done or exits the
// panel turns to the story: never a finished member's screen.
import { Button, Modal, RelativeTime } from '@levain/ui-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardState, StoryLine, WorkerActivity, WorkerStep } from '../../../core/types';
import { Copy, ExternalLink } from 'lucide-react';
import { onLaptop, openTerminal, screenOf, storyOf, type Screen, type Ssh } from '../api';
import { cssOf, parseAnsi } from '../ansi';
import { WorkerDetails } from './faces';
import { HolderWords, useHolder } from './shape/CardFace';
import { closes } from '../windows';

/** Watch, in a card's window (T1060): who has each card now and for how long, red past its usual time, and the button that
 *  opens Watch on it. Nothing for a card no one holds. */
export const WatchCard = ({ codes, ...rest }: { codes: string[]; state: Pick<BoardState, 'holders'>; onWatch: (code: string) => void }) =>
  <>{codes.map(code => <WatchRow key={code} code={code} many={codes.length > 1} {...rest} />)}</>;

function WatchRow({ code, many, state, onWatch }: { code: string; many: boolean; state: Pick<BoardState, 'holders'>; onWatch: (code: string) => void }) {
  const w = useHolder(code, state);
  if (!w) return null;
  return (
    <div className="watch-card" data-card-watch={code} data-holder={w.kind}>
      <span className="type-body-sm" data-red={w.red || undefined}>{many && <>{code} · </>}<HolderWords w={w} /></span>
      <Button size="sm" variant="outline" aria-label={`Watch ${code}`} onClick={() => onWatch(code)}>Watch</Button>
    </div>
  );
}

export const WATCH_MS = 3000;
/** The PM's name in the state's `hidden` and to GET /api/screen (T346; core/board/screen.mjs PM_WATCH). */
export const PM_WATCH = 'PM';
/** The screen's own colours: a terminal's, the same in light and dark. */
const SCREEN = { fg: '#e5e5e5', bg: '#141414' };
/** The screen's text: fitted between these sizes (px); below MIN it wraps at WRAP instead. */
export const FIT = { min: 9, max: 12, wrap: 10 };

/**
 * The text size (px, to 0.1) at which `cols` columns of a monospace font fill `width` px, given one column's width at
 * 1 px (`em`); capped at FIT.max. Null when it would be under FIT.min, or nothing is measured yet: the lines wrap.
 */
export function fitFont(width: number, cols: number, em: number): number | null {
  if (!(width > 0 && cols > 0 && em > 0)) return null;
  const px = Math.floor((width / (cols * em)) * 10) / 10;
  return px < FIT.min ? null : Math.min(px, FIT.max);
}

/** How often a card's story is read again while Watch shows it. */
export const STORY_MS = 10_000;

/** Whose screen Watch on `card` shows: its member's while it is working on the card now (the card's holder is its
 *  member, alive and running hidden), else none (the card's story). */
export function liveMember(card: string, state: Pick<BoardState, 'holders' | 'watch' | 'hidden' | 'workers'>): string | null {
  const h = state.holders?.[card];
  if (h?.kind !== 'member' || state.workers?.[card] || state.watch?.people?.[h.who]?.agent === 'codex') return null;
  return state.watch?.people?.[h.who]?.alive && state.hidden?.includes(h.who) ? h.who : null;
}

/** Watch: a hidden member's screen (`member`), or a card (`card`: its member's screen while it works on it, else its story). */
export function WatchPanel({ member, card, state, onClose }: { member: string | null; card?: string | null; state?: Pick<BoardState, 'holders' | 'watch' | 'hidden' | 'workers' | 'progress'> & { project?: { name: string } }; onClose: () => void }) {
  // A member-only eye can also point at a Codex slot. Never show its raw terminal.
  const workerCard = member && Object.keys(state?.workers ?? {}).find(code =>
    state?.workers?.[code]?.who === member && state.progress?.stages?.[code]?.stage === 'building');
  card = card ?? workerCard;
  const privateScreen = member && state?.watch?.people?.[member]?.agent === 'codex';
  const live = card && state ? liveMember(card, state) : null;
  // a card's Watch is its own project's (T590): its story and screen are read from the project in view, so a switch to
  // another (the browser's Back) closes it, never showing that project's card of the same id
  const project = state?.project?.name, openedOn = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!card) { openedOn.current = undefined; return; }
    if (openedOn.current === undefined) openedOn.current = project;
    else if (openedOn.current !== project) { openedOn.current = undefined; onClose(); }
  }, [card, project, onClose]);
  const title = card ? (live ? `${card} · ${live}'s screen` : `${card}'s story`) : member ? `${member}'s screen` : undefined;
  return (
    <Modal isOpen={!!(member || card)} onClose={closes('session', onClose)} size={card && !live ? '2xl' : '6xl'} title={title}>
      {() => card && state ? <CardWatch card={card} live={live} state={state} /> : privateScreen ? <p>No current card.</p> : member && <WatchBody member={member} />}
    </Modal>
  );
}

/** Watch on a card: its holder's line, then its member's screen (`live`) or its story. */
function CardWatch({ card, live, state }: { card: string; live: string | null; state: Pick<BoardState, 'holders' | 'workers'> }) {
  const w = useHolder(card, state);
  const worker = state.workers?.[card];
  return (
    <div className="space-y-sm" data-watch-card={card} data-watch-shows={live ? 'screen' : 'story'}>
      {w && <p className="status-line watch-holder" data-holder={w.kind} data-red={w.red || undefined} title={w.text}><HolderWords w={w} /></p>}
      {live ? <WatchBody member={live} /> : <StoryBody key={card} card={card} worker={worker} />}
    </div>
  );
}

/** A line's local time: "14:05" today, "Dec 6, 14:05" before. */
export function storyTime(at: string, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/** The card's story (GET /api/story): read when it opens and every STORY_MS while open; newest first, local times. */
function StoryBody({ card, worker }: { card: string; worker?: WorkerActivity }) {
  const codex = worker?.agent === 'Codex';
  const [steps, setSteps] = useState<WorkerStep[] | null>(null);
  const [story, setStory] = useState<StoryLine[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try { const { lines, activity } = await storyOf(card, codex); if (!stop) { setStory(lines); setSteps(activity); setError(''); } }
      catch { if (!stop) setError("Can't reach the board"); }
      if (!stop) timer = setTimeout(() => void tick(), STORY_MS);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [card, codex]);
  return (
    <>
      {codex && <section data-activity={card} className="flex flex-col gap-sm">
        <WorkerDetails worker={worker} />
        <h3 className="type-caption">Recent activity</h3>
        {steps && (steps.length ? (
          <ol className="story m-0 max-h-[35dvh] list-none overflow-y-auto p-0" aria-label={`${card}'s activity, newest first`}>
            {steps.map((step, i) => (
              <li key={i} className="story-line">
                <time dateTime={step.at} className="story-time">{storyTime(step.at)}</time>
                <span className="story-text">{step.text}</span>
              </li>
            ))}
          </ol>
        ) : <p className="type-caption text-[var(--color-text-muted)]">No steps yet.</p>)}
        <h3 className="type-caption">Card story</h3>
      </section>}
      <div data-story={card}>
        {error && <p className="type-caption text-[var(--color-text-muted)]" data-story-error>{error}</p>}
        {!story ? !error && <p className="type-caption text-[var(--color-text-muted)]">Reading its story…</p>
          : !story.length ? <p className="type-caption text-[var(--color-text-muted)]" data-story-empty>Nothing on this card yet.</p>
          : (
            <ol className="story m-0 max-h-[65dvh] list-none overflow-y-auto p-0" aria-label={`${card}'s story, newest first`}>
              {story.map((l, i) => (
                <li key={i} className="story-line" data-by={l.by}>
                  <time dateTime={l.at} className="story-time">{storyTime(l.at)}</time>
                  <span className="story-text">{l.text}</span>
                </li>
              ))}
            </ol>
          )}
      </div>
    </>
  );
}

function WatchBody({ member }: { member: string }) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [term, setTerm] = useState<'' | 'opening' | 'opened' | string>('');
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    const tick = async () => {
      try { const s = await screenOf(member, ctl.signal); if (!stop) setScreen(s); }
      catch { if (!stop) setScreen(s => (s?.ok ? s : { ok: false, error: "Can't reach the board" })); }
      if (!stop) timer = setTimeout(() => void tick(), WATCH_MS);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); ctl.abort(); };
  }, [member]);
  const lines = useMemo(() => (screen?.ok ? parseAnsi(screen.text) : []), [screen]);
  // the pane's width in columns: the server's, else the longest line's
  const cols = screen?.ok ? screen.cols ?? Math.max(0, ...lines.map(l => l.reduce((n, r) => n + r.text.length, 0))) : 0;
  const font = useFit(cols);
  const open = async () => {
    setTerm('opening');
    try { const r = await openTerminal(member); setTerm(r.ok ? 'opened' : r.error ?? "Couldn't open a terminal"); }
    catch { setTerm("Couldn't open a terminal"); }
  };
  return (
    <div className="space-y-sm" data-watch={member}>
      <div className="flex flex-wrap items-center justify-between gap-xs">
        <p className="type-caption text-[var(--color-text-muted)]" data-watch-status>
          {!screen ? 'Reading its screen…' : screen.ok ? <>Read-only · refreshed <RelativeTime at={screen.at} /> ago</> : screen.error}
        </p>
        {onLaptop() && (
          <Button size="sm" variant="outline" disabled={term === 'opening'} onClick={() => void open()} data-open-terminal>
            {term === 'opening' ? 'Opening…' : 'Open terminal'}
          </Button>
        )}
      </div>
      {term && term !== 'opening' && (
        <p className="type-caption text-[var(--color-text-muted)]" data-terminal-note>
          {term === 'opened' ? 'Opened in a terminal window. Closing it leaves the member running.' : term}
        </p>
      )}
      {member === PM_WATCH && screen?.ok && screen.attach && screen.ssh && !onLaptop() && <Termius attach={screen.attach} ssh={screen.ssh} />}
      {/* its own box scrolls down, never sideways: the text fits its width or the lines wrap */}
      <div className="relative">
        {/* one column's width, measured: 20 of them at 10 px, in the screen's font */}
        <span ref={font.probe} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 whitespace-pre font-mono" style={{ fontSize: 10, fontVariantLigatures: 'none' }}>{'0'.repeat(20)}</span>
        <div ref={font.box} className="max-h-[65dvh] overflow-y-auto overflow-x-hidden rounded-md [scrollbar-gutter:stable]" style={{ background: SCREEN.bg, color: SCREEN.fg }} data-watch-screen data-fit={font.px ?? 'wrap'} tabIndex={0} aria-label={`${member}'s screen`}>
          <pre ref={font.pre} className="m-0 whitespace-pre-wrap break-all p-sm font-mono leading-[1.35]" style={{ fontSize: font.px ?? FIT.wrap, fontVariantLigatures: 'none' }}>
            {lines.map((runs, i) => (
              <div key={i}>{runs.length ? runs.map((r, j) => <span key={j} style={cssOf(r.style, SCREEN)}>{r.text}</span>) : ' '}</div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}

/** The ssh:// link Termius opens (T618): the OS user at the laptop's tailnet name. */
export const sshHref = (s: Pick<Ssh, 'user' | 'host'>) => `ssh://${encodeURIComponent(s.user)}@${s.host}`;

/** The phone's way into the PM's terminal (T618): while the laptop takes SSH, Open in Termius, the command to attach to
 *  the PM's tmux session (Copy) and what closing Termius does; else one line on how to turn SSH on. */
function Termius({ attach, ssh }: { attach: string; ssh: Ssh }) {
  const [copied, setCopied] = useState(false);
  if (!ssh.on) {
    return (
      <p className="type-caption text-[var(--color-text-muted)]" data-termius="off">
        To open the PM in Termius, turn SSH on on the laptop: <code>sudo tailscale set --ssh</code>, or start sshd.
      </p>
    );
  }
  const copy = () => { void navigator.clipboard?.writeText(attach).then(() => setCopied(true), () => {}); };
  return (
    <div className="watch-termius" data-termius="on">
      <div><Button size="sm" variant="outline" Icon={ExternalLink} href={sshHref(ssh)} data-termius-open>Open in Termius</Button></div>
      {/* the command and Copy on one row; the command never breaks, it scrolls sideways in its own box */}
      <div className="watch-termius-row">
        <code className="watch-termius-cmd type-caption" data-termius-attach>{attach}</code>
        <Button size="sm" variant="ghost" Icon={Copy} onClick={copy} data-termius-copy>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      <p className="type-caption text-[var(--color-text-muted)]" data-termius-warning>
        Run the command once connected. If the laptop&rsquo;s PM window is closed, closing Termius ends the PM.
      </p>
    </div>
  );
}

/** The fitted text size for `cols` columns in the screen's box, kept as the box resizes (and once the fonts load). */
function useFit(cols: number) {
  const box = useRef<HTMLDivElement>(null), pre = useRef<HTMLPreElement>(null), probe = useRef<HTMLSpanElement>(null);
  const [px, setPx] = useState<number | null>(null);
  useLayoutEffect(() => {
    const b = box.current, p = pre.current, m = probe.current;
    if (!b || !p || !m) return;
    const measure = () => {
      const cs = getComputedStyle(p);
      // a pixel spare: clientWidth is rounded
      const width = b.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - 1;
      setPx(fitFont(width, cols, m.getBoundingClientRect().width / 200));
    };
    measure();
    let live = true;
    void document.fonts?.ready.then(() => { if (live) measure(); });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(b);
    return () => { live = false; ro?.disconnect(); };
  }, [cols]);
  return { box, pre, probe, px };
}
