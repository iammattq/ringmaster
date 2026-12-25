#!/usr/bin/env node
// Takes an unanswered item off the designer's queue (T156): a decide, look or run item in decisions.json that is
// superseded, or that nothing waits on any more. One with an answer is refused: acting on an answer is `ringmaster
// answer`'s. The why goes on the PM's log (core/pm-log.mjs), as `ask` logs what it adds; the id goes in
// STATE/bell-cleared.json, so a late bell line for it stays quiet. A merge question's goes on the metrics log too: a stacked
// card's may be kept back for it (core/kept-asks.mjs, T936).
//
//   ringmaster withdraw <id> '<why>'
import { withAnswerLock } from "./answer-lock.mjs";
import { ANSWERS, DATA, QUEUE, STATE, needProject, tidyLooks } from "./paths.mjs";
import { append } from "./metrics-events.mjs";
import { isMain, readJson, stateFile, writeJson, writeState } from "./queue-lib.mjs";
import { logPm, pmLogFile } from "./pm-log.mjs";

const USAGE = "usage: ringmaster withdraw <id> '<why>'";

/** Withdraws `id` from queue `q` (pure: returns the new queue and what went), or throws an Error naming why not. */
export function withdraw(q, answers, id) {
  const kind = ["decide", "look", "run"].find(k => (q?.[k] ?? []).some(x => x.id === id));
  if (!kind) throw new Error(`${id} isn't on the queue`);
  const said = String(answers?.[id] ?? "").trim();
  if (said) throw new Error(`the designer has answered ${id} ("${said.slice(0, 80)}"): act on it and clear it with ringmaster answer ${id}`);
  const item = q[kind].find(x => x.id === id);
  // a look paired with this decide (its `for`) is left on the queue: it's named, so the PM withdraws it too if it should go
  const pair = kind === "decide" ? (q.look ?? []).find(l => l.for === id) : undefined;
  return { queue: { ...q, [kind]: q[kind].filter(x => x.id !== id) }, kind, item, pair };
}

/** What a withdrawal leaves besides the queue (the CLI's and the board's, T325): the id in `state`/bell-cleared.json and
 *  the why on the PM's log in `data`, and a merge question's branch on the metrics log there. Call it once the queue without
 *  `id` is written. */
export function recordWithdrawal({ state, data }, id, item, why) {
  const cleared = readJson(`${state}/bell-cleared.json`, []);
  writeState(state, "bell-cleared.json", [...(Array.isArray(cleared) ? cleared : []).filter(x => x !== id), id].slice(-500));
  const title = String(item?.title ?? item?.q ?? "").replace(/\s+/g, " ").trim();
  logPm(`Withdrew ${id}${title ? ` (${title})` : ""}: ${why}`, "other", { file: pmLogFile(data) });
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
    let r;
    try { r = withdraw(q, readJson(ANSWERS, {}), id); }
    catch (e) { console.error(`ringmaster withdraw: ${e.message}`); process.exit(1); }
    // written after the queue, so asked first: refused (a link leading outside, T932), nothing changes
    try { stateFile(STATE, "bell-cleared.json"); }
    catch (e) { console.error(`ringmaster withdraw: ${e.message}. Nothing was withdrawn`); process.exit(1); }
    writeJson(QUEUE, tidyLooks(r.queue));
    recordWithdrawal({ state: STATE, data: DATA }, id, r.item, why);
    console.log(`${id} withdrawn (${r.kind}): ${why}${r.pair ? `; its look ${r.pair.id} is still on the queue (withdraw it too if it goes)` : ""}`);
  });
}
