// The kanban's columns: one head for desktop and the phone (T109), and the phone's pills (an icon and a count).
import { useState, type ReactNode } from 'react';
import { Column as LevainColumn, CountBadge } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown, Lightbulb, Plus } from 'lucide-react';
import { progressCount } from '../counts';
import { StatusIcon, type Status } from './status';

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
  title: string; glyph: Status; count: number; pool?: number; you?: boolean; marks?: ReactNode; action?: ReactNode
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
export function Column({ title, glyph, count, pool, you, marks, action, children }: ColumnSpec & { children: ReactNode }) {
  return (
    <LevainColumn className="column" title={title} icon={<ColumnGlyph status={glyph} title={title} />}
      count={<Count n={count} pool={pool} className={you && count > 0 ? 'you' : ''} />} marks={marks} action={action}>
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

/**
 * New idea / New question (T136): a full-width button at the top of a list's cards (alone when there are none) that
 * grows into its dialog, sharing the dialog's layoutId (`morph`). While the dialog is open its place is held, the
 * button's size, so the morph leaves from it and comes back to it and nothing under it moves.
 */
export function NewButton({ label, kind, morph, open, onClick }: { label: string; kind: string; morph: string; open: boolean; onClick: () => void }) {
  const reduce = useReducedMotion();
  if (open) return <div aria-hidden className="new-button" />;
  return (
    <motion.button layoutId={morph} transition={motionFor('collapse', reduce)} type="button" data-new={kind} onClick={onClick}
      className="new-button w-full"><Plus size={16} aria-hidden /><span>{label}</span></motion.button>
  );
}

/** Whether a section is collapsed (T136): the viewer's own, kept in this browser; open to start with, and when storage is out of reach. */
export function useCollapsed(name: string): [boolean, () => void] {
  const key = 'ringmaster:collapsed:' + name;
  const [collapsed, set] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  const toggle = () => set(c => {
    try { if (c) localStorage.removeItem(key); else localStorage.setItem(key, '1'); } catch { /* kept for this page only */ }
    return !c;
  });
  return [collapsed, toggle];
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
