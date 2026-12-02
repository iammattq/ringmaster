// The status glyphs (specs/BOARD.md, "Status icons"): one 14 px glyph per card, leading its top line, drawn from the
// mark's family (a 16-unit box, r 6, one 1.5 px stroke; board.css `.ic.st`). Normal states are neutral; colour is
// only for waiting on you or a warning (amber) and blocked or an alarm (red). A column's head carries its column's glyph, so the
// heads are the legend; a dialog's head shows the glyph with its status word (StatusLabel).
import type { ReactNode } from 'react';
import { FlaskConical, ListOrdered, MessagesSquare } from 'lucide-react';

/** Brainstorms' glyph (T339): lucide's messages-square, as the rings have no brainstorm (a design-system gap). */
export const BrainstormIcon = () => <MessagesSquare size={16} strokeWidth={1.75} aria-hidden="true" data-brainstorm-icon />;
/** Studies' (T399): lucide's flask, the head's and the rail's, as Brainstorms' is. */
export const StudiesIcon = () => <FlaskConical size={16} strokeWidth={1.75} aria-hidden="true" data-studies-icon />;
/** …on a study's card, named, as a brainstorm card's is. */
export const StudyCardIcon = () => <FlaskConical className="ic st" data-status="ask" data-studies-icon role="img" aria-label="Study"><title>Study</title></FlaskConical>;
/** …on a brainstorm's card: named, with the status glyphs' size, stroke and colour (board.css `.ic.st`), as Queued's is. */
export const BrainstormCardIcon = ({ label }: { label: string }) =>
  <MessagesSquare className="ic st" data-status="ask" data-brainstorm-icon role="img" aria-label={label}><title>{label}</title></MessagesSquare>;

export type Status =
  | 'todo'          // a dashed ring: the ring not yet drawn in (D250)
  | 'queued'        // lucide's list-ordered: lined up, not started (D-T109icon, D-T109cards: A)
  | 'active'        // the three arcs, turning slowly
  | 'idle'          // the three arcs, still
  | 'silent'        // faint, one wide gap
  | 'you'           // waiting on you: the ring with a centre dot, amber
  | 'blocked'       // blocked, or an alarm: the ring with a bar, red
  | 'warning'       // a warning, not an alarm (the release warning, D334): the ring with an upright bar and a dot, amber
  | 'stack'         // one of the designer's items: the dot ring, neutral
  | 'stack-blocks'  // …that blocks running work: the dot ring, amber
  | 'ask'           // a question the designer asked (T49): the ring with a question mark, neutral
  | 'done';         // completed: the closed ring with a check, faint

export const STATUS_WORD: Record<Status, string> = {
  todo: 'Idea', queued: 'Queued', active: 'Active', idle: 'Idle', silent: 'Silent', you: 'Waiting on you', blocked: 'Blocked', warning: 'Warning',
  stack: 'Waiting on you', 'stack-blocks': 'Blocks work', ask: 'Question', done: 'Completed',
};

/** The ring's drawing state (board.css `.rm-ring[data-state]`) for the statuses that are arcs or dashes. */
const ARCS: Partial<Record<Status, string>> = { todo: 'dashed', idle: 'idle', active: 'active', silent: 'silent' };

/**
 * A status glyph. On a card it's named (`label`, default the status word) for assistive technology; where words
 * beside it already say it (a column's head, a dialog's head), `decorative`.
 */
export function StatusIcon({ status, label, decorative }: { status: Status; label?: string; decorative?: boolean }) {
  const name = decorative ? undefined : label ?? STATUS_WORD[status];
  const arcs = ARCS[status];
  // Queued's is its own, on its cards, its head, its pill and its dialog alike (D-T109cards: A): lucide's list-ordered,
  // with the same class and data-status, so it takes the glyphs' size, stroke and colours (board.css `.ic.st`).
  if (status === 'queued') return (
    <ListOrdered className="ic st" data-status={status} role={name ? 'img' : undefined} aria-label={name} aria-hidden={name ? undefined : true}>
      {name && <title>{name}</title>}
    </ListOrdered>
  );
  return (
    <svg className={'ic st' + (arcs ? ' rm-ring' : '')} data-status={status} data-state={arcs} viewBox="0 0 16 16"
      role={name ? 'img' : undefined} aria-label={name} aria-hidden={name ? undefined : true}>
      {name && <title>{name}</title>}
      {arcs ? <circle cx="8" cy="8" r="6" pathLength="100" /> : <circle cx="8" cy="8" r="6" />}
      {(status === 'you' || status === 'stack' || status === 'stack-blocks') && <circle className="fill" cx="8" cy="8" r="2" />}
      {status === 'blocked' && <path d="M5.25 8 H10.75" />}
      {status === 'warning' && <><path d="M8 4.9 V8.6" /><circle className="fill" cx="8" cy="10.9" r="0.9" /></>}
      {status === 'ask' && <><path d="M6.5 6.6 A1.5 1.5 0 1 1 8.6 7.9 C8.1 8.1 8 8.4 8 8.9" strokeLinecap="round" /><circle className="fill" cx="8" cy="10.9" r="0.6" /></>}
      {status === 'done' && <path d="M5.4 8.2 L7.2 10 L10.6 6.2" strokeLinejoin="round" />}
    </svg>
  );
}

/** A dialog's head: the glyph and its status word (in place of levain's capitals kind label). */
export const StatusLabel = ({ status, children }: { status: Status; children?: ReactNode }) => (
  <span className="rm-status"><StatusIcon status={status} decorative />{children ?? STATUS_WORD[status]}</span>
);
