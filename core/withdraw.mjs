#!/usr/bin/env node
// Takes an unanswered item off the designer's queue (T156): a decide, look or run item in decisions.json that is
// superseded, or that nothing waits on any more. One with an answer is refused: acting on an answer is `ringmaster
// answer`'s. The one exception (T969, D-stuckgood) is an approved look nothing else can take off, its branch rewritten
// since and a re-look up in its place (stuckLook): it goes with its answer. The why goes on the PM's log (core/pm-log.mjs),
// as `ask` logs what it adds; the id goes in STATE/bell-cleared.json, so a late bell line for it stays quiet. A merge
// question's goes on the metrics log too: a stacked card's may be kept back for it (core/kept-asks.mjs, T936).
//
//   ringmaster withdraw <id> '<why>'
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { heldFor, offBoard } from "./answer.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { keep } from "./merge-heads.mjs";
import { ANSWERS, ANSWER_IMAGES, DATA, PROJECT, QUEUE, STATE, needProject, tidyLooks } from "./paths.mjs";
import { append } from "./metrics-events.mjs";
import { isMain, readJson, stateFile, writeJson, writeState } from "./queue-lib.mjs";
import { logPm, pmLogFile } from "./pm-log.mjs";
import { lookApproves } from "./stack.mjs";
import { HELD, codesOf } from "./suite.mjs";

const USAGE = "usage: ringmaster withdraw <id> '<why>'";

/** JSON file `f`, `none` when there isn't one. Throws when it can't be read: readJson would say `none` then too. */
function strictJson(f, none) {
  try { return JSON.parse(fs.readFileSync(f, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return none; throw e; }
}

const HASH = /^[a-f0-9]{7,64}$/;

/** Whether an approved look may come off with its answer (T969): `ringmaster answer` leaves an approval to the merge, and the
 *  merge refuses a rewritten branch, so it would stay for good. All of these hold: it carries a branch and the commit it was
 *  checked at; the branch no longer holds that commit (rewritten, not moved on); another look on the queue is its re-look
 *  (`looks add --relook`), of the same branch as rewritten. Never one whose branch is in the landing queue, nor half of an
 *  answer given with a decide still up, nor a Good with pictures (`ringmaster answer` puts those in the ledger; this would
 *  drop them); nor while the files that say so can't be read. Returns { note }, what the log says of it, or { why }, each
 *  thing that rules it out. */
export function stuckLook(look, q, root = PROJECT) {
  const { id, branch, verifiedAt: was } = look, no = [];
  let queued, pictures;
  try { queued = strictJson(HELD(), []); if (!Array.isArray(queued) || !queued.every(h => h?.branch && Array.isArray(h.args))) throw new Error("it isn't a list of merges"); }
  catch (e) { return { why: `the landing queue (${HELD()}) can't be read, so it may hold this approval: ${e.message}` }; }
  try { pictures = strictJson(ANSWER_IMAGES, {}); if (!pictures || typeof pictures !== "object" || Array.isArray(pictures)) throw new Error("it isn't a list of answers' pictures"); }
  catch (e) { return { why: `${ANSWER_IMAGES} can't be read, so the Good may have pictures: ${e.message}` }; }
  // by its branch and its merge's words too: an entry that lost its id or its answers still holds the approval
  const held = heldFor(look) ?? queued.find(h => h.branch === branch || h.args.includes(id));
  if (held) return { why: `${codesOf(held).join(", ")} is in the landing queue (${held.branch}), and it may be the approval that rests on` };
  if ([].concat(pictures[id] ?? []).length) no.push("the designer sent pictures with it, which would be lost");
  const git = (...a) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8" });
  // the local branch only: a tag of the same name is another commit
  const now = branch ? git("show-ref", "--verify", "--hash", `refs/heads/${branch}`).stdout?.trim() : "";
  /** git's exit code: 0 the branch holds commit `at`, 1 it doesn't, else it can't say. The short hash is looked up among
   *  the objects (--disambiguate): given as it is, git would take a tag of that name first. */
  const holds = at => {
    const ids = HASH.test(at ?? "") ? (git("rev-parse", `--disambiguate=${at}`).stdout ?? "").split("\n").filter(Boolean) : [];
    return ids.length === 1 ? git("merge-base", "--is-ancestor", ids[0], now).status : null;
  };
  if (!branch || !HASH.test(was ?? "")) no.push("it carries no branch and checked commit");
  else if (!now) no.push(`${branch} isn't a branch here, so nothing shows it was rewritten`);
  else {
    const still = holds(was);
    if (still === 0) no.push(`${branch} wasn't rewritten: it still holds ${was}, the commit the look was checked at`);
    else if (still !== 1) no.push(`git can't say whether ${branch} still holds ${was}, the commit the look was checked at`);
  }
  const named = (q.look ?? []).filter(l => l.id !== id && l.relook?.of === id);
  const next = now && named.find(l => l.branch === branch && l.relook.base === was && holds(l.verifiedAt) === 0);
  if (!named.length) no.push(`no look on the board replaces it (one added with --relook ${id})`);
  else if (now && !next) no.push(`its re-look ${named.map(l => l.id).join(", ")} doesn't show ${branch} as it is now`);
  if (look.for && (q.decide ?? []).some(d => d.id === look.for)) no.push(`it was answered with ${look.for}, which is still on the board`);
  return no.length ? { why: no.join("; ") } : { note: `approved at ${was}, replaced by ${next.id}` };
}

/** Withdraws `id` from queue `q` (pure: returns the new queue and what went), or throws an Error naming why not. An answered
 *  item is refused, but for an approved look `stuck` (stuckLook; the CLI's only) lets go: `note` is then what it says. */
export function withdraw(q, answers, id, stuck) {
  const kind = ["decide", "look", "run"].find(k => (q?.[k] ?? []).some(x => x.id === id));
  if (!kind) throw new Error(`${id} isn't on the queue`);
  const said = String(answers?.[id] ?? "").trim();
  const item = q[kind].find(x => x.id === id);
  const { note, why } = said && stuck && kind === "look" && lookApproves(said) ? stuck(item, q) : {};
  if (said && !note) throw new Error(`the designer has answered ${id} ("${said.slice(0, 80)}"): act on it and clear it with ringmaster answer ${id}${why ? `, or ringmaster merge if it approves one. An approved look is withdrawn only once its branch was rewritten and a re-look is up: ${why}` : ""}`);
  // a look paired with this decide (its `for`) is left on the queue: it's named, so the PM withdraws it too if it should go
  const pair = kind === "decide" ? (q.look ?? []).find(l => l.for === id) : undefined;
  return { queue: { ...q, [kind]: q[kind].filter(x => x.id !== id) }, kind, item, pair, note };
}

/** What a withdrawal leaves besides the queue (the CLI's and the board's, T325): the id in `state`/bell-cleared.json and
 *  the why on the PM's log in `data`, and a merge question's branch on the metrics log there. Call it once the queue without
 *  `id` is written. `note` (stuckLook's) and the why go before the title on the log, whose lines are cut short. */
export function recordWithdrawal({ state, data }, id, item, why, note = "") {
  const cleared = readJson(`${state}/bell-cleared.json`, []);
  writeState(state, "bell-cleared.json", [...(Array.isArray(cleared) ? cleared : []).filter(x => x !== id), id].slice(-500));
  const title = String(item?.title ?? item?.q ?? "").replace(/\s+/g, " ").trim();
  const named = title ? ` (${title})` : "";
  logPm(note ? `Withdrew ${id}, ${note}: ${why}${named}` : `Withdrew ${id}${named}: ${why}`, "other", { file: pmLogFile(data) });
  // what stackOf reads as a merge of its branch (stampOf), less the review's send-back questions, which merge nothing
  if (item?.branch && (item.head || item.verifiedAt) && !item.sendBack) append(data, { kind: "withdrawn", id, branch: item.branch });
}

if (isMain(import.meta.url)) {
  const [id, ...rest] = process.argv.slice(2);
  const why = rest.join(" ").replace(/\s+/g, " ").trim();
  if (!id || id.startsWith("-") || !why) { console.error(`ringmaster withdraw: ${!id || id.startsWith("-") ? "name the item" : "say why it goes"}\n${USAGE}`); process.exit(2); }
  needProject();
  withAnswerLock(QUEUE, () => {
    const q = readJson(QUEUE, null);
    if (!q) { console.error(`ringmaster withdraw: can't read ${QUEUE}`); process.exit(1); }
    const given = readJson(ANSWERS, {});
    let r;
    try { r = withdraw(q, given, id, stuckLook); }
    catch (e) { console.error(`ringmaster withdraw: ${e.message}`); process.exit(1); }
    // written after the queue, so asked first: refused (a link leading outside, T932), nothing changes
    try { for (const f of ["bell-cleared.json", ...(r.note ? ["parked-answers.json", "merge-heads.json"] : [])]) stateFile(STATE, f); }
    catch (e) { console.error(`ringmaster withdraw: ${e.message}. Nothing was withdrawn`); process.exit(1); }
    if (r.note) {
      keep(r.item, q); // as `ringmaster answer`: the head it was approved at stays known to the tool guard
      // its answer and park go with it
      offBoard({ queue: QUEUE, answers: ANSWERS, answerImages: ANSWER_IMAGES, state: STATE, project: PROJECT }, q, given, r.kind, id);
    } else writeJson(QUEUE, tidyLooks(r.queue));
    recordWithdrawal({ state: STATE, data: DATA }, id, r.item, why, r.note);
    console.log(`${id} withdrawn (${r.kind}${r.note ? `, ${r.note}` : ""}): ${why}${r.pair ? `; its look ${r.pair.id} is still on the queue (withdraw it too if it goes)` : ""}`);
  });
}
