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
// window, through core/open-window: under a systemd user unit where systemd-run is, so it lives outside the board's
// cgroup; detached where it isn't, T271), then `done` once a fresh PM session is
// live, or `stopped` with why. Every window opened here (Restart anyway's, the watchdog's, Start the PM's) records its
// process as it comes up (core/pm-window.sh, <state>/pm-start.json), so Start the PM (T967) and the watchdog (T978) see
// one still syncing. The fresh PM starts from its handoff and the board files; the doorbell never acts on these steps (it
// picks up `asked` alone).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, readJson, stateFile, writeState } from "./queue-lib.mjs";
import { HARNESS } from "./paths.mjs";
import { proc } from "./proc.mjs";

const file = (state) => `${state}/pm-restart.json`;
/** Writes the restart's record; throws when it is a link leading outside (T932), before the PM is touched. */
const save = (state, rec) => writeState(state, "pm-restart.json", rec);
const RUNNING = new Set(["asked", "waiting", "handoff", "restarting", "ending", "opening"]);
/** A running step not written again in this long is nobody's: no doorbell, an old one, or one reloaded mid-restart. */
export const PICKUP_MS = 60_000;
/** T172: the PM at a prompt this long is stuck (T171's watchdog alarm has the same 5 minutes, PM_PROMPT_MIN). */
export const PROMPT_MS = 5 * 60_000;
/** T172: from SIGTERM to SIGKILL; then how long a fresh PM session may take to appear once its window opens. */
export const TERM_MS = 10_000, FRESH_MS = 90_000;
/** T172: how often a forced restart looks again (and writes `updated`, so the board can tell it is alive). */
const TICK_MS = 1000;
/** How long the opener may take to start the window (it returns once started; T172 review: never blocks the server). */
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
  save(state, { at, updated: at, step: "asked" });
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

/** What `ringmaster pm` records as it starts the PM's Claude (T270): { pid, start, path, at }, so the board knows the PM's
 *  PATH without reading another process's environment (macOS has no /proc/<pid>/environ); and, when it runs in its tmux
 *  session (T346), `tmux: { server, session }`, for the board's Watch (core/board/screen.mjs). */
export const pmFile = (state) => `${state}/pm.json`;
/** Records the PM's process: `pid` (ringmaster pm's shell, which execs claude or pm-agy in place), its start time and PATH,
 *  its harness ("claude" | "agy"), and its tmux session when it has one. */
export function recordPm(state, pid, pathVar, p = proc, tmux = null, extra = {}) {
  const harness = extra?.harness || "claude";
  writeState(state, "pm.json", {
    pid, start: p.start(pid), path: pathVar, harness,
    ...(extra?.model ? { model: extra.model } : {}),
    ...(tmux ? { tmux } : {}),
    at: new Date().toISOString(),
  });
}
/** T346: the PM's tmux session from `ringmaster pm`'s environment: RINGMASTER_PM_TMUX "<server> <session>" (set as it
 *  re-ran itself in tmux), and only inside tmux (TMUX set): else null. */
export function pmTmuxOf(env) {
  const [server, session, ...rest] = String(env.RINGMASTER_PM_TMUX ?? "").trim().split(/\s+/);
  return env.TMUX && server && session && !rest.length ? { server, session } : null;
}
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * T172: whether pid is the PM's Claude: a Claude process (core/proc.mjs isClaude: its live session file, else its name),
 * its cwd the project root, and its command line naming the session `--name <pmName>` (`ringmaster pm` runs
 * `claude --name <pmName>`). Returns its PATH (as `ringmaster pm` recorded it in <state>/pm.json for this very process,
 * for the fresh window; "" when there is no such record), or why it isn't the PM's: nothing else is ever signalled.
 * @returns {{ path: string } | string}
 */
export function pmProcess(pid, project, pmName, state, p = proc) {
  const info = p.info(pid);
  if (!info) return `The PM's Claude (pid ${pid}) is gone`;
  const cwd = p.cwd(pid);
  const rec = readJson(pmFile(state), null);
  const recMatches = rec?.pid === Number(pid) && rec.start === info.start;
  // Non-Claude PM (e.g. agy via core/pm-agy.mjs): verified by pm.json pid+start+harness, argv, and project cwd
  if (recMatches && rec.harness && rec.harness !== "claude") {
    if (rec.harness === "codex") {
      const name = "pm-codex.mjs";
      const local = path.join(path.dirname(fileURLToPath(import.meta.url)), name);
      const releases = path.join(HARNESS, "releases") + path.sep;
      const target = `(?:${escRe(local)}|${escRe(releases)}[^/ ]+/core/${escRe(name)})`;
      const argv = info.argv;
      const verified = Array.isArray(argv) && argv.length
        ? path.basename(argv[0]) === "node" && new RegExp(`^${target}$`).test(argv[1]) && argv[2] === "run"
        : new RegExp(`^(?:[^ ]*/)?node ${target} run(?: |$)`).test(info.args ?? "");
      if (verified && cwd && path.resolve(cwd) === path.resolve(project)) return { path: "" };
      return `pid ${pid} does not match the installed Codex PM launcher in ${project}`;
    }
    const script = "pm-agy.mjs";
    const matches = Array.isArray(info.argv) && info.argv.length
      ? info.argv.some(a => path.basename(a) === script)
      : new RegExp(`(^|[ /])${escRe(script)}( |$)`).test(info.args ?? "");
    if (!matches || path.resolve(cwd || "/nowhere") !== path.resolve(project))
      return `pid ${pid} doesn't look like the PM (${rec.harness} in ${project}), so the board won't end it: end it in its window`;
    return { path: typeof rec.path === "string" ? rec.path : "" };
  }
  // the arguments themselves where the system gives them (Linux, T271), so the text inside another argument never
  // counts; macOS's ps gives one line, matched by words
  const argv = info.argv;
  const named = Array.isArray(argv) && argv.length
    ? argv.some((a, i) => a === `--name=${pmName}` || (a === "--name" && argv[i + 1] === pmName))
    : new RegExp(`(^| )--name(=| )${escRe(pmName)}( |$)`).test(info.args);
  if (!p.isClaude(pid) || path.resolve(cwd || "/nowhere") !== path.resolve(project) || !named)
    return `pid ${pid} doesn't look like the PM's Claude (claude --name ${pmName} in ${project}), so the board won't end it: end it in its window`;
  return { path: recMatches && typeof rec.path === "string" ? rec.path : "" };
}

/** What a PM window runs: it records the window, then becomes the command after it (T954, T967). */
const PM_WINDOW = path.join(path.dirname(fileURLToPath(import.meta.url)), "pm-window.sh");
/** The PM window opened last, by Start the PM or a restart (T967), as core/pm-window.sh recorded it: { pid, start }, or
 *  null when none came up. */
export function windowRecord(state) {
  const rec = readJson(stateFile(state, "pm-start.json"), null);
  return rec?.pid && rec.start ? rec : null;
}
/** Whether that window is still there (T954). null: none came up. */
export function startWindow(state, p = proc) {
  const rec = windowRecord(state);
  return rec && p.alive(rec.pid, rec.start);
}
/** Why a start or a restart stopped when its opener failed (it gave no answer in time) but its window is up: look at it,
 *  never run a second PM by hand (T954, T978). */
export const WINDOW_UP = "The window opened but the PM hasn't started yet: look at that window, it may be asking you something";
/** The window opener (T271). */
export const OPEN_WINDOW = path.join(path.dirname(fileURLToPath(import.meta.url)), "open-window");
/** The real world, for forceRestart: signals, processes (core/proc.mjs) and the window opener (core/open-window; its
 *  OPEN_WINDOW_SYSTEMD_RUN replaces systemd-run in tests). */
export const realWorld = {
  now: () => Date.now(),
  sleep: (ms) => new Promise(r => setTimeout(r, ms)),
  kill: (pid, sig) => process.kill(pid, sig),
  /** The process still runs: the same start time (not a reused pid), not a zombie. */
  alive: (pid, start) => proc.alive(pid, start),
  /** core/open-window with these arguments, without blocking the board server: it returns once the window is started
   *  (RUN_MS at most). `handle`: the line it printed ("unit <name>", "none"). */
  run: (args) => new Promise(resolve => {
    execFile(OPEN_WINDOW, args, { encoding: "utf8", timeout: RUN_MS }, (e, out, err) => {
      const status = !e ? 0 : typeof e.code === "number" ? e.code : -1;
      const why = e?.killed ? `no answer in ${RUN_MS / 1000} s` : (String(err ?? "").trim() || (e && typeof e.code !== "number" ? e.message : ""));
      resolve({ status, error: why.split("\n")[0], handle: String(out ?? "").trim() });
    });
  }),
};

/**
 * T172: Restart anyway, carried out by the board (see the top). Writes each step to pm-restart.json; resolves when it
 * has ended (`done` or `stopped`).
 * @param {{ state: string, project: string, name: string, pid: number, start?: string, path: string, terminal: string,
 *   ringmaster: string, fresh: () => boolean, extra?: object }} o the PM's process (its pid, start time and PATH); the machine's terminal;
 *   the ringmaster to run; `fresh`: whether a fresh PM session is live (another pid named pmName)
 * @param {typeof realWorld} w
 */
export async function forceRestart(o, w = realWorld) {
  const at = new Date(w.now()).toISOString();
  // `o.extra`: fields the watchdog's heal (T614) keeps on the record: `by`, and how its handoff went
  const rec = { at, updated: at, step: "ending", forced: true, ...(o.extra ?? {}) };
  // anything thrown on the way (a write, the world) still ends the record, saying why, so the board doesn't wait on it
  try { await steps(o, w, rec); } catch (e) { forceStopped(o.state, e, w.now()); }
}
/** Ends the newest forced restart as `stopped` with what went wrong (T172 review). */
export function forceStopped(state, e, now = Date.now()) {
  const r = readRestart(state) ?? { at: new Date(now).toISOString(), forced: true };
  save(state, { ...r, step: "stopped", why: `The restart failed: ${e?.message ?? e}`, updated: new Date(now).toISOString() });
}
/** The fresh PM's systemd unit (where systemd-run is): `<project>-pm-<seconds>`, the project's name kept to what a unit name takes, so
 *  systemd-run never refuses it after the PM is already ended. */
export const unitName = (name, ms) => `${String(name).replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]/, "_")}-pm-${Math.floor(ms / 1000)}`;
/** forceRestart's steps, writing `rec` as they go. */
async function steps(o, w, rec) {
  const write = (step, why) => {
    if (step) rec.step = step;
    if (why) rec.why = why;
    rec.updated = new Date(w.now()).toISOString();
    save(o.state, rec);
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
  const unit = unitName(o.name, w.now()), before = JSON.stringify(windowRecord(o.state));
  const r = await w.run(["--service", unit, "--cwd", o.project, ...(o.path ? ["--env", `PATH=${o.path}`] : []), "--terminal", o.terminal, "--with-e", "--", PM_WINDOW, path.resolve(o.state), rec.at, o.ringmaster, "pm"]);
  // a record that isn't the last window's is this one's: it came up, whatever its opener says
  if (r.status !== 0 && startWindow(o.state) && JSON.stringify(windowRecord(o.state)) !== before) return write("stopped", WINDOW_UP);
  if (r.status !== 0) return write("stopped", `The fresh PM's window didn't open (${r.error || `exit ${r.status}`}): start it with ringmaster pm`);
  // under a unit where systemd-run is; detached (no unit to name) where it isn't
  const opened = /^unit /.test(r.handle ?? "") ? r.handle.slice(5) : "";
  if (opened) rec.unit = opened;
  if (!(await until(FRESH_MS, o.fresh))) return write("stopped", `The window opened but no fresh PM started within ${FRESH_MS / 1000} s: look at its window${opened ? ` (${opened})` : ""}`);
  write("done");
}

/** T614: the heal's handoff: how long a live PM may take to bring PM-HANDOFF.md up to date before the restart goes on. */
export const HEAL_HANDOFF_MS = 3 * 60_000;
export const healHandoffPrompt = (rel) => `Your doorbell isn't ringing the designer's answers, so the watchdog is restarting you. Bring ${rel} up to date with everything in flight right now, then stop.`;

/** The watchdog's first write of its heal (T614), before the heal process starts: a running record, `by: "watchdog"`,
 *  so from this moment the board's Restart PM is refused and no second restart starts. */
export function healStarted(state, handoff, now = Date.now()) {
  const at = new Date(now).toISOString();
  save(state, { at, updated: at, step: handoff ? "handoff" : "ending", forced: true, by: "watchdog" });
}

/**
 * T614: the watchdog's restart of a PM that can't ring. A live PM in a tmux session is asked for its handoff first (the
 * prompt pasted in, as the agy PM's poller does), and given HEAL_HANDOFF_MS to write PM-HANDOFF.md; after that the restart
 * goes on with or without it. A gone PM (or one with no tmux) skips the handoff. Then forceRestart, as Restart anyway:
 * for a gone PM with no signal sent (its pid may be another process's by now).
 * @param {{ state: string, project: string, name: string, pid: number, start?: string, path: string, terminal: string,
 *   ringmaster: string, fresh: () => boolean, gone: boolean, tmux: { server: string, session: string } | null,
 *   handoff: string, handoffRel?: string }} o
 * @param {typeof realWorld & { mtime: (f: string) => number, paste: (tmux: object, text: string) => boolean | Promise<boolean> }} w
 */
export async function healRestart(o, w) {
  const extra = { by: "watchdog" };
  try {
    if (!o.gone && o.tmux) {
      const at = new Date(w.now()).toISOString(), start = w.now(), before = w.mtime(o.handoff);
      const rec = { at, updated: at, step: "handoff", forced: true, by: "watchdog" };
      save(o.state, rec);
      if (!(await w.paste(o.tmux, healHandoffPrompt(o.handoffRel ?? "PM-HANDOFF.md")))) extra.handoff = "the prompt couldn't be sent to its window";
      else {
        const written = () => w.mtime(o.handoff) > Math.max(before, start - 1);
        while (!written() && w.now() - start < HEAL_HANDOFF_MS) {
          await w.sleep(TICK_MS);
          rec.updated = new Date(w.now()).toISOString();
          save(o.state, rec);
        }
        extra.handoff = written() ? "written" : `not written within ${HEAL_HANDOFF_MS / 60_000} min, so the restart went on without it`;
      }
    } else extra.handoff = o.gone ? "skipped, the PM was gone" : "skipped, the PM has no tmux session to ask in";
  } catch (e) { extra.handoff = `failed (${e?.message ?? e}), so the restart went on without it`; }
  // the PM's process checked again after the handoff (up to HEAL_HANDOFF_MS since the watchdog checked it): ended
  // meanwhile, its pid may be another process's, so it gets no signal
  const gone = o.gone || !w.alive(o.pid, o.start);
  const world = gone ? { ...w, kill: () => {}, alive: () => false } : w;
  await forceRestart({ ...o, extra }, world);
}

/** The real world for healRestart: forceRestart's, a file's mtime, and the paste into the PM's tmux (pm-interactive). */
export const realHealWorld = {
  ...realWorld,
  mtime: (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } },
  paste: async (tmux, text) => (await import("./pm-interactive.mjs")).sendToTmux(tmux, text),
};

if (isMain(import.meta.url) && process.argv[2] === "heal") {
  // the watchdog's heal (T614), detached: node core/pm-restart.mjs heal '<json>' (healRestart's o, without fresh)
  const o = JSON.parse(process.argv[3]);
  // the fresh PM: `ringmaster pm` records its new process in pm.json before it execs claude
  const fresh = () => { const r = readJson(pmFile(o.state), null); return Boolean(r?.pid && r.pid !== o.pid && proc.alive(r.pid, r.start)); };
  healRestart({ ...o, fresh }, realHealWorld).catch(e => { try { forceStopped(o.state, e); } catch { /* nothing more to write to */ } });
} else if (isMain(import.meta.url)) {
  // ringmaster pm, just before it execs claude or pm-agy: node core/pm-restart.mjs record <state> <pid>
  const [cmd, state, pid] = process.argv.slice(2);
  if (cmd !== "record" || !state || !Number(pid)) { console.error("usage: pm-restart.mjs record <state> <pid>"); process.exit(2); }
  recordPm(state, Number(pid), process.env.PATH ?? "", proc, pmTmuxOf(process.env), {
    harness: process.env.RINGMASTER_PM_HARNESS || "claude",
    model: process.env.RINGMASTER_PM_MODEL || undefined,
  });
}
