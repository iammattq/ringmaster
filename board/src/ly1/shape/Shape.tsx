// The board's shape (T506 step two; T541 made it the board, with no switch). T535 was the frame;
// T537 is the shell: the bar's tabs (Product, Knowledge and Metrics, T871), the grid, the wipe between the views, the Ideas list
// (IdeasList.tsx) and the phone's switch and columns. T866: Idea view is two panels, the list and the chat; the track is a
// panel opened from the chat's head ("This idea", Track.tsx). It opens on a new idea's box, whatever waits.
//
// The views read "Ideas" (T871) and "Build and Deploy" on screen, both under Product; here they keep the names Features (or Idea)
// and Project, as the address keeps `idea` and `project`.
// Desktop: the bar (Product | Knowledge | Metrics), the switch Features | Project (T634: the phone's, in a row of its own), then one grid:
// the Ideas list (Features view alone, its width the designer's: IdeasEdge, ideaColumns.tsx) and beside it the idea's
// chat, or the kanban at the full width (Project). In Idea view the panes share one height, measured: the window less the
// header, switch and paddings (--rm-pane-h, shell.css); each scrolls inside itself.
// Phone: the bar as today's (menu, project, usage, bell; Product, Knowledge and Metrics are rows in the menu), then the
// switch Idea | Project (levain's compact Tabs, T838) right above the column pills, the two pinned together under the bar,
// and levain's ColumnStrip: Ideas and Chat (Idea) or the kanban's four (Project), one useColumnScroll each, so
// each view keeps its column and each column its scroll.
// The wipe is ProjectWipe's, three deep: a project switch (everything under the bar, Board's), a switch to or from
// Knowledge or Metrics (the same box), and Features <-> Project (the grid below the switch).
// T820: In-market (InMarket.tsx) is the switch's third view, on a board whose state has `feedback`; it wipes as the other two.
// T871: Knowledge (Knowledge.tsx) is a page of its own, as Metrics is, with no switch. The document open in it is held here,
// so it is still open, where you were in it, when you come back.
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
import { Knowledge } from '../../Knowledge';
import { Metrics } from '../../metrics/Metrics';
import { Column, ColumnGlyph, Count, pill, type ColumnSpec } from '../columns';
import { useColumnScroll } from '../columnScroll';
import { viewOf, PRODUCT, viewTitle, VIEW_NAMES } from '../pageTitle';
import { PhoneBrand, PhoneMenu, Spot, useSpot } from '../PhoneMenu';
import { ProjectWipe, useViewWipe, type Box, type useProjectWipe } from '../ProjectWipe';
import { UsageButton } from '../UsageButton';
import { DEMO } from '../../api';
import { SettingsButton } from '../../settings/Settings';
import { addToDraft, useDraft } from '../../update';
import { askedGuide, guideAt, guideOf, hasTask, openingView } from '../../guide';
import { GuideBar, GuideLink } from './GuideBar';
import { ruleIn, useRuleRequests } from '../../passage';
import { showsIdea } from './arriving';
import { DroppedStudies } from '../../markdown';
import { ShapeContext, type ShapeValue, type ShapeView, type Started } from './context';
import { draftId } from './IdeaChat';
import { CHAT, IdeasEdge, ideaColumns, ideasTrack, useIdeasWidth } from './ideaColumns';
import { kanbanColumns } from './Kanban';
import { ThisIdea } from './IdeaSide';
import { slideTo } from './slideTo';
import { WentToIdea } from '../../stack/CardStack';
import './shell.css';

export { ShapeContext, useShapeContext } from './context';

/** Whether For you is on a view: every one but Metrics. Over a phone's chat it's a circle above the message box (T1045). */
export const showsForYou = (view: ShapeView) => view !== 'metrics';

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

/** The idea a pick names: its own id, or the To do note it was picked up from (T858), so a note's chat stays on screen as
 *  the note becomes an idea. */
export const pickedIdea = (picked: string | null, ideas: Idea[] = []) => (picked ? ideas.find(i => i.id === picked) ?? ideas.find(i => i.note === picked) : undefined);

/** The least height Idea view's panes share (the brief: never under 480 px). */
export const PANE_MIN = 480;
/** Idea view's panes' height: the window less what is above the grid (the header, switch and paddings) and the
 *  page's bottom padding, never under PANE_MIN. `top`: the grid's top edge with the page scrolled to its start. */
export const paneHeight = (windowH: number, top: number, pad: number) => Math.max(PANE_MIN, Math.floor(windowH - top - pad));

/** A page of its own at the top (T871), beside Product's views: it has no switch, and the whole page wipes to and from it. */
export const wholePage = (v: ShapeView): v is 'knowledge' | 'metrics' => v === 'knowledge' || v === 'metrics';
/** The view Product was last on (Features, Project or In-market): where it goes back to from Knowledge or Metrics (T653). An
 *  address that opens on one of those goes back to Project, the board's own first view. */
export function useLastBoardView(view: ShapeView): BoardView {
  const last = useRef<BoardView>(wholePage(view) ? 'project' : view);
  if (!wholePage(view)) last.current = view;
  return last.current;
}
export type BoardView = Exclude<ShapeView, 'knowledge' | 'metrics'>;

/** The desktop bar's three (T653, T871): Product, lit while one of its views shows, back to the last of them; Knowledge and
 *  Metrics, each lit on its own. levain's quiet Tabs (T860): words alone, so they don't compete with Product's own switch. */
export function BarTabs({ view, last, setView }: { view: ShapeView; last: BoardView; setView: (v: ShapeView) => void }) {
  return (
    <div data-top-tabs="" className="flex shrink-0">
      <Tabs label="Views" variant="text" value={wholePage(view) ? view : 'product'} onChange={v => setView(v === 'product' ? last : v as ShapeView)}
        tabs={[{ value: 'product', label: PRODUCT }, { value: 'knowledge', label: VIEW_NAMES.knowledge }, { value: 'metrics', label: VIEW_NAMES.metrics }]} />
    </div>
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
  const [asked, goTo] = useState<ShapeView>(() => openingView(location.search, state));
  // T960: on Ideas because the project is empty, not by a press: the next one with work shows Build and Deploy again
  const [moved, setMoved] = useState(() => asked !== viewOf(location.search));
  const setView = (v: ShapeView) => { setMoved(false); goTo(v); };
  // In-market is on Ringmaster's own board alone (T820): on another project it is Project
  const view = asked === 'market' && !state.feedback ? 'project' : asked;
  // T960: a project with no task yet opens on Ideas, and Build and Deploy has no map until it has one
  const tasks = hasTask(state);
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
  const mapping = shown === 'project' && flow && tasks;
  // a wipe to or from Knowledge or Metrics is everything under the bar's; Idea <-> Project is the panes' alone. Held for the whole
  // wipe, so a wipe-out over the page isn't answered by a wipe-in over the panes
  const page = useRef(false);
  if (vw.phase === 'idle') page.current = false;
  else if (wholePage(shown) || wholePage(view)) page.current = true;
  // the idea picked: its row, the address's ?idea. None (T866): the chat is a new idea's, as it opens and as New asks
  const [picked, setPicked] = useState<string | null>(() => new URLSearchParams(location.search).get('idea') || null);
  // the phone's column in view, one for each view: Idea opens on Chat (D-T853phone), Project on Queued (D-T268start)
  const [ideaAt, setIdeaAt] = useState(CHAT), [projectAt, setProjectAt] = useState('Queued');
  const [menu, setMenu] = useState(false);
  // Knowledge's open document, and how far down it you were (T871)
  const [doc, setDoc] = useState<string | null>(() => ruleIn(location.search)?.doc ?? null), docAt = useRef(0);
  // a rule's link (T874), pressed on the board or opened as an address: the reader goes to it, once
  const [rule, setRule] = useState<string | null>(() => ruleIn(location.search)?.rule ?? null);
  useEffect(() => {
    const u = new URL(location.href);
    if (!ruleIn(u.search)) return;
    u.searchParams.delete('doc'); u.searchParams.delete('rule');
    history.replaceState(history.state, '', u);
  }, []);
  useRuleRequests(to => { if (to.doc !== doc) docAt.current = 0; setDoc(to.doc); setRule(to.rule); setView('knowledge'); });
  const openDoc = (slug: string | null) => { docAt.current = 0; setDoc(slug); setRule(null); };
  // the desktop's Features list: its width, the designer's (dragged or keyed on its edge), kept in this browser
  const [ideasW, setIdeasW] = useIdeasWidth();
  // the bar's usage ring and bell, rendered once and moved into the menu while it's open (T237: Spot, PhoneMenu.tsx)
  const usageSpot = useSpot(), bellSpot = useSpot();
  const fresh = !picked;
  const idea = pickedIdea(picked, state.ideas);
  const [about, setAbout] = useState(false), [newAsked, setNewAsked] = useState(0);
  const [started, setStarted] = useState<Started | null>(null);
  // another project's board, drawn by the same Shape: its own box, never the last one's idea (T866)
  const [project, setProject] = useState(state.project.name);
  if (project !== state.project.name) {
    setProject(state.project.name); setPicked(null); setIdeaAt(CHAT); setAbout(false); setNewAsked(0); setDoc(null); setRule(null);
    if (!tasks && asked === 'project') { goTo('idea'); setMoved(true); }
    else if (tasks && moved) { setMoved(false); if (asked === 'idea') goTo('project'); }
  }
  // the guide's bar over the header: what is pinned below it sits lower by its height (styles.css)
  const [guideH, setGuideH] = useState(0);
  useLayoutEffect(() => {
    const on = document.body?.style;
    if (!guideH || !on) return;
    on.setProperty('--rm-guide', `${guideH}px`); on.setProperty('--rm-top', `${guideH}px`);
    return () => { on.removeProperty('--rm-guide'); on.removeProperty('--rm-top'); };
  }, [guideH]);
  const bar = useRef<HTMLElement>(null), grid = useRef<HTMLElement>(null), panes = useRef<HTMLDivElement>(null), switchRow = useRef<HTMLDivElement>(null), said = useRef<HTMLDivElement>(null), hiding = useRef<HTMLDivElement>(null);
  // the phone: one keeper per view, so each view comes back on its column, each column at its place; Chat lands at its
  // end the first time (its newest message)
  const keepIdea = useColumnScroll(ideaAt, narrow && shown === 'idea', { end: [CHAT] });
  const keepProject = useColumnScroll(projectAt, narrow && shown === 'project', {});
  // T953: the phone's way to Chat: the column asked for, and the slide there followed until it arrives (slideTo.ts), each
  // time it is asked for, `ideaAt` saying Chat already or not
  const [slides, setSlides] = useState(0);
  const toChat = () => { setIdeaAt(CHAT); setSlides(n => n + 1); };
  const [went, setWent] = useState(0); // the presses that meant to go to an idea's chat: each closes For you's open stack
  useEffect(() => {
    const strip = slides && narrow && shown === 'idea' ? panes.current?.querySelector<HTMLElement>('[data-strip]') : null;
    if (strip) return slideTo(strip, CHAT, reduce ? 'auto' : 'smooth');
  }, [slides]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.title = viewTitle(heading, view); }, [heading, view]);
  // New was answered: coming back to Ideas later opens it without the focus
  useEffect(() => { if (view !== 'idea') setNewAsked(0); }, [view]);

  // Keep the panes above the floating controls as the header or window changes size. Behind the map they have no place to
  // measure (T848: a load starts there), so it waits until they show.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || narrow || mapping) return;
    const set = () => {
      const css = getComputedStyle(el), of = (side: string) => parseFloat(side) || 0;
      // (Ideas counts the space over its panes too, so the page has nothing to scroll: a scrollbar there moved the + and the
      // approvals 8 px from where Build and Deploy has them, T1055)
      const pad = of(css.paddingBottom) + (shown === 'idea' ? of(css.paddingTop) : 0);
      el.style.setProperty('--rm-pane-h', `${paneHeight(window.innerHeight, el.getBoundingClientRect().top + window.scrollY, pad)}px`);
    };
    set();
    const seen = new ResizeObserver(set);
    // (on Ideas a line over the panes too, the network's or what the PM has hidden: it pushes them down, and they end where
    // they did, T1055. The guide's bar says its own height, and the header's is fixed)
    for (const { current } of [switchRow, ...(shown === 'idea' ? [said, hiding] : [])]) if (current) seen.observe(current);
    window.addEventListener('resize', set);
    return () => { seen.disconnect(); window.removeEventListener('resize', set); };
  }, [narrow, shown, mapping, guideH]);

  // the first-feature guide (T960): kept as it starts by itself, so it is still there once the task is
  const [guideRaw, keepGuide] = useDraft(state.project.name, 'guide');
  const guide = guideOf(guideRaw, state), step = guide && guideAt(guide, state);
  useEffect(() => { if (guide && !guideRaw) keepGuide(JSON.stringify(guide)); }, [state.project.name, !!guide, guideRaw]); // eslint-disable-line react-hooks/exhaustive-deps
  const [addAsked, setAddAsked] = useState(0);
  const chatSeen = shown === 'idea' && (!narrow || ideaAt === CHAT);

  const value: ShapeValue = {
    guideAdd: step?.step === 1, addAsked,
    state, m, idea, ...(picked ? { picked } : {}), view, setView, fresh, chatSeen, about, setAbout, newAsked,
    started: started?.project === state.project.name ? started : null, setStarted,
    // another idea's chat is another column's worth: it lands at its end, not at the last one's place
    pickIdea: (id, going) => {
      if (id !== idea?.id) { keepIdea.forget(CHAT); if (narrow) setAbout(false); } // beside the chat it stays, and follows the pick
      setStarted(s => (s?.failed ? s : null)); // words the network lost wait for the box
      setPicked(id); setView('idea'); toChat();
      if (going) setWent(n => n + 1);
    },
    newIdea: text => {
      // a study's New brainstorm (T541): its line added to New's draft, which the chat reads as it opens
      if (text) addToDraft(state.project.name, draftId(), text);
      keepIdea.forget(CHAT); setPicked(null); setAbout(false); setNewAsked(n => n + 1); setView('idea'); toChat();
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

  // an answer's Drop option pressed in For you (T1028): its idea's chat asks
  const pickNow = useRef(value.pickIdea);
  pickNow.current = value.pickIdea;
  useEffect(() => showsIdea(id => pickNow.current(id, true)), []);

  // the Ideas pane's head: its glyph, its name and New; the counts are its groups' (the phone's pill keeps Active's)
  const [listCol, chatCol] = ideaColumns(state, idea);
  const ideasPane = { ...listCol, hideCount: true, action: <Button size="sm" variant="outline" data-new-idea onClick={() => value.newIdea()}>New</Button> };
  const kanban = kanbanColumns(state);
  const stripCols = shown === 'project' ? kanban : [ideasPane, chatCol];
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
  // below the header, not pinned. Not on Knowledge or Metrics (T653): the way back is Product, the bar's tab or the menu's row.
  // On Build and Deploy, Kanban | Flow at the row's right end (T845)
  const marketTab = state.feedback ? [{ value: 'market', label: <MarketTab held={state.feedback.held} fresh={state.feedback.new} icon={narrow} lit={view === 'market'} /> }] : [];
  const viewSwitch = (
    <div ref={switchRow} data-view-switch="" className={narrow ? 'rm-switch sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-[26] flex items-center bg-[var(--color-surface-canvas)] px-sm' : 'flex items-center px-lg pt-md'}>
      <Tabs label="View" size="compact" value={wholePage(view) ? '' : view} onChange={v => setView(v as ShapeView)}
        tabs={[{ value: 'idea', label: VIEW_NAMES.idea }, { value: 'project', label: VIEW_NAMES.project }, ...marketTab]} />
      {shown === 'project' && tasks && <FlowTabs flow={mapping} onToggle={toggleFlow} />}
      {shown === 'idea' && !guide && <GuideLink onStart={() => keepGuide(JSON.stringify(askedGuide(state)))} />}
    </div>
  );
  const flowMap = shown === 'project' && tasks &&
    <Flow key={state.project.name} state={state} phone={narrow} visible={mapping} pm={pmStop} />;
  const contentIn = motionFor('contentIn', reduce);

  return (
    <ShapeContext.Provider value={value}>
    <DroppedStudies.Provider value={state}>
      {/* the phone: no text selection (iOS selects the nearest text when a hold misses), no callout; a chat's words turn
          it back on (T628, QuestionThread's TEXT) */}
      <div className={'flex min-h-[100dvh] flex-col' + (narrow ? ' select-none' : '')} style={narrow ? { WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } : undefined}
        data-shape="" data-view={shown} data-want={view}>
        {guide && step && !wholePage(view) && (
          <GuideBar at={step} first={guide.first} narrow={narrow} onHeight={setGuideH} onClose={() => keepGuide('closed')} onAdd={() => setAddAsked(n => n + 1)}
            onChat={step.feature && !(chatSeen && idea?.id === step.feature) ? () => value.pickIdea(step.feature!) : undefined} />
        )}
        {narrow ? (
          <>
            <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[var(--rm-top)] bg-[var(--color-surface-canvas)]" />
            {/* the phone's bar: menu, the project, the usage ring and the bell. No view switch in it
                (the designer, 2026-12-06): it is above the pills. Product, Knowledge and Metrics are rows in the menu */}
            <header ref={bar} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">
              <div className="flex h-[var(--rm-bar)] items-center gap-2xs px-sm">
                <PhoneBrand picker={picker} menuOpen={menu} onMenu={() => setMenu(o => !o)} />
                <span className="ml-auto inline-flex items-center gap-2xs"><Spot el={usageSpot} on={!menu} /><Spot el={bellSpot} on={!menu} /></span>
                {usageSpot && createPortal(<UsageButton />, usageSpot)}
                {bellSpot && createPortal(bell, bellSpot)}
              </div>
              <PhoneMenu open={menu} onClose={() => setMenu(false)} under={bar} release={state.release} projects={state.projects} current={heading}
                usage={<Spot el={usageSpot} />} bell={<Spot el={bellSpot} />} themeButton={themeButton}
                onBoard={() => { setView(last); setMenu(false); }} onMarket={state.feedback && (() => { setView('market'); setMenu(false); })}
                onKnowledge={() => { setView('knowledge'); setMenu(false); }} onMetrics={() => { setView('metrics'); setMenu(false); }} />
            </header>
          </>
        ) : (
          <header ref={bar} className="sticky top-[var(--rm-guide,0px)] z-30 flex h-[var(--rm-bar)] shrink-0 items-center gap-lg border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-canvas)] px-md">
            {brand}
            <BarTabs view={view} last={last} setView={setView} />
            <nav aria-label="Environments" className="ml-auto flex items-center gap-md">
              {state.environments.map(e => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="text-[12px]! leading-[20px]! text-[var(--color-text-faint)] hover:text-[var(--color-text-default)]">{e.name}</a>)}
            </nav>
            <span className="flex items-center gap-xs"><UsageButton />{bell}{themeButton}{!DEMO && <SettingsButton />}</span>
          </header>
        )}
        <ProjectWipe phase={wipe.phase} ended={wipe.ended} bar={() => bar.current} className="flex flex-1 flex-col">
          <div ref={said}>{notices}</div>
          <ProjectWipe phase={page.current ? vw.phase : 'idle'} ended={vw.ended} bar={() => bar.current} className="flex flex-1 flex-col">
            {shown === 'metrics' ? (
              <main className={narrow ? 'fab-room px-sm pb-lg pt-xs' : 'px-lg py-md'}><div className="mx-auto max-w-5xl">{metrics}</div></main>
            ) : shown === 'knowledge' ? (
              <main ref={grid} className={'fab-room pb-lg ' + (narrow ? 'px-sm pt-xs' : 'rm-shell px-lg pt-md')} data-shell={shown}>
                <Guard where={VIEW_NAMES.knowledge} reset={state}><Knowledge key={state.project.name} project={state.project.name} phone={narrow} doc={doc} onDoc={openDoc} at={docAt} rule={rule} onRule={() => setRule(null)}
                  sending={{ state, send: m.sendFromRule, see: s => (s.kind === 'ask' ? openers.thread(s.id) : s.kind === 'idea' ? value.pickIdea(s.id) : value.open({ kind: 'card', id: s.id }, true)) }} /></Guard>
              </main>
            ) : (
              <>
                <div ref={hiding}>{hidden}</div>
                {!narrow && viewSwitch}
                {!narrow && flowMap}
                {narrow ? (
                  <>
                    {viewSwitch}
                    {flowMap}
                    {/* the wipe's part: the strip, its pills with it (Idea's two, Project's four). The strip is
                        the view's own (keyed): it arrives on the view's column, the page where that column was */}
                    <ProjectWipe phase={page.current ? 'idle' : vw.phase} ended={vw.ended} area={stripBox} className="flex flex-1 flex-col">
                      <div ref={panes} hidden={mapping} className="flex flex-1 flex-col">
                        {market ? <div className="fab-room relative px-sm pb-lg pt-xs">{market}</div> : <ColumnStrip key={shown} label="Columns" className="flex flex-1 flex-col" current={at} onCurrentChange={setAt}
                          pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar)+var(--rm-switch))] z-20 border-b border-[var(--color-border-subtle)] px-sm pb-sm pt-[10px]"
                          columns={stripCols.map(({ body, ...c }) => ({
                            // Idea's two are by name (T866), a new idea's chat with nothing to count
                            key: c.title, ...pill(c), ...(shown === 'idea' && { label: <span className="inline-flex items-baseline gap-2xs"><span className="inline-flex self-center"><ColumnGlyph status={c.glyph} title={c.title} /></span>{c.title}</span> }), ...(c.title === CHAT && !idea && { count: undefined }),
                            content: <div ref={keep(c.title)}><div className="fab-room relative px-sm pt-sm pb-lg">{column({ body, ...c })}</div></div>,
                          }))} />}
                      </div>
                    </ProjectWipe>
                    {shown === 'idea' && <ThisIdea />}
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
                          {/* the chat, and "This idea" beside it while it is open (over the page under 1024 px: levain's SidePanel) */}
                          <div className="rm-chat-row">
                            {/* another idea picked: its chat swaps in with levain's contentIn, as the Ideas rail's contents
                                do; none on the wipe-in (the panes are first drawn under its mask) */}
                            <AnimatePresence initial={false}>
                              <motion.div key={'chat ' + (idea?.id ?? '')} className="rm-pane min-w-0 flex-1" data-pane="chat" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={contentIn}>{column(chatCol)}</motion.div>
                            </AnimatePresence>
                            <ThisIdea />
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
        <WentToIdea.Provider value={went}>{showsForYou(shown) && stack}</WentToIdea.Provider>
        {overlays}
      </div>
    </DroppedStudies.Provider>
    </ShapeContext.Provider>
  );
}
