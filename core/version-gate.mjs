// The version gate (T658, D-versiongate2): a card planned in a version lands only once every version planned before it
// is tagged (released). The landing queue (core/suite.mjs) holds such a card, `ringmaster merge` (core/merge.mjs) says
// so as it queues it (or, with landing off, refuses it), and `ringmaster release tagged` (core/release.mjs) starts the
// queue again. Its own module, with no imports but the board line's words, so the queue reads it without release.mjs's.
import { waitsWords } from "./landing-line.mjs";
export { waitsWords };

/**
 * The versions a card waits for before it lands: the open (planned or ready, not tagged) versions of the plan, in plan
 * order, oldest first (renumber keeps releases.json so, T627, D-planvers); the first holding one of `codes` (the card's
 * codes) is the card's, and the open ones before it are what it waits for. [] for a card planned in no open version, or
 * in the oldest.
 * @param {{ version: string, items?: string[], status?: string }[]} plan  releases.json
 * @param {string[]} codes
 * @returns {string[]}
 */
export function waitsFor(plan, codes) {
  const open = (Array.isArray(plan) ? plan : []).filter(v => v && v.status !== "tagged" && Array.isArray(v.items));
  const at = open.findIndex(v => v.items.some(i => codes.includes(i)));
  return at > 0 ? open.slice(0, at).map(v => v.version) : [];
}

/** What `plan` (releases.json, read by the caller) holds `codes` back for, in words ("waits for v1 to be released"), or
 *  "" when the card may land. */
export const gateWords = (plan, codes) => waitsWords(waitsFor(plan, codes));
