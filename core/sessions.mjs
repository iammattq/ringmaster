#!/usr/bin/env node
// Session management: the harness closes the member sessions it starts, and keeps /tmp under its
// quota. See playbook/PM.md, "Sessions".
//
// - The registry, STATE/sessions.json (per project), lists the windows `ringmaster team` opened: name, systemd unit,
//   worktree, branch, task, started. Only those are ever closed: a session the registry didn't start (another project's,
//   one opened by hand, a member on loan) is never touched. A unit whose worktree is outside the team folder is never
//   registered.
// - Two kinds of window (T271, core/open-window): a systemd user unit (Linux with systemd-run: probed by ActiveState,
//   closed by `systemctl stop`, which ends its whole cgroup), or, without systemd, a pid-file window: `pidfile` names
//   the file the window's command wrote as it started ("<pid> <start time>", core/proc.mjs), and `unit` is only its name.
//   It is open while that process runs with that start time (or for START_GRACE_MS before the file appears); closing
//   it sends TERM to its process group and every process under it, then, within 3 s, KILL to the group whether or not
//   its leader is still there (a member that ignores TERM outlives a leader that doesn't) and to the rest still
//   running. What escapes both (a daemon that left the group and was reparented away) outlives the close: no cgroup
//   holds it.
// - Hidden members (T289, the machine's memberWindows): the same two kinds, run in a detached tmux session instead of a
//   window: under a systemd scope (`<unit>.scope`, probed and stopped as a unit is; its pane ends with it, and so does
//   the session), or by its pid file (the pane's process leads its group). Their entries carry `tmux`: { server,
//   session }, which the board's Watch shows.
// - Busy, from outside the session: Claude Code's ~/.claude/sessions/<pid>.json says "busy" or "idle" (and since when);
//   the machine's `promptStates` folder says "waiting" at a permission prompt; a Bash-tool shell is a child of the
//   claude pid running a .claude/shell-snapshots/ script; a long job is a `busyFiles` label starting with the name.
// - The idle rule (the watchdog's tick): a member closes when its task is finished (it reported done since it opened,
//   or has no `now` on the board) and it has been idle, with no shell, prompt or heavy job, for IDLE_MIN minutes; or
//   when its claude has exited and the window only says "Press Enter to close". Uncommitted work in its worktree keeps
//   it open, with one line under its card instead. Each close goes to STATE/agents.jsonl and the board's `done`.
// - Slots (T103): a pool member has one entry, slot: true, for the window that runs core/slot.sh for good; its task's
//   Claude is the slot's (core/slots.mjs). The idle rule never closes a slot: its member's Claude ends itself at done
//   (core/member-notes.mjs), and one that exits without done is noted once (slot-exit-undone). Closing a slot ends
//   only its Claude.
// - Leftovers (T117): when a member reports done (report.sh) or its window or slot is closed (ringmaster close, the idle
//   rule, REPLACE=1), its Claude's Bash-tool shells and everything under them are stopped, each logged (leftover-stop);
//   not the Claude itself, nor Claude's own processes. The watchdog names a shell waiting over an hour under the
//   member's card (longShells, flagShells).
// - A member's own /tmp (T882, core/scratch.mjs): at done, at a close and at each sweep, whatever /tmp's use: its scratch
//   folder goes once nothing runs in it and its card is merged or closed, and so do the loose /tmp files it made.
// - /tmp: over TMP_CLEAN of the user's quota, stale scratch that is this project's goes: closed members' Claude
//   folders, the project's SCRATCH folder (/tmp/ringmaster/<project>/), and the folders the config's `tmpScratch` names
//   ({ "tmp": [regex…], "claude": [regex…] }: names in /tmp and in Claude Code's /tmp/claude-<uid>), untouched for
//   STALE_H hours; Claude Code's edit snapshots of sessions that ended (EDIT_DIFF), untouched for STALE_H hours; the
//   harness's own test folders (/tmp/ringmaster-test-*) untouched for TEST_STALE_H hours; a folder a
//   running process is in is never touched. Still over TMP_ALARM after that, one run item names the largest holders,
//   split into ours (kept for now) and not ours, each with whose it is (whose()).
//
//   ringmaster sessions list                          the registry, with each session's state
//   ringmaster sessions check <name> <worktree>       exit 3 (and why) if a session is already open there
//   ringmaster sessions add <name> <unit> <worktree> <branch> <task> [--pid-file <file>] [--tmux <server> <session>]
//                                                     a member's window (a pid-file one, T271; a hidden one, T289)
//   ringmaster sessions slot <name> <unit> <worktree> [--tmux <server> <session>]   register a member's slot window
//                                                     (T103, team.sh; hidden, T289)
//   ringmaster sessions assign <name> <branch> <task>   the task its slot was given now (team.sh)
//   ringmaster sessions remember <name> <session id> <branch> <task>   the member's conversation now (team.sh)
//   ringmaster sessions resume <name> <branch> [<task>]   the conversation CONTINUE=1 resumes, or why there is none
//   ringmaster close <name> [--force]                 close a member's window; a slot's: end its Claude, the window stays
//   ringmaster sessions shells <name> [--why <why>] [--claude <pid>] [--done]   stop what the member's Claude started (its
//                                                     Bash-tool shells and their children; the Claude above this
//                                                     process unless --claude), only one the registry started in
//                                                     that worktree: report.sh done runs it (T117); --done: its
//                                                     scratch in /tmp too (T882)
//   ringmaster sessions sweep [--dry]                 the idle rule and the /tmp clean-up, once
//
// For tests: SESSIONS_PROBE (a JSON file of name -> state, instead of looking at the live session), SESSIONS_SYSTEMCTL
// (the program run as `<it> --user stop <unit>`), SESSIONS_IDLE_MIN, RINGMASTER_TMP_USAGE ("<used bytes>,<limit bytes>")
// and the paths in paths.mjs.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOARD, CLAUDE_SESSIONS, CLAUDE_TMP, CONFIG, INBOX, MACHINE, PROJECT, SCRATCH, STATE, TEAM, TMP, needProject } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { busyFor, busyLabels } from "./busy.mjs";
import { assignFile as slotAssignFile, pending, slotClaude, slotLoop, slotPid, slotUnit } from "./slots.mjs";
import { handoffs } from "./board/progress.mjs";
import { proc } from "./proc.mjs";
import { treeGit } from "./tree-git.mjs";
import { boardNeeds, dropScratch, noteLoose, tidyScratch } from "./scratch.mjs"; // it imports this one too: used only when a function runs

export const REGISTRY = STATE + "/sessions.json";
const LOG = STATE + "/agents.jsonl";
export const IDLE_MIN = Number(process.env.SESSIONS_IDLE_MIN ?? 20);
/** A window younger than this whose claude isn't up yet is starting, not exited. */
export const START_GRACE_MS = 2 * 60_000;
export const TMP_CLEAN = 0.6, TMP_ALARM = 0.8, STALE_H = 12;
/** The harness's own test folders (test/helpers/harness.ts, mkdtemp in TMP): a run killed before its teardown leaves
 *  one behind; untouched this long, no run is using it. */
export const TEST_PREFIX = "ringmaster-test-", TEST_STALE_H = 2;

// ---- the registry ----

/** A pool member's slot (T103) has one entry, `slot: true`, kept while its window is open: `opened` when the window
 *  opened, `started`, `branch` and `task` for the task it was last given (sessions assign).
 *  `pidfile` (T271): a window with no systemd unit, found by the pid file its command wrote (see the top).
 *  `tmux` (T289): a hidden member's tmux session, in place of a window.
 *  @typedef {{ name: string, unit: string, tree: string, branch?: string, task?: string, started: number, flagged?: boolean, slot?: boolean, opened?: number, exited?: number, pidfile?: string, tmux?: { server: string, session: string } }} Entry */
/** @returns {Entry[]} */
export const entries = () => readJson(REGISTRY, { members: [] }).members ?? [];
const save = (members) => writeJson(REGISTRY, { ...readJson(REGISTRY, {}), members });

// ---- each member's last conversation (MP1) ----
// `last`: { <name>: { session, branch, task, at } }, written on every open, kept after the window closes. CONTINUE=1
// resumes that conversation by its id, never "the latest in the worktree": a pool member's worktree holds every task's
// conversations, and only the one for this task may carry on.

/** @typedef {{ session: string, branch: string, task: string, at: number }} Last */
/** @returns {Record<string, Last>} */
export const lastAll = () => readJson(REGISTRY, {}).last ?? {};
/** `extra`: what else the record carries ({ agent: "agy", model } for a member on Antigravity, T235). */
export function remember(name, session, branch, task, extra = {}) {
  const prev = lastAll()[name];
  // "-" keeps the brief only on the same branch: on another, the old brief isn't this work's (T86's `now` reads it)
  const t = task === "-" || !task ? (prev?.branch === branch ? prev?.task ?? "-" : "-") : task;
  const rec = { session, branch, task: t, at: Date.now(), ...extra };
  const reg = readJson(REGISTRY, {}), hist = reg.history ?? {};
  // each member's last few tasks' conversations, one per branch: a send-back resumes the one for its card's branch
  const mine = [...(hist[name] ?? []).filter(h => h.branch !== branch), rec].slice(-HISTORY);
  writeJson(REGISTRY, { members: [], ...reg, last: { ...lastAll(), [name]: rec }, history: { ...hist, [name]: mine } });
}
const HISTORY = 20;
/** The conversation recorded for a member's task on a branch (its latest there), or null. */
export function recordedFor(name, branch) {
  const reg = readJson(REGISTRY, {});
  const h = (reg.history?.[name] ?? []).findLast(x => x.branch === branch);
  if (h) return h;
  const l = reg.last?.[name];
  return l?.branch === branch ? l : null;
}
/**
 * A member's Claude started (T428, D-donefix 2): Claude Code's SessionStart hook (core/settings/team-settings.json)
 * records its conversation as `remember` does, so every start is recorded even when a later step of `ringmaster team`
 * fails, and a conversation resumed or begun by hand (claude --resume in the worktree, /clear) is the one CONTINUE=1 and
 * reply --back find. The member: its slot (RINGMASTER_SLOT), else the team folder its cwd is in; the branch: its
 * worktree's; the brief: the slot's running assignment's, else its registry entry's on that branch, else the one already
 * recorded there. A compaction keeps the conversation, so it records nothing. Returns the record written, or null.
 * @param {{ session_id?: string, source?: string, cwd?: string }} input
 */
export function started(input, env = process.env) {
  const sid = input?.session_id;
  if (!sid || input.source === "compact" || !TEAM) return null;
  const cwd = path.resolve(input.cwd || process.cwd());
  const name = env.RINGMASTER_SLOT || (cwd.startsWith(TEAM + "/") ? cwd.slice(TEAM.length + 1).split("/")[0] : "");
  if (!name || !/^[A-Za-z0-9][\w.-]*$/.test(name)) return null;
  const tree = `${TEAM}/${name}`;
  let branch = "";
  try { branch = execFileSync("git", ["-C", tree, "branch", "--show-current"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  if (!branch) return null;
  const run = readJson(slotAssignFile(name).replace(/\.json$/, ".run.json"), null);
  const entry = entries().find(e => e.name === name && e.branch === branch);
  const task = (run?.branch === branch && run.brief) || entry?.task || "-";
  // already recorded (team.sh's remember ran before the launch): write nothing, so this unlocked write can't race the
  // slot entry team.sh's assign is writing (T428 round 1)
  const had = recordedFor(name, branch);
  if (had?.session === sid) return had;
  remember(name, sid, branch, task);
  return recordedFor(name, branch);
}
/** A brief's name without its folder and .md: "MP1-member-pool". */
const briefName = (t) => path.basename(String(t)).replace(/\.md$/, "");
/** The conversation CONTINUE=1 resumes for a member on a branch and brief ("-": whichever it had): its latest on that
 *  branch (T428: never an older one on another branch that `last` still holds), as { session } or { why } when there is
 *  none or it belongs to another task. */
export function resumable(name, branch, task) {
  const l = recordedFor(name, branch);
  const other = lastAll()[name];
  if (!l?.session && other?.session && other.branch !== branch) return { why: `${name}'s last conversation was on ${other.branch} (${other.task}), and none is recorded on ${branch}: CONTINUE would carry another task's context. Open it fresh without CONTINUE, or RESUME=<session id> names one (claude --resume in its worktree lists them).` };
  if (!l?.session) return { why: `no conversation is recorded for ${name} (opened before MP1, or never): open it fresh without CONTINUE, or RESUME=<session id> names one (claude --resume in its worktree lists them)` };
  if (task !== "-" && l.task !== "-" && briefName(task) !== briefName(l.task)) return { why: `${name}'s last conversation was for ${l.task}, not ${task}: CONTINUE would carry another task's context. Open it fresh without CONTINUE.` };
  return { session: l.session };
}
/** Ours: opened in one of this project's team worktrees. */
export const ours = (name, tree) => Boolean(TEAM) && path.resolve(tree).startsWith(TEAM + "/");

export function add(e) {
  if (!ours(e.name, e.tree)) return false;
  save([...entries().filter(x => x.unit !== e.unit), { ...e, started: e.started ?? Date.now() }]);
  log({ event: "session-open", name: e.name, unit: e.unit, tree: e.tree });
  return true;
}
const drop = (unit) => save(entries().filter(x => x.unit !== unit));
/** Registers a member's slot window (T103): one entry per name, replacing an older slot's. */
export function addSlot(name, unit, tree, tmux = undefined) {
  if (!ours(name, tree)) return false;
  const now = Date.now();
  save([...entries().filter(x => x.name !== name), { name, unit, tree, slot: true, opened: now, started: now, ...(tmux ? { tmux } : {}) }]);
  log({ event: "slot-open", name, unit, tree });
  return true;
}
/** A slot whose loop runs but which the registry has lost (T428: a sweep that couldn't see the loop dropped it):
 *  registered again under the unit its loop runs in. Returns true when it registered one, false when one was there
 *  (or the tree isn't ours). */
export function ensureSlot(name, tree, tmux = undefined, unit = slotUnit(name)) {
  if (entries().some(x => x.name === name && x.slot)) return false;
  if (!addSlot(name, unit, tree, tmux)) return false;
  log({ event: "slot-reregistered", name, unit });
  return true;
}
/** A task given to a member's slot: its branch, brief and start (what reportedDone counts from). */
export function assignSlot(name, branch, task) {
  const e = entries().find(x => x.name === name && x.slot);
  if (!e) return false;
  save(entries().map(x => (x === e || (x.name === name && x.slot) ? { ...x, branch, task, started: Date.now(), flagged: false, exited: undefined } : x)));
  log({ event: "slot-task", name, branch, task });
  return true;
}
function log(entry) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}

// ---- looking at a session from outside ----

/** A process's ppid and start time, its name and its command line (core/proc.mjs). */
const stat = (pid) => proc.info(pid);
const comm = (pid) => proc.info(pid)?.comm ?? "";
const cmdline = (pid) => proc.info(pid)?.args ?? "";

/** Claude Code's live sessions (its <pid>.json whose process still runs, checked by start time against pid reuse). */
/** Whether a cwd is the tree or a folder in it (T428 round 1: a Claude in a worktree subfolder is that worktree's). */
export const inTree = (cwd, tree) => { if (!cwd || !tree) return false; const c = path.resolve(cwd), t = path.resolve(tree); return c === t || c.startsWith(t + "/"); };
export function liveSessions() {
  let files = [];
  try { files = fs.readdirSync(CLAUDE_SESSIONS).filter(f => /^\d+\.json$/.test(f)); } catch {}
  return files.map(f => readJson(`${CLAUDE_SESSIONS}/${f}`, null)).filter(s => s?.cwd && proc.sessionLive(s));
}

function systemctl(...a) {
  const r = spawnSync(process.env.SESSIONS_SYSTEMCTL || "systemctl", ["--user", ...a], { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}
/** A systemd unit's ActiveState: "active", "inactive"…, or null when systemctl can't be asked (none here, or a
 *  sandbox that can't reach the user's manager): the sweep then can't tell, and drops nothing on its word (T428). */
export function unitState(unit) {
  const r = spawnSync(process.env.SESSIONS_SYSTEMCTL || "systemctl", ["--user", "show", "-p", "ActiveState", "--value", unit], { encoding: "utf8" });
  if (r.error || r.status !== 0) return null;
  return (r.stdout ?? "").trim() || "inactive";
}
const ACTIVE = ["active", "activating", "reloading", "deactivating"];
/** A registered unit that systemd runs (a window's or a slot's scope), not a pid-file window's name or a slot with no
 *  unit of its own (slot-<name>). */
const systemdUnit = (e) => !e.pidfile && !/^slot-/.test(e.unit ?? "");
/**
 * Whether this process sees the machine's processes (T428): false in a sandbox with a process namespace of its own
 * (agy's, 2026-12-03: its sweep couldn't see the slot loops, called all five gone and dropped them). Asked of the
 * user's systemd manager: its own process, found from its cgroup, must be visible here. Off Linux (a Mac) it's taken
 * as seen; on Linux, no systemctl or one that fails (a sandbox that can't reach the manager) is blind, and so is a
 * PID namespace, where the manager's pid reads as 0.
 * SESSIONS_SEES ("0" / "1") answers for tests; processes faked through SESSIONS_PROBE are seen.
 */
export function seesProcesses({ run = spawnSync, cgroups = "/sys/fs/cgroup", info = (p) => proc.info(p) } = {}) {
  if (process.env.SESSIONS_SEES) return process.env.SESSIONS_SEES !== "0";
  if (process.env.SESSIONS_PROBE) return true;
  if (process.platform !== "linux") return true;
  const r = run(process.env.SESSIONS_SYSTEMCTL || "systemctl", ["--user", "show", "-p", "ControlGroup", "--value"], { encoding: "utf8" });
  // no systemctl on Linux: nothing to ask, so blind (T428 round 1): a sweep that can't tell drops nothing
  if (r.error?.code === "ENOENT") return false;
  const cg = r.status === 0 ? String(r.stdout ?? "").trim() : "";
  if (!cg) return false;
  let pids = [];
  try { pids = fs.readFileSync(`${cgroups}${cg}/init.scope/cgroup.procs`, "utf8").split("\n").filter(Boolean).map(Number); } catch { return false; }
  return pids.some(p => p > 0 && info(p));
}
function unitPids(unit) {
  const cg = systemctl("show", "-p", "ControlGroup", "--value", unit).out;
  if (!cg) return [];
  const pids = [];
  const walk = (d) => {
    try { pids.push(...fs.readFileSync(d + "/cgroup.procs", "utf8").split("\n").filter(Boolean).map(Number)); } catch {}
    try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(`${d}/${e.name}`); } catch {}
  };
  walk("/sys/fs/cgroup" + cg);
  return pids;
}
/** A pid-file window's process (T271): { pid, start } from the file its command wrote, or null (not written yet, gone). */
export function windowPid(file) {
  let t = ""; try { t = fs.readFileSync(file, "utf8").trim(); } catch { return null; }
  const [pid, start] = t.split(/\s+/);
  return /^\d+$/.test(pid ?? "") && start ? { pid: Number(pid), start } : null;
}
/** Every process under pid (not pid itself), from one look at the process table. */
function descendants(pid) {
  const map = ppids(), out = [];
  for (let q = [pid]; q.length;) { const p = q.shift(); for (const [c, pp] of map) if (pp === p) { out.push(c); q.push(c); } }
  return out;
}
const dirty = (tree) => { try { return treeGit(tree, ["status", "--porcelain"]).split("\n").filter(Boolean).length; } catch { return 0; } };

/**
 * What a registered session is doing now.
 * `unit`: the window is open (a slot's: its loop runs); `slot`: a slot (T103), whose window stays when its Claude exits;
 * `pending`: a slot's assignment its loop hasn't taken yet.
 * @typedef {{ unit: boolean, claude: number | null, status: string | null, since: number, waiting: boolean, shells: number, heavy: string | null, dirty: number, slot?: boolean, pending?: boolean }} Snap
 * @returns {Snap}
 */
export function probe(e) {
  const fake = process.env.SESSIONS_PROBE ? readJson(process.env.SESSIONS_PROBE, {})[e.name] : undefined;
  const base = { unit: false, claude: null, status: null, since: 0, waiting: false, shells: 0, heavy: null, dirty: 0 };
  if (process.env.SESSIONS_PROBE) return { ...base, ...(e.slot ? { slot: true } : {}), ...(fake ?? {}) };
  // a slot (T103): its window is open while its loop runs; its Claude is the task the loop is running now
  if (e.slot) {
    if (!slotLoop(e.name)) return { ...base, slot: true };
    const claude = slotClaude(e.name);
    if (!claude) return { ...base, slot: true, unit: true, pending: pending(e.name), dirty: dirty(e.tree) };
    return { ...look(e, claude, [claude, ...children(claude)]), slot: true };
  }
  let pids;
  if (e.pidfile) {
    // a pid-file window (T271): open while its command runs; before the file is written, starting for START_GRACE_MS
    const w = windowPid(e.pidfile);
    if (!w) return Date.now() - e.started < START_GRACE_MS ? { ...base, unit: true, dirty: dirty(e.tree) } : base;
    if (!proc.alive(w.pid, w.start)) return base;
    pids = [w.pid, ...descendants(w.pid)];
  } else {
    const active = ["active", "activating", "reloading"].includes(systemctl("show", "-p", "ActiveState", "--value", e.unit).out);
    if (!active) return base;
    pids = unitPids(e.unit);
  }
  const claude = pids.find(p => fs.existsSync(`${CLAUDE_SESSIONS}/${p}.json`)) ?? pids.find(p => comm(p) === "claude" && comm(stat(p)?.ppid) === "sh") ?? null;
  return look(e, claude, pids);
}
/** A process's children (a slot's Claude: its shells). */
const children = (pid) => proc.children(pid);
/** What a session's Claude (pid, or null) is doing, its unit's or slot's processes given. */
function look(e, claude, pids) {
  const s = claude ? readJson(`${CLAUDE_SESSIONS}/${claude}.json`, {}) : {};
  const hookDir = MACHINE.promptStates ?? "";
  let waiting = false;
  if (hookDir) try { waiting = fs.readdirSync(hookDir).some(f => { const h = readJson(`${hookDir}/${f}`, {}); return h.pid === claude && h.state === "waiting"; }); } catch {}
  const shells = claude ? pids.filter(p => stat(p)?.ppid === claude && cmdline(p).includes(".claude/shell-snapshots/")).length : 0;
  return { unit: true, claude, status: s.status ?? null, since: s.statusUpdatedAt ?? 0, waiting, shells, heavy: busyFor(e.name, busyLabels()), dirty: dirty(e.tree) };
}

/** Why the session can't be closed without --force right now, or "" if it is idle. */
export function busy(s) {
  if (!s.unit || !s.claude) return "";
  if (s.waiting) return "at a permission prompt";
  if (s.status !== "idle") return s.status ? "busy" : "starting (no status yet)";
  if (s.shells) return `running ${s.shells === 1 ? "a shell" : s.shells + " shells"}`;
  if (s.heavy) return `holding a busy lock (${s.heavy})`;
  return "";
}
/**
 * A slot's Claude whose task is over by main's reckoning (T152): idle (no turn, prompt, shell or busy lock), its
 * worktree clean, and the branch it was given merged into main with a commit of its own made since the task started (a
 * fresh branch with nothing on it yet, even fast-forwarded to a newer main, is main's own tip: not merged work). The
 * branch, or "".
 */
export function mergedIdle(e, s) {
  if (!e.slot || !s.claude || busy(s) || s.dirty || !e.branch || e.branch === "main") return "";
  const git = (...a) => execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    if (Number(git("log", "-1", "--format=%ct", e.branch, "--").trim()) * 1000 < e.started) return "";
    git("merge-base", "--is-ancestor", e.branch, "main");
    // a commit of the branch's own: a tip on main's first-parent chain is main's commit (a fresh branch fast-forwarded
    // or rebased onto a newer main), not merged work; ringmaster merge is --no-ff, so merged work is a second parent
    const tip = git("rev-parse", e.branch).trim();
    if (git("rev-list", "--first-parent", "main").split("\n").includes(tip)) return "";
    return e.branch;
  } catch { return ""; }
}
/** One line for a person: "idle 12 min", "busy", "claude exited"… */
export function describe(s, now = Date.now()) {
  if (!s.unit) return "closed";
  if (!s.claude) return s.slot ? (s.pending ? "starting a task" : "free") : "claude exited";
  return busy(s) || `idle ${Math.round((now - s.since) / 60000)} min`;
}

// ---- what a member's Claude started (T117) ----
// A Bash-tool shell is a child of the Claude running a .claude/shell-snapshots/ script; everything under it is what the
// member started. Claude's own processes (MCP servers and the like) don't run one, and are never touched.

/** pid -> ppid for every process now. */
const ppids = () => proc.ppids();
/** A pid and its ancestors up to init. */
export function ancestors(pid = process.pid) {
  const out = [];
  for (let p = pid; p > 1 && out.length < 64; p = stat(p)?.ppid ?? 0) out.push(p);
  return out;
}
/** The Claude a process runs under (its nearest ancestor that is a Claude, core/proc.mjs isClaude), or null. */
export const claudeAbove = (pid = process.pid) => ancestors(pid).find((p) => proc.isClaude(p)) ?? null;
/** What a Bash-tool shell runs: the command inside its `eval '…'`, else its whole command line. */
export function shellCommand(pid) {
  const c = cmdline(pid).trim();
  const m = [...c.matchAll(/\beval '((?:[^']|'\\'')*)'/g)].at(-1);
  return (m ? m[1].replace(/'\\''/g, "'") : c).trim();
}
/** A Claude's Bash-tool shells: [{ pid, start, cmd, tree: [descendant pids] }], leaving out any shell in `keep` (the
 *  caller's own ancestors: report.sh runs in one). Nothing when `claude` isn't a process named claude. */
export function shellsOf(claude, keep = []) {
  if (!claude || !proc.isClaude(claude)) return [];
  const map = ppids(), kids = (p) => [...map].filter(([, pp]) => pp === p).map(([c]) => c);
  return kids(claude).filter((p) => !keep.includes(p) && cmdline(p).includes(".claude/shell-snapshots/")).map((pid) => {
    const tree = [];
    for (let q = kids(pid); q.length;) { const p = q.shift(); tree.push(p); q.push(...kids(p)); }
    return { pid, start: stat(pid)?.start ?? null, cmd: shellCommand(pid), tree };
  });
}
/** Seconds since a process started. */
const ageS = (pid) => proc.ageS(pid);

/**
 * Stops what a member's Claude started (T117): its Bash-tool shells and everything under them, never the Claude itself
 * nor the shell this runs in. TERM to each, KILL to what is still there after 3 s (checked by start time against pid
 * reuse). Each shell stopped is one `leftover-stop` line in STATE/agents.jsonl. Returns the shells stopped.
 */
export function stopShells(name, claude, why, keep = ancestors()) {
  const shells = shellsOf(claude, keep);
  if (!shells.length) return [];
  const all = shells.flatMap((s) => [...s.tree.reverse(), s.pid]).map((pid) => ({ pid, start: stat(pid)?.start }));
  const same = (x) => x.start && stat(x.pid)?.start === x.start;
  for (const x of all) { try { process.kill(x.pid, "SIGTERM"); } catch {} }
  for (let i = 0; i < 30 && all.some(same); i++) sleepMs(100);
  for (const x of all) if (same(x)) { try { process.kill(x.pid, "SIGKILL"); } catch {} }
  for (const s of shells) log({ event: "leftover-stop", name, claude, pid: s.pid, children: s.tree.length, cmd: s.cmd.slice(0, 200), why });
  return shells;
}

/** A member's shell waiting this long is an alarm (T117). */
export const SHELL_MAX_MIN = 60;
/** A Claude's shells running over SHELL_MAX_MIN that aren't a `ringmaster heavy` job (which has its own alarms):
 *  [{ pid, start, cmd, mins }], oldest first. */
export function longShells(claude) {
  const heavy = (p) => /\bringmaster\s+heavy\b|\/heavy\.mjs\b/.test(cmdline(p));
  return shellsOf(claude).map((s) => ({ ...s, mins: Math.floor(ageS(s.pid) / 60) }))
    .filter((s) => s.mins >= SHELL_MAX_MIN && !heavy(s.pid) && !s.tree.some(heavy))
    .sort((a, b) => b.mins - a.mins);
}
const SHELL_FLAGS = STATE + "/shell-alarms.json";
/**
 * The 1-hour alarm (T117): one line under the member's card (its inbox, as the idle rule's flag) for shells that have
 * waited over an hour and weren't named before: "harness: eng8: a shell has been waiting 70 min (until grep … t87-run.log)".
 * Each shell is named once (by pid and start time, in STATE/shell-alarms.json). Returns the line, or "".
 */
export function flagShells(name, shells, { now = Date.now(), dry = false } = {}) {
  const seen = readJson(SHELL_FLAGS, {});
  const fresh = shells.filter((s) => !seen[`${s.pid}:${s.start}`]);
  if (!fresh.length) return "";
  const [s] = fresh, cmd = s.cmd.length > 80 ? s.cmd.slice(0, 79) + "…" : s.cmd;
  const text = `harness: ${name}: a shell has been waiting ${s.mins} min (${cmd})${fresh.length > 1 ? `, and ${fresh.length - 1} more` : ""}`;
  if (dry) return text;
  fs.mkdirSync(INBOX, { recursive: true });
  fs.appendFileSync(`${INBOX}/${name}.jsonl`, JSON.stringify({ at: new Date(now).toISOString(), kind: "progress", text }) + "\n");
  // only live shells stay in the file
  const keep = Object.fromEntries(Object.entries(seen).filter(([k]) => { const [p, st] = k.split(":"); return stat(p)?.start === st; }));
  for (const f of fresh) keep[`${f.pid}:${f.start}`] = now;
  fs.mkdirSync(STATE, { recursive: true });
  writeJson(SHELL_FLAGS, keep);
  return text;
}

// ---- opening: no duplicates ----

/** What already runs in a worktree: the registered unit for the name, and Claude sessions the registry didn't start. */
export function openIn(name, tree) {
  // a slot's window being open is no session: only its running (or about to run) task is
  const reg = entries().filter(e => e.name === name && path.resolve(e.tree) === path.resolve(tree)).map(e => ({ e, s: probe(e) })).filter(x => x.s.unit && (!x.e.slot || x.s.claude || x.s.pending));
  const known = new Set(reg.map(x => x.s.claude));
  const other = liveSessions().filter(s => inTree(s.cwd, tree) && !known.has(s.pid));
  return { reg, other };
}

// ---- closing ----

function stop(e) {
  if (e.pidfile) { stopWindow(e.pidfile); try { fs.rmSync(e.pidfile); } catch {} }
  else systemctl("stop", e.unit);
  // a hidden member's session ends with its command; this makes sure (T289)
  if (e.tmux) spawnSync(process.env.OPEN_WINDOW_TMUX || "tmux", ["-L", e.tmux.server, "kill-session", "-t", "=" + e.tmux.session], { stdio: "ignore" });
  drop(e.unit);
}
/**
 * Closes a pid-file window (T271): TERM to its process group (the window's command leads one: a terminal starts it in a
 * session of its own) and to every process under it (one that left the group), then after 3 s at most KILL to the
 * group (always, once the TERM went out: a member that ignores TERM and isn't under the leader, one forked off after
 * the look at the process table or reparented away, survives a leader that dies on TERM otherwise) and to whichever
 * of the others still runs, by start time. Nothing when the file's process is gone or is another that took its pid.
 * Returns the pids signalled.
 */
export function stopWindow(file) {
  const w = windowPid(file);
  if (!w || !proc.alive(w.pid, w.start)) return [];
  const all = [w, ...descendants(w.pid).map((pid) => ({ pid, start: proc.start(pid) }))];
  const same = (x) => x.start && proc.alive(x.pid, x.start);
  // the group's id is the leader's pid: no new process takes that pid while the group has a member, so the group
  // signalled is the window's, even after its leader has gone
  const group = (sig) => { try { process.kill(-w.pid, sig); return true; } catch { return false; } };
  const each = (sig) => { for (const x of all) if (same(x)) try { process.kill(x.pid, sig); } catch {} };
  group("SIGTERM"); each("SIGTERM");
  for (let i = 0; i < 30 && (all.some(same) || group(0)); i++) sleepMs(100);
  group("SIGKILL"); each("SIGKILL");
  return all.map((x) => x.pid);
}
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Ends a slot's Claude: SIGTERM, then waits up to 3 s for it to go (so the next assignment finds the slot free);
 *  forced, SIGKILL if it is still there. SESSIONS_KILL, for tests: the program run as `<it> -<SIGNAL> <pid>`, no wait.
 *  The window and its loop stay. */
export function endClaude(pid, force, recorded = null) {
  // the process recorded at launch (its start time, from the slot's pid file) throughout, never another that took its
  // pid since; a file from before start times were recorded falls back to the start time now
  const start = recorded ?? proc.start(pid), same = () => start !== null && proc.start(pid) === String(start);
  if (process.env.SESSIONS_KILL) { if (recorded === null || same()) spawnSync(process.env.SESSIONS_KILL, ["-TERM", String(pid)]); return; }
  if (!same()) return;
  try { process.kill(pid, "SIGTERM"); } catch { return; }
  for (let i = 0; i < 30 && same(); i++) sleepMs(100);
  if (force && same()) try { process.kill(pid, "SIGKILL"); } catch {}
}
/** Closes a member's window. Refuses (returns why) while it is busy or has uncommitted work, unless forced. */
export function close(name, { force = false, why = "closed by hand" } = {}) {
  const mine = entries().filter(e => e.name === name);
  if (!mine.length) return { ok: false, msg: `${name} isn't in the registry: ringmaster team didn't open it, or it is closed already. Not touching it.` };
  const msgs = [];
  for (const e of mine) {
    const s = probe(e);
    // a unit that reads closed from a sandbox that can't see the machine's processes may be running (T428 round 1)
    if (!s.unit && !seesProcesses()) { msgs.push(`${e.unit} reads closed, but this process can't see the machine's processes: left in the registry`); continue; }
    if (!s.unit) { drop(e.unit); if (e.pidfile) try { fs.rmSync(e.pidfile); } catch {} msgs.push(`${e.unit} was already closed`); continue; }
    const b = busy(s) || (s.dirty ? `keeping ${s.dirty} uncommitted file${s.dirty === 1 ? "" : "s"} in ${e.tree}` : "");
    // a slot (T103): its Claude ends, its window stays and reads free
    if (e.slot) {
      if (!s.claude) {
        if (force && pending(e.name)) { try { fs.rmSync(slotAssignFile(e.name)); } catch {} msgs.push(`dropped ${name}'s waiting assignment`); }
        else msgs.push(`${name}'s slot is free: no Claude to end`);
        continue;
      }
      if (b && !force) return { ok: false, msg: `${name} is ${b}: its Claude not ended (--force ends it anyway).` };
      const rec = slotPid(e.name);
      stopShells(name, s.claude, why);
      endClaude(s.claude, force, rec?.pid === s.claude ? rec.start : null);
      log({ event: "slot-end", name, unit: e.unit, tree: e.tree, pid: s.claude, why: force && b ? `${why}, forced while ${b}` : why });
      msgs.push(`ended ${name}'s Claude (pid ${s.claude}); its window stays, free`);
      continue;
    }
    if (b && !force) return { ok: false, msg: `${name} is ${b}: not closed (--force closes it anyway).` };
    if (s.claude) stopShells(name, s.claude, why);
    stop(e);
    log({ event: "session-close", name, unit: e.unit, tree: e.tree, why: force && b ? `${why}, forced while ${b}` : why });
    msgs.push(`closed ${name} (${e.unit})`);
  }
  // T882: what it leaves in /tmp
  const since = Math.min(...mine.map(e => e.started));
  noteLoose(name, { since });
  const s = dropScratch(name, { why, since });
  if (s?.gone) msgs.push(`removed ${s.gone} (${Math.round(s.bytes / 1e6)} MB)`);
  return { ok: true, msg: msgs.join("; ") };
}

// ---- the idle rule ----

/** The current assignment has an outstanding handoff since the window opened. */
export function reportedDone(name, since = 0) {
  let lines;
  try { lines = fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n"); } catch { return false; }
  const box = [];
  for (const raw of lines) {
    if (!raw) continue;
    try { box.push(JSON.parse(raw)); } catch { continue; }
  }
  return Date.parse(handoffs(box).finished?.at ?? "") >= since;
}
export const boardNow = (board, name) => (board.people ?? []).find(p => (p.who ?? "").split(" ")[0].toLowerCase() === name.toLowerCase())?.now;

/**
 * What the idle rule does with one registered session: { act: "gone" | "close" | "flag" | "keep" | "note", why }.
 * @param {Entry} e
 * @param {Snap} s
 * @param {{ now?: number, board?: { people?: { who?: string, now?: string }[] }, done?: boolean, idleMin?: number }} [o]
 */
export function decide(e, s, { now = Date.now(), board = { people: [] }, done = false, idleMin = IDLE_MIN } = {}) {
  if (!s.unit) return { act: "gone", why: "its window was closed" };
  // a slot's window is never closed here (T103): its Claude exits at done by itself; one that exited without done is
  // noted once, and the slot is free
  if (e.slot) {
    if (s.claude) return { act: "keep", why: busy(s) || "working" };
    if (s.pending || now - e.started < START_GRACE_MS) return { act: "keep", why: "starting a task" };
    if (done || !e.task || e.exited) return { act: "keep", why: "free" };
    return { act: "note", why: "its Claude exited without reporting done: the slot is free" };
  }
  if (!s.claude) return now - e.started < START_GRACE_MS ? { act: "keep", why: "starting" } : { act: "close", why: "its Claude had exited" };
  const b = busy(s);
  if (b) return { act: "keep", why: b };
  const task = boardNow(board, e.name);
  if (!done && task) return { act: "keep", why: `has a task (${task})` };
  const idle = (now - s.since) / 60000;
  if (idle < idleMin) return { act: "keep", why: `idle ${Math.round(idle)} min` };
  const finished = done ? "reported done" : "no task on the board";
  if (s.dirty) return { act: "flag", why: `${finished} and idle ${Math.round(idle)} min, but ${s.dirty} uncommitted file${s.dirty === 1 ? "" : "s"} in its worktree: left open` };
  return { act: "close", why: `${finished}, idle ${Math.round(idle)} min` };
}

/** The idle rule over the registry, once (the watchdog's tick). Returns what it did. */
export function sweep({ now = Date.now(), dry = false, sees = seesProcesses } = {}) {
  const board = readJson(BOARD, { people: [] });
  const out = [];
  // T428: a sweep that can't see the machine's processes (a sandbox) reads every session as gone: it touches nothing
  if (!sees()) {
    return entries().filter(e => ours(e.name, e.tree)).map(e => ({ name: e.name, act: "keep", why: "this sweep can't see the machine's processes (a sandbox?): nothing swept" }));
  }
  for (const e of entries()) {
    if (!ours(e.name, e.tree)) continue;
    const s = probe(e);
    let d = decide(e, s, { now, board, done: reportedDone(e.name, e.started) });
    // T428: gone only on systemd's word when it runs the unit: a scope still active (its loop unseen from here), or
    // systemctl that can't answer, keeps the entry
    if (d.act === "gone" && systemdUnit(e)) {
      const st = unitState(e.unit);
      if (st === null || ACTIVE.includes(st)) d = { act: "keep", why: st === null ? `its unit ${e.unit} can't be asked from here: kept` : `its unit ${e.unit} is still ${st}: kept` };
    }
    out.push({ name: e.name, ...d });
    if (dry || d.act === "keep") continue;
    if (d.act === "gone") { drop(e.unit); if (e.pidfile) try { fs.rmSync(e.pidfile); } catch {} log({ event: "session-gone", name: e.name, unit: e.unit }); continue; }
    if (d.act === "note") {
      log({ event: "slot-exit-undone", name: e.name, unit: e.unit, task: e.task, why: d.why });
      save(entries().map(x => x.unit === e.unit ? { ...x, exited: now } : x));
      continue;
    }
    if (d.act === "flag") {
      if (e.flagged) continue;
      // one line under the member's card on the board (its inbox), not the designer's queue
      fs.mkdirSync(INBOX, { recursive: true });
      fs.appendFileSync(`${INBOX}/${e.name}.jsonl`, JSON.stringify({ at: new Date(now).toISOString(), kind: "progress", text: `harness: ${d.why}` }) + "\n");
      save(entries().map(x => x.unit === e.unit ? { ...x, flagged: true } : x));
      continue;
    }
    if (s.claude) stopShells(e.name, s.claude, d.why);
    stop(e);
    log({ event: "session-close", name: e.name, unit: e.unit, tree: e.tree, why: d.why });
    noteLoose(e.name, { since: e.started, now });
  }
  // T882: the scratch folders and loose /tmp files whose card is merged or closed by now
  try { tidyScratch({ now, dry }); } catch (e) { console.error("sessions: the scratch tidy-up failed:", e); }
  return out;
}

// ---- /tmp ----

/** The user's /tmp quota: { used, limit } in bytes (quotactl on the tmpfs; `df` shows the whole tmpfs, not the quota). */
export function tmpUsage(platform = process.platform) {
  if (process.env.RINGMASTER_TMP_USAGE) { const [used, limit] = process.env.RINGMASTER_TMP_USAGE.split(",").map(Number); return { used, limit }; }
  // 443 is quotactl_fd on Linux x86_64 only (T270): elsewhere there's no per-user /tmp quota to read, and the clean-up
  // skips when there is none
  if (platform !== "linux") return null;
  const py = "import ctypes,os,sys\nlibc=ctypes.CDLL(None,use_errno=True)\nfd=os.open(sys.argv[1],os.O_RDONLY)\nb=(ctypes.c_uint64*9)()\n" +
    "r=libc.syscall(443,fd,ctypes.c_uint(0x800007<<8),os.getuid(),b)\nprint(-1 if r else b[0]*1024, -1 if r else b[2])";
  try {
    const [limit, used] = execFileSync("python3", ["-I", "-c", py, TMP], { encoding: "utf8" }).trim().split(" ").map(Number);
    return limit > 0 ? { used, limit } : null;
  } catch { return null; }
}
/** Claude Code's scratch folder name for a working directory. */
export const tmpName = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, "-");
/** The project's tools' scratch, by name (config `tmpScratch`): in TMP itself, and in CLAUDE_TMP. Anything not matched
 *  is left alone. */
export const toolPatterns = () => {
  const t = CONFIG.tmpScratch ?? {};
  return { tmp: (t.tmp ?? []).map(r => new RegExp(r)), claude: (t.claude ?? []).map(r => new RegExp(r)) };
};
/** A folder holding a copy of this repo (a review or release copy): it carries this project's .ringmaster/config.json. */
const repoCopy = (p) => readJson(`${p}/.ringmaster/config.json`, null)?.name === CONFIG.name && Boolean(CONFIG.name);
/** Folders a running process is in (its cwd, or under it): never deleted. */
export function busyDirs() {
  return [...proc.cwds().values()];
}
/** Newest mtime under a path (not following links, skipping node_modules); a tree too big to walk counts as fresh. */
function newest(p, now) {
  let best = 0, n = 0;
  const walk = (q) => {
    if (++n > 50_000) { best = now; return; }
    let st; try { st = fs.lstatSync(q); } catch { return; }
    best = Math.max(best, st.mtimeMs);
    if (!st.isDirectory() || best >= now) return;
    let names = []; try { names = fs.readdirSync(q); } catch {}
    for (const x of names) if (x !== "node_modules") walk(`${q}/${x}`);
  };
  walk(p);
  return best;
}
const size = (p) => { try { return Number(execFileSync("du", ["-sb", p], { encoding: "utf8" }).split("\t")[0]); } catch { return 0; } };
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

/** A member this project's registry has started at some time (its log has an open or a close). */
function known(name) {
  let lines = [];
  try { lines = fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean); } catch {}
  return lines.some(l => { try { const j = JSON.parse(l); return j.name === name && /^session-/.test(j.event ?? ""); } catch { return false; } });
}

/** Claude Code's edit snapshots (T220): Claude Code's bashEditDiff keeps a private git dir per session and working
 *  directory at CLAUDE_TMP/bash-edit-diff/<Bun.hash(session id)>-<Bun.hash(cwd) or of "sentinels">-<8 random bytes, hex>,
 *  holds its path in memory only, and removes it when it exits cleanly; a Claude that is killed leaves it, and no later
 *  session opens it (each makes its own, with a random part). One goes when untouched for STALE_H hours and its session
 *  isn't live; the session ids are hashed with Bun.hash (Claude Code runs on Bun), so without `bun` none goes while
 *  any session is live. */
export const EDIT_DIFF = "bash-edit-diff";
const editDiffName = /^\d+-\d+-[0-9a-f]{16}$/;
/** Bun.hash of each string, as Claude Code names its folders, or null without bun (SESSIONS_BUN for tests). */
export function bunHashes(strings) {
  const r = spawnSync(process.env.SESSIONS_BUN || "bun", ["-e", "for (const s of process.argv.slice(1)) console.log(Bun.hash(s).toString())", ...strings], { encoding: "utf8", timeout: 10_000 });
  const out = r.status === 0 ? r.stdout.trim().split("\n").filter(Boolean) : [];
  return out.length === strings.length ? out : null;
}

/** What the clean-up may delete now: [{ path, why }]. */
export function tmpPlan(now = Date.now()) {
  const live = liveSessions();
  const liveFolders = new Set(live.map(s => tmpName(s.cwd)));
  const reg = entries();
  // a free slot's member counts as closed: its last task's scratch can go
  const open = new Set(reg.filter(e => !e.slot || slotClaude(e.name)).map(e => e.name));
  const memberPrefix = tmpName(TEAM) + "-";
  const stale = (p, h = STALE_H) => now - newest(p, now) >= h * 3600_000;
  const inUse = busyDirs();
  const used = (p) => inUse.some(d => d === p || d.startsWith(p + "/"));
  const pat = toolPatterns();
  const plan = [];
  for (const f of ls(CLAUDE_TMP)) {
    const p = `${CLAUDE_TMP}/${f}`;
    if (liveFolders.has(f) || used(p)) continue;
    if (f.startsWith(memberPrefix)) {
      // a member's Claude scratch goes once its window is closed: only a member this project's registry has known
      const name = f.slice(memberPrefix.length);
      if (!open.has(name) && known(name)) plan.push({ path: p, why: `closed member ${name}` });
      continue;
    }
    if ((pat.claude.some(r => r.test(f)) || repoCopy(p)) && stale(p)) plan.push({ path: p, why: "tool scratch" });
  }
  const snaps = ls(`${CLAUDE_TMP}/${EDIT_DIFF}`).filter(f => editDiffName.test(f));
  const ids = live.map(s => s.sessionId);
  // without bun, or with a live session whose id isn't known, a live session's folder can't be told apart: none goes
  const liveHashes = snaps.length && ids.every(Boolean) && (ids.length ? bunHashes(ids) : []);
  if (liveHashes) for (const f of snaps) {
    const p = `${CLAUDE_TMP}/${EDIT_DIFF}/${f}`;
    if (!liveHashes.includes(f.split("-")[0]) && !used(p) && stale(p)) plan.push({ path: p, why: "Claude Code's edit snapshots (ended session)" });
  }
  for (const f of ls(TMP)) {
    const p = `${TMP}/${f}`;
    if (used(p)) continue;
    if (f.startsWith(TEST_PREFIX)) { if (stale(p, TEST_STALE_H)) plan.push({ path: p, why: "test leftovers" }); continue; }
    if (pat.tmp.some(r => r.test(f)) && stale(p)) plan.push({ path: p, why: "tool scratch" });
  }
  const needed = boardNeeds(); // T882: captures of a card in Review stay, however old
  for (const f of ls(SCRATCH)) if (!used(`${SCRATCH}/${f}`) && stale(`${SCRATCH}/${f}`) && !needed(f)) plan.push({ path: `${SCRATCH}/${f}`, why: "tool scratch" });
  return plan;
}

/** Bytes of each entry in a folder, in one `du` (0 for an entry it can't read). */
function sizes(d) {
  const out = new Map(), names = ls(d);
  if (!names.length) return out; // du with no paths would measure the cwd
  const r = spawnSync("du", ["-sb", "--", ...names.map(f => `${d}/${f}`)], { encoding: "utf8", maxBuffer: 64 << 20 });
  for (const l of (r.stdout ?? "").split("\n")) { const i = l.indexOf("\t"); if (i > 0) out.set(l.slice(i + 1), Number(l.slice(0, i))); }
  return out;
}
/** Whose a folder in /tmp is, and whether it is ours (the harness's or this project's): { whose, ours }. */
export function whose(p) {
  const name = path.basename(p), parent = path.dirname(p);
  const memberPrefix = tmpName(TEAM) + "-", pat = toolPatterns();
  if (parent === SCRATCH) return { whose: `member ${name}'s scratch: goes when its card is merged or closed, else when untouched ${STALE_H} h and not in Review`, ours: true };
  if (parent === `${TMP}/ringmaster`) return { whose: `the harness's scratch for project ${name}: that project's sweep clears it`, ours: false };
  if (name.startsWith(TEST_PREFIX)) return { whose: `tests: ringmaster's test runs, cleared when untouched ${TEST_STALE_H} h`, ours: true };
  if (parent === CLAUDE_TMP) {
    if (name.startsWith(memberPrefix)) return { whose: `member ${name.slice(memberPrefix.length)}'s Claude Code folder: cleared when its window closes`, ours: true };
    if (name === EDIT_DIFF) return { whose: `Claude Code: live sessions' edit snapshots, freed as each session ends (restarting a long-running one frees its own)`, ours: false };
    if (pat.claude.some(r => r.test(name)) || repoCopy(p)) return { whose: `this project's tool scratch: cleared when untouched ${STALE_H} h`, ours: true };
    if (name.startsWith("-")) return { whose: "Claude Code: a session's scratch, named for its working folder", ours: false };
    return { whose: "Claude Code: files a session wrote there", ours: false };
  }
  if (pat.tmp.some(r => r.test(name))) return { whose: `this project's tool scratch: cleared when untouched ${STALE_H} h`, ours: true };
  const known = { ".pnpm-store": "pnpm: its package store, a machine setting", "node-compile-cache": "node: its compile cache, a machine setting", jest_rs: "jest: its cache" };
  if (known[name]) return { whose: known[name], ours: false };
  return { whose: "unknown", ours: false };
}
/** The largest holders in /tmp, largest first: [{ path, bytes, whose, ours }]. The harness's own folders are split by
 *  project and member, Claude Code's by entry. */
export function holders() {
  const all = new Map([...sizes(TMP), ...sizes(CLAUDE_TMP), ...sizes(`${TMP}/ringmaster`), ...sizes(SCRATCH)]);
  for (const d of [CLAUDE_TMP, `${TMP}/ringmaster`, SCRATCH]) all.delete(d); // shown entry by entry instead
  return [...all].map(([p, bytes]) => ({ path: p, bytes, ...whose(p) })).sort((a, b) => b.bytes - a.bytes);
}

/**
 * The /tmp clean-up, once: { used, limit, over, gone: [{ path, why, bytes }], freed, after, run }, or null when the quota
 * can't be read. `over` is whether usage passed TMP_CLEAN; `run` is the PM's alarm (T1096) while /tmp stays over TMP_ALARM.
 * With `dry`, nothing is deleted and `gone` is the plan, shown whatever the usage.
 */
export function tmpClean({ now = Date.now(), dry = false } = {}) {
  const u = tmpUsage();
  if (!u) return null;
  const over = u.used >= u.limit * TMP_CLEAN;
  const res = { used: u.used, limit: u.limit, over, gone: [], freed: 0, after: u.used, run: null };
  if (!over && !dry) return res;
  for (const { path: p, why } of tmpPlan(now)) {
    const b = size(p);
    if (!dry) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { continue; } }
    res.freed += b; res.gone.push({ path: p, why, bytes: b });
  }
  if (res.gone.length && !dry) log({ event: "tmp-clean", used: u.used, limit: u.limit, freed: res.freed, gone: res.gone });
  res.after = dry ? u.used - res.freed : Math.min(tmpUsage()?.used ?? u.used, u.used - res.freed);
  if (!over || res.after < u.limit * TMP_ALARM) return res;
  const gb = (b) => (b / 1e9).toFixed(1) + " GB";
  const held = holders().slice(0, 10);
  const line = (h) => `${h.path} ${gb(h.bytes)} (${h.whose})`;
  const ours = held.filter(h => h.ours), theirs = held.filter(h => !h.ours);
  const level = Math.round(res.after / u.limit * 100);
  res.run = {
    id: "W-tmp",
    title: `/tmp is ${level}% full: clear some space`,
    // its key (queue-lib runKey, T887): its level, not its title, which changes with every point
    snooze: "/tmp is filling up", level,
    what: `Your /tmp quota is ${gb(u.limit)}; ${gb(res.after)} is used. When it fills, every session's commands fail. ` +
      `The harness cleared ${gb(res.freed)} of its own just now. ` +
      `Ours, kept (in use or touched lately; the harness clears it when it can): ${ours.length ? ours.map(line).join("; ") : "nothing large"}. ` +
      `Not ours, the harness leaves it: ${theirs.length ? theirs.map(line).join("; ") : "nothing large"}.`,
    commands: [],
    auto: "watchdog",
  };
  return res;
}

// ---- command line ----

if (isMain(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2);
  const usage = () => { console.error("usage: ringmaster sessions list | check <name> <worktree> | add <name> <unit> <worktree> <branch> <task> [--pid-file <file>] [--tmux <server> <session>] | slot <name> <unit> <worktree> [--tmux <server> <session>] | ensure-slot <name> <worktree> [--tmux <server> <session>] | started (a SessionStart hook's input on stdin) | assign <name> <branch> <task> | remember <name> <session> <branch> <task> | resume <name> <branch> [<task>] | close <name> [--force] | shells <name> [--why <why>] [--claude <pid>] | sweep [--dry]"); process.exit(2); };
  // the SessionStart hook (T428) never stops a session: outside a project it records nothing
  if (cmd && cmd !== "started") needProject();
  // --tmux <server> <session> (T289): a hidden member's session
  const ti = a.indexOf("--tmux"), tmux = ti >= 0 ? { server: a[ti + 1], session: a[ti + 2] } : undefined;
  if (tmux && (!tmux.server || !tmux.session)) usage();
  if (ti >= 0) a.splice(ti, 3);
  if (cmd === "list") {
    // the handle: a systemd unit's name, or a pid-file window's pid (T271)
    const handle = (e) => { if (!e.pidfile) return e.unit; const w = windowPid(e.pidfile); return `${e.unit} (pid ${w ? w.pid : "not yet"})`; };
    for (const e of entries()) console.log(`${e.name}\t${handle(e)}${e.tmux ? ` (tmux -L ${e.tmux.server} attach -t ${e.tmux.session})` : ""}\t${e.tree}\t${describe(probe(e))}`);
  } else if (cmd === "check") {
    const [name, tree] = a; if (!tree) usage();
    const open = openIn(name, tree), other = open.other;
    // a slot's idle Claude whose branch is merged (T152) is ended as close would, and the new task goes on
    const reg = open.reg.filter(x => {
      const b = mergedIdle(x.e, x.s);
      if (!b) return true;
      const c = close(name, { why: `idle, ${b} merged into main; ringmaster team took the slot` });
      if (!c.ok) return true;
      console.error(`ringmaster team: ended ${name}'s idle Claude: ${x.e.task ?? "its task"} on ${b} is merged into main`);
      return false;
    });
    const lines = [
      ...reg.map(x => x.e.slot
        ? `${name}'s slot is already running a task in ${tree} (${x.e.task ?? "?"} on ${x.e.branch ?? "?"}): ${describe(x.s)}. REPLACE=1 ends it first; ringmaster close ${name} ends it.`
        : `${name} is already open in ${tree}: unit ${x.e.unit}, ${describe(x.s)}. REPLACE=1 closes it first; ringmaster close ${name} closes it.`),
      ...other.map(s => `a Claude session the registry didn't start (${s.name ?? "unnamed"}, pid ${s.pid}, ${s.status ?? "?"}) is running in ${tree}: close its window by hand.`),
    ];
    if (lines.length) { console.error("ringmaster team: " + lines.join("\nringmaster team: ")); process.exit(3); }
  } else if (cmd === "add") {
    const [name, unit, tree, branch, task] = a; if (!tree) usage();
    const pi = a.indexOf("--pid-file"), pidfile = pi >= 0 ? a[pi + 1] : undefined;
    if (pi >= 0 && !pidfile) usage();
    if (!add({ name, unit, tree, branch, task, started: Date.now(), ...(pidfile ? { pidfile: path.resolve(pidfile) } : {}), ...(tmux ? { tmux } : {}) })) console.error(`sessions: ${name} in ${tree} isn't in this project's team folder: not registered`);
  } else if (cmd === "slot") {
    const [name, unit, tree] = a; if (!tree) usage();
    if (!addSlot(name, unit, tree, tmux)) console.error(`sessions: ${name} in ${tree} isn't in this project's team folder: not registered`);
  } else if (cmd === "ensure-slot") {
    const [name, tree] = a; if (!tree) usage();
    if (ensureSlot(name, tree, tmux)) console.error(`sessions: ${name}'s slot runs but wasn't in the registry: registered again`);
  } else if (cmd === "started") {
    // Claude Code's SessionStart hook in a member's session (T428, core/settings/team-settings.json): never fails it
    try { started(JSON.parse(fs.readFileSync(0, "utf8") || "{}")); } catch {}
  } else if (cmd === "assign") {
    const [name, branch, task] = a; if (!task) usage();
    if (!assignSlot(name, branch, task)) { console.error(`sessions: ${name} has no slot in the registry`); process.exit(1); }
  } else if (cmd === "remember") {
    const [name, session, branch, task] = a; if (!branch) usage();
    remember(name, session, branch, task);
  } else if (cmd === "resume") {
    const [name, branch, task = "-"] = a; if (!branch) usage();
    const r = resumable(name, branch, task);
    if (!r.session) { console.error("ringmaster team: " + r.why); process.exit(1); }
    console.log(r.session);
  } else if (cmd === "close") {
    if (!a[0]) usage();
    const r = close(a[0], { force: a.includes("--force") });
    (r.ok ? console.log : console.error)(r.msg);
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === "shells") {
    // the member's Claude's shells stopped (T117): report.sh done runs this from inside one of them, which is spared
    const [name] = a; if (!name) usage();
    const wi = a.indexOf("--why"), why = wi >= 0 ? a[wi + 1] : "stopped by hand";
    const ci = a.indexOf("--claude"), claude = ci >= 0 ? Number(a[ci + 1]) : claudeAbove();
    // only a Claude the registry started (its entry for the name, in the Claude's folder): never a window opened by hand
    let cwd = ""; try { cwd = claude ? fs.realpathSync(proc.cwd(claude)) : ""; } catch {}
    const ours = cwd && entries().some((e) => e.name === name && fs.existsSync(e.tree) && fs.realpathSync(e.tree) === cwd);
    if (claude && !ours) console.log(`${name}'s Claude (pid ${claude}) isn't one the registry started: its shells are left alone`);
    const gone = ours ? stopShells(name, claude, why) : [];
    for (const g of gone) console.log(`stopped ${name}'s shell ${g.pid}${g.tree.length ? ` and ${g.tree.length} under it` : ""}: ${g.cmd.slice(0, 100)}`);
    // T882: then its scratch in /tmp, unless its card still needs it; the sweep takes it when the card is merged or closed
    if (ours && a.includes("--done")) {
      noteLoose(name);
      const s = dropScratch(name, { why, atDone: true });
      if (s) console.log(s.gone ? `removed ${s.gone} (${Math.round(s.bytes / 1e6)} MB)` : `kept ${SCRATCH}/${name}: ${s.kept}; it goes when that ends`);
    }
  } else if (cmd === "sweep") {
    const dry = a.includes("--dry");
    console.log(JSON.stringify({ sessions: sweep({ dry }), tmp: tmpClean({ dry }) }, null, 2));
  } else usage();
}
