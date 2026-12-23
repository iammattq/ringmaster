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
 * in the oldest. An item naming a look or decide of the card ("L-T871b") stands for the card (T884, idCode).
 * @param {{ version: string, items?: string[], status?: string }[]} plan  releases.json
 * @param {string[]} codes
 * @param {Set<string>} [known]  the cards' codes, so "L-T668b" is T668b's and not T668's; the plan's own and `codes` without it
 * @returns {string[]}
 */
export function waitsFor(plan, codes, known) {
  return gateFor(plan, [codes], known);
}
/** waitsFor for a card with several names, `groups` of codes in order: the first group an open version holds decides. An
 *  item that may be another card's (sureCode: "L-T668b", no list knowing T668b) counts only when no other item is the
 *  card's by any of them. */
export function gateFor(plan, groups, known) {
  const open = openOf(plan), cards = known ?? new Set([...groups.flat(), ...open.flatMap(v => v.items)]);
  for (const read of [sureCode, idCode]) for (const codes of groups) {
    const at = open.findIndex(v => v.items.some(i => codes.includes(i) || codes.includes(read(i, cards))));
    if (at >= 0) return open.slice(0, at).map(v => v.version);
  }
  return [];
}
const openOf = (plan) => (Array.isArray(plan) ? plan : []).filter(v => v && v.status !== "tagged" && Array.isArray(v.items));

/** The card code a decide or look id leads with (T884): L-T870, D-T870m, Q-T100-merge and D-T864plan give T870, T870, T100 and T864; null
 *  for an id with none (D-landbugs), or with one only later on (D-land-before-T648 isn't about T648). `known`: the
 *  cards' codes. A letter after the number is the round's, unless it makes a known card's code (L-T668b is T668b) and
 *  starts no word (D-T864plan isn't about T864p); a
 *  lower-case code counts only for a known card (L-t861), so a word (D-pool5) isn't one.
 *  @param {string | null | undefined} id
 *  @param {Set<string>} [known]
 *  @returns {string | null} */
export function idCode(id, known = new Set()) {
  const m = /^[DLQR]-([a-z]{1,4})(\d+)([a-z](?![a-z]))?/i.exec(String(id ?? ""));
  if (!m) return null;
  const code = m[1].toUpperCase() + m[2], full = code + (m[3] ?? "").toLowerCase();
  if (known.has(full)) return full;
  if (known.has(code)) return code;
  // D, F and Q numbers are decisions and board cards, not tasks (origins.mjs notTask)
  return m[1] === m[1].toUpperCase() && !/^[DFQ]\d/.test(code) ? code : null;
}

/** idCode's code when the id says it for certain, the one to keep as the card's own (T884); else null. A letter after
 *  the number that makes no known card's code is either the round's (L-T871b, T871's second look) or a card no list has
 *  yet (T668b): kept as T668, that card would answer for T668's plan item. The gate still reads such an id by idCode.
 *  @param {string | null | undefined} id
 *  @param {Set<string>} [known]
 *  @returns {string | null} */
export function sureCode(id, known) {
  const code = idCode(id, known);
  return code && /\d$/.test(code) && /^[DLQR]-[a-z]{1,4}\d+[a-z](?![a-z])/i.test(String(id)) ? null : code;
}

/** What `plan` (releases.json, read by the caller) holds `codes` back for, in words ("waits for v1 to be released"), or
 *  "" when the card may land. */
export const gateWords = (plan, codes) => waitsWords(waitsFor(plan, codes));
