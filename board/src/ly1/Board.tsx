// The board (specs/BOARD.md, D233–D242). One 52 px bar (44 until T77): the mark, the project, Work board / Releases, quiet
// environment links, the notifications bell (its notices' cards), the theme. The project's name is the switcher (Switcher.tsx)
// when more than one project is registered. What's wrong (or that it's a preview) is a card in the bell's popover
// (T75; no bar under the header). Then the designer's work, a CardStack (Decide, Look, Run, alarms; nothing in it drags),
// above the kanban's three columns: To do, Queued, In progress. A card drags To do ↔ Queued and reorders within
// each; a tap opens any card in its dialog. The page scrolls as one. The phone: the bar, the stack as a pile, and
// pills with counts over one full-width column at a time; nothing drags there (T118): the cards' buttons move them. All actions go through the board's model
// (core/board/actions.mjs).
import { motion as motionFor } from '@levain/tokens';
import { StripDebug } from './StripDebug';
import { pageTitle, TAB_NAMES } from './pageTitle';
import { useColumnScroll } from './columnScroll';
import { Button, ColumnStrip, CountBadge, formatSpan, morphId, RelativeTime, SortableGroup, SortableList, StatusCardDialog } from '@levain/ui-react';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { Clock, Moon, Sun } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { BoardAction, BoardQuestion, BoardState, Live, Releases, Study, Todo, WorkerHarness } from '../../../core/types';
import { DEMO, pastCards, type Board as BoardApi } from '../api';
import { reloadIfReady } from '../update';
import { useOpenRequests } from '../notifications';
import { Completed, type CompletedChat } from '../Completed';
import { Metrics } from '../metrics/Metrics';
import { GoneNote, type Slot } from '../items';
import { held as heldOpen, ideaGone, ticketGone } from '../gone';
import { tag, useBoardModel } from '../model';
import { afterOf, waitingFor } from './waitingFor';
import type { Run } from '../../../core/types';
import { DEBUG, DebugOverlay, debugLog } from '../phone/Debug';
import { CardStack } from '../stack/CardStack';
import { slotIds, useViewed } from '../viewed';
import { olderThan, secondsSince } from '../time';
import './board.css';
import { PM_WATCH, WatchPanel } from './WatchPanel';
import { AskLine, askFolded, AgentDetails, AgentFace, agentOf, agentStatus, agentWord, AlarmFace, WaitBox, AnswerFace, Logo, NoteFace, QuestionFace, StudyCard, questionLate, type StudyMake, type StudyOutcome, rank, SlotFace, AloneCard, TheirFace, TicketFace, ticketNumber, type Agent } from './faces';
import { BrainstormIcon, StatusIcon, StatusLabel, StudiesIcon, type Status } from './status';
import { Chevron, Collapse, Column, gridColumns, IdeasRail, overQueued, QueuedSections, WorkBox, pill, useCollapsed, useRailOpen, type ColumnSpec } from './columns';
import { Switcher } from './Switcher';
import { ProjectWipe, useProjectWipe } from './ProjectWipe';
import { PhoneBrand, PhoneMenu, Spot, useSpot } from './PhoneMenu';
import { ConnectionNotices, useOffline } from './Offline';
import { PoolSettings } from './PoolSettings';
import { NotifyBell, type NoticeCard } from './NotifyBell';
import { UsageButton } from './UsageButton';
import { noticesFor } from '../notices';
import { fits, IdeaActions, Thumbs, TodoFields } from './TodoDialog';
import { DialogBody } from '../dialog';
import { BrainstormMakes, FromQuestion, PickMark, QuestionActions } from './QuestionActions';
import { CardChat, type CardAct, type ChatBrief, type Filed } from './CardChat';
import { QuestionThread } from './QuestionThread';
import { lastOf } from '../apply.mjs';
import { PmStrip } from './PmLog';
import { RestartConfirm } from './RestartPm';
import { PmContextBar } from './context';
import { SilenceActions } from './SilenceActions';
import { pmOf } from '../vitals';
import { Wordmark } from './Wordmark';
import { AddMenu, studyText, type Preset } from './AddMenu';
import { useDraft } from '../update';
import { Guard, maybeThrow } from '../boundary';

const narrowQuery = () => window.matchMedia('(max-width: 767px)');
/** The next release at a glance, beside Releases (T34): the unreleased lines and the kind D278 gives them, both from
 *  core/release.mjs's state, as Upcoming and the release warning read it. Nothing when none is unreleased. */
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export function releaseTitle(r: Releases): string {
  const n = (k: string) => r.lines.filter(l => l.kind === k).length;
  const parts = [plural(n('breaking'), 'breaking change'), plural(n('feature'), 'feature'), plural(n('fix'), 'fix', 'fixes')].filter((_, i) => [n('breaking'), n('feature'), n('fix')][i]);
  return `${r.count} unreleased: ${parts.join(', ')}; the next release is a ${r.nextKind} (${r.next})`;
}
/** The board's views (T182: Metrics beside Releases): the header's tabs, the phone's menu rows; `?tab=done|metrics` opens one. */
type Tab = 'work' | 'done' | 'metrics';
const tabOf = (v: string | null): Tab => (v === 'done' || v === 'metrics' ? v : 'work');
/** The Releases button's accessible name: its label, then what the count and pill say (they are aria-hidden). */
const completedName = (r?: Releases) => (r && r.count > 0 ? 'Releases, ' + releaseTitle(r) : undefined);
function NextRelease({ releases }: { releases?: Releases }) {
  if (!releases || releases.count < 1) return null;
  return (
    <span data-next-release title={releaseTitle(releases)} aria-hidden="true" className="next-release">
      {/* levain's filled badge at the board's 16 px (T66): its size by className (levain's filled is 20 px; GAPS.md) */}
      <CountBadge count={releases.count} variant="filled" className="count h-4 min-w-4 px-1 leading-4" />
      <span className="kind">{releases.nextKind}</span>
    </span>
  );
}

/** What the served page was built from (T168): sync writes page.json into the page as it lands; read once, as the page
 *  shown is the one loaded (a new one reloads). Null for a page from before T168, or a demo or preview without one
 *  (beside its index.html there). */
function usePageBuilt() {
  const [built, setBuilt] = useState<{ commit: string; builtAt: string } | null>(null);
  useEffect(() => {
    let stop = false;
    fetch(DEMO ? 'page.json' : '/page.json', { cache: 'no-store' }).then(r => r.json()).then((v: { commit?: unknown; builtAt?: unknown }) => {
      if (!stop && typeof v?.commit === 'string' && typeof v.builtAt === 'string') setBuilt({ commit: v.commit, builtAt: v.builtAt });
    }).catch(() => {});
    return () => { stop = true; };
  }, []);
  return built;
}

export function useNarrow(force = false) {
  const [narrow, setNarrow] = useState(() => force || narrowQuery().matches);
  useEffect(() => {
    const q = narrowQuery(), on = () => setNarrow(force || q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [force]);
  return narrow;
}

export interface BoardProps {
  board: BoardApi; state: BoardState; live: Live | null
  dark: boolean; onTheme: () => void
  /** a newer harness is out (the page reloads once quiet) */
  updated: boolean
  /** the preview's readout: the theme painted, the mode, the page colour */
  readout?: string
}

export function Ly1Board({ board, state: liveState, live, dark, onTheme, updated, readout }: BoardProps) {
  // T260: a switch wipes the board under the bar away and the new one in (ProjectWipe.tsx); the board shown is held by
  // it, the old project's until the new one wipes in. The bar's name is the project being switched to from the pick
  const wipe = useProjectWipe(liveState, board.switching);
  const state = wipe.shown;
  const heading = board.switching || liveState.project.name;
  const pageBuilt = usePageBuilt();
  const reduce = useReducedMotion();
  const narrow = useNarrow();
  const bar = useRef<HTMLElement>(null);
  const m = useBoardModel(board, state, live);
  // the header's Reload found the new page not there yet (T62): the note stays and says so
  const [notYet, setNotYet] = useState(false);
  const [tab, setTab] = useState<Tab>(() => tabOf(new URLSearchParams(location.search).get('tab')));
  const shift = motionFor('shift', reduce);
  // T301: the browser tab's title follows the project and the open tab (laptop and phone share this state)
  useEffect(() => { document.title = pageTitle(heading, tab); }, [heading, tab]);
  // T62: a part that throws shows a line with Reload in its place; the rest of the board stays (boundary.tsx)
  const g = (where: string, node: ReactNode, float = false) => <Guard where={where} reset={state} float={float}>{node}</Guard>;

  /* ----- To do: the notes ----- */
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [shownNote, setShownNote] = useState<Todo | null>(null);
  const note = m.todo.find(t => t.id === openNote) ?? null;
  if (note && note !== shownNote) setShownNote(note);
  // T292: an idea queued, started or taken off while open stays, saying where it went; what's typed then isn't saved
  const noteHeld = heldOpen(openNote, note, shownNote, t => t.id);
  // a note and its dialog share a layoutId; the Queued card a note becomes takes it too (the same T#)
  const noteMorph = (id: string) => morphId('note-' + id);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<string[]>([]);
  const [noteBusy, setNoteBusy] = useState(false);
  useEffect(() => { if (note) { setDraft(note.text); setDraftImages(note.images ?? []); } }, [openNote]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNote = () => {
    if (noteHeld.gone) return;
    const t = shownNote, text = draft.trim(), images = draftImages;
    const same = images.join('\n') === (t?.images ?? []).join('\n');
    if (t?.id && text && fits(text) && (text !== t.text || !same)) {
      return board.act({ kind: 'edit', id: t.id, text, images }, s => ({ ...s, todo: s.todo.map(x => (x.id === t.id ? { ...x, text, images } : x)) }));
    }
  };
  const closeNote = () => { void saveNote(); setOpenNote(null); };
  // the edit lands first, so a Queue or Start carries what the dialog shows (its images too) to the bell
  const noteAct = (fn: () => void) => { const saved = saveNote(); setOpenNote(null); if (saved) void saved.then(fn); else fn(); };

  /* ----- cards: the faces live in faces.tsx (one place, so a new card design swaps in whole) ----- */
  // a note is a card a tap opens (its dialog: the text, editable; Queue, Start, Drop); a Queued line is a plain card
  const noteCard = (t: Todo, i: number) => (
    <TapCard id={t.id!} i={i} morph={noteMorph(t.id!)} open={openNote === t.id} onOpen={() => setOpenNote(t.id!)} label={`${t.id}: ${t.text}`}>
      <NoteFace t={t} onQueue={() => void m.queue(t.id!, null)} assessment={m.assessmentOf(t.id!)} onAssessed={id => openQuestion(id)} />
    </TapCard>
  );
  // the card in the hand (levain draws it in a portal on the body): the plain face, with no layoutId and no arrival,
  // so it lifts from where it was instead of morphing or rising in
  const held = (face: ReactNode) => <div className="card" data-held style={{ animation: 'none' }}>{face}</div>;
  // a column's cards: levain's SortableList on desktop (drag, its grip on a touch screen, keyboard moves); on the phone
  // a plain list (T118): nothing lifts or drags there, and a long press or a swipe only scrolls or pages; the cards'
  // taps and buttons (Queue, Start, Drop…) are the way to move them
  const cards = (id: string, order: number, label: string, items: Todo[], face: (t: Todo) => ReactNode, card: (t: Todo) => ReactNode, className: string, empty?: ReactNode) => narrow
    ? <PlainList label={label} items={items} card={card} className={className} empty={empty} />
    : <SortableList id={id} order={order} label={label} items={items} getKey={t => t.id!} renderItem={(t, s) => s.lifted ? held(face(t)) : card(t)} className={className} empty={empty} />;
  // a Queued line opens in a plain dialog: its text, and Back to Ideas (so nothing depends on a drag)
  const [openTicket, setOpenTicket] = useState<string | null>(null);
  const [shownTicket, setShownTicket] = useState<Todo | null>(null);
  const ticketOpen = m.queued.find(t => t.id === openTicket) ?? null;
  if (ticketOpen && ticketOpen !== shownTicket) setShownTicket(ticketOpen);
  // T292: one taken, moved back to Ideas or taken off while open stays, saying where it went
  const ticketHeld = heldOpen(openTicket, ticketOpen, shownTicket, t => t.id);
  // a Queued card planned into a release shows its version (T44)
  const target = (id?: string) => (id ? state.releases?.targets[id] : undefined);
  // a held card's "Waiting for" chips (T116): each card's state, and its opener while it's on the board: a queued one
  // opens its dialog, a started or carried one its member's card
  const waits = (t: Todo) => { const after = afterOf(t.hold); return after.length ? waitingFor(after, state) : undefined; };
  const openCard = (id: string) => {
    if (m.queued.some(t => t.id === id)) return () => setOpenTicket(id);
    const who = state.progress?.stages?.[id]?.who;
    return who && m.working.some(p => tag(p) === who) ? () => setOpenAgent(who) : undefined;
  };
  // a card's category label (T213): the categories, each card's (a queued card's own, a started one's from `of`), and its
  // change from the label's menu; none on a server before it
  const cats = state.categories;
  const pickCategory = (id: string) => (category: string) => void board.act({ kind: 'category', id, category }, s => ({
    ...s, next: s.next.map(x => (x.id === id ? { ...x, category } : x)), ...(s.categories ? { categories: { ...s.categories, of: { ...s.categories.of, [id]: category } } } : {}),
  }));
  // only an open taken card's category changes (the server refuses the rest): a merged card, or one assigned by hand
  // with no taken.json entry, gets a plain label, and none when it has none
  const categoryOf = (id?: string) => (!cats || !id ? undefined
    : !(cats.open ?? []).includes(id) || state.progress?.stages?.[id]?.stage === 'merged' ? (cats.of[id] ? { value: cats.of[id], list: cats.list } : undefined)
    : { value: cats.of[id], list: cats.list, onPick: pickCategory(id) });
  const ticket = (t: Todo, i: number) => (
    <TapCard id={t.id!} i={i} open={false} onOpen={() => setOpenTicket(t.id!)} label={`${t.id}: ${t.text}`}><TicketFace t={t} stage={state.progress?.stages?.[t.id!]} version={target(t.id)} waits={waits(t)} onOpenCard={openCard} category={cats && t.id ? { list: cats.list, onPick: pickCategory(t.id) } : undefined} /></TapCard>
  );
  // In progress: exceptions first (waiting on you, blocked, silent), then the PM's order; a tap opens the agent's dialog.
  // The members only: the PM is the strip above them (T137), its dialog opened from the strip's head
  const agents = m.working.filter(p => tag(p) !== 'PM').map(p => agentOf(p, state, live)).map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map(x => x.a);
  const pmPerson = state.work.people.find(p => tag(p) === 'PM');
  const pmAgent = pmPerson ? agentOf(pmPerson, state, live) : null;
  const dialogAgents = pmAgent ? [...agents, pmAgent] : agents;
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  // Watch (T289): the hidden member whose screen is open, if any
  const [watching, setWatching] = useState<string | null>(null);
  // the dialog keeps the last agent it showed while it closes (by name: agentOf makes a new object every render)
  const [shownWho, setShownWho] = useState<string | null>(null);
  if (openAgent && openAgent !== shownWho) setShownWho(openAgent);
  const agentOpen = dialogAgents.find(a => a.who === openAgent) ?? null;
  // T292: a member that leaves In progress while its dialog is open: the dialog keeps its last details and says so
  const lastAgent = useRef<Agent | null>(null);
  if (agentOpen) lastAgent.current = agentOpen;
  const shownAgent: Agent | null = dialogAgents.find(a => a.who === shownWho) ?? (lastAgent.current?.who === shownWho ? lastAgent.current : null);
  const agentHeld = heldOpen(openAgent, agentOpen, shownAgent, a => a.who);
  const waitingCount = agents.filter(a => a.waiting).length, blockedCount = agents.filter(a => a.blocked).length;

  /* ----- the designer's stack (D240): their work, Decide, Look, Run and the watchdog's alarms ----- */
  type Work = { key: string; it?: Slot; alarm?: Run; answer?: BoardQuestion };
  // the PM's context warning (T47) shows the context as a bar: the live reading when there is one, else the one it was raised at
  const pm = pmOf(state, live);
  const contextOf = (r: Run) => (r.id === 'W-pm-context' ? pm?.tokens ?? r.context ?? null : null);
  // an alarm opens in its own plain dialog (D239: a tap on any card opens it); it keeps the last one shown while it closes
  const [openAlarm, setOpenAlarm] = useState<string | null>(null);
  // Restart anyway from the stuck-PM alarm (T172): its confirmation open, and a refusal said in the dialog
  const [forcing, setForcing] = useState(false);
  const [forceRefused, setForceRefused] = useState('');
  const [shownAlarmKey, setShownAlarmKey] = useState<string | null>(null);
  if (openAlarm && openAlarm !== shownAlarmKey) setShownAlarmKey(openAlarm);
  // an answer to the designer's question (T49) opens in its own dialog: the question, the answer, Done
  const [openAnswer, setOpenAnswer] = useState<string | null>(null);
  const [shownAnswerId, setShownAnswerId] = useState<string | null>(null);
  if (openAnswer && openAnswer !== shownAnswerId) setShownAnswerId(openAnswer);
  const work: Work[] = [
    ...(state.watch?.runs ?? []).map(r => ({ key: 'alarm-' + r.id, alarm: r })),
    ...m.slots.map(it => ({ key: it.id, it })),
    // answers last: nothing waits on them, and what blocks work keeps the front
    ...m.answered.map(q => ({ key: 'answer-' + q.id, answer: q })),
  ];
  // a notification's tap (T59): the item it names opens once it is on the board (another project's loads first)
  const [asked, setAsked] = useState<string | null>(null);
  useOpenRequests(setAsked);
  useEffect(() => {
    if (!asked) return;
    if (agents.some(a => a.who === asked)) { setAsked(null); setTab('work'); setOpenAgent(asked); return; }
    const w = work.find(w => w.alarm?.id === asked || w.it?.id === asked || (w.it?.kind === 'pair' && w.it.decide.id === asked));
    if (!w) return;
    setAsked(null);
    setTab('work');
    if (w.alarm) setOpenAlarm(w.key); else m.setOpen(w.key);
  });
  // every stack card is one compact size (D241), so the piles read evenly; a tap opens the rest in its dialog
  const workCard = (w: Work) => (w.it ? <SlotFace s={w.it} /> : w.answer ? <AnswerFace q={w.answer} /> : (
    <div className="card compact" style={{ animation: 'none' }}><AlarmFace r={w.alarm!} context={contextOf(w.alarm!)} /></div>
  ));
  const blocksWork = m.items.some(it => it.kind === 'decide' && !!it.d.blocks) || (state.watch?.runs?.length ?? 0) > 0;
  // the stack's head carries its glyph: the dot ring, amber when an item in it blocks running work
  const stackIcon = <StatusIcon status={m.items.some(it => it.kind === 'decide' && !!it.d.blocks) ? 'stack-blocks' : 'stack'} decorative />;
  const stackEmpty = (
    <div className="card compact stack-empty" data-empty-stack>No tasks for you right now</div>
  );
  const stale = !state.work.updated || olderThan(state.work.updated, 0.25);
  // the bar is gone (T75), and the header's "updated … ago" with its dot (D-T75completed): what's wrong is a card in the
  // bell's popover (NotifyBell.tsx, notices.ts), the bell in the header beside the theme on every tab and the phone's
  // header. Builds running makes none (a quiet line in In progress). The new version's card keeps its Reload
  // offline (T173): the socket down 3 s or more; a blip says nothing, here or in the bell
  const offline = useOffline(board.connected);
  const notices: NoticeCard[] = noticesFor({
    demo: DEMO, updated, stale: stale && { at: state.work.updated, ago: formatSpan(secondsSince(state.work.updated)) }, sync: state.sync,
    connected: !offline, error: board.error, doorbell: state.doorbell,
  }).map(n => (n.key !== 'updated' ? n : { ...n, action: (
    <> <button type="button" onClick={() => void reloadIfReady().then(ok => setNotYet(!ok))} className="underline underline-offset-2">Reload</button> (what you've typed is kept){notYet && <span data-not-yet> The new page isn't ready yet; try again in a moment.</span>}</>
  ) }));
  // the theme readout is a debugging aid: ?debug only, at the foot of the bell's popover
  const readoutLine = readout && DEBUG && <p aria-live="polite" className="type-caption m-0 tabular-nums text-[var(--color-text-faint)]">{readout}</p>;
  // the bell's foot names the release the harness includes (T108, the designer: "v0.3.0", not the hash), on the desktop
  // and the phone; nothing when no tag is behind it
  const release = state.release && <p data-release className="type-caption m-0 tabular-nums text-[var(--color-text-faint)]">{state.release}</p>;
  // and under it, the commit this page was built from and when, in the designer's own time (T168: which page is served)
  const pageLine = pageBuilt && (
    <p data-page-built className="type-caption m-0 tabular-nums text-[var(--color-text-faint)]">
      Page {pageBuilt.commit.slice(0, 7)} · built {new Date(pageBuilt.builtAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
    </p>
  );
  const bell = <NotifyBell project={state.project.name} notices={notices} foot={<>{release}{pageLine}{readoutLine}</>} />;
  const workOpen = openAlarm ?? (openAnswer ? 'answer-' + openAnswer : null) ?? m.open;
  // viewed (T252): a Your work card face up a second, or open in its dialog, is told to the server (by its queue ids),
  // so the switcher's blue mark on another board skips it. Alarms and answers aren't counted there, so aren't told
  const [faceUp, setFaceUp] = useState<string[]>([]);
  useViewed(workOpen ? [...faceUp, workOpen] : faceUp, k => {
    const it = m.slots.find(x => x.id === k);
    if (it) { debugLog(`${k} viewed`); board.view(slotIds(it)); }
  }, state.project.name);
  const stack = (
    <CardStack label="Your work" icon={stackIcon} variant={narrow ? 'pile' : 'row'} items={work} getKey={w => w.key} renderItem={workCard}
      openKey={workOpen} layoutId={k => morphId(k)}
      onOpen={k => { if (k.startsWith('alarm-')) setOpenAlarm(k); else if (k.startsWith('answer-')) setOpenAnswer(k.slice(7)); else m.setOpen(k); }}
      cardWidth={340} onEvent={debugLog} empty={stackEmpty} onShown={setFaceUp} />
  );
  // nothing for the designer: a box the size of one stack card, dashed like To do's ring (D250), in the stack's place
  const hidden = state.queue.hidden && Object.keys(state.queue.hidden).length > 0 && (
    <p className="type-caption text-[var(--color-text-faint)]">Hidden until the PM checks them: {Object.entries(state.queue.hidden).map(([id, why]) => `${id} (${why})`).join('; ')}</p>
  );

  /* ----- the kanban: To do, Queued, In progress ----- */
  // Questions (T49): under Ideas, in its container, a head of its own with a chevron, as Ideas' is (T136); then New
  // question and the questions, oldest first. An answered one opens its answer; a waiting one has nothing more to show
  // an Ideas card in the hand over Queued (T134): levain's group tells where the pointer is (onDragMove); the card was
  // pressed in Ideas' list (its height kept for the drop box); off when it settles or the drag is off
  const [overQ, setOverQ] = useState(false);
  const [dropHeight, setDropHeight] = useState<number>();
  const queuedRef = useRef<HTMLDivElement>(null);
  const fromIdeas = useRef(false);
  const pressed = (e: React.PointerEvent) => {
    const item = (e.target as Element).closest(`[role="list"][aria-label="${LATER}"] > [role="listitem"]`);
    fromIdeas.current = !!item;
    if (item) setDropHeight(item.getBoundingClientRect().height);
  };
  const dragAt = (x: number, y: number) => {
    if (!fromIdeas.current) return;
    const ideas = document.querySelector(`[role="list"][aria-label="${LATER}"]`);
    setOverQ(was => overQueued(was, x, y, queuedRef.current?.closest('section')?.getBoundingClientRect() ?? null, ideas?.getBoundingClientRect() ?? null));
  };
  const dragChange = (on: boolean) => { if (!on) { fromIdeas.current = false; setOverQ(false); } };
  const lateCount = m.questions.filter(questionLate).length;
  const [showArchive, setShowArchive] = useState(false);
  // each head's chevron collapses its cards, the head and its count kept (T136): the viewer's own, open to start with
  // Later (T406 step 3): Ideas' cards under their screen name, folded to start with (the stored key stays `ideas`)
  const [laterShut, toggleLater] = useCollapsed('ideas', true);
  const [questionsShut, toggleQuestions] = useCollapsed('questions');
  // on a computer, Ideas (its questions too) folds into a rail at the kanban's left, closed to start with (T268)
  const [railOpen, toggleRail] = useRailOpen();
  const [brainstormsShut, toggleBrainstorms] = useCollapsed('brainstorms');
  const [showBrainstormArchive, setShowBrainstormArchive] = useState(false);
  const [studiesShut, toggleStudies] = useCollapsed('studies');
  // Questions and Brainstorms (T339): one shape, each list its own head, cards and archive link
  // Ask (T406 step 3) is Questions' list under a new name, its box (`top`) above the threads and a read one (`fold`) one line
  const threadList = ({ name, key, icon, items, archived: away, late, shut, toggle, showAway, setShowAway, top, fold }: {
    name: 'Ask' | 'Brainstorms'; key: string; icon: ReactNode; items: BoardQuestion[]; archived: BoardQuestion[]; late: number
    shut: boolean; toggle: () => void; showAway: boolean; setShowAway: (f: (v: boolean) => boolean) => void
    top?: ReactNode; fold?: (q: BoardQuestion) => boolean
  }) => (
    // spaced as the column is (D336): above the head, a column's end and top padding (as if a box ended and the next
    // began); from the head to the first card, the column's own room; below the last card, the column's end padding
    <section aria-label={name} data-questions={key === 'questions' || undefined} data-brainstorms={key === 'brainstorms' || undefined} className="pt-[calc(var(--spacing-xs)+var(--spacing-2xs))]">
      <header className="col-head flex h-8 shrink-0 items-center!" data-questions-head={key === 'questions' || undefined} data-brainstorms-head={key === 'brainstorms' || undefined}>
        {icon}
        <h2 className="m-0 font-medium">{name}</h2>
        <CountBadge count={items.length} className={'count' + (late > 0 ? ' you' : '')} />
        <span className="ml-auto"><Chevron name={name} collapsed={shut} onToggle={toggle} controls={`${key}-cards`} /></span>
      </header>
      <Collapse id={`${key}-cards`} collapsed={shut}>
      <div className="pt-[calc(var(--spacing-3xs)+4px)]">
      <div className="space-y-md">
      {top}
      {items.length > 0 && (
        <div className="space-y-md" role="list" aria-label={name}>
          {items.map((q, i) => (
            <div key={q.id} role="listitem">
              {/* a read one (T406 step 3): one line, opening its dialog as the card does */}
              {fold?.(q) ? <button type="button" className="ask-row" data-id={q.id} aria-label={`${q.id}: ${q.text}, ${lastOf(q).answer ? 'read' : 'waiting'}`} onClick={() => setOpenAnswer(q.id)}><AskLine q={q} /></button> : (
              /* a waiting one opens too (T80): read only, the question and its images */
              <TapCard id={q.id} i={i} open={false} onOpen={() => setOpenAnswer(q.id)} label={`${q.id}: ${q.text}, ${q.writing ? 'writing an idea' : lastOf(q).answer ? 'answered' : 'waiting'}`} dim={!!q.done}><QuestionFace q={q} /></TapCard>)}
            </div>
          ))}
        </div>
      )}
      </div>
      {/* the archive (T69): a quiet link at the foot; it opens the archived ones under it, each opening its dialog */}
      {away.length > 0 && (
        <div className="pt-xs" data-archive={key}>
          <button type="button" className="archive-link type-caption" aria-expanded={showAway} aria-controls={`${key}-archive`} onClick={() => setShowAway(v => !v)}>
            {showAway ? 'Hide archived' : 'Archived'} · {away.length}
          </button>
          {showAway && (
            <div id={`${key}-archive`} className="space-y-md pt-xs" role="list" aria-label={name === 'Ask' ? 'Archived questions' : `Archived ${name.toLowerCase()}`}>
              {away.map((q, i) => (
                <div key={q.id} role="listitem">
                  <TapCard id={q.id} i={i} open={false} onOpen={() => setOpenAnswer(q.id)} label={`${q.id}: ${q.text}, ${q.closed ? 'closed' : 'archived'}`} dim><QuestionFace q={q} /></TapCard>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      </div>
      </Collapse>
    </section>
  );
  // Ask (T406 step 3, Q602): the box New question was, its threads under it; a read answer folds to a line; at its third
  // turn a thread is a brainstorm (the server's addFollowUp) and moves to Brainstorms. Its stored fold key stays `questions`
  const askBody = threadList({ name: 'Ask', key: 'questions', icon: <StatusIcon status="ask" decorative />, items: m.questions, archived: m.archived, late: lateCount,
    shut: questionsShut, toggle: toggleQuestions, showAway: showArchive, setShowAway: setShowArchive,
    top: <AskBox project={state.project.name} ask={m.ask} />, fold: askFolded });
  // Brainstorms (T339, D-T339): under Questions, each kept until dismissed or archived (a Make never archives one)
  const brainstormsBody = threadList({ name: 'Brainstorms', key: 'brainstorms', icon: <BrainstormIcon />, items: m.brainstorms, archived: m.brainstormsArchived, late: 0,
    shut: brainstormsShut, toggle: toggleBrainstorms, showAway: showBrainstormArchive, setShowAway: setShowBrainstormArchive });
  // Studies (T399): under Brainstorms, every project's study pages (T400: and the studies kept inside the projects),
  // newest first, each card's title opening its page in a new tab. The same head as Brainstorms' (spaced as it is); while
  // there are some, or some archived. Each card's menu (T400): New task, New brainstorm, New idea (the add menu's form,
  // the study named and linked in it), and Archive; the archived ones under "Archived · n" at the foot, each with Restore
  const [showStudyArchive, setShowStudyArchive] = useState(false);
  const [preset, setPreset] = useState<Preset | undefined>(undefined);
  const makeFrom = (make: StudyMake, s: Study) => setPreset(p => ({ noun: make, text: studyText(s.title, s.url), n: (p?.n ?? 0) + 1 }));
  // an open study's outcome (T406): Needs work and Drop send; Go ahead sends, then offers New task with the study linked
  // (the menu's form, prefilled: closing it makes nothing)
  const outcome = async (how: StudyOutcome, s: Study, text: string, images: string[]) => {
    if (how === 'needs-work') return m.studyNeedsWork(s.name, text, images);
    if (how === 'drop') return m.studyDrop(s.name, text);
    const ok = await m.studyGo(s.name, text);
    if (ok) makeFrom('task', s);
    return ok;
  };
  const studyCard = (s: Study, i: number) => (
    <div key={s.name} role="listitem"><StudyCard s={s} i={i} onMake={makeFrom} onArchive={n => void m.archiveStudy(n)} onRestore={n => void m.restoreStudy(n)} onOutcome={outcome} /></div>
  );
  // the decided ones (T406, Go ahead and Drop) under "Decided · n" below the open ones, collapsed; each still opens its page
  const [showDecided, setShowDecided] = useState(false);
  const studiesBody = (m.studies.length > 0 || m.studiesArchived.length > 0 || m.studiesDecided.length > 0) && (
    <section aria-label="Studies" data-studies="" className="pt-[calc(var(--spacing-xs)+var(--spacing-2xs))]">
      <header className="col-head flex h-8 shrink-0 items-center!" data-studies-head="">
        <StudiesIcon />
        <h2 className="m-0 font-medium">Studies</h2>
        <CountBadge count={m.studies.length} className="count" />
        <span className="ml-auto"><Chevron name="Studies" collapsed={studiesShut} onToggle={toggleStudies} controls="studies-cards" /></span>
      </header>
      <Collapse id="studies-cards" collapsed={studiesShut}>
        <div className="pt-[calc(var(--spacing-3xs)+4px)]">
          {m.studies.length > 0 && (
            <div className="space-y-md" role="list" aria-label="Studies">
              {m.studies.map(studyCard)}
            </div>
          )}
          {m.studiesDecided.length > 0 && (
            <div className="pt-xs" data-decided="studies">
              <button type="button" className="archive-link type-caption" aria-expanded={showDecided} aria-controls="studies-decided" onClick={() => setShowDecided(v => !v)}>
                {showDecided ? 'Hide decided' : 'Decided'} · {m.studiesDecided.length}
              </button>
              {showDecided && (
                <div id="studies-decided" className="space-y-md pt-xs" role="list" aria-label="Decided studies">
                  {m.studiesDecided.map(studyCard)}
                </div>
              )}
            </div>
          )}
          {m.studiesArchived.length > 0 && (
            <div className="pt-xs" data-archive="studies">
              <button type="button" className="archive-link type-caption" aria-expanded={showStudyArchive} aria-controls="studies-archive" onClick={() => setShowStudyArchive(v => !v)}>
                {showStudyArchive ? 'Hide archived' : 'Archived'} · {m.studiesArchived.length}
              </button>
              {showStudyArchive && (
                <div id="studies-archive" className="space-y-md pt-xs" role="list" aria-label="Archived studies">
                  {m.studiesArchived.map(studyCard)}
                </div>
              )}
            </div>
          )}
        </div>
      </Collapse>
    </section>
  );
  // Later (T406 step 3): Ideas' cards (T136) under their screen name, the last section, folded to its count to start
  // with; its chevron opens them as Ideas' head's did
  const laterBody = (
    <section aria-label={LATER} data-later="" className="pt-[calc(var(--spacing-xs)+var(--spacing-2xs))]">
      <header className="col-head flex h-8 shrink-0 items-center!" data-later-head="">
        <StatusIcon status="todo" decorative />
        <h2 className="m-0 font-medium">{LATER}</h2>
        <CountBadge count={m.todo.length} className="count" />
        <span className="ml-auto"><Chevron name={LATER} collapsed={laterShut} onToggle={toggleLater} controls="ideas-cards" /></span>
      </header>
      <Collapse id="ideas-cards" collapsed={laterShut}>
        <div className={'flex flex-col pt-[calc(var(--spacing-3xs)+4px)]' + (m.todo.length ? ' gap-md' : '')}>
          {cards('todo', 0, LATER, m.todo, t => <NoteFace t={t} onQueue={() => {}} />, t => noteCard(t, m.todo.indexOf(t)), 'gap-md!')}
        </div>
      </Collapse>
    </section>
  );
  // the left column (T406 step 3, Q602): the open count, Ask, Brainstorms, Studies, then Later. New task and Save for
  // later are the board's add menu's (T259, AddMenu)
  const todoBody = (
    <div>
      <OpenCount brainstorms={m.brainstorms.length} studies={m.studies.length} />
      {askBody}
      {brainstormsBody}
      {studiesBody}
      {laterBody}
    </div>
  );
  // Queued holds only cards nobody has taken (T127, D-startedCard); a started card is In progress's (its member's card, or
  // its own). Two sections (T136, D-T136split): New, the cards with no brief yet; under a hairline, Briefed: the ready
  // ones, then the held ones (T51). Each reorders among its own cards. With no New cards there's no New, no hairline and
  // no Briefed label (T134): they come in together when a card arrives in New, or while an Ideas card in the hand is over
  // Queued (New then opens as a drop target); New's list stays whenever it shows, so an idea can be dropped there
  const ticketFace = (t: Todo) => <TicketFace t={t} stage={state.progress?.stages?.[t.id!]} version={target(t.id)} waits={waits(t)} />;
  const queuedBody = (
    <div className="flex flex-col" ref={queuedRef}>
      <QueuedSections fresh={m.fresh.length} briefed={m.ready.length + m.waiting.length} over={overQ} dropHeight={dropHeight}
        newList={empty => cards('queued', 1, 'New', m.fresh, ticketFace, t => ticket(t, m.queued.indexOf(t)), 'gap-md!', empty)}
        emptyLine={<p className="type-caption py-xs text-[var(--color-text-muted)]">{narrow ? `Nothing queued. Queue an idea from ${LATER}.` : 'Nothing queued. Drag a note here.'}</p>}
        briefedLists={(
          <div className="flex flex-col gap-md">
            {m.ready.length > 0 && cards('briefed', 1, 'Briefed', m.ready, ticketFace, t => ticket(t, m.queued.indexOf(t)), 'gap-md!')}
            {/* held cards (Waiting): the last of the queue; they reorder among themselves only (T51) */}
            {m.waiting.length > 0 && <div data-waiting-list>{cards('waiting', 1, 'Waiting', m.waiting, ticketFace, t => ticket(t, m.queued.indexOf(t)), 'gap-md!')}</div>}
          </div>
        )} />
      {m.theirs.length > 0 && (
        // the team's own lists, folded in: dimmed, under a hairline
        <div className="mt-md space-y-md border-t border-[var(--color-border-subtle)] pt-md">
          {m.theirs.map((t, i) => <TheirFace key={t.who + t.text} i={i} id={t.id} who={t.who} text={t.text} />)}
        </div>
      )}
    </div>
  );
  // a started card no member's card carries (T127: briefed, not opened yet; or its member's line cleared) is its own
  // card here, after the members', with its stage; one card per code
  const alone = state.progress?.alone ?? [];
  const progressBody = (
    <>
      {/* the PM's strip (T137): its vitals and its last 5 status lines, no card shape; the landing queue's line under them (T517) */}
      <PmStrip log={state.pmLog} now={pmPerson?.now} since={pmPerson?.since} landing={state.landing} pm={pm} pmConfig={state.pmConfig} harnesses={state.harnesses}
        onOpen={() => setOpenAgent('PM')} onRestart={board.restartPm} onForce={board.restartPmForce} onSwitchHarness={board.switchPmHarness}
        onWatch={state.hidden?.includes(PM_WATCH) ? () => setWatching(PM_WATCH) : undefined} />
      {agents.map((a, i) => (
        <TapCard key={a.who} id={a.ticket ?? a.who} i={i} morph={morphId('agent-' + a.who)} open={openAgent === a.who} onOpen={() => setOpenAgent(a.who)} label={`${a.who}: ${a.title}`}>
          <AgentFace a={a} state={state} onOpenCard={openCard} category={categoryOf(a.ticket ?? undefined)} onWatch={state.hidden?.includes(a.who) ? () => setWatching(a.who) : undefined} />
        </TapCard>
      ))}
      {alone.map((t, i) => <AloneCard key={t.id} t={t} stage={state.progress?.stages?.[t.id]} i={agents.length + i} category={categoryOf(t.id)} state={state} />)}
      {agents.length === 0 && alone.length === 0 && <p className="type-caption py-xs text-[var(--color-text-muted)]">Nobody's on anything.</p>}
    </>
  );

  const themeButton = (
    <button type="button" onClick={onTheme} aria-label={dark ? 'Light mode' : 'Dark mode'} title="Light or dark"
      className="inline-flex h-7 w-12 shrink-0 items-center rounded-full border border-[var(--color-border-subtle)] px-[3px]">
      <motion.span layout transition={shift} className={'grid size-5 place-items-center rounded-full bg-[var(--color-text-emphasis)] text-[var(--color-surface-canvas)] ' + (dark ? 'ml-auto' : '')}>
        {dark ? <Moon size={12} /> : <Sun size={12} />}
      </motion.span>
    </button>
  );
  // more than one registered project: the name is the switcher's button (LY4); else plain text
  const picker = state.projects.length > 1
    ? <Switcher current={heading} projects={state.projects} />
    : <span className="truncate text-[13px]! leading-[20px]! font-semibold!">{heading}</span>;
  // the desktop's brand; the phone's is PhoneBrand (T112: the logo slides away for the menu icon)
  const brand = (
    <span className="inline-flex min-w-0 items-center gap-2xs">
      <Logo /> <Wordmark />
      <span aria-hidden className="mx-2xs h-5 w-px shrink-0 bg-[var(--color-border-subtle)]" />
      {picker}
    </span>
  );
  const ideaOf = (id?: string) => (id ? m.todo.find(t => t.id === id) ?? m.queued.find(t => t.id === id) : undefined);
  // one dialog opens another: this one closes as the other grows (the idea from its question, the question from its idea)
  const openIdea = (id: string) => { setOpenAnswer(null); if (m.todo.some(t => t.id === id)) setOpenNote(id); else setOpenTicket(id); };
  const openQuestion = (id: string) => { if (openNote) closeNote(); setOpenTicket(null); setOpenAnswer(id); };
  // the card chats (T453): their briefs on the state, their actions the board's
  const chats = state.cardChats as Record<string, ChatBrief> | undefined;
  const cardAct: CardAct = a => board.act(a as unknown as BoardAction);
  // a Task or Idea card's own words, its chat's first message (T482)
  const filedOf = (t: Todo): Filed => ({ id: t.id!, text: t.text, images: t.images, at: t.at });
  const shownAssessment = shownNote ? m.assessmentOf(shownNote.id!) : undefined;
  const assessing = !!shownAssessment && !shownAssessment.answer;
  const noteDialog = shownNote && (
    <StatusCardDialog id={'note-' + shownNote.id} open={noteHeld.open} onClose={closeNote} number={shownNote.id} kind={{ label: <StatusLabel status="todo" /> }}
      title={shownNote.text.split('\n')[0]} markers={[{ icon: Clock, label: <RelativeTime at={shownNote.at} />, title: 'parked ' + formatSpan(secondsSince(shownNote.at)) + ' ago' }]}>
      <CardChat key={'chat-' + shownNote.id} ids={[shownNote.id!]} chats={chats} act={cardAct} narrow={narrow} bodyClass="space-y-sm"
        filed={filedOf(shownNote)}
        footer={noteHeld.gone ? <div data-dialog-actions><GoneNote why={ideaGone(shownNote, state)} /></div> : <IdeaActions ok={fits(draft) && !noteBusy} assessing={assessing} queue={() => noteAct(() => void m.queue(shownNote.id!, null))}
        assess={() => noteAct(() => void m.assess(shownNote.id!))} start={() => noteAct(() => void m.start(shownNote.id!))} drop={() => noteAct(() => void m.drop(shownNote.id!))} />}>
      <fieldset disabled={noteHeld.gone} className="contents">
      <TodoFields id={'todo-' + shownNote.id} text={draft} onText={setDraft} onBlur={() => void saveNote()} images={draftImages} onBusy={setNoteBusy}
        onImages={setDraftImages} />
      </fieldset>
      {shownNote.question && <FromQuestion id={shownNote.question} known={m.allQuestions.some(q => q.id === shownNote.question)} onOpen={openQuestion} />}
      </CardChat>
    </StatusCardDialog>
  );
  // an agent's dialog: the card grows into it; its details as round 2 listed them
  // a blocking wait's key only: a wait on a Your work item never repeats, so has no Silence (T222)
  const agentSilence = shownAgent?.wait?.key;
  const agentDialog = shownAgent && (
    <StatusCardDialog id={'agent-' + shownAgent.who} open={agentHeld.open} onClose={() => setOpenAgent(null)} number={[shownAgent.who, ...shownAgent.codes].join(' · ')}
      kind={{ label: <StatusLabel status={agentStatus(shownAgent)}>{agentWord(shownAgent)}</StatusLabel> }} title={shownAgent.title || (shownAgent.pm ? 'The PM' : '')}>
      {/* the card's chat (T453): one per code, a switch when the member has two; the PM's own strip has none */}
      <CardChat key={'chat-' + shownAgent.who} ids={shownAgent.pm ? [] : shownAgent.codes} chats={chats} act={cardAct} narrow={narrow}
        footer={<>
          {agentHeld.gone && <div data-dialog-actions><GoneNote why={`${shownAgent.who} has left In progress.`} /></div>}
          {!agentHeld.gone && agentSilence && <SilenceActions key={agentSilence} k={agentSilence} until={state.silences?.[agentSilence]} silence={board.silence} />}
        </>}>
        {/* its Silence row below says until when */}
        {shownAgent.wait && <WaitBox wait={shownAgent.wait} state={state} onOpenCard={openCard} />}
        <AgentDetails a={shownAgent} />
      </CardChat>
    </StatusCardDialog>
  );
  // T292: an alarm that clears while open: the dialog keeps it and says it cleared
  const lastAlarm = useRef<{ key: string; alarm: Run } | null>(null);
  const alarmNow = work.find(w => w.key === shownAlarmKey)?.alarm;
  if (alarmNow && shownAlarmKey) lastAlarm.current = { key: shownAlarmKey, alarm: alarmNow };
  const shownAlarm = alarmNow ?? (lastAlarm.current?.key === shownAlarmKey ? lastAlarm.current?.alarm : undefined);
  const alarmHeld = heldOpen(openAlarm, work.some(w => w.key === openAlarm && w.alarm) ? openAlarm : null, shownAlarm ? shownAlarmKey : null, k => k);
  const stuckAlarm = shownAlarm?.id === 'W-pm-prompt' && pm?.stuck ? pm.stuck : undefined;
  const forceFromAlarm = async () => {
    const why = await board.restartPmForce().catch(e => String(e));
    // refused: the confirmation closes and the alarm's dialog says why; taken: the dialog closes, the vitals show the steps
    if (why) setForceRefused(why);
    else setOpenAlarm(null);
  };
  const alarmDialog = shownAlarm && (
    <StatusCardDialog id={'alarm-' + shownAlarm.id} open={alarmHeld.open} onClose={() => setOpenAlarm(null)}
      number={shownAlarm.id} kind={{ label: shownAlarm.tone === 'warning' ? <StatusLabel status="warning" /> : <StatusLabel status="blocked">Needs you</StatusLabel> }} title={shownAlarm.title ?? shownAlarm.what}>
      {/* an alarm's words carry long unbroken paths (the red card's log): they wrap, never run past the edge (T156) */}
      <DialogBody className="space-y-sm [overflow-wrap:anywhere]">
      {contextOf(shownAlarm) ? <div className="type-body-sm" data-alarm-context><PmContextBar n={contextOf(shownAlarm)!} /></div> : null}
      {shownAlarm.title && shownAlarm.what && <p className="type-body text-[var(--color-text-secondary)]">{shownAlarm.what}</p>}
      {shownAlarm.note && <p className="type-body-sm text-[var(--color-text-secondary)]">{shownAlarm.note}</p>}
      {shownAlarm.commands.length > 0 && (
        <div className="space-y-3xs">{shownAlarm.commands.map(c => <code key={c} className="type-body-sm block overflow-x-auto whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-3xs font-mono">{c}</code>)}</div>
      )}
      {/* the release warning (T61): Prep next release asks the PM to ready the next version (the dialog stays open to
          say so); its Not now holds until the next multiple of 10 (T197) */}
      {shownAlarm.prep?.asked && <p className="type-body-sm text-[var(--color-text-secondary)]" data-prep-asked>Asked the PM to prep {shownAlarm.prep.version}: "Cut {shownAlarm.prep.version}" comes to Your work when it's ready.</p>}
      {forceRefused && shownAlarm.id === 'W-pm-prompt' && <p className="type-body-sm text-[var(--color-text-secondary)]" data-force-refused>Can't restart: {forceRefused}</p>}
      </DialogBody>
      {alarmHeld.gone && <div data-dialog-actions><GoneNote why="This has cleared." /></div>}
      {!alarmHeld.gone && shownAlarm.auto !== 'pm-guard' && <SilenceActions key={'Alarm:' + shownAlarm.id} k={'Alarm:' + shownAlarm.id} until={state.silences?.['Alarm:' + shownAlarm.id]} silence={board.silence} />}
      {!alarmHeld.gone && (shownAlarm.prep || shownAlarm.auto === 'suite' || shownAlarm.dismiss !== false || stuckAlarm) && (
        <div className="flex flex-wrap gap-3xs" data-dialog-actions>
          {/* the PM stuck at a prompt (T171's alarm, T172): Restart anyway, after the same confirmation as the vitals' */}
          {stuckAlarm && <Button size="sm" variant="danger" onClick={() => { setForceRefused(''); setForcing(true); }}>Restart anyway</Button>}
          {/* Main is red (T156): Rerun runs the suite again as the designer (its words say Rerunning); off while a run is going */}
          {shownAlarm.prep && <Button size="sm" variant="primary" disabled={!!shownAlarm.prep.asked} onClick={() => void m.prep(shownAlarm.id)}>Prep next release</Button>}
          {shownAlarm.dismiss !== false && <Button size="sm" variant="outline" onClick={() => { setOpenAlarm(null); void m.dismiss(shownAlarm.id); }}>Not now</Button>}
        </div>
      )}
    </StatusCardDialog>
  );
  // kept out of the alarm's dialog so it stays mounted as that dialog closes on success
  const forceConfirm = <RestartConfirm open={forcing && !!(stuckAlarm ?? pm?.stuck)} onClose={() => setForcing(false)} onConfirm={forceFromAlarm} stuck={stuckAlarm ?? pm?.stuck ?? undefined} />;
  const ticketDialog = shownTicket && (
    <StatusCardDialog id={'ticket-' + shownTicket.id} open={ticketHeld.open} onClose={() => setOpenTicket(null)} number={ticketNumber(shownTicket)} kind={{ label: <StatusLabel status="queued" /> }}
      title={shownTicket.text.split('\n')[0]} markers={[{ icon: Clock, label: <RelativeTime at={shownTicket.at} />, title: 'queued ' + formatSpan(secondsSince(shownTicket.at)) + ' ago' }]}>
      <CardChat key={'chat-' + shownTicket.id} ids={[shownTicket.id!]} chats={chats} act={cardAct} narrow={narrow} filed={filedOf(shownTicket)}
        footer={ticketHeld.gone ? <div data-dialog-actions><GoneNote why={ticketGone(shownTicket, state)} /></div> : (
      <div className="flex flex-wrap gap-3xs" data-dialog-actions>
        <Button size="sm" variant="primary" onClick={() => { setOpenTicket(null); void m.nudge(shownTicket.id!); }}>Nudge</Button>
        <Button size="sm" variant="outline" onClick={() => { setOpenTicket(null); void m.unqueue(shownTicket.id!); }}>Back to {LATER}</Button>
      </div>)}>
      {shownTicket.hold && <p className="type-body text-[var(--color-text-secondary)]" data-hold><span className="flag waiting">Waiting</span>: {shownTicket.hold.reason}</p>}
      {shownTicket.text.includes('\n') && <p className="type-body whitespace-pre-wrap text-[var(--color-text-secondary)]">{shownTicket.text.split('\n').slice(1).join('\n').trim()}</p>}
      <Thumbs images={shownTicket.images} />
      {shownTicket.question && <FromQuestion id={shownTicket.question} known={m.allQuestions.some(q => q.id === shownTicket.question)} onOpen={openQuestion} />}
      </CardChat>
    </StatusCardDialog>
  );
  // New task, New idea and New question (T259, D-T259menu): the add menu at the board's bottom-right (AddMenu.tsx)
  const addMenu = (
    <AddMenu project={state.project.name} addTask={m.addTask} ask={m.ask} brainstorm={m.brainstorm} preset={preset}
      pm={pm} pmConfig={state.pmConfig}
      addIdea={(text, images) => board.act({ kind: 'todo', text, ...(images.length ? { images } : {}) })} />
  );
  // the worker count (MP1) and default worker harness (T414): ends the In progress head, on the phone too (T109)
  const savePool = (size: number) => void board.act({ kind: 'pool', size }, s => ({ ...s, pool: size }));
  const saveWorkerHarness = (harness: WorkerHarness) => void board.act({ kind: 'worker-harness', harness }, s => ({ ...s, workerHarness: harness }));
  const poolButton = (
    <PoolSettings pool={state.pool ?? 4} onSave={savePool}
      workerHarness={state.workerHarness ?? 'pm'} onSaveHarness={saveWorkerHarness}
      harnesses={state.harnesses} pmHarness={pm?.harness ?? state.pmConfig?.harness ?? 'claude'} />
  );
  const answerOpen = m.allQuestions.find(q => q.id === openAnswer) ?? null;
  const shownAnswer = m.allQuestions.find(q => q.id === shownAnswerId) ?? null;
  // an Ask answer closed (T406 step 3): read, so it leaves Your work and folds to a line in Ask, on every screen (the
  // server's `read`); not a brainstorm's, not one still waiting, not one archived
  const closeAnswer = () => {
    const q = answerOpen;
    if (q && !q.brainstorm && !q.archived && !q.read && lastOf(q).answer) void m.markRead(q.id);
    setOpenAnswer(null);
  };
  // a question still waiting on the PM (T80): read only, the thread's chat (T230) with "Waiting for the PM", no actions
  const waitingDialog = shownAnswer && !shownAnswer.answer && (
    <StatusCardDialog id={'answer-' + shownAnswer.id} open={!!answerOpen} onClose={closeAnswer} number={shownAnswer.id}
      kind={{ label: <StatusLabel status="ask">Question</StatusLabel> }} title={shownAnswer.text.split('\n')[0]}
      markers={[{ icon: Clock, label: <RelativeTime at={shownAnswer.at} />, title: 'asked ' + formatSpan(secondsSince(shownAnswer.at)) + ' ago' }]}>
      <QuestionThread q={shownAnswer} data-question-waiting />
    </StatusCardDialog>
  );
  // the thread's last answer (T105) dates the dialog; a response still waiting dates it by when it was sent
  const shownLast = shownAnswer ? lastOf(shownAnswer) : null;
  const lastAt = shownLast?.answer?.at ?? shownLast?.at ?? '';
  const answerDialog = shownAnswer?.answer ? (
    <StatusCardDialog id={'answer-' + shownAnswer.id} open={!!answerOpen} onClose={closeAnswer} number={shownAnswer.id}
      kind={{ label: shownAnswer.archived ? <StatusLabel status="done">{shownAnswer.closed ? 'Closed' : 'Archived'}</StatusLabel> : <StatusLabel status={shownAnswer.done ? 'done' : 'stack'}>{shownAnswer.done ? 'Answered' : 'Answer'}</StatusLabel> }} title={shownAnswer.text.split('\n')[0]}
      markers={[{ icon: Clock, label: <RelativeTime at={lastAt} />, title: (shownLast?.answer ? 'answered ' : 'responded ') + formatSpan(secondsSince(lastAt)) + ' ago' }]}>
      {/* the thread as a chat (T230), scrolling inside; the header, the actions and the reply box stay on screen (T69) */}
      <QuestionThread key={'thread-' + shownAnswer.id} q={shownAnswer} data-answer data-answer-scroll
        saveConcept={shownAnswer.brainstorm && !shownAnswer.archived ? m.saveConcept : undefined}
        respond={shownAnswer.archived || shownAnswer.idea || shownAnswer.task || shownAnswer.study ? undefined : text => m.respond(shownAnswer.id, text)}
        makeTask={shownAnswer.brainstorm ? from => void m.makeTask(shownAnswer.id, from) : () => void m.makeTask(shownAnswer.id)}
        makes={shownAnswer.brainstorm ? msg => msg.from === 'you'
          ? <PickMark m={msg} q={shownAnswer} pick={from => void m.pickConclusion(shownAnswer.id, from)} />
          : <BrainstormMakes m={msg} q={shownAnswer} cardOf={ideaOf} onOpenIdea={openIdea}
          makeIdea={from => void m.makeIdea(shownAnswer.id, from)} makeTask={from => void m.makeTask(shownAnswer.id, from)} makeStudy={from => void m.makeStudy(shownAnswer.id, from)} /> : undefined} />
      <QuestionActions key={shownAnswer.id} q={shownAnswer} idea={ideaOf(shownAnswer.idea)} task={ideaOf(shownAnswer.task)} study={ideaOf(shownAnswer.study)} onOpenIdea={openIdea}
        archive={() => { setOpenAnswer(null); void m.archive(shownAnswer.id); }}
        unarchive={() => { setOpenAnswer(null); void m.unarchive(shownAnswer.id); }}
        dismiss={() => { setOpenAnswer(null); void m.dismissQuestion(shownAnswer.id); }}
        makeIdea={() => void m.makeIdea(shownAnswer.id)}
        makeTask={from => void m.makeTask(shownAnswer.id, from)}
        makeStudy={() => void m.makeStudy(shownAnswer.id)}
        respond={text => m.respond(shownAnswer.id, text)}
        close={async text => { const ok = await m.closeBrainstorm(shownAnswer.id, text); if (ok) setOpenAnswer(null); return ok; }}
        startReview={() => void m.startReview(shownAnswer.id)} raiseJobs={() => void m.raiseJobs(shownAnswer.id)}
        summarize={() => void m.summarize(shownAnswer.id)} />
    </StatusCardDialog>
  ) : waitingDialog;
  const overlays = <>{g('dialog', m.dialog, true)}{tab === 'work' && g('Add', addMenu, true)}{g('Answer', answerDialog, true)}{g('Idea', noteDialog, true)}{g('Queued card', ticketDialog, true)}{g('Member', agentDialog, true)}{g('Alarm', alarmDialog, true)}{g('Restart anyway', forceConfirm, true)}{g('Release', m.releaseDialog, true)}{g('Watch', <WatchPanel member={watching} onClose={() => setWatching(null)} />, true)}{DEBUG && <DebugOverlay />}</>;
  // the In progress head counts the members operating: not one whose card reported done (D315: waiting on review or
  // merge), not one whose session has stopped (the watchdog's word), plus each taken card's own card (T127: running, no
  // member yet), and "/ pool". The PM is its strip, not counted (T137: no "+ PM")
  const counts = [m.todo.length, m.queued.length, agents.filter(operating).length + alone.length];
  // the In progress tab and header carry the exceptions' marks, so they're seen from any column
  const marks = (waitingCount || blockedCount) ? <span className="marks" role="img" aria-label={`${waitingCount} waiting on you, ${blockedCount} blocked`}>{waitingCount > 0 && <StatusIcon status="you" decorative />}{blockedCount > 0 && <StatusIcon status="blocked" decorative />}</span> : null;
  // each column's glyph, on its head and its phone pill (the heads are the legend): In progress turns while anyone is active
  const glyphs: Status[] = ['todo', 'queued', agents.some(a => a.ring === 'active') ? 'active' : 'idle'];
  // the three columns' heads, the same on desktop and the phone (T109); each with its cards
  const columns: (ColumnSpec & { body: ReactNode })[] = [
    { title: LEFT_TITLE, glyph: glyphs[0]!, count: counts[0]!, body: g('Ideas', todoBody), hideCount: true },
    { title: 'Queued', glyph: glyphs[1]!, count: counts[1]!, body: g('Queued', queuedBody) },
    { title: 'In progress', glyph: glyphs[2]!, count: counts[2]!, pool: state.pool ?? 4, marks, action: poolButton, body: g('In progress', progressBody) },
  ];

  // T173: offline, and an action the network lost (until dismissed or the next one goes through): Notices under the header
  const connectionNotices = (pad: string) => <ConnectionNotices offline={offline} lost={board.lost} onDismiss={board.dismissLost} className={pad} />;

  if (narrow) return (
    <Phone {...{ state, picker, bell, themeButton, overlays, tab, setTab, columns, wipe, heading }} notices={connectionNotices('px-sm pb-2xs')} onRelease={m.openRelease} onDeploy={m.deployGo}
      chat={{ chats, act: cardAct, narrow }} stack={g('Your work', <>{stack}{hidden}</>)} />
  );

  return (
    // the page scrolls as one (D242): nothing fills the window's height, nothing scrolls inside it
    <div className="flex min-h-[100dvh] flex-col">
      {/* the bar stays at the top as the page scrolls (T248), opaque, over the cards (they pass under it) and under the
          dialogs (z-50) and the pop-overs that open over it */}
      <header ref={bar} className="sticky top-0 z-30 flex h-[var(--rm-bar)] shrink-0 bg-[var(--color-surface-canvas)] items-center gap-lg border-b border-[var(--color-border-subtle)] px-md">
        {brand}
        <LayoutGroup id="ly1-tabs">
          <nav role="tablist" aria-label="Board" className="flex h-full items-stretch gap-md">
            {/* a tab centres its word, and Releases' count and pill, on one line; the 1 px on top puts that line on
                a whole pixel under the bar's hairline, so the count's figure isn't snapped off its centre (T66) */}
            {(['work', 'done', 'metrics'] as const).map(id => [id, TAB_NAMES[id]] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} aria-label={id === 'done' ? completedName(state.releases) : undefined} onClick={() => setTab(id)}
                className={'relative inline-flex items-center pt-px text-[13px]! leading-[20px]! font-medium! ' + (tab === id ? 'text-[var(--color-text-default)]' : 'text-[var(--color-text-faint)]')}>
                {label}{id === 'done' && <NextRelease releases={state.releases} />}
                {tab === id && <motion.span layoutId="ly1-tab" transition={shift} className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[var(--color-text-link)]" />}
              </button>
            ))}
          </nav>
        </LayoutGroup>
        <nav aria-label="Environments" className="ml-auto flex items-center gap-md">
          {state.environments.map(e => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="text-[13px]! leading-[20px]! text-[var(--color-text-faint)] hover:text-[var(--color-text-default)]">{e.name}</a>)}
        </nav>
        {/* the bell beside the theme, a pair (D-T75completed); the usage ring before the bell (T184) */}
        <span className="flex items-center gap-xs"><UsageButton />{bell}{themeButton}</span>
      </header>
      <ProjectWipe phase={wipe.phase} ended={wipe.ended} bar={() => bar.current} className="flex flex-1 flex-col">
      {connectionNotices('px-lg pt-md')}
      {tab === 'work' ? (
        <SortableGroup onMove={m.onMove} onDragMove={dragAt} onDragChange={dragChange}>
          <div className="flex flex-col" onPointerDownCapture={pressed}>
            {/* the designer's work, the stack above the kanban (D240): a row whose last cards pile at the right; Show
                all grows it to its full height. In the columns' container (T135) */}
            <section aria-label="Your work" className="px-lg pt-md" data-blocks={blocksWork || undefined}>
              <WorkBox>{g('Your work', <>{stack}{hidden}</>)}</WorkBox>
            </section>
            {/* the kanban: three columns, each in its own container (D245), as tall as its own cards; the containers
                sit as far under the stack as the stack's head sits under the bar, their edges on the stack's cards' */}
            {/* T268: Ideas is a rail, closed to start with, so Queued and In progress lead; open, it's today's column. The
                tracks move with levain's shift (none under reduced motion) */}
            <motion.main className="fab-room relative grid items-start gap-sm px-lg pb-lg pt-md" initial={false}
              style={{ gridTemplateColumns: gridColumns(railOpen) }} animate={{ gridTemplateColumns: gridColumns(railOpen) }} transition={motionFor('shift', reduce)}>
              <IdeasRail spec={columns[0]!} body={columns[0]!.body} open={railOpen} onToggle={toggleRail} questions={{ count: m.questions.length, late: lateCount }} brainstorms={m.brainstorms.length} studies={m.studies.length} />
              {columns.slice(1).map(({ body, ...c }) => <Column key={c.title} {...c}>{body}</Column>)}
            </motion.main>
          </div>
        </SortableGroup>
      ) : tab === 'metrics' ? (
        <main className="px-lg py-md"><div className="mx-auto max-w-5xl"><Guard where="Metrics" reset={state}><Metrics list={state.metrics ?? []} lines={state.completed.lines} evals={state.evals} /></Guard></div></main>
      ) : (
        <main className="px-lg py-md"><div className="mx-auto max-w-5xl"><Guard where="Releases" reset={state}><Completed data={state.completed} releases={state.releases} onRelease={m.openRelease} onDeploy={m.deployGo} loadPast={pastCards} chat={{ chats, act: cardAct, narrow }} /></Guard></div></main>
      )}
      </ProjectWipe>
      {overlays}
    </div>
  );
}

/** A member who is operating: neither finished (its card is kept for review or merge, D315) nor stopped. */
const operating = (a: { done: boolean; word: string }) => !a.done && a.word !== 'done' && a.word !== 'stopped';

/**
 * A card a tap opens in its dialog. With `morph` (a layoutId its dialog shares) the card grows into the dialog and its
 * place keeps its size meanwhile; without, the card stays put and the dialog opens plainly.
 */
/** The phone's column list (T118): SortableList's roles and gaps, none of its drag. */
function PlainList({ label, items, card, className, empty }: { label: string; items: Todo[]; card: (t: Todo) => ReactNode; className: string; empty?: ReactNode }) {
  return (
    <div className={`flex flex-col gap-2xs ${className}`} role="list" aria-label={label}>
      {items.map(t => <div key={t.id} role="listitem">{card(t)}</div>)}
      {items.length === 0 && empty}
    </div>
  );
}

/** The left column's head, rail and phone pill (T406 step 3, D-T406name): Ideas, with Later as its last section. */
export const LEFT_TITLE = 'Ideas';
/** Ideas' cards' screen name (T406 step 3, Q602); the code and data keep `todo` and `ideas`. */
export const LATER = 'Later';

/** "Open: 2 brainstorms, 1 study" (T406 step 3): at the top of the left column, none while both are 0. */
export function OpenCount({ brainstorms, studies }: { brainstorms: number; studies: number }) {
  if (!brainstorms && !studies) return null;
  return <p className="type-caption m-0 pt-xs text-[var(--color-text-muted)]" data-open-count="">Open: {brainstorms} {brainstorms === 1 ? 'brainstorm' : 'brainstorms'}, {studies} {studies === 1 ? 'study' : 'studies'}</p>;
}

/**
 * Ask's box (T406 step 3, Q602): what New question sent, in the column, its draft (and images) kept per project as the
 * add menu's are (its own key, `ask`: the menu's Ask form keeps `add-question`, and two boxes on one key would drift).
 */
function AskBox({ project, ask }: { project: string; ask: (text: string, images: string[]) => Promise<boolean> }) {
  const [text, setText, clearText] = useDraft(project, 'ask');
  const [imagesRaw, setImagesRaw, clearImages] = useDraft(project, 'ask-images');
  let images: string[] = [];
  try { const l = JSON.parse(imagesRaw || '[]'); if (Array.isArray(l)) images = l; } catch {}
  const [busy, setBusy] = useState(false);
  const ok = !!text.trim() && fits(text) && !busy;
  const submit = () => {
    if (!ok) return;
    const sent = text.trim(), with_ = images;
    clearText(); clearImages();
    // lost (T173): the words come back to the box
    void ask(sent, with_).then(done => { if (!done) { setText(sent); if (with_.length) setImagesRaw(JSON.stringify(with_)); } });
  };
  return (
    <div className="space-y-sm" data-ask-box="" data-paste-focused="">
      <TodoFields noun="question" id="ask-text" text={text} onText={setText} onSubmit={submit}
        images={images} onImages={im => setImagesRaw(im.length ? JSON.stringify(im) : '')} onBusy={setBusy} />
      <div className="flex items-center" data-dialog-actions>
        <Button size="sm" variant="primary" disabled={!ok} onClick={submit}>Ask</Button>
      </div>
    </div>
  );
}

function TapCard({ id, i, morph, open, onOpen, label, dim, children }: { id: string; i: number; morph?: string; open: boolean; onOpen: () => void; label: string; dim?: boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => { if (morph && !open && box.current) setHeight(box.current.offsetHeight); });
  maybeThrow(id);
  if (morph && open) return <div style={{ height }} aria-hidden />;
  const card = {
    'data-id': id, 'data-open-on-tap': '', tabIndex: 0, role: 'button', 'aria-label': label,
    style: { '--i': i } as React.CSSProperties, className: 'card' + (dim ? ' dim' : '') + ' outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]',
    onClick: (e: React.MouseEvent) => { if (!(e.target as Element).closest('button, a')) onOpen(); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } },
  };
  return morph
    ? <motion.article ref={box} layoutId={morph} transition={motionFor('collapse', reduce)} {...card}>{children}</motion.article>
    : <article {...card}>{children}</article>;
}

/* ---------------- the phone ---------------- */

function Phone({ state, picker, bell, themeButton, overlays, columns, tab, setTab, stack, onRelease, onDeploy, notices, wipe, heading, chat }: {
  /** a done line's card chat (T453) */
  chat: CompletedChat
  /** T260: the switch's wipe (useProjectWipe) and the bar's name (the project being switched to, from the pick) */
  wipe: ReturnType<typeof useProjectWipe>; heading: string
  onRelease: () => void
  /** T173: offline and an action the network lost, as Notices under the bar */
  notices: ReactNode
  onDeploy: (version: string, command: string) => Promise<boolean>
  state: BoardState; picker: ReactNode; bell: ReactNode; themeButton: ReactNode; overlays: ReactNode
  stack: ReactNode; columns: (ColumnSpec & { body: ReactNode })[]; tab: Tab; setTab: (t: Tab) => void
}) {
  // the column in view, by its title: ColumnStrip pages to it and reports swipes; kept here so the Releases page and
  // back return to the same column. It opens on Queued (D-T268start)
  const [at, setAt] = useState('Queued');
  // each column keeps its own scroll, and paging never moves the page (T231: columnScroll.ts)
  const keep = useColumnScroll(at, tab === 'work');
  const [menu, setMenu] = useState(false);
  const header = useRef<HTMLElement>(null);
  // the bar's usage ring and bell, rendered once and moved into the menu while it's open (T237: Spot, PhoneMenu.tsx)
  const usageSpot = useSpot(), bellSpot = useSpot();
  return (
    // no text selection on the phone: iOS selects the nearest text when a hold misses
    // the page scrolls as one (D242); only the pills stay, pinned, with the columns scrolling cleanly under them
    <div className="flex min-h-[100dvh] select-none flex-col" style={{ WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}>
      {/* run from the Home Screen, the status bar's strip stays opaque, so nothing scrolls under the clock, nor into the
          system's blur under it (T83: --rm-top, board.css) */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[var(--rm-top)] bg-[var(--color-surface-canvas)]" />
      {/* one 52 px bar (44 before T77's padding), clear of the notch when it runs from the Home Screen; pinned under the
          status bar's strip as the page scrolls (T248), opaque, the pills pinned right under it. The notices are under
          it, not in it: they scroll away */}
      <header ref={header} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">
        <div className="flex h-[var(--rm-bar)] items-center gap-2xs px-sm">
          {/* menu icon | picker: the logo shows first and slides away (T112); the icon opens the menu and, an X, closes it (T206) */}
          <PhoneBrand picker={picker} menuOpen={menu} onMenu={() => setMenu(m => !m)} />
          {/* the PM's vitals are its strip's, at the top of In progress (T139) */}
          {/* the usage ring before the bell (T184: UsageButton.tsx; nothing without Omarchy's records); in the menu while it's open (T237) */}
          <span className="ml-auto inline-flex items-center gap-2xs"><Spot el={usageSpot} on={!menu} /><Spot el={bellSpot} on={!menu} /></span>
          {usageSpot && createPortal(<UsageButton />, usageSpot)}
          {bellSpot && createPortal(bell, bellSpot)}
        </div>
        {/* the menu grows from the header's menu button over the bar (T206, T237), in a portal; it holds the bar's items */}
        <PhoneMenu open={menu} onClose={() => setMenu(false)} under={header} release={state.release} releasesName={completedName(state.releases)}
          projects={state.projects} current={heading} usage={<Spot el={usageSpot} />} bell={<Spot el={bellSpot} />}
          pill={<NextRelease releases={state.releases} />} themeButton={themeButton} onReleases={() => { setTab('done'); setMenu(false); }}
          onWork={() => { setTab('work'); setMenu(false); }} onMetrics={() => { setTab('metrics'); setMenu(false); }} />
      </header>
      <ProjectWipe phase={wipe.phase} ended={wipe.ended} bar={() => header.current} className="flex flex-1 flex-col">
      {/* T173: under the bar, so the picker keeps its room */}
      {notices}
      {/* the designer's work: a pile above the columns (D240), in the columns' container (T135); Show all grows it to its full height */}
      {tab === 'work' && <section aria-label="Your work" className="px-sm pb-sm pt-xs"><WorkBox>{stack}</WorkBox></section>}
      {tab === 'work' ? (
        // pills over full-width columns (no peek), on levain's ColumnStrip (T109): the columns page sideways (a snap
        // strip, D226/D228: by swipe or a pill; nothing drags here, T118), its height the column in view, so the page
        // scrolls it as one; only the pills stay, pinned. A flex column filling the rest of the screen (T157): levain's
        // strip grows into it, so a swipe under a short or empty column pages too, and the page gains no scroll. A pill is its column's icon and count (blue when current); the
        // column's head says the rest, with its chevron. Releases is in the menu
        <ColumnStrip label="Columns" className="flex flex-1 flex-col" current={at} onCurrentChange={setAt}
          pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-20 border-b border-[var(--color-border-subtle)] px-sm pb-sm pt-1"
          columns={columns.map(({ body, ...c }) => ({
            key: c.title, ...pill(c),
            content: (
              // the column's container (D245) with desktop's head: its icon, name, count and its chevron or pool gear (T109, T136).
              // Positioned, so what's absolute inside (a count's sr-only words, the pool menu) is held, and clipped, by
              // the strip: unheld, the next pages' ran the page out to 1030 px and an emulated phone laid out that wide.
              // Its body takes the shift and floor that keep paging from moving the page (T231)
              <div ref={keep(c.title)}><div className="fab-room relative px-sm pt-sm pb-lg"><Column {...c}>{body}</Column></div></div>
            ),
          }))} />
      ) : (
        <main className="px-sm pb-lg">
          <button type="button" onClick={() => setTab('work')} className="type-caption pb-xs text-[var(--color-text-muted)]">← Work board</button>
          {tab === 'metrics'
            ? <Guard where="Metrics" reset={state}><Metrics list={state.metrics ?? []} lines={state.completed.lines} evals={state.evals} /></Guard>
            : <Guard where="Releases" reset={state}><Completed data={state.completed} releases={state.releases} onRelease={onRelease} onDeploy={onDeploy} loadPast={pastCards} chat={chat} /></Guard>}
        </main>
      )}
      </ProjectWipe>
      {overlays}
      <StripDebug />
    </div>
  );
}

