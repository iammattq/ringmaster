// The card a decide or look id names (T884): "L-T870" is T870's. The landing queue (core/suite.mjs) reads a queued
// card's code so when its branch has none. Its own module, with no imports.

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
 *  yet (T668b), which isn't T668's to answer for.
 *  @param {string | null | undefined} id
 *  @param {Set<string>} [known]
 *  @returns {string | null} */
export function sureCode(id, known) {
  const code = idCode(id, known);
  return code && /\d$/.test(code) && /^[DLQR]-[a-z]{1,4}\d+[a-z](?![a-z])/i.test(String(id)) ? null : code;
}
