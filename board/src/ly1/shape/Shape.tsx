// The board's shape (T506 step two; T541 made it the board, with no switch). T535 was the frame;
// T537 is the shell: the bar's tabs (Board and Metrics, T653; T634 had left Metrics alone there), the grid, the wipe between the views, the Ideas list
// (IdeasList.tsx) and the phone's switch and columns. The panes' insides are S3 (chat), S4 (track), S5 (kanban).
//
// T838: the views read "Knowledge and Ideas" and "Build and Deploy" on screen; here they keep the names Features (or Idea)
// and Project, as the address keeps `idea` and `project`.
// Desktop: the bar (Board | Metrics), the switch Features | Project (T634: the phone's, in a row of its own), then one grid:
// the Ideas list (Features view alone, its width the designer's: IdeasEdge, ideaColumns.tsx) and beside it the idea's
// chat and its track, or the kanban at the full width (Project). In Idea view the panes share one height, measured: the
// window less the header, switch and paddings (--rm-pane-h, shell.css); the chat scrolls inside itself.
// Phone: the bar as today's (menu, project, usage, bell; Board and Metrics are rows in the menu), then the
// switch Idea | Project (levain's compact Tabs, T838) right above the column pills, the two pinned together under the bar,
// and levain's ColumnStrip: Ideas, Chat, Where it is (Idea) or the kanban's four (Project), one useColumnScroll each, so
// each view keeps its column and each column its scroll.
// The wipe is ProjectWipe's, three deep: a project switch (everything under the bar, Board's), a switch to or from
// Metrics (the same box), and Features <-> Project (the grid below the switch).
// T820: In-market (InMarket.tsx) is the switch's third view, on a board whose state has `feedback`; it wipes as the other two.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion as motionFor } from '@levain/tokens';
import { Button, ColumnStrip, Tabs, Tooltip } from '@levain/ui-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Inbox, Route, SquareKanban, type LucideIcon } from 'lucide-react';
import type { BoardState, Idea, IdeaOpen } from '../../../../core/types';
import type { useBoardModel } from '../../model';
import { Guard } from '../../boundary';
import { Flow } from '../../flow/Flow';
import type { FlowPm } from '../../flow/PmStop';
import { InMarket } from '../../InMarket';
import { Metrics } from '../../metrics/Metrics';
import { Column, Count, pill, type ColumnSpec } from '../columns';
import { useColumnScroll } from '../columnScroll';
import { viewOf, viewTitle, VIEW_NAMES } from '../pageTitle';
import { PhoneBrand, PhoneMenu, Spot, useSpot } from '../PhoneMenu';
import { ProjectWipe, useViewWipe, type Box, type useProjectWipe } from '../ProjectWipe';
import { UsageButton } from '../UsageButton';
import { addToDraft } from '../../update';
import { ShapeContext, type ShapeValue, type ShapeView } from './context';
import { draftId } from './IdeaChat';
import { CHAT, IDEAS, IdeasEdge, ideaColumns, ideasColumn, ideasTrack, useIdeasWidth } from './ideaColumns';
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
  /** the PM's stop on the Flow map (T808, flow/PmStop.tsx): its vitals and its panel's open state */
  pmStop?: FlowPm
  /** Your work (the stack), today's dialogs, and the connection's notices */
  stack: ReactNode; overlays: ReactNode; notices: ReactNode
  /** Items held for a PM check stay in an inline notice. */
  hidden: ReactNode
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

/** New was pressed: no idea is in view until the chat starts one. */
const FRESH = '\u0000new';

/** The idea a page opens on: the first Active one waiting on the designer, else the first Active, else the first. */
export const firstIdea = (state: BoardState) => {
  const ideas = state.ideas ?? [];
  return ideas.find(i => i.state === 'active' && i.you) ?? ideas.find(i => i.state === 'active') ?? ideas[0];
};

/** Whether the idea in view was picked (T633 review 1): its row, or the address's ?idea. With none picked the page
 *  shows firstIdea by itself, and that isn't the designer opening it. */
export const isPicked = (picked: string | null, idea: { id: string; note?: string } | undefined) => !!idea && !!picked && (picked === idea.id || picked === idea.note);

/** The idea a pick names: its own id, or the To do note it was picked up from (T858), so a note's chat stays on screen as
 *  the note becomes an idea. */
export const pickedIdea = (picked: string | null, ideas: Idea[] = []) => (picked ? ideas.find(i => i.id === picked) ?? ideas.find(i => i.note === picked) : undefined);

/** The least height Idea view's panes share (the brief: never under 480 px). */
export const PANE_MIN = 480;
/** Idea view's panes' height: the window less what is above the grid (the header, switch and paddings) and the
 *  page's bottom padding, never under PANE_MIN. `top`: the grid's top edge with the page scrolled to its start. */
export const paneHeight = (windowH: number, top: number, pad: number) => Math.max(PANE_MIN, Math.floor(windowH - top - pad));

/** The view the board was last on (Features, Project or In-market): where Board goes back to from Metrics (T653). An address that
 *  opens on Metrics goes back to Project, the board's own first view. */
export function useLastBoardView(view: ShapeView): BoardView {
  const last = useRef<BoardView>(view === 'metrics' ? 'project' : view);
  if (view !== 'metrics') last.current = view;
  return last.current;
}
export type BoardView = Exclude<ShapeView, 'metrics'>;

const TAB = 'relative inline-flex h-full items-center pt-px text-[12px]! leading-[20px]! font-medium! ';
/** The desktop bar's two tabs (T653): Board, lit while Features or Project shows, back to the last of them; Metrics, lit
 *  on Metrics. Today's tab look (T634's Metrics tab): the lit one in the default text with the link-coloured underline. */
export function BarTabs({ view, last, setView }: { view: ShapeView; last: BoardView; setView: (v: ShapeView) => void }) {
  const tab = (on: boolean, name: string, go: () => void, mark: string) => (
    <button type="button" aria-current={on ? 'page' : undefined} onClick={go} {...{ [mark]: '' }}
      className={TAB + (on ? 'text-[var(--color-text-default)]' : 'text-[var(--color-text-faint)] hover:text-[var(--color-text-default)]')}>
      {name}
      {on && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[var(--color-text-link)]" />}
    </button>
  );
  return (
    <nav aria-label="Views" className="flex h-full items-center gap-lg">
      {tab(view !== 'metrics', 'Board', () => setView(last), 'data-board-tab')}
      {tab(view === 'metrics', VIEW_NAMES.metrics, () => setView('metrics'), 'data-metrics-tab')}
    </nav>
  );
}

/** Build and Deploy's own pair (T845): Kanban or the Flow map, icons alone in levain's compact Tabs, at the right end of the
 *  switch's row. Each is named for a screen reader, and by levain's Tooltip under a mouse. The tooltip is on the tab's
 *  label, which fills the tab (shell.css): levain's Tabs doesn't hand out the tab itself; so keyboard focus shows no tooltip. */
export function FlowTabs({ flow, onToggle }: { flow: boolean; onToggle: () => void }) {
  const tab = (value: string, name: string, Icon: LucideIcon) => ({
    value,
    label: <Tooltip content={name} align="end"><span className="rm-flow-tab"><Icon aria-hidden className="size-3.5" /><span className="sr-only">{name}</span></span></Tooltip>,
  });
  return (
    <div data-flow-switch="" className="rm-flow-tabs ml-auto flex shrink-0">
      <Tabs label="Build and Deploy view" size="compact" value={flow ? 'flow' : 'kanban'} onChange={v => { if ((v === 'flow') !== flow) onToggle(); }}
        tabs={[tab('kanban', 'Kanban', SquareKanban), tab('flow', 'Flow', Route)]} />
    </div>
  );
}

/** In-market's tab (T820): its name and how many reports are held or new, amber while one is held (the lit tab's own colour
 *  on it). On the phone an icon stands for the name, as the pills do: the words don't fit beside Kanban | Flow at 390 px.
 *  Under 380 px even that doesn't, so the tab shows only while it is the view (.rm-market-tab, styles.css) and the menu's row is the way in. */
export function MarketTab({ held, fresh, icon, lit }: { held: number; fresh: number; icon: boolean; lit: boolean }) {
  const n = held + fresh;
  return (
    <span className="rm-market-tab inline-flex items-center gap-3xs whitespace-nowrap">
      {icon && <Inbox aria-hidden className="size-3.5" />}
      <span className={icon ? 'sr-only' : undefined}>{VIEW_NAMES.market}</span>
      {n > 0 && <><span aria-hidden className="inline-flex"><Count n={n} inherit={lit || !held} className={held && !lit ? 'you' : ''} /></span><span className="sr-only">, {held} held, {fresh} new</span></>}
    </span>
  );
}

export function Shape({ state, m, narrow, brand, picker, bell, themeButton, pmStop, stack, overlays, notices, wipe, heading, openers, hidden }: ShapeProps) {
  const reduce = useReducedMotion();
  // the view asked for (the tab lit at the press); the one drawn is the wipe's (`shown`): the old view stays while it
  // wipes out, the new one is first drawn as it wipes in. A project switch's wipe wins: the view's is dropped
  const [asked, setView] = useState<ShapeView>(() => viewOf(location.search));
  // In-market is on Ringmaster's own board alone (T820): on another project it is Project
  const view = asked === 'market' && !state.feedback ? 'project' : asked;
  // Build and Deploy opens on the Flow map (T848). The tab picked holds until a reload, which opens Flow again
  const [flow, setFlow] = useState(true);
  // The kanban stays mounted behind the map. Keep its page position separate from
  // the map's, inheriting the current position on first entry.
  const scroll = useRef<{ map?: number; kanban?: number }>({});
  const restore = useRef<number | undefined>(undefined);
  const toggleFlow = () => {
    scroll.current[flow ? 'map' : 'kanban'] = window.scrollY;
    restore.current = scroll.current[flow ? 'kanban' : 'map'];
    setFlow(!flow);
  };
  useLayoutEffect(() => {
    if (restore.current === undefined) return;
    window.scrollTo({ top: restore.current, behavior: 'instant' });
    restore.current = undefined;
  }, [flow]);
  const last = useLastBoardView(view);
  const vw = useViewWipe(view, wipe.phase !== 'idle');
  const shown = vw.shown;
  const mapping = shown === 'project' && flow;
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
  // the desktop's Features list: its width, the designer's (dragged or keyed on its edge), kept in this browser
  const [ideasW, setIdeasW] = useIdeasWidth();
  // the bar's usage ring and bell, rendered once and moved into the menu while it's open (T237: Spot, PhoneMenu.tsx)
  const usageSpot = useSpot(), bellSpot = useSpot();
  const fresh = picked === FRESH;
  const idea = fresh ? undefined : pickedIdea(picked, state.ideas) ?? firstIdea(state);
  const bar = useRef<HTMLElement>(null), grid = useRef<HTMLElement>(null), panes = useRef<HTMLDivElement>(null), switchRow = useRef<HTMLDivElement>(null);
  // the phone: one keeper per view, so each view comes back on its column, each column at its place; Chat lands at its
  // end the first time (its newest message)
  const keepIdea = useColumnScroll(ideaAt, narrow && shown === 'idea', { end: [CHAT] });
  const keepProject = useColumnScroll(projectAt, narrow && shown === 'project', {});

  useEffect(() => { document.title = viewTitle(heading, view); }, [heading, view]);

  // Keep the panes above the floating controls as the header or window changes size. Behind the map they have no place to
  // measure (T848: a load starts there), so it waits until they show.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || narrow || mapping) return;
    const set = () => {
      const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      el.style.setProperty('--rm-pane-h', `${paneHeight(window.innerHeight, el.getBoundingClientRect().top + window.scrollY, pad)}px`);
    };
    set();
    const seen = new ResizeObserver(set);
    if (switchRow.current) seen.observe(switchRow.current);
    window.addEventListener('resize', set);
    return () => { seen.disconnect(); window.removeEventListener('resize', set); };
  }, [narrow, shown === 'metrics', mapping]); // eslint-disable-line react-hooks/exhaustive-deps

  const value: ShapeValue = {
    state, m, idea, view, setView, fresh, chatSeen: shown === 'idea' && (!narrow || ideaAt === CHAT), picked: isPicked(picked, idea),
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
  const metrics = <Guard where="Metrics" reset={state}><Metrics list={state.metrics ?? []} completed={state.completed} evals={state.evals} /></Guard>;
  const market = shown === 'market' && <Guard where={VIEW_NAMES.market} reset={state}><InMarket state={state} act={m.feedback} phone={narrow} /></Guard>;
  // a pane that throws shows the board's Guard line in its place, under its own head; the other panes stay
  const column = ({ body, ...c }: ColumnSpec & { body: ReactNode }) => <Column key={c.title} {...c}><Guard where={c.title} reset={state}>{body}</Guard></Column>;
  // the part a Features <-> Project wipe is laid on: the grid (the Features list with Features' panes, or the kanban),
  // from its top edge (or the bar's, once it has scrolled under it) to the window's bottom
  const panesBox = (): Box | null => {
    const r = panes.current?.getBoundingClientRect();
    if (!r) return null;
    const top = Math.max(r.top, bar.current?.getBoundingClientRect().bottom ?? 0);
    return { top, left: r.left, width: r.width, height: Math.max(1, window.innerHeight - top) };
  };
  // The phone wipes the strip and pills below the pinned switch. The floating stack stays put.
  const stripBox = (): Box | null => {
    const r = panes.current?.getBoundingClientRect();
    if (!r) return null;
    const top = Math.max(r.top, switchRow.current?.getBoundingClientRect().bottom ?? 0, bar.current?.getBoundingClientRect().bottom ?? 0);
    return { top, left: 0, width: document.documentElement.clientWidth, height: Math.max(1, window.innerHeight - top) };
  };
  // Features | Project, levain's compact Tabs (T838). The phone's: right above the pills and pinned with them. The desktop's
  // (T634): a row
  // below the header, not pinned. Not on Metrics (T653): the way back is Board, the bar's tab or the menu's row.
  // On Build and Deploy, Kanban | Flow at the row's right end (T845)
  const marketTab = state.feedback ? [{ value: 'market', label: <MarketTab held={state.feedback.held} fresh={state.feedback.new} icon={narrow} lit={view === 'market'} /> }] : [];
  const viewSwitch = (
    <div ref={switchRow} data-view-switch="" className={narrow ? 'rm-switch sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-[26] flex items-center bg-[var(--color-surface-canvas)] px-sm' : 'flex items-center px-lg pt-md'}>
      <Tabs label="View" size="compact" value={view === 'metrics' ? '' : view} onChange={v => setView(v as ShapeView)}
        tabs={[{ value: 'idea', label: VIEW_NAMES.idea }, { value: 'project', label: VIEW_NAMES.project }, ...marketTab]} />
      {shown === 'project' && <FlowTabs flow={mapping} onToggle={toggleFlow} />}
    </div>
  );
  const flowMap = shown === 'project' &&
    <Flow key={state.project.name} state={state} phone={narrow} visible={mapping} pm={pmStop} />;
  const contentIn = motionFor('contentIn', reduce);

  return (
    <ShapeContext.Provider value={value}>
      {/* the phone: no text selection (iOS selects the nearest text when a hold misses), no callout; a chat's words turn
          it back on (T628, QuestionThread's TEXT) */}
      <div className={'flex min-h-[100dvh] flex-col' + (narrow ? ' select-none' : '')} style={narrow ? { WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } : undefined}
        data-shape="" data-view={shown} data-want={view}>
        {narrow ? (
          <>
            <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[var(--rm-top)] bg-[var(--color-surface-canvas)]" />
            {/* the phone's bar: menu, the project, the usage ring and the bell. No view switch in it
                (the designer, 2026-12-06): it is above the pills. Board and Metrics are rows in the menu */}
            <header ref={bar} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">
              <div className="flex h-[var(--rm-bar)] items-center gap-2xs px-sm">
                <PhoneBrand picker={picker} menuOpen={menu} onMenu={() => setMenu(o => !o)} />
                <span className="ml-auto inline-flex items-center gap-2xs"><Spot el={usageSpot} on={!menu} /><Spot el={bellSpot} on={!menu} /></span>
                {usageSpot && createPortal(<UsageButton />, usageSpot)}
                {bellSpot && createPortal(bell, bellSpot)}
              </div>
              <PhoneMenu open={menu} onClose={() => setMenu(false)} under={bar} release={state.release} projects={state.projects} current={heading}
                usage={<Spot el={usageSpot} />} bell={<Spot el={bellSpot} />} themeButton={themeButton}
                onBoard={() => { setView(last); setMenu(false); }} onMarket={state.feedback && (() => { setView('market'); setMenu(false); })} onMetrics={() => { setView('metrics'); setMenu(false); }} />
            </header>
          </>
        ) : (
          <header ref={bar} className="sticky top-0 z-30 flex h-[var(--rm-bar)] shrink-0 items-center gap-lg border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-canvas)] px-md">
            {brand}
            <BarTabs view={view} last={last} setView={setView} />
            <nav aria-label="Environments" className="ml-auto flex items-center gap-md">
              {state.environments.map(e => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="text-[12px]! leading-[20px]! text-[var(--color-text-faint)] hover:text-[var(--color-text-default)]">{e.name}</a>)}
            </nav>
            <span className="flex items-center gap-xs"><UsageButton />{bell}{themeButton}</span>
          </header>
        )}
        <ProjectWipe phase={wipe.phase} ended={wipe.ended} bar={() => bar.current} className="flex flex-1 flex-col">
          {notices}
          <ProjectWipe phase={page.current ? vw.phase : 'idle'} ended={vw.ended} bar={() => bar.current} className="flex flex-1 flex-col">
            {shown === 'metrics' ? (
              <main className={narrow ? 'fab-room px-sm pb-lg pt-xs' : 'px-lg py-md'}><div className="mx-auto max-w-5xl">{metrics}</div></main>
            ) : (
              <>
                {hidden}
                {!narrow && viewSwitch}
                {!narrow && flowMap}
                {narrow ? (
                  <>
                    {viewSwitch}
                    {flowMap}
                    {/* the wipe's part: the strip, its pills with it (Idea's three, Project's four). The strip is
                        the view's own (keyed): it arrives on the view's column, the page where that column was */}
                    <ProjectWipe phase={page.current ? 'idle' : vw.phase} ended={vw.ended} area={stripBox} className="flex flex-1 flex-col">
                      <div ref={panes} hidden={mapping} className="flex flex-1 flex-col">
                        {market ? <div className="fab-room relative px-sm pb-lg pt-xs">{market}</div> : <ColumnStrip key={shown} label="Columns" className="flex flex-1 flex-col" current={at} onCurrentChange={setAt}
                          pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar)+var(--rm-switch))] z-20 border-b border-[var(--color-border-subtle)] px-sm pb-sm pt-[10px]"
                          columns={stripCols.map(({ body, ...c }) => ({
                            // Where it is has nothing to count (pill() keeps a hidden head count for today's Ideas,
                            // D-T406count); Ideas' count is the board's amber while an Active idea waits on the designer
                            key: c.title, ...pill(c), ...(c.title === ideaCols[0].title && c.you ? { count: <Count n={c.count} className="you" /> } : c.title === ideaCols[2].title ? { count: undefined } : {}),
                            content: <div ref={keep(c.title)}><div className="fab-room relative px-sm pt-sm pb-lg">{column({ body, ...c })}</div></div>,
                          }))} />}
                      </div>
                    </ProjectWipe>
                  </>
                ) : (
                  <main ref={grid} hidden={mapping} className="rm-shell fab-room px-lg pb-lg pt-md" data-shell={shown}>
                    {/* the wipe's part: the whole grid. The Features list is Features view's alone (T634: Project is the
                        kanban, full width), so it wipes with the panes beside it */}
                    <ProjectWipe phase={page.current ? 'idle' : vw.phase} ended={vw.ended} area={panesBox} className="grid min-w-0">
                      {shown === 'project' ? (
                        <div ref={panes} className="grid items-start gap-sm" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>{kanban.map(column)}</div>
                      ) : market ? (
                        <div ref={panes} className="min-w-0">{market}</div>
                      ) : (
                        <div ref={panes} className="grid items-start gap-sm" style={{ gridTemplateColumns: `${ideasTrack(ideasW)} minmax(0, 1fr)` }}>
                          <div className="rm-pane relative min-w-0" data-pane="ideas">{column(ideasPane)}<IdeasEdge width={ideasW} onWidth={setIdeasW} /></div>
                          {/* as tall as the row (the list when it is the tall one): the room the pinned chat travels in.
                              Chat is the bulk; Where it is the small one on the right, 320 px, giving way first (to 180)
                              so Chat keeps 360 down to a 1024 window (T644) */}
                          <div className="grid items-start gap-sm self-stretch" style={{ gridTemplateColumns: 'minmax(0, 1fr) clamp(180px, calc(100% - 360px - var(--spacing-sm)), 320px)' }}>
                            {/* another idea picked: its chat and its track swap in with levain's contentIn, as the Ideas
                                rail's contents do; none on the wipe-in (the panes are first drawn under its mask) */}
                            <AnimatePresence initial={false}>
                              <motion.div key={'chat ' + (idea?.id ?? '')} className="rm-pane min-w-0" data-pane="chat" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={contentIn}>{column(ideaCols[1])}</motion.div>
                              <motion.div key={'track ' + (idea?.id ?? '')} className="rm-pane min-w-0" data-pane="track" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={contentIn}>{column(ideaCols[2])}</motion.div>
                            </AnimatePresence>
                          </div>
                        </div>
                      )}
                    </ProjectWipe>
                  </main>
                )}
              </>
            )}
          </ProjectWipe>
        </ProjectWipe>
        {shown !== 'metrics' && stack}
        {overlays}
      </div>
    </ShapeContext.Provider>
  );
}
