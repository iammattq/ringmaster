// A branch stacked on another (T125: `ringmaster team --base` keeps the base in git config as
// branch.<branch>.ringmasterBase) and where its base stands: the rule `ringmaster merge`'s guard applies (T245), shared
// with `ringmaster ask` and `ringmaster looks add` (T373), which refuse to put a merge on the board that the guard would
// stop at (L-T370b's Good stopped there, and a run item was needed to clear it).
import { spawnSync } from "node:child_process";
import { ANSWERS, DATA, PROJECT, QUEUE } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { stampOf } from "./merge-heads.mjs";
import { recOption } from "./ledger.mjs";
import { baseOf, inMain } from "./notices.mjs";
import { sendBacks } from "./metrics-events.mjs";

/** Whether the designer's answer approves the merge: it starts with "Merge" or "Yes", or with the option the decide's
 *  rec names (unless that option is itself a refusal: "Not yet", "Hold", "No"). */
export function approves(answer, item) {
  const words = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9']+/g, " ").trim();
  const a = words(answer);
  const named = item.rec ? recOption(item.rec, item.options?.length ? item.options : ["Yes", "No"]) : null;
  const ok = ["merge", "yes", ...(named && !/^(no|not|don't|hold|wait|later)\b/.test(words(named)) ? [words(named)] : [])].filter(Boolean);
  return ok.some(o => a === o || a.startsWith(o + " "));
}

/** Whether the designer's verdict on a look alone approves its merge (D-T84merge): a bare "Good" (notes with it are
 *  the PM's to read first). */
export function lookApproves(answer) {
  return /^good$/i.test(String(answer ?? "").trim());
}

/** The decides and looks alone on the queue that merge `base` (its own branch, or a paired look's), a decide first. */
const mergesOf = (base, q) => [...(q.decide ?? []), ...(q.look ?? []).filter(l => !l.for)].filter(item => stampOf(item, q)?.branch === base);

/**
 * The approved decide or look that merges `base` (T245): an item on the queue whose branch is `base` (its own, or a
 * paired look's), answered with an approval (a decide's Merge, Yes or rec option; a look alone's bare Good), as
 * { id, answer }; null for none. A decide comes before a look.
 */
export function baseApproval(base, q = readJson(QUEUE, {}), given = readJson(ANSWERS, {})) {
  for (const item of mergesOf(base, q)) {
    const answer = String(given[item.id] ?? "").trim();
    if (!answer) continue;
    const isLook = (q.look ?? []).includes(item);
    if (isLook ? lookApproves(answer) : approves(answer, item)) return { id: item.id, answer };
  }
  return null;
}

/**
 * Where `branch` stands on its stack: null when it isn't stacked or its base is in main; { base, gone: true } when the
 * base is no longer a branch (deleted after its merge: it stacks nothing any more); { base, approval } when the base's
 * approved decide or look is on the queue (`merge` takes the base in first, on it); else the guard refuses it, as
 * { base, state, why }, `state` being "unmerged" (its merge is on the queue, unanswered), "sent back" (its merge was
 * answered without approving it, or none is on the queue and a send-back is logged for it) or "no merge on the queue".
 */
export function stackOf(branch, { q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), root = PROJECT, data = DATA } = {}) {
  const base = baseOf(branch, root);
  if (!base) return null;
  if (spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `refs/heads/${base}`]).status !== 0) return { base, gone: true };
  if (inMain(base, "main", root)) return null;
  const approval = baseApproval(base, q, given);
  if (approval) return { base, approval };
  const stacked = `${branch} is stacked on ${base}, which isn't in main`;
  const items = mergesOf(base, q);
  const turned = items.find(i => String(given[i.id] ?? "").trim());
  if (turned) return { base, state: "sent back", why: `${stacked}: sent back, its merge ${turned.id} answered "${String(given[turned.id]).trim().slice(0, 60)}", which doesn't approve it` };
  if (items.length) return { base, state: "unmerged", why: `${stacked}: unmerged, its merge ${items.map(i => i.id).join(", ")} on the queue unanswered` };
  const back = sendBacks(data, base).at(-1);
  if (back) return { base, state: "sent back", why: `${stacked}: sent back${back.at ? ` at ${back.at.slice(0, 16).replace("T", " ")}` : ""}, and no merge for it on the queue` };
  return { base, state: "no merge on the queue", why: `${stacked}: no merge for it on the queue` };
}

/** What `ask` and `looks add` say when they refuse an item on `branch` for its stack (`id` the item's), or "" for none. */
export function stackRefusal(id, branch, opts) {
  const s = stackOf(branch, opts);
  if (!s?.why) return "";
  return `${id} not added: ${s.why}. Its merge would stop there: merge ${s.base} first (or get its merge approved on the board), then post this again`;
}
