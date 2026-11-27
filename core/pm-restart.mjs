// Restart PM from the board (T50, D327): the record of the newest restart, <state>/pm-restart.json (core/types.d.ts,
// PmRestart). The board writes it `asked` when the designer presses Restart; the doorbell, inside the PM's session
// (doorbell/hooks/restart.ts), picks it up within a second and writes each step as it goes: `waiting` for the PM to be
// between turns, `handoff` while the PM brings PM-HANDOFF.md up to date, `restarting` as it sends /clear, then `done`, or
// `stopped` with why. The board shows the steps from the PM's vitals (core/board/pm.mjs).
//
// Restart anyway (T172): a PM stuck at a prompt or dialog never gets between turns, so the doorbell can't carry a restart
// out. Offered when the PM has sat at a prompt or dialog PROMPT_MS (as T171's watchdog alarm, W-pm-prompt) or an `asked`
// was never picked up (stuckOf). The board itself carries it out (forceRestart), writing the record `forced` as it goes:
// `ending` (SIGTERM to the PM's Claude, SIGKILL after TERM_MS), `opening` (a fresh `ringmaster pm` in a new terminal
// window, through systemd-run --user so it lives outside the board's cgroup), then `done` once a fresh PM session is
// live, or `stopped` with why. The fresh PM starts from its handoff and the board files; the doorbell never acts on
// these steps (it picks up `asked` alone).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./queue-lib.mjs";

const file = (state) => `${state}/pm-restart.json`;
const RUNNING = new Set(["asked", "waiting", "handoff", "restarting", "ending", "opening"]);
/** A running step not written again in this long is nobody's: no doorbell, an old one, or one reloaded mid-restart. */
export const PICKUP_MS = 60_000;
/** T172: the PM at a prompt this long is stuck (T171's watchdog alarm has the same 5 minutes, PM_PROMPT_MIN). */
export const PROMPT_MS = 5 * 60_000;
/** T172: from SIGTERM to SIGKILL; then how long a fresh PM session may take to appear once its window opens. */
export const TERM_MS = 10_000, FRESH_MS = 90_000;
/** T172: how often a forced restart looks again (and writes `updated`, so the board can tell it is alive). */
const TICK_MS = 1000;
/** How long systemd-run may take to start the window's unit (it returns once started; T172 review: never blocks the server). */
const RUN_MS = 5000;

/** The newest restart, or null. */
export function readRestart(state) {
  const r = readJson(file(state), null);
  return r && typeof r.step === "string" && typeof r.at === "string" ? r : null;
}

/** Whether a restart is under way: a step before the end, written in the last minute (the doorbell picks an `asked` up
 *  within a second and writes the step again every 20 s while it runs: a record older than that is nobody's). */
export function restartRunning(r, now = Date.now()) {
  return Boolean(r && RUNNING.has(r.step) && now - Date.parse(r.updated ?? r.at) < PICKUP_MS);
}

/** The press: a fresh record, `asked`. */
export function askRestart(state, now = Date.now()) {
  const at = new Date(now).toISOString();
  writeJson(file(state), { at, updated: at, step: "asked" });
}

/**
 * T172: whether the PM is stuck, so Restart anyway is offered: at a prompt or dialog PROMPT_MS (`prompt`: since when, in
 * ms, what it waits on, and whether it's a dialog), or an `asked` restart no doorbell picked up within PICKUP_MS (a
 * doorbell that sees it late writes `stopped` itself). Never while a forced restart runs, nor while T50's is past
 * `waiting` (mid-handoff or mid-/clear, the PM is between turns, not stuck).
 * @param {{ since: number, what: string, dialog: boolean } | null} prompt
 * @param {import("./types").PmRestart | null} r the newest restart
 * @returns {import("./types").PmStuck | null}
 */
export function stuckOf(prompt, r, now = Date.now()) {
  if (restartRunning(r, now) && (r.forced || r.step === "handoff" || r.step === "restarting")) return null;
  if (prompt && now - prompt.since >= PROMPT_MS) return { why: "prompt", since: prompt.since, what: prompt.what, dialog: prompt.dialog };
  if (r?.step === "asked" && !restartRunning(r, now)) return { why: "unpicked", since: Date.parse(r.at), what: "", dialog: false };
  return null;
}

/**
 * T172: whether pid is the PM's Claude, checked the way core/watchdog.mjs finds Claude processes: its comm is `claude`,
 * its cwd the project root, and its command line names the session `--name <pmName>` (`ringmaster pm` runs
 * `claude --name <pmName>`). Returns its PATH (from its environment, for the fresh window; "" when unreadable), or why
 * it isn't the PM's: nothing else is ever signalled.
 * @returns {{ path: string } | string}
 */
export function pmProcess(pid, project, pmName, proc = "/proc") {
  const read = (f) => { try { return fs.readFileSync(`${proc}/${pid}/${f}`, "utf8"); } catch { return null; } };
  const comm = read("comm"), argv = (read("cmdline") ?? "").split("\0");
  let cwd = "";
  try { cwd = fs.readlinkSync(`${proc}/${pid}/cwd`); } catch {}
  if (comm === null) return `The PM's Claude (pid ${pid}) is gone`;
  const named = argv.some((a, i) => (a === "--name" && argv[i + 1] === pmName) || a === `--name=${pmName}`);
  if (comm.trim() !== "claude" || path.resolve(cwd || "/nowhere") !== path.resolve(project) || !named)
    return `pid ${pid} doesn't look like the PM's Claude (claude --name ${pmName} in ${project}), so the board won't end it: end it in its window`;
  const env = (read("environ") ?? "").split("\0").find(e => e.startsWith("PATH="));
  return { path: env ? env.slice(5) : "" };
}

/** The real world, for forceRestart: signals, /proc and systemd-run (RINGMASTER_SYSTEMD_RUN replaces it in tests). */
const startOf = (pid) => { try { const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); const r = f.slice(f.lastIndexOf(")") + 2).split(" "); return r[0] === "Z" ? null : r[19]; } catch { return null; } };
export const realWorld = {
  now: () => Date.now(),
  sleep: (ms) => new Promise(r => setTimeout(r, ms)),
  kill: (pid, sig) => process.kill(pid, sig),
  /** The process still runs: the same start time (not a reused pid), not a zombie. */
  alive: (pid, start) => { const s = startOf(pid); return s !== null && (!start || s === String(start)); },
  /** systemd-run, without blocking the board server: it returns once the unit is started (RUN_MS at most). */
  run: (args) => new Promise(resolve => {
    execFile(process.env.RINGMASTER_SYSTEMD_RUN || "systemd-run", args, { encoding: "utf8", timeout: RUN_MS }, (e, _out, err) => {
      const status = !e ? 0 : typeof e.code === "number" ? e.code : -1;
      const why = e?.killed ? `no answer in ${RUN_MS / 1000} s` : (String(err ?? "").trim() || (e && typeof e.code !== "number" ? e.message : ""));
      resolve({ status, error: why.split("\n")[0] });
    });
  }),
};

/**
 * T172: Restart anyway, carried out by the board (see the top). Writes each step to pm-restart.json; resolves when it
 * has ended (`done` or `stopped`).
 * @param {{ state: string, project: string, name: string, pid: number, start?: string, path: string, terminal: string,
 *   ringmaster: string, fresh: () => boolean }} o the PM's process (its pid, start time and PATH); the machine's terminal;
 *   the ringmaster to run; `fresh`: whether a fresh PM session is live (another pid named pmName)
 * @param {typeof realWorld} w
 */
export async function forceRestart(o, w = realWorld) {
  const at = new Date(w.now()).toISOString();
  const rec = { at, updated: at, step: "ending", forced: true };
  // anything thrown on the way (a write, the world) still ends the record, saying why, so the board doesn't wait on it
  try { await steps(o, w, rec); } catch (e) { forceStopped(o.state, e, w.now()); }
}
/** Ends the newest forced restart as `stopped` with what went wrong (T172 review). */
export function forceStopped(state, e, now = Date.now()) {
  const r = readRestart(state) ?? { at: new Date(now).toISOString(), forced: true };
  writeJson(file(state), { ...r, step: "stopped", why: `The restart failed: ${e?.message ?? e}`, updated: new Date(now).toISOString() });
}
/** The fresh PM's systemd unit: `<project>-pm-<seconds>`, the project's name kept to what a unit name takes, so
 *  systemd-run never refuses it after the PM is already ended. */
export const unitName = (name, ms) => `${String(name).replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]/, "_")}-pm-${Math.floor(ms / 1000)}`;
/** forceRestart's steps, writing `rec` as they go. */
async function steps(o, w, rec) {
  const write = (step, why) => {
    if (step) rec.step = step;
    if (why) rec.why = why;
    rec.updated = new Date(w.now()).toISOString();
    writeJson(file(o.state), rec);
  };
  /** Looks every TICK_MS for up to `ms` until `f` holds, writing the record each time (its `updated`). */
  const until = async (ms, f) => {
    const end = w.now() + ms;
    while (!f()) { if (w.now() >= end) return false; await w.sleep(TICK_MS); write(); }
    return true;
  };
  const gone = () => !w.alive(o.pid, o.start);
  const signal = (sig) => { try { w.kill(o.pid, sig); return ""; } catch (e) { return e?.code === "ESRCH" ? "" : String(e?.message ?? e); } };
  write();
  const no = signal("SIGTERM");
  if (no) return write("stopped", `The board couldn't end the PM's Claude (pid ${o.pid}): ${no}`);
  if (!(await until(TERM_MS, gone))) {
    signal("SIGKILL");
    if (!(await until(2000, gone))) return write("stopped", `The PM's Claude (pid ${o.pid}) didn't end, even after SIGKILL: end it in its window`);
  }
  write("opening");
  const unit = unitName(o.name, w.now());
  const r = await w.run(["--user", "--collect", "--quiet", `--unit=${unit}`, `--working-directory=${o.project}`, ...(o.path ? [`--setenv=PATH=${o.path}`] : []), o.terminal, "-e", o.ringmaster, "pm"]);
  if (r.status !== 0) return write("stopped", `The fresh PM's window didn't open (systemd-run: ${r.error || `exit ${r.status}`}): start it with ringmaster pm`);
  rec.unit = unit;
  if (!(await until(FRESH_MS, o.fresh))) return write("stopped", `The window opened but no fresh PM started within ${FRESH_MS / 1000} s: look at its window (${unit})`);
  write("done");
}
