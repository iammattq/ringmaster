// Ideas' two columns, the list and the chat: one head for desktop and the phone (T109), and the phone's pills.
import type { ReactNode } from 'react';
import { Column as LevainColumn, CountBadge } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Lightbulb } from 'lucide-react';
import { IDEAS } from './pageTitle';
import { StatusIcon, type Status } from './status';

/**
 * A column's glyph, on its head and its phone pill (the heads are the legend): its status glyph, decorative. Ideas' is
 * lucide's lightbulb (T145, as T141 made the pill's), the idea cards keep the small ring.
 */
function ColumnGlyph({ status, title }: { status: Status; title?: string }) {
  return title === IDEAS ? <Lightbulb className="ic st" data-status={status} aria-hidden /> : <StatusIcon status={status} decorative />;
}

/**
 * A column's count, levain's CountBadge (T88: its `className` adds the board's: `count`, and ` you` for the board's
 * amber, D-amber). `inherit`: the figure takes its parent's colour (a phone pill's, lit when current), not levain's faint (GAPS.md).
 */
export function Count({ n, className = '', inherit }: { n: number; className?: string; inherit?: boolean }) {
  return <CountBadge count={n} className={'count ' + className + (inherit ? ' text-inherit' : '')} />;
}

export interface ColumnSpec {
  /** `hideCount`: no number on the head (D-T406count: Ideas' Open line gives its counts); its phone pill and closed rail keep it */
  title: string; glyph: Status; count: number; /** the count is amber: something in the column waits on the designer */ you?: boolean; action?: ReactNode; hideCount?: boolean
}

/**
 * A column, levain's Column (T115, D-levainColumn; D245: in its own container, a quiet surface behind its head and its
 * cards, as tall as they are; the page scrolls, D242): its head (the board's glyph, 14 medium, the board's Count, then its
 * action), then its cards. levain holds the measurements: the head is
 * the stack's head (h-8, text centred) with the stack's room under it (3xs plus 4 px). The head's glyph and its action
 * line up with the cards' edges, as a column's empty line does (T135, over D-T67margin; board.css takes levain's px-md
 * off the head). `column` stays on the
 * section for board.css and the checks. The phone's columns have the same head (T109): its pill has the same glyph, name
 * and count.
 */
export function Column({ title, glyph, count, you, action, hideCount, children }: ColumnSpec & { children: ReactNode }) {
  return (
    <LevainColumn className="column" title={title} icon={<ColumnGlyph status={glyph} title={title} />}
      count={hideCount ? undefined : <Count n={count} className={you && count > 0 ? 'you' : ''} />} action={action}>
      {children}
    </LevainColumn>
  );
}

/** A column's pill on the phone (T109, for levain's ColumnStrip): its glyph, its name and its count, amber as its head's is. */
export function pill(c: ColumnSpec): { label: ReactNode; count: ReactNode } {
  return {
    label: <span className="inline-flex items-baseline gap-2xs"><span className="inline-flex self-center"><ColumnGlyph status={c.glyph} title={c.title} /></span>{c.title}</span>,
    count: c.you && c.count > 0 ? <Count n={c.count} className="you" /> : <Count n={c.count} inherit />,
  };
}

/** A head's cards, collapsing to nothing and opening again with the board's collapse motion (none under reduced motion). */
export function Collapse({ id, collapsed, children }: { id: string; collapsed: boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {!collapsed && (
        <motion.div key="open" id={id} transition={motionFor('collapse', reduce)}
          initial={{ height: 0, opacity: 0, overflow: 'hidden' }} animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
          exit={{ height: 0, opacity: 0, overflow: 'hidden' }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
