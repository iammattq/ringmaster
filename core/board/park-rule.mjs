// The one park and drop rule (T549), for the server (ideas.mjs, actions.mjs) and the page (board/src/apply.mjs): no
// imports, so the page's bundle takes it alone (T568: ideas.mjs pulls node-only modules through progress.mjs).

/**
 * Why an idea can't be parked (`how` "later") or dropped ("no"); "" when it can. One rule for a Brainstorm, a note and a
 * study, on the server (actions.mjs) and on screen (board/src/apply.mjs):
 *   dropped: neither again; parked (a note and an open study are, by what they are): not parked again, but it can be
 *   dropped; done (a Brainstorm closed or archived, a study decided or archived): neither.
 * @param {{ id: string, parked?: boolean, dropped?: boolean, done?: string }} i  `done`: the word for why it is Done
 * @param {"later"|"no"} how
 */
export function parkRefusal(i, how) {
  if (i.dropped) return `${i.id} is dropped already`;
  if (i.parked) return how === "later" ? `${i.id} is parked already` : "";
  if (i.done) return `${i.id} is done already: it's ${i.done}`;
  return "";
}
