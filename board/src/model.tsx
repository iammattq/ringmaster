// What every layout of the board shares (the desktop columns and the phone): the designer's items, the lists, the
// moves between To do and Queued, and the item dialog. Layouts only arrange these; the cards are ly1/faces.tsx.
import { StatusCardDialog, type SortableMove } from '@levain/ui-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardAction, BoardQuestion, BoardState, ChatModel, Decision, Effort, FeaturePick, FeedbackAct, Idea, Live, OptionPick, Person, Sign, Todo, Verdict } from '../../core/types';
import { looksOf } from '../../core/board/idea-extras.mjs';
import { askDrop as dropAsked, boardName, DEMO, project, type Board } from './api';
import { GoneNote, ItemBody, itemMarkers, KIND, LOOK_WIDTH, PairDialog, type Failed, type Item, type Slot } from './items';
import { followSlot, held, slotGone } from './gone';
import { plainText } from './mdBlocks';
import { slotIds } from './viewed';
import { holdRev, pairEnded, pairUp, withRev, type ShownRev } from './pairs';
import { apply as applyTo, lastOf } from './apply.mjs';
import { ReleaseDialog, type ReleasePhase } from './Release';
import { releaseItem } from '../../core/board/release-item.mjs';
import { answerWaits } from './stack/waiting';
import { entryOf, staleWhy, tray, useTray, type TrayAnswer } from './stack/tray';
import { dropDraft } from './update';
import { opensRelease, releaseView, shownCut as pickCut, type ReleaseView } from './release-lists';
import { StatusLabel } from './ly1/status';
import type { RuleAt, SentKind } from './passage';
import { closes } from './windows';

export const tag = (p: Person) => p.who.split(' ')[0] ?? p.who;

/**
 * Queued's sections (T136, D-T136split; T51's held cards): New, the ready cards with no brief yet (progress stage
 * `queued`, or none: just queued, or an older server); Briefed, the ready cards with a brief, then the held ones (a hold is
 * the PM's triage, so a held card is below whatever its stage). Each keeps next.json's order.
 */
export function splitQueued(queued: Todo[], stages?: NonNullable<BoardState['progress']>['stages']) {
  const briefed = (t: Todo) => { const s = stages?.[t.id!]?.stage; return !!s && s !== 'queued'; };
  return { fresh: queued.filter(x => !x.hold && !briefed(x)), ready: queued.filter(x => !x.hold && briefed(x)), waiting: queued.filter(x => x.hold) };
}

/** What a drag between the lists does: `todo` (Ideas), `queued` (New), `briefed` and `waiting` (held). */
export type QueueMove = { kind: 'move' | 'queue'; id: string; before: string | null } | { kind: 'unqueue'; id: string } | null;
/**
 * A SortableGroup's move as an action (T136): each list reorders among its own cards only; an idea dropped anywhere in
 * Queued lands in New (it has no brief yet); any Queued card dropped on Ideas goes back; across Queued's sections nothing
 * changes, so the card snaps back.
 */
export function moveOf(m: SortableMove, l: { todo: Todo[]; fresh: Todo[]; ready: Todo[]; waiting: Todo[] }): QueueMove {
  const lists: Record<string, Todo[]> = { todo: l.todo, queued: l.fresh, briefed: l.ready, waiting: l.waiting };
  const inQueued = (x: string) => x === 'queued' || x === 'briefed' || x === 'waiting';
  if (m.from === m.to && lists[m.to]) return { kind: 'move', id: m.key, before: lists[m.to]!.filter(x => x.id !== m.key)[m.index]?.id ?? null };
  if (m.from === 'todo' && m.to === 'queued') return { kind: 'queue', id: m.key, before: l.fresh[m.index]?.id ?? null };
  if (m.from === 'todo' && inQueued(m.to)) return { kind: 'queue', id: m.key, before: null };
  if (inQueued(m.from) && m.to === 'todo') return { kind: 'unqueue', id: m.key };
  return null;
}

/**
 * The moves between Ideas and Queued, as the page shows them before the server's reply. The item may be gone already (a
 * push, a second tap): then nothing moves, and never is an undefined put in a list, which blanked the page (T62).
 */
export const moves = {
  queue(s: BoardState, id: string, before: string | null): BoardState {
    const t = s.todo.find(x => x.id === id);
    if (!t) return s;
    const next = [...s.next], i = before ? next.findIndex(x => x.id === before) : -1;
    next.splice(i < 0 ? next.length : i, 0, t);
    return { ...s, todo: s.todo.filter(x => x.id !== id), next };
  },
  unqueue(s: BoardState, id: string): BoardState {
    const it = s.next.find(x => x.id === id);
    return it ? { ...s, next: s.next.filter(x => x.id !== id), todo: [...s.todo, it] } : s;
  },
  /** to the top, its hold cleared */
  nudge(s: BoardState, id: string): BoardState {
    const it = s.next.find(x => x.id === id);
    if (!it) return s;
    const { hold: _, ...rest } = it;
    return { ...s, next: [rest, ...s.next.filter(x => x.id !== id)] };
  },
  /** a To do or Queued line, before `before` in the order shown (To do: newest first) */
  move(s: BoardState, id: string, before: string | null): BoardState {
    const onTodo = s.todo.some(x => x.id === id), shown = onTodo ? [...s.todo].reverse() : s.next;
    const it = shown.find(x => x.id === id);
    if (!it) return s;
    const rest = shown.filter(x => x.id !== id), i = before ? rest.findIndex(x => x.id === before) : -1;
    rest.splice(i < 0 ? rest.length : i, 0, it);
    return onTodo ? { ...s, todo: rest.reverse() } : { ...s, next: rest };
  },
};

/** A Send's optimistic change and its undo (T319): the undo removes exactly the ids this Send added, nothing else. A
 *  batch (`ends`, the pair's Send) also takes off the decides its Needs work ends (T325, pairs.ts pairEnded) until the
 *  server's reply; the undo puts back just those. */
export function withAnswers(list: { id: string; text: string }[], ends = false) {
  let added: string[] = [];
  let gone: Decision[] = [];
  return {
    optimistic: (s: BoardState): BoardState => {
      added = list.filter(x => !(x.id in s.answers)).map(x => x.id);
      const drop = ends ? pairEnded(s.queue, s.answers, list) : [];
      gone = s.queue.decide.filter(d => drop.includes(d.id));
      return { ...s, answers: { ...s.answers, ...Object.fromEntries(list.map(x => [x.id, x.text])) }, ...(gone.length ? { queue: { ...s.queue, decide: s.queue.decide.filter(d => !drop.includes(d.id)) } } : {}) };
    },
    revert: (s: BoardState): BoardState => {
      const back = gone.filter(d => !s.queue.decide.some(x => x.id === d.id));
      return { ...s, answers: Object.fromEntries(Object.entries(s.answers).filter(([id]) => !added.includes(id))), ...(back.length ? { queue: { ...s.queue, decide: [...s.queue.decide, ...back] } } : {}) };
    },
  };
}

export function useBoardModel(board: Board, state: BoardState, live: Live | null) {
  const { act, tell } = board;
  const [open, setOpenRaw] = useState<string | null>(null);
  // the release dialog (T87): opened from Release… on Done's release box (T626; a pre-T636 "Cut" item in Your
  // work opens it too, by its card's id, so the card grows into it) or from the next version's Release in Upcoming; it keeps the last cut it showed, so it can say "Released" once tagged
  // (?release in a preview opens it on load, for the checks and captures)
  const [release, setRelease] = useState<string | null>(() => (DEMO && new URLSearchParams(location.search).has('release') ? 'release-sample' : null));
  const cut = useMemo(() => releaseView(state.releases), [state.releases]);
  // closed, it follows the live cut; open, it is frozen (release.ts shownCut), and says when the live one has moved on
  const [heldCut, setHeldCut] = useState<ReleaseView | null>(null);
  const { view: shownCut, newer: cutMoved } = pickCut(heldCut, cut, release !== null);
  if (shownCut !== heldCut) setHeldCut(shownCut);
  // only the Cut item of the cut's version opens the release dialog; any other (a stale one) is a plain run
  // T292: opening another item forgets the last one shown (a closed pair's look, opened alone, is the look, not the old
  // pair gone); closing keeps it, so the dialog can animate out
  // a press on a For you card that didn't go (T804): its full card opens with the reason (`key` the stack's key: an
  // item's id, or answer-<id> for an Ask answer); it shows until the card closes
  const [failed, setFailedRaw] = useState<Failed | null>(null);
  const setFailed = (f: Failed | null) => { setFailedRaw(f); if (f && !/^(answer|alarm)-/.test(f.key)) setOpenRaw(f.key); };
  const setOpen = (id: string | null) => { if (opensRelease(id, cut)) { setHeldCut(cut); setRelease(id); } else { if (id !== open) setFailedRaw(null); if (id !== null && id !== open) setShown(null); setOpenRaw(id); } };
  const openRelease = () => { if (cut) { setHeldCut(cut); setRelease('release-' + cut.version); } };

  // the approvals tray (T1011): a press in it has left For you until it is taken out, or its question changes and is asked again
  // (it is marked by its own project's board only: mid-switch the page still shows the last one's)
  const trayAt = boardName(), trayView = useTray(trayAt);
  useEffect(() => { if (state.project.name === trayAt) tray.mark(trayAt, state); }, [trayAt, trayView.entries, trayView.sending, state]);
  const inTray = useMemo(() => new Set(trayView.entries.filter(e => !staleWhy(e, state)).flatMap(e => e.answers.map(a => a.id))), [trayView.entries, state]);

  // For <designer>: everything not yet answered (an answered card collapses out; the PM clears it from the queue)
  const items: Item[] = useMemo(() => {
    const releaseRun = releaseItem(state.next, state.releases?.cut);
    const runs = (state.queue.run ?? []).filter(r => r.id !== releaseRun?.id);
    return [
      ...(releaseRun ? [{ kind: 'run' as const, id: releaseRun.id, title: releaseRun.title, r: releaseRun }] : []),
      // each decide and look with the designer's cards it answers (T73); an older server has none
      ...state.queue.decide.map(d => ({ kind: 'decide' as const, id: d.id, title: d.title ?? plainText(d.q), d, origins: state.origins?.[d.id] })),
      ...state.queue.look.map(l => ({ kind: 'look' as const, id: l.id, title: l.title ?? plainText(l.what), l, origins: state.origins?.[l.id], prototype: state.ideas?.find(i => looksOf(i).includes(l.id))?.id })),
      ...runs.map(r => ({ kind: 'run' as const, id: r.id, title: r.title ?? plainText(r.what), r })),
    ].filter(it => !(it.id in state.answers) && !inTray.has(it.id));
  }, [inTray, state.queue, state.answers, state.origins, state.next, state.releases, state.ideas]);
  // Your work's slots: a look `for` a decide is pinned over it, one slot (T36); a prototype's is answered on its card in
  // its idea (T872), so its decide stands on its own
  const slots = useMemo(() => (pairUp(items) as Slot[]).flatMap((s): Slot[] => (s.kind === 'pair' && s.look.prototype ? [s.look, s.decide] : [s])), [items]);
  // the dialog keeps the last slot it showed while it closes, so it can animate out after an answer
  const [shown, setShown] = useState<Slot | null>(null);
  // T292: a slot that changed its id while open (a look paired with the open decide, or a pair's look went) is followed
  // the open id still there, holding all it held: a pair whose decide went (withdrawn, answered elsewhere) keeps the
  // look's id as a lone look, and is gone, not quietly the look
  const whole = (s: Slot) => shown?.id !== s.id || slotIds(shown).every(id => slotIds(s).includes(id));
  const found = slots.find(i => i.id === open && whole(i)) ?? null;
  const moved = open !== null && !found && shown?.id === open ? followSlot(shown, slots) : null;
  if (moved) setOpenRaw(moved.id);
  const openItem = found ?? moved;
  if (openItem && openItem !== shown) setShown(openItem);
  // T782: the open item as it was when the dialog opened (a pair's both, T803), sent with its answer
  const [heldRev, setHeldRev] = useState<ShownRev | null>(null);
  const openIds = open === null ? null : openItem ? slotIds(openItem) : heldRev && Object.keys(heldRev);
  const shownRev = holdRev(heldRev, openIds, state.cardRevs);
  if (shownRev !== heldRev) setHeldRev(shownRev);
  // T292: every id on the list while the open item was last there; only a newer one can be its replacement
  const [seen, setSeen] = useState<string[]>([]);
  if (openItem) { const ids = slots.flatMap(slotIds); if (ids.join(' ') !== seen.join(' ')) setSeen(ids); }
  // T292: one that left the queue while open (withdrawn, answered elsewhere, hidden by the look gate) stays, saying why
  const { open: dialogOpen, gone } = held(open, openItem, shown, s => s.id);
  const goneNote = gone && shown ? <GoneNote {...slotGone(shown, state, slots, seen)} onOpen={setOpen} /> : undefined;

  const todo = [...state.todo].reverse();
  const queued = state.next;
  // Queued's New, then Briefed: its ready cards, then the held ones (T136, T51)
  const { fresh, ready, waiting } = splitQueued(queued, state.progress?.stages);
  const theirs = state.work.people.flatMap(p => (p.next ?? []).map(t => ({ who: tag(p), text: t, id: state.ids.queued[t] })));
  const working = state.work.people.filter(p => p.now);
  // the designer's questions (T49), oldest first; an older server or snapshot has none
  const allQuestions = state.questions ?? [];
  /** The Ask threads (T49): not archived, not a brainstorm (a brainstorm is an idea, T535). */
  const questions = allQuestions.filter(q => !q.archived && !q.brainstorm);
  /** The studies (T399), newest first; an older server has none. */
  const studies = state.studies ?? [];
  /** The studies this board archived (T400), newest first; they sit under "Archived" at the list's foot. */
  const studiesArchived = state.studiesArchived ?? [];
  /** The studies Go ahead or Drop decided (T406), newest first; they fold under "Decided" below the open ones. */
  const studiesDecided = state.studiesDecided ?? [];
  /** The answers in Your work: answered, not yet put away or back from the archive (core/board/questions.mjs answerOpen). */
  const answered = questions.filter(answerWaits);

  /** An answer that needs the designer's key goes into the tray (T1011), of the project it was pressed in; its words stay a draft, for when it is taken out. */
  const toTray = (answers: TrayAnswer[]) => ({ hold: (s: Sign, at: string) => { tray.add(boardName(at), entryOf(answers, s, state.queue.run)); } });
  /** `images` (T396): the answer's, which the server keeps beside its words (decisions-answer-images.json) and rings */
  const answer = (id: string, text: string, images: string[] = []) => { const w = withAnswers([{ id, text }]), a = { ...withRev({ id, text }, shownRev, state.cardRevs), ...(images.length ? { images } : {}) }; return tell({ kind: 'answer', ...a }, w.optimistic, w.revert, toTray([a])).then(r => r.ok); };
  /** A pair's one Send (T36): both answers in one action, one ring. */
  const answerAll = (list: { id: string; text: string; images?: string[] }[]) => { const w = withAnswers(list, true), answers = list.map(x => withRev(x, shownRev, state.cardRevs)); return tell({ kind: 'answers', answers }, w.optimistic, w.revert, toTray(answers)).then(r => r.ok); };
  /** The tray's one Send (T1011): one touch, one action for all of it; what went has no draft left to keep. */
  const sendTray = async () => {
    const at = project(), into = boardName(), name = state.project.name;
    const sent = await tray.send(into, { fresh: () => board.fresh(at), act: async (answers, guard) => {
      // another project opened while the questions were read again: `tell` would send these there
      if (boardName() !== into) return { ok: false, error: 'Another project was opened, so nothing was sent' };
      const w = withAnswers(answers);
      return tell({ kind: 'answers', answers, tray: true }, w.optimistic, w.revert, { guard });
    } });
    for (const id of sent) dropDraft(name, id);
  };
  const queue = (id: string, before: string | null) => act({ kind: 'queue', id, before }, s => moves.queue(s, id, before));
  const unqueue = (id: string) => act({ kind: 'unqueue', id }, s => moves.unqueue(s, id));
  /** Nudge on a Queued line: to the top, hold cleared, the PM woken */
  const nudge = (id: string) => act({ kind: 'nudge', id }, s => moves.nudge(s, id));
  const move = (id: string, before: string | null) => act({ kind: 'move', id, before }, s => moves.move(s, id, before));
  // off To do, and its Features row (T661) with it, at once
  const offTodo = (id: string) => (s: BoardState) => ({ ...s, todo: s.todo.filter(x => x.id !== id), ...(s.ideas ? { ideas: s.ideas.filter(i => !(i.from === 'todo' && i.id === id)) } : {}) });
  const start = (id: string) => act({ kind: 'start', id }, offTodo(id));
  const drop = (id: string) => act({ kind: 'drop', id }, offTodo(id));
  /** "Dismiss" on a watchdog alarm: hidden until it clears and comes back */
  const dismiss = (id: string) => act({ kind: 'dismiss', id }, s => (s.watch ? { ...s, watch: { ...s.watch, runs: s.watch.runs.filter(r => r.id !== id) } } : s));



  /** A question for the PM (T49): it answers in Your work, without acting. */
  const ask = (text: string, images: string[] = []) => act({ kind: 'question', text, ...(images.length ? { images } : {}) });
  /** New brainstorm (T339): a thread that is an Active idea (T535), kept going in its chat. */
  const brainstorm = (text: string, images: string[] = [], featurePick?: Partial<FeaturePick>) => act({
    kind: 'question', text, brainstorm: true, ...(featurePick ? { featurePick } : {}), ...(images.length ? { images } : {}) });
  /** Assess on an idea (T99): a question about it; the server builds the text and takes the idea's images. */
  const assess = (id: string) => act({ kind: 'question', about: id });
  /** An idea's latest assessment (T99), answered or not; an earlier one stays in the archive. */
  const assessmentOf = (id: string) => allQuestions.findLast(q => q.about === id);
  /** An Ask answer opened (T406 step 3): out of Your work, a line in Ask; the next response makes it unread again. */
  const markRead = (id: string) => act({ kind: 'question-read', id }, setQ(id, q => ({ ...q, read: q.read ?? new Date().toISOString() })));

  // an answered question (T69): Archive (Archive replaces T49's Done, D-T69done), back
  // from the archive, Dismiss (gone), or Make an idea (a new idea from the designer's text; the question archived)
  const setQ = (id: string, f: (q: BoardQuestion) => BoardQuestion | null) => (s: BoardState) => ({ ...s, questions: (s.questions ?? []).flatMap(q => (q.id === id ? [f(q)].filter(x => x !== null) : [q])) });
  const archive = (id: string) => act({ kind: 'question-archive', id }, setQ(id, q => ({ ...q, archived: q.archived ?? new Date().toISOString() })));
  const unarchive = (id: string) => act({ kind: 'question-unarchive', id }, setQ(id, ({ archived: _, ...q }) => ({ ...q, unarchived: new Date().toISOString() })));
  const dismissQuestion = (id: string) => act({ kind: 'question-dismiss', id }, setQ(id, () => null));
  // an answer's option picked to make a card (T646), shown being written at once: on the answer it was picked on
  const pickOn = (q: BoardQuestion, from: string, option: string, make: OptionPick['make']): OptionPick =>
    ({ on: q.brainstorm && from !== q.id ? from : lastOf(q).id, option, make, at: new Date().toISOString(), writing: true });
  // Make an idea (T105, D-T105): the PM writes it from the thread's last answer; "Writing…" until its reply lands in To do
  // a brainstorm's (T339): `from`, the answered question in its thread the card is made from
  const makeIdea = (id: string, from = id, option?: string) => act({ kind: 'question', makeIdea: from, ...(option ? { option } : {}) }, setQ(id, q => ({ ...q, writing: q.writing ?? new Date().toISOString(), ...(option ? { picks: [...(q.picks ?? []), pickOn(q, from, option, 'idea')] } : {}) })));
  // Make a task (T251): the same, its reply queued in Queued, linked; "Writing…" on its own button meanwhile
  const makeTask = (id: string, from = id, option?: string) => act({ kind: 'question', makeTask: from, ...(option ? { option } : {}) }, setQ(id, q => ({ ...q, writingTask: q.writingTask ?? new Date().toISOString(), ...(option ? { picks: [...(q.picks ?? []), pickOn(q, from, option, 'task')] } : {}) })));
  /** Make a study (T406): as Make a task, the card queued as research, saying it is a study. */
  const makeStudy = (id: string, from = id, option?: string) => act({ kind: 'question', makeStudy: from, ...(option ? { option } : {}) }, setQ(id, q => ({ ...q, writingStudy: q.writingStudy ?? new Date().toISOString(), ...(option ? { picks: [...(q.picks ?? []), pickOn(q, from, option, 'study')] } : {}) })));
  // shown at once, as the server will have it (the shared apply)
  const outcome = (a: BoardAction) => act(a, s => (applyTo(s, a) as { state?: BoardState }).state ?? s);
  // Start a job → Fable review on a brainstorm (T507), and Raise its job limit from the refusal: the server's state shows them
  const startReview = (id: string) => act({ kind: 'brainstorm-review', id });
  const raiseJobs = (id: string) => act({ kind: 'brainstorm-raise', id });
  // Summarize to doc (T508): the Brainstorm's session writes a concept draft, "Writing the concept…" meanwhile; Save
  // sends the (edited) draft to the PM as knowledge/<slug>.md, "Saving…" until it's done
  const summarize = (id: string) => outcome({ kind: 'question', makeConcept: id });
  const saveConcept = (draft: string, slug: string, text: string) => outcome({ kind: 'concept-save', id: draft, slug, text });
  /** Pick up (T535): shown at once; with `cards`, those offered cards go back in Queued. */
  const pickUpIdea = (id: string, cards?: string[]) => outcome({ kind: 'idea-pickup', id, ...(cards?.length ? { cards } : {}) });
  /** A To do note's first message (T858): the note is picked up with it, a Brainstorm from its words and the message. */
  const talkOnNote = (id: string, text: string, images: string[] = []) => act({ kind: 'idea-pickup', id, ...(text ? { text } : {}), ...(images.length ? { images } : {}) });
  /** An answer's Park: option pressed (T858; its Drop: opens the ask, T1028), or a saved Decided: one, which is Done (T1027): done at once, with its words, and never twice. */
  const settleIdea = (id: string, on: string, option: string) => outcome({ kind: 'idea-option', id, on, option });
  /** Keep a line of an idea's chat, or take one off (T864, T870): shown at once; what comes back is the board's refusal,
   *  if it had one. */
  const keepLine = (id: string, line: { on: string; by: 'you' | 'answer'; text: string; note?: string }) => keeping({ kind: 'idea-keep', id, ...line });
  const unkeepLine = (id: string, line: string) => keeping({ kind: 'idea-unkeep', id, line });
  /** The verdict on an idea's prototype (T867, T872), on its look; Change takes back the latest. */
  const giveVerdict = (id: string, look: string, verdict: Verdict, text = '', images: string[] = []) =>
    keeping({ kind: 'idea-verdict', id, look, verdict, ...(text ? { text } : {}), ...(images.length ? { images } : {}) });
  const changeVerdict = (id: string) => keeping({ kind: 'idea-change', id });
  /** Done (T1027), the only thing that ends an idea: it moves to Done at once, whatever still goes on under it. */
  const doneIdea = (id: string) => outcome({ kind: 'idea-done', id });
  /** Park from the idea's row or its chat's "…" (T1027): no reason asked, shown at once. */
  const parkIdea = (id: string) => outcome({ kind: 'idea-park', id, how: 'later' });
  /** Drop (T1028): what goes, asked first; then the press, with the key of the list shown. Not shown at once: the server says
   *  whether it went, and a refusal needs the ask still there. `keepIdea`: a Drop that failed isn't tried again. */
  const askDrop = (id: string, study?: string) => dropAsked(state, id, study);
  const dropIdea = (id: string, study: string | undefined, confirm: string) =>
    tell({ kind: 'idea-drop', id, ...(study ? { study } : {}), confirm }, DEMO ? s => (applyTo(s, { kind: 'idea-drop', id, ...(study ? { study } : {}), confirm }) as { state?: BoardState }).state ?? s : undefined);
  const keepIdea = (id: string) => act({ kind: 'idea-drop', id, keep: true }, s => ({ ...s, drops: Object.fromEntries(Object.entries(s.drops ?? {}).filter(([k]) => k !== id)) }));
  /** Side threads (T869, T872): one made on a line by its first message, a message in it, its line brought back, removed. */
  const openSide = (id: string, line: { on: string; by: 'you' | 'answer'; line: string }, text: string) => keeping({ kind: 'idea-side', id, ...line, text });
  const saySide = (id: string, side: string, text: string) => keeping({ kind: 'idea-side-say', id, side, text });
  const bringBack = (id: string, side: string) => keeping({ kind: 'idea-side-back', id, side });
  const removeSide = (id: string, side: string) => keeping({ kind: 'idea-side-remove', id, side });
  const keeping = (a: BoardAction) => tell(a, s => (applyTo(s, a) as { state?: BoardState }).state ?? s);
  /** The model that answers an idea's chat from its next reply on (T900). A pick that doesn't go puts back the last model
   *  the board took (`kept`: two can be on their way), unless a later pick is shown. `picking`: the ideas with one on its
   *  way, whose chat sends nothing till it's in: a reply is answered by the model the board has when it gets there. */
  const [picking, setPicking] = useState<Record<string, boolean>>({});
  const picks = useRef<Record<string, { away: number; kept?: ChatModel }>>({});
  const setIdeaModel = async (id: string, model: ChatModel) => {
    const p = (picks.current[id] ??= { away: 0, kept: state.questions?.find(q => q.id === id)?.chatModel });
    p.away++;
    setPicking(on => ({ ...on, [id]: true }));
    try {
      const went = await act({ kind: 'idea-model', id, model }, setQ(id, q => ({ ...q, chatModel: model })), setQ(id, q => (q.chatModel === model ? { ...q, chatModel: p.kept } : q)));
      if (went) p.kept = model;
      return went;
    } finally {
      if (--p.away === 0) { delete picks.current[id]; setPicking(({ [id]: _, ...rest }) => rest); }
    }
  };
  /** A task, a question or an idea from a rule of a Knowledge document (T874): the server reads the rule's words and its
   *  link itself (T873). Says why when it is refused; core/types has no `passage`. */
  const sendFromRule = (kind: SentKind, text: string, { doc, rule }: RuleAt) =>
    tell({ kind: kind === 'task' ? 'task' : 'question', text, ...(kind === 'idea' ? { brainstorm: true } : {}), passage: { doc, rule } } as BoardAction);
  /** New task (T251, T408, T414): straight to Queued's New, numbered; never in Ideas. */
  const addTask = (text: string, images: string[] = [], pick?: { agent?: 'claude' | 'agy' | 'codex'; model?: string; effort?: Effort }) => act({
    kind: 'task',
    text,
    ...(images.length ? { images } : {}),
    ...(pick?.agent ? { agent: pick.agent } : {}),
    ...(pick?.model ? { model: pick.model } : {}),
    ...(pick?.effort ? { effort: pick.effort } : {}),
  });
  /** Respond (T105): a response under the thread's last answer, waiting on the PM; the server numbers it. With `images`
   *  (T669: a long paste kept as a file), those go with it. */
  const respond = (id: string, text: string, images: string[] = []) => act({ kind: 'question', text, followUp: id, ...(images.length ? { images } : {}) });

  /** A SortableGroup's move between or within Ideas and Queued's lists (moveOf). */
  const onMove = (m: SortableMove) => {
    const a = moveOf(m, { todo, fresh, ready, waiting });
    if (a?.kind === 'move') void move(a.id, a.before);
    else if (a?.kind === 'queue') void queue(a.id, a.before);
    else if (a?.kind === 'unqueue') void unqueue(a.id);
  };
  const releasePhase: ReleasePhase = !shownCut ? 'ready' : state.releases?.latest === shownCut.version ? 'released'
    : state.releases?.cut?.version === shownCut.version && state.releases.cut.go ? 'releasing' : 'ready';
  /** Release, confirmed (T87): the designer's go; the PM tags it (D319). */
  const releaseGo = (version: string, lines: string[]) => act({ kind: 'release-go', version, lines }, s => (s.releases?.cut?.version === version ? { ...s, releases: { ...s.releases, cut: { ...s.releases.cut, go: s.releases.cut.go ?? new Date().toISOString() } } } : s));
  /** Deploy, confirmed (T170): the PM runs the project's deploy command (the one the confirm showed: the server refuses
   *  another); the version reads Deploying… until it marks it. */
  const deployGo = (version: string, command: string) => act({ kind: 'deploy-go', version, command }, s => {
    const d = s.releases?.deploy;
    if (!d || !s.releases) return s;
    const { deployFailed: _, ...st } = d.versions[version] ?? {};
    return { ...s, releases: { ...s.releases, deploy: { ...d, versions: { ...d.versions, [version]: { ...st, deploying: st.deploying ?? new Date().toISOString() } } } } };
  });
  /** Keep adding (T307): the next version held open for more work, its Cut item out of Your work; the dialog closes. */
  const keepAdding = async (planned: string) => {
    const ok = await act({ kind: 'release-hold', version: planned }, s => {
      const r = s.releases, c = r?.cut;
      if (!r || !c || c.planned !== planned || c.go) return s;
      return { ...s, releases: { ...r, cut: { ...c, status: 'planned' }, versions: r.versions.map(v => (v.version === planned ? { ...v, status: 'planned', held: v.held ?? new Date().toISOString() } : v)) },
        queue: { ...s.queue, run: (s.queue.run ?? []).filter(x => x.id !== 'R-cut-' + planned) } };
    });
    if (ok) setRelease(null);
    return ok;
  };
  const releaseDialog = shownCut && (
    <ReleaseDialog id={release ?? 'release-' + shownCut.version} open={!!release} onClose={() => setRelease(null)} number={release?.startsWith('R-cut-') ? release : undefined}
      v={shownCut} phase={releasePhase} onRelease={() => releaseGo(shownCut.version, shownCut.raw)} onKeepAdding={() => keepAdding(shownCut.planned)}
      newer={cutMoved} onShowNewer={() => cut && setHeldCut(cut)} deploy={state.releases?.deploy} onDeploy={deployGo} />
  );

  // no Silence here: a decide, look, run or pair alerts once when it arrives and never repeats (T222); only warnings do
  // a pair opens as a stack of two dialogs, the look's in front of its decide's (T46, T54, items.tsx PairDialog)
  const dialog = shown && (shown.kind === 'pair' ? (
    <PairDialog key={state.project.name + ' ' + shown.id} pair={shown} open={dialogOpen} gone={goneNote} onClose={() => setOpen(null)} project={state.project.name}
      send={async list => { setOpen(null); return answerAll(list); }} />
  ) : (
    <StatusCardDialog id={shown.id} open={dialogOpen} onClose={closes(goneNote ? 'gone-item' : shown.kind, () => setOpen(null))} number={shown.id} title={shown.title} width={shown.kind === 'look' ? LOOK_WIDTH : undefined}
      kind={{ label: <StatusLabel status={shown.kind === 'decide' && shown.d.blocks ? 'stack-blocks' : 'stack'}>{KIND[shown.kind].label}</StatusLabel> }} markers={itemMarkers(shown)}>
      <ItemBody key={state.project.name + ' ' + shown.id} item={shown} project={state.project.name} gone={goneNote} failed={failed?.key === shown.id ? failed : undefined}
        answer={async (text, images) => { setOpen(null); return answer(shown.id, text, images); }} />
    </StatusCardDialog>
  ));

  /** What the designer does with a feedback report (T820): how it went, with the board's own words when it is refused. */
  const feedback = (id: string, how: FeedbackAct, text?: string) => tell({ kind: 'feedback', id, act: how, ...(text ? { text } : {}) });

  return { trayView, sendTray, feedback, failed, setFailed, pickUpIdea, talkOnNote, settleIdea, keepLine, unkeepLine, setIdeaModel, picking, sendFromRule, items, slots, todo, queued, fresh, ready, waiting, theirs, working, allQuestions, studies, studiesArchived, studiesDecided, giveVerdict, changeVerdict, doneIdea, parkIdea, askDrop, dropIdea, keepIdea, openSide, saySide, bringBack, removeSide, startReview, raiseJobs, summarize, saveConcept, answered, markRead, ask, brainstorm, assess, assessmentOf, archive, unarchive, dismissQuestion, makeIdea, makeTask, makeStudy, addTask, respond, open: release?.startsWith('R-cut-') ? release : open, setOpen, cut, openRelease, deployGo, releaseDialog, onMove, queue, unqueue, nudge, move, start, drop, dismiss, answer, answerAll, dialog };
}
