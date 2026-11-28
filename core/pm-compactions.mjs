// How many times the PM's session has been compacted (T50, D327): counted by the PM's SessionStart hook
// (core/session-context.mjs), which hears `source: "compact"` after each one, kept in the project's state folder, and
// read beside the PM's vitals (core/board/pm.mjs). It no longer offers Restart, which shows at red only (T150).
// One record, for the session it counts: a new session (startup, /clear) starts again at 0; a resume of the same keeps it.
import fs from "node:fs";
import { readJson, writeJson } from "./queue-lib.mjs";

const file = (state) => `${state}/pm-compactions.json`;

/** Notes a SessionStart: { session_id, source } as Claude Code passes it. */
export function noteSessionStart(state, input) {
  const id = input?.session_id;
  if (!id) return;
  const prev = readJson(file(state), null);
  const same = prev?.session === id ? Number(prev.count) || 0 : 0;
  const count = input.source === "compact" ? same + 1 : input.source === "resume" ? same : 0;
  if (prev?.session === id && prev.count === count) return;
  writeJson(file(state), { session: id, count });
}

/** The compactions counted for the session `id` (0 for any other: the record is an older session's). */
export function compactionsOf(state, id) {
  const r = readJson(file(state), null);
  return id && r?.session === id ? Number(r.count) || 0 : 0;
}

// T281: the time of the PM's latest compaction, stamped by its PreCompact hook (core/pre-compact.mjs), so a Respond on
// the board can tell whether the PM still holds the thread it answered (core/board/questions.mjs addFollowUp).
const stampFile = (state) => `${state}/pm-compacted.json`;

/** Notes that the PM session `session` is being compacted now. */
export function stampCompaction(state, session, at = new Date().toISOString()) {
  if (session) writeJson(stampFile(state), { session, at });
}

/** Does the PM session `id` still hold what it had at `since` (an ISO time)? True only when SessionStart's record
 *  (pm-compactions.json, rewritten at each startup and /clear) names that session, and nothing says it was compacted
 *  since: its stamp is older than `since`, or it has no stamp and the record counts no compaction. A stamp file that
 *  can't be read, a missing record, or a time that can't be read counts as compacted (the safe side). */
export function unbrokenSince(state, id, since) {
  const t = Date.parse(since);
  if (!id || !Number.isFinite(t)) return false;
  const r = readJson(file(state), null);
  if (r?.session !== id) return false;
  if (fs.existsSync(stampFile(state))) {
    const stamp = readJson(stampFile(state), null);
    if (!stamp || typeof stamp !== "object") return false;
    if (stamp.session === id) { const c = Date.parse(stamp.at); return Number.isFinite(c) && c < t; }
  }
  return (Number(r.count) || 0) === 0;
}
