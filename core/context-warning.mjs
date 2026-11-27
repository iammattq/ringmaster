// The PM's context warning: one alarm-style item for the board's Your work (the same card as a watchdog alarm), kept in
// its own file in the project's state folder so the watchdog's rewrite of watch.json can't wipe it. core/pm-guard.mjs
// writes it when the PM's context crosses a cap and removes it when the session is a new one or the context is back
// under the first cap; the board (core/board/state.mjs) and the watchdog's "Not now" memory read it.
import fs from "node:fs";
import { readJson, writeJson } from "./queue-lib.mjs";

//
// The PM-logged-out alarm (T152) rides along: the doorbell writes pm-login.json in the same folder ({ run } when the PM's
// turn ended in "Please run /login", {} once it answers normally again, doorbell/hooks/login.ts), and it reaches every
// reader of the warning from here.
const file = (state) => `${state}/context-warning.json`;
const login = (state) => `${state}/pm-login.json`;

/** The PM's own alarms as run items: the context warning and the logged-out alarm ([] when there are none). */
export function contextRuns(state) {
  return [readJson(file(state), null), readJson(login(state), null)].flatMap(w => (w?.run ? [w.run] : []));
}

/** Raise the warning for a session at a cap (replaces the one there is). */
export function setContextWarning(state, session, run) {
  writeJson(file(state), { session, run: { ...run, auto: "pm-guard" } });
}

/** Remove the warning unless it belongs to `session` and `over` (the context is still over the first cap). */
export function clearContextWarning(state, session, over) {
  const w = readJson(file(state), null);
  if (w && !(over && w.session === session)) fs.rmSync(file(state), { force: true });
}
