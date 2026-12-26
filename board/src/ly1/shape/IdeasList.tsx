// The Ideas list (T537; T866: groups of cards with a search box over them; T1027: Active, Parked and Done). An idea that
// has a name says it, with one line for where it stands (T870); until then, its first words. An Active one's badge says how
// it stands, its cards landed among it; shipped, it stays there with Done on its row, for only the designer's Done ends an
// idea. One that needs the designer comes first in Active, in the board's amber: the stack is the one place to act, so there
// is no "Needs you" group. Done is folded, the dropped ones in it. At the foot, one closed line holds what no group does: the questions
// nothing was made from and the old studies' pages (`aside`). The search opens both. A row's "…" is its other moves; a row
// that leaves a group leaves a line there that says where it went (ideaMoves.ts).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { ChevronDown, Ellipsis } from 'lucide-react';
import { Button, Popover, StatusCard, TextInput } from '@levain/ui-react';
import type { Idea, Study } from '../../../../core/types';
import { isBuilt } from '../../../../core/board/idea-extras.mjs';
import { maybeThrow } from '../../boundary';
import { StatusIcon } from '../status';
import { ThinkingMarkView } from '../ThinkingMark';
import { useShapeContext } from './context';
import { dropFailed, dropGoing, DropWords, useDropAsk } from './DropConfirm';
import { OLD_ONES, placeOf, useMoves, type Move, type Place } from './ideaMoves';
import { ideaNumber, studyName } from './PrototypeCard';
import { closes } from '../../windows';
import './float.css';

/** The most rows Done and the closed line show at first; the rest are behind Show all. */
export const DONE_SHOWN = 20;

/** An idea's quiet line: a Parked one's reason; that a Done one was dropped, and why if a reason was given (T1027 asks for none), or its release and its conclusion (the search
 *  finds it by that; "its cards are done" says no more than the release); and its doc. */
export const quietLine = (i: Idea) => [
  i.state === 'done' && i.dropped ? ['dropped', i.reason].filter(Boolean).join(': ') : i.state === 'done' && i.release ? [`shipped ${i.release}`, !i.cardsDone && i.reason].filter(Boolean).join(' · ') : i.reason,
  !studyName(i.id) && i.doc?.split('/').pop(), // a study's doc is its page's address: the bar links it
].filter(Boolean).join(' · ');

/** Whether an idea's row shows the unread dot (T633): the board says its last answer is unread, and the page hasn't
 *  just opened it (its question's `read`, set at once as its chat opens, ahead of the board's next state). */
export const unreadOf = (i: Idea, questions: { id: string; read?: string }[] = []) =>
  !!i.unread && !questions.find(q => q.id === i.id)?.read;

/** Active's order: the ones waiting on the designer first, each group as the board gives it. */
export const needsYouFirst = (ideas: Idea[]) => [...ideas.filter(i => i.you), ...ideas.filter(i => !i.you)];

/** The search (T866): an idea whose name, line, first words and reason, and its study pages' titles and notes (T1026: a
 *  study made from it has no row of its own to find), together hold every word typed, in any case. Nothing typed: every idea. */
export const matches = (i: Pick<Idea, 'title' | 'reason' | 'name' | 'stand' | 'cards'>, query: string, studies: Pick<Study, 'title' | 'note' | 'card'>[] = []) => {
  if (!query.trim()) return true;
  const text = [i.name, i.stand, i.title, i.reason, ...studies.filter(s => s.card && i.cards.includes(s.card)).flatMap(s => [s.title, s.note])].filter(Boolean).join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every(word => text.includes(word));
};

/** A group: its caption head ("Active · 4") over the line the last row to leave it left, and its cards; none at all when
 *  it has neither. One with `fold` opens from its head; `dot`: something in it is unread. */
function Group({ id, name, n, fold, dot, moved, children }: { id: Place; name: string; n: number; fold?: { open: boolean; toggle: () => void }; dot?: boolean; moved?: ReactNode; children: ReactNode }) {
  const rows = useId();
  if (!n && !moved) return null;
  const head = <>{dot && <span className="rm-idea-unread"><StatusIcon status="stack" label="Unread answer" /></span>}{name} · {n}</>;
  return (
    <section aria-label={name} data-ideas={id} className="rm-ideas-group">
      <h3 className="type-caption m-0 px-xs font-medium text-[var(--color-text-muted)]">
        {fold && n > 0 ? <button type="button" className="rm-ideas-fold" aria-expanded={fold.open} aria-controls={fold.open ? rows : undefined} onClick={fold.toggle} data-fold={id}><span>{head}</span><ChevronDown size={14} aria-hidden /></button> : head}
      </h3>
      {moved}
      {n > 0 && (!fold || fold.open) && <ul id={rows} className="rm-ideas-rows">{children}</ul>}
    </section>
  );
}

/** A row's "…" (T1027): the moves that aren't on the row itself. */
function RowMenu({ name, moves }: { name: string; moves: { how: string; label: string; go: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover label="More" open={open} onOpenChange={closes('ideas', setOpen)} role="menu" placement="bottom" align="end" sideOffset={6} className="chat-jobs"
      trigger={p => <Button {...p} size="sm" variant="ghost" aria-label={`More for ${name}`} data-row-more><Ellipsis size={16} aria-hidden /></Button>}>
      {moves.map(x => <button key={x.how} type="button" role="menuitem" className={'chat-job' + (x.danger ? ' rm-idea-danger' : '')} data-move={x.how} onClick={() => { setOpen(false); x.go(); }}>{x.label}</button>)}
    </Popover>
  );
}

export function IdeasList() {
  const { state, m, idea, view, pickIdea } = useShapeContext();
  const reduce = useReducedMotion();
  maybeThrow('Ideas'); // ?throw=Ideas: the captures' way to show the pane's error state
  const [typed, setTyped] = useState('');
  // the folded groups that are open, and those showing every row (Show all), by the search it was pressed in: another starts short again
  const [opened, setOpened] = useState<Partial<Record<Place, boolean>>>({});
  const [all, setAll] = useState<Partial<Record<Place, string>>>({});
  // a To do row's Drop asks once, in the row (T661): the row asking, if any
  const [dropping, setDropping] = useState<string | null>(null);
  // an idea's Drop asks in its row (T1028), with what goes; a To do note's own is off To do only
  const [asked, setAsked] = useState<string | null>(null), ask = useDropAsk(asked ? { id: asked } : null, () => setAsked(null));
  const ideas = state.ideas ?? [], query = typed.trim();
  const studies = [...(state.studies ?? []), ...(state.studiesDecided ?? []), ...(state.studiesArchived ?? [])];
  const found = ideas.filter(i => matches(i, query, studies));
  const at = (p: Place) => found.filter(i => placeOf(i) === p);
  const active = needsYouFirst(at('active')), parked = at('parked');
  const { lines, last, clear } = useMoves(state);
  // the row a line's "Show it" opened its group for, scrolled to once it is drawn
  const host = useRef<HTMLDivElement>(null), [shown, setShown] = useState<{ id: string } | null>(null);
  useEffect(() => { if (shown) host.current?.querySelector(`[data-id="${shown.id}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' }); }, [shown]);
  const show = ({ from, to }: Move) => {
    const i = ideas.find(x => x.id === to);
    if (!i) return;
    const p = placeOf(i);
    setOpened(o => ({ ...o, [p]: true }));
    if (ideas.filter(x => placeOf(x) === p).indexOf(i) >= DONE_SHOWN) setAll(o => ({ ...o, [p]: '' }));
    clear(from);
    pickIdea(i.id);
    setShown({ id: i.id });
  };
  const movedLine = (p: Place) => {
    const x = !query && lines[p];
    return x ? (
      <div className="rm-idea-moved type-caption" data-moved={x.id}>
        <p><strong>{x.name}</strong>: {x.words}</p>
        {x.to && <button type="button" className="text-action rm-idea-pick" onClick={() => show(x)} data-moved-show>Show it</button>}
      </div>
    ) : undefined;
  };

  /** A card: levain's, its open target the whole face; the idea in view's has the stronger edge, only while Idea view is
   *  shown. (`aria-current` is on the row: levain's card has no current state, GAPS.md.) */
  const row = (i: Idea, under: ReactNode, actions?: ReactNode, line?: string, menu?: Parameters<typeof RowMenu>[0]['moves']) => {
    const current = view === 'idea' && idea?.id === i.id;
    const unread = unreadOf(i, state.questions);
    return (
      <li key={i.id} data-id={i.id} data-state={i.state} data-unread={unread || undefined} aria-current={current ? 'true' : undefined} data-has-menu={menu ? '' : undefined} className="rm-idea">
        <StatusCard id={'idea-list-' + i.id} number={ideaNumber(i.id)} onOpen={() => pickIdea(i.id)} actions={actions} className="rm-idea-card" caption={line && <span title={line} data-stand>{line}</span>}
          // T633: Your work's dot for an unread answer, leading the title it belongs to
          title={<span className="rm-idea-title">{unread && <span className="rm-idea-unread"><StatusIcon status="stack" label="Unread answer" /></span>}{i.name ? <span className="font-semibold" title={i.title}>{i.name}</span> : i.title}</span>}>
          {under}
          {/* what goes on under a Parked or a Done one (T1027) */}
          {i.still && <p className="rm-idea-quiet type-caption" data-still>{i.still}</p>}
        </StatusCard>
        {menu && <div className="rm-idea-menu"><RowMenu name={i.name ?? i.title} moves={menu} /></div>}
      </li>
    );
  };
  // a Parked or a done one: its reason and its doc, two lines at most, then its actions
  // (where it stood is said only when there's neither: a parked idea's reason is the newer word)
  const quiet = (i: Idea, actions?: ReactNode, menu?: Parameters<typeof row>[4]) => row(i, quietLine(i) && <p className="rm-idea-quiet type-caption" title={quietLine(i)}>{quietLine(i)}</p>, actions, quietLine(i) ? undefined : i.stand, menu);
  const act = (label: string, onClick: () => void, mark?: string, danger?: boolean) => (
    <button type="button" className={'text-action rm-idea-pick' + (danger ? ' rm-idea-danger' : '')} onClick={onClick} {...(mark ? { [mark]: '' } : {})}>{label}</button>
  );

  const drop = (i: Idea) => (i.tasks?.length ? [] : [{ how: 'drop', label: 'Drop', go: () => setAsked(i.id), danger: true }]);
  /** The row while its Drop asks, or is under way, or failed (T1028); null: the row as it is. */
  const dropped = (i: Idea) => {
    const at = state.drops?.[i.id];
    if (asked === i.id) return row(i, <div className="drop-row"><DropWords ask={ask} /></div>, <>
      {(ask.can || ask.sending) && act(ask.sending ? 'Dropping…' : 'Drop', () => void ask.drop(), 'data-drop-yes', true)}
      {!ask.sending && act(ask.can || ask.loading ? 'Keep' : 'Close', () => setAsked(null), 'data-drop-no')}
    </>);
    if (!at) return null;
    if (!at.why) return row(i, <p className="rm-idea-quiet type-caption" data-drop-state="going">{dropGoing(state, i.id)}</p>);
    return row(i, <div className="drop-row"><p className="type-body-sm drop-line" data-drop-state="failed">{dropFailed(at.why)}</p></div>, <>
      {at.study ? act('Open it', () => pickIdea(i.id)) : act('Drop again', () => setAsked(i.id), 'data-drop-again', true)}
      {act('Keep', () => void m.keepIdea(i.id), 'data-drop-keep')}
    </>);
  };

  const done = (i: Idea) => ({ how: 'done', label: 'Done', go: () => { void m.doneIdea(i.id); } });
  const pickUp = (i: Idea) => act('Pick up', () => { void m.pickUpIdea(i.id, i.shelved?.map(c => c.id)); }, 'data-pick-up');
  /** Done and the closed line: folded until opened or searched, short until Show all. */
  const folded = (p: Place, name: string, draw: (i: Idea) => ReactNode) => {
    const rows = at(p), open = !!query || !!opened[p], short = all[p] !== query && rows.length > DONE_SHOWN;
    return (
      <Group id={p} name={name} n={rows.length} moved={movedLine(p)} dot={!open && rows.some(i => unreadOf(i, state.questions))}
        fold={query ? undefined : { open, toggle: () => setOpened(o => ({ ...o, [p]: !open })) }}>
        {(short ? rows.slice(0, DONE_SHOWN) : rows).map(draw)}
        {short && <li className="rm-idea-more"><button type="button" className="archive-link type-caption" onClick={() => setAll(o => ({ ...o, [p]: query }))}>Show all · {rows.length}</button></li>}
      </Group>
    );
  };

  if (ideas.length === 0) return <p data-pane="ideas" data-ideas-none className="type-caption m-0 px-xs py-xs text-[var(--color-text-muted)]">No features yet. New starts one.</p>;
  const nothing = query ? !found.length : !active.length && !parked.length;
  return (
    <div data-pane="ideas" className="rm-ideas" ref={host}>
      <div data-ideas-search className="rm-ideas-search">
        <TextInput size="sm" label="Search features" hideLabel placeholder="Search, done and old ones too" role="searchbox" enterKeyHint="search" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); setTyped(''); } }} />
      </div>
      <div className="rm-ideas-groups" data-ideas-scroll>
        <Group id="active" name="Active" n={active.length} moved={movedLine('active')}>
          {active.map(i => dropped(i) ?? row(i, (
            // T870: "Talking" says less than where the idea stands, so its line takes that badge's place
            i.stand && i.badge === 'Talking' ? null
            // no badge yet: just started, its first message sent and no answer back; the thinking mark stands in
            : i.badge
              ? <p data-badge data-you={i.you || undefined} title={i.badge} className="rm-idea-badge type-caption">{i.you && <StatusIcon status="you" decorative />}<span>{i.badge}</span></p>
              : <p data-badge data-starting className="rm-idea-badge type-caption"><ThinkingMarkView still={!!reduce} /></p>
            // T1027: what was made from it has all landed; the designer's Done, and nothing else, ends it
          ), isBuilt(i.build) && act('Done', done(i).go, 'data-idea-done'), i.stand, [
            done(i),
            { how: 'park', label: 'Park', go: () => { void m.parkIdea(i.id); } },
            ...drop(i),
          ]))}
        </Group>
        <Group id="parked" name="Parked" n={parked.length} moved={movedLine('parked')}>
          {parked.map(i => i.from === 'todo' && dropping === i.id
            ? row(i, <p className="rm-idea-quiet type-caption" data-drop-confirm>Drop {i.id} from To do?</p>, <>
              {act('Drop', () => { setDropping(null); void m.drop(i.id); }, 'data-todo-drop-confirm', true)}
              {act('Keep', () => setDropping(null))}
            </>)
            : i.from === 'todo' ? quiet(i, <>
              {/* T661: every To do note, one a Brainstorm or a question made (`of`) too: Start (to the PM) and Drop (off
                  To do, after one ask); Pick up (a Brainstorm from its words) is a plain note's only */}
              {act('Start', () => { void m.start(i.id); }, 'data-todo-start')}
              {act('Drop', () => setDropping(i.id), 'data-todo-drop')}
              {!i.of && pickUp(i)}
            </>) : dropped(i) ?? quiet(i, pickUp(i), [done(i)]))}
        </Group>
        {nothing && !query && <p data-ideas-quiet className="rm-ideas-note type-caption">Nothing active or parked.</p>}
        {/* a dropped one is in Done too, and stays dropped (T1028 deletes it) */}
        {folded('done', 'Done', i => quiet(i, !i.dropped && pickUp(i)))}
        {folded('line', OLD_ONES, i => quiet(i))}
        {/* there before it has words, so a screen reader hears them come */}
        <p role="status" className="sr-only" data-moved-said>{last ? `${last.name}: ${last.words}` : ''}</p>
        <p role="status" data-ideas-nomatch={nothing && query ? '' : undefined} className="rm-ideas-note type-caption">{nothing && query ? `Nothing matches “${query}”.` : ''}</p>
      </div>
    </div>
  );
}
