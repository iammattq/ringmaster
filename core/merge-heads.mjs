// The branch heads the PM has seen (T48, D324), so a merge can be refused when the branch moved after review.
// A head is recorded three ways: a decide item with "branch" (ask.mjs stamps `head`), a look (looks.mjs stamps `verifiedAt`),
// and, when `ringmaster answer` clears either, STATE/merge-heads.json, so the head is still known at merge time.
// A decide paired with a look (the look's `for`) takes the look's branch and head. The tool guard reads this for `git merge`.
import { execFileSync } from "node:child_process";
import { QUEUE, STATE } from "./paths.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";

const FILE = STATE + "/merge-heads.json";

/** The branch's head commit in `root` (short, 10 characters, as a look stamps it), or "" if there is no such branch. */
export function headOf(root, branch) {
  try { return execFileSync("git", ["-C", root, "rev-parse", "--short=10", "--verify", "--quiet", `${branch}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
}

/** The { branch, head } a queue item stands for: its own, or for a decide, its paired look's. null if it has none. */
export function stampOf(item, queue) {
  if (item.branch && (item.head || item.verifiedAt)) return { branch: item.branch, head: item.head ?? item.verifiedAt };
  const look = (queue.look ?? []).find(l => l.for === item.id && l.branch && l.verifiedAt);
  return look ? { branch: look.branch, head: look.verifiedAt } : null;
}

/** Keeps an item's stamp for the guard (called by `ringmaster answer` before the item leaves the queue). */
export function keep(item, queue) {
  const s = stampOf(item, queue);
  if (!s) return;
  const all = readJson(FILE, {});
  all[s.branch] = { head: s.head, id: item.id, at: new Date().toISOString() };
  writeJson(FILE, all);
}

/** The head recorded for a branch: the newest item on the queue naming it (last in its list), else the kept one; "" if none.
 *  For a caller with no answered item: the tool guard's raw `git merge` and pre-compact's branch list.
 *  `ringmaster merge <branch> <id>` never reads it: it takes the answered item's own stamp (stampOf, T553) and refuses
 *  an item with none (T555), since the branch's newest recorded head may be a version nobody answered. */
export function recordedHead(branch, queue = readJson(QUEUE, {})) {
  const live = [...(queue.decide ?? []), ...(queue.look ?? [])].map(i => stampOf(i, queue)).filter(s => s?.branch === branch);
  if (live.length) return live[live.length - 1].head;
  return readJson(FILE, {})[branch]?.head ?? "";
}
