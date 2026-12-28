// A finished card's review as the harness runs it (core/card-review.mjs): its record, read apart from the review's own code
// so the board needn't load that. Its words on a card are holder.mjs's, which the page loads too.
import fs from "node:fs";
import { readJson } from "../queue-lib.mjs";

/** A review is stopped at this many minutes; an older note's pid is another program's. */
export const LIMIT_MIN = 30;
export const reviewFile = (state, branch) => `${state}/card-reviews/${encodeURIComponent(branch)}.json`;

/** A branch's record, or null: { branch, id, head, state, at, round, tries, why?, … }. One left running by a process that is gone
 *  reads as failed. */
export function readReviewOf(state, branch) {
  const r = readJson(reviewFile(state, branch), null);
  if (r?.state !== "running") return r;
  const age = Date.now() - Date.parse(r.at);
  let up = age < 60_000 || (age < (LIMIT_MIN + 5) * 60_000 && Boolean(r.pid));
  if (up && r.pid) try { process.kill(r.pid, 0); } catch (e) { up = e.code === "EPERM"; }
  return up ? r : { ...r, state: "failed", why: "the review stopped before its end" };
}

/** Every record, by card. */
export function reviewsByCard(state) {
  let names = [];
  try { names = fs.readdirSync(`${state}/card-reviews`).filter(f => f.endsWith(".json") && !f.endsWith(".ask.json")); } catch {}
  return Object.fromEntries(names.map(f => readReviewOf(state, decodeURIComponent(f.slice(0, -5)))).filter(r => r?.id).map(r => [r.id, r]));
}
