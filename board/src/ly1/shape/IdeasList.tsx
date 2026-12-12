// The Ideas list (T537; T535 was its bare data): the pane at the left of both views. Three sections, Active open and
// Parked and Done folded, each idea a row that shows it in Idea view. The stack is the one place to act, so there is
// no "Needs you" section: ideas that need the designer come first in Active, in the board's amber.
// A Parked or Done row opens its chat too, read only, so an old idea can be read (the prototype's are inert).
import { useState, type ReactNode } from 'react';
import { motion as motionFor } from '@levain/tokens';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import type { Idea } from '../../../../core/types';
import { maybeThrow } from '../../boundary';
import { Chevron, Collapse, useCollapsed } from '../columns';
import { StatusIcon } from '../status';
import { ThinkingMarkView } from '../ThinkingMark';
import { useShapeContext } from './context';
import { ideaNumber, studyName } from './ParkDialog';

/** Done shows its newest ones; the rest are behind Show all (the list never scrolls inside itself). */
export const DONE_SHOWN = 20;

/** An idea's quiet line: a Parked one's reason, a Done one's release or why it was dropped, and its doc. */
export const quietLine = (i: Idea) => [
  i.state === 'done' && i.dropped ? `dropped: ${i.reason ?? ''}` : i.state === 'done' && i.release ? `shipped ${i.release}` : i.reason,
  !studyName(i.id) && i.doc?.split('/').pop(), // a study's doc is its page's address: the bar links it
].filter(Boolean).join(' · ');

/** Whether an idea's row shows the unread dot (T633): the board says its last answer is unread, and the page hasn't
 *  just opened it (its question's `read`, set at once as its chat opens, ahead of the board's next state). */
export const unreadOf = (i: Idea, questions: { id: string; read?: string }[] = []) =>
  !!i.unread && !questions.find(q => q.id === i.id)?.read;

/** Active's order: the ones waiting on the designer first, each group as the board gives it. */
export const needsYouFirst = (ideas: Idea[]) => [...ideas.filter(i => i.you), ...ideas.filter(i => !i.you)];

/** A section: its caption head ("Active · 4") with the board's chevron, and its rows under the board's Collapse. An
 *  empty one reads "· 0", folded, with no chevron (nothing to open). */
function Section({ id, name, n, shut, children }: { id: 'active' | 'parked' | 'done'; name: string; n: number; shut?: boolean; children: ReactNode }) {
  const [collapsed, toggle] = useCollapsed('ideas-' + id, shut);
  const body = 'ideas-' + id;
  return (
    <section aria-label={name} data-ideas={id} className="rm-ideas-section">
      <div className="rm-ideas-head">
        <h3 className="type-caption m-0 font-medium text-[var(--color-text-muted)]">{name} · {n}</h3>
        {n > 0 && <Chevron name={name} collapsed={collapsed} onToggle={toggle} controls={body} />}
      </div>
      <Collapse id={body} collapsed={collapsed || n === 0}><ul className="rm-ideas-rows">{children}</ul></Collapse>
    </section>
  );
}

export function IdeasList() {
  const { state, m, idea, view, pickIdea } = useShapeContext();
  const reduce = useReducedMotion();
  maybeThrow('Ideas'); // ?throw=Ideas: the captures' way to show the pane's error state
  const [allDone, setAllDone] = useState(false);
  const ideas = state.ideas ?? [];
  const active = needsYouFirst(ideas.filter(i => i.state === 'active')), parked = ideas.filter(i => i.state === 'parked'), done = ideas.filter(i => i.state === 'done');
  const shift = motionFor('shift', reduce);

  /** A row: its title is the button, stretched over the whole row; the current idea's has the card's surface and edge,
   *  only while Idea view is shown, and the surface slides from row to row. */
  const row = (i: Idea, under: ReactNode, beside?: ReactNode) => {
    const current = view === 'idea' && idea?.id === i.id;
    const unread = unreadOf(i, state.questions);
    return (
      <li key={i.id} data-id={i.id} data-state={i.state} data-unread={unread || undefined} className="rm-idea">
        {current && <motion.span layoutId="rm-idea-current" transition={shift} aria-hidden className="rm-idea-surface" />}
        <div className="rm-idea-top">
          {/* T633: Your work's dot for an unread answer, leading the title it belongs to */}
          {unread && <span className="rm-idea-unread"><StatusIcon status="stack" label="Unread answer" /></span>}
          <button type="button" aria-current={current ? 'true' : undefined} onClick={() => pickIdea(i.id)} className="rm-idea-title">{i.title}</button>
          {beside}
        </div>
        {under}
      </li>
    );
  };
  const number = (i: Idea) => <span className="rm-idea-n">{ideaNumber(i.id)}</span>;
  // every row has its number beside the title (D-T537badge: the badge has the 220 px line to itself). A Parked or Done
  // row: under it the reason and its doc (two lines at most), the action at the right
  const quiet = (i: Idea, action?: ReactNode) => row(i, (
    <div className="meta">
      <span className="rm-idea-quiet" title={quietLine(i)}>{quietLine(i)}</span>
      {action}
    </div>
  ), number(i));

  if (ideas.length === 0) return <p data-pane="ideas" data-ideas-none className="type-caption m-0 px-xs py-xs text-[var(--color-text-muted)]">No features yet. New starts one.</p>;
  return (
    <LayoutGroup id="rm-ideas">
      <div data-pane="ideas" className="rm-ideas">
        <Section id="active" name="Active" n={active.length}>
          {active.map(i => row(i, (
            <div className="meta">
              {/* no badge yet: just started, its first message sent and no answer back; the thinking mark stands in */}
              {i.badge
                ? <span data-badge data-you={i.you || undefined} title={i.badge} className="ver rm-idea-badge">{i.you && <StatusIcon status="you" decorative />}<span>{i.badge}</span></span>
                : <span data-badge data-starting className="rm-idea-badge"><ThinkingMarkView still={!!reduce} /></span>}
            </div>
          ), number(i)))}
        </Section>
        <Section id="parked" name="Parked" n={parked.length} shut>
          {parked.map(i => quiet(i, i.from !== 'study' && (
            <button type="button" className="text-action rm-idea-pick" onClick={() => { void m.pickUpIdea(i.id); }}>Pick up</button>
          )))}
        </Section>
        <Section id="done" name="Done" n={done.length} shut>
          {(allDone ? done : done.slice(0, DONE_SHOWN)).map(i => quiet(i))}
          {!allDone && done.length > DONE_SHOWN && (
            <li className="rm-idea-more"><button type="button" className="archive-link type-caption" onClick={() => setAllDone(true)}>Show all · {done.length}</button></li>
          )}
        </Section>
      </div>
    </LayoutGroup>
  );
}
