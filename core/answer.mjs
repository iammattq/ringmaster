#!/usr/bin/env node
// Acts on the designer's answer to a queue item: a decide item goes into the ledger, decided.md, in the designer's
// words; then the item leaves decisions.json and its answer leaves decisions-answers.json (all in the data folder).
//
// Merge approvals stay pending until merge.mjs confirms the landing and
// calls clearMerged with the answers it checked.
//   ringmaster answer <id> ["<answer>"] [--feature "<feature>"] [--expect "<answer on the board>"]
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
// {kind: "answered", id, code, asked, answered, cleared, merge, rec, tag, approved}: answered is when the designer gave
// these words on the board (their bell.jsonl answer line, T605; now when there's none), cleared when this ran (for a
// merge, its landing on main); asked is the item's `asked` (stamped by
// `ringmaster ask` and `looks add`; null on an item from before T179 or added elsewhere), merge whether it carries a branch
// (a decide also when its paired look does, or it carries a done line's kind), tag how the answer stood to the rec (as
// decided.md records it), approved by merge.mjs's own rule (a run item has none). A review send-back's decide and its
// look (`sendBack: true`, T485) log merge false and sendBack true.
// A look answered with anything but a bare "Good" (T195: "Needs work: <notes>", "Good: <notes>") goes in the ledger too,
// under the look's feature (else --feature, else "General"), so new-task's Settled, the PM's session start, ask and
// looks add carry the designer's words. A look approved (Good) that answered earlier Needs-work lines (its `answering`,
// set by looks add) marks them superseded by it. Images sent with an answer on the board (T396) are in
// decisions-answer-images.json, beside its words: the ledger line names them after a " · " ("· Images: <absolute paths>"),
// so a brief's Settled points at them, and a look's Good with images isn't bare, so it gets its line too. They leave that
// file with the answer. An answer from before T396 (T382: a Needs work's last line "Images: <paths>") reads the same.
import { ANSWERS, ANSWER_IMAGES, DATA, LEDGER, QUEUE, STATE, needProject, rel, tidyLooks } from "./paths.mjs";
import { bucketOf, record, recText, supersede } from "./ledger.mjs";
import { keep, stampOf } from "./merge-heads.mjs";
import { approves, lookApproves } from "./stack.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { branchCodes } from "./board/origins.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { taskIds } from "./stats.mjs";
import { append } from "./metrics-events.mjs";
import { givenAt } from "./doorbell-check.mjs";
import { isMain, localIso, readJson, writeJson } from "./queue-lib.mjs";
import { codesOf, readHeld } from "./suite.mjs";

/** The parked answers (T286): { id: { text, why, at, raised? } }. */
const PARKED = `${STATE}/parked-answers.json`;

if (isMain(import.meta.url)) {
  needProject();
  try { withAnswerLock(QUEUE, () => manual(process.argv.slice(2))); }
  catch (e) { console.error(e.message); process.exitCode = e.status ?? 1; }
}

function manual(args) {
  if (args[0] === "--hold") {
    const [, hid, why] = args;
    if (!hid || !String(why ?? "").trim() || args.length > 3) { console.error('usage: ringmaster answer --hold <id> "<why>"'); process.exit(2); }
    const hq = readJson(QUEUE, null) ?? {}, text = String((readJson(ANSWERS, {}) ?? {})[hid] ?? "").trim();
    if (!["decide", "look", "run"].some(k => (hq[k] ?? []).some(x => x.id === hid))) { console.error(`${hid} is not on the queue`); process.exit(1); }
    if (!text) { console.error(`${hid}: the designer hasn't answered it on the board: nothing to park`); process.exit(1); }
    const parked = readJson(PARKED, {}) ?? {};
    parked[hid] = { text, why: String(why).replace(/\s+/g, " ").trim(), at: new Date().toISOString() };
    writeJson(PARKED, parked);
    // the doorbell never rings these words for it (doorbell/hooks/bell.ts freshAnswers): a changed answer still rings
    writeJson(`${STATE}/bell-rung.json`, { ...(readJson(`${STATE}/bell-rung.json`, {}) ?? {}), [hid]: text });
    // the PM's park wins over a routine act the doorbell already holds for it (doorbell/hooks/routine.ts runPending would
    // merge it at the next idle): take that act off bell-pending.json; the PM merges by hand later
    const PENDING = `${STATE}/bell-pending.json`, held = [].concat(readJson(PENDING, []) ?? []);
    const covers = e => e?.act?.id === hid || (e?.act?.answers ?? []).some(([a]) => a === hid);
    const dropped = held.filter(covers);
    if (dropped.length) writeJson(PENDING, held.filter(e => !covers(e)));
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
  if (!id) { console.error('usage: answer.mjs <id> ["<answer>"] [--feature "<feature>"]'); process.exit(2); }
  clear(id, { typed, expected, featureArg, say: console.log });
}

// Snapshot the specific items, including an unanswered pair, before the merge.
// Check both again in one critical section before writing either ledger line.
export function mergeAnswers(id) {
  return withAnswerLock(QUEUE, () => {
    const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {});
    return { q, given, snapshot: snapshot(id, q, given) };
  });
}

function snapshot(id, q, given) {
  const images = readJson(ANSWER_IMAGES, {});
  const row = item => item && [item, given[item.id], images[item.id]];
  return JSON.stringify([
    row(q.decide?.find(d => d.id === id)),
    row(q.look?.find(l => l.id === id)),
    row(q.look?.find(l => l.for === id)),
  ]);
}

export class ChangedDuringMerge extends Error {}

// Called only after merge.mjs has merged or verified the landing. No CLI bypass.
export function clearMerged(id, before, ids) {
  withAnswerLock(QUEUE, () => {
    if (snapshot(id, readJson(QUEUE, {}), readJson(ANSWERS, {})) !== before)
      throw new ChangedDuringMerge(`${id}: the item, answer or images changed during the merge. Nothing was cleared`);
    for (const x of ids) clear(x, { landed: true });
  });
}

// Pure so a read-only project snapshot can use the same refusal logic.
// held is the existing landing guard, checked before any new refusal.
export function approvalRefusal({ held, landed, kind, item, pair, forDecide, given, answer }) {
  if (held) return "held";
  if (landed || kind === "run" || item.sendBack === true || forDecide?.sendBack === true) return;
  const board = String(given[item.id] ?? "").trim();
  const approving = text => kind === "look" ? lookApproves(text) : approves(text, item);
  if (kind === "look" && item.for) {
    // A paired Good can be filed once its decision was declined.
    if (!forDecide || !(forDecide.branch || forDecide.kind || item.branch)) return;
    const decision = String(given[forDecide.id] ?? "").trim();
    if (decision) return approves(decision, forDecide) ? "approval" : undefined;
  } else if (!(item.branch || pair?.branch || (kind === "decide" && item.kind))) return;
  if (approving(answer) || approving(board)) return "approval";
}

function clear(id, { typed, expected, featureArg, landed = false, say = () => {} }) {
  const q = readJson(QUEUE, null), given = readJson(ANSWERS, {});
  if (!q) throw new Error(`can't read ${QUEUE}`);
  const kind = ["decide", "look", "run"].find(k => (q[k] ?? []).some(x => x.id === id));
  if (!kind) throw new Error(`${id} is not on the queue`);
  const item = q[kind].find(x => x.id === id);
  // a card in the landing queue (T684, D-queueclear): its decide, its look alone, or the look paired to its decide is the
  // approval the landing re-reads; the landing clears it when the card lands (ringmaster merge's own clear runs after the
  // card leaves held-merges.json). Cleared now, the card would lose the answer it waits on.
  const held = readHeld().find(h => h.id === id || Object.hasOwn(h.answers ?? {}, id) || (item.for && h.id === item.for));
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
  const refusal = approvalRefusal({ held, landed, kind, item, pair, forDecide, given, answer });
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
  let bucket = null;
  if (kind === "decide") {
    if (!answer) throw new Error(`${id}: no answer given and none on the board`);
    const title = String(item.title ?? item.q).replace(/\s+/g, " ").replace(/ — /g, " - ");
    bucket = bucketOf(item.rec, item.options, answer);
    record({ id, date: localIso().slice(0, 10), title, answer: ledgerAnswer, ...(bucket ? { rec: recText(item.rec), bucket } : {}) }, item.feature ?? featureArg ?? "General", item.supersedes);
  }
  // a look's notes (T195): its line, and the Needs-work lines a Good look answered are closed
  let noted = false, closed = [];
  if (kind === "look" && answer) {
    if (!/^good$/i.test(answer) || pics) {
      const title = String(item.title ?? item.what).replace(/\s+/g, " ").replace(/ — /g, " - ");
      record({ id, date: localIso().slice(0, 10), title, answer: ledgerAnswer, look: true }, item.feature ?? featureArg ?? "General");
      noted = true;
    }
    if (/^good\b/i.test(answer) && Array.isArray(item.answering)) closed = supersede(item.answering, id);
  }
  /** The card an item is about: its branch's first code, else its title's (leading, then final parenthetical), else its id's
   *  ("D-T57m" reads T57m: the id is the last resort); never the item's own id ("L3"). Null for none. */
  function codeOf(it) {
    const title = String(it.title ?? "");
    return [...branchCodes(it.branch), ...leadingCodes(title), ...finalCodes(title), ...taskIds(it.id ?? "")].find(c => c !== it.id) ?? null;
  }
  if (kind !== "run") keep(item, q); // the head a merge was asked at stays known to the tool guard
  // the head it was answered at, on the metrics log (T571: a Hold keeps the passed-PR alarm cleared until the head moves)
  const stamp = kind === "run" ? null : stampOf(item, q);
  // the designer's own words on the board, before they leave: the metrics log's answered time is when the board took them
  // (T605), not now (a Merge or a Good is cleared when the landing queue lands it, minutes or hours later)
  const boardWords = String(given[id] ?? "").trim();
  q[kind] = q[kind].filter(x => x.id !== id);
  writeJson(QUEUE, tidyLooks(q));
  delete given[id];
  writeJson(ANSWERS, given);
  // its images (T396) go with it
  const imgs = readJson(ANSWER_IMAGES, null);
  if (imgs && typeof imgs === "object" && id in imgs) { delete imgs[id]; writeJson(ANSWER_IMAGES, imgs); }
  // its park, if any (T286), goes with it
  const parked = readJson(PARKED, {}) ?? {};
  if (parked[id]) { delete parked[id]; writeJson(PARKED, parked); }
  // the doorbell never rings this id again (doorbell/hooks/bell.ts, T65): a late or repeated bell line for it stays quiet
  const cleared = readJson(`${STATE}/bell-cleared.json`, []);
  writeJson(`${STATE}/bell-cleared.json`, [...(Array.isArray(cleared) ? cleared : []).filter(x => x !== id), id].slice(-500));
  // on the metrics log once the answer is done: built inside append's guard, so nothing in it can fail the answer now
  // (ringmaster merge reads a non-zero exit as a failed answer)
  append(DATA, () => {
    const now = new Date().toISOString();
    // the board's bell line for these words (the data folder's bell, or the state folder's for an unregistered project);
    // none (an answer the PM typed, a line past the tail read) falls back to now
    const answered = givenAt([`${DATA}/bell.jsonl`, `${STATE}/bell.jsonl`], id, boardWords, item.asked ?? null) ?? now;
    return {
    kind: "answered", id, code: codeOf(item) ?? (pair ? codeOf(pair) : forDecide ? codeOf(forDecide) : null), asked: item.asked ?? null, answered, cleared: now,
    merge, ...(item.branch || pair?.branch || forDecide?.branch ? { branch: item.branch || pair?.branch || forDecide?.branch } : {}), ...(stamp?.head ? { head: stamp.head } : {}), ...(sendBack ? { sendBack: true } : {}), rec: item.rec ? recText(item.rec) : null, tag: bucket,
    ...(kind === "run" ? {} : { approved: kind === "look" ? lookApproves(answer) : approves(answer, item) }),
    };
  });
  say(kind === "decide" || noted ? `${id} recorded in ${rel(LEDGER)} and cleared` : `${id} cleared`);
  if (closed.length) say(`${id} answered ${closed.join(", ")}: marked superseded by ${id}`);
}
