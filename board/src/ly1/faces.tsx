// The card faces, every kind in one place: /preview/cards/ round 2, approved by the designer (LY1), on board.css.
// Three levels: meta 12 (the top line, led by the card's one status glyph), title 16, supporting 14; actions only
// where needed. Normal states are silent (an active agent's ring turns, nothing more); an exception's glyph carries
// its colour (amber: waiting on you; red: blocked) and its supporting line says what's needed.
// No expand-in-place (D236): a tap opens the card in its dialog, and an agent's details live there (AgentDetails).
import { Button, formatSpan, Menu, RelativeTime, TextArea } from '@levain/ui-react';
import { recipe } from '@levain/tokens';
import { Ellipsis, Eye } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { BoardQuestion, BoardState, Category, Live, Person, Run, Study, Todo, Wait, Watch } from '../../../core/types';
import { askOf } from '../../../core/board/asks.mjs';
import { statusLine } from '../../../core/board/status-line.mjs';
import { imagesOf, isSample, type Item, type Slot } from '../items';
import { originLine } from '../origins';
import { tag } from '../model';
import { silencedWord } from './SilenceActions';
import { firstLine } from '../markdown';
import { olderThan, secondsSince } from '../time';
import { BrainstormCardIcon, StatusIcon, StudyCardIcon, type Status } from './status';
import { PmContextBar } from './context';
import { checksState, checksWords, onItSince, placeTip, STAGE_WORD, stageMeans, STAGES, tipRows, type StageOf } from './stageTip';
import { ImageField, imagesWord } from './TodoDialog';
import { allMerged, waitingFor, waitWord, type Waiting } from './waitingFor';
import { lastOf } from '../apply.mjs';
import { ThinkingMark } from './ThinkingMark';
import { PrMark } from '../pr';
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
/** A supporting line that marks a real change once: the new words stand at full strength, then settle. */
function Line({ text }: { text: string }) {
  const seen = useRef<string | null>(null);
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    if (seen.current !== null && seen.current !== text) setFresh(f => f + 1);
    seen.current = text;
  }, [text]);
  return <p key={fresh} className={'body' + (fresh ? ' is-fresh' : '')}>{text}</p>;
}

/** How long a press holds before it shows a status line in full on a touch screen. */
const LONG_PRESS = 500;
/**
 * A card's one status line (T510, core/board/status-line.mjs): under its title, one line, its words cut with an
 * ellipsis and its age kept whole at the end; the whole line on hover (its title) and, on a touch screen, a long press
 * (which then doesn't open the card). Its age counts on with the clock, a minute at a time. Nothing when the card has none.
 */
export function StatusLine({ code, who, held, state }: { code?: string; who?: string; held?: string; state: Pick<BoardState, 'next' | 'progress'> }) {
  const [now, setNow] = useState(() => Date.now());
  const [full, setFull] = useState(false);
  const timer = useRef<number>(undefined), pressed = useRef(false);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => { window.clearInterval(t); window.clearTimeout(timer.current); }; }, []);
  const line = code ? statusLine({ code, who, held }, state, now) : null;
  if (!line) return null;
  return (
    <p className={'status-line' + (full ? ' full' : '')} data-status-line={line.kind} data-phase={line.phase} title={line.text}
      onPointerDown={e => { if (e.pointerType !== 'mouse') { pressed.current = false; timer.current = window.setTimeout(() => { pressed.current = true; setFull(f => !f); }, LONG_PRESS); } }}
      onPointerUp={() => window.clearTimeout(timer.current)} onPointerCancel={() => window.clearTimeout(timer.current)} onPointerLeave={() => window.clearTimeout(timer.current)}
      onContextMenu={e => { if (pressed.current) e.preventDefault(); }}
      // the long press's own click: never the card's tap
      onClickCapture={e => { if (pressed.current) { pressed.current = false; e.stopPropagation(); } }}>
      {/* the words cut, never the age (T510 r1) */}
      <span className="status-lead">{line.lead}</span>
      {line.age && <span className="status-age">{' · ' + line.age}</span>}
    </p>
  );
}

/* ---------------- the faces ---------------- */

/** A note (To do): its glyph, Note · T5, a quiet Queue and its age; the title. Content only: the caller gives it its card. */
/** An idea's card: Note · T5, Queue (on hover), its age; the idea; "2 images" when it has some. Assessed (T99): while its
 *  assessment waits on the PM a quiet "Assessing…"; once answered, an "Assessed" link that opens the answer. */
export function NoteFace({ t, onQueue, assessment, onAssessed }: { t: Todo; onQueue: () => void; assessment?: BoardQuestion; onAssessed?: (id: string) => void }) {
  return (
    <>
      <Meta left={<><StatusIcon status="todo" /><Lead>Note</Lead> · {t.id}</>} right={<>
        {/* its own press: never a tap on the card, never the start of a drag */}
        <button type="button" className="text-action reveal" onClick={e => { e.stopPropagation(); onQueue(); }} onPointerDownCapture={e => e.stopPropagation()}>Queue</button>
        <span><RelativeTime at={t.at} /></span>
      </>} />
      <h3 className="title" data-card-title>{t.text}</h3>
      {/* its pictures live in the dialog (D241): the card says how many */}
      {!!t.images?.length && <p className="line">{imagesWord(t.images)}</p>}
      {assessment && <p className="line" data-assess={assessment.answer ? 'assessed' : 'assessing'}>{assessment.answer
        // its own press, as Queue's: never a tap on the card, never the start of a drag
        ? <button type="button" className="text-action" onClick={e => { e.stopPropagation(); onAssessed?.(assessment.id); }} onPointerDownCapture={e => e.stopPropagation()}>Assessed</button>
        : <span className="assessing"><ThinkingMark />Assessing…</span>}</p>}
    </>
  );
}

/* ---------------- questions (T49) ---------------- */

/** An unanswered question waits on the PM; past 15 minutes it shows amber, as a member's waiting question does. */
export const questionLate = (q: BoardQuestion) => { const l = lastOf(q); return !l.answer && olderThan(l.at, 0.25); };
/**
 * A question in the left column's Ask: its glyph, Question · Q3, its age; the question; Waiting until the PM answers it
 * (amber past 15 minutes), "Asking the PM" instead while the asker waits on the PM's reply (T444), then Answered; "2 images" when it has some (T80), as an idea's card says. A done one (its answer dismissed) is muted. In the archive (T69): Archived,
 * or Made into idea T80.
 */
export function QuestionFace({ q }: { q: BoardQuestion }) {
  // a thread (T105) reads as its last question: answered, or waiting on the response; "Writing an idea…" while the PM writes one
  const late = questionLate(q), last = lastOf(q), replies = q.thread?.length ?? 0;
  // the asker asking the PM on it (T444): "Asking the PM" where it would say Waiting
  const state = q.archived ? 'archived' : q.writing ? 'writing' : last.answer ? 'answered' : q.asking ? 'asking' : 'waiting';
  const wait = q.asking ? 'Asking the PM' : 'Waiting';
  // a brainstorm (T339): Brainstorm · Q3, and the cards made from it so far
  const made = q.brainstorm ? [q, ...(q.thread ?? [])].reduce((n, t) => n + (t.ideas?.length ?? 0) + (t.tasks?.length ?? 0), 0) : 0;
  return (
    <>
      <Meta left={<>{q.brainstorm ? <BrainstormCardIcon label={last.answer ? 'Brainstorm, answered' : 'Brainstorm'} /> : <StatusIcon status={late ? 'you' : q.done || q.archived ? 'done' : 'ask'} label={late ? 'Waiting on the PM' : last.answer ? 'Answered' : 'Question'} />}<Lead>{q.brainstorm ? 'Brainstorm' : 'Question'}</Lead> · {q.id}</>} right={<span><RelativeTime at={q.at} /></span>} />
      <h3 className="title" data-card-title>{q.text}</h3>
      <p className="line" data-question-state={state}>{q.archived ? (q.closed ? 'Closed' : q.idea ? `Saved for later as ${q.idea}` : 'Archived') : q.writing ? <><ThinkingMark />Saving for later…</> : last.answer ? 'Answered' : late ? <span className="flag you"><ThinkingMark />{wait} <RelativeTime at={last.at} /></span> : <><ThinkingMark />{wait}</>}{replies > 0 && <> · {replies} {replies === 1 ? 'response' : 'responses'}</>}{made > 0 && <> · {made} made</>}</p>
      {!!q.images?.length && <p className="line" data-question-images>{imagesWord(q.images.length)}</p>}
      {q.brainstorm && <ConclusionLine q={q} />}
    </>
  );
}

/**
 * Whether an Ask thread folds to one line (T406 step 3): its last answer read (`read`, set as its dialog closed), or a
 * response sent after an answer and still waiting (the answer before it was read). A question with no answer yet, or
 * an answer not opened, shows whole.
 */
export const askFolded = (q: BoardQuestion) => !q.brainstorm && (lastOf(q).answer ? !!q.read : (q.thread?.length ?? 0) > 0);

/** An Ask thread folded to one line (T406 step 3): its glyph, the question's first line, and where it stands. */
export function AskLine({ q }: { q: BoardQuestion }) {
  const last = lastOf(q), late = questionLate(q);
  return (
    <span className="ask-line flex min-w-0 items-center gap-2xs" data-ask-line="">
      <StatusIcon status={late ? 'you' : last.answer ? 'done' : 'ask'} label={late ? 'Waiting on the PM' : last.answer ? 'Read' : q.asking ? 'Asking the PM' : 'Waiting'} />
      <span className="min-w-0 flex-1 truncate">{q.text.split('\n')[0]}</span>
      <span className="shrink-0 text-[var(--color-text-faint)]">{last.answer ? 'Read' : <><ThinkingMark />{q.asking ? 'Asking the PM' : 'Waiting'}</>}</span>
    </span>
  );
}

/** A brainstorm's conclusion line (T406 step 2): the option the designer picked (and their notes), their own response
 *  marked as the pick, or what Close with conclusion wrote; a quiet "No conclusion yet" until there is one. */
export function ConclusionLine({ q }: { q: BoardQuestion }) {
  const c = q.conclusion?.text;
  return c
    ? <p className="body" data-conclusion="set"><span className="text-[var(--color-text-default)]">Conclusion:</span> {c}</p>
    : <p className="body conclusion-none" data-conclusion="none">No conclusion yet</p>;
}

/** A study's card (T399): Study · its card when publish recorded one (no project: a board lists only its own, T403), its age; its title, and under it
 *  what it found (T400, its note) when noted. `menu`: the card's actions, at the top line's right; `link`: the title is
 *  the page's link (StudyCard). */
export function StudyFace({ s, menu, link }: { s: Study; menu?: ReactNode; link?: ReactNode }) {
  return (
    <>
      <Meta left={<><StudyCardIcon /><Lead>Study</Lead>{s.card && <> · <span data-study-card>{s.card}</span></>}</>} right={<><span><RelativeTime at={s.at} /></span>{menu}</>} />
      <h3 className="title" data-card-title>{link ?? s.title}</h3>
      {s.note && <p className="body" data-study-note>{s.note}</p>}
      {(s.round || s.decided) && <p className="line" data-study-state>{studyState(s)}</p>}
    </>
  );
}

/** A study's state line (T406): "Round n" once Needs work has sent one back; decided, "Went ahead" (with the designer's
 *  words) or "Dropped: <reason>". */
export function studyState(s: Pick<Study, 'round' | 'decided'>) {
  const round = s.round ? `Round ${s.round}` : '';
  if (!s.decided) return round;
  const how = s.decided.how === 'go' ? `Went ahead${s.decided.words ? `: ${s.decided.words}` : ''}` : `Dropped: ${s.decided.words ?? ''}`;
  return round ? `${how} · ${round}` : how;
}

/** A study's outcome (T406): what each button sends. Needs work's words go to the PM with its images; Go ahead's are
 *  optional (they go in decided.md); Drop's is a one-line reason. */
export type StudyOutcome = 'needs-work' | 'go' | 'drop';
const OUTCOMES: { value: StudyOutcome; label: string; box: string; send: string }[] = [
  { value: 'needs-work', label: 'Needs work', box: 'What needs work (it goes to the team; the page is redone at the same address)', send: 'Send' },
  { value: 'go', label: 'Go ahead', box: 'Your words, if any (they go in decided.md)', send: 'Go ahead' },
  { value: 'drop', label: 'Drop', box: 'Why it’s dropped, in a line', send: 'Drop' },
];
/** A Drop reason's length at most (core/board/actions.mjs's REASON_MAX). */
export const REASON_MAX = 200;

/** What a study's menu makes (T400): the add menu's forms, prefilled with the study named and linked. */
export type StudyMake = 'task' | 'brainstorm' | 'idea';
const MAKES: { value: StudyMake; label: string }[] = [{ value: 'task', label: 'New task' }, { value: 'brainstorm', label: 'New brainstorm' }, { value: 'idea', label: 'New idea' }];

/**
 * A study's card (T399, T400): its page's link (the title, stretched over the card, so a press anywhere opens the page in
 * a new tab) and its menu (levain Menu, a quiet ⋯ at the top line's right, after the time: the time's width never moves it): New task, New brainstorm, New idea, then
 * Archive, or Restore on an archived one.
 */
export function StudyCard({ s, i, onMake, onArchive, onRestore, onOutcome }: { s: Study; i: number; onMake: (make: StudyMake, s: Study) => void; onArchive: (name: string) => void; onRestore: (name: string) => void; onOutcome?: (how: StudyOutcome, s: Study, text: string, images: string[]) => Promise<boolean> }) {
  // a decided study (T406) keeps its makes; Archive and Restore aren't its: Drop archived it, Go ahead keeps it readable
  const items = [...MAKES, ...(s.decided ? [] : [s.archived ? { value: 'restore', label: 'Restore' } : { value: 'archive', label: 'Archive' }])];
  const pick = (v: string) => {
    if (v === 'archive') onArchive(s.name);
    else if (v === 'restore') onRestore(s.name);
    else onMake(v as StudyMake, s);
  };
  const menu = (
    <Menu label={`${s.title}: actions`} items={items} onSelect={pick} placement="bottom" align="end"
      trigger={p => (
        <button type="button" {...p} className="study-menu reveal" data-study-menu={s.name} aria-label={`Actions for ${s.title}`} title="Actions">
          <Ellipsis size={16} strokeWidth={1.75} aria-hidden />
        </button>
      )} />
  );
  return (
    <div className={'card study-card' + (s.archived && !s.decided ? ' dim' : '')} data-study={s.name} style={{ '--i': i } as React.CSSProperties}>
      <StudyFace s={s} menu={menu} link={(
        <a href={s.url} target="_blank" rel="noreferrer" className="study-link" data-study-link={s.name}
          aria-label={`${s.title}${s.archived ? ', archived' : ''}, opens in a new tab`}>{s.title}</a>
      )} />
      {onOutcome && !s.decided && !s.archived && <StudyOutcomes s={s} onOutcome={onOutcome} />}
    </div>
  );
}

/**
 * An open study's three buttons (T406): Needs work, Go ahead, Drop. A press opens its box under them (above the card's
 * stretched link): Needs work's notes with images (T396's ImageField, as on an answer), Go ahead's optional words, Drop's
 * one-line reason; its Send sends it. Pressed again, or Cancel, the box closes, its words kept until sent.
 */
function StudyOutcomes({ s, onOutcome }: { s: Study; onOutcome: (how: StudyOutcome, s: Study, text: string, images: string[]) => Promise<boolean> }) {
  const [open, setOpen] = useState<StudyOutcome | null>(null);
  const [words, setWords] = useState<Record<StudyOutcome, string>>({ 'needs-work': '', go: '', drop: '' });
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [sending, setSending] = useState(false);
  const o = OUTCOMES.find(x => x.value === open);
  const text = open ? words[open] : '';
  const line = open === 'drop' ? text.replace(/\s+/g, ' ').trim() : text.trim();
  const tooLong = open === 'drop' && line.length > REASON_MAX;
  const can = !!open && (open === 'go' || !!line) && !tooLong && !busy && !sending;
  const send = async () => {
    if (!open || !can) return;
    setSending(true);
    const ok = await onOutcome(open, s, line, open === 'needs-work' ? images : []);
    setSending(false);
    if (ok) { setWords(w => ({ ...w, [open]: '' })); if (open === 'needs-work') setImages([]); setOpen(null); }
  };
  return (
    <div className="study-outcomes" data-study-outcomes={s.name}>
      <div className="flex flex-wrap gap-3xs" role="group" aria-label={`${s.title}: outcome`}>
        {OUTCOMES.map(b => (
          <Button key={b.value} size="sm" variant={open === b.value ? 'primary' : 'outline'} aria-expanded={open === b.value}
            data-study-outcome={b.value} onClick={() => setOpen(v => v === b.value ? null : b.value)}>{b.label}</Button>
        ))}
      </div>
      {o && (
        <div className="space-y-2xs pt-xs" data-study-box={o.value}>
          <TextArea id={`study-${o.value}-${s.name}`} label={o.box} rows={2} value={text}
            onChange={e => setWords(w => ({ ...w, [o.value]: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter' && (o.value === 'drop' || e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
            error={tooLong ? `A reason is one line of at most ${REASON_MAX} characters (this one is ${line.length})` : undefined} />
          {o.value === 'needs-work' && <ImageField images={images} onImages={setImages} onBusy={setBusy} holds="An answer" />}
          <div className="flex flex-wrap items-center gap-3xs">
            <Button size="sm" variant="primary" disabled={!can} onClick={() => void send()} data-study-send={o.value}>{o.send}</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** An answer in Your work (D241's one compact size): Answer · Q3; the question as its title; the answer's first line. */
export function AnswerFace({ q }: { q: BoardQuestion }) {
  // a thread's latest answer (T105), under its first question
  const a = lastOf(q).answer;
  return (
    <div className="card compact" style={{ animation: 'none' }}>
      <Meta left={<><StatusIcon status="stack" label="Answer" /><Lead>Answer</Lead> · {q.id}</>} right={a ? <span><RelativeTime at={a.at} /></span> : null} />
      <h3 className="title" data-card-title>{q.text}</h3>
      <p className="line">{firstLine(a?.text ?? '') || '\u00a0'}</p>
    </div>
  );
}

/* ---------------- progression (D277, T33): a card's stage, from the server's harness facts ---------------- */

export { STAGE_WORD } from './stageTip';
/** "Building 2/3", "Checks failed", "For you": a stage in words. */
export const stageWord = (s: StageOf) => STAGE_WORD[s.stage] + (s.stage === 'building' && s.step ? ` ${s.step}${s.steps ? '/' + s.steps : ''}` : s.stage === 'building' && s.steps ? ` 0/${s.steps}` : s.stage === 'checks' ? ` ${checksState(s)}` : '');
/** The tooltip's hover delay, ms; focus (from the keyboard) and a tap show it at once. */
const TIP_DELAY = 300;
/**
 * A card's stage strip: seven pips, one per stage (Queued → Briefed → Building → Review → Checks → For you → Merged), those
 * reached drawn in, then the stage in words, in the stage's colour (T52, board.css). `code` labels it when a card
 * carries several. It's a button for its tooltip (the seven stages, the current one marked, what it means): after a
 * short hover, at once on keyboard focus or a tap; it closes on leave, blur, a press elsewhere or Escape. A press on it
 * never opens its card or starts a drag. The tooltip lives on the body, fixed, so no card clips it; Reduce Motion fades it only.
 */
export function Strip({ s, code }: { s: StageOf; code?: string }) {
  const reduce = useReducedMotion();
  const at = STAGES.indexOf(s.stage), word = stageWord(s);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; side: 'below' | 'above' }>();
  const button = useRef<HTMLButtonElement>(null), tip = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined), pointer = useRef('');
  const id = useId();
  const wait = () => window.clearTimeout(timer.current);
  const show = () => { wait(); setOpen(true); };
  const hide = () => { wait(); setOpen(false); };
  useEffect(() => wait, []);
  // placed under the strip (above it near the window's foot), kept in place through a scroll or a resize
  useLayoutEffect(() => {
    if (!open) { setPos(undefined); return; }
    const place = () => {
      const a = button.current?.getBoundingClientRect(), t = tip.current;
      if (a && t) setPos(placeTip(a, { width: t.offsetWidth, height: t.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
    };
    place();
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);
  // a press elsewhere, or Escape anywhere, closes it
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!button.current?.contains(e.target as Node) && !tip.current?.contains(e.target as Node)) hide(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); hide(); } };
    document.addEventListener('pointerdown', down, true); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  // Checks says its state once, in full ("Checks failed: test suite"); every other stage its word
  const label = `${code ? code + ' ' : ''}stage: ${checksWords(s) || word} (${STAGES.map(x => STAGE_WORD[x]).join(', ')})`;
  return (
    <>
      <button ref={button} type="button" className="strip" data-stage={s.stage} data-checks={checksState(s) || undefined} aria-label={label} aria-describedby={open ? id : undefined}
        // its own press: never the card's tap, never the start of a drag
        onPointerDown={e => { pointer.current = e.pointerType; e.stopPropagation(); }}
        onPointerEnter={e => { if (e.pointerType === 'mouse') { wait(); timer.current = window.setTimeout(show, TIP_DELAY); } }}
        onPointerLeave={e => { if (e.pointerType === 'mouse') hide(); }}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) show(); }}
        onBlur={hide}
        onClick={e => {
          e.stopPropagation();
          // a tap or a key toggles it; a mouse click shows it now, without the wait
          if (e.detail === 0 || pointer.current === 'touch' || pointer.current === 'pen') setOpen(o => !o); else show();
          pointer.current = '';
        }}>
        <span className="pips" aria-hidden>{STAGES.map((x, i) => <i key={x} data-on={i < at ? '' : undefined} data-at={i === at ? '' : undefined} />)}</span>
        <span aria-hidden>{code && <span className="code">{code} </span>}<span className="word">{word}</span></span>
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div key="tip" ref={tip} id={id} role="tooltip" className="stage-tip" data-stage={s.stage} data-checks={checksState(s) || undefined} data-side={pos?.side}
              style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}
              // a portal's events still reach the card through React: a tap on the tooltip never opens it
              onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
              initial={{ opacity: 0, y: reduce ? 0 : pos?.side === 'above' ? 4 : -4 }} animate={{ opacity: 1, y: 0, transition: recipe.quick }}
              exit={{ opacity: 0, transition: recipe.contentOut }}>
              <ol>{tipRows(s).map(r => <li key={r.stage} data-state={r.state} aria-current={r.state === 'now' ? 'step' : undefined}><i aria-hidden />{r.text}</li>)}</ol>
              <p>{stageMeans(s)}</p>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

/** A Queued line: PM · T6, its age (and its planned release, T44); the title; its stage strip; why it waits: a hold's reason, else Next up. Content only. */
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
/** A card's category label and its change, as a card face takes it (T213). */
export type CategoryPick = { list: Category[]; onPick?: (name: string) => void };

/** A Queued card's number as its ticket dialog shows it (T407, T408): "· <pick>" after it when non-default. */
export const ticketNumber = (t: Todo) => {
  const pick = pickTag(t);
  return pick ? `${t.id} · ${pick}` : t.id;
};

export const TicketFace = ({ t, stage, version, waits, onOpenCard, category }: { t: Todo; stage?: StageOf; version?: string; waits?: Waiting[]; onOpenCard?: (id: string) => (() => void) | undefined; category?: CategoryPick }) => {
  const pick = pickTag(t);
  return (
    <>
      <Meta left={<><StatusIcon status="queued" /><Lead>PM</Lead> · {t.id}{pick ? (t.agent === 'agy' ? <span data-card-agent="agy"> · {pick}</span> : <span data-card-pick=""> · {pick}</span>) : null}{isSample(t) ? ' · sample' : ''}</>} right={<>{category && <CategoryLabel value={t.category} {...category} />}<Version v={version} /><span><RelativeTime at={t.at} /></span></>} />
      <h3 className="title" data-card-title>{t.text}</h3>
      {stage && <Strip s={stage} />}
      {t.hold ? <Held reason={t.hold.reason} waits={waits} onOpenCard={onOpenCard} /> : <p className="line">Next up</p>}
    </>
  );
};

/**
 * A held card's footer (T147): one inset box under the strip, so the stage, what the card waits for and why read as
 * three things. Its label ("Waiting for", or "Waiting" for an old hold that names no card) carries the hold's blue; the
 * chips (T116) on their own row; then the reason, smaller and muted.
 */
const Held = ({ reason, waits, onOpenCard }: { reason: string; waits?: Waiting[]; onOpenCard?: (id: string) => (() => void) | undefined }) => (
  <div className="held" data-hold-box="">
    <p className="held-label flag waiting" data-hold-label="">{waits?.length ? 'Waiting for' : 'Waiting'}</p>
    {waits?.length ? <WaitsLine waits={waits} onOpenCard={onOpenCard} /> : null}
    <p className="held-reason" data-reason="">{reason}</p>
  </div>
);

/** The chip a member's wait names (T187): who or what it waits on; none for a blocker or a plain park. */
const waitChip = (w: Wait): string => (w.kind === 'question' || w.kind === 'pc' ? w.to ?? '' : w.kind === 'you' ? 'you' : w.kind === 'project' ? w.project ?? '' : '');
/** Its glyph's colour: amber when it waits on the designer, red for a blocker, else the hold's blue. */
export const waitTone = (w: Wait) => (w.kind === 'blocked' ? 'blocked' : w.kind === 'you' || (w.kind === 'question' && w.to === 'you') ? 'you' : 'waiting');
/**
 * What a member in progress waits on (T187), on its card and in its dialog: the held Queued card's box (T147), reused.
 * Its label ("Blocked" in red; "Waiting for" in amber when it's the designer, else the hold's blue; "Waiting" for a
 * plain park; "Working on the PC" for a job running there, T329, with no chip); the chip of who or what (you, the PM,
 * the PC, a project; the cards a stacked one waits for, as a hold's);
 * then why, a question's or blocker's age first. A silenced one says until when.
 */
export function WaitBox({ wait, state, silenced, onOpenCard }: { wait: Wait; state: Pick<BoardState, 'next' | 'progress'>; silenced?: string; onOpenCard?: (id: string) => (() => void) | undefined }) {
  const chip = waitChip(wait), tone = waitTone(wait);
  const label = wait.kind === 'blocked' ? 'Blocked' : wait.kind === 'parked' ? 'Waiting' : wait.working ? 'Working on the PC' : 'Waiting for';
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

/** The tiers' names (T104, core/tiers.mjs), for the mark's tooltip. */
const TIER_NAMES: Record<string, string> = { S: 'Small fix', V: 'Visible change: a look', L: 'Logic: a merge decide', H: 'Harness' };

/**
 * A card that has started (D286) and no member's card carries yet (T127): who has it (PM until a member opens it) · its
 * code, its tier (T104: S, V, L or H, set when it was taken), its age; the title; its stage strip.
 */
export const StartedFace = ({ t, stage, category, state }: { t: { id: string; text: string; at: string; tier?: string }; stage?: StageOf; category?: CategoryPick & { value?: string }; state?: Pick<BoardState, 'next' | 'progress'> }) => (
  <>
    <Meta left={<><StatusIcon status="queued" label="Started" /><Lead>{stage?.who ?? 'PM'}</Lead> · {t.id}{t.tier ? <> · <span className="tier" data-tier={t.tier} title={TIER_NAMES[t.tier] ?? t.tier}>{t.tier}</span></> : null}</>} right={<>{category && <CategoryLabel {...category} />}<span><RelativeTime at={t.at} /></span></>} />
    <h3 className="title" data-card-title>{t.text}</h3>
    {state && <StatusLine code={t.id} state={state} />}
    {stage && <Strip s={stage} />}
  </>
);

/** In progress's own card for a started card no member carries (T127): who has it (PM until a member opens it) · its
 *  code and tier, its age; the title; its stage strip. Nothing to open: its dialog is its member's, once one carries it. */
export function AloneCard({ t, stage, i, category, state }: { t: { id: string; text: string; at: string; tier?: string }; stage?: StageOf; i: number; category?: CategoryPick & { value?: string }; state?: Pick<BoardState, 'next' | 'progress'> }) {
  return <article className="card" data-id={t.id} data-alone={t.id} style={{ '--i': i } as React.CSSProperties}><StartedFace t={t} stage={stage} category={category} state={state} /></article>;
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
export function AlarmFace({ r, context }: { r: Run; context?: number | null }) {
  const warning = r.tone === 'warning';
  return (
    <>
      <Meta left={<><StatusIcon status={alarmStatus(r)} label={warning ? 'Warning' : 'Needs you'} /><Lead>{warning ? 'Warning' : 'Alarm'}</Lead> · {r.id}</>} />
      <h3 className="title" data-card-title>{r.title ?? r.what}</h3>
      {/* the release warning once Prep next release is pressed (T61) says so until the Cut item lands */}
      {context ? <p className="line"><PmContextBar n={context} /></p> : <p className="line" {...(r.prep?.asked ? { 'data-prep-asked': '' } : {})}>{r.prep?.asked ? `Asked the PM to prep ${r.prep.version}` : r.title && r.what ? r.what : 'Needs you'}</p>}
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
export function ItemFace({ it }: { it: Item }) {
  const sample = isSample(it.kind === 'decide' ? it.d : it.kind === 'look' ? it.l : it.r);
  const blocks = it.kind === 'decide' && it.d.blocks ? <span>Blocks <span className="ref n">{it.d.blocks.replace(/ build$/, '')}</span></span> : null;
  const kind = it.kind === 'decide' ? 'Decide' : it.kind === 'look' ? 'Look' : 'Run';
  const text = it.kind === 'decide' ? it.d.q : it.kind === 'look' ? it.l.what : it.r.what;
  const n = it.kind === 'decide' ? (it.d.options?.length || 2) : it.kind === 'look' ? imagesOf(it).length : it.r.commands.length;
  const what = it.kind === 'decide' ? 'option' : it.kind === 'look' ? 'image' : 'command';
  const line = text && text !== it.title ? text : n > 0 ? `${n} ${what}${n === 1 ? '' : 's'}` : '';
  // the card it answers takes the supporting line (T73: one quiet line; the compact card keeps its one size)
  const from = originLine(it.origins);
  // a merge card's PR (T321): its number and checks, quietly
  const pr = it.kind === 'decide' ? it.d.pr : it.kind === 'look' ? it.l.pr : undefined;
  return (
    <>
      <Meta left={<><StatusIcon status={itemStatus(it)} /><Lead>{kind}</Lead> · {it.id}{sample ? ' · sample' : ''}</>} right={blocks ?? (pr ? <PrMark pr={pr} /> : null)} />
      <h3 className="title" data-card-title>{it.title}</h3>
      {from ? <p className="line" data-origin-line>{from}</p> : <p className="line">{line || '\u00a0'}</p>}
    </>
  );
}

/** A stack slot's face: an item's card, or a visual decision's pair (T36): the look's card on top, the decide's pinned
 *  under it showing its top line (Decide · D14 · its title). One slot: they move, open and close as one. */
export function SlotFace({ s }: { s: Slot }) {
  if (s.kind !== 'pair') return <div className="card compact" style={{ animation: 'none' }}><ItemFace it={s} /></div>;
  return (
    <div className="pair" data-pair={s.decide.id}>
      <div className="card compact" style={{ animation: 'none' }}><ItemFace it={s.look} /></div>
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
  return { who, p, since, codes, stages, line, w, s, nowS, wait, tree, proc, pm, moving, turn, lastChange, word, blocked, waiting, asked, done, parked, compacting, ring, ticket, title, version, agents: pm ? state.watch?.agents ?? [] : [], slots: (state.watch?.slots ?? []).filter(x => pm || x.member === who), codex: codexLine(codes, state.watch?.codex), allowance: w?.allowance || null, next: p.next?.length ?? 0 };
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
export const WatchButton = ({ who, onWatch }: { who: string; onWatch: () => void }) => (
  <div className="relative flex-none" style={{ marginBlock: '-0.3125rem', marginRight: 'auto', alignSelf: 'center' }}>
    <Button size="xs" variant="ghost" Icon={Eye} onClick={onWatch} data-watch-button aria-label={`Watch ${who}'s screen`}>Watch</Button>
  </div>
);

/**
 * Someone in progress (a column card, D241: in full, at a glance): glyph, name · ticket, time on it / the title / one
 * line: what an exception needs (its lead words in the status colour), else the latest progress; then what it waits on,
 * in the Queued card's box (T187, WaitBox), in place of the exception's line. Sub-agents and the rest are in the dialog
 * (AgentDetails).
 */
export function AgentFace({ a, state, onOpenCard, category, onWatch }: { a: Agent; state: Pick<BoardState, 'next' | 'progress' | 'silences'>; onOpenCard?: (id: string) => (() => void) | undefined; category?: CategoryPick & { value?: string }; onWatch?: () => void }) {
  return (
    <>
      <Meta left={<><StatusIcon status={agentStatus(a)} label={agentWord(a)} /><Lead>{a.who}</Lead>{a.codes.map(c => ' · ' + c).join('')}</>}
        after={onWatch && <WatchButton who={a.who} onWatch={onWatch} />} right={a.since || a.version || category ? <>{category && <CategoryLabel {...category} />}<Version v={a.version} />{a.since && <span><RelativeTime at={a.since} /></span>}</> : null} />
      <h3 className="title" data-card-title>{a.title}</h3>
      {/* the card's status line (T510): who, what step, started or finished, how long; it says what the latest progress line did */}
      {!a.pm && <StatusLine code={a.ticket} who={a.who} held={a.parked || undefined} state={state} />}
      {a.stages.map(x => <Strip key={x.code} s={x.s} code={a.stages.length > 1 ? x.code : undefined} />)}
      {a.compacting ? <p className="body" data-compacting="">{COMPACTING}</p>
        : !a.waiting && !a.blocked && !a.asked && a.line && a.line.kind !== 'done' && a.line.kind !== 'answer' && !(!a.pm && statusLine({ code: a.ticket, who: a.who, held: a.parked || undefined }, state)) && <Line text={a.line.text.replace(/^[A-Z]+\d+ /, '')} />}
      {a.codex && <p className="type-caption text-[var(--color-text-muted)]" data-codex="">{a.codex}</p>}
      {a.allowance && <p className="type-caption text-[var(--color-text-muted)]" data-allowance="">{a.allowance}</p>}
      {a.wait ? <WaitBox wait={a.wait} state={state} silenced={a.wait.key ? state.silences?.[a.wait.key] : undefined} onOpenCard={onOpenCard} /> : <>
      {a.waiting && (
        <p className="body">{a.line?.kind === 'question' ? <><span className="flag you">Asked <RelativeTime at={a.line.at} /> ago</span>: {a.line.text}</> : 'At a permission prompt'}</p>
      )}
      {a.blocked && a.line && (
        <p className="body"><span className="flag blocked">Blocked <RelativeTime at={a.line.at} /></span>: {a.line.text.replace(/^[a-z0-9/._-]+:\s*/i, '')}</p>
      )}
      {a.asked && a.line && (
        <p className="body"><span className="flag">Asked the PM <RelativeTime at={a.line.at} /> ago</span>: {a.line.text}</p>
      )}
      </>}
    </>
  );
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
    ['Status', status],
    ...(a.lastChange !== null && Number.isFinite(a.lastChange) ? [['Last edit', <><N><RelativeTime at={(a.nowS - a.lastChange) * 1000} /></N> ago</>] as [string, ReactNode]] : a.w?.lastSeen ? [['Last seen', <><N><RelativeTime at={a.w.lastSeen} /></N> ago</>] as [string, ReactNode]] : []),
    ...(a.line && a.line.kind !== 'done' ? [['Latest', <>{a.line.kind}, <N><RelativeTime at={a.line.at} /></N> ago: {a.line.text}</>] as [string, ReactNode]] : []),
    ...(a.since ? [['On it', <N><RelativeTime at={a.since} /></N>] as [string, ReactNode]] : []),
    ...(a.s?.tokens ? [['Tokens', <><N>{count(a.s.tokens)}</N>{a.pm ? ' this session' : ''}</>] as [string, ReactNode]] : []),
    ...(a.tree?.branch || a.w?.branch ? [['Branch', <span className="mono">{a.tree?.branch ?? a.w?.branch}</span>] as [string, ReactNode]] : []),
    ...(a.tree ? [['Commit', <>{a.tree.subject} · <N><RelativeTime at={a.tree.commitAt * 1000} /></N>{a.tree.dirty ? <> · <N>{a.tree.dirty}</N> files changed</> : null}</>] as [string, ReactNode]] : []),
    ...(a.proc && a.proc.n > 0 ? [['Running', <><N>{a.proc.n}</N>, the oldest <N><RelativeTime at={(a.nowS - a.proc.secs) * 1000} /></N></>] as [string, ReactNode]] : []),
    ...(a.next > 0 ? [['Next', <><N>{a.next}</N> queued: {a.p.next!.join('; ')}</>] as [string, ReactNode]] : []),
    // the slots heavy jobs hold (T121): the PM's card lists every one, a member's its own
    ...(a.slots.length ? [[a.pm ? 'Held slots' : 'Held slot', <>{a.slots.map((x, i) => <span key={x.pid}>{i > 0 && ' · '}{a.pm && x.member ? `${x.member}: ` : ''}<span className="mono">{x.label}</span> ({x.kind ?? 'job'}, {x.machine === 'pc' ? 'PC' : 'laptop'}) <N><RelativeTime at={x.since} /></N></span>)}</>] as [string, ReactNode]] : []),
    ...(a.agents.length ? [['Sub-agents', <>{a.agents.map((s, i) => <span key={i}>{i > 0 && ' · '}{s.type} <N><RelativeTime at={s.at} /></N>: {s.description}</span>)}</>] as [string, ReactNode]] : []),
  ];
  return <dl className="rm-details">{rows.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
