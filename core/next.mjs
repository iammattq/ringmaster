#!/usr/bin/env node
// The designer's approved queue for the PM, next.json in the data folder. The board adds to it (Queue on a to-do, or
// a line typed into Queued) and shows it in Queued; the PM takes an item off when it starts it, and
// puts it on the board as its `now`. An item the PM can't start yet is held with its reason (`hold: {reason, at}`),
// which the board shows on its card; the PM's turn guard won't let the PM idle on an item that is neither (D275).
//
//   ringmaster next              list, oldest first, numbered, each hold's reason beside it
//   ringmaster next take <n|id> [--as <ID>] [--tier S|V|L|H]  remove item n (from the list as it stands now), or the one with
//                                that card number, print it, and record it in taken.json under its card number (or <ID>: the brief
//                                is <ID>-…), with its screenshots (`images`), so a merge decide can show the card it came from (T73),
//                                and its tier (T104, core/tiers.mjs: set once, here; `team` and `merge` read it). An H card is refused
//                                while H_MAX are being built, or one whose Touches overlap its own, naming them, and held after it;
//                                so is a card of any tier whose brief's Touches name a harness path (T934), which keeps the
//                                tier it was given and counts on the line while it runs. A card with no brief yet is refused
//                                whatever its tier, naming new-task, and stays queued as it was (T962); not an S one, whose
//                                paragraph `ringmaster team` files
//   ringmaster next add '<text>' [--category <name>] [--agent agy|codex|claude] [--model <m>] [--effort <e>] [--from <ID>] [--idea <Q#|study:name>] [--decide <D-id>] [--hold "<reason>" [--after <ids> [--merged]]]   a queued
//                                card from the PM (T65), numbered at once like the board's; --from <ID> marks it a follow-up
//                                from card <ID>'s review (T607: a minors sweep, a send-back split off as its own card), kept
//                                on it when taken (taken.json and its started event), for the release's follow-up share; --hold holds it with its reason
//                                (the PM guard wants one on every unstarted card); --category gives its category (T213);
//                                --agent agy|codex|claude sets the worker harness, as New task's pick does (T407, T414; omitted uses the project/PM default);
//                                --model and --effort set the model and effort (T408; max is Claude-only)
//   ringmaster next category                 the categories, each with its meaning (T213, core/categories.mjs)
//   ringmaster next category <n|id> <name>   a queued card's category (the PM classifies every card queued, by the designer
//                                or by `next add`; take refuses a card with none), or a taken card's
//   ringmaster next category --new <name> "<meaning>"   a new category, kept in the data folder's categories.json
//   ringmaster next hold <n|id> "<reason>" [--after T87,T108]   hold an item: why it isn't started yet; --after names the
//                                cards it waits for (T116), each one on the queue, taken, carried by a member or finished
//                                (a merge on main names it, or its taken card is finished or closed; never a done line,
//                                T131); the board shows each one's state on the card. Show
//                                only (D-T116): nothing unholds or starts itself when they merge
//                                A hold whose every --after card is done (its member's done line, or merged or closed) is
//                                ready (T435): the list shows "ready: <blocker> done at <time> …" and how to start it
//                                stacked, and the PM guard asks for it once per hold (T887) until it's taken or held again with
//                                new words (the same words keep the hold's time, so they don't count). Its take logs
//                                {kind: "started", code, holdMins} on the metrics log: the minutes it waited once ready.
//                                --merged requires a decide, look or version in the reason and waits for the merge.
//                                Both link every known card the reason names by themselves (T142), the set the PM guard
//                                checks; a reason naming the harness line or a harness card gets a line suggesting --after harness
//   ringmaster next hold <n|id> --after harness   hold an H card on the harness line (T132): the automatic H hold, which
//                                follows whichever H cards run and lifts itself once fewer than H_MAX are being built (a
//                                built one waiting on review or the designer doesn't count, D-effq2) and no unmerged one
//                                overlaps its Touches (D-harnessLine), so it is never re-held by hand when those cards change;
//                                refused when the line has room now (take it with --tier H)
//   ringmaster next unhold <n|id>            clear its hold
//   ringmaster next pick <id> --agent agy|codex|claude [--model <m>] [--effort <e>] --decide <D-id>   set a queued or
//                                taken card's worker from a decide the designer answered (T782): refused unless that
//                                decide's id names the card and the designer pressed one of its options ending in
//                                [worker: <agent> [<model>]] for that worker (written words pick none). The card records
//                                it as the designer's pick (agentBy: designer, pickDecide: <D-id>), so ringmaster team
//                                starts it on that worker with no AGENT= while the decide holds and the card's text is
//                                what it was when the designer pressed it. Fable stays New task's
//   ringmaster next queue <todo-id> --decide <D-id>   move a parked To do card the designer approved in a decide into the
//                                queue (T772), as the board's Queue does: its number, words and images kept, the decide on
//                                it (queueDecide). Refused unless the designer answered that decide on the board with Yes,
//                                Start or its rec, and it says to start this card by its number ("Start T5 and T6?"): in
//                                the answer, else the title, else the question (kept only until ringmaster answer clears
//                                it, so queue the card first). Wording that leaves it unclear is refused; a condition it
//                                gives ("T5 once T6 lands") comes along as the card's hold
//   ringmaster next close <id> "<why>"       finish a taken card without a merge (PM-only work, a review): its taken.json
//                                entry keeps {closed: {why, at}} and the board stops listing it as started (T72). It writes
//                                no done or ledger line: add a done line yourself when the work is a feature or a fix.
//                                A blocker a member filed on a branch carrying its code is closed with it; an open question
//                                there is named, never closed (T561)
//   ringmaster next unqueue <n|id> "<why>" [--answer "<text>"]   take a queued card (not taken) off the queue without
//                                starting it (T239, PM review v0.16.0 finding 9): it goes into unqueued.json in the data
//                                folder with its why, and on the PM's log. A card the designer queued (a bell.jsonl `next`
//                                line with its id) needs --answer (T571 (c): on 2026-12-06 T567 "Are we done?" was answered
//                                only in the PM's terminal): the answer goes to the board as an answered Ask thread naming
//                                the card (asker.mjs answerCard; the board's settle pass writes it)
//   ringmaster next sweep [--dry]            one-off (T114): mark finished every taken card a board done line names in its
//                                final parenthetical and no merge on main does, as progression used to infer; a card a
//                                member still carries is skipped and said. --dry lists and writes nothing.
//                                Both also list an unfinished card a landed card's request names, "maybe finished by
//                                T803" (T784), for the PM to close; it never closes one
//
// Every run first brings the automatic holds up to date (T104, core/tiers.mjs refreshHolds): a queued card whose brief's
// Touches overlap a running branch's diff or brief is held after it ("after T87, same board/src/ly1/Board.tsx"), and the
// hold clears once that card is merged or closed. Then the capacity holds (T603, D-effq D): the ready cards (no hold
// left) get the free pool members in queue order, one each (tiers.mjs freeMembers: the ones team auto's pick would take);
// the rest are held "no free member (pool of 5, all busy)", and the run after one frees lifts it. Each card's state
// (blocked, startable, free) goes on the metrics log as it changes ({kind: "queue-state"}); an unqueue, a take under
// another code (--as) and a card gone by any other route log "gone".
// Each hold the PM writes or lifts here (hold, add --hold, unhold) logs what it waits on ({kind: "held", on}, T607,
// metrics-events.mjs holdOn): the designer (its reason names a decide or look), a release (a version), or other work;
// the take ends it. Ask to main leaves the designer's and the release's spans out of a card's wait.
import { realpathSync } from "node:fs";
import path from "node:path";
import { ANSWERS, BOARD, DATA, LEDGER, NEXT, PROJECT, QUEUE, STATE, TAKEN, needProject, projectPaths } from "./paths.mjs";
import { addCategory, categoryNamed, namesOf, readCategories } from "./categories.mjs";
import { numberAll } from "./board/ids.mjs";
import { QueueBusy, readJson, updateJson, withQueueLock, writeJson } from "./queue-lib.mjs";
import { AnswerLockTimeout, withAnswerLock } from "./answer-lock.mjs";
import { questionDigest } from "./knowledge-docs.mjs";
import { bellLines, boardBell, cardDigest, decideSources, freshWorker, workerDecide } from "./pm-config.mjs";
import { cardCode as idCode, isMergeLine, isUnknown, readLedger } from "./ledger.mjs";
import { recOption } from "./board/rec.mjs";
import { designerHold, formatPick, parsePick, queueTodo, unhold } from "./board/actions.mjs";
import { H_MAX, TIERS, allTouches, blockerWords, briefOf, cardNow, harnessRoom, harnessWait, holdFacts, mainMerges, harnessHold, harnessTouches, onHarnessLine, outsideReason, holdDrift, knownCodes, lookalikes, parseAfter, resolveCodes, queueGone, readyHolds, refreshNext, startWords, startableHolds } from "./tiers.mjs";
import { append, holdOn } from "./metrics-events.mjs";
import { finishTaken } from "./done.mjs";
import { dropMergedNotes } from "./card-note.mjs";
import { cardCode, finalCodes, maybeFinished, progressFor, progression } from "./board/progress.mjs";
import { logPm } from "./pm-log.mjs";
import { closeAsks } from "./pool.mjs";
import { branchCodes } from "./board/origins.mjs";
import { answerCard, asks } from "./asker.mjs";

/** An answer-card line already written for queued card `card` (T597): one naming its id, made since it was queued, for the
 *  card as it is (T896): its words the same, and no `edit` line on `bells` since (one of its images alone too). */
const priorAnswer = (lines, card, bells) => [...lines].reverse().find(l => l?.kind === "answer-card" && card?.id && l.id === card.id && !(Date.parse(l.at) < (Date.parse(card.at) || 0))
  && l.text === String(card.text ?? "") && !bells.some(b => b?.kind === "edit" && b.id === card.id && !(Date.parse(b.at) < Date.parse(l.at)))) ?? null;

const PICK_USAGE = "usage: ringmaster next pick <id> --agent agy|codex|claude [--model <m>] [--effort <e>] --decide <D-id>";
const QUEUE_USAGE = "usage: ringmaster next queue <todo-id> --decide <D-id>";
const USAGE = 'usage: ringmaster next [sweep [--dry] | queue <todo-id> --decide <D-id> | pick <id> --agent agy|codex|claude [--model <m>] [--effort <e>] --decide <D-id> | add \'<text>\' [--category <name>] [--agent agy|codex|claude] [--model <m>] [--effort <e>] [--from <ID>] [--idea <Q#|study:name>] [--decide <D-id>] [--hold "<reason>" [--after <ids> [--merged]]] | category [<n|id> <name> | --new <name> "<meaning>"] | take <n|id> [--as <ID>] [--tier S|V|L|H] | hold <n|id> "<reason>" [--after <ids> [--merged]] | hold <n|id> --after harness | unhold <n|id> | close <id> "<why>" | unqueue <n|id> "<why>" [--answer "<text>"]]';
const ADD_USAGE = 'usage: ringmaster next add \'<text>\' [--category <name>] [--agent agy|codex|claude] [--model <m>] [--effort <e>] [--from <ID>] [--idea <Q#|study:name>] [--decide <D-id>] [--hold "<reason>" [--after <ids> [--merged]]]';
// --help or -h, as any argument: the usage, and nothing written (T465: `next add --help` queued a card named "--help")
if (process.argv.slice(2).some(a => a === "--help" || a === "-h")) { console.log(process.argv[2] === "add" ? ADD_USAGE : USAGE); process.exit(0); }
needProject();
/** Cards taken off the queue unstarted, each with {unqueued: {why, at}} (T239). */
const UNQUEUED = `${DATA}/unqueued.json`;
// before the queue is read, so a change to a card after that read is never older than an answer given for it (T896)
const readAt = new Date().toISOString();
const list = refreshNext(writeJson);
const args = process.argv.slice(2);
const tierAt = args.indexOf("--tier");
const tier = tierAt >= 0 ? String(args.splice(tierAt, 2)[1] ?? "").toUpperCase() : undefined;
const asAt = args.indexOf("--as");
const as = asAt >= 0 ? args.splice(asAt, 2)[1] : undefined;
const catAt = args.indexOf("--category");
const catGiven = catAt >= 0 ? args.splice(catAt, 2)[1] : undefined;
const categories = readCategories(DATA);
const agentAt = args.indexOf("--agent");
const agentGiven = agentAt >= 0 ? String(args.splice(agentAt, 2)[1] ?? "") : undefined;
if (agentGiven !== undefined && !["agy", "codex", "claude"].includes(agentGiven)) { console.error(`ringmaster next: --agent is agy (Gemini), codex or claude, not ${JSON.stringify(agentGiven)}`); process.exit(2); }
const modelAt = args.indexOf("--model");
const modelGiven = modelAt >= 0 ? String(args.splice(modelAt, 2)[1] ?? "") : undefined;
if (modelAt >= 0 && !modelGiven?.trim()) { console.error("ringmaster next: --model needs a model id (e.g. opus, sonnet, gemini-4-neon)"); process.exit(2); }
const effortAt = args.indexOf("--effort");
const effortGiven = effortAt >= 0 ? String(args.splice(effortAt, 2)[1] ?? "") : undefined;
if (effortAt >= 0 && !effortGiven?.trim()) { console.error("ringmaster next: --effort needs a level (low, medium, high, xhigh, max)"); process.exit(2); }
const pick = parsePick({ agent: agentGiven, model: modelGiven, effort: effortGiven });
if (pick.error) { console.error(`ringmaster next: ${pick.error}`); process.exit(2); }
const holdAt = args.indexOf("--hold");
const holdWhy = holdAt >= 0 ? args.splice(holdAt, 2)[1] : undefined;
// --merged (T435): the hold waits for its --after cards to merge, not for their done (a harness-line hold, a step at the merge)
const mergedAt = args.indexOf("--merged");
const merged = mergedAt >= 0 ? !!args.splice(mergedAt, 1) : false;
const afterAt = args.indexOf("--after");
let after = afterAt >= 0 ? parseAfter(args.splice(afterAt, 2)[1]) : undefined;
// --from (T607): the card whose review this one came from
const fromAt = args.indexOf("--from");
let fromGiven = fromAt >= 0 ? String(args.splice(fromAt, 2)[1] ?? "").trim() : undefined;
// --idea (T867): the idea a plan's card is for
const ideaAt = args.indexOf("--idea");
let ideaGiven = ideaAt >= 0 ? String(args.splice(ideaAt, 2)[1] ?? "").trim() : undefined;
// --decide: the answered decide a worker pick (T782) or a to-do's place in the queue (T772) comes from, or the one a new card followed (T1030)
const decideAt = args.indexOf("--decide");
const decideGiven = decideAt >= 0 ? String(args.splice(decideAt, 2)[1] ?? "").trim() : undefined;
const answerAt = args.indexOf("--answer");
const answer = answerAt >= 0 ? String(args.splice(answerAt, 2)[1] ?? "") : undefined;
const [cmd, n, reason] = args;
if (fromAt >= 0 && cmd !== "add") { console.error(`ringmaster next${cmd ? ` ${cmd}` : ""}: --from goes only on next add (the card a follow-up came from)`); process.exit(2); }
if (ideaAt >= 0 && cmd !== "add") { console.error(`ringmaster next${cmd ? ` ${cmd}` : ""}: --idea goes only on next add (the idea the card is for)`); process.exit(2); }
if (decideAt >= 0 && cmd !== "pick" && cmd !== "queue" && cmd !== "add") { console.error(`ringmaster next${cmd ? ` ${cmd}` : ""}: --decide goes only on next add (the decide the card followed), next pick (the one the designer chose the worker in) and next queue (the one they approved the card in)`); process.exit(2); }
if (merged && cmd !== "hold" && cmd !== "add") { console.error(`ringmaster next${cmd ? ` ${cmd}` : ""}: --merged goes only on a hold (next hold or next add --hold)`); process.exit(2); }
// by its card number (T12), or by its place in the list as it stands now; -1 if neither
const at = list.findIndex(x => x.id && x.id === n);
const index = at >= 0 ? at : Number(n) >= 1 && Number(n) <= list.length ? Number(n) - 1 : -1;
/** --after's cards, checked (T116): each must be known, and not the card itself; else refused, naming what was looked at.
 *  They are also the hold's `stacked` cards (T245 review): only a card named by --after, stacked on that card's branch,
 *  is exempt from the two-H and overlap checks beside it, not one its reason merely names ("waiting on T20"). */
function checkAfter(self) {
  if (merged && afterAt < 0) { console.error(`ringmaster next ${cmd}: --merged goes with --after <ids> (the cards whose merge it waits for)`); process.exit(2); }
  if (afterAt < 0) return {};
  if (!after.length) { console.error(`ringmaster next ${cmd}: --after needs card codes (--after T87,T108)`); process.exit(2); }
  // each as its card is stored, in any case or by the code it was taken from (T771)
  const { codes, unknown, ambiguous } = resolveCodes(after, { known: knownCodes({ list }) });
  const bad = [...codes.filter(c => c === self).map(c => `${c} is this card`), ...unknown.map(c => `${c} isn't a known card`), ...ambiguous.map(a => `${a.code} matches ${a.cards.join(" and ")}: name one exactly`)];
  if (bad.length) {
    console.error(`ringmaster next ${cmd}: ${bad.join("; ")}. Looked on the queue, the taken cards, the members' work and main's merges.`);
    process.exit(2);
  }
  after = codes;
  // a --merged hold starts from main once they merge: not stacked on them
  return merged ? { after, stacked: [], merged: true } : { after, stacked: after };
}
/** A hold's links (T142, D-review080): --after's cards, checked, plus every known card its reason names, the same set
 *  the PM guard's check (holdDrift) asks for, so a fresh hold never costs a guard turn. */
function linksFor(why, self) {
  const links = checkAfter(self);
  if (merged && !outsideReason(why)) {
    console.error(`ringmaster next ${cmd}: --merged needs a decide ID, look ID or version in the reason. Hold --after ${after.join(",")} and stack at the blocker's done.`);
    process.exit(2);
  }
  const named = holdDrift({ reason: why, after: links.after ?? [] }, knownCodes({ list }), self);
  return named.length ? { ...links, after: [...(links.after ?? []), ...named] } : links;
}
/** Runs `fn` holding the queue's lock (T896, queue-lib.mjs withQueueLock); a lock that can't be had refuses the command. */
function locked(fn) {
  try { return withQueueLock(DATA, fn); }
  catch (e) {
    if (!(e instanceof QueueBusy)) throw e;
    console.error(`ringmaster next: ${e.message}`);
    process.exit(1);
  }
}
/** Card `x` has no number yet and another queued card has its words and time, in the list it was named by or in the queue
 *  now (T896): which one its place meant can't be told later, so it's refused, each numbered to be named by. */
function notOneOfTwo(x) {
  if (x.id) return;
  const alike = (l) => lookalikes(l, x).length > 1;
  if (!alike(list) && !alike(readJson(NEXT, []))) return;
  const ids = locked(() => lookalikes(numberAll(projectPaths(PROJECT)).next, x)).map(y => y.id);
  console.error(`ringmaster next ${cmd}: more than one queued card has the same words and time as ${JSON.stringify(x.text)}${ids.length ? `: ${ids.join(" and ")}` : ""}. Nothing else changed: look again (ringmaster next) and name the card by its number`);
  process.exit(2);
}
if (index >= 0 && ["take", "hold", "unhold", "category", "unqueue"].includes(cmd)) notOneOfTwo(list[index]);
/** The card came off the queue since it was read (the board, another command): refused, nothing written. */
const gone = (x) => { notOneOfTwo(x); console.error(`ringmaster next ${cmd}: ${x.id ?? x.text} came off the queue meanwhile: nothing changed`); process.exit(1); };
/** Changes queued card `x` (read at the start) on the queue as it is now, under the lock (T896); returns it as changed. */
function changeQueued(x, change) {
  const card = locked(() => {
    const now = readJson(NEXT, []), it = cardNow(now, x);
    if (it) { change(it); writeJson(NEXT, now); }
    return it;
  });
  return card ?? gone(x);
}
/** changeQueued for a card's hold (T906): refused, nothing written, on one held for the designer, or lifting or replacing
 *  that hold would let the next command take it. */
function changeHold(x, change) {
  let no = "";
  const card = changeQueued(x, c => { no = designerHold(projectPaths(PROJECT), c); if (!no) change(c); });
  if (no) forDesigner(no);
  return card;
}
const forDesigner = (no) => { console.error(`ringmaster next ${cmd}: ${no}. Nothing changed`); process.exit(1); };
/** A reason that names the harness line (or a harness card) but isn't on it: one line suggesting --after harness. */
const harnessHint = (why, id) => (/\bharness (line|card)/i.test(why ?? "")
  ? `\nIts reason names the harness line: to hold it there instead (it lifts itself when the line has room), ringmaster next hold ${id} --after harness`
  : "");
const afterWords = (h) => (h.after?.length ? ` (after ${h.after.join(", ")}${h.merged ? ` merge${h.after.length > 1 ? "" : "s"}` : ""})` : "");
/** A name that isn't a category: refused, naming the list (T213). */
const notCategory = (name) => { console.error(`ringmaster next: ${JSON.stringify(name ?? "")} isn't a category (${categories.map(c => c.name).join(", ")}; a new one: ringmaster next category --new <name> "<meaning>")`); process.exit(2); };
const category = catAt >= 0 ? categoryNamed(categories, catGiven) ?? notCategory(catGiven) : undefined;
const catWord = (x) => (x.category ? `[${x.category}${x.categoryBy === "board" ? ", the board's guess" : ""}] ` : "");
const pickWord = (x) => { const w = formatPick(x); return w ? `[${w}] ` : ""; };
/** The ready holds (T435, tiers.mjs readyHolds) on the queue now: read only when a hold waits on a card, the PM's or an
 *  automatic one on shared files (T1038). */
const readyNow = (facts = holdFacts) => (list.some(x => x.hold && (x.hold.auto ? x.hold.auto.base : x.hold.after?.length)) ? readyHolds(list, facts()) : []);
if (!cmd) {
  const facts = holdFacts(), ready = new Map(readyNow(() => facts).map(r => [r.item, r]));
  // an automatic one that another card's start would hold again is said to come after that one (T1038)
  const now = new Set([...ready.values()].some(r => r.base) ? startableHolds(list, facts).map(r => r.item) : []);
  const readyLine = (x) => { const r = ready.get(x); if (!r) return ""; const full = onHarnessLine(x) ? harnessRoom(x) : null; return `\n   ready: ${r.blockers.map(blockerWords).join("; ")}; ${full ? `the harness line has no room for it yet (${full.reason})` : r.base && !now.has(x) ? "another card that can start comes first" : startWords(r)}`; };
  console.log(list.length ? list.map((x, i) => `${i + 1}. ${x.id ? x.id + " " : ""}${catWord(x)}${pickWord(x)}${x.text}  (queued ${x.at})${x.hold ? `\n   held: ${x.hold.reason}${afterWords(x.hold)}${x.hold.auto ? " (automatic)" : ""}` : ""}${readyLine(x)}`).join("\n") : "Nothing queued.");
} else if (cmd === "add") {
  const text = args.slice(1).join(" ").replace(/\s+/g, " ").trim();
  if (!text || (holdAt >= 0 && !holdWhy?.trim()) || (afterAt >= 0 && holdAt < 0)) { console.error(ADD_USAGE); process.exit(2); }
  if (pick.agent || pick.model || pick.effort) {
    try {
      freshWorker({ dataDir: DATA, pmHarness: process.env.RINGMASTER_PM_HARNESS, name: text,
        cardAgent: pick.agent, cardPick: !!pick.model || pick.effort === "max" });
    } catch (error) { console.error(error.message); process.exit(2); }
  }
  // a follow-up's card (T607): a known card, the one whose review it came from
  // as its card is stored, in any case or by the code it was taken from (T771)
  const fromCard = fromGiven ? resolveCodes([fromGiven], { known: knownCodes({ list }) }) : null;
  if (fromAt >= 0 && fromCard?.codes.length !== 1) { console.error(`ringmaster next add: --from needs the card this one came from (--from T87)${fromCard?.ambiguous.length ? `: ${fromGiven} matches ${fromCard.ambiguous[0].cards.join(" and ")}, name one exactly` : fromGiven ? `: ${fromGiven} isn't a known card (looked on the queue, the taken cards, the members' work and main's merges)` : ""}`); process.exit(2); }
  if (fromCard) fromGiven = fromCard.codes[0];
  // the idea it is for, as the board lists it: a chat by its Q (its cards' `question`), a loose study by its own name
  // or the one the decide it followed is on (T1030)
  const { followed, ideaOf, onIdea } = decideAt >= 0 ? await import("./board/followed.mjs") : {};
  const from = followed?.(projectPaths(PROJECT), decideGiven);
  if (from?.error) { console.error(`ringmaster next add: ${from.error}`); process.exit(2); }
  if (ideaAt < 0 && from) ideaGiven = from.idea;
  const { readState } = ideaAt >= 0 || from ? await import("./board/state.mjs") : {};
  const noIdea = () => {
    if (ideaAt < 0 && !ideaGiven) return "";
    const state = readState(PROJECT, { readOnly: true }), i = (state.ideas ?? []).find(x => x.id === ideaGiven && x.from !== "todo");
    // set aside by the designer (`held`: a Park of theirs, over a later look too); a loose study nobody has answered is listed as parked too, and isn't
    const aside = i?.dropped || (i?.prototype?.verdict?.how === "drop" && !i.prototype.verdict.alone) ? "dropped" : i?.prototype?.verdict?.how === "park" || i?.prototype?.verdict?.parked || i?.held || (i?.state === "parked" && i.from !== "study") ? "parked" : "";
    if (aside) return `the designer ${aside} ${ideaGiven}: no card goes on it until they ${ideaGiven.startsWith("study:") && !i.held ? "start a New brainstorm from its card" : "pick it up"}`;
    if (i) return "";
    // a study made from an idea is on that idea (T1026)
    const page = ideaGiven?.startsWith("study:") && [state.studies, state.studiesDecided, state.studiesArchived].flatMap(l => l ?? []).find(s => s.name === ideaGiven.slice(6)), on = page && state.cardIdea?.[page.card];
    if (on) return `${ideaGiven} is on the idea ${on}: use --idea ${on}`;
    return `${ideaGiven || "--idea"} isn't an idea on this board (--idea Q12, or --idea study:<name>)`;
  };
  let no = noIdea();
  if (no) { console.error(`ringmaster next add: ${no}`); process.exit(2); }
  // nothing refuses the card from here: a decide that starts an idea starts it now
  const starts = !!from?.starts && !ideaGiven;
  if (starts) ideaGiven = ideaOf(projectPaths(PROJECT), from);
  else if (from && !from.idea) onIdea(projectPaths(PROJECT), from.id, ideaGiven);
  const forIdea = { ...(!ideaGiven ? {} : ideaGiven.startsWith("study:") ? { idea: ideaGiven } : { question: ideaGiven }), ...(from ? { followed: from.id } : {}) };
  const links = holdWhy?.trim() ? linksFor(holdWhy) : checkAfter();
  const at = new Date().toISOString();
  const card = { text, at, ...(category ? { category } : {}), ...(fromGiven ? { from: fromGiven } : {}), ...forIdea, ...pick, ...(holdWhy?.trim() ? { hold: { reason: holdWhy.trim(), at, ...links } } : {}) };
  // its card number now, as the board gives one (core/board/ids.mjs)
  // the idea is asked about again under the lock (T896): a verdict made meanwhile has taken its cards off the queue already
  const added = locked(() => {
    no = noIdea();
    if (no) return null;
    writeJson(NEXT, [...readJson(NEXT, []), card]);
    return numberAll(projectPaths(PROJECT)).next.at(-1);
  });
  if (no) { console.error(`ringmaster next add: ${no}`); process.exit(2); }
  const id = added?.id ?? "<id>";
  // what it waits on (T607): a hold on the designer or a release is left out of ask to main
  if (added?.id && holdWhy?.trim()) append(DATA, { kind: "held", code: added.id, on: holdOn(holdWhy) });
  console.log(`Queued: ${added?.id ? added.id + " " : ""}${category ? `[${category}] ` : ""}${pickWord(pick)}${text}${fromGiven ? ` (a follow-up from ${fromGiven})` : ""}${from ? ` (followed ${from.id})` : ""}${ideaGiven ? ` (for the idea ${ideaGiven}${starts ? ", started from their answer" : ""})` : ""}${holdWhy?.trim() ? ` (held: ${holdWhy.trim()}${afterWords(links)})${harnessHint(holdWhy, id)}` : ""}${category ? "" : `\nNo category yet: ringmaster next category ${id} <${namesOf(categories)}>`}`);
} else if (cmd === "category" && n === "--new") {
  try { addCategory(DATA, reason, args.slice(3).join(" ")); }
  catch (e) { console.error(`ringmaster next category: ${e.message}`); process.exit(2); }
  console.log(`New category: ${reason.trim()} (${args.slice(3).join(" ").trim()})`);
} else if (cmd === "category" && !n) {
  console.log(categories.map(c => `${c.name}: ${c.meaning}`).join("\n"));
} else if (cmd === "category" && args.length === 3) {
  // a queued card, or a taken one not finished (the board changes those too)
  const name = categoryNamed(categories, reason) ?? notCategory(reason);
  // the PM's pick replaces the board's guess (T465)
  const put = (c) => { c.category = name; delete c.categoryBy; };
  const card = index >= 0 ? changeQueued(list[index], put) : locked(() => {
    // by its id or its real code (T581): a card taken under a sentence is found as its `was` code
    const taken = readJson(TAKEN, []), it = taken.find(t => (t.id === n || cardCode(t) === n) && !t.closed && !t.finished);
    if (it) { put(it); writeJson(TAKEN, taken); }
    return it;
  });
  if (!card) { console.error(`ringmaster next category: ${n} isn't a queued or taken card (${list.map(x => x.id).filter(Boolean).join(", ") || "none queued"})`); process.exit(2); }
  console.log(`Category: ${card.id ?? card.text} is ${name}`);
} else if (cmd === "take" && index >= 0 && !list[index].category) {
  // every taken card carries its category to the metrics (T213): classified first
  const id = list[index].id ?? n;
  console.error(`ringmaster next take: ${id} has no category. Classify it first: ringmaster next category ${id} <${namesOf(categories)}>`);
  process.exit(1);
} else if (cmd === "take" && asAt >= 0 && !as) {
  console.error("usage: ringmaster next take <n|id> --as <ID>");
  process.exit(2);
} else if (cmd === "take" && tierAt >= 0 && !TIERS.includes(tier)) {
  console.error("usage: ringmaster next take <n|id> --tier S|V|L|H (S small, V a look, L logic, H harness)");
  process.exit(2);
} else if (cmd === "close") {
  let taken = readJson(TAKEN, []), card = taken.find(t => t.id === n);
  if (card && reason?.trim()) locked(() => {
    taken = readJson(TAKEN, []); // as it is under the lock (T896)
    card = taken.find(t => t.id === n);
    if (!card) return;
    card.closed = { why: reason.trim(), at: new Date().toISOString() };
    writeJson(TAKEN, taken);
  });
  if (!card || !reason?.trim()) {
    console.error(card ? 'usage: ringmaster next close <id> "<why>"' : `ringmaster next close: ${n ?? "(no id)"} isn't a taken card (${taken.filter(t => !t.closed).map(t => t.id).join(", ") || "none taken"})`);
    process.exit(2);
  }
  try { dropMergedNotes(projectPaths(PROJECT), card.id, "closed"); }
  catch (error) { console.error(`Could not clear held notes for ${card.id}: ${error.message}`); }
  console.log(`Closed: ${card.id} (${card.closed.why})`);
  // T561: a blocker a member filed on the card's branch is moot now: closed, saying why; a question is named, left open
  // a branch carrying other codes too (t561-t562-x) keeps its blocker while one of them is a card still running (T597)
  const running = (c) => taken.some(t => t.id === c && !t.closed && !t.finished);
  const asks = closeAsks(b => { const codes = branchCodes(b); return codes.includes(card.id) && !codes.some(c => c !== card.id && running(c)); }, `${card.id} was closed (${card.closed.why})`);
  if (asks.closed.length) console.log(`Closed with it: ${asks.closed.map(a => `${a.name}'s blocker (on ${a.branch})`).join(", ")}`);
  if (asks.open.length) console.log(`Still open, the designer's to answer: ${asks.open.map(a => `${a.name}'s question (on ${a.branch})`).join(", ")}`);
} else if (cmd === "unqueue") {
  // off the queue unstarted (T239): kept with its why, never into taken.json
  if (index < 0 || !reason?.trim()) {
    console.error(index < 0 ? `ringmaster next unqueue: ${n ?? "(no id)"} isn't a queued card (${list.map(x => x.id).filter(Boolean).join(", ") || "none queued"})` : 'usage: ringmaster next unqueue <n|id> "<why>"');
    process.exit(2);
  }
  // the designer's own card (T571 (c)): its answer goes where they see it, so it needs one
  const p = projectPaths(PROJECT);
  // both bells the board writes: the data folder's, and the state folder's from before the project was registered (T896)
  // unregistered projects of one folder name share the second: a line there that names another folder is that project's.
  // One naming none (from before the board said), or a folder that's gone (this one, moved?), counts as this project's
  const real = (d) => { try { return realpathSync(d); } catch { return ""; } };
  const others = (l) => { const d = typeof l?.project === "string" && real(l.project); return !!d && d !== real(PROJECT); };
  const bells = () => [...bellLines(p.bell), ...bellLines(`${STATE}/bell.jsonl`).filter(l => !others(l))];
  // why card `c` can't come off with no answer, or "": it is theirs, or the bell can't say whose it is (T896)
  const unanswered = (c) => {
    if (answer?.trim() || !c.id) return "";
    let lines;
    try { lines = bells(); }
    catch (e) { return `can't tell whether ${c.id} is a card the designer queued: ${e.message}. Repair that file and run this again, or answer the card with --answer "<text>"`; }
    return lines.some(l => l?.kind === "next" && l.id === c.id) ? `${c.id} is a card the designer queued: answer it where they see it, with --answer "<text>" (it shows on the board as an answered Ask thread)` : "";
  };
  const refuse = (no) => { console.error(`ringmaster next unqueue: ${no}`); process.exit(2); };
  let no = unanswered(list[index]);
  if (no) refuse(no);
  const why = reason.trim();
  // a card named by its place may have no number yet: it gets it now, since the board shows an answer by its card (T896)
  if (answer?.trim() && !list[index].id) list[index].id = (locked(() => cardNow(numberAll(p).next, list[index])) ?? gone(list[index])).id;
  // the answer first: if the asker's lock can't be had, the card stays queued and the command can be run again. A run
  // that stopped after the answer and before the queue's write (T597) left its answer-card line: the rerun reuses it, so
  // the board makes one thread, not two
  // (a bell that can't be read can't say the card is unchanged since: a second thread, never an old answer reused)
  const earlier = answer?.trim() ? (() => { try { return priorAnswer(asks(p), list[index], bells()); } catch { return null; } })() : null;
  if (answer?.trim() && !earlier) answerCard(p, list[index].id, String(list[index].text ?? ""), answer.trim(), readAt);
  if (earlier) console.log(`ringmaster next unqueue: ${list[index].id} was answered on the board already (${earlier.at}): that answer stands`);
  // the queue as it is now (T590): the board may have added or changed a card while the answer waited for the asker's
  // lock, so the card comes off a fresh read, found by its id; the list read at the start is never written back over it.
  // Whose card it is is asked again there: the board rings a designer's card in the hold that queues it (T896). An answer
  // takes off only the card it was given for: one whose words or images changed while it waited stays
  let left = false, changed = false;
  const item = locked(() => {
    const now = readJson(NEXT, []), it = cardNow(now, list[index]);
    left = !it;
    changed = !!it && !!answer?.trim() && cardDigest(it) !== cardDigest(list[index]);
    no = it ? unanswered(it) : "";
    if (left || changed || no) return null;
    writeJson(NEXT, now.filter(x => x !== it));
    writeJson(UNQUEUED, [...readJson(UNQUEUED, []), { ...it, unqueued: { why, at: new Date().toISOString(), ...(answer?.trim() ? { answer: answer.trim() } : {}) } }]);
    return it;
  });
  if (left && answer?.trim()) { console.error(`ringmaster next unqueue: ${list[index].id ?? list[index].text} came off the queue meanwhile: the answer is on the board, nothing else changed`); process.exit(1); }
  if (changed) { console.error(`ringmaster next unqueue: ${list[index].id} was changed while the answer waited: it stays queued. That answer is on the board, for the card as it was; read the card again (ringmaster next) and run this again with an answer for it as it is now`); process.exit(1); }
  if (left) gone(list[index]);
  if (no) refuse(no);
  // its last state ends here (T603): a release's free minutes stop counting it
  queueGone(item.id);
  logPm(`Took ${item.id ? item.id + " " : ""}off the queue: ${why}${answer?.trim() ? ` (answered on the board: ${answer.trim()})` : ""}`, "other");
  console.log(`Unqueued: ${item.id ?? item.text} (${why})${answer?.trim() ? "; the answer goes on the board as an Ask thread" : ""}`);
} else if (cmd === "sweep" && args.length <= 2 && (args.length === 1 || args[1] === "--dry")) {
  sweep(args[1] === "--dry");
} else if (cmd === "take" && index >= 0) {
  // the minutes it stayed held once every card it waited for was done (T435), for the started event below
  const ready = readyNow().find(r => r.item === list[index]);
  // off the queue, and its hold with it; the + conversation it came from (`question`, `study`) rides along (T506)
  // both files in one hold (T896), the card as the queue has it then; one that left it meanwhile isn't taken
  let id, block, stackBase, tierNow, savedH, unbriefed, names = [], no = "";
  const item = locked(() => {
    const now = readJson(NEXT, []), item = cardNow(now, list[index]);
    if (!item) return null;
    // a card that waits for the designer isn't the PM's to start (T906); asked before the harness line, whose hold would
    // take that one's place
    no = designerHold(projectPaths(PROJECT), item);
    if (no) return item;
    // at most H_MAX H cards being built at once (D-effq2), never one overlapping an unmerged H card's Touches
    // (D-harnessLine): refused, and held after the one it waits for. Asked in this hold, of the cards taken by now, so
    // two takes at once can't both pass (T896)
    // a card its hold or a refused take marked H stays H when no --tier is given (T887)
    tierNow = tier ?? item.tier;
    savedH = !tier && item.tier === "H";
    // one whose Touches name a harness path is on the line whatever its tier (T934); the tier it was given stays on it
    const card = { ...item, id: as || item.id, tier: tierNow };
    // renamed (--as) with no brief under the new code yet, it keeps the files its old brief names (an H card needs the new one)
    if (tierNow !== "H" && as && item.id !== as && !briefOf(as)) { const kept = allTouches({ ...item, tier: tierNow }); if (kept.length) card.touches = kept; }
    names = harnessTouches(card);
    // one that can start stacked on the done cards it shares files with isn't refused (T1038), whoever wrote its hold
    block = onHarnessLine(card) ? harnessWait(card) : null;
    if (block?.base) { stackBase = block.base; block = null; }
    if (block) { Object.assign(item, { hold: harnessHold(block, item.hold), ...(tierNow ? { tier: tierNow } : {}) }); writeJson(NEXT, now); return item; }
    // no brief, no take (T962): with no Touches to read, nothing says which running card it shares files with. Asked after
    // the line, whose hold says so in its own words; renamed, its old brief will do for any but an H card (above)
    unbriefed = !briefOf(card.id) && (tierNow === "H" || !briefOf(item.id));
    if (unbriefed && tierNow !== "S") return item;
    writeJson(NEXT, now.filter(x => x !== item));
    id = as || item.id;
    // taken under another code (--as), a pick a decide set (`next pick --decide`) stays behind: that decide is about the old
    // card, so the renamed one starts on the board default (T782 review)
    if (as && item.pickDecide && item.id !== as) for (const k of ["agent", "agentBy", "model", "modelBy", "effort", "pickDecide"]) delete item[k];
    if (id) writeJson(TAKEN, [...readJson(TAKEN, []).filter(t => t.id !== id), { id, text: item.text, at: new Date().toISOString(), category: item.category, ...(as && item.id && item.id !== as ? { was: item.id } : {}), ...(tierNow ? { tier: tierNow } : {}), ...(card.touches?.length ? { touches: card.touches } : {}), ...(item.agent ? { agent: item.agent } : {}), ...(item.agent && item.agentBy === "designer" ? { agentBy: "designer" } : {}), ...(item.model ? { model: item.model } : {}), ...(item.model && item.modelBy ? { modelBy: item.modelBy } : {}), ...(item.agent && item.pickDecide ? { pickDecide: item.pickDecide } : {}), ...(item.effort ? { effort: item.effort } : {}), ...(item.queueDecide ? { queueDecide: item.queueDecide } : {}), ...(item.images?.length ? { images: item.images } : {}), ...(item.question ? { question: item.question } : {}), ...(item.followed ? { followed: item.followed } : {}), ...(item.study ? { study: item.study } : {}), ...(item.idea ? { idea: item.idea } : {}), ...(item.from ? { from: item.from } : {}) }]);
    return item;
  }) ?? gone(list[index]);
  if (no) forDesigner(no);
  // said on a refusal and on a take: its tier alone doesn't show it's on the line (T934)
  const byTouches = names.length && (tierNow !== "H" || savedH) ? `${as || item.id || "The card"}'s Touches name ${names.slice(0, 3).join(", ")}${names.length > 3 ? `, +${names.length - 3} more` : ""}: it's on the harness line whatever its tier.` : "";
  if (block) {
    const named = block.cards.map(t => `${t.id} ("${t.text}"${block.building.includes(t) ? "" : ", built"})`).join(" and ");
    // a full line's reason doesn't speak of the brief (T934)
    const code = as || item.id, noBrief = code && !briefOf(code) && !block.why.includes("new-task") ? ` ${code} has no brief yet either: write it with ringmaster new-task ${code} <slug> "<title>" --body <file> before it is taken again.` : "";
    console.error(`ringmaster next take: ${named} ${block.cards.length === 1 ? "is the unmerged harness card" : "are the unmerged harness cards"}; H cards build ${H_MAX} at once at most, never overlapping an unmerged one.${savedH ? ` No --tier was given, so the H saved on ${item.id ?? "the card"} by an earlier hold or take was used${names.length ? "" : "; give --tier S, V or L if it isn't an H card"}.` : ""}${byTouches ? ` ${byTouches}` : ""}${noBrief} Held: ${item.hold.reason}`);
    process.exit(1);
  }
  if (unbriefed && tierNow !== "S") {
    const code = as || item.id || "<ID>";
    console.error(`ringmaster next take: ${as || item.id || "the card"} has no brief yet: write it with ringmaster new-task ${code} <slug> "<title>" --body <file>, then take it again. Nothing changed: it stays in Queued`);
    process.exit(1);
  }
  logPm(`Started ${id ? id + ": " : ""}${item.text.split("\n")[0]}`, "started");
  const holdMins = ready && Number.isFinite(ready.at) ? Math.max(0, Math.round((Date.now() - ready.at) / 60_000)) : undefined;
  // its kept state goes; taken under another code (--as), its last state ends here too: no started names it (T603 review 1)
  queueGone(item.id, { gone: !!item.id && item.id !== id });
  // when it was queued (T607: ask to main's queue wait starts there), the card it follows up, if any, and the code it
  // was queued (and held) as when taken --as
  append(DATA, { kind: "started", code: id ?? null, ...(Date.parse(item.at) ? { queued: item.at } : {}), ...(item.from ? { from: item.from } : {}), ...(item.id && id && item.id !== id ? { was: item.id } : {}), ...(holdMins !== undefined ? { holdMins, after: ready.blockers.map(b => b.code) } : {}) });
  console.log(item.text);
  if (byTouches && tierNow !== "H") console.error(byTouches);
  if (ready?.base ?? stackBase) console.error(`Start it stacked: ringmaster team … --base ${ready?.base ?? stackBase}`);
  if (unbriefed) console.error(`${id ?? "The card"} has no brief yet: give ringmaster team a short file or a paragraph starting "${id ?? "<ID>"}: …", with Done = and Touches:`);
  if (tier === "V" && process.env.RINGMASTER_PM === "1") console.error("For the visual brief and final preview: ringmaster guide looks");
} else if (cmd === "hold" && index >= 0 && after?.includes("HARNESS")) {
  // the harness line (T132): the automatic H hold, checked again on every run
  const item = list[index];
  if (merged) { console.error("ringmaster next hold: --merged doesn't go with --after harness (the harness line's hold lifts itself)"); process.exit(2); }
  if (after.length > 1) { console.error("ringmaster next hold: --after harness stands alone (the harness line's hold follows whichever H cards run)"); process.exit(2); }
  const no = designerHold(projectPaths(PROJECT), item);
  if (no) forDesigner(no); // before the line's own answer, which may be "take it"
  const b = harnessWait(item);
  if (b?.base) { console.error(`ringmaster next hold: ${item.id ?? item.text} can start now, stacked on ${b.shared.map(([c]) => c).join(" and ")} (done): ringmaster next take ${item.id ?? n}, then ringmaster team … --base ${b.base}`); process.exit(1); }
  if (!b) { console.error(`ringmaster next hold: the harness line has room for ${item.id ?? item.text} now (fewer than ${H_MAX} H cards being built, no unmerged one overlapping): take it, ringmaster next take ${item.id ?? n} --tier ${item.tier && onHarnessLine(item) ? item.tier : "H"}`); process.exit(1); }
  // a tier it was given stays on it when its Touches alone put it on the line (T934)
  changeHold(item, c => { c.hold = harnessHold(b, c.hold); if (!c.tier || !onHarnessLine(c)) c.tier = "H"; });
  if (item.id) append(DATA, { kind: "held", code: item.id, on: "other" });
  console.log(`Held: ${item.id ?? item.text} on the harness line (${b.reason}); it lifts itself when the line has room`);
} else if (cmd === "hold" && index >= 0 && reason?.trim()) {
  const links = linksFor(reason, list[index].id);
  // the same words again keep the hold's time (T435): only a new reason counts as re-holding a ready card
  changeHold(list[index], c => {
    const was = c.hold, at = was && !was.auto && was.reason === reason.trim() && was.at ? was.at : new Date().toISOString();
    c.hold = { reason: reason.trim(), at, ...links };
  });
  // what it waits on now (T607), as each hold is written: the designer, a release, or other work
  if (list[index].id) append(DATA, { kind: "held", code: list[index].id, on: holdOn(reason) });
  console.log(`Held: ${list[index].id ?? list[index].text}${afterWords(links)}${harnessHint(reason, list[index].id ?? n)}`);
} else if (cmd === "unhold" && index >= 0) {
  let had;
  changeHold(list[index], c => { had = !!c.hold; unhold(c); });
  if (had && list[index].id) append(DATA, { kind: "held", code: list[index].id, on: null });
  console.log(`Unheld: ${list[index].id ?? list[index].text}`);
} else if (cmd === "pick") {
  pickWorker();
} else if (cmd === "queue") {
  queueApproved();
} else if ((cmd === "hold" || cmd === "unhold") && index < 0 && readJson(TAKEN, []).some(t => t.id && t.id.toUpperCase() === String(n).toUpperCase())) {
  // a taken card has no hold (T435): another project's T251 was taken, then its hold was refused with the usage, unread
  console.error(`ringmaster next ${cmd}: ${String(n).toUpperCase()} is taken already (off the queue): a hold is only on a queued card. ${cmd === "hold" ? "Start it when its blocker is done, or close it (ringmaster next close)." : "Nothing to lift."}`);
  process.exit(2);
} else {
  console.error(USAGE + (["take", "hold", "unhold"].includes(cmd) ? ` (there are ${list.length})` : ""));
  process.exit(2);
}

/** `next pick` (T782): a queued or taken card's worker, from the decide the designer answered naming it. The card is
 *  changed from a fresh read under the queue's lock (T896) and written only if the file is unchanged since (round 5,
 *  updateJson): a hold, unqueue or take made meanwhile is kept, and the pick is checked on the card as it is then. */
function pickWorker() {
  if (!n || args.length !== 2 || !pick.agent || !decideGiven) { console.error(PICK_USAGE); process.exit(2); }
  const want = String(n).toUpperCase(), mine = x => x?.id && String(x.id).toUpperCase() === want;
  const inTaken = readJson(TAKEN, []).some(mine);
  if (!inTaken && !readJson(NEXT, []).some(mine)) { console.error(`ringmaster next pick: ${n} isn't a queued or taken card`); process.exit(2); }
  const file = inTaken ? TAKEN : NEXT;
  const fail = (msg) => { throw Object.assign(new Error(msg), { pick: true }); };
  let done;
  let r;
  try {
    r = locked(() => updateJson(file, [], (read) => {
      // the designer's press of a tagged option on the board (its bell's stamped line), on a decide about this card; read
      // in this hold, so a card taken off the queue and queued again meanwhile is asked about again (T896)
      const src = decideSources();
      if (src.error) fail(`${src.error}. Fix the file, or ask the designer to add the card from New task.`);
      const cards = Array.isArray(read) ? read : [];
      const i = cards.findIndex(mine);
      if (i < 0) fail(`${n} came off ${inTaken ? "the taken list" : "the queue"} while it was picked: run it again`);
      const card = cards[i];
      if (card.closed || card.finished) fail(`${card.id} is ${card.closed ? "closed" : "finished"}: nothing to start`);
      // a card taken under another code (`take --as`, the PM's naming) can't take a decide's pick: its code may be a
      // decide's card it isn't (T782 review); the designer picks its worker from New task
      if (card.was) fail(`${card.id} was taken as ${card.was}, so a decide about ${card.id} may not be about it. Ask the designer to add it from New task with the worker selected.`);
      const ok = workerDecide({ ...src, id: decideGiven, agent: pick.agent, model: pick.model, codes: [card.id], card }); // not its was code: `take --as` is the PM's naming
      if (ok.error) fail(ok.error);
      // another worker drops the old one's model and effort (a Claude model or Max means nothing to Codex); the same keeps them
      const same = card.agent === pick.agent;
      const { agent: _a, agentBy: _ab, model: _m, modelBy: _mb, effort: _e, pickDecide: _d, ...rest } = card;
      // the option's model when it names one (workerDecide refused another); else the PM's --model, or the card's own
      const model = ok.worker.model ?? pick.model ?? (same ? card.model : undefined);
      const effort = pick.effort ?? (same ? card.effort : undefined);
      const checked = parsePick({ agent: pick.agent, model, effort });
      if (checked.error) fail(checked.error);
      const modelBy = !checked.model ? "" : ok.worker.model ? "designer" : pick.model ? "" : (same ? card.modelBy ?? "" : "");
      cards[i] = { ...rest, ...checked, agentBy: "designer", ...(modelBy ? { modelBy } : {}), pickDecide: ok.entry.id };
      done = { card, checked, ok };
      return cards;
    }));
  } catch (e) {
    if (!e.pick) throw e;
    console.error(`ringmaster next pick: ${e.message}`);
    process.exit(2);
  }
  if (r.error) { console.error(`ringmaster next pick: ${r.error}; nothing was picked. Run it again.`); process.exit(2); }
  const { card, checked, ok } = done;
  logPm(`${card.id}'s worker: ${formatPick(checked) || checked.agent}, the designer's pick in ${ok.entry.id}`, "other");
  console.log(`${card.id} (${inTaken ? "taken" : "queued"}) starts on ${formatPick(checked) || checked.agent}: the designer's pick in ${ok.entry.id} ("${ok.option}"). ringmaster team starts it with no AGENT=; a member already on it keeps its worker until a fresh start.`);
}

/** `next queue` (T772): a parked To do card into the queue, from the decide the designer approved it in. The check and the
 *  move are one hold of the answers' lock and the queue's (in that order, queue-lib.mjs), on the files as they are then. */
function queueApproved() {
  if (!n || args.length !== 2 || !decideGiven) { console.error(QUEUE_USAGE); process.exit(2); }
  const p = projectPaths(PROJECT), want = String(n).toUpperCase(), mine = x => String(x?.id ?? "").toUpperCase() === want;
  const cards = f => [].concat(readJson(f, []) ?? []);
  let card, by, hold, first = "";
  const move = () => locked(() => {
    card = cards(p.todo).find(mine);
    if (cards(NEXT).some(mine)) return `${n} is queued already`;
    if (cards(TAKEN).some(mine)) return `${n} is taken already`;
    if (!card) return `${n} isn't a card in To do`;
    by = approvedIn(decideGiven, card);
    if (by.error) return by.error;
    // the designer's condition holds it, linked to the cards it names as any hold is (linksFor)
    if (by.when) {
      const reason = `${by.id}: ${by.when}`, after = holdDrift({ reason, after: [] }, knownCodes({ list }), card.id);
      hold = { reason, at: new Date().toISOString(), ...(after.length ? { after } : {}) };
    }
    const no = queueTodo(p, card, { decide: by.id, hold });
    // a card made from a rule may wait for the designer before that (T929): it says both, and no command that is refused
    if (!no) first = designerHold(p, cards(NEXT).find(mine));
    return no;
  });
  let no;
  try { no = withAnswerLock(QUEUE, move); }
  catch (e) {
    if (!(e instanceof AnswerLockTimeout)) throw e;
    no = "the designer's answers are being written: try again";
  }
  if (no) { console.error(`ringmaster next queue: ${no}. Nothing was queued.`); process.exit(2); }
  if (hold) append(DATA, { kind: "held", code: card.id, on: holdOn(hold.reason) });
  logPm(`Queued ${card.id} from To do: the designer approved it in ${by.id}`, "other");
  console.log(`Queued: ${card.id} ${card.text}\nThe designer approved it in ${by.id} ("${by.words}").${first ? `\nHeld: ${first}.` : ""}${hold ? `\n${first ? "Then held" : "Held"} on their condition: ${hold.reason}${afterWords(hold)}. ${first ? `Only then is it yours to lift, once that is met: ringmaster next unhold ${card.id}` : `Lift it when that is met: ringmaster next unhold ${card.id}`}` : ""}`);
}

/** The card codes `s` names. */
function codesIn(s) { return (String(s ?? "").match(/(?<![A-Za-z0-9])T\d+[a-z]?(?![A-Za-z0-9])/gi) ?? []).map(c => c.toUpperCase()); }
/** The cards `s` says to start, each with its condition ("once T9 lands") or "": those listed right after a Start, Build
 *  or Queue that opens a clause ("Start all five: T5, T6 and T7 now, T8 once T9 lands" starts T5 to T8). A card counts only
 *  where the words plainly start it: one with other words after it ("T6 must wait", "T6 later"), one joined to such a card
 *  by "and", and one named anywhere else don't, nor does one in a question about starting it ("If we start T5, …"). A
 *  sentence offering an "or" starts none unless the answer itself says Start (`chosen`): a Yes to it doesn't say which. */
function startsIn(s, chosen) {
  const out = new Map();
  for (const part of String(s ?? "").split(/[.;?!\n]+/)) {
    if (!chosen && /\bor\b/i.test(part)) continue;
    for (const m of part.matchAll(/(?:^|[,:(]|\b(?:and|then|yes|please|now)\s)\s*(?:(?:can|could|should|shall) we\s+)?(?:start|build|queue)\b(?:[\s:,]|\b(?:all|both|the|these|those|parked|cards?|now|two|three|four|five|six|seven|eight|nine|ten|\d+)\b)*(?=T\d)/gi)) {
      // a question about starting it, or a no, isn't a go ("If we start T5, will …")
      if (/\b(?:if|whether|unless|would|will|what|how|why|not|never|no|without|before|until)\b|n['’]t\b/i.test(part.slice(0, m.index))) continue;
      let rest = part.slice(m.index + m[0].length), run = [], c;
      const eat = (re) => { const x = re.exec(rest); if (x) rest = rest.slice(x[0].length); return x; };
      while ((c = eat(/^(T\d+[a-z]?)(?![A-Za-z0-9])\s*/i))) {
        run.push(c[1].toUpperCase());
        eat(/^(?:(?:now|first|next|today)\b\s*)+/i);
        if (eat(/^(?:,\s*)?(?:and|&|\+)\s*(?:then\s+)?(?=T\d)/i)) continue;
        if (rest && !/^(?:[,:()\u2013\u2014-]|(?:once|after|before|when|while|as|on(?! hold)|with|in|to|for|from|and|or(?!\s+T\d))\b)/i.test(rest)) break;
        const when = /^,?\s*((?:once|after|when|as soon as)\b[^,;:()]*)/i.exec(rest)?.[1].trim() ?? "";
        run.forEach(x => out.set(x, when));
        run = [];
        if (!eat(/^,\s*(?:then\s+)?(?=T\d)/i)) break;
      }
    }
  }
  return out;
}
/** Decide `id` as the designer's go for to-do `card` (T772): { id, words }, or { error }. Their newest answer to it on the
 *  board's bell (decideSources, as `next pick` reads it), the one on record, is Yes, Start or the rec, and the decide names
 *  the card. workerDecide's own rule ties a decide to one card by its id alone; a go may name several. */
function approvedIn(id, card) {
  const key = id.toLowerCase(), is = x => String(x?.id ?? "").toLowerCase() === key, flat = s => String(s ?? "").replace(/\s+/g, " ").trim();
  const src = decideSources();
  if (src.error) return { error: src.error };
  const queue = readJson(QUEUE, {}) ?? {};
  const asked = (Array.isArray(queue.decide) ? queue.decide : []).filter(is), kept = src.sections.flatMap(s => s.entries).filter(is);
  if (!asked.length && !kept.length) return { error: `${id} isn't a decide on the board or in the ledger (decided.md)` };
  if (asked.length + kept.length > 1) return { error: `${id} was asked more than once, so its answer can't be tied to one of them` };
  const d = asked[0] ?? kept[0], given = readJson(ANSWERS, {})?.[d.id];
  if (d.supersededBy) return { error: `${d.id} is superseded by ${d.supersededBy}: name the decide that holds now` };
  if (d.look || /^b-/i.test(d.id) || (kept[0] && isUnknown(d))) return { error: `${d.id} isn't a decide the designer answered` };
  if (d.branch || isMergeLine(d)) return { error: `${d.id} is a merge decide: it approves a branch, not a start` };
  const recorded = flat(asked[0] ? given?.text ?? given : d.answer).replace(/ · Images: .*$/, "");
  if (!recorded) return { error: `${d.id} isn't answered yet` };
  const here = path.resolve(PROJECT), at = src.bells.findLastIndex(b => b?.kind === "answer" && is(b) && (b.project == null || b.project === here));
  const last = src.bells[at], words = flat(last?.text), code = String(card.id).toUpperCase();
  if (!words || last.designer !== true) return { error: `${d.id} has no answer the designer gave on the board page` };
  if (words !== recorded) return { error: `${d.id}'s answer on record ("${recorded}") isn't the designer's newest on the board ("${words}")` };
  // unregistered checkouts of one folder name share the state folder's bell: there an answer has to name this project
  if (last.project == null && path.resolve(boardBell()) !== path.resolve(DATA, "bell.jsonl")) return { error: `${d.id}'s answer doesn't say which project's board it was given on` };
  if (last.decideChanged || (asked[0] && last.question && last.question !== questionDigest(d))) return { error: `${d.id} changed after the designer opened it: ask again` };
  const option = flat(last.option);
  if (option && option !== words) return { error: `${d.id}'s answer has notes ("${words}"), which may change it: ask again` };
  // the rec: its own words, or the option it names (the ledger's bucket keeps that one)
  const rec = words === flat(d.rec) || (!!option && (asked[0] ? flat(recOption(d.rec ?? "", d.options ?? [])) === option : d.bucket === "with"));
  // Yes or Start with nothing that narrows it ("Yes, start them all now"); a pressed option that starts cards by number; or
  // the rec, when it does that or opens as a go with no condition ("Build it first", never "Maybe later" or "Blue")
  const said = words.replace(/^[A-Z]:\s+/, ""); // (an option's letter, "A: Start T5", aside)
  const bare = /^(?:yes|start)(?:[\s,]+(?:yes|start|it|them|all|both|now|today|please|go|ahead|the|these|cards?|two|three|four|five|six|seven|eight|nine|ten|\d+))*[.!]?$/i.test(said);
  const starts = startsIn(words, true), wait = /\bnot (?:yet|now)\b|^(?:no|not|none|neither|nothing|don['’]?t|do not|never|hold|wait|later|leave|keep|park|skip|drop|cancel|close|stop|pause|defer|delay|postpone|shelve|abandon)\b/i.test(said);
  const goes = /^(?:yes|start|build|queue|begin|go)(?=$|[.,:;!]|\s+(?:ahead|it|them|all|both|now|this|these|today|first|on)\b)/i.test(said) && !/\b(?:if|unless|once|after|until|when|before|but|or|instead)\b/i.test(said);
  if (wait || !(bare || ((option || rec) && starts.size) || (rec && goes))) return { error: `${d.id} was answered "${words}": only Yes, Start, an option that starts ${card.id} by its number, or a rec to go ahead queues it` };
  // which cards: the answer's own; else, when it says nothing of this one, the title's; else the question's. An id that
  // names the card stands in for a title that starts "it" and names none
  const chosen = /^(?:yes,?\s+)?start\b/i.test(said), inTitle = codesIn(d.title), own = codesIn(idCode(d.id));
  const from = starts.size ? starts : startsIn(inTitle.length ? d.title : d.q, chosen);
  const named = starts.has(code) || (!starts.size && !codesIn(words).includes(code) && (
    inTitle.length ? from.has(code)
    : own.length ? own.includes(code) && /^(?:(?:can|should|shall) we\s+)?(?:start|build|queue)\b/i.test(d.title ?? "") && (chosen || !/\bor\b/i.test(d.title))
    : from.has(code)));
  if (!named) return { error: `${d.id} doesn't say to start ${card.id} (name it after Start: "Start ${card.id} and …?")${kept[0] ? "; a decide's question isn't kept once it's cleared, only its title and answer" : ""}` };
  // the go was for the card as it was then, as a worker pick's is (workerDecide)
  if (src.bells.slice(at + 1).some(b => b?.kind === "edit" && String(b.id ?? "").toUpperCase() === code && (b.project == null || b.project === here)) || (last.card === card.id && last.cardDigest && last.cardDigest !== cardDigest(card)))
    return { error: `${card.id}'s text or images changed since the designer answered ${d.id}: ask again` };
  // sent back to To do, or unqueued, since the press: that go is spent
  const pressed = Date.parse(last.at) || 0;
  if (src.bells.slice(at + 1).some(b => b?.kind === "cancel" && String(b.id ?? "").toUpperCase() === code && (b.project == null || b.project === here)) || src.unqueued.some(u => String(u?.id ?? "").toUpperCase() === code && (Date.parse(u.unqueued?.at) || Infinity) >= pressed))
    return { error: `${card.id} came off the queue after the designer answered ${d.id}: ask again` };
  return { id: d.id, words, when: from.get(code) ?? "" };
}

/** The one-off sweep (T114): the old inference from done lines, written onto the cards as `finished: {by: "sweep"}`. */
function sweep(dry) {
  const taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] });
  const done = Array.isArray(board.done) ? board.done : [];
  // the members carrying work now (a now, with its brief's and its now's codes), as the board works them out
  const { members } = progression({ people: board.people ?? [], registry: readJson(STATE + "/sessions.json", {}).members ?? [], briefs: (c) => briefOf(c) || null, next: [], taken: [], inbox: {}, queue: {}, merges: [] });
  // a card a merge on main names is finished by that fact already: the sweep is for the rest
  const merged = new Set(mainMerges().flatMap(finalCodes));
  const marks = [], said = [];
  let skipped = 0;
  for (const t of taken) {
    if (!t.id || t.closed || t.finished || merged.has(t.id)) continue;
    const line = done.find(l => finalCodes(l).includes(t.id));
    if (!line) continue;
    const by = Object.entries(members).find(([, codes]) => codes.includes(t.id))?.[0];
    if (by) {
      const now = (board.people ?? []).find(p => String(p.who).split(" ")[0] === by)?.now;
      said.push(`skipped ${t.id} (${t.text}): done line "${line}", but ${by} carries it (now "${now}")`);
      skipped++;
      continue;
    }
    said.push(`${dry ? "would finish" : "finished"} ${t.id} (${t.text}): done line "${line}"`);
    marks.push(t.id);
  }
  if (!dry && marks.length) locked(() => finishTaken(marks, "sweep"));
  // only a card the board has at Queued with nobody on it: one in review, with the designer or landing isn't left over
  const list = readJson(NEXT, []), { stages } = progressFor(projectPaths(PROJECT), {
    held: [].concat(readJson(STATE + "/held-merges.json", []) ?? []), landing: readJson(STATE + "/landing.json", null), work: board, git: {},
    queue: readJson(QUEUE, {}), answers: readJson(ANSWERS, {}), next: list, taken, registry: readJson(STATE + "/sessions.json", {}).members ?? [],
  });
  const busy = (id) => !["queued", "briefed"].includes(stages[id]?.stage ?? "queued") || !!stages[id]?.who || list.some(x => x.id === id);
  const maybe = maybeFinished({ taken, done, merges: mainMerges(), busy, brief: briefOf });
  said.push(...maybe.map(({ card, by }) => `maybe finished by ${by}: ${card.id} (${card.text}): if it is, ringmaster next close ${/\s/.test(card.id) ? JSON.stringify(card.id) : card.id} "finished by ${by}"`));
  const more = maybe.length ? `, ${maybe.length} maybe finished` : "";
  console.log([...said, dry ? `${marks.length} to finish, ${skipped} skipped${more} (dry run: nothing written)` : `${marks.length} finished, ${skipped} skipped${more}`].join("\n"));
}
