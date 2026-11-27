// How many times the PM's session has been compacted (T50, D327): counted by the PM's SessionStart hook
// (core/session-context.mjs), which hears `source: "compact"` after each one, kept in the project's state folder, and
// read beside the PM's vitals (core/board/pm.mjs). It no longer offers Restart, which shows at red only (T150).
// One record, for the session it counts: a new session (startup, /clear) starts again at 0; a resume of the same keeps it.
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
