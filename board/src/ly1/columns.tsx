// The kanban's columns: one head for desktop and the phone (T109), and the phone's pills (an icon and a count).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Column as LevainColumn, CountBadge } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown, Lightbulb, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { progressCount } from '../counts';
import { BrainstormIcon, StatusIcon, StudiesIcon, type Status } from './status';

/**
 * A column's glyph, on its head and its phone pill (the heads are the legend): its status glyph, decorative. Ideas' is
 * lucide's lightbulb (T145, as T141 made the pill's), the idea cards keep the small ring.
 */
export function ColumnGlyph({ status, title }: { status: Status; title?: string }) {
  return title === 'Ideas' ? <Lightbulb className="ic st" data-status={status} aria-hidden /> : <StatusIcon status={status} decorative />;
}

/**
 * A column's count, levain's CountBadge (T88: its `className` adds the board's: `count`, and ` you` for the board's
 * amber, D-amber); with `pool` (In progress), "N / X": the pool size muted, and a name that says both (T58). `inherit`:
 * the figure takes its parent's colour (a phone pill's, lit when current), not levain's faint (GAPS.md).
 */
export function Count({ n, pool, className = '', inherit }: { n: number; pool?: number; className?: string; inherit?: boolean }) {
  const tone = inherit ? ' text-inherit' : '';
  if (pool === undefined) return <CountBadge count={n} className={'count ' + className + tone} />;
  const c = progressCount(n, pool);
  return <span className={'count ' + className}><span aria-hidden><CountBadge count={n} className="text-inherit" /><span className="of">{c.ofPool}</span></span><span className="sr-only">{c.name}</span></span>;
}

export interface ColumnSpec {
  /** `hideCount`: no number on the head (D-T406count: Ideas' Open line gives its counts); its phone pill and closed rail keep it */
  title: string; glyph: Status; count: number; pool?: number; you?: boolean; marks?: ReactNode; action?: ReactNode; hideCount?: boolean
}

/**
 * A column, levain's Column (T115, D-levainColumn; D245: in its own container, a quiet surface behind its head and its
 * cards, as tall as they are; the page scrolls, D242): its head (the board's glyph, 14 medium, the board's Count, amber
 * when it's waiting on you, then its marks and its action), then its cards. levain holds the measurements: the head is
 * the stack's head (h-8, text centred) with the stack's room under it (3xs plus 4 px). The head's glyph and its action
 * line up with the cards' edges, as a column's empty line does (T135, over D-T67margin; board.css takes levain's px-md
 * off the head). `column` stays on the
 * section for board.css and the checks. The phone's columns have the same head (T109): its pill is only an icon and a
 * count.
 */
export function Column({ title, glyph, count, pool, you, marks, action, hideCount, children }: ColumnSpec & { children: ReactNode }) {
  return (
    <LevainColumn className="column" title={title} icon={<ColumnGlyph status={glyph} title={title} />}
      count={hideCount ? undefined : <Count n={count} pool={pool} className={you && count > 0 ? 'you' : ''} />} marks={marks} action={action}>
      {children}
    </LevainColumn>
  );
}

/**
 * The column container's surface and inner padding (D245), as levain's Column draws them on its section and its body
 * (patterns/Column.tsx): its corners, its quiet fill, the room above its head and round its cards. levain doesn't export
 * them (GAPS), so they're copied here; test/board-work-container.test.ts holds them to levain's.
 */
export const COLUMN_BOX = 'rounded-[calc(var(--radius-lg)+0.25rem)] pt-2xs bg-[var(--color-border-subtle)] dark:bg-[var(--color-surface-section)]';
export const COLUMN_PAD = 'px-xs pb-xs';

/**
 * Your work's container (T135): the columns' container (D245) round the stack, its head ("Your work N", its glyph, Show
 * all), its cards and its empty box. Its head lines up with the cards' edge as the columns' do (board.css).
 */
export function WorkBox({ children }: { children: ReactNode }) {
  return <div data-work-box="" className={'min-w-0 text-[var(--color-text-default)] ' + COLUMN_BOX}><div className={'space-y-2xs ' + COLUMN_PAD}>{children}</div></div>;
}

/**
 * A column's pill on the phone (T109, for levain's ColumnStrip; T141: Ideas' is lucide's lightbulb, as the head's now, T145; the cards keep
 * the dashed ring, D250): its glyph and its count, no words; In progress keeps
 * "3 / 8" (T137: no + PM) and the exceptions' marks (a space before them, so the name doesn't run "8 workers1 waiting"). The words are in its name, "Queued, 7" (visually hidden), and on
 * the column's head under it.
 */
export function pill(c: ColumnSpec): { label: ReactNode; count: ReactNode } {
  return {
    label: <><ColumnGlyph status={c.glyph} title={c.title} /><span className="sr-only">{c.title}, </span></>,
    count: c.pool === undefined
      ? <Count n={c.count} inherit />
      : <><Count n={c.count} pool={c.pool} />{c.marks && <>{' '}{c.marks}</>}</>,
  };
}

/** A flag the viewer turns on and off, kept in this browser under `key` ("1" when on); `initial` to start with, and when
 *  storage is out of reach. One that starts on (T406 step 3) keeps "0" when turned off. */
function useStoredFlag(key: string, initial = false): [boolean, () => void] {
  const [on, set] = useState(() => { try { const v = localStorage.getItem(key); return v === '1' ? true : v === '0' ? false : initial; } catch { return initial; } });
  const toggle = () => set(c => {
    try { if (!c === initial) localStorage.removeItem(key); else localStorage.setItem(key, c ? '0' : '1'); } catch { /* kept for this page only */ }
    return !c;
  });
  return [on, toggle];
}

/** Whether a section is collapsed (T136): the viewer's own, kept in this browser; open to start with (or `shut`, T406
 *  step 3's Later), and so when storage is out of reach. */
export const useCollapsed = (name: string, shut = false) => useStoredFlag('ringmaster:collapsed:' + name, shut);

/** Whether Ideas is open from its rail (T268): the viewer's own, kept in this browser; closed to start with, and when storage is out of reach. */
export const RAIL_KEY = 'ringmaster:rail:ideas';
export const useRailOpen = () => useStoredFlag(RAIL_KEY);

/**
 * The desktop kanban's tracks (T268): Ideas' rail first, 2.5rem closed (no share of the width: Queued and In progress
 * lead), today's 1fr open; the board's grid animates between the two (the same numbers, so they interpolate).
 */
export const gridColumns = (open: boolean) => `minmax(2.5rem, ${open ? 1 : 0}fr) 1fr 1.2fr`;

const railButton = 'block rounded-full p-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)]';

/** "1 question", "2 ideas": a count and its noun, for a name read aloud. */
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The lists under Ideas a rail button opens to (T285, T339, T399). */
export type RailList = 'questions' | 'brainstorms' | 'studies';

/** Questions' share of the closed strip (T285): how many there are, and how many have waited on the PM past 15 minutes. */
export interface RailQuestions { count: number; late: number }

/**
 * Brings Questions' head into view (T285), from the closed strip's Questions button: the head at the top of the window,
 * under the bar (its scroll margin), and focus on its chevron, the first thing in it, without a second scroll.
 */
export function showQuestions(root: ParentNode, smooth: boolean, which: RailList = 'questions') {
  const head = root.querySelector<HTMLElement>(`[data-${which}-head]`);
  if (!head) return;
  head.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  head.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
}

/**
 * Ideas on a computer (T268): a narrow rail at the kanban's left, closed by default; its expand button (lucide's
 * panel-left-open), then the column's icon and count, stacked; then, a small gap under them, Questions' (T285): its
 * head's icon and count, amber when one has waited on the PM past 15 minutes, as the head's is. Open, it's today's
 * column (its cards, chevron, counts and Questions), a fold button beside its chevron. The contents fade in after the
 * track (levain's contentIn; none under reduced motion); the grid's own motion is Board's. Focus follows the button
 * pressed: to the fold button on open, back to the expand button on close. Questions' button opens it too, and once the
 * tracks have shifted (the cards' heights settle with the width) scrolls Questions' head into view, focus on its
 * chevron. Brainstorms' button (T339), under it while there are brainstorms, does the same for Brainstorms' head, and
 * Studies' (T399), under that while there are studies, for Studies' head. Closed,
 * there's no Ideas list, so nothing drags into it.
 */
export function IdeasRail({ spec, body, open, onToggle, questions, brainstorms = 0, studies = 0 }: {
  spec: ColumnSpec; body: ReactNode; open: boolean; onToggle: () => void; questions: RailQuestions; brainstorms?: number; studies?: number;
}) {
  const reduce = useReducedMotion();
  const expand = useRef<HTMLButtonElement>(null), fold = useRef<HTMLButtonElement>(null);
  const pressed = useRef<'rail' | RailList | null>(null);
  useEffect(() => {
    const from = pressed.current;
    if (!from) return;
    pressed.current = null;
    if (!open) { expand.current?.focus(); return; }
    if (from === 'rail') { fold.current?.focus(); return; }
    const t = setTimeout(() => showQuestions(document, !reduce, from), reduce ? 0 : motionFor('shift', false).duration * 1000);
    return () => clearTimeout(t);
  }, [open]);
  const toggle = (from: 'rail' | RailList) => { pressed.current = from; onToggle(); };
  const qs = counted(questions.count, 'question') + (questions.late > 0 ? `, ${questions.late} late` : '');
  return (
    <div id="ideas-rail" data-ideas-rail={open ? 'open' : 'closed'} className="min-w-0">
      <AnimatePresence initial={false}>
        <motion.div key={open ? 'open' : 'closed'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={motionFor('contentIn', reduce)}>
          {open ? (
            <Column {...spec} action={<span className="flex items-center">{spec.action}
              <button ref={fold} type="button" aria-expanded aria-controls="ideas-rail" aria-label="Fold Ideas" title="Fold Ideas" onClick={() => toggle('rail')} className={railButton}><PanelLeftClose size={18} aria-hidden /></button></span>}>
              {body}
            </Column>
          ) : (
            <section aria-label="Ideas" data-rail="" className={'flex flex-col items-center gap-xs pb-xs ' + COLUMN_BOX}>
              <span className="flex h-8 items-center">
                <button ref={expand} type="button" aria-expanded={false} aria-controls="ideas-rail" aria-label={`Open Ideas, ${counted(spec.count, 'idea')}, ${qs}`} title="Open Ideas" onClick={() => toggle('rail')} className={railButton}><PanelLeftOpen size={18} aria-hidden /></button>
              </span>
              <ColumnGlyph status={spec.glyph} title={spec.title} />
              <span aria-hidden><Count n={spec.count} /></span>
              <button type="button" data-rail-questions="" aria-expanded={false} aria-controls="ideas-rail" aria-label={`Open Ask, ${qs}`} title="Open Ask" onClick={() => toggle('questions')}
                className="mt-2xs flex flex-col items-center gap-xs rounded-full px-3xs py-2xs hover:bg-[var(--color-state-hover)]">
                <StatusIcon status="ask" decorative />
                <span aria-hidden><Count n={questions.count} className={questions.late > 0 ? 'you' : ''} /></span>
              </button>
              {/* Brainstorms' (T339), under Questions', as its list is: only while there are some */}
              {brainstorms > 0 && (
                <button type="button" data-rail-brainstorms="" aria-expanded={false} aria-controls="ideas-rail" aria-label={`Open Brainstorms, ${counted(brainstorms, 'brainstorm')}`} title="Open Brainstorms" onClick={() => toggle('brainstorms')}
                  className="flex flex-col items-center gap-xs rounded-full px-3xs py-2xs hover:bg-[var(--color-state-hover)]">
                  <BrainstormIcon />
                  <span aria-hidden><Count n={brainstorms} /></span>
                </button>
              )}
              {/* Studies' (T399), under Brainstorms', as its list is: only while there are some */}
              {studies > 0 && (
                <button type="button" data-rail-studies="" aria-expanded={false} aria-controls="ideas-rail" aria-label={`Open Studies, ${studies} ${studies === 1 ? 'study' : 'studies'}`} title="Open Studies" onClick={() => toggle('studies')}
                  className="flex flex-col items-center gap-xs rounded-full px-3xs py-2xs hover:bg-[var(--color-state-hover)]">
                  <StudiesIcon />
                  <span aria-hidden><Count n={studies} /></span>
                </button>
              )}
            </section>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** A head's chevron (T136): down when its cards show, right when they're collapsed; it turns with the board's collapse motion. */
export function Chevron({ name, collapsed, onToggle, controls }: { name: string; collapsed: boolean; onToggle: () => void; controls: string }) {
  const reduce = useReducedMotion();
  return (
    <button type="button" aria-expanded={!collapsed} aria-controls={controls} aria-label={(collapsed ? 'Expand ' : 'Collapse ') + name} onClick={onToggle}
      className="block rounded-full p-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)]">
      <motion.span className="block" initial={false} animate={{ rotate: collapsed ? -90 : 0 }} transition={motionFor('collapse', reduce)}><ChevronDown size={18} /></motion.span>
    </button>
  );
}

/** A head's cards, collapsing to nothing and opening again with the board's collapse motion (none under reduced motion). */
export function Collapse({ id, collapsed, children }: { id: string; collapsed: boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {!collapsed && (
        <motion.div key="open" id={id} data-collapse={id} transition={motionFor('collapse', reduce)}
          initial={{ height: 0, opacity: 0, overflow: 'hidden' }} animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
          exit={{ height: 0, opacity: 0, overflow: 'hidden' }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Queued's sections (T136, D-T136split; T134): New, the cards with no brief yet, then Briefed's lists. New's list is
 * always there, mounted first, so levain's SortableGroup (the last registered list in reach wins) keeps Briefed winning
 * the band between them, as under T136. What collapses (the board's collapse motion; none under reduced motion) is New's
 * label above it and the hairline with Briefed's label below it, so with no New cards Queued is any column: the Briefed
 * cards right under the head. They open when a card arrives in New, and while an Ideas card in the hand is over Queued
 * (`over`), New's list then holding a dashed drop box a card's height (`dropHeight`), opening with them, until levain's
 * own gap takes its place. With no Briefed cards New is all there is: its label with its cards, no hairline, Queued's
 * empty line (`emptyLine`) when it's empty too. `newList` draws New's list round its empty node.
 */
export function QueuedSections({ fresh, briefed, over, dropHeight, newList, emptyLine, briefedLists }: {
  fresh: number; briefed: number; over: boolean; dropHeight?: number; newList: (empty: ReactNode) => ReactNode; emptyLine: ReactNode; briefedLists: ReactNode;
}) {
  const label = (key: string, text: string) => <h3 className="type-caption m-0 pb-2xs text-[var(--color-text-muted)]" data-queued-label={key}>{text}</h3>;
  const open = fresh > 0 || over;
  const empty = briefed === 0 && !over ? emptyLine
    : <Collapse id="queued-drop" collapsed={!over}><div data-queued-drop="" aria-hidden className="queued-drop" style={{ height: dropHeight }} /></Collapse>;
  return (
    <div className="flex flex-col">
      <Collapse id="queued-new" collapsed={!open}>{label('new', 'New')}</Collapse>
      {newList(empty)}
      <Collapse id="queued-divider" collapsed={!open || briefed === 0}>
        <div data-queued-hairline="" className="mt-md border-t border-[var(--color-border-subtle)] pt-md" />{label('briefed', 'Briefed')}
      </Collapse>
      {briefed > 0 && <div data-briefed="">{briefedLists}</div>}
    </div>
  );
}

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
/**
 * Whether an Ideas card in the hand is over Queued (T134): on as the pointer enters Queued's column; off as it reaches
 * Ideas' list, within the reach levain's SortableGroup aims a drop at (24 px above it, 48 below); anywhere else it stays as
 * it was, as the drop's aim does (a release between the columns lands where it last aimed).
 */
export function overQueued(was: boolean, x: number, y: number, queued: Box | null, ideas: Box | null): boolean {
  if (!queued) return false;
  if (x >= queued.left && x <= queued.right && y >= queued.top && y <= queued.bottom) return true;
  if (ideas && x >= ideas.left && x <= ideas.right && y >= ideas.top - 24 && y <= ideas.bottom + 48) return false;
  return was;
}
