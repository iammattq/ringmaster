// Merge questions kept back (T936, D-rev069 C). `ringmaster ask` keeps one whose branch is stacked on a branch that isn't in
// main and whose own merge isn't approved yet, in <data>/kept-asks.json beside the queue: on no board (`ringmaster show <id>`
// has it), as [{ id, branch, head, base, why, at, item, flags }], `item` and `flags` what ask was given. The answers let it go
// (releaseKept, called by core/answer.mjs once a merge has read or cleared its answers and once `ringmaster answer` cleared
// one, and by each check-in): with the base's merge approved it is asked again by ask.mjs, every check run anew. With the
// base answered anything else, or withdrawn and neither asked again in WITHDRAWN_MIN nor sent back since, its branch or its
// own gone or moved, or refused by ask, it is dropped and the PM's inbox says why. Run as a command, this file is one
// releaseKept (check-in's).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ANSWERS, DATA, INBOX, LEDGER, PROJECT, QUEUE, STATE } from "./paths.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { readLedger } from "./ledger.mjs";
import { readEvents, sendBacks } from "./metrics-events.mjs";
import { baseOf, inMain } from "./notices.mjs";
import { appendState, isMain, readJson, writeState } from "./queue-lib.mjs";
import { fullHead } from "./reviewed.mjs";
import { stackOf } from "./stack.mjs";

const NAME = "kept-asks.json", FILE = `${DATA}/${NAME}`;
/** The PM's inbox file for these: no line in it wakes the PM (the safety review leaves its rounds drafts there too, T963), left out of inboxOf (metrics.mjs) as bench.jsonl is. */
export const KEPT_INBOX = "kept.jsonl";
/** How long (minutes) a base whose merge question left the board undecided may go without a new one: most withdrawn ones are
 *  asked again at once. */
const WITHDRAWN_MIN = 120;
/** How long (ms) one pass may spend asking: a merge waits for it, and the doorbell gives a merge 60 seconds.
 *  The tests set it shorter. */
const PASS_MS = Number(process.env.RINGMASTER_KEPT_PASS_MS) || 20_000;

/** The kept questions, oldest first. Throws when the file is a link, which could show another folder's: ask only ever makes a
 *  plain file, and opening it with O_NOFOLLOW leaves no moment for one to be put there after a check. */
export function keptAsks() {
  let text;
  try { text = fs.readFileSync(FILE, { encoding: "utf8", flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }); }
  catch (e) {
    if (e.code === "ENOENT") return [];
    throw e.code === "ELOOP" ? new Error(`${FILE} is a link, and the merge questions kept back are never read through one: remove it`) : e;
  }
  let all;
  try { all = JSON.parse(text); } catch { return []; }
  return [].concat(all ?? []).filter(e => e?.id && e.branch && e.item);
}
const change = fn => withAnswerLock(FILE, () => writeState(DATA, NAME, fn(keptAsks()), { top: true }));

/** The queue without the review's send-back questions and their looks (T485): "Merge as is, gaps listed" on one merges nothing. */
export function merging(q) {
  const backs = new Set((q.decide ?? []).filter(d => d.sendBack).map(d => d.id));
  return { ...q, decide: (q.decide ?? []).filter(d => !d.sendBack), look: (q.look ?? []).filter(l => !l.sendBack && !backs.has(l.for)) };
}

/** Where `branch` stands on its stack (stackOf), read off `q` without the send-back questions; null once its merge can go up.
 *  `turnedDown`: the id of the base's last merge question, cleared on an answer that didn't approve it, with none asked since;
 *  `left`: { id, at, how } when it left the board with the base neither turned down nor landed: withdrawn, or cleared on an
 *  approval nothing merged on (the Good on a withdrawn decide's look). Not when it was sent back since: it is being
 *  reworked, and waited for however long that takes, as one sent back with no withdrawal is. Both are read from the
 *  metrics log each time, so a pass that failed loses nothing. */
function blocked(branch, q, given) {
  const s = stackOf(branch, { q: merging(q), given });
  if (!s?.why) return null;
  const last = s.fix || s.answered || s.state === "unmerged" ? null : readEvents(DATA).filter(e => (e.kind === "withdrawn" || (e.kind === "answered" && e.merge)) && e.branch === s.base).at(-1);
  if (!last) return s;
  if (last.kind === "answered" && !last.approved) return { ...s, turnedDown: last.id };
  if (sendBacks(DATA, s.base).at(-1)?.at > last.at) return s;
  return { ...s, left: { id: last.id, at: last.at, how: last.kind === "withdrawn" ? "withdrawn" : "cleared with nothing merged" } };
}

/** { base, why } when all a merge question on `branch` lacks is its base's approval, still to come; else null. */
export function waitsOn(branch, q) {
  const s = blocked(branch, q, readJson(ANSWERS, {}) ?? {});
  return s && !s.fix && !s.answered && !s.turnedDown ? { base: s.base, why: s.why } : null;
}

/** Keeps `entry` back, in place of one of its id or its branch. */
export const keepBack = entry => change(all => [...all.filter(e => e.id !== entry.id && e.branch !== entry.branch), { ...entry, at: new Date().toISOString() }]);

/** Takes off those a question just put up replaces, its id's and its branch's: itself, when it was kept. Call it under the
 *  answer lock (ask.mjs has it). */
export function dropKept({ id, branch }) {
  const its = e => e.id === id || e.branch === branch;
  const all = keptAsks();
  if (all.some(its)) writeState(DATA, NAME, all.filter(e => !its(e)), { top: true });
}

/** Whether `item` with `flags` is still what is kept for its id at commit `head` (ask.mjs --kept, under the answer lock): one
 *  asked again meanwhile has other words. */
export const stillKept = (item, flags, head) => keptAsks().some(e => e.id === item.id && e.head === head
  && JSON.stringify([e.item, e.flags ?? {}]) === JSON.stringify([item, flags]));

/** Lets go every kept question that can go up, and gives the PM those that never will. One it couldn't settle stays for the
 *  next answer, merge or check-in, as do those left when PASS_MS is up. Call it with the answer lock free (ask.mjs takes it).
 *  Never throws, and prints on stderr only: `merge --check`'s stdout is JSON. */
export function releaseKept() {
  try {
    if (keptAsks().length) withAnswerLock(`${STATE}/kept-asks`, () => {
      const until = Date.now() + PASS_MS;
      for (const e of keptAsks()) try { if (keptAsks().some(same(e))) release(e, until); } catch (err) { console.error(`${e.id}, a merge question kept back, wasn't checked: ${err.message}`); }
    }, 10);
  } catch (err) { console.error(`The merge questions kept back weren't checked: ${err.message}`); }
}

function release(e, until) {
  const read = () => [readJson(QUEUE, null), readJson(ANSWERS, {}) ?? {}], [q, given] = read();
  if (!q) return;
  if (onQueue(q, e.id)) return drop(e);
  // a file anything can write: only what ask put in it is asked again (ask.mjs --kept takes merge decides alone)
  if (e.item.id !== e.id || e.item.branch !== e.branch) return giveBack(e, `what is kept for it is another question (${e.item.id} on ${e.item.branch})`);
  const head = fullHead(e.branch), base = baseOf(e.branch);
  if (!head) return giveBack(e, `${e.branch} is no longer a branch`);
  if (head !== e.head) return giveBack(e, `${e.branch} moved from ${e.head.slice(0, 10)} to ${head.slice(0, 10)} since it was asked`);
  if (base !== e.base && !inMain(e.base)) return giveBack(e, `${e.branch} was stacked on ${e.base}, which isn't in main, and is now recorded as stacked on ${base || "nothing"}`);
  const s = blocked(e.branch, q, given);
  if (s?.fix) return giveBack(e, s.why);
  if (s?.turnedDown) {
    const words = readLedger(LEDGER).flatMap(f => f.entries).findLast(l => l.id === s.turnedDown)?.answer;
    return giveBack(e, `the merge of ${s.base}, which ${e.branch} is stacked on, isn't approved: ${s.turnedDown} was answered ${words ? `"${words}"` : "without approving it"}`);
  }
  // counted from when it was kept, if that came later. A base whose new question is kept back too has been asked again:
  // giveBack takes this one with it if that never goes up
  if (s?.left && !keptAsks().some(x => x.branch === s.base) && Date.now() - Math.max(Date.parse(s.left.at), Date.parse(e.at)) >= WITHDRAWN_MIN * 60_000)
    return giveBack(e, `${s.left.id}, the merge of ${s.base}, which ${e.branch} is stacked on, was ${s.left.how} at ${s.left.at.slice(0, 16).replace("T", " ")} and not asked again`);
  const time = until - Date.now();
  if (s || time <= 0) return;
  const flags = ["look", "capture", "relook", "sizes-differ"].filter(k => typeof e.flags?.[k] === "string").flatMap(k => [`--${k}`, e.flags[k]]);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("./ask.mjs", import.meta.url)), JSON.stringify(e.item), ...flags, "--kept", e.head],
    { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: STATE }, encoding: "utf8", timeout: time });
  const [after, now] = read(), said = String(r.stderr || r.error?.message || "it gave no reason").trim();
  if (after && onQueue(after, e.id)) {
    drop(e);
    console.error(`${e.id} is on the board now: ${e.base}, which it waited for, is approved${r.status === 0 ? "" : ` (ask said: ${said})`}`);
  } else if (!keptAsks().some(same(e))) { // asked again meanwhile, and a newer one still kept has its own turn
    console.error(`${e.id} was asked again, or went up and was answered, while it was being put up: nothing more to do for the old one`);
  } else if (r.status !== 1) { // it ran out of time, was stopped or couldn't have the lock: no refusal
    console.error(`${e.id}, a merge question kept back, couldn't be put up and stays kept till the next answer, merge or check-in: ${said}`);
  } else if (!blocked(e.branch, after ?? q, now)) giveBack(e, `ringmaster ask refused it: ${said}`);
}

const onQueue = (q, id) => ["decide", "look", "run"].some(k => (q[k] ?? []).some(x => x.id === id));
/** Only this one: a newer one of its id isn't it. */
const same = e => x => x.id === e.id && x.at === e.at;
const drop = e => change(all => all.filter(x => !same(e)(x)));

/** Drops `e`, and tells the PM why it never went up; then those stacked on its branch, which waited for its approval. */
function giveBack(e, why) {
  const text = `The merge question ${e.id}, kept back since ${e.at.slice(0, 16).replace("T", " ")}, is not going up: ${why}. Nothing waits for it any more: ask it again if it still stands.`;
  appendState(INBOX, KEPT_INBOX, JSON.stringify({ at: new Date().toISOString(), kind: "progress", text }) + "\n");
  drop(e);
  console.error(text);
  for (const x of keptAsks().filter(x => x.base === e.branch)) giveBack(x, `${e.id}, the merge of ${e.branch}, which ${x.branch} is stacked on, isn't going up either`);
}

if (isMain(import.meta.url)) releaseKept();
