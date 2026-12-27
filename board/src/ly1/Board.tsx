// The board (specs/BOARD.md). Its shape (T506 step two, the shell in shape/Shape.tsx): one 52 px bar (the mark, the
// project, Idea / Project / Metrics, quiet environment links, the bell, the theme), For you floating at the bottom left (a CardStack:
// Decide, Look, Run, alarms, answers), then the Ideas list beside the idea's chat and track (Idea) or the Flow map
// (Project, flow/Flow.tsx). This file builds what the shape's panes take from it: the stack, the dialogs, the members and
// the openers. The phone: the bar, the same stack and the view switch. All actions go through the board's model
// (core/board/actions.mjs).
import { motion as motionFor } from '@levain/tokens';
import { StripDebug } from './StripDebug';
import { Button, formatSpan, morphId, RelativeTime, StatusCardDialog } from '@levain/ui-react';
import { motion, useReducedMotion } from 'framer-motion';
import { Clock, Moon, Sun } from 'lucide-react';
import { Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BoardAction, BoardQuestion, BoardState, DoneLine, IdeaOpen, Live, Todo, WorkerHarness } from '../../../core/types';
import type { StateWithTitles } from '../../../core/board/card-titles';
import { openAddProject } from '../add-project/AddProject';
import { boardName, DEMO, needsTouch, project, told, type Board as BoardApi } from '../api';
import { hasDraft, reloadIfReady } from '../update';
import { useHold } from '../stack/hold';
import { droppedLine, stillWaiting, waitingCheck } from '../stack/waiting';
import { placesIn, tray, TRAY_MAX } from '../stack/tray';
import { Tray } from './Tray';
import { StackPressContext, type StackPress } from './stackPress';
import { useOpenRequests } from '../notifications';
import { DoneLineDialog, lineKey } from '../DoneLine';
import { failedText, GoneNote, slotIdea, type Slot } from '../items';
import { held as heldOpen, ideaGone, ticketGone } from '../gone';
import { Markdown, plainText } from '../markdown';
import { tag, useBoardModel } from '../model';
import type { Run } from '../../../core/types';
import { DEBUG, DebugOverlay, debugLog } from '../phone/Debug';
import { CardStack } from '../stack/CardStack';
import { slotIds, useViewed } from '../viewed';
import { olderThan, secondsSince } from '../time';
import './board.css';
import { PM_WATCH, WatchCard, WatchPanel } from './WatchPanel';
import { AgentDetails, agentOf, agentStatus, agentWord, AlarmCard, categoryMarker as categoryMarkerOf, StoppedBox, WaitBox, AnswerFace, Logo, rank, SlotFace, ticketNumber, type Agent } from './faces';
import { ruleHold } from '../../../core/board/status-line.mjs';
import { wasDropped } from '../../../core/board/drop-words.mjs';
import { actionOf } from '../../../core/board/options.mjs';
import { askDropIn } from './shape/arriving';
import { StatusIcon, StatusLabel } from './status';
import { Switcher } from './Switcher';
import { fabShown, fabStyle, useProjectWipe } from './ProjectWipe';
import { Shape, ShapeContext, wholePage } from './shape/Shape';
import { ConceptDialog, conceptKey, slugOf, type ConceptTarget } from './shape/ConceptDialog';
import { ReviewDialog, reviewKey } from './shape/ReviewDialog';
import { isShut } from './shape/IdeaChat';
import { cardIdeaMarker } from './shape/IdeaChip';
import { TrackOpenContext, type TrackOpen } from './shape/Track';
import { isCutVersion, releaseLine } from '../release-lists';
import { AgentsContext } from './shape/CardFace';
import { ConnectionNotices, useOffline } from './Offline';
import { PoolRow } from './PoolSettings';
import { WorkerList } from './shape/WorkerList';
import { NotifyBell, type NoticeCard } from './NotifyBell';
import { noticesFor } from '../notices';
import { closesWhole, fits, IdeaActions, sameNote, Thumbs, TodoFields } from './TodoDialog';
import { DialogBody } from '../dialog';
import { FromQuestion, QuestionActions } from './QuestionActions';
import { FromRule, lifted, useRuleRequests } from '../passage';
import { CardChat, type CardAct, type ChatBrief, type Filed } from './CardChat';
import { QuestionThread, settleActs } from './QuestionThread';
import { lastOf } from '../apply.mjs';
import { chatUnread } from '../../../core/board/unread.mjs';
import { PmStrip } from './PmLog';
import { PmPanel } from './PmPanel';
import type { FlowPm } from '../flow/PmStop';
import { CardHistory, CardNow, landedIn, turnOf } from '../flow/StopList';
import { codeOf, elapsed, stations, stoppedCards } from '../flow/model';
import { RestartConfirm } from './RestartPm';
import { PmContextBar } from './context';
import { SilenceActions } from './SilenceActions';
import { pmOf } from '../vitals';
import { Wordmark } from './Wordmark';
import { AddMenu, type Preset } from './AddMenu';
import { Guard } from '../boundary';
import { closes } from '../windows';

const narrowQuery = () => window.matchMedia('(max-width: 767px)');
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

export function useNarrow() {
  const [narrow, setNarrow] = useState(() => narrowQuery().matches);
  useEffect(() => {
    const q = narrowQuery(), on = () => setNarrow(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** How long a press on a For you card waits, with Undo, before it goes (T804: about 5 s). */
const HOLD_MS = 5000;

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
  // (what came from a Knowledge rule has the rule beside its words, not in them: T874)
  const state = useMemo(() => lifted(wipe.shown), [wipe.shown]);
  const heading = board.switching || liveState.project.name;
  const pageBuilt = usePageBuilt();
  const reduce = useReducedMotion();
  const narrow = useNarrow();
  // opened from the chat (its Open): plainly. The dialog takes another id, so it shares nothing with the track's row,
  // which stays in its place
  const [plain, setPlain] = useState(false);
  const plainId = plain ? '-plain' : '';
  const m = useBoardModel(board, state, live);
  // the header's Reload found the new page not there yet (T62): the note stays and says so
  const [notYet, setNotYet] = useState(false);
  const shift = motionFor('shift', reduce);
  // T62: a part that throws shows a line with Reload in its place; the rest of the board stays (boundary.tsx)
  const g = (where: string, node: ReactNode, float = false) => <Guard where={where} reset={state} float={float}>{node}</Guard>;

  /* ----- a Parked note's dialog (a card still a note, opened from its idea's track) ----- */
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [shownNote, setShownNote] = useState<Todo | null>(null);
  const note = m.todo.find(t => t.id === openNote) ?? null;
  if (note && note !== shownNote) setShownNote(note);
  // T292: an idea queued, started or taken off while open stays, saying where it went; what's typed then isn't saved
  const noteHeld = heldOpen(openNote, note, shownNote, t => t.id);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<string[]>([]);
  const [noteBusy, setNoteBusy] = useState(false);
  useEffect(() => { if (note) { setDraft(note.text); setDraftImages(note.images ?? []); } }, [openNote]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNote = () => {
    if (noteHeld.gone) return;
    const t = shownNote, text = draft.trim(), images = draftImages;
    if (t?.id && text && fits(text) && !sameNote(t, { text, images })) {
      return board.act({ kind: 'edit', id: t.id, text, images }, s => ({ ...s, todo: s.todo.map(x => (x.id === t.id ? { ...x, text, images } : x)) }));
    }
  };
  const closeNote = () => { void saveNote(); setOpenNote(null); };
  // the edit lands first, so a Queue or Start carries what the dialog shows (its images too) to the bell
  const noteAct = (fn: () => void) => { const saved = saveNote(); setOpenNote(null); if (saved) void saved.then(fn); else fn(); };

  /* ----- cards: the faces live in faces.tsx (one place, so a new card design swaps in whole) ----- */
  // a Queued line opens in a plain dialog: its text, Nudge, and Park (T541: back to the Ideas list's Parked)
  const [openTicket, setOpenTicket] = useState<string | null>(null);
  const [shownTicket, setShownTicket] = useState<Todo | null>(null);
  const ticketOpen = m.queued.find(t => t.id === openTicket) ?? null;
  if (ticketOpen && ticketOpen !== shownTicket) setShownTicket(ticketOpen);
  // T292: one taken, moved back to Ideas or taken off while open stays, saying where it went
  const ticketHeld = heldOpen(openTicket, ticketOpen, shownTicket, t => t.id);
  // a held card's "Waiting for" chips (T116): each card's state, and its opener while it's on the board: a queued one
  // opens its dialog, a started or carried one its member's card
  const openCard = (id: string) => {
    if (m.queued.some(t => t.id === id)) return () => setOpenTicket(id);
    const who = state.progress?.stages?.[id]?.who;
    return who && m.working.some(p => tag(p) === who) ? () => openAgentOn(who, id) : undefined;
  };
  // a card's category label (T213): the categories, each card's (a queued card's own, a started one's from `of`), and its
  // change from the label's menu; none on a server before it
  const pickCategory = (id: string) => (category: string) => void board.act({ kind: 'category', id, category }, s => ({
    ...s, next: s.next.map(x => (x.id === id ? { ...x, category } : x)), ...(s.categories ? { categories: { ...s.categories, of: { ...s.categories.of, [id]: category } } } : {}),
  }));
  const categoryMarker = (id: string | undefined, queued?: Todo) => categoryMarkerOf(state, id, pickCategory, queued);
  // the members, exceptions first (waiting on you, blocked, silent), then the PM's order. The PM isn't one: its dialog
  // opens from its strip's head
  const agents = m.working.filter(p => tag(p) !== 'PM').map(p => agentOf(p, state, live)).map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map(x => x.a);
  const pmPerson = state.work.people.find(p => tag(p) === 'PM');
  const pmAgent = pmPerson ? agentOf(pmPerson, state, live) : null;
  const dialogAgents = pmAgent ? [...agents, pmAgent] : agents;
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  // T836: the card its dialog was opened for, which its member may have left for another
  const [agentCard, setAgentCard] = useState<string | null>(null);
  // T828: a member now on other cards has left this one, which opens as its own
  const movedOn = (who: string, id: string) => { const codes = agents.find(a => a.who === who)?.codes; return !!codes?.length && !codes.includes(id) && !!aloneCard(id); };
  const openAgentOn = (who: string, card: string | null = null) => {
    if (card && movedOn(who, card)) return setOpenAlone(card);
    setAgentCard(card); setOpenAgent(who);
  };
  // Watch (T289): the hidden member whose screen is open, if any
  const [watching, setWatching] = useState<string | null>(null);
  const watchOf = (who: string) => (state.hidden?.includes(who) ? () => setWatching(who) : undefined);
  // Watch on a card (T570), from its window: its member's screen while it works on it, else its story
  const [watchingCard, setWatchingCard] = useState<string | null>(null);
  // T828: a card being built or in review that no member here carries (its member has left, or is on another card): its own small dialog
  const [openAlone, setOpenAlone] = useState<string | null>(null);
  const [shownAlone, setShownAlone] = useState<{ id: string; text: string } | null>(null);
  const aloneCard = (id: string | null) => [...(state.inReview ?? []), ...(state.progress?.started ?? [])].find(c => c.id === id)
    ?? (id && state.landingProgress?.cards.includes(id) ? { id, text: (state as StateWithTitles).cardTitles?.now[id] || 'No title yet' } : null); // T1064: only the landing round names it
  const aloneOpen = aloneCard(openAlone);
  if (aloneOpen && (aloneOpen.id !== shownAlone?.id || aloneOpen.text !== shownAlone.text)) setShownAlone(aloneOpen);
  const aloneHeld = heldOpen(openAlone, aloneOpen, shownAlone, c => c.id);
  // the dialog keeps the last agent it showed while it closes (by name: agentOf makes a new object every render)
  const [shownWho, setShownWho] = useState<string | null>(null);
  if (openAgent && openAgent !== shownWho) setShownWho(openAgent);
  const agentOpen = dialogAgents.find(a => a.who === openAgent) ?? null;
  // T292: a member that finishes while its dialog is open: the dialog keeps its last details and says so
  const lastAgent = useRef<Agent | null>(null);
  if (agentOpen) lastAgent.current = agentOpen;
  const shownAgent: Agent | null = dialogAgents.find(a => a.who === shownWho) ?? (lastAgent.current?.who === shownWho ? lastAgent.current : null);
  const agentHeld = heldOpen(openAgent, agentOpen, shownAgent, a => a.who);

  /* ----- the designer's stack (D240): their work, Decide, Look, Run and the watchdog's alarms ----- */
  type Work = { key: string; it?: Slot; alarm?: Run; answer?: BoardQuestion };
  // the PM's context warning (T47) shows the context as a bar: the live reading when there is one, else the one it was raised at
  const pm = pmOf(state, live);
  // T808: the PM's stop on the Flow map (flow/PmStop.tsx) opens the PM's strip in a panel of its own (PmPanel.tsx)
  const [pmOpen, setPmOpen] = useState(false);
  const pmStopRef = useRef<SVGGElement | HTMLButtonElement>(null);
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
  const answerNow = useRef(openAnswer);
  answerNow.current = openAnswer;
  const work: Work[] = [
    ...(state.watch?.runs ?? []).map(r => ({ key: 'alarm-' + r.id, alarm: r })),
    ...m.slots.map(it => ({ key: it.id, it })),
    // answers last: nothing waits on them, and what blocks work keeps the front
    ...m.answered.map(q => ({ key: 'answer-' + q.id, answer: q })),
  ];
  // a notification's: a look opens over the current view, even when the request names its paired decision; other work
  // still takes the designer to its feature (T539). For you's own cards open where you are (T1045)
  const workTarget = (slot?: Slot): Pick<AskedFor, 'view' | 'idea'> =>
    slot?.kind === 'look' || slot?.kind === 'pair' ? { view: 'current' } : { idea: slot && slotIdea(state, slot) };
  // a notification's tap (T59): the item it names opens once it is on the board (another project's loads first), in
  // its view (T541): a member's dialog over Project; Your work as a tap on its card,
  // else over the view open (Project from Knowledge or Metrics); an idea's own id (a Brainstorm's) picks it
  const [askedId, setAsked] = useState<string | null>(null), asked = askedId && (state.joined?.[askedId] ?? askedId); // one joined to another opens that one (T1031)
  useOpenRequests(setAsked);
  const askedWork = asked ? work.find(w => w.alarm?.id === asked || w.it?.id === asked || (w.it?.kind === 'pair' && w.it.decide.id === asked)) : undefined;
  const askedFor: AskedFor | undefined = !asked ? undefined
    : agents.some(a => a.who === asked) ? { view: 'project', go: () => openAgentOn(asked) }
    : askedWork ? { ...workTarget(askedWork.it), go: () => openWork(askedWork.key) }
    : m.trayView.entries.some(e => e.answers.some(x => x.id === asked)) ? { view: 'current', go: () => { tray.point(boardName(), asked); } } // it waits in the tray (T1011)
    : (state.ideas ?? []).some(i => i.id === asked) || wasDropped(state.dropped, asked) ? { idea: asked, go: () => {} } // a dropped one's chat says so (T1028)
    : state.cardChats?.[asked] ? { view: 'current', go: () => cardAt(asked)?.go() } // an answer in a card's chat (T1031)
    : m.allQuestions.some(q => q.id === asked) ? { view: 'current', go: () => openWork('answer-' + asked) } : undefined; // a question no idea has: a card's answer, an Assess (T1031)
  // every stack card is one compact size (D241), so the piles read evenly; a tap opens the rest in its dialog
  const workCard = (w: Work) => (w.it ? <SlotFace s={w.it} /> : w.answer ? <AnswerFace q={w.answer} /> : <AlarmCard r={w.alarm!} context={contextOf(w.alarm!)} />);
  // the stack's head carries its glyph: the dot ring, amber when an item in it blocks running work
  const stackIcon = <StatusIcon status={m.items.some(it => it.kind === 'decide' && !!it.d.blocks) ? 'stack-blocks' : 'stack'} decorative />;
  const stale = !state.work.updated || olderThan(state.work.updated, 0.25);
  // the bar is gone (T75), and the header's "updated … ago" with its dot (D-T75completed): what's wrong is a card in the
  // bell's popover (NotifyBell.tsx, notices.ts), the bell in the header beside the theme on every tab and the phone's
  // header. Builds running makes none (the Flow map shows them). The new version's card keeps its Reload
  // offline (T173): the socket down 3 s or more; a blip says nothing, here or in the bell
  const offline = useOffline(board.connected);
  const notices: NoticeCard[] = noticesFor({
    demo: DEMO, updated, stale: stale && { at: state.work.updated, ago: formatSpan(secondsSince(state.work.updated)) }, sync: state.sync,
    connected: !offline, error: board.error, doorbell: state.doorbell, unsigned: state.unsignedOpen,
  }).map(n => (n.key === 'unsigned' ? { ...n, action: <> <a href={`/keys?project=${encodeURIComponent(state.project.name)}`} className="underline underline-offset-2">Look at them</a></> } : n.key !== 'updated' ? n : { ...n, action: (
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
  // opening a full card while a press waits: its own card's press is withdrawn (the full card answers it now), another
  // card's goes at once; either way nothing is answered twice (there, then by the held press)
  // (every opener of a For you item comes through here: the stack, a notification's tap, a card's link)
  const openWork = (k: string) => {
    const mine = hold.withdraw(k);
    void hold.flush();
    if (k.startsWith('alarm-')) setOpenAlarm(k); else if (k.startsWith('answer-')) setOpenAnswer(k.slice(7)); else m.setOpen(k);
    // the withdrawn press is said on the full card (after the open, which forgets the last card's line)
    if (mine) m.setFailed({ key: k, label: mine.label, why: '', withdrawn: true });
  };
  // answering from a For you card (T804, T806): a press waits 5 s in the page with Undo (stack/hold.ts), then goes
  // through the full card's own action (told: keepalive when the page is going); one that didn't go opens the full card
  // with the reason. The full card opens at once instead for what can't stand alone: Needs work (it needs words), words
  // or images kept for the item (they'd go with it), a pair, and a look whose full card hasn't been opened yet
  const hold = useHold(HOLD_MS);
  const [lookedAt] = useState(() => new Set<string>());
  if (workOpen) lookedAt.add(workOpen);
  // a held press whose card left For you meanwhile (answered or cleared on another screen) is dropped, never sent over
  // that answer; the bar says so a moment. Its own board only: one switched away from still goes, to its own project
  const heldOn = useRef('');
  const [dropped, setDropped] = useState<string | null>(null);
  const workKeys = work.map(w => w.key).join('\n');
  useEffect(() => {
    const p = hold.pending;
    if (!p || heldOn.current !== state.project.name || work.some(w => w.key === p.key)) return;
    hold.undo();
    setDropped(droppedLine(p.key, p.label, stillWaiting(state, p.key)));
  }, [workKeys, hold.pending, state.project.name]); // eslint-disable-line react-hooks/exhaustive-deps -- `work` by its keys
  useEffect(() => {
    if (!dropped) return;
    const t = setTimeout(() => setDropped(null), 8000);
    return () => clearTimeout(t);
  }, [dropped]);
  const holdPress = (key: string, label: string, run: () => unknown, approves?: { id: string; text: string }, at = project()) => {
    heldOn.current = state.project.name;
    // one that didn't go opens its full card, on its own board only; after a switch the bar says it, naming that board
    const failed = (error?: string) => {
      const why = error ? error.replace(/[.\s]+$/, '') + '.' : 'The board couldn’t be reached.';
      if (project() !== at) return setDropped(`“${label}” not sent${at && ` in ${at}`}: ${why}`);
      m.setFailed({ key, label, why });
      if (key.startsWith('answer-')) setOpenAnswer(key.slice(7));
      else if (key.startsWith('alarm-')) setOpenAlarm(key);
    };
    // this page may not have heard of an answer from another screen (its socket quiet, or that answer only just in), and
    // the server takes the later one: the board is asked again just before the press goes. The preview has no server
    const check = DEMO ? undefined : waitingCheck(key, () => board.fresh(at),
      () => setDropped(droppedLine(key, label) + (project() !== at && at ? ` in ${at}` : '')), () => failed());
    hold.hold(key, label, away => told(run, away, at).then(r => {
      // T1011: it waits in the tray, or the tray says why not; the bar says so too, as the open deck lies over the tray
      const v = tray.view(boardName(at));
      if (r.held) setDropped(v.notes.length ? 'Not added' : `Tray: ${placesIn(v)} of ${TRAY_MAX}`);
      else if (!r.ok) failed(r.error);
      return r.ok;
    }), undefined, check);
    // T1011: one that needs the key goes into the tray at once: its Take out is the second thought Undo gives
    if (approves) void needsTouch({ kind: 'answer', ...approves }, at).then(yes => { if (yes) hold.sendNow(key); });
  };
  // an answer's Park: and Drop: options, and an old one's Decided: (T858, T1027), on the last answer of a thread that is an idea's
  // (a plain reply on a Done one, as in its chat)
  const settles = (q: BoardQuestion) => (state.ideas ?? []).some(i => i.id === q.id && (i.state !== 'done' || !!i.aside));
  const isParked = (q: BoardQuestion) => (state.ideas ?? []).some(i => i.id === q.id && i.state === 'parked');
  // the card a chat made (T1053), opened wherever it is by now: queued, being built, done
  const openMade = (id: string) => { const card = cardAt(id); return card && (() => { closeAnswer(); card.go(); }); };
  const answerActs = (q: BoardQuestion, key = 'answer-' + q.id) => (
    <QuestionActions q={q} idea={ideaOf(q.idea)} task={ideaOf(q.task)} study={ideaOf(q.study)} onOpenIdea={openIdea}
      archive={() => holdPress(key, 'Archive', () => m.archive(q.id))}
      unarchive={() => holdPress(key, 'Unarchive', () => m.unarchive(q.id))}
      dismiss={() => holdPress(key, 'Dismiss', () => m.dismissQuestion(q.id))}
      makeIdea={o => holdPress(key, o ?? 'Save for later', () => m.makeIdea(q.id, q.id, o))}
      makeTask={o => holdPress(key, o ?? 'Make a task', () => m.makeTask(q.id, q.id, o))}
      makeStudy={o => holdPress(key, o ?? 'Make a study', () => m.makeStudy(q.id, q.id, o))}
      settle={settles(q) ? o => { if (actionOf(o).kind === 'drop') askDropIn(q.id); else holdPress(key, o, () => m.settleIdea(q.id, lastOf(q).id, o)); } : undefined} parked={isParked(q)}
      respond={async text => { holdPress(key, text, () => m.respond(q.id, text)); return true; }}
      reply={() => openWork(key)} openCard={openMade} />
  );
  // an item opens over the section you are in, whatever idea it is of (T1045): its card, or a button on it that needs the full card
  const press: StackPress = {
    pending: hold.pending, undo: hold.undo, answerActions: q => answerActs(q), alarmActions: r => alarmActs(r, 'alarm-' + r.id),
    press: (key, it, c, alone) => {
      if (c.answer === null || !alone || hasDraft(state.project.name, it.id) || (it.kind === 'look' && !lookedAt.has(key))) return openWork(key);
      const sends = c.answer;
      holdPress(key, c.letter ? `${c.letter}. ${c.label}` : c.label, () => m.answer(it.id, sends), { id: it.id, text: sends });
    },
  };
  const stack = (
    <StackPressContext.Provider value={press}>
      <CardStack label="For you" icon={stackIcon} variant="floating" key={state.project.name}
        titleOf={w => w.it ? (w.it.kind === 'pair' ? w.it.look.title : w.it.title) : w.answer?.text ?? w.alarm?.title ?? w.alarm?.what ?? w.key} items={work} getKey={w => w.key} renderItem={workCard}
        openKey={workOpen} layoutId={k => morphId(k)} onOpen={openWork}
        onEvent={debugLog} onShown={setFaceUp} readScope={state.project.name} readKey={w => (w.answer ? `${w.key}:${lastOf(w.answer).id}` : w.key)} isRead={w => !!w.answer && !chatUnread(w.answer)} onClose={() => void hold.flush()} note={dropped ?? undefined} />
    </StackPressContext.Provider>
  );
  const hidden = state.queue.hidden && Object.keys(state.queue.hidden).length > 0 && (
    <p className="type-caption mx-lg mt-sm text-[var(--color-text-faint)]">Hidden until the PM checks them: {Object.entries(state.queue.hidden).map(([id, why]) => `${id} (${why})`).join('; ')}</p>
  );


  const themeButton = (
    <button type="button" onClick={onTheme} aria-label={dark ? 'Light mode' : 'Dark mode'} title="Light or dark"
      className="inline-flex h-7 w-12 shrink-0 items-center rounded-full border border-[var(--color-border-subtle)] px-[3px]">
      <motion.span layout transition={shift} className={'grid size-5 place-items-center rounded-full bg-[var(--color-text-emphasis)] text-[var(--color-surface-canvas)] ' + (dark ? 'ml-auto' : '')}>
        {dark ? <Moon size={12} /> : <Sun size={12} />}
      </motion.span>
    </button>
  );
  // the name is the switcher's button (LY4), with one project too, for its Add a project (T959); plain text in a sample of one
  const picker = state.projects.length > 1 || !DEMO
    ? <Switcher current={heading} projects={state.projects} onAdd={DEMO ? undefined : openAddProject} />
    : <span className="truncate text-[12px]! leading-[20px]! font-semibold!">{heading}</span>;
  // the desktop's brand; the phone's is PhoneBrand (T112: the logo slides away for the menu icon), Shape.tsx's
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
  // a Brainstorm is an idea (T541, step 3): its link picks the idea, its chat in Idea view; an Ask opens its answer
  const openQuestion = (id: string) => {
    if (openNote) closeNote(); setOpenTicket(null);
    if ((state.ideas ?? []).some(i => i.id === id)) setAsked(id); else openWork('answer-' + id);
  };
  // the card chats (T453): their briefs on the state, their actions the board's
  const chats = state.cardChats as Record<string, ChatBrief> | undefined;
  // a press on a rule's link (T874): what is open over the page closes, and Shape opens the reader at the rule
  useRuleRequests(() => { if (openNote) closeNote(); if (openAnswer) closeAnswer(); setOpenTicket(null); setOpenAgent(null); setOpenAlone(null); setOpenDone(null); setOpenDoc(null); });
  const cardAct: CardAct = a => board.act(a as unknown as BoardAction);
  // a Task or Idea card's own words, its chat's first message (T482)
  const filedOf = (t: Todo): Filed => ({ id: t.id!, text: t.text, images: t.images, at: t.at });
  const shownAssessment = shownNote ? m.assessmentOf(shownNote.id!) : undefined;
  const assessing = !!shownAssessment && !shownAssessment.answer;
  const noteDialog = shownNote && (
    <StatusCardDialog id={'note-' + shownNote.id + plainId} open={noteHeld.open} onClose={closes('note', closeNote)} number={shownNote.id} kind={{ label: <StatusLabel status="todo" /> }}
      title={shownNote.text.split('\n')[0]} markers={[cardIdeaMarker(state, [shownNote.id]), { icon: Clock, label: <RelativeTime at={shownNote.at} />, title: 'parked ' + formatSpan(secondsSince(shownNote.at)) + ' ago' }]}>
      <CardChat key={'chat-' + shownNote.id} ids={[shownNote.id!]} chats={chats} act={cardAct} narrow={narrow} bodyClass="space-y-sm"
        filed={filedOf(shownNote)}
        footer={noteHeld.gone ? <div data-dialog-actions><GoneNote why={ideaGone(shownNote, state)} /></div> : <IdeaActions ok={fits(draft) && !noteBusy} assessing={assessing} queue={() => noteAct(() => void m.queue(shownNote.id!))}
        assess={() => noteAct(() => void m.assess(shownNote.id!))} start={() => noteAct(() => void m.start(shownNote.id!))} drop={() => noteAct(() => void m.drop(shownNote.id!))} />}>
      <fieldset disabled={noteHeld.gone} className="contents" data-saves-itself={closesWhole(shownNote, { text: draft, images: draftImages }, { gone: !!noteHeld.gone, busy: noteBusy }) || undefined}>
      <TodoFields id={'todo-' + shownNote.id} text={draft} onText={setDraft} onBlur={() => void saveNote()} images={draftImages} onBusy={setNoteBusy}
        onImages={setDraftImages} />
      </fieldset>
      <FromRule of={shownNote} />
      {shownNote.question && <FromQuestion id={shownNote.question} known={m.allQuestions.some(q => q.id === shownNote.question)} onOpen={openQuestion} />}
      </CardChat>
    </StatusCardDialog>
  );
  // an agent's dialog: the card grows into it; its details as round 2 listed them
  // a blocking wait's key only: a wait on a Your work item never repeats, so has no Silence (T222)
  const agentSilence = shownAgent?.wait?.key;
  const agentCards = !shownAgent || shownAgent.pm ? [] : agentCard ? [agentCard] : shownAgent.codes; // the card pressed, else each of its own
  const agentDialog = shownAgent && (
    <StatusCardDialog id={'agent-' + shownAgent.who + plainId} open={agentHeld.open} onClose={closes('member', () => setOpenAgent(null))} number={[shownAgent.who, ...shownAgent.codes].join(' · ')}
      kind={{ label: <StatusLabel status={agentStatus(shownAgent)}>{agentWord(shownAgent)}</StatusLabel> }} title={shownAgent.title || (shownAgent.pm ? 'The PM' : '')}
      markers={!shownAgent.pm ? [cardIdeaMarker(state, shownAgent.codes), ...categoryMarker(shownAgent.ticket ?? undefined)] : undefined}>
      {/* the card's chat (T453): one per code, a switch when the member has two; the PM's own strip has none */}
      <CardChat key={'chat-' + shownAgent.who} ids={shownAgent.pm ? [] : shownAgent.codes} chats={chats} act={cardAct} narrow={narrow}
        footer={<>
          {agentHeld.gone && <div data-dialog-actions><GoneNote why={`${shownAgent.who} has left Build and Deploy.`} /></div>}
          {!agentHeld.gone && agentSilence && <SilenceActions key={agentSilence} k={agentSilence} until={state.silences?.[agentSilence]} silence={board.silence} />}
        </>}>
        {/* its Silence row below says until when */}
        {shownAgent.wait && <WaitBox wait={shownAgent.wait} state={state} onOpenCard={openCard} />}
        {/* T836: why the card stopped, where its member's wait doesn't say */}
        {!shownAgent.pm && stoppedCards(state, [...shownAgent.codes, ...(agentCard ? [agentCard] : [])]).map(c => <StoppedBox key={c.id} id={c.id} reason={c.reason!} ago={elapsed(c.age)} />)}
        {!shownAgent.pm && <WatchCard codes={agentCard && shownAgent.codes.includes(agentCard) ? [agentCard] : shownAgent.codes} state={state} onWatch={setWatchingCard} />}
        {agentCards.map(id => <Fragment key={id}><CardNow state={state} id={id} member /><CardHistory id={id} project={state.project.name} named={agentCards.length > 1} /></Fragment>)}
        <AgentDetails a={shownAgent} />
        {!shownAgent.pm && (state.progress?.started ?? []).filter(t => shownAgent.codes.includes(t.id)).map(t => <FromRule key={t.id} of={t} />)}
      </CardChat>
    </StatusCardDialog>
  );
  // T828: the member dialog's header, stopped box and chat, for a card with no member to show
  const aloneStop = shownAlone && stations(state).flatMap(s => s.cards).find(c => c.id === shownAlone.id && c.reason);
  const aloneDialog = shownAlone && (
    <StatusCardDialog id={'card-' + shownAlone.id + plainId} open={aloneHeld.open} onClose={closes('card', () => setOpenAlone(null))} number={shownAlone.id}
      kind={{ label: aloneStop ? <StatusLabel status="blocked">Stopped</StatusLabel> : <StatusLabel status="idle">{state.inReview?.some(c => c.id === shownAlone.id) ? 'In review' : state.progress?.stages?.[shownAlone.id]?.nobody ? 'Not started' : state.landingProgress?.cards.includes(shownAlone.id) ? 'Landing' : 'Started'}</StatusLabel> }}
      title={shownAlone.text} markers={[cardIdeaMarker(state, [shownAlone.id]), ...categoryMarker(shownAlone.id)]}>
      <CardChat key={'chat-' + shownAlone.id} ids={[shownAlone.id]} chats={chats} act={cardAct} narrow={narrow}
        footer={aloneHeld.gone && <div data-dialog-actions><GoneNote why="This card has left Build and Deploy." /></div>}>
        {aloneStop && <StoppedBox id={aloneStop.id} reason={aloneStop.reason!} ago={elapsed(aloneStop.age)} />}
        <WatchCard codes={[shownAlone.id]} state={state} onWatch={setWatchingCard} />
        <CardNow state={state} id={shownAlone.id} />
        <CardHistory key={'history-' + shownAlone.id} id={shownAlone.id} project={state.project.name} />
        <FromRule of={state.progress?.started?.find(t => t.id === shownAlone.id)} />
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
  const stuckOf = (r: Run) => (r.id === 'W-pm-prompt' && pm?.stuck ? pm.stuck : undefined);
  /** Whether an alarm has a button of its own below (alarmActs): one that has needs a response (windows.ts, T1052). */
  const alarmAsks = (r: Run) => r.auto !== 'pm-guard' || r.dismiss !== false || !!stuckOf(r);
  /** An alarm's actions (T806: the same on its For you card, `card` its key there, with Dismiss held like an answer):
   *  Silence, Restart anyway for the PM stuck at a prompt, Dismiss. */
  const alarmActs = (r: Run, card?: string) => {
    const stuck = stuckOf(r);
    return <>
      {r.auto !== 'pm-guard' && <SilenceActions key={'Alarm:' + r.id} k={'Alarm:' + r.id} until={state.silences?.['Alarm:' + r.id]} silence={board.silence} />}
      {(r.auto === 'suite' || r.dismiss !== false || stuck) && (
        <div className="flex flex-wrap gap-3xs" data-dialog-actions>
          {/* the PM stuck at a prompt (T171's alarm, T172): Restart anyway, after the same confirmation as the vitals'; from
              the card its dialog opens under the confirmation, so a refusal has somewhere to say why */}
          {stuck && <Button size="sm" variant="danger" onClick={() => { if (card) openWork(card); setForceRefused(''); setForcing(true); }}>Restart anyway</Button>}
          {r.dismiss !== false && <Button size="sm" variant="outline" onClick={card ? () => holdPress(card, 'Dismiss', () => m.dismiss(r.id)) : () => { setOpenAlarm(null); void m.dismiss(r.id); }}>Dismiss</Button>}
        </div>
      )}
    </>;
  };
  const alarmDialog = shownAlarm && (
    <StatusCardDialog id={'alarm-' + shownAlarm.id} open={alarmHeld.open} onClose={closes(alarmHeld.gone || !alarmAsks(shownAlarm) ? 'alarm-cleared' : 'alarm', () => { if (m.failed?.key.startsWith('alarm-')) m.setFailed(null); setOpenAlarm(null); })}
      number={shownAlarm.id} kind={{ label: shownAlarm.tone === 'warning' ? <StatusLabel status="warning" /> : <StatusLabel status="blocked">Needs you</StatusLabel> }} title={shownAlarm.title ?? plainText(shownAlarm.what)}>
      {/* an alarm's words carry long unbroken paths (the red card's log): they wrap, never run past the edge (T156) */}
      <DialogBody className="space-y-sm [overflow-wrap:anywhere]">
      {contextOf(shownAlarm) ? <div className="type-body-sm" data-alarm-context><PmContextBar n={contextOf(shownAlarm)!} /></div> : null}
      {shownAlarm.title && shownAlarm.what && <Markdown text={shownAlarm.what} className="type-body text-[var(--color-text-secondary)]" />}
      {shownAlarm.note && <Markdown text={shownAlarm.note} className="type-body-sm text-[var(--color-text-secondary)]" />}
      {shownAlarm.commands.length > 0 && (
        <div className="space-y-3xs">{shownAlarm.commands.map(c => <code key={c} className="type-body-sm block overflow-x-auto whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-3xs font-mono">{c}</code>)}</div>
      )}
      {forceRefused && shownAlarm.id === 'W-pm-prompt' && <p className="type-body-sm text-[var(--color-text-secondary)]" data-force-refused>Can't restart: {forceRefused}</p>}
      </DialogBody>
      {alarmHeld.gone && <div data-dialog-actions><GoneNote why="This has cleared." /></div>}
      {m.failed?.key === 'alarm-' + shownAlarm.id && <p role="alert" data-answer-failed className="type-body-sm rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">{failedText(m.failed)}</p>}
      {!alarmHeld.gone && alarmActs(shownAlarm)}
    </StatusCardDialog>
  );
  // kept out of the alarm's dialog so it stays mounted as that dialog closes on success
  const forceConfirm = <RestartConfirm open={forcing && !!(stuckAlarm ?? pm?.stuck)} onClose={() => setForcing(false)} onConfirm={forceFromAlarm} stuck={stuckAlarm ?? pm?.stuck ?? undefined} />;
  const rule = turnOf(shownTicket?.hold) ?? ruleHold(shownTicket?.hold); // T914: its words name the card it waits for; T1051: or why it waits its turn
  const ticketDialog = shownTicket && (
    <StatusCardDialog id={'ticket-' + shownTicket.id + plainId} open={ticketHeld.open} onClose={closes('ticket', () => setOpenTicket(null))} number={ticketNumber(shownTicket)} kind={{ label: <StatusLabel status="queued" /> }}
      title={shownTicket.text.split('\n')[0]} markers={[cardIdeaMarker(state, [shownTicket.id]), ...categoryMarker(shownTicket.id, shownTicket), { icon: Clock, label: <RelativeTime at={shownTicket.at} />, title: 'queued ' + formatSpan(secondsSince(shownTicket.at)) + ' ago' }]}>
      <CardChat key={'chat-' + shownTicket.id} ids={[shownTicket.id!]} chats={chats} act={cardAct} narrow={narrow} filed={filedOf(shownTicket)}
        footer={ticketHeld.gone ? <div data-dialog-actions><GoneNote why={ticketGone(shownTicket, state)} /></div> : (
      <div className="flex flex-wrap gap-3xs" data-dialog-actions>
        <Button size="sm" variant="primary" onClick={() => { setOpenTicket(null); void m.nudge(shownTicket.id!); }}>Nudge</Button>
        <Button size="sm" variant="outline" onClick={() => { setOpenTicket(null); void m.unqueue(shownTicket.id!); }}>Park</Button>
      </div>)}>
      {!rule && !!shownTicket.hold?.after?.length && <p className="type-body text-[var(--color-text-secondary)]" data-waits-for>Waits for {shownTicket.hold.after.join(', ')}</p>}
      {shownTicket.hold && <p className="type-body text-[var(--color-text-secondary)]" data-hold><span className="flag waiting">{rule?.what ?? 'Waiting'}</span>: {rule?.why ?? shownTicket.hold.reason}</p>}
      {shownTicket.text.includes('\n') && <p className="type-body whitespace-pre-wrap text-[var(--color-text-secondary)]">{shownTicket.text.split('\n').slice(1).join('\n').trim()}</p>}
      <FromRule of={shownTicket} />
      <Thumbs images={shownTicket.images} />
      {shownTicket.question && <FromQuestion id={shownTicket.question} known={m.allQuestions.some(q => q.id === shownTicket.question)} onOpen={openQuestion} />}
      {shownTicket.id && <CardHistory key={'history-' + shownTicket.id} id={shownTicket.id} project={state.project.name} />}
      </CardChat>
    </StatusCardDialog>
  );
  // the + window at the board's bottom-right (AddMenu.tsx): Task and Ask (T259, D-T259menu, T538)
  // a study's New task (T541, from its chat's bar): the + window opens on Task, the study's line in its draft
  const [preset, setPreset] = useState<Preset | undefined>(undefined);
  const newTask = (text: string) => setPreset(p => ({ text, n: (p?.n ?? 0) + 1 }));
  // T621: the + hides while the board under it is gone (a switch's wipe-out, its loader, a wipe-in turned back), and
  // comes back with the board wiping in (ProjectWipe.tsx fabShown/fabStyle); hidden, it's inert
  const addMenu = (
    <div data-fab-wrap={fabShown(wipe.phase) ? 'shown' : 'hidden'} style={fabStyle(wipe.phase, !!reduce)} inert={!fabShown(wipe.phase) || undefined} aria-hidden={!fabShown(wipe.phase) || undefined}>
      <AddMenu project={state.project.name} addTask={m.addTask} ask={m.ask} workerHarness={state.workerHarness} harnesses={state.harnesses} pm={pm} pmConfig={state.pmConfig} preset={preset} />
    </div>
  );
  // the worker count (MP1) and default worker harness (T414): a row in the PM's panel (T856)
  const savePool = (size: number) => void board.act({ kind: 'pool', size }, s => ({ ...s, pool: size }));
  const saveWorkerHarness = (harness: WorkerHarness) => void board.act({ kind: 'worker-harness', harness }, s => ({ ...s, workerHarness: harness }));
  const poolProps = {
    pool: state.pool ?? 4, onSave: savePool,
    workerHarness: state.workerHarness ?? 'pm', onSaveHarness: saveWorkerHarness,
    harnesses: state.harnesses, pmHarness: pm?.harness ?? state.pmConfig?.harness ?? 'claude',
  };
  const answerOpen = m.allQuestions.find(q => q.id === openAnswer) ?? null;
  const shownAnswer = m.allQuestions.find(q => q.id === shownAnswerId) ?? null;
  // an Ask answer closed (T406 step 3): no longer new, on every screen, and still in For you until it's acted on (T1048);
  // not a brainstorm's, which its chat reads, nor one with nothing new
  const closeAnswer = () => {
    const q = answerOpen;
    if (q && !q.brainstorm && chatUnread(q)) void m.markRead(q.id);
    if (m.failed?.key.startsWith('answer-')) m.setFailed(null);
    setOpenAnswer(null);
  };
  // a question still waiting on the PM (T80): read only, the thread's chat (T230) with "Waiting for the PM", no actions
  const waitingDialog = shownAnswer && !shownAnswer.answer && (
    <StatusCardDialog id={'answer-' + shownAnswer.id} open={!!answerOpen} onClose={closes('question', closeAnswer)} number={shownAnswer.id}
      kind={{ label: <StatusLabel status="ask">Question</StatusLabel> }} title={shownAnswer.text.split('\n')[0]}
      markers={[{ icon: Clock, label: <RelativeTime at={shownAnswer.at} />, title: 'asked ' + formatSpan(secondsSince(shownAnswer.at)) + ' ago' }]}>
      <QuestionThread q={shownAnswer} data-question-waiting />
    </StatusCardDialog>
  );
  // the thread's last answer (T105) dates the dialog; a response still waiting dates it by when it was sent
  const shownLast = shownAnswer ? lastOf(shownAnswer) : null;
  const lastAt = shownLast?.answer?.at ?? shownLast?.at ?? '';
  // its Drop option asks first, in the idea's own chat (T1028)
  const settleShown = (from: string, o: string) => {
    if (actionOf(o).kind === 'drop') { closeAnswer(); askDropIn(shownAnswer!.id); } else void m.settleIdea(shownAnswer!.id, from, o);
  };
  // a Make in the window the board refused, or that never reached it, says why there (T1053: its card made from another tab)
  const makeHere = (label: string, run: () => unknown) => {
    const id = shownAnswer!.id, turn = lastOf(shownAnswer!).id;
    m.setFailed(null);
    // (closed by then, or another's open: nothing to say it in)
    void told(run, false, project()).then(r => { if (!r.ok && !r.held && answerNow.current === id) m.setFailed({ key: 'answer-' + id, turn, label, why: r.error ? r.error.replace(/[.\s]+$/, '') + '.' : 'The board couldn’t be reached.' }); });
  };
  const makes = {
    task: (o?: string) => makeHere(o ?? 'Make a task', () => m.makeTask(shownAnswer!.id, shownAnswer!.id, o)),
    study: (o?: string) => makeHere(o ?? 'Make a study', () => m.makeStudy(shownAnswer!.id, shownAnswer!.id, o)),
    idea: (o?: string) => makeHere(o ?? 'Save for later', () => m.makeIdea(shownAnswer!.id, shownAnswer!.id, o)),
  };
  const respondHere = (text: string, images?: string[]) => { m.setFailed(null); return m.respond(shownAnswer!.id, text, images); };
  const answerDialog = shownAnswer?.answer ? (
    <StatusCardDialog id={'answer-' + shownAnswer.id} open={!!answerOpen} onClose={closes('answer', closeAnswer)} number={shownAnswer.id}
      kind={{ label: shownAnswer.archived ? <StatusLabel status="done">{shownAnswer.closed ? 'Closed' : 'Archived'}</StatusLabel> : <StatusLabel status={shownAnswer.done ? 'done' : 'stack'}>{shownAnswer.done ? 'Answered' : 'Answer'}</StatusLabel> }} title={shownAnswer.text.split('\n')[0]}
      markers={[{ icon: Clock, label: <RelativeTime at={lastAt} />, title: (shownLast?.answer ? 'answered ' : 'responded ') + formatSpan(secondsSince(lastAt)) + ' ago' }]}>
      {/* the thread as a chat (T230), scrolling inside; the header, the actions and the reply box stay on screen (T69) */}
      <QuestionThread key={'thread-' + shownAnswer.id} q={shownAnswer} data-answer data-answer-scroll
        respond={isShut(shownAnswer) ? undefined : text => respondHere(text)}
        make={{ task: (_, o) => makes.task(o), study: (_, o) => makes.study(o), idea: (_, o) => makes.idea(o),
          ...(settles(shownAnswer) ? settleActs((from, o) => settleShown(from, o), isParked(shownAnswer)) : {}) }} />
      {m.failed?.key === 'answer-' + shownAnswer.id && (m.failed.turn ?? shownLast?.id) === shownLast?.id && <p role="alert" data-answer-failed className="type-body-sm rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">
        {failedText(m.failed)}
      </p>}
      <QuestionActions key={shownAnswer.id} q={shownAnswer} idea={ideaOf(shownAnswer.idea)} task={ideaOf(shownAnswer.task)} study={ideaOf(shownAnswer.study)} onOpenIdea={openIdea}
        archive={() => { m.setFailed(null); setOpenAnswer(null); void m.archive(shownAnswer.id); }}
        unarchive={() => { m.setFailed(null); setOpenAnswer(null); void m.unarchive(shownAnswer.id); }}
        dismiss={() => { m.setFailed(null); setOpenAnswer(null); void m.dismissQuestion(shownAnswer.id); }}
        makeIdea={makes.idea} makeTask={makes.task} makeStudy={makes.study}
        settle={settles(shownAnswer) ? o => settleShown(lastOf(shownAnswer).id, o) : undefined} parked={isParked(shownAnswer)}
        respond={respondHere} openCard={openMade} />
    </StatusCardDialog>
  ) : waitingDialog;
  /* ----- T539: what the idea's track opens beside today's dialogs: a review, a concept, a done card ----- */
  // a review or a concept, by its id: a Brainstorm's (its question's), or a saved concept by its file (a look's chip)
  const [openDoc, setOpenDoc] = useState<IdeaOpen | null>(null);
  const [shownDoc, setShownDoc] = useState<IdeaOpen | null>(null);
  if (openDoc && openDoc !== shownDoc) setShownDoc(openDoc);
  const reviewOf = (id: string) => { for (const q of m.allQuestions) { const review = q.reviews?.find(r => r.id === id); if (review) return { review, of: q.id }; } };
  const conceptOf = (id: string): ConceptTarget => {
    for (const q of m.allQuestions) { const concept = q.concepts?.find(c => c.id === id); if (concept) return { id, concept, of: q.id }; }
    return { id, slug: slugOf(id) };
  };
  const shownReview = shownDoc?.kind === 'review' ? reviewOf(shownDoc.id) : undefined;
  const docDialog = shownReview ? <ReviewDialog plain={plain} review={shownReview.review} of={shownReview.of} open={openDoc === shownDoc} onClose={() => setOpenDoc(null)} />
    : shownDoc?.kind === 'concept' ? <ConceptDialog plain={plain} target={conceptOf(shownDoc.id)} open={openDoc === shownDoc} onClose={() => setOpenDoc(null)} /> : null;
  // a done card: its done line's dialog (DoneLine.tsx)
  // by its card, its own number, or the card its words end with, as the Flow map reads it: an older line has no stats
  const doneLines = useMemo(() => {
    const lines = state.completed.lines, at = new Map<string, typeof lines>();
    const add = (id: string | undefined, l: (typeof lines)[number]) => { if (id && !at.get(id)?.includes(l)) at.set(id, [...at.get(id) ?? [], l]); };
    for (const l of lines) { add(l.stats?.id, l); add(l.id, l); }
    for (const l of lines) add(codeOf(l.text), l); // after them: the words may only name the card
    return at;
  }, [state.completed.lines]);
  const [openDone, setOpenDone] = useState<string | null>(null);
  const [shownDone, setShownDone] = useState<string | null>(null);
  if (openDone && openDone !== shownDone) setShownDone(openDone);
  // T1064: a landed row whose line isn't among them: its words are all there is
  const [looseLine, setLooseLine] = useState<DoneLine | null>(null);
  const shownDoneLine = state.completed.lines.find(l => lineKey(l) === shownDone) ?? (looseLine && lineKey(looseLine) === shownDone ? looseLine : undefined);
  const doneCard = shownDoneLine && (shownDoneLine.stats?.id ?? codeOf(shownDoneLine.text));
  const doneIn = shownDoneLine && landedIn(state, shownDoneLine.text, shownDoneLine.release);
  const doneDialog = shownDoneLine ? <DoneLineDialog plain={plain} line={shownDoneLine} open={openDone === shownDone} onClose={() => setOpenDone(null)} chat={{ chats, act: cardAct, narrow }} markers={[cardIdeaMarker(state, [shownDoneLine.stats?.id, shownDoneLine.id])]}
    more={<>{doneIn && <p className="type-body-sm text-[var(--color-text-secondary)]" data-landed-in>{doneIn}</p>}{doneCard && <CardHistory key={'history-' + doneCard} id={doneCard} project={state.project.name} />}</>} /> : null;
  // a card, wherever it is: queued (its ticket), in progress (its member), an idea still a note, done (its done line),
  // its own small dialog when its member has left (T828)
  // `line`: a landed row's words, for the one of a number's lines that it is; `version`: the one it's listed in
  const cardAt = (id: string, line?: string, version?: string | null): { key: string; go: () => void } | undefined => {
    const lines = doneLines.get(id), doneAt = (l: (typeof state.completed.lines)[number]) => ({ key: lineKey(l), go: () => setOpenDone(lineKey(l)) });
    const says = (l: (typeof state.completed.lines)[number]) => releaseLine(l.text).text === line;
    // T1064: an old line has no number, only its words, and two can have the same: its version's, else one not released (planned)
    const said = line === undefined ? [] : lines?.filter(says) ?? [], same = said.length || line === undefined ? said : state.completed.lines.filter(l => !codeOf(l.text) && says(l));
    const own = same.find(l => version && l.release === version) ?? same.find(l => !l.release) ?? same[0];
    if (own) return doneAt(own);
    if (m.queued.some(t => t.id === id)) return { key: 'ticket-' + id, go: () => setOpenTicket(id) };
    const who = state.progress?.stages?.[id]?.who;
    if (who && m.working.some(p => tag(p) === who) && !movedOn(who, id)) return { key: 'agent-' + who, go: () => openAgentOn(who, id) };
    if (m.todo.some(t => t.id === id)) return { key: 'note-' + id, go: () => setOpenNote(id) };
    // before a landed line: a number used again is the card at work now
    if (aloneCard(id)) return { key: 'card-' + id, go: () => setOpenAlone(id) };
    if (lines) return doneAt(lines[0]!);
    const loose: DoneLine | undefined = line === undefined ? undefined : { text: line, release: null, by: 'none' };
    return loose && { key: lineKey(loose), go: () => { setLooseLine(loose); setOpenDone(lineKey(loose)); } };
  };
  // one of Your work's items, by its own id or as half of a pair
  const slotOf = (id: string) => m.slots.find(s => s.id === id || (s.kind === 'pair' && (s.look.id === id || s.decide.id === id)));
  // once its dialog has closed (and gone), the next open is the board's own again
  const anyOpen = !!(openDoc || openDone || openTicket || openAgent || openAlone || openNote);
  useEffect(() => { if (!plain || anyOpen) return; const t = window.setTimeout(() => setPlain(false), 500); return () => window.clearTimeout(t); }, [plain, anyOpen]);
  const trackOpen: TrackOpen = {
    opened: plain ? null : openDoc ? (openDoc.kind === 'review' ? reviewKey(openDoc.id) : conceptKey(openDoc.id)) : openDone ?? (openTicket ? 'ticket-' + openTicket : openAgent ? 'agent-' + openAgent : openAlone ? 'card-' + openAlone : openNote ? 'note-' + openNote : null),
    // a look or a decide grows from its card in Your work, the release from its own: no key
    keyOf: t => (t.kind === 'review' ? (reviewOf(t.id) ? reviewKey(t.id) : undefined) : t.kind === 'concept' ? conceptKey(t.id) : t.kind === 'card' ? cardAt(t.id)?.key : undefined),
    opens: t => (t.kind === 'review' ? !!reviewOf(t.id) : t.kind === 'card' ? !!cardAt(t.id) : t.kind === 'look' || t.kind === 'decide' ? !!slotOf(t.id)
      // the Release dialog is the cut's on offer: a release already shipped, or a later one, has nothing to open (plain words)
      : t.kind === 'release' ? isCutVersion(t.id, m.cut) : true),
  };
  // the PM's strip (T137), in the panel its stop on the Flow map opens (T808): its log, its controls, the workers
  const pmStrip = (
    <PmStrip log={state.pmLog} now={pmPerson?.now} since={pmPerson?.since} pm={pm} pmConfig={state.pmConfig} harnesses={state.harnesses} project={state.project.name}
      onOpen={() => setOpenAgent('PM')} onRestart={board.restartPm} onForce={board.restartPmForce} onStart={board.startPm} onSwitchHarness={board.switchPmHarness}
      onWatch={state.hidden?.includes(PM_WATCH) ? () => setWatching(PM_WATCH) : undefined}
      workers={<><PoolRow {...poolProps} narrow={narrow} /><WorkerList state={state} watch={watchOf} member={who => (agents.some(a => a.who === who) ? () => openAgentOn(who) : undefined)} /></>} />
  );
  const pmStop: FlowPm = { vitals: pm, open: pmOpen, onToggle: () => setPmOpen(o => !o), onClose: () => setPmOpen(false), stop: pmStopRef };
  const overlays = <>{g('dialog', m.dialog, true)}{g('Review or concept', docDialog, true)}{g('Done card', doneDialog, true)}<NotOnMetrics>{g('Add', addMenu, true)}</NotOnMetrics><Tray view={m.trayView} onTake={k => tray.take(boardName(), k)} onSend={m.sendTray} onHush={() => tray.hush(boardName())} onPointed={() => tray.pointed(boardName())} /><Asked to={askedFor} done={() => setAsked(null)} />{g('Answer', answerDialog, true)}{g('Feature', noteDialog, true)}{g('Queued card', ticketDialog, true)}{g('Member', agentDialog, true)}{g('Card', aloneDialog, true)}{g('Alarm', alarmDialog, true)}{g('Restart anyway', forceConfirm, true)}{g('Release', m.releaseDialog, true)}{g('PM', <PmPanel open={pmOpen} onClose={() => setPmOpen(false)} narrow={narrow} opener={pmStopRef}>{pmStrip}</PmPanel>, true)}{g('Watch', <WatchPanel member={watching} card={watchingCard} state={state} onClose={() => { setWatching(null); setWatchingCard(null); }} />, true)}{DEBUG && <DebugOverlay />}{narrow && <StripDebug />}</>;
  // T173: offline, and an action the network lost (until dismissed or the next one goes through): Notices under the header
  const connectionNotices = (pad: string) => <ConnectionNotices offline={offline} lost={board.lost} onDismiss={board.dismissLost} className={pad} />;

  // the board's shape (T506 step two; T541 made it the only one) gets what is built above.
  return (
    <AgentsContext.Provider value={agents}>
      <TrackOpenContext.Provider value={trackOpen}>
        <Shape {...{ state, m, narrow, brand, picker, bell, themeButton, overlays, wipe, heading, pmStop }} notices={connectionNotices(narrow ? 'px-sm pb-2xs' : 'px-lg pt-md')}
          stack={g('For you', stack)} hidden={hidden}
          openers={{ card: (id, line, version) => cardAt(id, line, version)?.go, item: id => openWork(slotOf(id)?.id ?? id), thread: id => openWork('answer-' + id), release: m.openRelease, doc: setOpenDoc, task: newTask, opens: trackOpen.opens, plain: setPlain }} />
      </TrackOpenContext.Provider>
    </AgentsContext.Provider>
  );
}

/** Where a notification's tap goes (T59, T541): the idea to show, or the view; then what opens there. */
type AskedFor = { idea?: string; view?: 'project' | 'current'; go: () => void };
/** Takes a notification's tap to its view (it reads the shape's context, drawn round the overlays), then opens it. */
function Asked({ to, done }: { to?: AskedFor; done: () => void }) {
  const shape = useContext(ShapeContext);
  useEffect(() => {
    if (!to || !shape) return;
    done();
    if (to.idea) shape.pickIdea(to.idea, true);
    else if (to.view === 'project' || (!to.view && wholePage(shape.view))) shape.setView('project');
    to.go();
  });
  return null;
}

/** The + window's place: Idea and Project view, not Metrics. */
function NotOnMetrics({ children }: { children: ReactNode }) {
  return useContext(ShapeContext)?.view === 'metrics' ? null : <>{children}</>;
}
