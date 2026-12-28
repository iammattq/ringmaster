#!/usr/bin/env node
// Acts on the designer's answer to a queue item: a decide item goes into the ledger, decided.md, in the designer's
// words; then the item leaves decisions.json and its answer leaves decisions-answers.json (all in the data folder).
//
// Merge approvals stay pending until merge.mjs confirms the landing and
// calls clearMerged with the answers it checked. The landing also clears the branch's other answered decides and looks
// (T773: an earlier round's "One more round" or Needs work), which this script refuses while they read as approvals.
//   ringmaster answer <id> ["<answer>"] [--feature "<feature>"] [--expect "<answer on the board>"]
//     (a safety rounds question, D-<card>rounds<n>, only once the designer has answered it on the board, T916)
//   ringmaster answer --hold <id> "<why>"   park the designer's answer while the PM waits on a check of its own (T286)
//
// Parking (T286): an approved answer the PM can't act on yet (a browser rerun it set itself, say) goes in
// STATE/parked-answers.json ({ id: { text, why, at, raised? } }) with the designer's words as they stand. While those
// words stand, the Stop guard doesn't raise it (once more past 2 hours) and the doorbell doesn't ring it (it's marked
// rung); the member's card says it waits on the PM, and why. `ringmaster merge` (through this script) or a plain answer
// clears the park; parking again replaces the reason and restarts the 2 hours.
//
// The answer, left out, is the one the designer gave on the board. The feature is the item's `feature`, else --feature,
// else "General". An item with `supersedes: "D###"` marks that line superseded. An item with a `rec` keeps it on the line,
// with how the answer stood to it (with, against or own: core/ledger.mjs bucketOf). The branch head a decide or look was
// posted at is kept (core/merge-heads.mjs) for the tool guard's merge check. The id goes in STATE/bell-cleared.json, so the
// doorbell never rings it again. Each answer goes on the metrics events log (T179, core/metrics-events.mjs) as
// {kind: "answered", id, feature?, code, asked, answered, cleared, merge, rec, tag, approved}: feature is the one its ledger
// line was filed under (T949; none when it has no line, or on an event from before T949), answered is when the designer gave
// these words on the board (their bell.jsonl answer line, T605; now when there's none), cleared when this ran (for a
// merge, its landing on main); asked is the item's `asked` (stamped by
// `ringmaster ask` and `looks add`; null on an item from before T179 or added elsewhere), merge whether it carries a branch
// (a decide also when its paired look does, or it carries a done line's kind; false for an approving answer the landing
// cleared beside the one that merged it, T773: it wasn't the merge's go, core/metrics.mjs approvalToMainMin), tag how the
// answer stood to the rec (as decided.md records it), approved by merge.mjs's own rule (a run item has none). A review send-back's decide and its
// look (`sendBack: true`, T485) log merge false and sendBack true.
// A look answered with anything but a bare "Good" (T195: "Needs work: <notes>", "Good: <notes>") goes in the ledger too,
// under the look's feature (else --feature, else "General"), so new-task's Settled, the PM's session start, ask and
// looks add carry the designer's words. A look approved (Good) that answered earlier Needs-work lines (its `answering`,
// set by looks add) marks them superseded by it. Images sent with an answer on the board (T396) are in
// decisions-answer-images.json, beside its words: the ledger line names them after a " · " ("· Images: <absolute paths>"),
// so a brief's Settled points at them, and a look's Good with images isn't bare, so it gets its line too. They leave that
// file with the answer. An answer from before T396 (T382: a Needs work's last line "Images: <paths>") reads the same.
import { spawnSync } from "node:child_process";
import { ANSWERS, ANSWER_IMAGES, DATA, LEDGER, PROJECT, QUEUE, STATE, TAKEN, needProject, projectPaths, rel, tidyLooks } from "./paths.mjs";
import { bucketOf, record, recText, supersede } from "./ledger.mjs";
import { keep, stampOf } from "./merge-heads.mjs";
import { approves, lookApproves } from "./stack.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { branchCodes } from "./board/origins.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { taskIds } from "./stats.mjs";
import { append } from "./metrics-events.mjs";
import { givenAt } from "./doorbell-check.mjs";
import { designerHold } from "./board/actions.mjs"; // (it imports this file too: only used inside functions)
import { isMain, localIso, readJson, stateFile, writeJson, writeState } from "./queue-lib.mjs";
import { codesOf, readHeld } from "./suite.mjs";
import { answerWarning } from "./knowledge-docs.mjs";
import { releaseKept } from "./kept-asks.mjs";

/** The safety review's rounds question (security-review.mjs capRounds): "D-T899rounds9". */
const ROUNDS = /^D-[A-Z]+\d+[a-z]?rounds\d+$/i;

/** The parked answers (T286): { id: { text, why, at, raised? } }. */
const PARKED = `${STATE}/parked-answers.json`;

const USAGE = `usage: ringmaster answer <id> ["<answer>"] [--feature "<feature>"] [--expect "<answer on the board>"]
         takes the item off the board with its answer; a decide's answer also goes into decided.md, a line of its own.
         <answer>    the designer's words, only when they gave them somewhere else: left out, the answer on the board is used
         --feature   the feature decided.md files it under, when the item names none
         --expect    does it only while the answer on the board is still exactly this
       ringmaster answer --hold <id> "<why>"
         clears nothing: parks an answer you can't act on yet, so the Stop check and the doorbell stay quiet about it
An approved merge isn't cleared here until its branch is in main: ringmaster merge does it once it has landed.`;

if (isMain(import.meta.url)) {
  needProject();
  try { withAnswerLock(QUEUE, () => manual(process.argv.slice(2))); releaseKept(); }
  catch (e) { console.error(e.message); process.exitCode = e.status ?? 1; }
}

/** Wrong or no arguments (T905): what the command takes and clears, and nothing is changed. */
function usage(why = "") { console.error(`${why ? `ringmaster answer: ${why}\n` : ""}${USAGE}`); process.exit(2); }

function manual(args) {
  if (args[0] === "--hold") {
    const [, hid, why] = args;
    if (!hid || !String(why ?? "").trim() || args.length > 3) usage('--hold takes an id and why, in one pair of quotes');
    const hq = readJson(QUEUE, null) ?? {}, text = String((readJson(ANSWERS, {}) ?? {})[hid] ?? "").trim();
    if (!["decide", "look", "run"].some(k => (hq[k] ?? []).some(x => x.id === hid))) { console.error(`${hid} is not on the queue`); process.exit(1); }
    if (!text) { console.error(`${hid}: the designer hasn't answered it on the board: nothing to park`); process.exit(1); }
    for (const f of ["parked-answers.json", "bell-rung.json", "bell-pending.json"]) stateFile(STATE, f); // all or none (T932)
    const parked = readJson(PARKED, {}) ?? {};
    parked[hid] = { text, why: String(why).replace(/\s+/g, " ").trim(), at: new Date().toISOString() };
    writeState(STATE, "parked-answers.json", parked);
    // the doorbell never rings these words for it (doorbell/hooks/bell.ts freshAnswers): a changed answer still rings
    writeState(STATE, "bell-rung.json", { ...(readJson(`${STATE}/bell-rung.json`, {}) ?? {}), [hid]: text });
    // the PM's park wins over a routine act the doorbell already holds for it (doorbell/hooks/routine.ts runPending would
    // merge it at the next idle): take that act off bell-pending.json; the PM merges by hand later
    const PENDING = `${STATE}/bell-pending.json`, held = [].concat(readJson(PENDING, []) ?? []);
    const covers = e => e?.act?.id === hid || (e?.act?.answers ?? []).some(([a]) => a === hid);
    const dropped = held.filter(covers);
    if (dropped.length) writeState(STATE, "bell-pending.json", held.filter(e => !covers(e)));
    const also = [...new Set(dropped.flatMap(e => (e.act.answers ?? []).map(([a]) => a)))].filter(a => a !== hid);
    const acts = dropped.map(e => e.act.kind === "merge" ? `the merge of ${e.act.branch}` : `the clear of ${e.act.id}`).join(" and ");
    console.log(`${hid} parked ("${text.slice(0, 60)}"): ${parked[hid].why}. The Stop guard doesn't raise it and the doorbell doesn't ring it while that answer stands (raised once more past 2 hours)${dropped.length ? `; the doorbell's routine act waiting for your next idle, ${acts}, is off: run it yourself when the check is back${also.length ? ` (it also covered ${also.join(", ")}: act on that answer too)` : ""}` : ""}. ringmaster merge or ringmaster answer ${hid} clears the park.`);
    process.exit(0);
  }
  const fi = args.indexOf("--feature");
  const featureArg = fi >= 0 ? args.splice(fi, 2)[1] : undefined;
  // the doorbell's routine clear (T85): only while the designer's answer is still exactly this
  const ei = args.indexOf("--expect");
  const expected = ei >= 0 ? args.splice(ei, 2)[1] : undefined;
  const [id, typed] = args;
  if (!id || id === "--help") usage();
  if ((fi >= 0 && featureArg === undefined) || (ei >= 0 && expected === undefined)) usage(`${fi >= 0 && featureArg === undefined ? "--feature" : "--expect"} needs its words`);
  const flag = args.find(a => /^(?:-h|--[a-z][\w-]*)$/i.test(a));
  if (flag) usage(flag === "--hold" ? "--hold comes first" : `no option ${flag}`);
  if (args.length > 2) usage("the answer goes in one pair of quotes");
  clear(id, { typed, expected, featureArg, say: console.log });
}

// Snapshot the specific items, including an unanswered pair, before the merge.
// Check both again in one critical section before writing either ledger line.
// others: the branch's other answered decides and looks (T773), in the snapshot too; waiting: those with no answer, the
// approving decide's look included. id is null for an S merge. Throws when the clear after the merge would be refused
// (T932), so nothing merges with its approval left on the board.
export function mergeAnswers(id, branch) {
  const read = withAnswerLock(QUEUE, () => {
    const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {});
    const pair = id && q.look?.find(l => l.for === id)?.id;
    const about = onBranch(branch, q, given, pair ? [pair] : []).filter(x => x.id !== id);
    const others = about.filter(x => x.answer && x.id !== pair).map(x => x.id);
    const waiting = about.filter(x => !x.answer).map(x => x.id);
    if (id || others.length) clearable(STATE);
    return { q, given, others, waiting, snapshot: snapshot(id, q, given, others) };
  });
  releaseKept(); // the approval a stacked card's merge question waits for may be among them (T936)
  return read;
}

// The branch an item is about: its own, or that of the decide or look it is paired with.
function branchOf(x, q) { return x.branch || (x.for ? q.decide?.find(d => d.id === x.for) : q.look?.find(l => l.for === x.id))?.branch; }

// The decides and looks about a branch, looks first, as a pair is cleared.
// known: ids on it whose pair (and with it their branch) may have been cleared.
function onBranch(branch, q, given, known = []) {
  return [...(q.look ?? []), ...(q.decide ?? [])]
    .filter(x => (branch && branchOf(x, q) === branch) || known.includes(x.id))
    .map(x => ({ id: x.id, answer: String(given[x.id] ?? "").trim() }));
}

// One { id, row } per item, so a change can name the item it was on. The branch is in it: a pair can lose or change it.
function snapshot(id, q, given, others) {
  const images = readJson(ANSWER_IMAGES, {});
  const row = (item, name) => ({ id: item?.id ?? name, row: JSON.stringify(item ? [item, given[item.id], images[item.id], branchOf(item, q)] : null) });
  return [
    row(q.decide?.find(d => d.id === id), id),
    row(q.look?.find(l => l.id === id), id),
    row(q.look?.find(l => l.for === id), id),
    ...others.map(o => row([...(q.decide ?? []), ...(q.look ?? [])].find(x => x.id === o), o)),
  ];
}

export class ChangedDuringMerge extends Error {
  constructor(id) { super(`${id}: the item, answer or images changed during the merge. Nothing was cleared`); this.id = id; }
}

// Called only after merge.mjs has merged or verified the landing. No CLI bypass.
// The others go first, so the approving pair's ledger lines and recorded head (merge-heads.mjs keep) are the newest. Only a
// change to the approving pair stops it: the code is on main and nothing runs this step again. Another item never does: one
// that changed, or that is another queued card's approval, stays on the board; one that left it meanwhile
// (`ringmaster answer` cleared it) is skipped.
// Returns the others it cleared, and those it left: { id, why }. words: what to record for one the designer hasn't
// answered, merged by the overnight switch (core/overnight.mjs).
export function clearMerged(id, before, ids, others = [], words = {}) {
  const done = withAnswerLock(QUEUE, () => {
    const q = readJson(QUEUE, {}), cleared = [], left = [];
    // the approving pair's rows come first, told by place: another item may have become the pair's look meanwhile
    const now = snapshot(id, q, readJson(ANSWERS, {}), others), pairs = now.length - others.length;
    const differs = now.filter((x, i) => x.row !== before[i].row);
    const stop = now.slice(0, pairs).find(x => differs.includes(x));
    if (stop) throw new ChangedDuringMerge(stop.id);
    const changed = differs.map(x => x.id);
    for (const o of others) {
      const item = [...(q.decide ?? []), ...(q.look ?? [])].find(x => x.id === o);
      if (!item) continue;
      const held = heldFor(item);
      if (changed.includes(o)) left.push({ id: o, why: "changed during the merge" });
      else if (held) left.push({ id: o, why: `${codesOf(held).join(", ")}'s approval in the landing queue` });
      else { clear(o, { landed: true, other: true }); cleared.push(o); }
    }
    for (const x of ids) clear(x, { landed: true, typed: words[x] });
    return { cleared, left };
  });
  releaseKept(); // its branch is in main now (T936)
  return done;
}

// What a landed branch still has on the board (T773): { id, answer }, answer "" for none.
export const leftOnBranch = (branch, waiting) => withAnswerLock(QUEUE, () => onBranch(branch, readJson(QUEUE, {}), readJson(ANSWERS, {}), waiting));

/** The branch only a merge can clear this answer for, or "" when `ringmaster answer` may: its decide or look, answered with
 *  an approval, is about a branch not in main yet. The Stop guard words its nudge by it, so it never asks for a clear that
 *  is refused here. */
export function mergeOf(id, q, given) {
  const kind = ["decide", "look"].find(k => (q[k] ?? []).some(x => x.id === id));
  if (!kind) return "";
  const item = q[kind].find(x => x.id === id), pair = kind === "decide" ? (q.look ?? []).find(l => l.for === id) : undefined;
  const forDecide = kind === "look" && item.for ? (q.decide ?? []).find(d => d.id === item.for) : undefined;
  const answer = String(given[id] ?? "").trim();
  return approvalRefusal({ held: heldFor(item), landed: inMainAlready(item, q), kind, item, pair, forDecide, given, answer }) ? branchOf(item, q) ?? "" : "";
}

/** Whether what an item is about has landed: its branch is in main (once that is deleted, the head it was asked at), and
 *  none of its cards is still open. One in main with its card open is a landing cut short, whose merge has steps left (T684). */
function inMainAlready(item, q) {
  const branch = branchOf(item, q);
  if (!branch) return false;
  const codes = branchCodes(branch);
  if ((readJson(TAKEN, []) ?? []).some(t => codes.includes(t.id) && !t.finished && !t.closed)) return false;
  const stamp = stampOf(item, q)?.head, git = (...a) => spawnSync("git", ["-C", PROJECT, ...a], { encoding: "utf8" });
  const tip = git("rev-parse", "-q", "--verify", `refs/heads/${branch}^{commit}`).stdout?.trim() || (/^[0-9a-f]{7,40}$/i.test(stamp ?? "") ? stamp : "");
  return !!tip && git("merge-base", "--is-ancestor", tip, "refs/heads/main").status === 0;
}

// Pure so a read-only project snapshot can use the same refusal logic.
// held is the existing landing guard, checked before any new refusal. An item with no branch is never a merge's: `kind`
// alone names no code, and ringmaster merge refuses it too, so nothing else could ever clear it (R-9).
export function approvalRefusal({ held, landed, kind, item, pair, forDecide, given, answer }) {
  if (held) return "held";
  if (landed || kind === "run" || item.sendBack === true || forDecide?.sendBack === true) return;
  const board = String(given[item.id] ?? "").trim();
  const approving = text => kind === "look" ? lookApproves(text) : approves(text, item);
  if (kind === "look" && item.for) {
    // A paired Good can be filed once its decision was declined.
    if (!forDecide || !(forDecide.branch || item.branch)) return;
    const decision = String(given[forDecide.id] ?? "").trim();
    if (decision) return approves(decision, forDecide) ? "approval" : undefined;
  } else if (!(item.branch || pair?.branch)) return;
  if (approving(answer) || approving(board)) return "approval";
}

// The queued card an item is the approval of: its decide, its look alone, or the look paired to its decide.
export function heldFor(item) {
  return readHeld().find(h => h.id === item.id || Object.hasOwn(h.answers ?? {}, item.id) || (item.for && h.id === item.for));
}

/** The card an item is about: its branch's first code, else its title's (leading, then final parenthetical), else its id's
 *  ("D-T57m" reads T57m: the id is the last resort); never the item's own id ("L3"). A plan decide's id ends in "plan"
 *  ("D-T842plan" reads T842, T887), so a Wait on it is known to be the card's (core/pr.mjs heldByAnswer). Null for none. */
export function codeOf(it) {
  const title = String(it.title ?? "");
  return [...branchCodes(it.branch), ...leadingCodes(title), ...finalCodes(title), ...taskIds(it.id ?? "")].find(c => c !== it.id) ?? /^D-([A-Z]{1,3}\d+[a-z]?)plan\d*$/.exec(it.id ?? "")?.[1] ?? null;
}

/** Takes item `id` (of `kind`) off the board for good: the queue `q`, its answer in `given`, that answer's images, its
 *  park, and quiet for a late bell line. `at`: the project's files. The caller holds the answer lock and has recorded what
 *  was said: this script's clear, and a verdict on an idea's prototype (T867, core/board/actions.mjs). Throws with
 *  nothing changed when a state file it writes is a link leading outside (T932). */
export function offBoard(at, q, given, kind, id) {
  clearable(at.state);
  q[kind] = q[kind].filter(x => x.id !== id);
  writeJson(at.queue, tidyLooks(q, at.project));
  delete given[id];
  writeJson(at.answers, given);
  // its images (T396) go with it
  const imgs = readJson(at.answerImages, null);
  if (imgs && typeof imgs === "object" && id in imgs) { delete imgs[id]; writeJson(at.answerImages, imgs); }
  // its park, if any (T286), goes with it
  const file = `${at.state}/parked-answers.json`, parked = readJson(file, {}) ?? {};
  if (parked[id]) { delete parked[id]; writeState(at.state, "parked-answers.json", parked); }
  // the doorbell never rings this id again (doorbell/hooks/bell.ts, T65): a late or repeated bell line for it stays quiet
  const cleared = readJson(`${at.state}/bell-cleared.json`, []);
  writeState(at.state, "bell-cleared.json", [...(Array.isArray(cleared) ? cleared : []).filter(x => x !== id), id].slice(-500));
}

/** Throws when a state file offBoard writes can't be (stateFile). */
function clearable(state) { for (const f of ["parked-answers.json", "bell-cleared.json"]) stateFile(state, f); }

function clear(id, { typed, expected, featureArg, landed = false, other = false, say = () => {} }) {
  const q = readJson(QUEUE, null), given = readJson(ANSWERS, {});
  if (!q) throw new Error(`can't read ${QUEUE}`);
  const kind = ["decide", "look", "run"].find(k => (q[k] ?? []).some(x => x.id === id));
  if (!kind) throw new Error(`${id} is not on the queue`);
  const item = q[kind].find(x => x.id === id);
  // a card in the landing queue (T684, D-queueclear): its decide, its look alone, or the look paired to its decide is the
  // approval the landing re-reads; the landing clears it when the card lands (ringmaster merge's own clear runs after the
  // card leaves held-merges.json). Cleared now, the card would lose the answer it waits on.
  const held = heldFor(item);
  const answer = (typed ?? given[id] ?? "").trim();
  // a merge decide's paired look carries the branch (and `ringmaster merge` answers the look first, so the decide's `kind`,
  // which only a merge decide carries, stands in for it then)
  const pair = kind === "decide" ? (q.look ?? []).find(l => l.for === id) : undefined;
  // a look paired with a decide (`for`) that names no card is about the decide's card (T436: the metrics log's code is how
  // reply's study-look check finds a card's answered looks, core/study-first.mjs)
  const forDecide = kind === "look" && item.for ? (q.decide ?? []).find(d => d.id === item.for) : undefined;
  // a review send-back's decide and its look (T485, marked sendBack by ringmaster review-ask) carry the branch but merge
  // nothing: "Send it back" is never a merge's Needs work
  const sendBack = kind !== "run" && (item.sendBack === true || forDecide?.sendBack === true);
  const merge = !sendBack && Boolean(item.branch || pair?.branch || (kind === "decide" && item.kind));
  // Only the merge path can retire an approval. A typed substitute cannot
  // overwrite a newer board answer, including the other half of an approved pair.
  const board = String(given[id] ?? "").trim();
  // T916: only the designer gives a card more rounds, so the PM's words never stand in for a missing answer
  if (kind === "decide" && !board && ROUNDS.test(id)) throw new Error(`${id}: the designer hasn't answered it, and only the designer answers a safety rounds question, on the board. Wait for their answer, or take the question off with ringmaster withdraw ${id} "<why>". Nothing was cleared`);
  const refusal = approvalRefusal({ held, landed: landed || inMainAlready(item, q), kind, item, pair, forDecide, given, answer });
  if (refusal === "held") throw new Error(`${id} is ${codesOf(held).join(", ")}'s approval in the landing queue (${held.branch}): the landing queue clears it when the card lands, so don't clear it yourself. Nothing was cleared`);
  if (expected !== undefined && String(given[id] ?? "").trim() !== expected) { console.error(`${id}: the designer's answer is now "${String(given[id] ?? "").trim()}", not "${expected}": not cleared`); process.exit(3); }
  if (refusal) throw new Error(`${id}: the merge clears this approval when it lands. Nothing was cleared`);
  if (typed !== undefined && board && answer !== board) throw Object.assign(new Error(`${id}: the board has a different answer. Nothing was cleared`), { status: 3 });
  // the images sent with it (T396), else a T382 answer's own last line; on the ledger line after the words
  const shots = [].concat((readJson(ANSWER_IMAGES, {}) ?? {})[id] ?? []).filter(x => typeof x === "string");
  const legacy = /\n(?:Images: ([^\n]+))$/.exec(answer);
  const words = legacy ? answer.slice(0, legacy.index).trim() : answer;
  const pics = shots.length ? shots.join(", ") : legacy?.[1] ?? "";
  const ledgerAnswer = (words.replace(/\s+/g, " ") + (pics ? ` · Images: ${pics}` : "")).trim();
  const feature = item.feature ?? featureArg ?? "General";
  let bucket = null;
  clearable(STATE); // before the ledger has its line
  if (kind === "decide") {
    if (!answer) throw new Error(`${id}: no answer given and none on the board`);
    const title = String(item.title ?? item.q).replace(/\s+/g, " ").replace(/ — /g, " - ");
    bucket = bucketOf(item.rec, item.options, answer);
    record({ id, date: localIso().slice(0, 10), title, answer: ledgerAnswer, ...(bucket ? { rec: recText(item.rec), bucket } : {}) }, feature, item.supersedes);
  }
  // a look's notes (T195): its line, and the Needs-work lines a Good look answered are closed
  let noted = false, closed = [];
  if (kind === "look" && answer) {
    if (!/^good$/i.test(answer) || pics) {
      const title = String(item.title ?? item.what).replace(/\s+/g, " ").replace(/ — /g, " - ");
      record({ id, date: localIso().slice(0, 10), title, answer: ledgerAnswer, look: true }, feature);
      noted = true;
    }
    if (/^good\b/i.test(answer) && Array.isArray(item.answering)) closed = supersede(item.answering, id);
  }
  if (kind !== "run") keep(item, q); // the head a merge was asked at stays known to the tool guard
  // the head it was answered at, on the metrics log (T571: a Hold keeps the passed-PR alarm cleared until the head moves)
  const stamp = kind === "run" ? null : stampOf(item, q);
  const approved = kind !== "run" && (kind === "look" ? lookApproves(answer) : approves(answer, item));
  // the designer's own words on the board, before they leave: the metrics log's answered time is when the board took them
  // (T605), not now (a Merge or a Good is cleared when the landing queue lands it, minutes or hours later)
  const boardWords = String(given[id] ?? "").trim();
  offBoard({ queue: QUEUE, answers: ANSWERS, answerImages: ANSWER_IMAGES, state: STATE, project: PROJECT }, q, given, kind, id);
  // on the metrics log once the answer is done: built inside append's guard, so nothing in it can fail the answer now
  // (ringmaster merge reads a non-zero exit as a failed answer)
  append(DATA, () => {
    const now = new Date().toISOString();
    // the board's bell line for these words (the data folder's bell, or the state folder's for an unregistered project);
    // none (an answer the PM typed, a line past the tail read) falls back to now
    const answered = givenAt([`${DATA}/bell.jsonl`, `${STATE}/bell.jsonl`], id, boardWords, item.asked ?? null) ?? now;
    return {
    kind: "answered", id, ...(kind === "decide" || noted ? { feature: String(feature).trim() } : {}), code: codeOf(item) ?? (pair ? codeOf(pair) : forDecide ? codeOf(forDecide) : null), asked: item.asked ?? null, answered, cleared: now,
    merge: merge && !(other && approved), ...(item.branch || pair?.branch || forDecide?.branch ? { branch: item.branch || pair?.branch || forDecide?.branch } : {}), ...(stamp?.head ? { head: stamp.head } : {}), ...(sendBack ? { sendBack: true } : {}), rec: item.rec ? recText(item.rec) : null, tag: bucket,
    ...(kind === "run" ? {} : { approved }),
    };
  });
  say(kind === "decide" || noted ? `${id} recorded in ${rel(LEDGER)} and cleared` : `${id} cleared`);
  // T906: a sorted card's question (`sorts`) cleared while its card, which the designer's own answer lets go (board/actions.mjs
  // answeredSort), still waits: the words weren't their press, or were on the board and weren't carried out (T929)
  if (typeof item.sorts === "string") {
    const p = projectPaths(PROJECT), waiting = (f) => [].concat(readJson(f, null) ?? []).find(x => x?.id === item.sorts && x.sortAsk === id);
    const queued = waiting(p.next), parked = waiting(p.todo);
    const why = boardWords ? `the answer on the board (“${boardWords}”) wasn't carried out` : `the designer didn't answer ${id} themselves`;
    if (queued && designerHold(p, queued)) say(`${queued.id} stays held: ${why}. Their own Start it next on the board lets it go`);
    else if (parked) say(`${parked.id} still waits in To do: ${why}. Their own Start on the board lets it go`);
  }
  // T865: a decide that carries a Knowledge rule's new wording, cleared on an answer that doesn't approve it
  if (item.rule) {
    let warning;
    try { warning = answerWarning(projectPaths(PROJECT), id); } catch (e) { warning = `rules: warning: ${id}'s rule wasn't checked: ${e.message}`; }
    if (warning) say(warning);
  }
  if (closed.length) say(`${id} answered ${closed.join(", ")}: marked superseded by ${id}`);
}
