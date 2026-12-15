// The Ideas list (T537; T535 was its bare data): the pane at the left of both views. Three sections, one open at a time
// (T648: Active as the page loads), each idea a row that shows it in Idea view. The stack is the one place to act, so there is
// no "Needs you" section: ideas that need the designer come first in Active, in the board's amber.
// A Parked or Done row opens its chat too, read only, so an old idea can be read (the prototype's are inert).
import { useState, type ReactNode } from 'react';
import { motion as motionFor } from '@levain/tokens';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import type { Idea } from '../../../../core/types';
import { maybeThrow } from '../../boundary';
import { Chevron, Collapse } from '../columns';
import { StatusIcon } from '../status';
import { ThinkingMarkView } from '../ThinkingMark';
import { useShapeContext } from './context';
import { ideaNumber, studyName } from './ParkDialog';

/** Done shows its newest ones; the rest are behind Show all. */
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

type SectionId = 'active' | 'parked' | 'done';

/** A section (T648: the list is an accordion, one section open at a time): its caption head ("Active · 4") with the
 *  board's chevron, and its body under the board's Collapse. On the desktop the open one fills the list's height and its
 *  rows scroll in its body, the closed ones' heads below it; switching moves the room from one to the other (their
 *  flex-grow, with the board's collapse motion) as the rows fade in and out. On the phone the page scrolls as one, as
 *  before: the sections stack, the open one as tall as its rows. An empty one reads "· 0", shut, with no chevron. */
function Section({ id, name, n, open, onToggle, children }: { id: SectionId; name: string; n: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  const reduce = useReducedMotion();
  const body = 'ideas-' + id;
  const shown = open && n > 0;
  return (
    <motion.section aria-label={name} data-ideas={id} data-open={shown || undefined} className="rm-ideas-section"
      initial={false} animate={{ flexGrow: shown ? 1 : 0 }} transition={motionFor('collapse', reduce)}>
      <div className="rm-ideas-head">
        <h3 className="type-caption m-0 font-medium text-[var(--color-text-muted)]">{name} · {n}</h3>
        {n > 0 && <Chevron name={name} collapsed={!shown} onToggle={onToggle} controls={body} />}
      </div>
      <div className="rm-ideas-body" data-ideas-scroll={id}>
        <Collapse id={body} collapsed={!shown}><ul className="rm-ideas-rows">{children}</ul></Collapse>
      </div>
    </motion.section>
  );
}

const SECTIONS: SectionId[] = ['active', 'parked', 'done'];

/** Which section is open (T648): Active, as the page loads, whatever was open before (nothing is kept); opening one
 *  closes the others, and its own chevron closes it. When the open one empties (its last Parked idea picked up, Active's
 *  last one parked), Active opens instead, or, Active being the empty one, the first section with rows: the list never
 *  sits shut over a blank pane. Closed by its chevron, it stays closed. With nothing to open (every count 0: the list
 *  opened empty, or emptied, even one closed by its chevron), none is open until rows arrive, and then the section with
 *  rows opens, Active first (T660). */
export function useOpenSection(counts: Record<SectionId, number>): [SectionId | null, (id: SectionId) => void] {
  // 'shut': closed by its chevron; null: nothing had rows to open
  type Open = SectionId | 'shut' | null;
  const any = SECTIONS.some(id => counts[id] > 0);
  const fallback = (from: Open): Open => from === 'shut' ? (any ? from : null) : from === null ? fallback('active')
    : counts[from] > 0 ? from : from !== 'active' && counts.active > 0 ? 'active' : SECTIONS.find(id => counts[id] > 0) ?? null;
  const [open, setOpen] = useState<Open>(() => fallback('active'));
  const want = fallback(open);
  // React's adjust-while-rendering: the state itself moves, so the emptied section's rows coming back don't reopen it
  if (want !== open) setOpen(want);
  return [want === 'shut' ? null : want, id => setOpen(o => (o === id ? 'shut' : id))];
}

export function IdeasList() {
  const { state, m, idea, view, pickIdea } = useShapeContext();
  const reduce = useReducedMotion();
  maybeThrow('Ideas'); // ?throw=Ideas: the captures' way to show the pane's error state
  const [allDone, setAllDone] = useState(false);
  // a To do row's Drop asks once, in the row (T661): the row asking, if any
  const [dropping, setDropping] = useState<string | null>(null);
  const ideas = state.ideas ?? [];
  const active = needsYouFirst(ideas.filter(i => i.state === 'active')), parked = ideas.filter(i => i.state === 'parked'), done = ideas.filter(i => i.state === 'done');
  const [open, toggle] = useOpenSection({ active: active.length, parked: parked.length, done: done.length });
  const section = (id: SectionId) => ({ open: open === id, onToggle: () => toggle(id) });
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
        <Section id="active" name="Active" n={active.length} {...section('active')}>
          {active.map(i => row(i, (
            <div className="meta">
              {/* no badge yet: just started, its first message sent and no answer back; the thinking mark stands in */}
              {i.badge
                ? <span data-badge data-you={i.you || undefined} title={i.badge} className="ver rm-idea-badge">{i.you && <StatusIcon status="you" decorative />}<span>{i.badge}</span></span>
                : <span data-badge data-starting className="rm-idea-badge"><ThinkingMarkView still={!!reduce} /></span>}
            </div>
          ), number(i)))}
        </Section>
        <Section id="parked" name="Parked" n={parked.length} {...section('parked')}>
          {parked.map(i => i.from === 'todo' && dropping === i.id
            ? row(i, (
              <div className="meta" data-drop-confirm>
                <span className="rm-idea-quiet">Drop {i.id} from To do?</span>
                <span className="rm-idea-acts">
                  <button type="button" className="text-action rm-idea-pick rm-idea-danger" onClick={() => { setDropping(null); void m.drop(i.id); }} data-todo-drop-confirm>Drop</button>
                  <button type="button" className="text-action rm-idea-pick" onClick={() => setDropping(null)}>Keep</button>
                </span>
              </div>
            ), number(i))
            : quiet(i, i.from === 'todo' ? (
              // T661: every To do note, one a Brainstorm or a question made (`of`) too: Start (to the PM) and Drop (off
              // To do, after one ask); Pick up (a Brainstorm from its words) is a plain note's only
              <span className="rm-idea-acts">
                <button type="button" className="text-action rm-idea-pick" onClick={() => { void m.start(i.id); }} data-todo-start>Start</button>
                <button type="button" className="text-action rm-idea-pick" onClick={() => setDropping(i.id)} data-todo-drop>Drop</button>
                {!i.of && <button type="button" className="text-action rm-idea-pick" onClick={() => { void m.pickUpIdea(i.id); }}>Pick up</button>}
              </span>
            ) : i.from !== 'study' && (
              <button type="button" className="text-action rm-idea-pick" onClick={() => { void m.pickUpIdea(i.id); }}>Pick up</button>
            )))}
        </Section>
        <Section id="done" name="Done" n={done.length} {...section('done')}>
          {(allDone ? done : done.slice(0, DONE_SHOWN)).map(i => quiet(i))}
          {!allDone && done.length > DONE_SHOWN && (
            <li className="rm-idea-more"><button type="button" className="archive-link type-caption" onClick={() => setAllDone(true)}>Show all · {done.length}</button></li>
          )}
        </Section>
      </div>
    </LayoutGroup>
  );
}
