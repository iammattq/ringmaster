// The Ideas list (T537; T866: two groups of cards, Active and Parked, both open, and a search box over them). An idea that
// has a name says it, with one line for where it stands (T870); until then, its first words. One the
// designer said Proceed on stays in Active, its badge counting its cards landed, until they press Reviewed (T909). An idea that
// needs the designer comes first in Active, in the board's amber: the stack is the one place to act, so there is no "Needs
// you" group. Done and dropped ones are listed nowhere; the search finds them, by title or by why they ended. Any card opens
// its idea's chat, a done one's read only.
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { StatusCard, TextInput } from '@levain/ui-react';
import type { Idea } from '../../../../core/types';
import { canReview } from '../../../../core/board/idea-extras.mjs';
import { maybeThrow } from '../../boundary';
import { StatusIcon } from '../status';
import { ThinkingMarkView } from '../ThinkingMark';
import { useShapeContext } from './context';
import { ideaNumber, studyName } from './PrototypeCard';

/** The most done ideas a search shows at first; the rest are behind Show all. */
export const DONE_SHOWN = 20;

/** An idea's quiet line: a Parked one's reason; why a Done one was dropped, or its release and its conclusion (the search
 *  finds it by that; "its cards are done" says no more than the release); and its doc. */
export const quietLine = (i: Idea) => [
  i.state === 'done' && i.dropped ? `dropped: ${i.reason ?? ''}` : i.state === 'done' && i.release ? [`shipped ${i.release}`, !i.cardsDone && i.reason].filter(Boolean).join(' · ') : i.reason,
  !studyName(i.id) && i.doc?.split('/').pop(), // a study's doc is its page's address: the bar links it
].filter(Boolean).join(' · ');

/** Whether an idea's row shows the unread dot (T633): the board says its last answer is unread, and the page hasn't
 *  just opened it (its question's `read`, set at once as its chat opens, ahead of the board's next state). */
export const unreadOf = (i: Idea, questions: { id: string; read?: string }[] = []) =>
  !!i.unread && !questions.find(q => q.id === i.id)?.read;

/** Active's order: the ones waiting on the designer first, each group as the board gives it. */
export const needsYouFirst = (ideas: Idea[]) => [...ideas.filter(i => i.you), ...ideas.filter(i => !i.you)];

/** The search (T866): an idea whose name, line, first words and reason together hold every word typed, in any case.
 *  Nothing typed: every idea. */
export const matches = (i: Pick<Idea, 'title' | 'reason' | 'name' | 'stand'>, query: string) => {
  const text = [i.name, i.stand, i.title, i.reason].filter(Boolean).join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every(word => text.includes(word));
};

/** A group: its caption head ("Active · 4") over its cards; none at all when it is empty. */
function Group({ id, name, n, children }: { id: string; name: string; n: number; children: ReactNode }) {
  if (!n) return null;
  return (
    <section aria-label={name} data-ideas={id} className="rm-ideas-group">
      <h3 className="type-caption m-0 px-xs font-medium text-[var(--color-text-muted)]">{name} · {n}</h3>
      <ul className="rm-ideas-rows">{children}</ul>
    </section>
  );
}

export function IdeasList() {
  const { state, m, idea, view, pickIdea } = useShapeContext();
  const reduce = useReducedMotion();
  maybeThrow('Ideas'); // ?throw=Ideas: the captures' way to show the pane's error state
  const [typed, setTyped] = useState('');
  // the search whose done ones are all shown (Show all): another search starts short again
  const [allOf, setAllOf] = useState<string | null>(null);
  // a To do row's Drop asks once, in the row (T661): the row asking, if any
  const [dropping, setDropping] = useState<string | null>(null);
  const ideas = state.ideas ?? [], query = typed.trim();
  const found = ideas.filter(i => matches(i, query));
  const active = needsYouFirst(found.filter(i => i.state === 'active')), parked = found.filter(i => i.state === 'parked');
  const done = query ? found.filter(i => i.state === 'done') : [];

  /** A card: levain's, its open target the whole face; the idea in view's has the stronger edge, only while Idea view is
   *  shown. (`aria-current` is on the row: levain's card has no current state, GAPS.md.) */
  const row = (i: Idea, under: ReactNode, actions?: ReactNode, line?: string) => {
    const current = view === 'idea' && idea?.id === i.id;
    const unread = unreadOf(i, state.questions);
    return (
      <li key={i.id} data-id={i.id} data-state={i.state} data-unread={unread || undefined} aria-current={current ? 'true' : undefined} className="rm-idea">
        <StatusCard id={'idea-list-' + i.id} number={ideaNumber(i.id)} onOpen={() => pickIdea(i.id)} actions={actions} className="rm-idea-card" caption={line && <span title={line} data-stand>{line}</span>}
          // T633: Your work's dot for an unread answer, leading the title it belongs to
          title={<span className="rm-idea-title">{unread && <span className="rm-idea-unread"><StatusIcon status="stack" label="Unread answer" /></span>}{i.name ? <span className="font-semibold" title={i.title}>{i.name}</span> : i.title}</span>}>
          {under}
        </StatusCard>
      </li>
    );
  };
  // a Parked or a done one: its reason and its doc, two lines at most, then its actions
  // (where it stood is said only when there's neither: a parked idea's reason is the newer word)
  const quiet = (i: Idea, actions?: ReactNode) => row(i, quietLine(i) && <p className="rm-idea-quiet type-caption" title={quietLine(i)}>{quietLine(i)}</p>, actions, quietLine(i) ? undefined : i.stand);
  const act = (label: string, onClick: () => void, mark?: string, danger?: boolean) => (
    <button type="button" className={'text-action rm-idea-pick' + (danger ? ' rm-idea-danger' : '')} onClick={onClick} {...(mark ? { [mark]: '' } : {})}>{label}</button>
  );

  if (ideas.length === 0) return <p data-pane="ideas" data-ideas-none className="type-caption m-0 px-xs py-xs text-[var(--color-text-muted)]">No features yet. New starts one.</p>;
  const nothing = !active.length && !parked.length && !done.length;
  return (
    <div data-pane="ideas" className="rm-ideas">
      <div data-ideas-search className="rm-ideas-search">
        <TextInput size="sm" label="Search features" hideLabel placeholder="Search, done and dropped too" role="searchbox" enterKeyHint="search" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); setTyped(''); } }} />
      </div>
      <div className="rm-ideas-groups" data-ideas-scroll>
        <Group id="active" name="Active" n={active.length}>
          {active.map(i => row(i, (
            // T870: "Talking" says less than where the idea stands, so its line takes that badge's place
            i.stand && i.badge === 'Talking' ? null
            // no badge yet: just started, its first message sent and no answer back; the thinking mark stands in
            : i.badge
              ? <p data-badge data-you={i.you || undefined} title={i.badge} className="rm-idea-badge type-caption">{i.you && <StatusIcon status="you" decorative />}<span>{i.badge}</span></p>
              : <p data-badge data-starting className="rm-idea-badge type-caption"><ThinkingMarkView still={!!reduce} /></p>
            // T909: what a Proceed built has all landed (or a study's never had a card); the designer's Reviewed takes it off the list
          ), canReview(i) && act('Reviewed', () => { void m.reviewIdea(i); }, 'data-idea-reviewed'), i.stand))}
        </Group>
        <Group id="parked" name="Parked" n={parked.length}>
          {parked.map(i => i.from === 'todo' && dropping === i.id
            ? row(i, <p className="rm-idea-quiet type-caption" data-drop-confirm>Drop {i.id} from To do?</p>, <>
              {act('Drop', () => { setDropping(null); void m.drop(i.id); }, 'data-todo-drop-confirm', true)}
              {act('Keep', () => setDropping(null))}
            </>)
            : quiet(i, i.from === 'todo' ? <>
              {/* T661: every To do note, one a Brainstorm or a question made (`of`) too: Start (to the PM) and Drop (off
                  To do, after one ask); Pick up (a Brainstorm from its words) is a plain note's only */}
              {act('Start', () => { void m.start(i.id); }, 'data-todo-start')}
              {act('Drop', () => setDropping(i.id), 'data-todo-drop')}
              {!i.of && act('Pick up', () => { void m.pickUpIdea(i.id); })}
            </> : i.from !== 'study' && act('Pick up', () => { void m.pickUpIdea(i.id); })))}
        </Group>
        <Group id="done" name="Done and dropped" n={done.length}>
          {(allOf === query ? done : done.slice(0, DONE_SHOWN)).map(i => quiet(i))}
          {allOf !== query && done.length > DONE_SHOWN && (
            <li className="rm-idea-more"><button type="button" className="archive-link type-caption" onClick={() => setAllOf(query)}>Show all · {done.length}</button></li>
          )}
        </Group>
        {nothing && !query && <p data-ideas-quiet className="rm-ideas-note type-caption">Nothing active or parked. Search finds the done and dropped ones.</p>}
        {/* there before it has words, so a screen reader hears them come */}
        <p role="status" data-ideas-nomatch={nothing && query ? '' : undefined} className="rm-ideas-note type-caption">{nothing && query ? `Nothing matches “${query}”.` : ''}</p>
      </div>
    </div>
  );
}
