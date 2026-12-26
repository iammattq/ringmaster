// The card faces, every kind in one place: /preview/cards/ round 2, approved by the designer (LY1), on board.css.
// Three levels: meta 12 (the top line, led by the card's one status glyph), title 16, supporting 14; actions only
// where needed. Normal states are silent (an active agent's ring turns, nothing more); an exception's glyph carries
// its colour (amber: waiting on you; red: blocked) and its supporting line says what's needed.
// No expand-in-place (D236): a tap opens the card in its dialog, and an agent's details live there (AgentDetails).
import { Button, formatSpan, Menu, RelativeTime, type StatusMarker } from '@levain/ui-react';
import { Eye } from 'lucide-react';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BoardQuestion, BoardState, Category, Live, Person, Run, Study, Todo, Wait, Watch, WorkerActivity } from '../../../core/types';
import { askOf } from '../../../core/board/asks.mjs';
import { statusLine } from '../../../core/board/status-line.mjs';
import { ended, LIMIT, limitHit, UNKNOWN } from '../../../core/board/holder.mjs';
import { choicesOf, imagesOf, isCut, isSample, ItemIdea, RunVerify, type Item, type Slot } from '../items';
import { ownClick, PendingLine, useStackPress } from './stackPress';
import { letterOf, recOf } from '../options';
import { ShapeContext } from './shape/context';
import { originLine } from '../origins';
import { tag } from '../model';
import { silencedWord } from './SilenceActions';
import { firstLine, plainText } from '../markdown';
import { secondsSince } from '../time';
import { StatusIcon, type Status } from './status';
import { PmContextBar } from './context';
import { onItSince } from './stageTip';
import { allMerged, waitingFor, waitWord, type Waiting } from './waitingFor';
import { lastOf } from '../apply.mjs';
import { PrMark } from '../pr';
import { passageOf } from '../passage';
import { pickTag } from './AddMenu';

/* ---------------- icons: the mark; the status glyphs are status.tsx ---------------- */

export type RingState = 'active' | 'idle' | 'silent';
/** The mark (D234): the ring, still. Its box is its drawing (T308): the 16-unit circle's r 6.5 plus half the 1.5 px
 *  stroke (0.6 units at the header's 1.25 px a unit), 7.1 units each way from the centre; board.css sizes it to match. */
export const Logo = () => (
  <svg className="ic rm-ring logo" data-state="idle" viewBox="0.9 0.9 14.2 14.2" aria-hidden><circle cx="8" cy="8" r="6.5" pathLength="100" /></svg>
);

/* ---------------- parts ---------------- */

/** `after` sits right after the left part, out of its ellipsis (an agent's Watch, T300). */
const Meta = ({ left, after, right }: { left: ReactNode; after?: ReactNode; right?: ReactNode }) => (
  <div className="meta"><span>{left}</span>{after}{right && <span className="right">{right}</span>}</div>
);
const Lead = ({ children }: { children: ReactNode }) => <span className="lead">{children}</span>;
const N = ({ children }: { children: ReactNode }) => <span className="n">{children}</span>;
/** A card: the shape every face shares. `i` staggers its arrival. */
export function Card({ id, i = 0, dim, onOpen, children }: { id?: string; i?: number; dim?: boolean; onOpen?: () => void; children: ReactNode }) {
  return (
    <article className={'card' + (dim ? ' dim' : '')} data-id={id} style={{ '--i': i } as React.CSSProperties}
      data-open-on-tap={onOpen ? '' : undefined} tabIndex={onOpen ? 0 : undefined}
      onClick={onOpen ? e => { if (!(e.target as Element).closest('button, a')) onOpen(); } : undefined}
      onKeyDown={onOpen ? e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } } : undefined}>
      {children}
    </article>
  );
}
/** How long a press holds before it shows a status line in full on a touch screen. */
const LONG_PRESS = 500;
/** A card's status line (T510, core/board/status-line.mjs) as it stands now: its age counts on with the clock, a minute
 *  at a time. Null when the card has none. */
export function useStatusLine({ code, who, held }: { code?: string; who?: string; held?: string }, state: Pick<BoardState, 'next' | 'progress'>) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  return code ? statusLine({ code, who, held }, state, now) : null;
}
/**
 * One line under a card's title (`.status-line`): its words cut with an ellipsis and its age kept whole at the end; the
 * whole line on hover (its title) and, on a touch screen, a long press (which then doesn't open the card). `text`: the
 * whole line in plain words, for the hover.
 */
/** The space between a status line's words and its age (T559): a narrow no-break space at the end of the words (with
 *  the age's own small lead, board.css, about one space), never a space at the start of the age, so a lead cut with an
 *  ellipsis drops it: the age then sits the ellipsis's slack and that small lead after it, one gap, not two. */
export const JOIN = '\u202f';
export function CardLine({ lead, age, text, kind, phase }: { lead: ReactNode; age?: string; text: string; kind?: string; phase?: string }) {
  const [full, setFull] = useState(false);
  const timer = useRef<number>(undefined), pressed = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <p className={'status-line' + (full ? ' full' : '')} data-status-line={kind ?? ''} data-phase={phase} title={text}
      onPointerDown={e => { if (e.pointerType !== 'mouse') { pressed.current = false; timer.current = window.setTimeout(() => { pressed.current = true; setFull(f => !f); }, LONG_PRESS); } }}
      onPointerUp={() => window.clearTimeout(timer.current)} onPointerCancel={() => window.clearTimeout(timer.current)} onPointerLeave={() => window.clearTimeout(timer.current)}
      onContextMenu={e => { if (pressed.current) e.preventDefault(); }}
      // the long press's own click: never the card's tap
      onClickCapture={e => { if (pressed.current) { pressed.current = false; e.stopPropagation(); } }}>
      {/* the words cut, never the age (T510 r1); the join's space ends the words (JOIN), so a cut takes it with them */}
      <span className="status-lead">{lead}{age && JOIN}</span>
      {age && <span className="status-age">{'· ' + age}</span>}
    </p>
  );
}
/**
 * A card's one status line (T510, core/board/status-line.mjs): under its title, one line, its words cut with an
 * ellipsis and its age kept whole at the end; the whole line on hover (its title) and, on a touch screen, a long press
 * (which then doesn't open the card). Its age counts on with the clock, a minute at a time. Nothing when the card has none.
 * A team rule's hold leads in the hold's blue (T914): it is no blocker.
 */
export function StatusLine({ code, who, held, state }: { code?: string; who?: string; held?: string; state: Pick<BoardState, 'next' | 'progress'> }) {
  const line = useStatusLine({ code, who, held }, state);
  const lead = line?.flag ? <><span className="flag waiting">{line.flag}</span>{line.lead.slice(line.flag.length)}</> : line?.lead;
  return line ? <CardLine lead={lead} age={line.age} text={line.text} kind={line.kind} phase={line.phase} /> : null;
}

/**
 * The kanban's card face (T540, the new shape), the same in all four columns, from the board's own card parts: the top
 * line (`.meta`): the status glyph and the card's number at the left (`after`: a hidden member's Watch), at the right
 * its idea's chip or "quick task" (`chip`) and its planned version (no category: the card's dialog has it); the title, three lines at most; then
 * one status line (`children`). The top line never wraps: the chip gives way first, then the right end cuts (kanban.css).
 */
export function KanbanFace({ status, word, icon, number, after, chip, version, title, children }: {
  status: Status; word?: string; /** a glyph that isn't a status's (In review's eye), in its place */ icon?: ReactNode; number: ReactNode; after?: ReactNode; chip?: ReactNode; version?: string; title: string; children?: ReactNode
}) {
  return (
    <>
      <div className="meta kb-meta" data-kanban-face="">
        <span className="kb-num">{icon ?? <StatusIcon status={status} label={word} />}<Lead>{number}</Lead></span>
        {after}
        <span className="right">{chip}<Version v={version} /></span>
      </div>
      <h3 className="title kb-title" data-card-title title={title}>{title}</h3>
      {children}
    </>
  );
}

/* ---------------- the faces ---------------- */

/** A study's state line (T406): "Round n" once Needs work has sent one back; decided, "Went ahead" (with the designer's
 *  words) or "Dropped: <reason>". */
export function studyState(s: Pick<Study, 'round' | 'decided'>) {
  const round = s.round ? `Round ${s.round}` : '';
  if (!s.decided) return round;
  const how = s.decided.how === 'go' ? `Went ahead${s.decided.words ? `: ${s.decided.words}` : ''}` : `Dropped: ${s.decided.words ?? ''}`;
  return round ? `${how} · ${round}` : how;
}

/** An answer in Your work (D241's one compact size): Answer · Q3; the question as its title; the answer's first line. */
export function AnswerFace({ q }: { q: BoardQuestion }) {
  // a thread's latest answer (T105), under its first question
  const a = lastOf(q).answer;
  // in For you (T806): the full card's actions, each press held with Undo; what's pressed shows in their place
  const press = useStackPress(), key = 'answer-' + q.id;
  // asked from a rule (T874): its document's name
  const from = passageOf(q);
  return (
    <div className="card compact" style={{ animation: 'none' }}>
      <Meta left={<><StatusIcon status="stack" label="Answer" /><Lead>Answer</Lead> · {q.id}{from && ` · ${from.subject || from.doc}`}</>} right={a ? <span><RelativeTime at={a.at} /></span> : null} />
      <h3 className="title" data-card-title>{q.text}</h3>
      <p className="line">{firstLine(a?.text ?? '') || '\u00a0'}</p>
      {press && <div className="fy-more fy-answer-acts" onClick={ownClick} data-answer-acts>
        {press.pending?.key === key ? <PendingLine p={press.pending} undo={press.undo} /> : press.answerActions(q)}
      </div>}
    </div>
  );
}

/* ---------------- progression (D277, T33): a card's stage, from the server's harness facts ---------------- */


/** The release a card's work is planned into (T44): a small tag at the right of its top line. */
const Version = ({ v }: { v?: string }) => (v ? <span className="ver" data-version={v} title={`Planned for ${v}`}>{v}</span> : null);

/**
 * A card's category (T213): a small label at the right of its top line. With `onPick` it opens a menu of the categories
 * (levain Menu) and the pick changes it; "No category" on a card the PM hasn't classified. Without, a plain label.
 */
export function CategoryLabel({ value, list, onPick }: { value?: string; list: Category[]; onPick?: (name: string) => void }) {
  if (!onPick) return value ? <span className="cat" data-category={value}>{value}</span> : null;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <Menu label="Category" value={value ?? ''} items={list.map(c => ({ value: c.name, label: c.name }))}
      onSelect={v => { if (v !== value) onPick(v); }}
      trigger={({ onClick, ...p }) => (
        <button type="button" {...p} className="cat" data-category={value ?? ''} data-empty={value ? undefined : ''} aria-label={`Category: ${value ?? 'none'}. Change it`}
          onPointerDown={stop} onClick={e => { e.stopPropagation(); onClick(); }}>{value ?? 'No category'}</button>
      )} />
  );
}
/** A card's category in its dialog's markers (D-T464: it stays visible and changeable; T540's kanban face leaves it to the
 *  dialog; T541): the menu that changes it on a queued card (`queued`) or an open taken one, plain on a merged or
 *  hand-assigned one, none when that has none, and none on a server before categories. */
export function categoryMarker(state: Pick<BoardState, 'categories' | 'progress'>, id: string | undefined, pick: (id: string) => (name: string) => void, queued?: Todo): StatusMarker[] {
  const cats = state.categories;
  if (!cats || !id) return [];
  const value = queued ? queued.category : cats.of[id];
  const open = !!queued || ((cats.open ?? []).includes(id) && state.progress?.stages?.[id]?.stage !== 'merged');
  if (!open && !value) return [];
  return [{ label: <span data-dialog-category=""><CategoryLabel value={value} list={cats.list} onPick={open ? pick(id) : undefined} /></span> }];
}

/** A Queued card's number as its ticket dialog shows it (T407, T408): "· <pick>" after it when non-default. */
export const ticketNumber = (t: Todo) => {
  const pick = pickTag(t);
  return pick ? `${t.id} · ${pick}` : t.id;
};

/** A Queued card, the kanban's face (T540, KanbanFace): the number, `chip` (the card's idea chip or "quick task") and the
 *  version on the top line (the category is the dialog's), the title, and one line: a held card's "Waiting:
 *  <reason>" (T510, from `state`) or its rule (T914), "Next up" on the first ready card (`first`), none on the rest. */
export const TicketFace = ({ t, version, chip = null, first, state }: { t: Todo; version?: string; chip?: ReactNode; first?: boolean; state?: Pick<BoardState, 'next' | 'progress'> }) => {
  const pick = pickTag(t);
  const tag = pick ? (t.agent === 'agy' || t.agent === 'codex' ? <span data-card-agent={t.agent}> · {pick}</span> : <span data-card-pick=""> · {pick}</span>) : null;
  return (
    <KanbanFace status="queued" number={<>{t.id}{tag}{isSample(t) ? ' · sample' : ''}</>} chip={chip} version={version} title={t.text}>
      {t.hold ? state && <StatusLine code={t.id} state={state} /> : first ? <CardLine lead="Next up" text="Next up" kind="next" /> : null}
    </KanbanFace>
  );
};

/** The chip a member's wait names (T187): who or what it waits on; none for a blocker or a plain park. */
const waitChip = (w: Wait): string => (w.kind === 'question' || w.kind === 'pc' ? w.to ?? '' : w.kind === 'you' ? 'you' : w.kind === 'project' ? w.project ?? '' : '');
/** Its glyph's colour: amber when it waits on the designer, red for a blocker, else the hold's blue. */
export const waitTone = (w: Wait) => (w.kind === 'blocked' ? 'blocked' : w.kind === 'you' || (w.kind === 'question' && w.to === 'you') ? 'you' : 'waiting');
/**
 * What a member in progress waits on (T187), on its card and in its dialog: the held Queued card's box (T147), reused.
 * Its label ("Blocked" in red; "Waiting for" in amber when it's the designer, else the hold's blue; "Waiting" for a
 * plain park; "Working on the PC", or the added computer's name, for a job running there, T329, with no chip); the chip of who or what (you, the PM,
 * the PC, a project; the cards a stacked one waits for, as a hold's);
 * then why, a question's or blocker's age first. A silenced one says until when.
 */
export function WaitBox({ wait, state, silenced, onOpenCard }: { wait: Wait; state: Pick<BoardState, 'next' | 'progress'>; silenced?: string; onOpenCard?: (id: string) => (() => void) | undefined }) {
  const chip = waitChip(wait), tone = waitTone(wait);
  const label = wait.kind === 'blocked' ? 'Blocked' : wait.kind === 'parked' ? 'Waiting' : wait.working ? 'Working on ' + (wait.on ?? 'the PC') : 'Waiting for';
  const when = wait.at && (wait.kind === 'blocked' || wait.kind === 'question') ? <>{wait.kind === 'question' ? 'Asked ' : ''}<RelativeTime at={wait.at} /> ago: </> : null;
  return (
    <div className="held" data-hold-box="" data-wait={wait.kind}>
      <p className={'held-label flag ' + tone} data-hold-label="">{label}</p>
      {wait.kind === 'card' && wait.card ? <WaitsLine waits={waitingFor([wait.card], state)} onOpenCard={onOpenCard} />
        : chip ? <div className="waits" data-waits=""><span className="wait" data-state={tone}>{wait.kind === 'you' && wait.id ? <><span className="code">{wait.id}</span> you</> : chip}</span></div> : null}
      <p className="held-reason" data-reason="">{when}{wait.text}</p>
      {silenced && <p className="held-reason" data-silenced="">Alerts silenced until {silencedWord(silenced)}</p>}
    </div>
  );
}

/** Why a card stopped where its member waits on nothing (T836): its landing or its PR checks failed, its session ended. */
export function StoppedBox({ id, reason, ago }: { id: string; reason: string; ago: string }) {
  return (
    <div className="held" data-stopped={id}>
      <p className="held-label flag blocked">{reason}</p>
      <p className="held-reason">{id}{ago && ` · ${ago} ago`}</p>
    </div>
  );
}

const Check = () => <svg className="ic" viewBox="0 0 16 16" aria-hidden><path d="M4.5 8.4 L7 10.8 L11.5 5.6" /></svg>;

/**
 * A held card's chips (T116): one per card its hold names, its code and its state now; a merged one muted with a check,
 * never a link; the others open their card when it's on the board (`onOpenCard` gives the opener). All merged: one
 * "all merged" chip with its check, the PM's cue to lift the hold (show only, D-T116: nothing lifts it itself).
 */
function WaitsLine({ waits, onOpenCard }: { waits: Waiting[]; onOpenCard?: (id: string) => (() => void) | undefined }) {
  if (allMerged(waits)) return <div className="waits" data-waits="merged"><span className="wait" data-state="merged"><Check />all merged</span></div>;
  return (
    <div className="waits" data-waits="">
      {waits.map(w => {
        const open = w.state === 'merged' ? undefined : onOpenCard?.(w.id);
        const inner = <>{w.state === 'merged' && <Check />}<span className="code">{w.id}</span> {waitWord(w)}</>;
        const label = `${w.id}: ${waitWord(w)}`;
        return open
          ? <button key={w.id} type="button" className="wait" data-state={w.state} aria-label={`${label}, open it`}
              onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); open(); }}>{inner}</button>
          : <span key={w.id} className="wait" data-state={w.state} aria-label={label}>{inner}</span>;
      })}
    </div>
  );
}

/** A card's member, for the kanban's face (T540): the member itself, and Watch when it runs hidden. */
export type CardMember = { a: Agent; onWatch?: () => void };

/**
 * A card being built, the kanban's face (T540), one per card being built (Q7), with `chip` (its idea chip or "quick
 * fix"): the glyph is its member's ring (turning, still, silent, amber, red; the list glyph while no member
 * has it), then its number, a hidden member's Watch, the chip and the version; the title; one line: what
 * an exception needs (waiting on you, blocked, its lead words in the status colour), else T510's status line.
 */
export const StartedFace = ({ t, state, chip = null, member, version }: { t: { id: string; text: string }; state?: Pick<BoardState, 'next' | 'progress'>; chip?: ReactNode; member?: CardMember; version?: string }) => {
  const a = member?.a, s = state?.progress?.stages?.[t.id];
  // a session outside the pool builds it (T852): under way, though no member's ring can turn for it
  const outside = !a && s?.outside && s.stage === 'building' ? s.who : undefined;
  return (
    <KanbanFace status={a ? agentStatus(a) : outside ? 'idle' : 'queued'} word={a ? `${a.who}: ${agentWord(a)}` : outside ? `${outside}: Building` : 'Started'} number={t.id} chip={chip} version={version} title={t.text}
      after={a && member?.onWatch && <WatchButton who={a.who} onWatch={member.onWatch} icon />}>
      {!state ? null : a ? <MemberLine a={a} code={t.id} state={state} /> : <StatusLine code={t.id} state={state} />}
    </KanbanFace>
  );
};

/**
 * A member's card's one line on the kanban's face (T540): an exception says what it needs, its lead words in the
 * status colour as today's member card has them (waiting on you: "Asked 5 min ago: …" or "At a permission prompt";
 * blocked: "Blocked 3 min: …"; stopped, T902: "Stopped 3 min ago: hit its usage limit", or "reason unknown"; its question
 * still the PM's: "Asked the PM 3 min ago: …", plain); compacting says so; else T510's status line ("eng1 · step 2: the
 * card face · 4 min ago", "eng3 · no word for 40 min · …"), and with no line to read the member's latest word.
 */
export function MemberLine({ a, code, state }: { a: Agent; code?: string; state: Pick<BoardState, 'next' | 'progress'> }) {
  const line = useStatusLine({ code, who: a.who, held: a.parked || undefined }, state);
  const worker = code ? a.workers?.[code] : a.worker;
  // Inbox timestamps can have only second precision. Keep a blocker in the launch second.
  const stale = worker?.launchedAt != null && a.line && Date.parse(a.line.at) < Math.floor(worker.launchedAt / 1000) * 1000;
  if (stale && worker?.who === a.who && !a.parked && a.word !== 'at a prompt' && (a.blocked || a.waiting || a.asked))
    return <CardLine kind="member" text={workerLine(worker)} lead={workerLine(worker)} />;
  if (a.waiting) {
    const asked = a.line?.kind === 'question';
    return <CardLine kind="you" text={asked ? `Asked: ${a.line!.text}` : 'At a permission prompt'}
      lead={asked ? <><span className="flag you">Asked <RelativeTime at={a.line!.at} /> ago</span>: {a.line!.text}</> : <span className="flag you">At a permission prompt</span>} />;
  }
  const stopped = (at: string | null | undefined, why: string) => <CardLine kind="blocked" text={`Stopped: ${why}`}
    lead={<><span className="flag blocked">Stopped{at && <> <RelativeTime at={at} /> ago</>}</span>: {why}</>} />;
  if (a.blocked && limitHit(a.line?.text)) return stopped(a.line!.at, LIMIT);
  if (a.stopped) return stopped(a.w?.lastSeen, UNKNOWN);
  if (a.blocked && a.line) {
    const why = a.line.text.replace(/^[a-z0-9/._-]+:\s*/i, '');
    return <CardLine kind="blocked" text={`Blocked: ${why}`} lead={<><span className="flag blocked">Blocked <RelativeTime at={a.line.at} /></span>: {why}</>} />;
  }
  if (a.compacting) return <CardLine kind="compacting" text={`${a.who} · ${COMPACTING}`} lead={`${a.who} · ${COMPACTING}`} />;
  // A fresh question is still the PM's. Show its words without the designer's amber flag.
  if (a.asked && a.line) return <CardLine kind="member" text={`Asked the PM: ${a.line.text}`} lead={<>Asked the PM <RelativeTime at={a.line.at} /> ago: {a.line.text}</>} />;
  if (worker && worker.who === a.who && !a.parked) return <CardLine kind="member" text={workerLine(worker)} lead={workerLine(worker)} />;
  if (line) return <CardLine lead={line.lead} age={line.age} text={line.text} kind={line.kind} phase={line.phase} />;
  const word = a.line && a.line.kind !== 'done' && a.line.kind !== 'answer' ? a.line.text.replace(/^[A-Z]+\d+ /, '') : agentWord(a);
  return <CardLine kind="member" text={`${a.who} · ${word}`} lead={`${a.who} · ${word}`} />;
}

/** A line on a team member's own list, folded into Queued: dimmed. */
export const TheirFace = ({ id, who, text, i }: { id?: string; who: string; text: string; i?: number }) => (
  <Card i={i} dim><Meta left={<><StatusIcon status="queued" /><Lead>{who}</Lead>{id ? ' · ' + id : ''}</>} /><h3 className="title" data-card-title>{text}</h3></Card>
);

/**
 * An alarm the watchdog raised, in the stack: the red glyph carries it (amber for a warning, D334); the line says what
 * happened. Content only. The PM's context warning (T47) has the context's bar and number for its line (`context`, the tokens).
 */
export const alarmStatus = (r: Run): Status => (r.tone === 'warning' ? 'warning' : 'blocked');
/** An alarm's card in For you: its face, and in For you its full card's actions (T806), or its held press with Undo. */
export function AlarmCard({ r, context }: { r: Run; context?: number | null }) {
  const press = useStackPress(), key = 'alarm-' + r.id;
  return (
    <div className="card compact" style={{ animation: 'none' }}>
      <AlarmFace r={r} context={context} />
      {press && <div className="fy-more fy-answer-acts" onClick={ownClick} data-alarm-acts>
        {press.pending?.key === key ? <PendingLine p={press.pending} undo={press.undo} /> : press.alarmActions(r)}
      </div>}
    </div>
  );
}
export function AlarmFace({ r, context }: { r: Run; context?: number | null }) {
  const warning = r.tone === 'warning';
  return (
    <>
      <Meta left={<><StatusIcon status={alarmStatus(r)} label={warning ? 'Warning' : 'Needs you'} /><Lead>{warning ? 'Warning' : 'Alarm'}</Lead> · {r.id}</>} />
      <h3 className="title" data-card-title>{r.title ?? plainText(r.what)}</h3>
      {context ? <p className="line"><PmContextBar n={context} /></p> : <p className="line">{r.title && r.what ? plainText(r.what) : 'Needs you'}</p>}
    </>
  );
}

/**
 * One of the designer's items, in the stack (D241: one compact size): its glyph (the dot ring, amber only when it
 * blocks running work), Decide · D12 … Blocks B3 / the title (2 lines)
 * / one supporting line: the question or what it is, else what the dialog holds ("2 options", "2 images",
 * "2 commands"). Answers, pictures and commands are in the dialog a tap opens.
 */
export const itemStatus = (it: Item): Status => (it.kind === 'decide' && it.d.blocks ? 'stack-blocks' : 'stack');
export function ItemFace({ it, slot = it.id, alone = true }: { it: Item; /** its card in For you (a pair's) */ slot?: string; /** false: in a pair, where a press opens the pair */ alone?: boolean }) {
  const sample = isSample(it.kind === 'decide' ? it.d : it.kind === 'look' ? it.l : it.r);
  const blocks = it.kind === 'decide' && it.d.blocks ? <span>Blocks <span className="ref n">{it.d.blocks.replace(/ build$/, '')}</span></span> : null;
  const kind = it.kind === 'decide' ? 'Decide' : it.kind === 'look' ? 'Look' : 'Run';
  // plain words here, cut short; the dialog draws the Markdown (T832)
  const text = plainText((it.kind === 'decide' ? it.d.q : it.kind === 'look' ? it.l.what : it.r.what) ?? '');
  const n = it.kind === 'decide' ? (it.d.options?.length || 2) : it.kind === 'look' ? imagesOf(it).length : it.r.commands.length;
  const what = it.kind === 'decide' ? 'option' : it.kind === 'look' ? 'image' : 'command';
  const line = text && text !== it.title ? text : n > 0 ? `${n} ${what}${n === 1 ? '' : 's'}` : '';
  // the card it answers takes the supporting line (T73: one quiet line; the compact card keeps its one size)
  const from = originLine(it.origins);
  // a merge card's PR (T321): its number and checks, quietly
  const pr = it.kind === 'decide' ? it.d.pr : it.kind === 'look' ? it.l.pr : undefined;
  const mark = blocks ?? (pr ? <PrMark pr={pr} /> : null);
  // its idea, at the right of its top line (T539: the new shape only): the chip, "quick task", nothing for the release Cut
  const shape = useContext(ShapeContext);
  const chip = shape && !isCut(it) ? <ItemIdea it={it} /> : null;
  const choice = it.kind === 'decide' ? it.d : it.kind === 'look' ? it.l : null;
  const options = choice?.options ?? [];
  const recommended = recOf(choice?.rec, options);
  // in For you (T804): the full card's answers as buttons, each press held with Undo; not the release Cut's
  const stack = useStackPress(), live = stack && !isCut(it) ? stack : null;
  const choices = live ? choicesOf(it) : [];
  const pick = (i: number) => () => live!.press(slot, it, choices[i]!, alone);
  const lettered = choices.filter(c => c.letter), plain = choices.filter(c => !c.letter);
  return (
    <>
      <Meta left={<><StatusIcon status={itemStatus(it)} /><Lead>{kind}</Lead> · {it.id}{sample ? ' · sample' : ''}</>} right={mark || chip ? <>{mark}{chip}</> : null} />
      <h3 className="title" data-card-title>{it.title}</h3>
      <p className="line">{line || '\u00a0'}</p>
      {live ? <div className="fy-more" onClick={ownClick} data-stack-answers={slot}>
        {live.pending?.key === slot ? <PendingLine p={live.pending} undo={live.undo} /> : <>
          {lettered.length > 0 && <ol className="fy-more-opts" role="group" aria-label="Answers">
            {lettered.map(c => <li key={c.label}><button type="button" className="fy-more-opt" data-letter={c.letter} onClick={pick(choices.indexOf(c))}>
              <span className="fy-more-letter">{c.letter}</span>
              <span className="fy-more-label">{c.label}</span>
              {c.rec && <span className="fy-more-rec">Recommended</span>}
            </button></li>)}
          </ol>}
          {it.kind === 'run' && <RunVerify r={it.r} className="fy-more-verify" />}
          {plain.length > 0 && <div className="fy-more-picks" role="group" aria-label={lettered.length ? 'Or' : 'Answers'}>
            {plain.map(c => <button key={c.label} type="button" className="fy-more-pick" data-pick={c.label} data-rec={c.rec || undefined} onClick={pick(choices.indexOf(c))}>{c.label}</button>)}
          </div>}
        </>}
        {from && <p className="fy-more-idea" data-origin-line>{from}</p>}
      </div> : <div className="fy-more">
        {it.kind === 'run' && <RunVerify r={it.r} className="fy-more-verify" />}
        {options.length ? (
          <ol className="fy-more-opts">
            {options.map((option, i) => <li key={i} className="fy-more-opt">
              <span className="fy-more-letter">{letterOf(i)}</span>
              <span className="fy-more-label">{option}</span>
              {recommended === option && <span className="fy-more-rec">Recommended</span>}
            </li>)}
          </ol>
        ) : it.kind !== 'run' && !(it.kind === 'look' && it.prototype) && (
          <div className="fy-more-picks">
            {(it.kind === 'look' ? ['Good', 'Needs work'] : ['Yes', 'No']).map(o => <span key={o} className="fy-more-pick">{o}</span>)}
          </div>
        )}
        {from && <p className="fy-more-idea" data-origin-line>{from}</p>}
      </div>}
      <p className="fy-more-hint"><span className="md:hidden">Tap</span><span className="hidden md:inline">Click</span> {live ? 'the card for more' : `to ${it.kind === 'run' || (it.kind === 'look' && it.prototype) ? 'open' : 'answer'}`}</p>
    </>
  );
}

/** A stack slot's face: an item's card, or a visual decision's pair (T36): the look's card on top, the decide's pinned
 *  under it showing its top line (Decide · D14 · its title). One slot: they move, open and close as one. */
export function SlotFace({ s }: { s: Slot }) {
  if (s.kind !== 'pair') return <div className="card compact" style={{ animation: 'none' }}><ItemFace it={s} /></div>;
  return (
    <div className="pair" data-pair={s.decide.id}>
      <div className="card compact" style={{ animation: 'none' }}><ItemFace it={s.look} slot={s.id} alone={false} /></div>
      <div className="card pair-under" data-pair-under>
        <Meta left={<><StatusIcon status={itemStatus(s.decide)} /><Lead>Decide</Lead> · {s.decide.id} · <span className="title-inline">{s.decide.title}</span></>} />
      </div>
    </div>
  );
}

/* ---------------- agents ---------------- */

/** "840", "84k", "1.2M": a count of tokens. */
const count = (x: number) => (x < 1000 ? String(x) : x < 1e6 ? Math.round(x / 1000) + 'k' : (x / 1e6).toFixed(1) + 'M');

/** Everything the board knows about someone in progress (the /queue panel's stateOf, sessionOf, onFor), read once. */
export function agentOf(p: Person, state: BoardState, live: Live | null) {
  const who = tag(p), line = state.inbox[who], w = state.watch?.people?.[who], s = live?.sessions?.[who];
  const nowS = live?.at ?? Date.now() / 1000;
  const tree = p.tree ? live?.trees?.[p.tree] : undefined, proc = p.proc ? live?.procs?.[p.proc] : undefined;
  const pm = who === 'PM';
  const moving = s ? nowS - s.at < 30 : false;
  // its Claude's own word (T348): mid-turn or running a Bash call is working, idle is idle, however long since the
  // transcript last moved (a long command writes nothing to it); the PM's from its vitals. Unknown (no live Claude, a
  // member on agy, a status it doesn't know): the transcript, worktree and watchdog readings decide, as before.
  const turn = pm ? (live?.pm ? live.pm.state === 'working' : undefined) : s?.status === 'busy' || s?.status === 'shell' ? true : s?.status === 'idle' ? false : undefined;
  const lastChange = tree ? Math.min(nowS - tree.commitAt, tree.editedAt ? nowS - tree.editedAt : Infinity) : null;
  // the watchdog's word (a member waiting on its heavy job: its words, "working on the PC" or "waiting for PC", T96, T329), else the panel's
  // own reading of the worktree's last change
  const word = w?.busy ? w.job ?? 'busy' : w?.state ?? (proc ? (proc.n > 0 ? 'active' : 'idle') : pm ? (moving ? 'active' : 'quiet') : lastChange === null ? 'quiet' : lastChange < 300 ? 'active' : lastChange < 1800 ? 'quiet' : 'silent');
  // a question is the PM's for its first 15 minutes (muted, not waiting); past that, unanswered, it waits on the designer
  const ask = askOf(line, nowS * 1000);
  const blocked = ask === 'blocked';
  const waiting = !blocked && (word === 'at a prompt' || ask === 'waiting');
  const asked = !blocked && !waiting && ask === 'asked';
  // finished, its card kept until a merge names its code (D315): waiting on review, never silent; its strip says
  // Review or For you, and no activity line shows
  const done = !blocked && !waiting && !asked && line?.kind === 'done';
  // parked by the PM on purpose (T101): held or waiting, idle, never silent
  const parked = !blocked && !waiting && !asked && !done && word === 'parked' ? w?.parked ?? p.park ?? 'held' : '';
  // compacting its conversation (T446): working, one plain line, never waiting on anyone
  const compacting = !blocked && !waiting && !asked && !done && word === 'compacting';
  const ring: RingState = done || parked ? 'idle' : word === 'silent' || word === 'stopped' ? 'silent' : compacting || (turn ?? (moving || word === 'active')) || !!w?.busy || (proc?.n ?? 0) > 0 ? 'active' : 'idle';
  // the task: "B3: the settings page" → B3 and its title; "T23 · T29: …" → both codes. The codes themselves are the
  // server's (progress.members: the member's brief, then the run its line starts with), not the PM's wording
  const m = /^((?:[A-Z]{1,4}\d+[a-z]?\s*(?:[·,+&/]|and)?\s*)+):\s*(.*)$/.exec(p.now ?? '');
  const codes = state.progress?.members?.[who] ?? (m ? m[1]!.split(/[\s·,+&/]+|and/).filter(Boolean) : []);
  const ticket = codes[0], title = (m?.[2] ?? p.now ?? '').replace(/ \([^)]*\)$/, '');
  const stages = codes.flatMap(c => (state.progress?.stages?.[c] ? [{ code: c, s: state.progress.stages[c]! }] : []));
  const version = ticket ? state.releases?.targets[ticket] : undefined;
  // the card's time on its work (D-T334): from its start until it's done, the card and the dialog's On it alike
  const since = onItSince(pm ? [] : codes, state.progress?.started, p.since, stages.map(x => x.s));
  // what it waits on (T187): the server's reading (core/board/waiting.mjs), for its box
  const wait = state.waiting?.[who];
  // its session ended with a card still building and nothing said why (T902), by the holder's rule (core/board/holder.mjs):
  // one parked, or waiting on the designer or another project, is that first, its session ended or not
  const held = ['parked', 'project', 'you'].includes(wait?.kind ?? '');
  const builds = Object.values(state.progress?.stages ?? {}).some(x => x?.stage === 'building' && x.who === who);
  const stopped = builds && !blocked && !waiting && !asked && !done && !parked && !held && ended(w, line, state.watch?.at);
  const worker = codes.filter(code => state.progress?.stages?.[code]?.stage === 'building').map(code => state.workers?.[code]).find(w => w?.who === who);
  return { who, p, since, worker, workers: state.workers, codes, stages, line, w, s, nowS, wait, tree, proc, pm, moving, turn, lastChange, word, blocked, waiting, asked, done, parked, stopped, compacting, ring, ticket, title, version, agents: pm ? state.watch?.agents ?? [] : [], slots: (state.watch?.slots ?? []).filter(x => pm || x.member === who), codex: codexLine(codes, state.watch?.codex), allowance: w?.allowance || null, next: p.next?.length ?? 0 };
}
export type Agent = ReturnType<typeof agentOf>;

/** "6:15 pm" today, else "Nov 26, 9:05 am" (as core/codex.mjs resetWords words it for the member). */
export const resetWords = (at: string, now = Date.now()) => {
  const d = new Date(at), h = d.getHours() % 12 || 12;
  const time = `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}, ${time}`;
};
/** A card's Codex line (T195): the usage limit's reset while it holds, on a card that uses Codex; else "Codex 1 of 3"
 *  while the card has runs; else nothing. */
export function codexLine(codes: string[], codex: Watch['codex'], now = Date.now()) {
  if (!codex) return null;
  const runs = codes.map(c => codex.cards[c]).find(Boolean);
  if (codex.limit && (runs || codes.includes(codex.limit.card))) return `Codex limit: resets ${resetWords(codex.limit.resetsAt, now)}`;
  return runs ? `Codex ${runs.used} of ${runs.budget}` : null;
}
/** Exceptions first (waiting on you, then blocked, then silent), then the rest in the PM's order. */
export const rank = (a: Agent) => (a.waiting ? 0 : a.blocked ? 1 : a.ring === 'silent' ? 2 : 3);

/** A compacting member's line (T446), on its card and in its dialog. */
const COMPACTING = 'Compacting its conversation';
/** An agent's status: an exception first (waiting on you, blocked), else its ring. */
export const agentStatus = (a: Agent): Status => (a.waiting ? 'you' : a.blocked ? 'blocked' : a.ring);
/** …and its word, for the glyph's name and the dialog's head. */
export const agentWord = (a: Agent) =>
  a.waiting ? 'Waiting on you' : a.blocked ? 'Blocked' : a.done ? 'Done, waiting on review' : a.parked ? `Parked: ${a.parked}` : a.compacting ? COMPACTING : a.ring === 'silent' ? `Silent${a.w?.lastSeen ? ' ' + formatSpan(secondsSince(a.w.lastSeen)) : ''}` : a.ring === 'active' ? (a.w?.job ? a.w.job[0]!.toUpperCase() + a.w.job.slice(1) : 'Active') : 'Idle';

/**
 * Watch (T289: a member running hidden, in tmux, shows its screen, read-only), in the top row right after the codes
 * (T300): lucide's eye, as the PM log's Reviewing. 28 px tall to tap, its block margins pulled in and centred in the row so the row keeps its
 * 18 px; positioned, so its lower edge (over the title) still takes the tap. A button, so the card's tap passes it by.
 * The PM's strip has it too (T346), after its vitals.
 */
export const WatchButton = ({ who, onWatch, icon }: { who: string; onWatch: () => void; /** the eye alone (T540: the kanban's card, whose top line also holds the idea's chip) */ icon?: boolean }) => (
  <div className="relative flex-none" style={{ marginBlock: '-0.3125rem', marginRight: 'auto', alignSelf: 'center' }}>
    <Button size="xs" variant="ghost" Icon={Eye} onClick={onWatch} data-watch-button aria-label={`Watch ${who}'s screen`} title={icon ? `Watch ${who}'s screen` : undefined}>{icon ? <span className="sr-only">Watch</span> : 'Watch'}</Button>
  </div>
);

export const workerLine = (worker: WorkerActivity) => `${worker.who} · ${worker.agent} · ${worker.action}`;

export function WorkerDetails({ worker }: { worker: WorkerActivity }) {
  return <div data-worker={worker.who} className="break-words">
    <div>{workerLine(worker)}</div>
    <div className="type-caption text-[var(--color-text-muted)]">{worker.model} · {worker.effort} effort</div>
  </div>;
}

/** An agent's details, in its dialog: status, last edit, progress, time on it, tokens, branch, commit and files, next, sub-agents. */
export function AgentDetails({ a }: { a: Agent }) {
  const status = a.blocked ? <>Blocked <N><RelativeTime at={a.line!.at} /></N> ago</>
    : a.word === 'at a prompt' ? 'At a permission prompt'
    : a.waiting ? <>Waiting on you · asked <N><RelativeTime at={a.line!.at} /></N> ago</>
    : a.asked ? <>Asked the PM <N><RelativeTime at={a.line!.at} /></N> ago</>
    : a.compacting ? COMPACTING
    : a.pm && (a.turn ?? a.moving) ? 'Active, mid-turn'
    : a.word[0]!.toUpperCase() + a.word.slice(1);
  const rows: [string, ReactNode][] = [
    ...(a.worker ? [['Worker', <WorkerDetails worker={a.worker} />] as [string, ReactNode]] : []),
    ['Status', status],
    ...(a.lastChange !== null && Number.isFinite(a.lastChange) ? [['Last edit', <><N><RelativeTime at={(a.nowS - a.lastChange) * 1000} /></N> ago</>] as [string, ReactNode]] : a.w?.lastSeen ? [['Last seen', <><N><RelativeTime at={a.w.lastSeen} /></N> ago</>] as [string, ReactNode]] : []),
    ...(a.line && a.line.kind !== 'done' && !(a.worker && a.line.kind === 'answer') ? [['Latest', <>{a.line.kind}, <N><RelativeTime at={a.line.at} /></N> ago: {a.line.text}</>] as [string, ReactNode]] : []),
    ...(a.since ? [['On it', <N><RelativeTime at={a.since} /></N>] as [string, ReactNode]] : []),
    ...(a.s?.tokens ? [['Tokens', <><N>{count(a.s.tokens)}</N>{a.pm ? ' this session' : ''}</>] as [string, ReactNode]] : []),
    ...(a.tree?.branch || a.w?.branch ? [['Branch', <span className="mono">{a.tree?.branch ?? a.w?.branch}</span>] as [string, ReactNode]] : []),
    ...(a.tree ? [['Commit', <>{a.tree.subject} · <N><RelativeTime at={a.tree.commitAt * 1000} /></N>{a.tree.dirty ? <> · <N>{a.tree.dirty}</N> files changed</> : null}</>] as [string, ReactNode]] : []),
    ...(a.proc && a.proc.n > 0 ? [['Running', <><N>{a.proc.n}</N>, the oldest <N><RelativeTime at={(a.nowS - a.proc.secs) * 1000} /></N></>] as [string, ReactNode]] : []),
    // the card's Codex runs or the limit's reset, and the member's allowance (T540: they were lines on the member's card;
    // the kanban's face has one line, so they are here)
    ...(a.codex ? [['Codex', <span data-codex="">{a.codex.replace(/^Codex limit: /, 'Limit: ').replace(/^Codex /, '')}</span>] as [string, ReactNode]] : []),
    ...(a.allowance ? [['Allowance', <span data-allowance="">{a.allowance.replace(/^Allowance: /, '')}</span>] as [string, ReactNode]] : []),
    ...(a.next > 0 ? [['Next', <><N>{a.next}</N> queued: {a.p.next!.join('; ')}</>] as [string, ReactNode]] : []),
    // the slots heavy jobs hold (T121): the PM's card lists every one, a member's its own
    ...(a.slots.length ? [[a.pm ? 'Held slots' : 'Held slot', <>{a.slots.map((x, i) => <span key={x.pid}>{i > 0 && ' · '}{a.pm && x.member ? `${x.member}: ` : ''}<span className="mono">{x.label}</span> ({x.kind ?? 'job'}, {x.machine === 'pc' ? 'PC' : x.on ?? 'laptop'}) <N><RelativeTime at={x.since} /></N></span>)}</>] as [string, ReactNode]] : []),
    ...(a.agents.length ? [['Sub-agents', <>{a.agents.map((s, i) => <span key={i}>{i > 0 && ' · '}{s.type} <N><RelativeTime at={s.at} /></N>: {s.description}</span>)}</>] as [string, ReactNode]] : []),
  ];
  return <dl className="rm-details">{rows.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
