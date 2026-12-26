// The one park and drop rule (T549), for the server (ideas.mjs, actions.mjs) and the page (board/src/apply.mjs): no
// imports, so the page's bundle takes it alone (T568: ideas.mjs pulls node-only modules through progress.mjs).

/**
 * Why an idea can't be parked (`how` "later") or dropped ("no"); "" when it can. One rule for a Brainstorm, a note and a
 * study, on the server (actions.mjs) and on screen (board/src/apply.mjs):
 *   Active: both, whatever put it away before (T1027); dropped: neither again; parked (a note and an open study are, by
 *   what they are): not parked again, but it can be dropped; done: neither, but for a question or an old study in the
 *   closed line (`aside`) that nothing closed.
 * @param {{ id: string, state?: string, dropped?: boolean, done?: string, aside?: boolean }} i  `state`: where the idea is; `done`:
 *   the word for why its own record is Done (a Brainstorm closed or archived, a study decided or archived), "" for none
 * @param {"later"|"no"} how
 */
export function parkRefusal(i, how) {
  if (i.state === "active") return "";
  if (i.dropped) return `${i.id} is dropped already`;
  if (i.state === "parked") return how === "later" ? `${i.id} is parked already` : "";
  if (i.done) return `${i.id} is done already: it's ${i.done}`;
  return i.aside ? "" : `${i.id} is done already: pick it up first`;
}

/**
 * The word for why a Brainstorm or an Ask question's idea is Done by its own record, for parkRefusal's `done`; "" when
 * it isn't: closed, or archived (T639: a question archived by a Make, its `idea`, `task` or `study`, is Active by its
 * cards, not Done).
 * @param {{ brainstorm?: boolean, closed?: string, archived?: string, idea?: string, task?: string, study?: string } | null | undefined} q
 */
export function doneWord(q) {
  if (!q) return "";
  if (q.closed) return "closed";
  if (q.archived && (q.brainstorm || !(q.idea || q.task || q.study))) return "archived";
  return "";
}
