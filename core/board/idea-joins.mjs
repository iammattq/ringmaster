// Which ideas were joined (T1031): <data>/idea-joins.json, a list, oldest first, ids and what an undo needs. idea-join.mjs
// writes it; whoever lists ideas reads it. A record's `from` is gone from the board's lists as an idea of its own, and every
// link to it leads to `into`.
import path from "node:path";
import { readJson } from "../queue-lib.mjs";

/** @typedef {import("../types.d.ts").IdeaJoin} IdeaJoin */

export const joinsFile = (p) => path.join(p.data, "idea-joins.json");
/** @returns {IdeaJoin[]} */
export const joinsOf = (p) => { const l = p.data ? readJson(joinsFile(p), []) : []; return Array.isArray(l) ? l.filter(j => j?.from && j.into) : []; };
/** The idea `id` is on now: itself, or the one it was joined to, however many joins up. */
export function topOf(joins, id) {
  const seen = new Set();
  for (let j; !seen.has(id) && (j = joins.find(x => x.from === id)); id = j.into) seen.add(id);
  return id;
}
/** The joins that made idea `id` what it is, those of an idea joined to it too, oldest first. */
export const joinedInto = (joins, id) => joins.filter(j => j.from !== id && topOf(joins, j.from) === id);
/** Every id that idea `id` has had: its own first. */
export const idsOn = (joins, id) => [id, ...joinedInto(joins, id).map(j => j.from)];
