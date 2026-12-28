// The PM-logged-out alarm (T152), for the board's Your work: the doorbell writes pm-login.json in the project's state
// folder ({ run } when the PM's turn ended in "Please run /login", {} once it answers normally again,
// doorbell/hooks/login.ts), apart from watch.json, which the watchdog rewrites. The board, its notifications and the
// watchdog's "Not now" memory read it here.
import { readJson } from "./queue-lib.mjs";

/** The logged-out alarm as run items ([] when the PM is logged in). */
export function loginRuns(state) {
  const run = readJson(`${state}/pm-login.json`, null)?.run;
  return run ? [run] : [];
}
