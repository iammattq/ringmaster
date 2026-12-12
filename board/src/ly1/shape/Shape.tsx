// The board's shape (T506 step two; T541 made it the board, with no switch). T535 was the frame;
// T537 is the shell: the bar's tabs (Idea, Project, Metrics), the grid, the wipe between the views, the Ideas list
// (IdeasList.tsx) and the phone's switch and columns. The panes' insides are S3 (chat), S4 (track), S5 (kanban).
//
// Desktop: the bar, Your work, then one grid: the Ideas list (220 px, in both views, never in a wipe), and beside it
// the idea's chat and its track (Idea) or the kanban (Project). In Idea view the panes share one height, measured: the
// window less the bar, Your work and the paddings (--rm-pane-h, shell.css); the chat scrolls inside itself.
// Phone: the bar as today's (menu, project, usage, bell; Metrics is a row in the menu), Your work's pile, then the
// switch Idea | Project (levain's SegmentedControl) right above the column pills, the two pinned together under the bar,
// and levain's ColumnStrip: Ideas, Chat, Where it is (Idea) or the kanban's four (Project), one useColumnScroll each, so
// each view keeps its column and each column its scroll.
// The wipe is ProjectWipe's, three deep: a project switch (everything under the bar, Board's), a switch to or from
// Metrics (the same box), and Idea <-> Project (the panes right of the Ideas list alone).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion as motionFor } from '@levain/tokens';
import { Button, ColumnStrip, SegmentedControl } from '@levain/ui-react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import type { BoardState, IdeaOpen } from '../../../../core/types';
import type { useBoardModel } from '../../model';
import { Guard } from '../../boundary';
import { Metrics } from '../../metrics/Metrics';
import { Column, Count, WorkBox, pill, type ColumnSpec } from '../columns';
import { useColumnScroll } from '../columnScroll';
import { viewOf, viewTitle, VIEW_NAMES } from '../pageTitle';
import { PhoneBrand, PhoneMenu, Spot, useSpot } from '../PhoneMenu';
import { ProjectWipe, useViewWipe, type Box, type useProjectWipe } from '../ProjectWipe';
import { UsageButton } from '../UsageButton';
import { addToDraft } from '../../update';
import { ShapeContext, type ShapeValue, type ShapeView } from './context';
import { draftId } from './IdeaChat';
import { CHAT, IDEAS, ideaColumns, ideasColumn } from './ideaColumns';
import { kanbanColumns } from './Kanban';
import './shell.css';

export { ShapeContext, useShapeContext } from './context';

export interface ShapeProps {
  state: BoardState
  m: ReturnType<typeof useBoardModel>
  narrow: boolean
  /** the bar's pieces, as Board builds them: the desktop's brand (logo, wordmark, project), the project's name or
   *  switcher alone (the phone), the bell and the theme switch */
  brand: ReactNode; picker: ReactNode; bell: ReactNode; themeButton: ReactNode
  /** Your work (the stack), today's dialogs, and the connection's notices */
  stack: ReactNode; overlays: ReactNode; notices: ReactNode
  wipe: ReturnType<typeof useProjectWipe>
  /** the project's name as the bar shows it (the one being switched to, mid-switch), for the page's title */
  heading: string
  /** what opens today's dialogs: a card (queued, or its member's), one of Your work's items by its id, a Brainstorm's
   *  thread, the release, a review or a concept (T539) */
  openers: { card: (id: string) => (() => void) | undefined; item: (id: string) => void; thread: (id: string) => void; release: () => void; doc: (t: IdeaOpen) => void
    /** the + window's Task tab with `text` added to its draft (T541: a study's New task) */ task: (text: string) => void
    /** whether a target has anything to open; `plain`: the next open is from the chat, no item to grow from */
    opens: (t: IdeaOpen) => boolean; plain: (on: boolean) => void }
}

const VIEWS = ['idea', 'project', 'metrics'] as const;
/** New was pressed: no idea is in view until the chat starts one. */
const FRESH = '\u0000new';

/** The idea a page opens on: the first Active one waiting on the designer, else the first Active, else the first. */
export const firstIdea = (state: BoardState) => {
  const ideas = state.ideas ?? [];
  return ideas.find(i => i.state === 'active' && i.you) ?? ideas.find(i => i.state === 'active') ?? ideas[0];
};

/** The least height Idea view's panes share (the brief: never under 480 px). */
export const PANE_MIN = 480;
/** Idea view's panes' height: the window less what is above the grid (the bar, Your work, the paddings) and the
 *  page's bottom padding, never under PANE_MIN. `top`: the grid's top edge with the page scrolled to its start. */
export const paneHeight = (windowH: number, top: number, pad: number) => Math.max(PANE_MIN, Math.floor(windowH - top - pad));

export function Shape({ state, m, narrow, brand, picker, bell, themeButton, stack, overlays, notices, wipe, heading, openers }: ShapeProps) {
  const reduce = useReducedMotion();
  // the view asked for (the tab lit at the press); the one drawn is the wipe's (`shown`): the old view stays while it
  // wipes out, the new one is first drawn as it wipes in. A project switch's wipe wins: the view's is dropped
  const [view, setView] = useState<ShapeView>(() => viewOf(location.search));
  const vw = useViewWipe(view, wipe.phase !== 'idle');
  const shown = vw.shown;
  // a wipe to or from Metrics is everything under the bar's; Idea <-> Project is the panes' alone. Held for the whole
  // wipe, so a wipe-out over the page isn't answered by a wipe-in over the panes
  const page = useRef(false);
  if (vw.phase === 'idle') page.current = false;
  else if (shown === 'metrics' || view === 'metrics') page.current = true;
  const [picked, setPicked] = useState<string | null>(() => new URLSearchParams(location.search).get('idea'));
  // the phone's column in view, one for each view: Idea opens on Chat when the address picks an idea, else on its
  // list; Project on Queued (D-T268start)
  const [ideaAt, setIdeaAt] = useState(() => (picked ? CHAT : IDEAS)), [projectAt, setProjectAt] = useState('Queued');
  const [menu, setMenu] = useState(false);
  // the bar's usage ring and bell, rendered once and moved into the menu while it's open (T237: Spot, PhoneMenu.tsx)
  const usageSpot = useSpot(), bellSpot = useSpot();
  const fresh = picked === FRESH;
  const idea = fresh ? undefined : (state.ideas ?? []).find(i => i.id === picked) ?? firstIdea(state);
  const bar = useRef<HTMLElement>(null), grid = useRef<HTMLElement>(null), work = useRef<HTMLElement>(null), panes = useRef<HTMLDivElement>(null), switchRow = useRef<HTMLDivElement>(null);
  // the phone: one keeper per view, so each view comes back on its column, each column at its place; Chat lands at its
  // end the first time (its newest message)
  const keepIdea = useColumnScroll(ideaAt, narrow && shown === 'idea', { end: [CHAT] });
  const keepProject = useColumnScroll(projectAt, narrow && shown === 'project', {});

  useEffect(() => { document.title = viewTitle(heading, view); }, [heading, view]);

  // Idea view's panes' height, measured: the window less the bar, Your work and the paddings, so Show all on the stack
  // moves them. Set on the grid before the first paint (no jump on load), and again when Your work or the window
  // changes size. Read with the page's scroll taken out, so scrolling never changes it
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || narrow) return;
    const set = () => {
      const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      el.style.setProperty('--rm-pane-h', `${paneHeight(window.innerHeight, el.getBoundingClientRect().top + window.scrollY, pad)}px`);
    };
    set();
    const seen = new ResizeObserver(set);
    if (work.current) seen.observe(work.current);
    if (el.previousElementSibling) seen.observe(el.previousElementSibling);
    window.addEventListener('resize', set);
    return () => { seen.disconnect(); window.removeEventListener('resize', set); };
  }, [narrow, shown === 'metrics']); // eslint-disable-line react-hooks/exhaustive-deps

  const value: ShapeValue = {
    state, m, idea, view, setView, fresh,
    // another idea's chat is another column's worth: it lands at its end, not at the last one's place
    pickIdea: id => { if (id !== idea?.id) keepIdea.forget(CHAT); setPicked(id); setView('idea'); setIdeaAt(CHAT); },
    newIdea: text => {
      // a study's New brainstorm (T541): its line added to New's draft, which the chat reads as it opens
      if (text) addToDraft(state.project.name, draftId(), text);
      keepIdea.forget(CHAT); setPicked(FRESH); setView('idea'); setIdeaAt(CHAT);
    },
    newTask: openers.task,
    open: (t: IdeaOpen, plain?: boolean) => {
      openers.plain(!!plain);
      if (t.kind === 'card') openers.card(t.id)?.();
      else if (t.kind === 'look' || t.kind === 'decide') openers.item(t.id);
      else if (t.kind === 'release') { if (openers.opens(t)) openers.release(); }
      else openers.doc(t); // a review, a concept: each in its own dialog (T539)
    },
  };

  // the Ideas pane's head: its glyph, its name and New; the counts are its sections' (the phone's pill keeps Active's)
  const ideasPane = { ...ideasColumn(state), hideCount: true, action: <Button size="sm" variant="outline" data-new-idea onClick={() => value.newIdea()}>New</Button> };
  const ideaCols = [ideasPane, ...ideaColumns(state, idea).slice(1)], kanban = kanbanColumns(state);
  // the phone's pill for Where it is: the amber dot ring when the idea needs the designer, the ring turning while one
  // of its cards is with a member, else still
  const stages = state.progress?.stages;
  const running = !!idea && idea.cards.some(id => { const stage = stages?.[id]?.stage; return !!stage && stage !== 'you'; });
  const trackGlyph = idea?.you ? 'you' as const : running ? 'active' as const : 'idle' as const;
  const stripCols = shown === 'project' ? kanban : [ideaCols[0], ideaCols[1], { ...ideaCols[2], glyph: trackGlyph }];
  const at = shown === 'project' ? projectAt : ideaAt, setAt = shown === 'project' ? setProjectAt : setIdeaAt;
  const keep = shown === 'project' ? keepProject : keepIdea;
  const shift = motionFor('shift', reduce);
  const tabs = (
    <LayoutGroup id="ly1-tabs">
      <nav role="tablist" aria-label="Board" className="flex h-full items-stretch gap-md">
        {VIEWS.map(id => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={'relative inline-flex items-center pt-px text-[13px]! leading-[20px]! font-medium! ' + (view === id ? 'text-[var(--color-text-default)]' : 'text-[var(--color-text-faint)]')}>
            {VIEW_NAMES[id]}
            {view === id && <motion.span layoutId="ly1-tab" transition={shift} className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[var(--color-text-link)]" />}
          </button>
        ))}
      </nav>
    </LayoutGroup>
  );
  const metrics = <Guard where="Metrics" reset={state}><Metrics list={state.metrics ?? []} completed={state.completed} evals={state.evals} /></Guard>;
  // a pane that throws shows the board's Guard line in its place, under its own head; the other panes stay
  const column = ({ body, ...c }: ColumnSpec & { body: ReactNode }) => <Column key={c.title} {...c}><Guard where={c.title} reset={state}>{body}</Guard></Column>;
  /** a pane of Idea view: the board's column, at the panes' shared height (shell.css) */
  const pane = (name: string, c: ColumnSpec & { body: ReactNode }) => <div className="rm-pane min-w-0" data-pane={name}>{column(c)}</div>;
  // the part an Idea <-> Project wipe is laid on: the panes right of the Ideas list, from their top edge (or the
  // bar's, once they have scrolled under it) to the window's bottom
  const panesBox = (): Box | null => {
    const r = panes.current?.getBoundingClientRect();
    if (!r) return null;
    const top = Math.max(r.top, bar.current?.getBoundingClientRect().bottom ?? 0);
    return { top, left: r.left, width: r.width, height: Math.max(1, window.innerHeight - top) };
  };
  // the phone's: the strip (its pills included) from the switch's bottom edge, wherever it is (under Your work, or
  // pinned under the bar), to the screen's bottom; the switch, Your work and the bar never wipe
  const stripBox = (): Box | null => {
    const r = panes.current?.getBoundingClientRect();
    if (!r) return null;
    const top = Math.max(r.top, switchRow.current?.getBoundingClientRect().bottom ?? 0, bar.current?.getBoundingClientRect().bottom ?? 0);
    return { top, left: 0, width: document.documentElement.clientWidth, height: Math.max(1, window.innerHeight - top) };
  };
  // Idea | Project, full width, right above the pills and pinned with them. On Metrics (the menu's row) neither is
  // chosen: it is the way back
  const viewSwitch = (
    <div ref={switchRow} data-view-switch="" className="rm-switch sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-[26] flex items-center bg-[var(--color-surface-canvas)] px-sm">
      <SegmentedControl aria-label="View" fullWidth size="md" className="[&_[role=radio]]:h-11" value={view === 'metrics' ? '' : view} onChange={v => setView(v as ShapeView)}
        options={[{ value: 'idea', label: VIEW_NAMES.idea }, { value: 'project', label: VIEW_NAMES.project }]} />
    </div>
  );
  const contentIn = motionFor('contentIn', reduce);

  return (
    <ShapeContext.Provider value={value}>
      {/* the phone: no text selection (iOS selects the nearest text when a hold misses), no callout */}
      <div className={'flex min-h-[100dvh] flex-col' + (narrow ? ' select-none' : '')} style={narrow ? { WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } : undefined}
        data-shape="" data-view={shown} data-want={view}>
        {narrow ? (
          <>
            <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[var(--rm-top)] bg-[var(--color-surface-canvas)]" />
            {/* the phone's bar: menu, the project, the usage ring and the bell. No view switch in it
                (the designer, 2026-12-06): it is above the pills. Metrics is a row in the menu */}
            <header ref={bar} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">
              <div className="flex h-[var(--rm-bar)] items-center gap-2xs px-sm">
                <PhoneBrand picker={picker} menuOpen={menu} onMenu={() => setMenu(o => !o)} />
                <span className="ml-auto inline-flex items-center gap-2xs"><Spot el={usageSpot} on={!menu} /><Spot el={bellSpot} on={!menu} /></span>
                {usageSpot && createPortal(<UsageButton />, usageSpot)}
                {bellSpot && createPortal(bell, bellSpot)}
              </div>
              <PhoneMenu open={menu} onClose={() => setMenu(false)} under={bar} release={state.release} projects={state.projects} current={heading}
                usage={<Spot el={usageSpot} />} bell={<Spot el={bellSpot} />} themeButton={themeButton}
                onMetrics={() => { setView('metrics'); setMenu(false); }} />
            </header>
          </>
        ) : (
          <header ref={bar} className="sticky top-0 z-30 flex h-[var(--rm-bar)] shrink-0 items-center gap-lg border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-canvas)] px-md">
            {brand}
            {tabs}
            <nav aria-label="Environments" className="ml-auto flex items-center gap-md">
              {state.environments.map(e => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="text-[13px]! leading-[20px]! text-[var(--color-text-faint)] hover:text-[var(--color-text-default)]">{e.name}</a>)}
            </nav>
            <span className="flex items-center gap-xs"><UsageButton />{bell}{themeButton}</span>
          </header>
        )}
        <ProjectWipe phase={wipe.phase} ended={wipe.ended} bar={() => bar.current} className="flex flex-1 flex-col">
          {notices}
          <ProjectWipe phase={page.current ? vw.phase : 'idle'} ended={vw.ended} bar={() => bar.current} className="flex flex-1 flex-col">
            {shown === 'metrics' ? (
              <>
                {narrow && viewSwitch}
                <main className={narrow ? 'fab-room px-sm pb-lg pt-xs' : 'px-lg py-md'}><div className="mx-auto max-w-5xl">{metrics}</div></main>
              </>
            ) : (
              <>
                <section ref={work} aria-label="Your work" className={narrow ? 'px-sm pb-sm pt-xs' : 'px-lg pt-md'}><WorkBox>{stack}</WorkBox></section>
                {narrow ? (
                  <>
                    {viewSwitch}
                    {/* the wipe's part: the strip, its pills with it (Idea's three, Project's four). The strip is
                        the view's own (keyed): it arrives on the view's column, the page where that column was */}
                    <ProjectWipe phase={page.current ? 'idle' : vw.phase} ended={vw.ended} area={stripBox} className="flex flex-1 flex-col">
                      <div ref={panes} className="flex flex-1 flex-col">
                        <ColumnStrip key={shown} label="Columns" className="flex flex-1 flex-col" current={at} onCurrentChange={setAt}
                          pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar)+var(--rm-switch))] z-20 border-b border-[var(--color-border-subtle)] px-sm pb-sm pt-1"
                          columns={stripCols.map(({ body, ...c }) => ({
                            // Where it is has nothing to count (pill() keeps a hidden head count for today's Ideas,
                            // D-T406count); Ideas' count is the board's amber while an Active idea waits on the designer
                            key: c.title, ...pill(c), ...(c.title === ideaCols[0].title && c.you ? { count: <Count n={c.count} className="you" /> } : c.title === ideaCols[2].title ? { count: undefined } : {}),
                            content: <div ref={keep(c.title)}><div className="fab-room relative px-sm pt-sm pb-lg">{column({ body, ...c })}</div></div>,
                          }))} />
                      </div>
                    </ProjectWipe>
                  </>
                ) : (
                  <main ref={grid} className="rm-shell fab-room grid items-start gap-sm px-lg pb-lg pt-md" data-shell={shown} style={{ gridTemplateColumns: '220px minmax(0, 1fr)' }}>
                    {/* the Ideas list: in both views, in the same place; never in a wipe */}
                    {pane('ideas', ideasPane)}
                    <ProjectWipe phase={page.current ? 'idle' : vw.phase} ended={vw.ended} area={panesBox} className="grid min-w-0 self-stretch">
                      {/* as tall as the row (the list when it is the tall one): the room the pinned chat travels in */}
                      <div ref={panes} className="grid items-start gap-sm"
                        style={{ gridTemplateColumns: shown === 'project' ? 'repeat(4, minmax(0, 1fr))' : 'clamp(300px, calc(100% - 440px), 380px) minmax(0, 1fr)' }}>
                        {shown === 'project' ? kanban.map(column) : (
                          // another idea picked: its chat and its track swap in with levain's contentIn, as the Ideas
                          // rail's contents do; none on the wipe-in (the panes are first drawn under its mask)
                          <AnimatePresence initial={false}>
                            <motion.div key={'chat ' + (idea?.id ?? '')} className="rm-pane min-w-0" data-pane="chat" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={contentIn}>{column(ideaCols[1])}</motion.div>
                            <motion.div key={'track ' + (idea?.id ?? '')} className="rm-pane min-w-0" data-pane="track" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={contentIn}>{column(ideaCols[2])}</motion.div>
                          </AnimatePresence>
                        )}
                      </div>
                    </ProjectWipe>
                  </main>
                )}
              </>
            )}
          </ProjectWipe>
        </ProjectWipe>
        {overlays}
      </div>
    </ShapeContext.Provider>
  );
}
