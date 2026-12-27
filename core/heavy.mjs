#!/usr/bin/env node
// `ringmaster heavy`: runs a heavy job (a whole test suite, a capture, a benchmark, a build) on the designer's PC when it
// answers, else on the laptop, under that machine's slot locks, for any project. See playbook/PM.md, "Machine time".
//
//   ringmaster heavy <label> [--kind suite|repeat|capture|bench|build] [--on pc|laptop|<a computer you added>] [--out <dir> [--resume]] [--limit <min>|none] [--timing <why>] [--later | --close-pc] [--card <ID>] <command…>
//   ringmaster heavy <label> --on mac --kind ios [--out <dir>] [--limit <min>|none] [<checks…>]
//
// - The Mac (T776) takes one kind, `ios`: the project's iOS simulator build and its checks, and nothing else goes there.
//   It is an SSH host: RINGMASTER_MAC, else the machine config's `mac` (core/machine.mjs macHost); no host, no answer or a
//   missing tool: exit 75, never another machine. The project's config says what to build (`ios`, iosConfig). The working
//   tree is copied to ~/ringmaster-heavy/<repo>/tree there, its dependencies installed, `ios.build` run, the simulator app
//   built with xcodebuild and started on a simulator device of the project's own, erased first. Then the checks run in the same
//   folder of the copy, with HEAVY_OUT, IOS_UDID, IOS_BUNDLE_ID and IOS_APP set; with none, a screenshot is taken. --out
//   <dir> brings HEAVY_OUT back, not the same path in the copy. One job at a time: a lock here, and one on the Mac for a
//   job whose link dropped. Nothing is signed or installed on the Mac itself. See macScript.
// - The PC is an SSH host: the project config's `heavy.pc`, else the machine config's `pc` (RINGMASTER_PC overrides).
//   No host, no PC: the job runs on the laptop. It counts as on when it answers within 2 s. Its info file there (the
//   machine config's `pcInfo`, a path from the PC's home, default .ringmaster-pc.json) says whether its headless
//   Chromium has a hardware GPU, which `capture` and `bench` need, and its slots:
//   { "gpu": "hardware" | "software", "renderer": "…", "slots": 2 }. A "workers" there is no longer read (T357): a suite
//   gets TEST_WORKERS = the PC's threads over the suite cap, unless the caller set it (see remoteScript).
// - On the PC: the working tree (HEAD plus any uncommitted changes, as a snapshot commit that moves no ref) is pushed to
//   the project's bare repo ~/<repo>.git (`heavy.repo`, default the project's name; made on first use), checked out in
//   ~/<repo> (slot 0) or ~/<repo>-<n>, dependencies installed when a lockfile changed, the root's or one a folder down
//   (pnpm-lock.yaml: pnpm, package-lock.json: npm ci, in each folder that has one; `heavy.install` overrides), then the command runs in the same folder relative to the
//   repo, its output streamed back and its exit code returned. `--out <dir>` comes back to the same path on the laptop
//   afterwards, without any link that leads out of it (rsync --safe-links, T985). TEST_ALL, TEST_WORKERS, CAPDIR and
//   any variables named in HEAVY_ENV go with it.
//   HEAVY_OUT_LOCAL (the Codex launcher's, T657) brings it back there instead.
// - Slots: the laptop has one, the PC as many as its info file's "slots". The lock files (heavy*.lock in
//   HEAVY_LOCK_DIR) are plain flocks any other tool on the machine may take too, so jobs from both never put more on a
//   machine than it has slots. A job takes a
//   free slot, on the PC first when it would go there and the laptop when only the laptop has one free, else it waits
//   for whichever frees first, in arrival order (a ticket per waiting job in heavy*.queue/; a tool that doesn't know
//   tickets still works, it just isn't ordered). A bench takes every slot of its machine. On the PC the job also takes
//   a slot there, any free <pcLockDir>/<i>.lock (machine config, from the PC's home, default .heavy-slots), held until
//   the command ends, so other tools on the PC (a project's CI) share its slots; and there each kind has a cap
//   (machine config pcLimits, default suite 3, files 2, repeat 1, capture 4, build 4; CI counts as a suite). A bench
//   never closes the PC on its own (T516, D-T516): it waits for an empty machine with the gate free, however long that
//   takes, so other jobs keep starting, and takes every slot at once when all are free; a PC side that still finds a
//   job from elsewhere lets go and the laptop side waits again (BENCH_BUSY). Benches queue in order (bench.lock).
//   `--close-pc` (only with the designer's yes: a member's needs its brief's `Bench: close-pc` line, closePcRefusal)
//   takes the gate at once, so nothing new starts, then each slot as it frees. `--later` (T516): the bench is queued
//   and heavy returns at once. Its waiter starts it during benchLaterHours with no waiting tickets and posts results
//   (core/bench-later.mjs). See takeMachine and slotLockLines. A repeat (T359: one test file run 20 times to prove it steady) waits in a line of its own, one at a
//   time, so it never holds a suite place a merge check needs; it gets a suite's TEST_WORKERS (pcShare). So does a
//   few-file suite run (T514, placeKind: `--kind suite` naming test files), as kind `files`, two at a time.
// - Nothing a PC job starts outlives it (T117): the command runs in its own process group and session there, stopped
//   whole when it ends, fails, or the ssh drops (the PC script watches its stdin, a pipe the laptop holds open), servers
//   it started included; and a PC slot held by a job whose laptop side is gone is freed by the next job that wants one,
//   logged in <pcLockDir>/freed.log. See guardLines, runLines and reapLines.
// - Stopping a running job on the laptop (SIGINT, SIGTERM, SIGHUP to its pid, or its terminal closing) stops its child
//   too: ssh for a PC job, so the PC side's watcher sees its stdin end and stops the job; then the laptop's slot and the
//   job's card go, and heavy exits 128 + the signal (130, 143, 129) (T350). See stopRunning.
// - A slot held by a job whose branch has merged into main is freed (T121): the watchdog stops the job's laptop side,
//   which stops its PC side, and logs it. See mergedJobs and freeMerged. Its watch.json lists every held slot (heldSlots).
// - A PC job's link is kept alive (T284): its own ssh connection (never a shared ControlMaster), asking the PC every
//   15 s and giving up after 4 unanswered (about a minute of silence from the PC, not from the command: a job that
//   prints nothing for an hour is answered by the PC's sshd all along); an ssh config's own keepalive is kept. A link that drops ends the job on the laptop with exit LOST_PC (76) and "lost the PC after N min"; its
//   card stays, marked lost, so the board says so (jobs(), until the same tree starts another job or LOST_KEEP_H pass).
//   The PC side stops itself when its sshd sees the channel close, or the next job reaps its slot (reapLines).
// - Every PC job has a time limit (T360): 3 times its longest recent run, at least 20 minutes, 60 with no runs to go by
//   (limitFor; machine config pcJobLimit); `--limit <min>` sets it, `--limit none` drops it. It counts from when the
//   command starts on the PC, so a wait for a slot or an install there never uses it up. At the limit the PC side stops
//   the command's whole group, frees its slot and exits LIMIT (124); heavy says so, exits 124 too, and the job's card
//   stays, marked "limit", so the board says it was stopped at its limit, not that it failed. Laptop jobs have none.
// - A suite or repeat job on the PC that prints nothing for 5 minutes is stopped there the same way (T769, silentLimit;
//   machine config pcJobLimit.silentMin, 0 for never; `--limit none` drops it too): exit LIMIT, a "limit" card marked
//   `silent`, and the test files still running by the runner's output (testProgress). It counts from the command's start.
// - A discovery worker's job (T1042) goes with `--behind`: it gets a slot only when no other job waits for one. `--in <dir>`
//   sends a folder that is in no commit along with the job, to the job's own temp folder on the PC (HEAVY_IN), gone with it.
//   HEAVY_SENT names that folder on its way there; `--unsend <name>` takes it off the PC, for a caller who killed the job.
// - Each job finds HEAVY_MACHINE (pc|laptop) in its environment; a bench with --out leaves <out>/machine.json.
// - Each run's time goes in <state>/heavy-times.jsonl; the last line of output gives the other machine's last time.
//   A line (T376): {at, machine, kind, label, cmd, secs, code, card, branch, commit, dirty, tree, waitSecs, quietSecs,
//   runSecs, timing?}. secs runs from the laptop slot to the end, as before; waitSecs is the wait for the laptop slot plus the PC
//   slot (the PC side says when it has its slot: PC_SLOT_MARK); quietSecs (T493) the PC-side wait for a quiet PC after
//   the slot (loadWaitLines, timed by its own lines: QUIET_WAIT_MARK to a QUIET_END_MARKS line, read only until
//   JOB_START_MARK so the job's own output never counts), 0 with none; runSecs
//   the rest, so quietSecs + runSecs is secs less the PC slot's wait. card is the branch's card, commit its HEAD,
//   tree the content run (HEAD's plus the uncommitted changes), so a rerun of the same content is told (rerunPasses).
// - A bench that is its card's 7th or later today (local day, by card, from heavy-times.jsonl) gets a warning line;
//   nothing is refused (T493). See benchWarning.
// - PC set up but not answering: the job falls back to the laptop and the project's watch.json gets one run item until
//   a probe gets an answer.
// - A member's whole-suite run is refused while the project runs it once per card (T487, memberSuiteRefusal), trimmed
//   output or not (T496), and so is a member's run of a script the config's wholeSuite.scripts lists, arguments or
//   not (T513, listedScript). `--timing "<why>"` marks a deliberate whole-suite timing run (a T330 or T335 measurement): it
//   goes through, and its times line carries `timing: "<why>"`, so such runs can be counted.
// HEAVY_COMMIT=<ref> runs that commit instead of the working tree: on the laptop in a worktree of its own (T578, commitTree).
// Env for tests: HEAVY_SSH and HEAVY_RSYNC (the programs), HEAVY_LOCK_DIR (default /tmp/claude-<uid>), HEAVY_STATE, HEAVY_IOS_SETTLE (seconds before
// the Mac's screenshot, default 40), HEAVY_SIMCTL_WAIT (seconds a short simctl call there may take, default 60).
import { spawn, spawnSync, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { MAC_USER, macHost } from "./machine.mjs";
import { CONFIG, MACHINE, NAME, PROJECT, STATE, TASKS, WATCH, memberMarked, projectPaths, suiteOnce } from "./paths.mjs";
import { isMain, readJson, writeJson, localIso } from "./queue-lib.mjs";
import { proc } from "./proc.mjs";
import { PC_PUSH } from "./pre-push.mjs";
import { ordinal } from "./board/waiting.mjs";
import { branchCodes } from "./board/origins.mjs";

export const KINDS = ["suite", "repeat", "capture", "bench", "build", "ios"];
const GPU_KINDS = ["capture", "bench"];
const FORWARD = ["TEST_ALL", "TEST_WORKERS", "CAPDIR"];

// Shared by all projects on the queuing machine. A bad or zero-length window falls back to overnight.
export function benchLaterHours(value = MACHINE.benchLaterHours) {
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const parts = typeof value === "string" ? value.split("-") : [];
  return parts.length === 2 && parts.every(t => clock.test(t)) && parts[0] !== parts[1] ? value : "23:00-06:00";
}

export function inBenchHours(hours, now = new Date()) {
  const [start, end] = hours.split("-");
  const time = now.toTimeString().slice(0, 5);
  return start < end ? time >= start && time < end : time >= start || time < end;
}

/** `<label> [--kind k] [--on m] [--out dir] [--limit min|none] [--timing why] <command…>`; flags stop at the first word
 *  that isn't one. `limit`: null (by the job's history), "none", or minutes. `timing`: why this is a timing run, there only with --timing. */
export function parseArgs(argv) {
  const [label, ...rest] = argv;
  if (!label) throw new Error(`usage: ringmaster heavy <label> [--kind suite|repeat|capture|bench|build] [--on pc|laptop|<a computer you added>] [--out <dir> [--resume]] [--limit <min>|none] [--timing <why>] [--later | --close-pc] [--card <ID>] <command…>\n       ringmaster heavy <label> --on mac --kind ios [--out <dir>] [--limit <min>|none] [<checks…>]\n--later starts ${benchLaterHours()} local when the PC and its queue are empty`);
  const o = { label, kind: null, on: null, out: null, limit: null, cmd: [] };
  let i = 0;
  for (; i < rest.length; i += 2) {
    const flag = rest[i], value = rest[i + 1];
    // the switches (T516): --later and --close-pc take no value
    if (flag === "--resume") { o.resume = true; i--; continue; }
    if (flag === "--later") { o.later = true; i--; continue; }
    if (flag === "--close-pc") { o.closePc = true; i--; continue; }
    if (flag === "--behind") { o.behind = true; i--; continue; }
    if (!["--kind", "--on", "--out", "--in", "--limit", "--timing", "--card"].includes(flag)) break;
    if (value === undefined) throw new Error(`ringmaster heavy: ${flag} needs a value`);
    o[flag.slice(2)] = value;
  }
  o.cmd = rest.slice(i);
  if (o.resume && (o.kind !== "capture" || !o.out)) throw new Error("ringmaster heavy: --resume needs --kind capture and --out <dir>");
  if (o.in && o.on !== "pc") throw new Error("ringmaster heavy: --in goes with --on pc: that folder is sent there for the job");
  if (o.behind && o.kind === "bench") throw new Error("ringmaster heavy: --behind isn't for a bench");
  if ((o.later || o.closePc) && o.kind !== "bench") throw new Error(`ringmaster heavy: ${o.later ? "--later" : "--close-pc"} is for a bench (--kind bench)`);
  if (o.later && o.closePc) throw new Error("ringmaster heavy: --later and --close-pc don't go together: a later bench waits for an empty PC, --close-pc closes it now");
  if (o.later && o.on === "laptop") throw new Error("ringmaster heavy: a --later bench runs on the PC (it waits for it, never the laptop)");
  if ("card" in o && !o.later && o.kind !== "capture") throw new Error("ringmaster heavy: --card goes with --later or --kind capture");
  if (o.kind && !KINDS.includes(o.kind)) throw new Error(`ringmaster heavy: --kind is one of ${KINDS.join(", ")}`);
  if ("timing" in o && (!(o.timing = o.timing.trim()) || o.timing.startsWith("--"))) throw new Error('ringmaster heavy: --timing needs a reason: --timing "<why this whole-suite run is a timing run>"');
  // any other name is a computer that was added (T988): main looks it up
  if (o.on && !/^[a-z0-9][a-z0-9-]{0,62}$/i.test(o.on)) throw new Error("ringmaster heavy: --on is pc, laptop, mac or the name of a computer you added");
  const own = !o.on || ["pc", "laptop", "mac"].includes(o.on);
  if (!own && (o.later || o.closePc || o.resume)) throw new Error("ringmaster heavy: --later, --close-pc and --resume are for the PC, not an added computer");
  // the Mac takes iOS builds and nothing else does (T776)
  if (o.kind === "ios") o.on ??= "mac";
  if ((o.on === "mac") !== (o.kind === "ios")) throw new Error("ringmaster heavy: --on mac and --kind ios go together: the Mac runs a project's iOS simulator build, everything else the PC or the laptop");
  if (o.limit !== null && o.limit !== "none") {
    const m = Number(o.limit);
    if (!(m > 0) || !Number.isFinite(m)) throw new Error("ringmaster heavy: --limit is a number of minutes, or none");
    o.limit = m;
  }
  if (!o.cmd.length && o.kind !== "ios") throw new Error("ringmaster heavy: no command");
  return o;
}

/** `c` (a command line) with its output trimming taken off (T496): an `sh -c`/`bash -c` around it, one trailing pipe
 *  into tail, head, grep or tee (`|` or `|&`), and trailing redirects (`> f`, `>> f`, `2>&1`, `&> f`), so what's left is
 *  the command whose run it trims. Quoted text is skipped when looking for them (`grep -E "a|b"`). Anything else chained
 *  (`;`, `&&`, `||`, a second pipe, `$(…)`, a backquote) or a pipe into another program: `c` as it was. */
export function untrimmed(c) {
  const s = String(c ?? "").trim().replace(/^--\s+/, "").replace(/^(ba)?sh\s+-c\s+/, "");
  // the same line with each quoted character as Q, so positions match and nothing quoted reads as a pipe or redirect
  const bare = s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (m) => "Q".repeat(m.length));
  // a redirect's target stops at ; & | < > (`>out.log;true` is chained, not a target); a quoted one is Q's here
  const redirs = (t) => { let was; do { was = t; t = t.replace(/\s+(?:\d*>&\d+|(?:\d*>>?|&>>?)\s*[^\s;&|<>]+)$/, ""); } while (t !== was); return t; };
  const chained = (t) => /[;&|`<>\n]|\$\(/.test(t);
  const p = bare.search(/\|(?!\|)/);
  if (p >= 0) {
    const rest = redirs(bare.slice(p + 1).replace(/^&/, "").trim());
    if (!/^(tail|head|grep|tee)(\s|$)/.test(rest) || chained(rest)) return s;
  }
  const head = redirs(bare.slice(0, p >= 0 ? p : bare.length).trimEnd());
  return chained(head) ? s : s.slice(0, head.length).trim();
}

/** Whether `cmd` (heavy's command words) is the project's whole suite, as `cmds` (core/suite.mjs wholeSuiteCmds) has
 *  it: the config's suite bare or as `sh -c`, or its package script's body run bare, its output trimmed or not
 *  (untrimmed, T496: `pnpm test | tail -30`, `pnpm test > out.log 2>&1` inside an `sh -c`); files, flags or anything
 *  else chained make it partial. Only this refusal reads it trimmed. No run here covers a merge any more (T517: the
 *  whole suite runs in the landing queue, which keeps its own passes by fingerprint, core/suite.mjs hasPassed). */
export const isWholeSuite = (cmd, cmds) => {
  const c = cmd.join(" ").trim().replace(/^--\s+/, "");
  return cmds.includes(c) || cmds.includes(untrimmed(c));
};

// a package manager, and its flags that take a value (core/tool-guard.mjs keeps the same lists; it imports this module)
const PKG = ["pnpm", "npm", "yarn", "bun"];
const PKG_VALUE_FLAGS = ["-C", "--dir", "--filter", "-F", "--prefix", "--cwd", "--workspace"];

/** The package script in `scripts` (the config's `wholeSuite.scripts`: ones that always run everything) that `cmd` runs,
 *  or "" (T513): `pnpm test:changed main`, `npm run --silent test:all x`, after an env setting, output trimmed or not.
 *  Arguments don't narrow such a script. `cmd` is heavy's command words, read as they are (an argument holding `|` or
 *  `;`, a vitest `-t 'a|b'`, is one argument), unless it is `sh -c`/`bash -c <text>`: that text, or a string `cmd`, is
 *  shell, split on its chains and pipes. */
export function listedScript(cmd, scripts = []) {
  const list = (Array.isArray(scripts) ? scripts : []).filter(x => typeof x === "string" && x);
  if (!list.length) return "";
  let argv = Array.isArray(cmd) ? cmd.map(String) : null;
  if (argv?.[0] === "--") argv = argv.slice(1);
  const shell = !argv ? String(cmd) : /^(ba)?sh$/.test(argv[0] ?? "") && argv[1] === "-c" ? argv.slice(2).join(" ") : null;
  const parts = shell === null ? [argv]
    : shell.replace(/["']/g, " ").split(/&&|\|\||[;|&\n]|\$\(|`/).map(p => p.trim().split(/\s+/).filter(Boolean));
  for (const words of parts) {
    let w = 0;
    while (w < words.length && /^\w+=/.test(words[w])) w++;
    if (!PKG.includes(words[w])) continue;
    const flags = (s) => { while (words[s]?.startsWith("-")) s += PKG_VALUE_FLAGS.includes(words[s]) ? 2 : 1; return s; };
    let s = flags(w + 1);
    if (words[s] === "run") s = flags(s + 1);
    if (list.includes(words[s])) return words[s];
  }
  return "";
}

/** A test file named on a command line: a word (not a flag) whose last part is <name>.test|spec.<js/ts ext>. */
const TEST_FILE = /^(?!-)(?:\S*\/)?[^/\s]+\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** The test files `cmd` (heavy's command words, or a line) names, quotes and an `sh -c` around it aside (T514). */
export const testFiles = (cmd) => (Array.isArray(cmd) ? cmd.join(" ") : String(cmd ?? "")).replace(/["']/g, " ").split(/\s+/).filter((w) => TEST_FILE.test(w));
/** The kind a job books its PC slot under (T514): a `--kind suite` run that names test files is a few-file run,
 *  `files`, with a cap of its own, so it never waits for a full-suite place; one naming none (the whole suite, a
 *  shard, a folder) stays a suite, and so does a run of a script the config's wholeSuite.scripts lists (files don't
 *  narrow it, T513). Every other kind is itself; no kind is "job". The times line and the limit keep the job's kind. */
export function placeKind(kind, cmd, listed = CONFIG.wholeSuite?.scripts ?? []) {
  if (kind === "suite" && testFiles(cmd).length && !listedScript(cmd, listed)) return "files";
  return kind || "job";
}

/** No member runs the whole suite (T487, D-T487guard; T513; T515): with suiteOnce on (by default wherever there is a
 *  `devRemote`), a member's whole-suite run is refused, on either machine and booked as any kind; the PR's check runs
 *  the touched tests and main runs the whole suite once per batch of merges (core/suite.mjs). So is a member's run of a package script the config's `wholeSuite.scripts` lists, arguments or not
 *  (T513: `pnpm test:changed main` picks nearly every file). A run of touched files passes. Whose run it is:
 *  memberMarked (a slot or agy name, or a cwd in the team folder), never the PM's session (RINGMASTER_PM: its release
 *  suite runs from a rel-* tree in the team folder, T513 round 1), so the PM's, pr open's and merge's own runs (from the
 *  project, their env stripped of a member's marks by harnessEnv) pass. `top`: the checkout the run is from (its
 *  package.json's scripts). The refusal's words, or "". suite.mjs is loaded only when the run may be refused (it
 *  imports this module). */
export async function memberSuiteRefusal(cmd, top = "", { on = suiteOnce(), member = process.env.RINGMASTER_PM !== "1" && memberMarked(), suite = (typeof CONFIG.suite === "string" && CONFIG.suite) || "pnpm test", listed = CONFIG.wholeSuite?.scripts ?? [] } = {}) {
  if (!on || !member) return "";
  const { wholeSuiteCmds } = await import("./suite.mjs");
  let scripts = {};
  try { scripts = JSON.parse(fs.readFileSync(path.join(top || process.cwd(), "package.json"), "utf8")).scripts ?? {}; } catch {}
  const cmds = wholeSuiteCmds(suite, scripts);
  const whole = isWholeSuite(cmd, cmds), script = whole ? "" : listedScript(cmd, listed);
  if (!whole && !script) return "";
  // the same runner with files: the package script's body when wholeSuiteCmds took it, else the suite as configured,
  // unless that is a listed script itself (files don't narrow it)
  const body = cmds.length > 2 ? `pnpm exec ${cmds[2]}` : suite;
  const runner = listedScript(body, listed) ? "<your test runner>" : body;
  const why = script
    ? `a member doesn't run ${script} (T513: this project's wholeSuite.scripts lists it as running everything, arguments or not)`
    : "a member doesn't run the whole suite (T487, T515)";
  return `${why}: the PR's check runs the touched tests, and main runs the whole suite once per batch of merges. Run the test files your change touches instead: ringmaster heavy <label> --kind suite --on pc ${runner} <test files>`;
}

/** A brief's line that lets its member close the PC for a bench (T516): the PM writes it after the designer's yes. */
export const CLOSE_PC_LINE = /^\s*Bench:\s*close-pc\b/im;
/** A card's brief text from the main checkout's tasks folder (`tasks`), "" with none (T516, T518): never a member's
 *  worktree copy, which it could edit; the main copy is the PM's, and the tool guard refuses a member's write to it
 *  (writesBrief). `briefFile(id, tasks)`: self-review.mjs's finder (passed in: it imports this module). */
export function mainBrief(id, briefFile, tasks = TASKS) {
  const f = tasks ? briefFile(id, tasks) : null;
  if (!f) return "";
  try { return fs.readFileSync(f, "utf8"); } catch { return ""; }
}
/** Why a member's bench is refused (T516, D-T516), or "": one with neither --later nor --close-pc (a later bench's own
 *  run, HEAVY_LATER, goes through), and a `--close-pc` (memberMarked, not the PM's session) whose branch's
 *  cards' briefs have no `Bench: close-pc` line. `briefOf(id)`: a card's brief text, "" with none (default: mainBrief,
 *  from `tasks`, the main checkout's tasks folder). self-review.mjs is loaded only when the run may be refused. */
export async function closePcRefusal(o, { branch = "", member = process.env.RINGMASTER_PM !== "1" && memberMarked(), briefOf = null, tasks = TASKS, later = process.env.HEAVY_LATER || "" } = {}) {
  if (!member || later) return "";
  // a member's plain bench (T516 round 1): it would wait for an empty PC with no limit, holding its Bash call for hours
  if (o.kind === "bench" && !o.later && !o.closePc) return `a member's bench goes --later: it waits for an empty PC and queue (${benchLaterHours()} local) and posts its numbers on the card's thread, so nothing waits for it. Run it again as: ringmaster heavy <label> --kind bench --on pc --later <command>`;
  if (!o.closePc) return "";
  const cards = branch ? branchCodes(branch) : [];
  if (!briefOf) { const { briefFile } = await import("./self-review.mjs"); briefOf = (id) => mainBrief(id, briefFile, tasks); }
  if (cards.some((id) => CLOSE_PC_LINE.test(briefOf(id) || ""))) return "";
  return `--close-pc closes the PC to every other job, so a member uses it only when its brief has a "Bench: close-pc" line, which the PM writes after the designer's yes (${cards.length ? `${cards.join(", ")}: none` : "this branch names no card"}). Run the bench with --later instead: it waits for an empty PC and queue (${benchLaterHours()} local) and posts its numbers on the card's thread; nothing waits for them.`;
}

/**
 * Which machine runs the job, and why. `pc` is what the probe found: { configured, reachable, provisioned, gpu }.
 * Returns { machine, reason } or { error } when `--on pc` can't be honoured.
 * @param {{ kind?: string | null, on?: string | null }} o
 * @param {{ configured?: boolean, reachable?: boolean, provisioned?: boolean, gpu?: string }} pc
 */
export function choose({ kind, on }, pc) {
  const why = !pc.configured ? "no pc set up" : !pc.reachable ? "pc off" : !pc.provisioned ? "pc not provisioned" : "";
  if (on === "laptop") return { machine: "laptop", reason: "asked" };
  if (on === "pc") return why ? { error: `asked for the pc, but ${why}` } : { machine: "pc", reason: "asked" + (kind ? `, ${kind}` : "") };
  if (why) return { machine: "laptop", reason: why };
  if (!kind) return { machine: "pc", reason: "reachable" };
  if (GPU_KINDS.includes(kind) && pc.gpu !== "hardware") return { machine: "laptop", reason: `pc has no hardware gpu (${pc.gpu ?? "unchecked"}), ${kind}` };
  return { machine: "pc", reason: `reachable, ${kind}` };
}

const sshBin = () => process.env.HEAVY_SSH || "ssh";
const host = () => process.env.RINGMASTER_PC || CONFIG.heavy?.pc || MACHINE.pc || "";
/** The project's repo name on the PC: ~/<repo>.git and its checkouts. */
const repo = () => CONFIG.heavy?.repo || NAME;
/** The PC's info file, from its home. */
const pcInfo = () => MACHINE.pcInfo || ".ringmaster-pc.json";
/** The PC's slot locks: a folder from its home (or absolute), shared with any other tool on the PC that takes them. */
const pcLockDir = () => MACHINE.pcLockDir || ".heavy-slots";
/** That folder as a bash word on the PC. */
const pcLockWord = (dir = pcLockDir()) => path.isAbsolute(dir) ? q(dir) : "~/" + q(dir);
// every connection to the PC: no forwards, so a job there gets no way back in and no use of this machine's keys or screen,
// whatever the ssh config says (T985)
const SSH_OPTS = ["BatchMode=yes", "ConnectTimeout=2", "ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no"].flatMap((v) => ["-o", v]);
/** The job's own link (T284): a keepalive every 15 s, given up after 4 unanswered, so a dropped link ends ssh with 255
 *  in about a minute instead of hanging. The PC's sshd answers them, so a command that prints nothing isn't silence. */
export const KEEPALIVE = ["-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"];
/** The job's ssh options for its link, from what `ssh -G <host>` says: its own connection, never a shared master
 *  (ControlMaster): a master's keepalive and its "not responding" are the master's, so the job's ssh would end 255
 *  with nothing said and the drop couldn't be told from the command's own 255. KEEPALIVE unless the ssh config sets
 *  one already (a tighter one stays). */
export function linkOpts(sshG = "") {
  const every = Number(/^serveraliveinterval (\d+)$/m.exec(sshG)?.[1] ?? 0);
  return ["-o", "ControlMaster=no", "-o", "ControlPath=none", ...(every > 0 ? [] : KEEPALIVE)];
}
/** heavy's exit when the PC's link dropped mid-job (T284): sysexits' EX_PROTOCOL, unused by heavy's other exits
 *  (2 usage, 75 couldn't start, 127 no such program) and by test runners. */
export const LOST_PC = 76;
/** How long a lost job's card stays on the board when nothing replaces it (a limit's card too). */
export const LOST_KEEP_H = 12;
/** heavy's exit when the job ran past its limit and was stopped (T360): timeout(1)'s code. */
export const LIMIT = 124;
/** What a stop at the limit leaves to its member (T628): no one runs it again. */
export const LIMIT_HINT = "Nothing runs it again on its own.";
/** A card kept after its job ended, for the board: its link to the PC dropped ("lost", T284) or it was stopped at its
 *  limit ("limit", T360). Its words are under the state's own key. */
export const endedCard = (j) => j?.state === "lost" || j?.state === "limit";

/** Looks at the PC over SSH: whether a host is set up at all, answers within 2 s, and what pc-provision recorded. */
export function probePc() {
  if (!host()) return { configured: false };
  const g = spawnSync(sshBin(), ["-G", host()], { encoding: "utf8" });
  const hostname = /^hostname (.+)$/m.exec(g.stdout ?? "")?.[1];
  if (g.status !== 0 || !hostname || hostname === host()) return { configured: false };
  const r = spawnSync(sshBin(), [...SSH_OPTS, host(), `cat ${q(pcInfo())} 2>/dev/null || echo '{}'`], { encoding: "utf8", timeout: 4000 });
  if (r.status !== 0) return { configured: true, reachable: false };
  let info = {};
  try { info = JSON.parse(r.stdout); } catch {}
  return { configured: true, reachable: true, provisioned: !!info.gpu, gpu: info.gpu, slots: info.slots, renderer: info.renderer };
}

const lockDir = () => process.env.HEAVY_LOCK_DIR || `/tmp/claude-${os.userInfo().uid}`;
const base = (machine) => path.join(lockDir(), { pc: "heavy-pc", mac: "heavy-mac" }[machine] ?? addedOnes.get(machine)?.lock ?? "heavy");
/** The added computers this job may go to (T988), by the id their jobs' cards carry: { computer, lock, places }. */
const addedOnes = new Map();
/** A machine as a person reads it. */
const called = (m) => addedOnes.get(m)?.computer.name ?? `the ${m}`;
/** Slot i of a machine (the laptop's one slot is heavy.lock). */
export const slotFiles = (machine, i = 0) => ({ lock: base(machine) + (i ? `-${i}` : "") + ".lock", who: base(machine) + (i ? `-${i}` : "") + ".who" });
/** The gate a job passes to take a slot; a bench holds it once its quiet wait ends (T514), so nothing new gets in. */
const gateFiles = (machine) => ({ lock: base(machine) + ".gate", who: base(machine) + ".gate.who" });

const stamp = (label) => `${label} (pid ${process.pid}, since ${new Date().toTimeString().slice(0, 8)})\n`;
const openLock = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); return fs.openSync(file, "w"); };
/** flock on a descriptor this process keeps open (the lock lasts until it's closed or the process ends). */
const flock = (fd, ...a) => spawnSync("flock", [...a, "3"], { stdio: ["ignore", "inherit", "inherit", fd] }).status === 0;
const readWho = (f) => { try { return fs.readFileSync(f, "utf8").trim(); } catch { return ""; } };
const rm = (f) => { try { fs.rmSync(f); } catch {} };

/** What holds the machine's slots, and any bench queued at its gate. */
export function holders(machine, slots) {
  const who = Array.from({ length: slots }, (_, i) => readWho(slotFiles(machine, i).who)).filter(Boolean);
  const gate = readWho(gateFiles(machine).who);
  return [...who, ...(gate ? [`next: ${gate}`] : [])].join("; ") || "unknown";
}

/** The machine's waiting line: one empty file per waiting job, <ms>-<pid>-<seq>, oldest first. Tools that don't know
 *  it still take slots by the plain flocks; they just aren't ordered. */
const queueDir = (machine) => base(machine) + ".queue";
let ticketSeq = 0;
/** Milliseconds on the monotonic clock: for elapsed times that gate behaviour (the wall clock can step back). */
const mono = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const ticketKey = (name) => name.replace(/^b/, "").split("-").map(Number);
const byAge = (a, b) => { const x = ticketKey(a), y = ticketKey(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

/** Takes a place at the end of the machine's line; returns the ticket's name. `behind` (T1042, a discovery worker's job): in
 *  the line behind it, whose first gets a slot only when nobody waits in the other. A tool that doesn't know that line
 *  passes its tickets over. */
export function takeTicket(machine, behind = false) {
  const dir = queueDir(machine);
  fs.mkdirSync(dir, { recursive: true });
  // CLOCK_MONOTONIC in µs: one clock for every process on the machine that never steps back, so the line stays in the
  // order the tickets were taken (a wall clock stepping back on a loaded machine put a later ticket first)
  const name = `${behind ? "b" : ""}${Number(process.hrtime.bigint() / 1000n)}-${process.pid}-${ticketSeq++}`;
  fs.writeFileSync(path.join(dir, name), "");
  return name;
}
export const dropTicket = (machine, name) => rm(path.join(queueDir(machine), name));

/** The live tickets, oldest first; those of dead pids are dropped on the way. `behind`: those of the line behind. */
export function line(machine, behind = false) {
  let names = [];
  try { names = fs.readdirSync(queueDir(machine)); } catch { return []; }
  names = names.filter((n) => (behind ? /^b\d+-\d+-\d+$/ : /^\d+-\d+-\d+$/).test(n));
  const live = names.filter((n) => alive(ticketKey(n)[1]) || (dropTicket(machine, n), false));
  return live.sort(byAge);
}


/** One free slot on the machine, without waiting; null if all are taken or a bench is at the gate. With a `ticket`, only
 *  the oldest waiting job gets a free slot. */
export function trySlot(machine, slots, label, ticket) {
  if (ticket && (ticket.startsWith("b") ? line(machine).length || line(machine, true)[0] !== ticket : line(machine)[0] !== ticket)) return null;
  const g = openLock(gateFiles(machine).lock);
  try {
    if (!flock(g, "-w", "1")) return null;
    for (let i = 0; i < slots; i++) {
      const f = slotFiles(machine, i), fd = openLock(f.lock);
      if (flock(fd, "-n")) { fs.writeFileSync(f.who, stamp(label)); return { slot: i, release: () => { rm(f.who); fs.closeSync(fd); } }; }
      fs.closeSync(fd);
    }
    return null;
  } finally { fs.closeSync(g); }
}

function giveUp() { notRun("heavy gave up waiting for a slot"); console.error("ringmaster heavy: gave up waiting"); process.exit(75); }

/** The benches' line on a machine (T514): one bench at a time waits for it, the rest queue behind in order. */
const benchLine = (machine) => base(machine) + ".bench";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BENCH_WHO = ", a bench, for the whole machine";

// A later bench can spend several nights inside acquire. Tell its waiter at each
// close without surrendering the bench lock. Stop before admission on the last one.
export function laterNightCheck(closes, notify) {
  let last = Date.now();
  return () => {
    const now = Date.now();
    if (now >= closes[0]) {
      notify({ through: now, paused: now - last > 60_000 });
      while (now >= closes[0]) closes.shift();
    }
    last = now;
    return closes.length === 0;
  };
}

/**
 * Every slot of the machine, for a bench. A bench never closes the machine on its own (T516, D-T516): it lines up
 * behind any bench ahead of it (benchLine, no time limit), then waits for the machine to be empty with the gate free,
 * for as long as that takes, so other jobs keep starting: each poll it takes the gate for a moment and tries every slot
 * without waiting; all free, it keeps them all and runs alone, else it lets them all go again. `closePc` (the
 * designer's yes, a brief's `Bench: close-pc`): the gate at once, so nothing new starts, then each slot as it frees,
 * within `waitS`; such a bench skips the benches' line. Returns { slot, release }.
 */
async function takeMachine(machine, slots, label, waitS, closePc = false, checkNight) {
  const g = gateFiles(machine), gfd = openLock(g.lock);
  const close = (fd) => { try { fs.closeSync(fd); } catch {} };
  const held = [];
  const release = () => { for (const [f, fd] of held) { rm(f.who); close(fd); } rm(g.who); close(gfd); };
  if (!closePc) {
    // queueLater launches heavy again without --later, identifying the waiter by its card.
    const hours = process.env.HEAVY_LATER ? benchLaterHours() : null;
    const ready = () => !hours || (inBenchHours(hours) && !line(machine).length);
    const when = hours ? ` during ${hours} local with no jobs queued` : "";
    const bfd = openLock(benchLine(machine));
    const check = () => {
      if (hours && checkNight?.()) {
        close(bfd); close(gfd);
        throw Object.assign(new Error("missed the last benchmark night"), { missed: true });
      }
    };
    if (!flock(bfd, "-n")) {
      console.error(`ringmaster heavy: another bench is ahead of this one on the ${machine}; waiting for it${hours ? `, then for ${hours} local` : ""}`);
      while (!flock(bfd, "-w", "5")) {
        check();
        if (stopped) { notRun("heavy was stopped while it waited for the machine"); process.exit(stopped); }
      }
    }
    if (hours && process.connected) process.send({ benchLine: true });
    let said = false;
    for (;;) {
      if (stopped) { notRun("heavy was stopped while it waited for the machine"); process.exit(stopped); }
      check();
      if (ready() && flock(gfd, "-n")) {
        const got = [];
        for (let i = 0; i < slots; i++) {
          const f = slotFiles(machine, i), fd = openLock(f.lock);
          if (flock(fd, "-n")) got.push([f, fd]); else { close(fd); break; }
        }
        // Tickets can arrive without the gate while we lock the slots. Check again at admission.
        if (got.length === slots && ready()) {
          fs.writeFileSync(g.who, stamp(label + BENCH_WHO));
          for (const [f, fd] of got) { fs.writeFileSync(f.who, stamp(label + " (bench)")); held.push([f, fd]); }
          close(bfd);
          console.error(`ringmaster heavy: the ${machine} is empty; this bench has it whole`);
          return { slot: 0, release };
        }
        for (const [, fd] of got) close(fd);
        flock(gfd, "-u");
      }
      if (!said) { console.error(`ringmaster heavy: this bench waits for the ${machine} to be empty${when}, however long that takes; other jobs keep starting meanwhile: ${holders(machine, slots)}`); said = true; }
      await sleep(Number(process.env.HEAVY_POLL_MS) || 1000);
    }
  }
  // --close-pc: the gate first (later jobs queue behind it), then each slot as it frees
  const deadline = Date.now() + waitS * 1000;
  const leftOf = () => String(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  console.error(`ringmaster heavy: --close-pc: this bench closes the ${machine}, so nothing new starts, and waits for its jobs to end`);
  if (!flock(gfd, "-n")) { console.error(`ringmaster heavy: waiting for the ${machine}: ${holders(machine, slots)}`); if (!flock(gfd, "-w", leftOf())) giveUp(); }
  fs.writeFileSync(g.who, stamp(label + BENCH_WHO));
  for (let i = 0; i < slots; i++) {
    const f = slotFiles(machine, i), fd = openLock(f.lock);
    if (!flock(fd, "-n")) {
      console.error(`ringmaster heavy: waiting for the ${machine}'s jobs to finish: ${readWho(f.who) || "unknown"}`);
      if (!flock(fd, "-w", leftOf())) { close(fd); release(); giveUp(); }
    }
    fs.writeFileSync(f.who, stamp(label + " (bench)"));
    held.push([f, fd]);
  }
  return { slot: 0, release };
}

/**
 * A slot on the first of `machines` with one free, waiting for whichever frees first; a bench takes a whole machine
 * (takeMachine: `closePc` its --close-pc). HEAVY_WAIT=<seconds> caps the wait (default 1800), except a bench's wait for
 * an empty machine, which has none (T516). `once`: the wait is said once, not again as the line moves.
 */
export async function acquire(machines, slotsOf, label, bench, { once = false, closePc = false, checkNight, behind = false } = {}) {
  const waitS = Number(process.env.HEAVY_WAIT || 1800);
  const deadline = Date.now() + waitS * 1000;
  if (bench) return { machine: machines[0], ...(await takeMachine(machines[0], slotsOf(machines[0]), label, waitS, closePc, checkNight)) };
  // a ticket on each machine we'd take; all dropped when we get a slot, give up, or are stopped
  const tickets = new Map();
  const dropAll = () => { for (const [m, t] of tickets) dropTicket(m, t); tickets.clear(); };
  const onSignal = (code) => () => { dropAll(); notRun("heavy was stopped while it waited for a slot"); process.exit(code); };
  const sigint = onSignal(130), sigterm = onSignal(143), sighup = onSignal(129);
  process.on("exit", dropAll); process.on("SIGINT", sigint); process.on("SIGTERM", sigterm); process.on("SIGHUP", sighup);
  const placeOf = (m) => (behind ? line(m).length + line(m, true).indexOf(tickets.get(m)) : line(m).indexOf(tickets.get(m))) + 1;
  try {
    for (const m of machines) tickets.set(m, takeTicket(m, behind));
    let said = "";
    for (;;) {
      for (const m of machines) {
        const s = trySlot(m, slotsOf(m), label, tickets.get(m));
        if (s) return { machine: m, ...s };
      }
      const places = machines.map((m) => `${m}:${placeOf(m)}`).join(" ");
      if (places !== said && !(once && said)) {
        console.error((said ? "ringmaster heavy: still waiting, " : "ringmaster heavy: waiting for ") +
          machines.map((m) => `${called(m)}: ${holders(m, slotsOf(m))}, ${ordinal(placeOf(m))}`).join("; or "));
        said = places;
      }
      if (Date.now() >= deadline) throw Object.assign(new Error("gave up waiting"), { gaveUp: true });
      await new Promise((r) => setTimeout(r, Number(process.env.HEAVY_POLL_MS) || 1000));
    }
  } finally {
    dropAll();
    process.off("exit", dropAll); process.off("SIGINT", sigint); process.off("SIGTERM", sigterm); process.off("SIGHUP", sighup);
  }
}

/**
 * Each job's card, so the watchdog can tell a member waiting on its tests from a silent one (T96): <lockdir>/heavy-jobs/
 * <pid>.json, { tree, label, kind, machine, state: "waiting" | "running", since }, `tree` the folder the job was started
 * from (its git top: a member's worktree). Written as the job starts waiting, rewritten once it has a slot, removed when
 * it exits; a card whose pid is gone is ignored and dropped by jobs().
 */
const jobsDir = () => path.join(lockDir(), "heavy-jobs");
/** Adds to this job's card without moving its `since` (T769: when the command started and last printed, for the
 *  watchdog), swapped in whole so a reader never finds half a card. Nothing when the card is gone. */
export function markJob(fields, pid = process.pid) {
  const f = path.join(jobsDir(), `${pid}.json`), card = readJson(f, null);
  if (!card) return;
  const tmp = `${f}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ...card, ...fields }) + "\n", { flag: "wx" });
    fs.renameSync(tmp, f);
  } catch (e) { rm(tmp); throw e; }
}
export function noteJob(fields, pid = process.pid) {
  const f = path.join(jobsDir(), `${pid}.json`);
  fs.mkdirSync(jobsDir(), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...readJson(f, {}), ...fields, since: localIso(new Date()) }) + "\n");
  return f;
}
/** The live jobs' cards, each with its pid, and the ended ones' (endedCard: lost or stopped at its limit, its pid
 *  gone), kept LOST_KEEP_H. */
export function jobs(now = Date.now()) {
  let names = [];
  try { names = fs.readdirSync(jobsDir()); } catch { return []; }
  return names.flatMap((n) => {
    const pid = Number(/^(\d+)\.json$/.exec(n)?.[1]);
    if (!pid) return [];
    const f = path.join(jobsDir(), n), j = readJson(f, null);
    if (endedCard(j)) {
      if (now - Date.parse(j.since) < LOST_KEEP_H * 3600_000 && j.tree) return [{ ...j, pid }];
      rm(f); return [];
    }
    if (!alive(pid)) { rm(f); return []; }
    return j?.tree ? [{ ...j, pid }] : [];
  });
}
/** A new job in `tree` takes down that tree's ended cards: its member has restarted it, or moved on. */
export function clearLost(tree) {
  for (const j of jobs()) if (endedCard(j) && j.tree === tree) rm(path.join(jobsDir(), `${j.pid}.json`));
}
/** The line and the card's mark for a job whose link to the PC dropped after `secs`. */
export const lostWords = (secs, what = "the PC") => `lost ${what} after ${Math.max(1, Math.round(secs / 60))} min`;
/** Whether ssh's exit was the link failing, not the command: 255 and ssh's own log (its -E file) saying the link went.
 *  A command that itself exits 255 leaves that log empty, so it keeps its code. */
export const linkLost = (code, sshLog) => code === 255 && /not responding|closed by remote|reset by peer|broken pipe|timed out|connection refused|no route to host|network is unreachable|connection closed|could not resolve/i.test(sshLog);
/** Whether ssh's own log says it never got in, so nothing it was given can have run. */
const neverIn = (sshLog) => /^ssh: (connect to host|could not resolve)|banner exchange|^kex_exchange_identification: |^host key verification failed|permission denied \(/im.test(sshLog);

/** A slot held this long is an alarm (T117): a job that has held one for 2 hours is likely hung or forgotten. */
export const SLOT_MAX_MIN = 120;

const gitOut = (root, ...a) => { try { return execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
/**
 * The running jobs whose branch has merged into main (T121): the branch (else the head the job started on, when the
 * branch is gone) is in main but not on main's first-parent line, so it came in through a merge. A branch made from
 * main with no commits of its own is on that line, so a job on a fresh branch is never taken for a merged one; nor is
 * a job on main itself (the suite after a merge, a PM's run). Only PC jobs (a laptop job's command outlives a KILL to
 * heavy.mjs), and only those whose tree is in root's repo (one whose tree is gone is left: its repo can't be told).
 * @param {{ pid: number, state?: string, branch?: string, head?: string }[]} list
 */
export function mergedJobs(list, root, main = "main") {
  // a later bench (T516) is left alone: the card doesn't wait for its numbers, so its branch merging is no reason to stop it
  const run0 = list.filter((j) => j.state === "running" && j.machine === "pc" && !j.later && j.branch && j.branch !== main && j.branch !== "master" && j.branch !== "HEAD");
  if (!run0.length || !root) return [];
  // the heavy-jobs folder is the machine's, shared by every project: only this repo's jobs, by git's common dir (a
  // worktree shares its repo's), so another project's branch of the same name is never checked against this main
  const common = (dir) => { const c = gitOut(dir, "rev-parse", "--git-common-dir"); return c ? path.resolve(dir, c) : ""; };
  const mine = common(root);
  const run = mine ? run0.filter((j) => j.tree && fs.existsSync(j.tree) && common(j.tree) === mine) : [];
  if (!run.length) return [];
  const line = new Set(gitOut(root, "rev-list", "--first-parent", main).split("\n").filter(Boolean));
  if (!line.size) return [];
  return run.filter((j) => {
    const ref = gitOut(root, "rev-parse", "--verify", "-q", `refs/heads/${j.branch}^{commit}`) || (j.head ? gitOut(root, "rev-parse", "--verify", "-q", `${j.head}^{commit}`) : "");
    return Boolean(ref) && !line.has(ref) && spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", ref, main]).status === 0;
  });
}

/** Whether `pid` is still a `ringmaster heavy` process (its command line names heavy.mjs), not a reused pid. */
const isHeavy = (pid) => /(^|\/)heavy\.mjs( |$)/.test(proc.info(pid)?.args ?? "");
/**
 * Frees the slots of jobs whose branch merged (T121): KILL to each job's laptop process (it ignores TERM once it has a
 * slot; its ssh's stdin then ends, so the PC side stops itself and its slot, guardLines), only while the pid is still a
 * `ringmaster heavy`. Each one a `heavy-freed` line in <log>. Returns the jobs freed. `dry`: names them, stops nothing.
 */
export function freeMerged(list, root, { log = STATE + "/agents.jsonl", dry = false, memberOf = () => undefined } = {}) {
  const out = [];
  for (const j of mergedJobs(list, root)) {
    if (!isHeavy(j.pid)) continue;
    if (!dry) {
      try { process.kill(j.pid, "SIGKILL"); } catch { continue; }
      try { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), event: "heavy-freed", pid: j.pid, label: j.label, kind: j.kind ?? null, machine: j.machine, branch: j.branch, member: memberOf(j.tree) ?? null, since: j.since, why: `${j.branch} merged into main` }) + "\n"); } catch {}
    }
    out.push(j);
  }
  return out;
}

/** Stops every job that runs on an added computer (T989, Remove): each heavy ends its own there (stopRunning). One that waits
 *  for it is left: it is refused when its turn comes. Returns how many there were. */
export function stopJobsOn(id, list = jobs()) {
  const on = list.filter((j) => j.machine === id && j.state === "running" && isHeavy(j.pid));
  for (const j of on) { try { process.kill(j.pid, "SIGTERM"); } catch {} }
  return on.length;
}

/** The slots held now, for the board (T121): each running job's label, kind, machine, since and member. */
export const heldSlots = (list, memberOf = () => undefined) => list.filter((j) => j.state === "running").map((j) => ({ pid: j.pid, label: j.label, kind: j.kind ?? null, machine: j.machine, ...(j.on ? { on: j.on } : {}), since: j.since, member: memberOf(j.tree) ?? null }));
/**
 * The watchdog's alarms for jobs holding a slot over SLOT_MAX_MIN (T117): one run item per job, naming the job and the
 * member whose worktree started it (`memberOf(tree)`, else the folder's name). Keyed by the job's pid, so a Not now holds
 * while that job runs.
 * @param {{ pid: number, tree: string, label?: string, kind?: string | null, machine?: string, state?: string, since: string }[]} list
 * @param {(tree: string) => string | undefined} memberOf
 */
export function longSlots(list, memberOf = () => undefined, now = Date.now()) {
  return list.filter((j) => j.state === "running" && now - Date.parse(j.since) >= SLOT_MAX_MIN * 60_000).map((j) => {
    const mins = Math.round((now - Date.parse(j.since)) / 60_000), held = `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}`;
    const who = memberOf(j.tree) || path.basename(j.tree), where = { pc: "a PC slot", mac: "the Mac's slot" }[j.machine] ?? (j.on ? `a slot on ${j.on}` : "the laptop's slot");
    return {
      id: `W-slot-${j.pid}`,
      title: `${who}'s ${j.kind || "heavy"} job ${j.label} has held ${where} ${held}`,
      what: `ringmaster heavy ${j.label} (pid ${j.pid}, started in ${j.tree}) has held ${where} for ${held}, past the ${SLOT_MAX_MIN / 60} hours a job may: it may be hung, and other jobs wait behind it. Check ${who}'s window; kill ${j.pid} ends it and frees the slot (the PC side stops with it).`,
      commands: [],
      snooze: `slot ${j.pid}`,
      auto: "watchdog",
    };
  });
}

const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", ...opts }).trim();
const q = (s) => /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + String(s).replace(/'/g, "'\\''") + "'";

/** HEAD, or a commit of HEAD plus the uncommitted changes (untracked files too) that moves no ref and no index. `tree`
 *  is that content's tree (T376: a rerun of the same content has the same tree). */
export function snapshot(top) {
  const head = git(["rev-parse", "HEAD"], { cwd: top });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-idx-"));
  try {
    const idx = path.join(tmp, "index");
    fs.copyFileSync(path.resolve(top, git(["rev-parse", "--git-path", "index"], { cwd: top })), idx);
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    git(["add", "-A"], { cwd: top, env });
    const tree = git(["write-tree"], { cwd: top, env });
    if (tree === git(["rev-parse", "HEAD^{tree}"], { cwd: top })) return { commit: head, head, tree, dirty: false };
    return { commit: git(["commit-tree", tree, "-p", head, "-m", "ringmaster heavy snapshot"], { cwd: top }), head, tree, dirty: true };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/**
 * The folder a job writes its files to when it gave no --out, so a PC run can bring it back: CAPDIR (our capture and
 * bench tools write there), else the first folder under ~/.cache/pm-out named in the command (an argument or a
 * NAME=value), else null.
 */
export function impliedOut(cmd, env = process.env, home = os.homedir()) {
  if (env.CAPDIR) return path.resolve(env.CAPDIR.replace(/^~(?=\/)/, home));
  const root = path.join(home, ".cache/pm-out") + "/";
  for (const a of cmd) {
    for (const v of [a, a.replace(/^[A-Za-z_]\w*=/, "")]) {
      const abs = v.replace(/^~(?=\/)/, home);
      if (abs.startsWith(root)) { const name = abs.slice(root.length).split("/")[0]; if (name) return root + name; }
    }
  }
  return null;
}

/** Where --out lives on each side: inside the repo it follows the checkout; elsewhere it's the same absolute path. */
export function outPaths(top, out, dir = repo()) {
  const abs = path.resolve(out), rel = path.relative(top, abs);
  const inRepo = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  return { local: abs, remote: inRepo ? dir + "/" + rel : abs, inRepo };
}

/** The PC's checkout for a slot: ~/<repo> for the first, ~/<repo>-1 for the second, each with its own branch. */
export const slotDir = (slot, r = repo()) => (slot ? `${r}-${slot}` : r);
const slotRef = (slot) => (slot ? `run-${slot}` : "run");

/** The kinds' caps on the PC (machine config `pcLimits`): how many of a kind run there at once. CI counts as a suite;
 *  a kind without a cap is bound only by the PC's slots; a bench always has the PC to itself. A repeat check (T359)
 *  has a line of its own, one at a time, counted in the PC's slots but never in the suite places; so does a few-file
 *  suite run (T514, `files`: a `--kind suite` run naming test files, placeKind), two at a time. At most 3 full suites
 *  at once (T514, D-pcload2: 5 at once took the 8-10 min suite to 17-32 min). */
export const DEFAULT_LIMITS = { suite: 3, files: 2, repeat: 1, capture: 4, build: 4 };
export const pcLimits = (m = MACHINE) => ({ ...DEFAULT_LIMITS, ...(m.pcLimits ?? {}) });

/** A PC job's slot-lock options (slotLockLines) and its `shareThreads` (remoteScript): its kind's cap, at most the PC's
 *  slots; a suite's or a repeat's workers (T357, T359) are the PC's threads over the suite cap, unless the caller set
 *  TEST_WORKERS, so a repeat check doesn't go back to every thread. */
export function pcShare({ kind, slots, project, env = {}, limits = pcLimits() }) {
  const capOf = (k) => Math.max(1, Math.min(slots, Number(limits[k]) || slots));
  const locks = { kind, slots, cap: capOf(kind), project };
  const shareThreads = (kind === "suite" || kind === "repeat" || kind === "files") && env.TEST_WORKERS === undefined ? capOf("suite") : 0;
  return { locks, shareThreads };
}

/** A bench's PC side (T516): how long it tries for an empty PC once the laptop side has every slot it knows of, and
 *  what it says and exits when the PC is still busy (a job from elsewhere: CI, another laptop). The laptop side reads
 *  the mark, not the code alone, so a bench command's own exit 75 is never taken for it. */
export const BENCH_PC_TRY = 15;
/** How long the laptop side waits before trying again after the PC side found it busy (HEAVY_BENCH_RETRY_MS for
 *  tests). The laptop's own PC jobs are held off while the PC side tries (BENCH_PC_TRY), so the tries are short and
 *  far apart: about 15 s in every 3 min while a job from elsewhere (CI, another laptop) keeps the PC busy. */
export const BENCH_RETRY_MS = 180_000;
export const BENCH_BUSY = 75;
export const BENCH_BUSY_MARK = "ringmaster heavy: the pc isn't empty (a job from elsewhere); this bench lets its slots go and waits again";

/**
 * The PC-side locks a job takes before anything else, kept by the script's shell until the command ends. The laptop's
 * heavy-pc*.lock can't be seen from the PC, so these are what keep every tool there (a project's CI, another project's copy)
 * within the PC's `slots`. In <dir>, beside each slot's <i>.lock and <i>.who:
 * - <i>.kind: the holder's kind, trusted only while the slot is held and not older than its .who (CI writes a .who but
 *   no kind, so it counts as a suite);
 * - gate.lock / gate.who: every job but a bench takes it only to choose its slot. A bench (T516) never holds it while
 *   it waits: for `tryFor` seconds, each second it takes the gate for a moment and every slot without waiting, keeping
 *   them all when all are free, else letting all go; still not empty, it says BENCH_BUSY_MARK and exits BENCH_BUSY
 *   (the laptop side waits again). A `closePc` bench (--close-pc) holds the gate until it has every slot, so nothing
 *   new starts;
 * - next.lock: a --close-pc bench queues on it for the gate, letting it go once it has the gate; a job (or a waiting
 *   bench) that gets the gate while a bench holds next.lock backs off, so a bench waiting behind a bench keeps its place.
 * - <i>.proj: the holder's project (its repo name), trusted like .kind; CI writes none, so its slot is no project's;
 * - suitewait-<pid>: a suite waiting for a place, holding its project's name, flocked while it waits (T357).
 * A job takes any free slot (lowest first) while fewer than `cap` of its kind (placeKind: a few-file suite run is
 * `files`) hold one, else waits, polling each second;
 * and a suite whose project holds (cap - 1) suite places or more waits while another project's suite does (cap 2 and up),
 * so no project fills every suite place while another waits;
 * it marks the slot before it lets the gate go, so the next job counts it. A bench takes every slot as it frees.
 * fds come from bash's {var} allocation (10 and up), so a lock never lands on stdin, stdout or stderr; $locks lists the
 * job's, which runLines closes in the command so no child of it can keep a slot.
 */
export function slotLockLines({ kind = "suite", slots = 1, cap = slots, dir = pcLockDir(), label = "job", job = "", live = [], project = "", closePc = false, tryFor = BENCH_PC_TRY } = {}) {
  const d = pcLockWord(dir);
  const who = q(`ringmaster heavy ${label}${kind === "bench" ? " (bench)" : ""} since`);
  const mark = (i) => `echo ${who} "$(date -u +%H:%MZ)" > "$d/${i}.who"; echo ${q(kind)} > "$d/${i}.kind"` + (project ? `; echo ${q(project)} > "$d/${i}.proj"` : "") + (job ? `; echo "$jobid $$ $mest" > "$d/${i}.job"; mine+=" ${i}"` : "");
  // each project's share of the suite places (T357): with a cap of 2 or more, no project takes its (cap - 1)th-plus-one
  // while another project's suite waits
  const share = kind === "suite" && !!project && cap >= 2;
  const lines = [
    `d=${d}; mkdir -p "$d"`,
    ...reapLines({ slots, job, live }),
    // the holders, by their .who: only slots held now (a .who outlives its job), and not a bench's own
    `busy() { local i p w o=; for ((i = 0; i < ${slots}; i++)); do [ -n "\${held[i]:-}" ] && continue; exec {p}>"$d/$i.lock"; flock -n $p || { w=$(cat "$d/$i.who" 2>/dev/null || echo "slot $i"); [[ "; $o; " == *"; $w; "* ]] || o+="\${o:+; }$w"; }; exec {p}>&-; done; echo "\${o:-unknown}"; }`,
    'gatewho() { cat "$d/gate.who" 2>/dev/null || echo another job; }',
    'exec {gate}>"$d/gate.lock"',
  ];
  if (kind === "bench" && closePc) {
    // --close-pc (T516: the designer's yes): the gate at once, behind any --close-pc bench ahead (next.lock), so nothing
    // new starts; then each slot as it frees
    return [...lines,
      "held=(); said=",
      'exec {next}>"$d/next.lock"',
      `flock -w 1 $next || { echo "ringmaster heavy: another bench is ahead of this one ($(gatewho)); waiting" >&2; flock $next; }`,
      `flock -n $gate || { echo "ringmaster heavy: the pc's next bench is $(gatewho); waiting" >&2; flock $gate; }`,
      "exec {next}>&-",
      `echo ${who} "$(date -u +%H:%MZ)" > "$d/gate.who"`,
      "while :; do",
      "  reap",
      `  for ((i = 0; i < ${slots}; i++)); do`,
      '    [ -n "${held[i]:-}" ] && continue',
      '    exec {f}>"$d/$i.lock"',
      `    if flock -n $f; then held[i]=$f; ${mark("$i")}; else exec {f}>&-; fi`,
      "  done",
      `  [ \${#held[@]} -eq ${slots} ] && break`,
      `  [ -n "$said" ] || { echo "ringmaster heavy: this bench has the pc next; waiting for its jobs to end: $(busy)" >&2; said=1; }`,
      "  sleep 1",
      "done",
      // every slot is ours, so nothing else can start; the next bench may take the gate and wait for us
      'exec {gate}>&-; locks="${held[*]}"',
    ];
  }
  if (kind === "bench") {
    // a bench never closes the pc (T516): the laptop side found every slot it knows of free; here, for `tryFor` seconds,
    // each second the gate for a moment (none while a --close-pc bench waits for it: next.lock) and every slot without
    // waiting: all free is an empty pc, taken whole at once; otherwise all let go again. Still not empty (a job from
    // elsewhere: CI, another laptop): BENCH_BUSY_MARK and exit, so the laptop lets its slots go and waits again
    const tries = Math.max(1, Math.round(Number(tryFor) || 1));
    return [...lines,
      "held=(); said=",
      `qw=$SECONDS`,
      `while [ $((SECONDS - qw)) -lt ${tries} ]; do`,
      "  reap",
      "  if flock -n $gate; then",
      "    if ! { exec {p}>\"$d/next.lock\"; flock -n $p; }; then exec {p}>&-",
      "    else exec {p}>&-",
      `      for ((i = 0; i < ${slots}; i++)); do`,
      '        exec {f}>"$d/$i.lock"',
      "        if flock -n $f; then held[i]=$f; else exec {f}>&-; fi",
      "      done",
      `      [ \${#held[@]} -eq ${slots} ] && break`,
      '      for f in "${held[@]}"; do exec {f}>&-; done; held=()',
      "    fi",
      "    flock -u $gate",
      "  fi",
      `  [ -n "$said" ] || { echo "ringmaster heavy: this bench is waiting for the pc to be empty: $(busy)" >&2; said=1; }`,
      "  sleep 1",
      "done",
      `if [ \${#held[@]} -ne ${slots} ]; then echo "${BENCH_BUSY_MARK}: $(busy)" >&2; exit ${BENCH_BUSY}; fi`,
      `for ((i = 0; i < ${slots}; i++)); do ${mark("$i")}; done`,
      '  echo "ringmaster heavy: the pc is empty; this bench has it whole" >&2',
      'exec {gate}>&-; locks="${held[*]}"',
    ];
  }
  const shareLines = share ? [
    // this job's waiting mark: suitewait-<pid> holding the project's name, flocked while it waits (a killed job's lock
    // goes with it, so a mark left behind isn't counted, and goes once it's a minute old). A blocking flock: another
    // job's waiting() may hold it for a moment, checking for a dead mark, between the create and this flock
    `proj=${q(project)}; exec {waitfd}>"$d/suitewait-$$"; echo "$proj" >&$waitfd; flock $waitfd`,
    // another project's waiting suite, by its live mark: prints its project
    'waiting() { local w p; for w in "$d"/suitewait-*; do [ -e "$w" ] && [ "$w" != "$d/suitewait-$$" ] || continue; { exec {p}<"$w"; } 2>/dev/null || continue; if flock -n $p; then exec {p}>&-; if [ -n "$(find "$w" -mmin +1 2>/dev/null)" ]; then rm -f "$w"; fi; continue; fi; exec {p}>&-; if [ "$(cat "$w" 2>/dev/null)" != "$proj" ]; then cat "$w"; return 0; fi; done; return 1; }',
  ] : [];
  return [...lines, ...shareLines,
    "slot=; said=; active_suites=",
    "while :; do",
    '  why="a bench is next: $(gatewho)"',
    "  if flock -w 2 $gate; then",
    '    exec {p}>"$d/next.lock"',
    "    if ! flock -n $p; then why=\"a bench is waiting for the pc\"; exec {p}>&-",
    "    else exec {p}>&-; reap",
    "      used=0; ours=0; suites=0; free=",
    `      for ((i = 0; i < ${slots}; i++)); do`,
    '        exec {p}>"$d/$i.lock"',
    '        if flock -n $p; then [ -n "$free" ] || free=$i',
    '        else k=suite; if [ -f "$d/$i.kind" ] && ! [ "$d/$i.who" -nt "$d/$i.kind" ]; then k=$(cat "$d/$i.kind" 2>/dev/null || echo suite); fi',
    `          if [ "$k" = ${q(kind)} ]; then used=$((used + 1)); fi`,
    '          if [ "$k" = suite ] || [ "$k" = files ] || [ "$k" = repeat ]; then suites=$((suites + 1)); fi',
    ...(share ? ['          if [ "$k" = suite ] && [ -f "$d/$i.proj" ] && ! [ "$d/$i.who" -nt "$d/$i.proj" ] && [ "$(cat "$d/$i.proj" 2>/dev/null)" = "$proj" ]; then ours=$((ours + 1)); fi'] : []),
    "        fi",
    "        exec {p}>&-",
    "      done",
    `      if [ -z "$free" ]; then why="every pc slot is busy: $(busy)"`,
    `      elif [ $used -ge ${cap} ]; then why="${cap} ${kind} jobs already run on the pc (its cap): $(busy)"`,
    ...(share ? [`      elif [ $ours -ge ${cap - 1} ] && o=$(waiting); then why="$proj has $ours of the pc's ${cap} suite places and $o's suite is waiting, so it goes first"`] : []),
    `      else exec {lock}>"$d/$free.lock"; if flock -n $lock; then slot=$free; active_suites=$((suites + 1)); ${mark("$slot")}; else exec {lock}>&-; fi; fi`,
    "    fi",
    "    flock -u $gate",
    "  fi",
    '  [ -n "$slot" ] && break',
    // once for each reason (its words before any ":"), so a job held back by its project's share after the cap says so
    '  [ "$said" = "${why%%:*}" ] || { echo "ringmaster heavy: waiting for the pc: $why" >&2; said=${why%%:*}; }',
    "  sleep 1",
    "done",
    'exec {gate}>&-; locks=$lock',
    ...(share ? ['rm -f "$d/suitewait-$$"; exec {waitfd}>&-'] : []),
  ];
}

/**
 * A held PC slot whose job's laptop side is gone (T117). A job marks each slot it takes with <i>.job: "<laptop
 * host>:<laptop pid> <script pid> <its start time> [<the command's group>]". A job from the same laptop whose pid isn't among that
 * laptop's live jobs (`live`: the job cards it sent, see jobs()) has left the slot held with nothing connected. `reap`
 * frees such a slot for the next job that wants one: TERM to the job's script, only while it is the process it
 * recorded (pid and start time) and still holds the slot's lock, and to the job's group; KILL after 5 s, the script
 * checked again. Never another process with the lock file open (a job polling for the slot). Then one line in <dir>/freed.log and on this job's stderr. Left alone: a slot whose lock is
 * free, a .job older than the slot's .who (another tool took the slot since), one from another laptop, and one written
 * in the 30 s before this script started (a job newer than `live`). With no job id sent, `reap` does nothing.
 */
export function reapLines({ slots = 1, job = "", live = [] } = {}) {
  if (!job) return ["reap() { :; }"];
  return [
    // a process's start time (clock ticks since boot, /proc/<pid>/stat field 22): a reused pid has another
    'pst() { local s; s=$(cat "/proc/$1/stat" 2>/dev/null) || return 0; s=${s##*) }; set -- $s; echo "${20}"; }',
    `jobid=${q(job)}; live=${q(" " + live.join(" ") + " ")}; t0=$(date +%s); mine=; mest=$(pst $$)`,
    // the processes with a file open: /proc/<pid>/fd/<n> links to it
    'holders() { find /proc/[0-9]*/fd -maxdepth 1 -lname "$(readlink -f "$1")" 2>/dev/null | cut -d/ -f3 | sort -u || :; }',
    "reap() {",
    `  local i p j spid pg pids k; for ((i = 0; i < ${slots}; i++)); do`,
    '    [ -n "${held[i]:-}" ] && continue',
    '    [ -f "$d/$i.job" ] || continue; [ "$d/$i.who" -nt "$d/$i.job" ] && continue',
    '    j=; spid=; sst=; pg=; read -r j spid sst pg < "$d/$i.job" || true',
    '    [ "${j%%:*}" = "${jobid%%:*}" ] && [ "$j" != "$jobid" ] || continue',
    '    [[ "$live" == *" $j "* ]] && continue',
    '    [ "$(stat -c %Y "$d/$i.job")" -lt $((t0 - 30)) ] || continue',
    '    exec {p}>"$d/$i.lock"; if flock -n $p; then exec {p}>&-; continue; fi; exec {p}>&-',
        // only the job's own script: the process it recorded (same start time), still holding the slot's lock; never another
    // process with the lock file open (a job polling for the slot, any project's)
    '    [[ "$spid" =~ ^[0-9]+$ ]] && [ -n "$sst" ] && [ "$(pst "$spid")" = "$sst" ] || continue',
    '    holders "$d/$i.lock" | grep -qx "$spid" || continue',
    '    kill -TERM "$spid" 2>/dev/null || :; if [ -n "$pg" ]; then kill -TERM -- "-$pg" 2>/dev/null || :; fi',
    '    for ((k = 0; k < 50; k++)); do exec {p}>"$d/$i.lock"; if flock -n $p; then exec {p}>&-; break; fi; exec {p}>&-; sleep 0.1; done',
    '    if [ "$(pst "$spid")" = "$sst" ]; then kill -KILL "$spid" 2>/dev/null || :; fi; if [ -n "$pg" ]; then kill -KILL -- "-$pg" 2>/dev/null || :; fi',
    '    echo "$(date -u +%FT%TZ) freed pc slot $i, $(cat "$d/$i.who" 2>/dev/null || echo "no .who"): its laptop side ($j) is gone; stopped $spid${pg:+ and group $pg}" >> "$d/freed.log"',
    '    echo "ringmaster heavy: freed pc slot $i, $(cat "$d/$i.who" 2>/dev/null || echo "no .who"): its laptop side ($j) is gone; stopped $spid${pg:+ and group $pg}" >&2',
'    rm -f "$d/$i.job"',
    "  done",
    "  return 0",
    "}",
  ];
}

/**
 * Ties the job to its ssh (T117), the PC script's first lines. A watcher reads the script's stdin (the ssh channel,
 * which the laptop keeps open and never writes to) and when it ends (the ssh dropped, or the laptop's `ringmaster heavy`
 * is gone) TERMs the script, KILLing it 10 s later. However the script ends (the command's end, a failure under set -e,
 * TERM, HUP, INT), its EXIT trap runs stopjob: TERM to the command's process group and session (runLines starts it in
 * its own) and to whatever carries the job's tag in its environment (RINGMASTER_HEAVY_TAG: a server that setsid'd or
 * double-forked out of the group still has it), KILL to what is left after 5 s, servers it started included. The script's own shell, which holds the slot
 * locks, is never in that group.
 */
export const guardLines = () => [
  "job=; me=$$; watch=; timer=; jobtmp=; tag=rmh-$$-$RANDOM$RANDOM",
  // what carries the job's tag in its environment: what left the group and session (setsid, a daemon's double fork)
  "marked() { grep -lzsx \"RINGMASTER_HEAVY_TAG=$tag\" /proc/[0-9]*/environ 2>/dev/null | sed -n 's#^/proc/\\([0-9]*\\)/environ$#\\1#p' || :; }",
  // every kill may find nothing to kill: `|| :` keeps set -e from ending the script there
  'stopjob() { [ -n "$job" ] && [ "$job" != "$me" ] || return 0; kill -TERM -- "-$job" 2>/dev/null || :; pkill -TERM -s "$job" 2>/dev/null || :; kill -TERM $(marked) 2>/dev/null || :; local k; for ((k = 0; k < 50; k++)); do { pgrep -s "$job" >/dev/null || [ -n "$(marked)" ]; } || break; sleep 0.1; done; kill -KILL -- "-$job" 2>/dev/null || :; pkill -KILL -s "$job" 2>/dev/null || :; kill -KILL $(marked) 2>/dev/null || :; job=; }',
  // the job's own temp folder (T882, diskLines), once nothing of the job runs; a folder it made read-only goes too (folders
  // only: a file may be a hard link to one elsewhere)
  'droptmp() { [ -n "$jobtmp" ] || return 0; rm -rf -- "$jobtmp" 2>/dev/null || { find "$jobtmp" -type d -exec chmod u+rwx {} \\; 2>/dev/null; rm -rf -- "$jobtmp" 2>/dev/null; } || :; jobtmp=; }',
  `trap 's=$?; stopjob; droptmp; for w in $watch $timer; do pkill -P "$w" 2>/dev/null || :; kill "$w" 2>/dev/null || :; done; exit $s' EXIT`,
  "trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM",
  "exec {hin}<&0",
  '( cat <&$hin >/dev/null 2>&1; kill -TERM "$me" 2>/dev/null; sleep 10; kill -KILL "$me" 2>/dev/null ) >/dev/null 2>&1 & watch=$!',
];

/** The end of a PC job: the command in its own session and process group (setsid: a subshell started with & is never a
 *  group leader, so setsid doesn't fork and the group is $job), with the lock fds ($locks) and the ssh's stdin closed,
 *  so nothing it leaves behind can hold a slot. Each slot it marked gets the group in its .job. The script's shell keeps
 *  the locks, waits, stops whatever the command left in its group, and exits with the command's code.
 *  `limit` (seconds, T360): a timer, started with the command and holding no lock or stdin, sends the script USR1 at
 *  the limit, only while the script is still its parent (a script killed outright leaves it orphaned: its pid may be
 *  another process's by then); its trap says so and exits LIMIT, so the EXIT trap stops the command's group (and the timer, on any end)
 *  and the slot's lock goes with the script. */
export const runLines = (cmd, limit = 0, token = "") => [
  // with perl there (T590), the command runs under SIG_WAIT, which says in $sigf when a signal ended it: bash's own
  // wait gives 143 both for `exit 143` and for a SIGTERM, and only the second is a run that didn't run to its end
  ...(token ? ['sigf=; if command -v perl >/dev/null 2>&1; then sigf=$(mktemp); fi'] : []),
  `( for n in $locks \${hin:-}; do eval "exec $n>&-"; done; export RINGMASTER_HEAVY_TAG="$tag"; ${token ? `if [ -n "$sigf" ]; then exec setsid perl -e ${q(SIG_WAIT)} "$sigf" ${cmd.map(q).join(" ")}; fi; ` : ""}exec setsid ${cmd.map(q).join(" ")} ) </dev/null & job=$!`,
  'for i in ${mine:-}; do echo "$jobid $$ ${mest:-} $job" > "$d/$i.job"; done',
  ...(limit > 0 ? [
    `trap 'echo "ringmaster heavy: the job ran past its limit (${minWords(limit)}); stopping it" >&2; exit ${LIMIT}' USR1`,
    `( for n in $locks \${hin:-}; do eval "exec $n>&-"; done; t=$BASHPID; sleep ${Math.max(1, Math.round(limit))}; [ "$(ps -o ppid= -p "$t" | tr -d " ")" = "$me" ] && kill -USR1 "$me" ) </dev/null >/dev/null 2>&1 & timer=$!`,
  ] : []),
  'rc=0; wait "$job" || rc=$?',
  // the command ended by itself: a USR1 from here on is ignored, not taken for the limit
  ...(limit > 0 ? ["trap '' USR1"] : []),
  // the command ran to its end (T530): the line with this run's token, which only this script's text holds (never exported)
  // on a line of its own: printf's leading newline ends a last stderr write that had none, or the mark would be glued to it
  // and, when a signal ended it, which one (T590: " sig=TERM"): the laptop counts that run as not run to its end
  ...(token ? [
    'sig=; if [ -n "${sigf:-}" ]; then [ ! -s "$sigf" ] || sig=$(kill -l "$(cat "$sigf")" 2>/dev/null || cat "$sigf"); rm -f "$sigf"; fi',
    `printf '\\n%s %s rc=%s%s\\n' "${JOB_END_MARK}" "${token}" "$rc" "\${sig:+ sig=$sig}" >&2`,
  ] : []),
  "stopjob",
  // the PC's disk (T882): the checkout and the bare repo packed when due (diskLines); a script without it skips this
  "! declare -F endjob >/dev/null || endjob || :",
  'exit "$rc"',
];

/** The PC's disk (T882). Below LOW_GB free a job warns and the PM is rung, once until LOW_END_GB is free again; below
 *  FULL_GB every checkout of the project nobody uses is packed before the job. No job is refused. */
export const LOW_GB = 50, LOW_END_GB = 60, FULL_GB = 10;
/** When history is packed (T882): a checkout or the bare repo past this many packs or loose objects. A checkout is
 *  packed once whatever its counts, at its first job with shared objects; the bare repo at most once a day. */
export const PACK_AT = { packs: 20, loose: 2000, barePacks: 20, bareLoose: 5000 };
/** The line the PC side writes at a job's start with its free space, in GB. */
export const PC_FREE_MARK = "ringmaster heavy: the pc's free disk space:";
/** Names in /tmp only this harness gives (T882), as find's extended regex after the folder: a job's temp folder
 *  (rmh-<its script's pid>-…) and its tests' own, ringmaster-<what>-…, from before jobs had one. The tests' other names
 *  (t406-…, board-test-…) could be another project's, so they stay. */
const TMP_NAMES = "(rmh-[0-9]+|ringmaster-[a-z0-9-]+)-[A-Za-z0-9]{6}";

/**
 * The PC script's disk functions (T882), defined once the job has its slot. The checkouts are clones of the bare repo
 * that borrow its objects (git's alternates), so none keeps a copy:
 * - keep: every ref of a checkout, and its HEAD, under refs/keep/<checkout>/ in the bare repo, so the bare repo never
 *   prunes an object a checkout still needs;
 * - share: an older checkout (its own full copy) starts borrowing, its refs kept first;
 * - pack: a checkout's own objects packed, without what the bare repo has. Its reflog goes first: it holds every past
 *   job's snapshot. Run only under the checkout's own lock, .git/heavy-use (the slot locks don't name a checkout: the
 *   laptop's slot picks the folder, the PC's lock is another number);
 * - packbare: the bare repo's gc, pruning what nothing has reached for a day. git's own stops for good at gc.log ("too
 *   many unreachable loose objects"), so that file goes first. It can take minutes, so it runs beside the job's end,
 *   under a lock of its own and holding none of the job's; git gc is safe beside a push or a fetch;
 * - slotof: whether a folder is one of this project's checkouts: a real folder cloned from the bare repo, whatever its name;
 *   share, keep and pack touch no folder that isn't one;
 * - tidytmp: what jobs left in /tmp, by name (TMP_NAMES), with nothing in it written for a day and no process using it.
 *   What can't be looked through stays.
 * HEAVY_TMP stands in for /tmp in tests.
 */
export const diskLines = ({ dir, r = repo() } = {}) => [
  `bare=~/${r}.git; tmp=\${HEAVY_TMP:-/tmp}`,
  "freegb() { df -Pk \"$HOME\" 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }'; }",
  // beside the job: in its own session, holding none of its locks, its output nowhere
  'beside() { ( for n in $locks ${hin:-}; do eval "exec $n>&-"; done; exec setsid nice -n 10 bash -c "$@" ) </dev/null >/dev/null 2>&1 & }',
  // the packs and loose objects of a repo: "<packs> <loose>"
  "counts() { git -C \"$1\" count-objects -v 2>/dev/null | awk '/^count:/ { l = $2 } /^packs:/ { p = $2 } END { print p + 0, l + 0 }'; }",
  'keep() { git -C "$bare" fetch -q --no-auto-gc --no-tags --no-write-fetch-head --prune "$1" "+refs/*:refs/keep/${1##*/}/*" "+HEAD:refs/keep/${1##*/}/HEAD"; }',
  'share() { local a="$1/.git/objects/info/alternates"; if ! grep -qxF "$bare/objects" "$a" 2>/dev/null; then keep "$1" || return 1; mkdir -p "${a%/*}"; echo "$bare/objects" >> "$a"; fi; git -C "$1" config gc.auto 0; }',
  // a job of an older harness doesn't hold .git/heavy-use: its processes are in the folder
  // (this shell must be on the list: with no list nothing is known to be idle)
  "idle() { local nl=$'\\n' at d; d=$(cd \"$1\" && pwd -P) || return 1; at=\"$nl$(find /proc/[0-9]*/cwd -maxdepth 0 -printf '%l\\n' 2>/dev/null)$nl\"; [[ \"$at\" == *\"$nl$(pwd -P)$nl\"* && \"$at\" != *\"$nl$d\"[/$nl]* ]]; }",
  // a checkout's loose copies of what the bare repo holds loose too: git's own repack leaves those
  `dupes() { ( cd "$1/objects" && find . -type f -regex './[0-9a-f][0-9a-f]/[0-9a-f]*' | sed 's|^\\./||; s|/||' | git -C "$bare" cat-file --batch-check='%(objectname)' | awk 'NF == 1 { print substr($1, 1, 2) "/" substr($1, 3) }' | xargs -r rm -f -- ); }`,
  "pack() {",
  '  local c=$1 g="$1/.git" p=0 l=0 t=$SECONDS',
  '  read -r p l < <(counts "$c") || :',
  `  if [ -e "$g/heavy-packed" ] && [ "$p" -le "\${2:-${PACK_AT.packs}}" ] && [ "$l" -le "\${3:-${PACK_AT.loose}}" ]; then return 0; fi`,
  '  if keep "$c" && git -C "$c" reflog expire --expire=now --expire-unreachable=now --all && nice -n 10 git -C "$c" repack -q -a -d -l && nice -n 10 git -C "$c" prune --expire=1.day.ago && dupes "$g" && touch "$g/heavy-packed"; then',
  '    echo "ringmaster heavy: packed ~/${c##*/} in $((SECONDS - t)) s ($p packs, $l loose objects before)" >&2',
  '  else echo "ringmaster heavy: couldn\'t pack ~/${c##*/}; the next job there tries again" >&2; return 1; fi',
  "}",
  "packbare() {",
  "  local p=0 l=0 f",
  '  read -r p l < <(counts "$bare") || :',
  `  [ -e "$bare/gc.log" ] || [ "$p" -gt ${PACK_AT.barePacks} ] || [ "$l" -gt ${PACK_AT.bareLoose} ] || return 0`,
  '  [ -z "$(find "$bare/heavy-packed" -mmin -1440 2>/dev/null)" ] || return 0',
  // a gc writes the new pack before the old ones go
  `  f=$(freegb); [ "\${f:-0}" -ge ${FULL_GB} ] || return 0`,
  `  beside 'exec {b}>>"$1/heavy-pack.lock"; flock -n "$b" || exit 0; touch "$1/heavy-packed"; rm -f "$1/gc.log"; git -C "$1" gc -q --prune=1.day.ago' packbare "$bare"`,
  "}",
  `endjob() { cd "$HOME"; if slotof ~/${dir}; then share ~/${dir} && keep ~/${dir} || :; pack ~/${dir} || :; fi; packbare; }`,
  `slotof() { [ ! -L "$1" ] && [ ! -L "$1/.git" ] && [ ! -L "$1/.git/objects" ] && [ ! -L "$1/.git/objects/info" ] && [ ! -L "$1/.git/objects/info/alternates" ] && [ -O "$1/.git/objects" ] && [ -d "$1/.git/objects" ] && [ "$(git -C "$1" config --local remote.origin.url 2>/dev/null)" = "$bare" ]; }`,
  "tidytmp() {",
  // under the test runner, never the machine's real /tmp: only a test's own stand-in for it (its runs once swept the PC's)
  `  [ "$(readlink -f "$tmp")" != "$(readlink -f /tmp)" ] || [ -z "\${VITEST:-}${process.env.VITEST ? "1" : ""}" ] || return 0`,
  `  beside ${q([
    `mkdir -p ${pcLockWord()}; exec {b}>>${pcLockWord()}/tidy.lock; flock -n "$b" || exit 0`,
    // whose output folder is whose (ownOut): none is a job's a week later
    `find ${pcLockWord()} -maxdepth 1 -type f -name "out-*" -mmin +10080 -delete`,
    // every folder and file a process has open or works in, a line each
    'nl=$\'\\n\'; used="$nl$(find /proc/[0-9]*/cwd /proc/[0-9]*/fd -maxdepth 1 -type l -printf "%l\\n" 2>/dev/null)$nl"',
    // no list of them (this very shell isn't on it): nothing is known to be unused
    '[[ "$used" == *"$nl$(pwd -P)$nl"* ]] || exit 0; me=$(id -un) || exit 0',
    `find "$1" -mindepth 1 -maxdepth 1 -user "$me" -type d -mmin +1440 -regextype posix-extended -regex "$1/${TMP_NAMES}" -print0 | while IFS= read -r -d "" x; do`,
    // a job's folder carries its script's pid: one still running keeps it. Its own name only: a folder on the way there
    // can be a running job's too (T890: the tests' stand-in for /tmp is inside their job's TMPDIR)
    '  n=${x##*/}; p=${n#rmh-}; [ "$p" = "$n" ] || ! kill -0 "${p%%-*}" 2>/dev/null || continue',
    '  [[ "$used" != *"$nl$x"[/$nl]* ]] && new=$(find "$x" \\( -mmin -1440 -o ! -user "$me" \\) -print -quit 2>/dev/null) && [ -z "$new" ] || continue',
    '  rm -rf -- "$x"',
    "done",
  ].join("\n"))} tidytmp "$(readlink -f "$tmp")"`,
  "}",
];
/** The disk's part of a job's start (T882), after its slot: the free space said, the sweep of /tmp, the job's own temp
 *  folder (TMPDIR: gone with the job, guardLines' trap), and under FULL_GB every checkout nobody uses packed. */
export const diskStartLines = ({ r = repo() } = {}) => [
  "gb=$(freegb) || :",
  `[ -z "$gb" ] || echo "${PC_FREE_MARK} $gb GB" >&2`,
  "tidytmp",
  'if jobtmp=$(mktemp -d "$tmp/rmh-$$-XXXXXX" 2>/dev/null); then export TMPDIR="$jobtmp"; else jobtmp=; fi',
  `if [ -n "$gb" ] && [ "$gb" -lt ${FULL_GB} ]; then`,
  `  echo "ringmaster heavy: under ${FULL_GB} GB: packing this project's checkouts before the job" >&2`,
  `  for c in ~/${r} ~/${r}-[0-9]*; do`,
  `    [[ "\${c##*/${r}}" =~ ^(-[0-9]+)?$ ]] && slotof "$c" || continue`,
  '    ( exec {u}>>"$c/.git/heavy-use"; flock -n "$u" && idle "$c" || exit 0; share "$c" && pack "$c" 1 100 ) || :',
  "  done",
  '  gb=$(freegb) || :; echo "ringmaster heavy: $gb GB free after packing" >&2',
  "fi",
];


/** The command's parent on the PC (T590), run as `perl -e SIG_WAIT <file> <command…>`: it ignores the stop signals
 *  itself (the command keeps the default ones), waits for the command and exits with its code, 128 + the signal's
 *  number when a signal ended it, after writing that number to <file>. A command it can't start is 127 (not found) or
 *  126, as the shell's exec. */
export const SIG_WAIT = [
  "my $f = shift; my @s = qw(INT TERM HUP QUIT); $SIG{$_} = 'IGNORE' for @s;",
  "my $p = fork; if (!defined $p) { print STDERR \"ringmaster heavy: couldn't start the command: $!\\n\"; exit 126 }",
  "if (!$p) { $SIG{$_} = 'DEFAULT' for @s; exec { $ARGV[0] } @ARGV; print STDERR \"ringmaster heavy: $ARGV[0]: $!\\n\"; exit($!{ENOENT} ? 127 : 126) }",
  "1 while waitpid($p, 0) < 0 && $!{EINTR};",
  "my $w = $?; if ($w & 127) { if (open(my $h, '>', $f)) { print $h ($w & 127); close $h } exit 128 + ($w & 127) } exit($w >> 8);",
].join(" ");

/** The line the PC side writes once the command has ended by itself (T530), with the run's token (endToken: made by
 *  heavy, written into the script's text, never exported, so a test's output won't hold it by chance; a command set on
 *  it could still read it from bash's argv, which gains it nothing: the line's rc must match the exit ssh brings back)
 *  and its exit code. The laptop counts a PC run as run to its end only on this line with that exit (pcEnded). */
export const JOB_END_MARK = "ringmaster heavy: the job ended";
export const endToken = () => crypto.randomBytes(12).toString("hex");
/** The exit code the PC side's end line gives for `token` in `text` (stderr, possibly in chunks), or null with none.
 *  The last one counts. */
export function pcEnded(text, token) {
  if (!token) return null;
  const re = new RegExp(`^${JOB_END_MARK} ${token} rc=(\\d+)(?: sig=\\w+)?$`, "gm");
  let m, rc = null;
  while ((m = re.exec(text))) rc = Number(m[1]);
  return rc;
}
/** The signal that ended the command, by the PC side's end line for `token` in `text` ("TERM"), or null: it ended by
 *  itself, or no end line (T590). The last line counts, as pcEnded's. */
export function pcSignal(text, token) {
  if (!token) return null;
  const re = new RegExp(`^${JOB_END_MARK} ${token} rc=\\d+(?: sig=(\\w+))?$`, "gm");
  let m, sig = null;
  while ((m = re.exec(text))) sig = m[1] ?? null;
  return sig;
}

/** The line the PC side writes right before the command starts (T493 round 2): the laptop stops watching for marks
 *  there, so the job's own output (a test printing these lines) never moves a mark. */
export const JOB_START_MARK = "ringmaster heavy: starting the job";

/** The PC-side wait for a quiet PC (T478), after the slot is taken and before the command starts: while the PC's 1-minute
 *  load is over its thread count, poll (10 s) and say so once; start when it falls, or at the ceiling (15 min) saying so.
 *  A bench has the PC to itself and skips it. It runs before the limit's timer, so it never counts against --limit.
 *  The load file, thread count, poll and ceiling (seconds) come from HEAVY_LOADAVG, HEAVY_THREADS, HEAVY_LOAD_POLL and
 *  HEAVY_LOAD_CEIL when set, so a test stubs them. */
export const QUIET_WAIT_MARK = "ringmaster heavy: waiting: the PC is busy";
/** The lines that end the quiet wait (T493): the load fell, or the ceiling passed. One of them always follows QUIET_WAIT_MARK. */
export const QUIET_END_MARKS = ["ringmaster heavy: the PC is quiet again", "ringmaster heavy: the PC is still busy after"];
export const loadWaitLines = (kind = "suite") => kind === "bench" ? [] : [
  'lf=${HEAVY_LOADAVG:-/proc/loadavg}; th=${HEAVY_THREADS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 0)}',
  'load1() { cut -d" " -f1 "$lf" 2>/dev/null || true; }',
  'busy_pc() { awk -v l="$(load1)" -v t="$th" \'BEGIN { exit !(t + 0 > 0 && l + 0 > t + 0) }\'; }',
  "if busy_pc; then",
  `  echo "${QUIET_WAIT_MARK} (load $(load1) on $th threads)" >&2; w0=$SECONDS; ceil=\${HEAVY_LOAD_CEIL:-900}; capped=`,
  '  while busy_pc; do',
  `    if [ $((SECONDS - w0)) -ge "$ceil" ]; then echo "${QUIET_END_MARKS[1]} $((ceil / 60)) min (load $(load1) on $th threads); starting anyway" >&2; capped=1; break; fi`,
  '    sleep "${HEAVY_LOAD_POLL:-10}"',
  "  done",
  // the loop ended without the ceiling, so the load fell: say so always, so the laptop sees the wait's end (T493)
  `  [ -n "$capped" ] || echo "${QUIET_END_MARKS[0]} (load $(load1) on $th threads); starting" >&2`,
  "fi",
];

/** The line the PC side writes once it has its slot (T376), so the laptop tells the wait for it from the run. */
export const PC_SLOT_MARK = "ringmaster heavy: got a pc slot; running";

/** The script the PC runs: take a PC-side slot (`locks`, slotLockLines' options: a bench every slot), check out the
 *  pushed commit in the laptop slot's checkout, install if the lockfile changed, run the command. `shareThreads` (T357):
 *  the suite cap; the command gets TEST_WORKERS = the PC's threads (nproc) over it, at least 1, so the suites the cap
 *  lets run at once never ask for more threads than the PC has. */
export function remoteScript({ cwdRel, cmd, env, out, slot = 0, locks = {}, label, job = "", live = [], r = repo(), install = CONFIG.heavy?.install, shareThreads = 0, limit = 0, token = "", sent = "" }) {
  const dir = slotDir(slot, r);
  // the dependencies: the config's command (at the root), else by the lockfile there is, in the root and in each folder
  // one level down that has its own (ringmaster's board/, T331); run when any of those lockfiles changed
  const byLock = 'if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile --reporter=silent; elif [ -f package-lock.json ]; then npm ci --silent; fi';
  const how = install || `for f in "\${dirs[@]}"; do echo "ringmaster heavy: installing in $f/" >&2; ( cd "$f" && ${byLock} ) || exit; done`;
  const lines = [
    "set -e",
    ...guardLines(),
    ...slotLockLines({ label, job, live, ...locks }),
    `echo ${q(PC_SLOT_MARK)} >&2`,
    ...diskLines({ dir, r }),
    ...diskStartLines({ r }),
    // A failed upload or a stop before checkout can strand a resume folder.
    `find "$HOME" -mindepth 1 -maxdepth 1 -type d -name '.heavy-seed-*' -mmin +1439 -exec rm -rf -- {} + || :`,
    'export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null',
    // ~/.local/bin, where Claude Code installs itself (plugin tests, T298): a plain ssh command's PATH lacks it
    // appended, so nvm's node and pnpm still come first
    'export PATH="$PATH:$HOME/.local/bin"',
    `[ -d ~/${dir}/.git ] || git clone -q --shared ~/${r}.git ~/${dir} 2>/dev/null`,
    `cd ~/${dir}`,
    // the checkout is this job's until its end (T882): packing takes the same lock
    'exec {usefd}>>.git/heavy-use; flock -n "$usefd" || { echo "ringmaster heavy: waiting: this checkout is being packed" >&2; flock "$usefd"; }; locks+=" $usefd"',
    // before the fetch: a checkout that borrows the bare repo's objects fetches none
    `if ! slotof ~/${dir}; then echo "ringmaster heavy: ~/${dir} isn't a plain clone of ~/${r}.git: its objects are left as they are" >&2; else ! git rev-parse -q --verify HEAD >/dev/null || share ~/${dir} || echo "ringmaster heavy: ~/${dir} couldn't share the bare repo's objects; it keeps its own copy" >&2; fi`,
    `git fetch -q ~/${r}.git ${slotRef(slot)}`,
    "git checkout -q -f --detach FETCH_HEAD",
    `git -C "$bare" update-ref refs/keep/${dir}/HEAD "$(git rev-parse HEAD)" || echo "ringmaster heavy: couldn't note ~/${dir}'s commit in ~/${r}.git; the job's end tries again" >&2`,
    "git clean -q -ffdx -e node_modules",
    // the lockfiles: the root's and those one folder down; the [p] keeps a missing one out under nullglob
    "shopt -s nullglob; lfs=([p]npm-lock.yaml [p]ackage-lock.json */[p]npm-lock.yaml */[p]ackage-lock.json); shopt -u nullglob",
    // their names and contents, so a lockfile appearing, going or changing anywhere among them changes the hash
    `h=$(for f in \${lfs[@]+"\${lfs[@]}"}; do echo "== $f"; cat "$f"; done | sha256sum | cut -d' ' -f1)`,
    // the folders to install in: each with a lockfile, once (. for the root's); with the config's command, the root alone
    install ? "dirs=(.)" : `dirs=(); for f in \${lfs[@]+"\${lfs[@]}"}; do d=.; if [[ "$f" == */* ]]; then d=\${f%/*}; fi; if [[ " \${dirs[*]} " != *" $d "* ]]; then dirs+=("$d"); fi; done`,
    // one of them with no node_modules installs too (a new slot, a folder new since the last install)
    'fresh=1; for f in "${dirs[@]}"; do [ -d "$f/node_modules" ] || fresh=; done',
    'if [ -z "$fresh" ] || [ "$(cat .git/heavy-lockfile 2>/dev/null)" != "$h" ]; then',
    `  echo "ringmaster heavy: installing (the lockfile changed)" >&2; ( ${how} ) >&2; echo "$h" > .git/heavy-lockfile`,
    "fi",
  ];
  if (out) {
    const make = out.inRepo ? `mkdir -p ~/${q(out.remote)}` : (out.remote.startsWith("/tmp/") ? `[[ "$(readlink -f -- ${q(out.remote)})" != "$(readlink -f /tmp)"/?* ]] || rm -rf -- ${q(out.remote)}; ` : "") + `mkdir -p ${q(out.remote)}`;
    // under the lock dropOut takes, with this job's token once the folder is its own (T882)
    if (out.owner) lines.push(`exec {outfd}>>${ownOut(out.remote)}; flock "$outfd"`, make, `echo ${q(out.owner)} "$(${whichOut(out.remote)})" > ${ownOut(out.remote)}`, "exec {outfd}>&-");
    else lines.push(make);
    lines.push(`export HEAVY_OUT=${out.inRepo ? "~/" : ""}${q(out.remote)}`);
    if (out.seed) lines.push(
      `rsync -a --checksum --safe-links ~/${q(out.seed)}/ "$HEAVY_OUT/"`,
      `rm -rf ~/${q(out.seed)}`,
    );
    // Recovery waits for this shell's EXIT trap (stopjob) to finish. The
    // command and timer close the extra descriptor along with the slot locks.
    if (out.captureId) lines.push(
      'exec {capturefd}>>.git/heavy-capture; flock "$capturefd"; locks+=" $capturefd"',
      `echo ${q(out.captureId)} > .git/heavy-capture`,
    );
  }
  // --in (T1042): the folder sent for this job, into the job's own temp folder, which goes with it
  if (sent) lines.push('[ -n "$jobtmp" ] || { echo "ringmaster heavy: no temp folder for --in" >&2; exit 75; }', `mv ~/${q(sent)} "$jobtmp/in"`, 'export HEAVY_IN="$jobtmp/in"');
  lines.push(`cd ${q(cwdRel || ".")}`);
  lines.push(...loadWaitLines(locks.kind));
  lines.push("export " + Object.entries(env).map(([k, v]) => `${k}=${q(v)}`).join(" "));
  if (shareThreads) lines.push(`div=\${active_suites:-${shareThreads}}; if [ "$div" -gt ${shareThreads} ]; then div=${shareThreads}; fi; if [ "$div" -le 1 ]; then w=$(( ($(nproc) * 3) / 4 )); else w=$(( $(nproc) / div )); fi; export TEST_WORKERS=$(( w > 0 ? w : 1 ))`);
  lines.push(`echo ${q(JOB_START_MARK + (token ? ` ${token}` : ""))} >&2`); // the token: an install can't print it (quietWatch)
  lines.push(...runLines(cmd, limit, token));
  return lines.join("\n");
}

/**
 * A running job stopped on the laptop (T350): SIGINT, SIGTERM or SIGHUP to this process, or its terminal closing. The
 * job's child (ssh for a PC job, the command for a laptop one) gets the same signal, SIGKILL if it's still there after
 * STOP_GRACE_MS; ssh ending closes the PC side's stdin, so its watcher stops the job and frees its slot there (guardLines).
 * `stopped` is the exit code heavy then ends with: 128 + the signal's number.
 */
const STOP_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const STOP_GRACE_MS = 5000;
let running = null, stopped = 0, stoppedAt = null;
/** How run()'s last child ended: { code, sig } or { error } (it didn't start). */
let lastEnd = null;

/**
 * The run's result for HEAVY_RESULT (T530): whether the command itself ran to its end on its machine and exited by
 * itself. `outcome` is { ran: true, code, machine } once heavy saw that, else { ran: false, why } in plain words (null:
 * nothing said yet); a not-run says `taken` when the job reached its machine (the PC took its slot, or the laptop
 * started the command) before it ended, so the landing queue rings only for those (a PC that never took it rings
 * nothing). At heavy's exit (every ending it owns goes through process.exit), writeResult writes the file:
 * ran only when the exit is the command's code; a missing or unreadable file (heavy was killed) is not run.
 */
let outcome = null, resultEntry = null;
const notRun = (why, taken = false) => { outcome = { ran: false, why, ...(taken ? { taken: true } : {}) }; };
const ranTo = (code, machine) => { outcome = { ran: true, code, machine }; };
function writeResult(exit) {
  const f = process.env.HEAVY_RESULT;
  if (!f) return;
  const ran = outcome?.ran && outcome.code === exit;
  const body = ran ? { ...(resultEntry ?? {}), ran: true, code: exit, machine: outcome.machine, secs: resultEntry?.secs ?? null }
    : { ran: false, ...(outcome?.ran === false && outcome.taken ? { taken: true } : {}), why: outcome?.ran === false ? outcome.why : outcome?.ran ? `heavy exited ${exit}, not the command's ${outcome.code}` : `heavy ended (exit ${exit}) before the command ran` };
  if (outcome?.pcDown) body.pcDown = true;
  // Artifact transfer is independent of the command's exit status.
  if (outcome?.filesReturned !== undefined) body.filesReturned = outcome.filesReturned;
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(body) + "\n"); } catch {}
}
/**
 * A run's verdict from its HEAVY_RESULT file (T530): green (ran, exit 0), red (ran, any other exit, a command's own
 * 75, 76 or 124 included) or unrun with its why and `taken` (the job reached its machine first; see notRun) (heavy says it didn't run to its end, or left no file: it was killed).
 * The only way callers tell a run's verdict: never from heavy's stderr.
 */
export function verdictOf(file) {
  let r = null;
  try { r = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  if (!r || typeof r !== "object") return { state: "unrun", taken: false, why: "heavy left no result: it was killed or never started" };
  if (r.ran !== true || !Number.isInteger(r.code)) return { state: "unrun", taken: r.taken === true, why: typeof r.why === "string" && r.why ? r.why : "the command didn't run to its end" };
  return r.code === 0 ? { state: "green", code: 0 } : { state: "red", code: r.code };
}
/**
 * `ringmaster heavy <label> --kind suite --on <on> sh -c <cmd>` at `commit`, waited for, with its verdict (verdictOf):
 * { state, why?, code, text, stdout, stderr }. The landing queue (core/suite.mjs) and a PR's check (core/pr.mjs) run
 * the PC this way. HEAVY_LANDS (T988): its pass lets work land, so it never goes to a computer that was added, whatever
 * a project's settings name.
 */
export function runHeavy(label, cmd, { commit, on = "pc", cwd, env = process.env } = {}) {
  const f = path.join(lockDir(), `heavy-result-${process.pid}-${crypto.randomBytes(6).toString("hex")}.json`);
  let r;
  try {
    r = spawnSync("node", [fileURLToPath(import.meta.url), label, "--kind", "suite", "--on", on, "sh", "-c", cmd], { cwd, env: { ...env, HEAVY_COMMIT: commit, HEAVY_RESULT: f, HEAVY_LANDS: "1" }, encoding: "utf8", maxBuffer: 256 << 20 });
    const v = r.error ? { state: "unrun", why: `heavy couldn't run: ${r.error.message}` } : verdictOf(f);
    return { ...v, code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", text: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
  } finally { rm(f); }
}
// Keep the signal handler responsive during recovery. Kill the whole local
// transfer group so a stalled ssh child cannot hold a pipe open past the bound.
let cancelRecovery;
async function recoverFiles(bin, args, timeout) {
  const child = spawn(bin, args, { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  cancelRecovery = () => {
    if (child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch {}
  };
  const timer = setTimeout(cancelRecovery, timeout);
  try {
    let stdout = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    const status = await new Promise(resolve => {
      child.once("error", () => resolve(null));
      child.once("close", resolve);
    });
    return { status, stdout };
  } finally {
    clearTimeout(timer);
    cancelRecovery = null;
  }
}

function stopRunning(sig) {
  if (stopped) return cancelRecovery?.();
  stopped = STOP_CODES[sig];
  stoppedAt = mono();
  console.error(`ringmaster heavy: stopped (${sig}); stopping the job`);
  const c = running;
  if (!c) return; // between children (pushing to the pc): run() starts nothing more
  try { c.kill(sig); } catch {}
  setTimeout(() => { if (running === c) try { c.kill("SIGKILL"); } catch {} }, STOP_GRACE_MS).unref();
}

/** Runs a program with the terminal's output, resolving with its exit code (Ctrl-C reaches the job too). `onMarks`
 *  (T376, T493): [text, fn] pairs; stderr is piped and passed on unchanged, and each fn is called once, at the first
 *  stderr line holding its text. `onOut(text, stream)` (T769) gets everything the child prints on its piped streams, and
 *  `onChild` the child itself. */
function run(bin, args, { onMarks, onEnd, onOut, onChild, raw = false, ...opts } = {}) {
  return new Promise((resolve) => {
    lastEnd = null;
    if (stopped) return resolve(stopped);
    const c = spawn(bin, args, { stdio: "inherit", ...opts });
    running = c;
    onChild?.(c);
    // whole characters only: a chunk can end inside one (T769)
    const heard = (s, from) => { const d = new StringDecoder("utf8"); s.on("data", (b) => onOut(d.write(b), from)); };
    if (c.stdout && !raw) for (const [from, to] of [[c.stdout, process.stdout], [c.stderr, process.stderr]]) {
      if (!from) continue;
      // a reader that has gone (`| head`) doesn't end the job, or change its exit
      if (!to.listenerCount("error")) to.on("error", () => {});
      // a pipe is made blocking for good by any child given it (spawnSync's "inherit": the push, ssh), and a write to it
      // would then hold up this whole process, its stop signals too, until a slow reader reads
      to._handle?.setBlocking?.(false);
      // one that reads slower than the job prints holds the job back, as ssh's own output would, not this process's memory
      const on = () => from.resume();
      to.on("drain", on); to.on("close", on);
      c.once("close", () => { to.off("drain", on); to.off("close", on); });
      from.on("data", (b) => {
        if (to.destroyed) return;
        to.write(b);
        if (to.writableLength > RELAY_MAX) from.pause();
      });
    }
    if (onOut) { if (c.stdout) heard(c.stdout, "out"); if (c.stderr) heard(c.stderr, "err"); }
    if (onMarks && c.stderr) {
      const watch = markWatcher(onMarks, JOB_START_MARK);
      c.stderr.on("data", (b) => { if (!c.stdout) process.stderr.write(b); watch(b.toString("utf8")); });
    }
    if (onEnd && c.stderr) c.stderr.on("data", (b) => onEnd(b.toString("utf8")));
    c.on("error", (e) => { if (running === c) running = null; lastEnd = { error: e.message }; console.error(`ringmaster heavy: ${bin}: ${e.message}`); resolve(127); });
    // settled once its piped output has ended too (T590): `exit` can come before the last of it is read, and the PC
    // side's end line is in that last of it. A stream something else still holds open is waited for STDERR_GRACE_MS
    const done = (code, sig) => { if (running === c) running = null; lastEnd = { code, sig }; resolve(code ?? (sig ? 128 + (os.constants.signals[sig] ?? 0) : 1)); };
    c.on("exit", (code, sig) => {
      const open = [c.stderr, c.stdout].filter((s) => s && !s.readableEnded && !s.destroyed);
      if (!open.length) return done(code, sig);
      // output held back for a slow reader (above) is waited for as long as it is being read
      const reading = readerMoves();
      let t;
      const wait = () => { t = setTimeout(() => (heldUp(c) && reading() ? wait() : done(code, sig)), STDERR_GRACE_MS); };
      wait();
      for (const s of open) {
        const end = () => { if (!open.includes(s)) return; open.splice(open.indexOf(s), 1); if (!open.length) { clearTimeout(t); done(code, sig); } };
        s.once("end", end); s.once("close", end);
      }
    });
  });
}
/** Whether a child's output is held back for a slow reader (run). */
const heldUp = (c) => [c.stdout, c.stderr].some((s) => s?.isPaused());
/** Resolves once what this process has printed has reached its reader (T769): a pipe's writes are queued when the reader
 *  is slow, and process.exit drops the queue, which is the end of a job's output passed on by run(). A reader that takes
 *  nothing is left behind (readerMoves). */
async function flushed() {
  const reading = readerMoves();
  while (queued() && reading()) await new Promise((r) => setTimeout(r, 50));
}
const queued = () => [process.stdout, process.stderr].reduce((n, s) => n + (s.destroyed ? 0 : s.writableLength), 0);
/** Says, each time it's called, whether the reader of this process's output still takes some: false once it has taken
 *  nothing for READER_STUCK_MS, or for 2 s once heavy is told to stop. */
function readerMoves() {
  let was = queued(), at = mono();
  return () => {
    const now = queued();
    if (now !== was) { was = now; at = mono(); }
    return mono() - at < (stopped ? 2000 : Number(process.env.HEAVY_READER_MS) || READER_STUCK_MS);
  };
}
/** How much of a job's output waits here for a slow reader before the job is held back, and how long a reader may take
 *  nothing after the job ends. */
const RELAY_MAX = 1 << 20, READER_STUCK_MS = 30_000;
/** How long run() waits past a child's exit for its piped output to end (T590). */
const STDERR_GRACE_MS = 2000;

/** A feed for a stream's text in chunks (T493): calls each [text, fn] pair's fn once, with the first whole line
 *  holding its text, in the order the lines come; stops for good at a line holding `stop` (JOB_START_MARK: what follows is the
 *  job's own output). A line longer than MARK_LINE_MAX keeps only its tail, so newline-free output can't grow it. */
const MARK_LINE_MAX = 4096;
export function markWatcher(marks, stop = null) {
  let left = [...marks];
  let part = "";
  return (chunk) => {
    if (!left.length) return;
    const lines = (part + chunk).split("\n");
    part = (lines.pop() ?? "").slice(-MARK_LINE_MAX);
    for (const l of lines) {
      if (stop && l.includes(stop)) { left = []; part = ""; return; }
      for (let i = 0; i < left.length; i++) if (l.includes(left[i][0])) { left.splice(i--, 1)[0][1](l); }
    }
  };
}

/** What a job runs (snapshot): HEAVY_COMMIT's commit if set (ringmaster sync builds the board page of a given ref),
 *  else the working tree. */
export function contentOf(top) {
  if (!process.env.HEAVY_COMMIT) return snapshot(top);
  const commit = git(["rev-parse", `${process.env.HEAVY_COMMIT}^{commit}`], { cwd: top });
  return { commit, head: commit, tree: git(["rev-parse", `${commit}^{tree}`], { cwd: top }), dirty: false };
}

/** When the PC side said it had its slot (PC_SLOT_MARK), in ms; null until then (T376). */
let pcSlotAt = null;
/** When the PC side began and ended its wait for a quiet PC, in ms; null with none (T493). */
let pcQuietAt = null, pcQuietEnd = null;
/** A bench's PC side found the PC busy and let go (BENCH_BUSY_MARK, T516). */
let benchBusy = false;
/** When the ssh that waits for the PC slot started, after the snapshot, the push and the ssh setup, in ms (T376 review 1). */
let pcLinkAt = null;

// A later bench saves the PC script's existing end token locally before ssh.
// Look for that script, without matching the probe's own argv. Unknown is
// distinct from absent, and neither proves that an interrupted run never ran.
export function remoteBenchStatus({ token, pc }) {
  if (typeof token !== "string" || !/^[a-f0-9]{24}$/.test(token) || !host() || pc !== host()) return "unknown";
  const probe = spawnSync(sshBin(), [...SSH_OPTS, host(), `pgrep -f '[${token[0]}]${token.slice(1)}' >/dev/null`],
    { stdio: "ignore", timeout: 5000 });
  return probe.status === 0 ? "live" : probe.status === 1 ? "absent" : "unknown";
}

/** The PC's note of the job an output folder in /tmp was last made for (T882): its token and which folder that was
 *  (whichOut), in a file named by the path. */
const ownOut = (remote) => `${pcLockWord()}/out-${crypto.createHash("sha256").update(remote).digest("hex").slice(0, 16)}`;
/** Which folder a path is on the PC: its device, inode and real path, links followed; nothing when it is a link itself. */
const whichOut = (remote) => `[ ! -L ${q(remote)} ] && cd -- ${q(remote)} 2>/dev/null && w=$(stat -c %d:%i .) && printf "%s %s" "$w" "$(pwd -P)"`;
/** Removes an output folder in the PC's /tmp, only while the note says this job made it: not one that was there before a
 *  job that never got so far, nor one a later job has made its own; and only that very folder, really in /tmp: not
 *  another put in its place, nor one a link leads to. A job not seen to end (`dir`: its checkout) is waited for, 8 s;
 *  one still going keeps the folder. `same`: this machine's id when that folder is also the one the files came back to. */
export const dropOutLines = ({ remote, owner, dir = "", same = "" }) => [
  ...(same ? [`[ "$(cat /etc/machine-id 2>/dev/null)" != ${q(same)} ] || exit 0`] : []),
  ...(dir ? [`exec 8>>~/${dir}/.git/heavy-use && flock -w 8 8 || exit 0`] : []),
  `f=${ownOut(remote)}; [ -f "$f" ] || exit 0`,
  'exec 9>>"$f"; flock -w 5 9 || exit 0',
  `w=$(${whichOut(remote)}) && [ "$(cat "$f")" = ${q(owner)}" $w" ] || exit 0`,
  'p=${w#* }; [[ "$p" == "$(cd /tmp && pwd -P)"/?* ]] || exit 0',
  'rm -rf -- "$p"; : > "$f"',
].join("\n");

/** A PC job, and then its output folder there when that is in /tmp (T882): it goes once its files are here, or when a
 *  stopped job's aren't fetched. Kept when the fetch failed, or the link dropped (the job may still be ending, and its
 *  files are only there). The PC script can't remove it itself: the files are fetched after it has ended. */
const SENT = /^\.heavy-seed-[0-9a-f]{24}$/;
async function runPc(o, pc, top, slot, ...rest) {
  // --in: named here, so a job that never came to move it leaves no copy behind on the PC
  // (or by its caller, HEAVY_SENT, who can then take it off the PC after killing this one: --unsend)
  if (o.in) o.sent = SENT.test(process.env.HEAVY_SENT ?? "") ? process.env.HEAVY_SENT : ".heavy-seed-" + endToken();
  try { return await pcJob(o, pc, top, slot, ...rest); }
  finally { if (o.sent) spawnSync(sshBin(), [...SSH_OPTS, host(), `rm -rf -- ~/${o.sent}`], { stdio: "ignore", timeout: 20_000 }); }
}
async function pcJob(o, pc, top, slot, ...rest) {
  const out = o.out ? outPaths(top, o.out, slotDir(slot)) : null;
  if (out && !out.inRepo && /^\/tmp\/./.test(out.remote)) out.owner = endToken();
  const code = await pcRun(o, out, pc, top, slot, ...rest);
  if (!out?.owner || outcome?.filesReturned === false || code === LOST_PC) return code;
  // a PC that is this machine under another name: that folder is the one just brought back
  let same = ""; try { if (path.resolve(process.env.HEAVY_OUT_LOCAL || out.local) === path.resolve(out.remote)) same = fs.readFileSync("/etc/machine-id", "utf8").trim(); } catch {}
  const drop = dropOutLines({ remote: out.remote, owner: out.owner, dir: outcome?.ran ? "" : slotDir(slot), same });
  spawnSync(sshBin(), [...SSH_OPTS, host(), "bash -c " + q(drop)], { stdio: "ignore", timeout: 20_000 });
  return code;
}
async function pcRun(o, out, pc, top, slot, endCard, limit = null, snap = contentOf(top)) {
  // the project's bare repo on the PC, made on first use
  const r = repo(), url = `${host()}:${r}.git`;
  // the push check passes this push, to this URL only, when its host is the machine config's pc (T310)
  const gitEnv = { ...process.env, GIT_SSH_COMMAND: [sshBin(), ...SSH_OPTS].map(q).join(" "), [PC_PUSH]: url };
  spawnSync(sshBin(), [...SSH_OPTS, host(), `test -d ~/${r}.git || git init -q --bare ~/${r}.git`], { stdio: ["ignore", "inherit", "inherit"] });
  const push = spawnSync("git", ["push", "-q", "-f", url, `${snap.commit}:refs/heads/${slotRef(slot)}`], { cwd: top, env: gitEnv, stdio: ["ignore", "inherit", "inherit"] });
  if (push.status !== 0) { notRun("heavy couldn't push the commit to the PC"); console.error("ringmaster heavy: couldn't push the commit to the pc"); return 75; }
  const env = { HEAVY_MACHINE: "pc" };
  const names = [...FORWARD, ...(process.env.HEAVY_ENV ?? "").split(/[\s,]+/).filter(Boolean)];
  for (const k of names) if (process.env[k] !== undefined) env[k] = process.env[k];
  const local = process.env.HEAVY_OUT_LOCAL || out?.local;
  const rsync = process.env.HEAVY_RSYNC || "rsync";
  const transport = ["-e", [sshBin(), ...SSH_OPTS].map(q).join(" ")];
  if (out && o.kind === "capture") out.captureId = endToken();
  if (o.resume && (!fs.existsSync(local) || !fs.readdirSync(local).length)) {
    console.error(`ringmaster heavy: nothing to resume from: ${local} is empty`);
  } else if (o.resume) {
    // Stage outside the checkout and /tmp. Both can be cleared at job start.
    out.seed = ".heavy-seed-" + endToken();
    // Date the staging directory by upload time, even for old pictures.
    const rc = await run(rsync, ["-a", "--omit-dir-times", "--safe-links", ...transport, local + "/", `${host()}:${out.seed}/`]);
    if (rc) {
      notRun("heavy couldn't send the capture folder to the PC");
      console.error(`ringmaster heavy: couldn't resume from ${local}`);
      return rc;
    }
  }
  if (o.sent) {
    const rc = await run(rsync, ["-a", "--omit-dir-times", "--no-links", ...transport, path.resolve(o.in) + "/", `${host()}:${o.sent}/`]);
    if (rc) { notRun("heavy couldn't send the job's folder to the PC"); console.error(`ringmaster heavy: couldn't send ${o.in} to the pc`); return rc; }
  }
  async function bringBack(cut = false) {
    if (cut && !out?.captureId) return;
    // a link that leads out of the folder isn't made here: opened as a picture, it would read this machine's file (T985)
    const args = ["-a", "--safe-links", ...transport];
    // Compare contents so an unchanged seed keeps its local inode for T745.
    if (out.captureId) args.push("--checksum");
    if (cut) {
      const lock = q(slotDir(slot) + "/.git/heavy-capture");
      args.push("--out-format=%i", `--rsync-path=exec 9<${lock} && flock 9 && read id <&9 && test "$id" = ${out.captureId} && exec rsync`);
    }
    let result;
    try {
      fs.mkdirSync(local, { recursive: true });
      args.push(`${host()}:${out.remote}/`, local + "/");
      if (cut) {
        // Include ssh shutdown in the budget. Tests may shorten it.
        const budget = Math.min(60_000, Number(process.env.HEAVY_RECOVERY_MS) || 60_000);
        const elapsed = stoppedAt === null ? 0 : mono() - stoppedAt;
        result = await recoverFiles(rsync, args, Math.max(1, budget - elapsed));
      } else result = spawnSync(rsync, args, { stdio: "inherit" });
    } catch (e) {
      if (!cut) throw e;
    }
    outcome.filesReturned = result?.status === 0;
    if (!outcome.filesReturned) console.error(`ringmaster heavy: ${cut ? "cut off: " : ""}couldn't bring back ${o.out} from the pc`);
    else if (cut) {
      const n = result.stdout.match(/^>f/gm)?.length ?? 0;
      console.error(`ringmaster heavy: cut off: ${n} file${n === 1 ? "" : "s"} kept in ${local}`);
    }
  }
  const slots = Math.max(1, Number(pc.slots) || 1), kind = placeKind(o.kind, o.cmd);
  const { locks, shareThreads } = pcShare({ kind, slots, project: r, env });
  if (kind === "bench" && o.closePc) locks.closePc = true;
  // this job and the laptop's other live jobs, by "<host>:<pid>", so the PC can free a slot whose job is gone (T117)
  const me = `${os.hostname()}:${process.pid}`, live = jobs().filter((j) => j.pid !== process.pid && !endedCard(j)).map((j) => `${os.hostname()}:${j.pid}`);
  const token = endToken();
  const script = remoteScript({ cwdRel: path.relative(top, process.cwd()), cmd: o.cmd, env, out, slot, locks, label: o.label, job: me, live, shareThreads, limit: limit?.secs ?? 0, token, sent: o.sent });
  // ssh's stdin: a pipe kept open and never written, so the PC sees it end when this process or its ssh does (guardLines);
  // ssh's own messages go to a log (-E), so a dropped link (T284) is told from a command that exits 255, then shown
  const sshLog = path.join(lockDir(), `heavy-ssh-${process.pid}.log`);
  rm(sshLog);
  const t0 = mono();
  const link = linkOpts(spawnSync(sshBin(), ["-G", host()], { encoding: "utf8" }).stdout ?? "");
  pcLinkAt = Date.now();
  // the PC side's end line (JOB_END_MARK with this run's token): the command ran to its end there
  let errTail = "", endRc = null, endSig = null, taken = false;
  const dispatch = process.env.HEAVY_LATER && process.env.HEAVY_RESULT && o.kind === "bench"
    ? process.env.HEAVY_RESULT + ".dispatch" : null;
  if (dispatch) writeJson(dispatch, { token, pc: host() });
  // a test job that has gone quiet (T769): its output is read as it passes, and its ssh's stdin ended when nothing has
  // come for `silent`, so the PC's watcher stops the job as it does when the laptop goes (guardLines)
  const silent = silentLimit(o.kind, o.limit);
  const tests = silent ? testProgress(o.cmd) : null;
  const quiet = quietWatch({ silent, limit, token });
  let code = await run(sshBin(), [...SSH_OPTS, ...link, "-E", sshLog, host(), "bash -c " + q(script)], { stdio: ["pipe", silent ? "pipe" : "inherit", "pipe"],
    onChild: quiet.child, onOut: (t, from) => { if (quiet.output(t, from)) tests?.read(t, from); }, onMarks: [
    [PC_SLOT_MARK, () => { pcSlotAt = Date.now(); taken = true; }],
    [PC_FREE_MARK, (l) => { pcFree = Number(/(\d+) GB/.exec(l)?.[1] ?? NaN); lowDisk = ringLowDisk(); }],
    [QUIET_WAIT_MARK, () => { pcQuietAt = Date.now(); }],
    ...QUIET_END_MARKS.map((m) => [m, () => { pcQuietEnd ??= Date.now(); }]),
    [BENCH_BUSY_MARK, () => { benchBusy = true; }],
  ], onEnd: (t) => { errTail = (errTail + t).slice(-8192); const rc = pcEnded(errTail, token); if (rc !== null) { endRc = rc; endSig = pcSignal(errTail, token); } } });
  quiet.end();
  await lowDisk; // said and rung as the job started; only the writing of it may still be going
  let said = "";
  try { said = fs.readFileSync(sshLog, "utf8"); } catch {}
  rm(sshLog);
  if (said) process.stderr.write(said);
  if (stopped) {
    notRun("heavy was stopped on the laptop while the job ran", taken);
    await bringBack(true);
    return stopped;
  }
  if (benchBusy && code === BENCH_BUSY) {
    if (dispatch) rm(dispatch);
    notRun("the PC was busy with a job from elsewhere, so the bench didn't start");
    return BENCH_BUSY;
  }
  if (endRc !== code && linkLost(code, said)) {
    const words = lostWords((mono() - t0) / 1000);
    console.error(`ringmaster heavy: ${words}: the link dropped, so the job's state there is unknown. Check the PC answers (ssh ${host()} uptime), then run it again. Exit ${LOST_PC}.`);
    endCard?.("lost", words);
    notRun(`the link to the PC dropped (${words})`, taken);
    await bringBack(true);
    return LOST_PC;
  }
  // stopped at its limit on the PC (T360): the PC side said so and has stopped it and freed its slot. Its own exit 124
  // before the limit could have passed (this side's time includes the PC's slot wait and install) keeps its code.
  if (limit && code === LIMIT && endRc === null && mono() - t0 >= limit.secs * 1000) {
    console.error(`ringmaster heavy: stopped at its limit of ${limit.words}. The PC side is stopped and its slot free. ${LIMIT_HINT} See why it ran long; if it needs longer, run it again with a longer limit, e.g. --limit ${Math.ceil(limit.secs / 30)} (minutes; or --limit none). Exit ${LIMIT}.`);
    endCard?.("limit", `stopped at its ${minWords(limit.secs)} limit`);
    notRun(`heavy stopped it at its limit of ${limit.words}`, true);
    await bringBack(true);
    return LIMIT;
  }
  // stopped for its silence (T769), whatever its end line says: the job can write one itself
  if (quiet.stopped) {
    const words = `stopped after ${silent.words} with no output`;
    console.error(`ringmaster heavy: ${words}, ${quiet.unread ? "held back because nothing reads its output here" : "so it is likely stuck"}. ${quiet.killed ? "The PC side didn't confirm the stop; the next job there frees its slot." : "The PC side is stopped and its slot free."} ${LIMIT_HINT} See why it went quiet; a slow test that isn't stuck should print as it goes (not into a file or \`| tail\`), or run with --limit none. Exit ${LIMIT}.`);
    for (const l of tests.lines(() => repoTests(snap.commit))) console.error(`ringmaster heavy: ${l}`);
    endCard?.("limit", words, { silent: true });
    notRun(`heavy stopped it after ${silent.words} with no output`, true);
    await bringBack(true);
    return LIMIT;
  }
  // ran to its end only on the PC side's end line with the exit ssh brought back (T530); anything else (a step before
  // the command failed, the script was killed, the link broke in a way ssh didn't name) didn't
  // a signal that ended it there (T590) is a run that didn't run to its end, as on the laptop; its own `exit 143` ran
  if (endRc === code && endSig) notRun(`the command was ended by SIG${endSig} on the PC`, true);
  else if (endRc === code) ranTo(code, "pc");
  else notRun(endRc === null ? `the PC side ended (exit ${code}) without the command's end: a step before it failed (the checkout or the install), or the job was ended there` : `the PC side said the command ended ${endRc}, but it exited ${code}`, taken);
  if (out) await bringBack();
  return code;
}

const stateDir = () => process.env.HEAVY_STATE || STATE;
const timesFile = () => path.join(stateDir(), "heavy-times.jsonl");
/** Every recorded run, oldest first (T329: the board's estimates read them). */
export function pastRuns() {
  try { return fs.readFileSync(timesFile(), "utf8").trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; }
}
export const fmt = (s) => s >= 60 ? `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s` : `${s.toFixed(1)}s`;

/** The PC job limit's settings (T360; machine config `pcJobLimit` overrides each): `times` its longest recent run, at
 *  least `floorMin`, `defaultMin` with no runs to go by; `silentMin` (T769): how long a test job may print nothing. */
export const JOB_LIMIT = { times: 3, floorMin: 20, defaultMin: 60, silentMin: 5 };
const minWords = (secs) => (secs < 60 ? `${Math.round(secs)} s` : `${Math.round(secs / 60)} min`);
/** How long a PC job of `kind` may print nothing (T769): { secs, words }, or null for any length. Only suite and repeat
 *  jobs have it: a capture, bench or build is often quiet for long. `limit` is --limit's value: "none" drops this too. */
export function silentLimit(kind, limit = null, cfg = { ...JOB_LIMIT, ...(MACHINE.pcJobLimit ?? {}) }) {
  const secs = Number(cfg.silentMin) * 60;
  return ["suite", "repeat"].includes(kind) && limit !== "none" && secs > 0 ? { secs, words: minWords(secs) } : null;
}
/** How often a running job's last output goes on its card, and how long a stopped one has before its ssh is killed. */
const OUT_NOTE_MS = 15_000, SILENT_KILL_MS = 20_000;
/** Watches a PC job's output for silence (T769), from JOB_START_MARK with this run's token on. `output(text, from)` says
 *  whether the text came after the start; `stopped` and `killed` say what was done, `unread` that the job was held back
 *  by a reader that had stopped taking its output. The job's card gets `startedAt`, its limits, and `outAt` (its last
 *  output, of a job with a silence limit). The end line doesn't end the watch: the job can write one itself
 *  (JOB_END_MARK), and only ssh's exit ends it. */
function quietWatch({ silent, limit, token }) {
  let child = null, head = "", last = null, noted = 0, tick = null, kill = null;
  const reading = readerMoves(), startLine = `${JOB_START_MARK} ${token}\n`;
  const note = (fields) => { noted = mono(); try { markJob(fields); } catch {} };
  // the card moves with the clock, so the watchdog counts the same silence
  const heard = () => { last = mono(); if (silent && last - noted >= OUT_NOTE_MS) note({ outAt: localIso(new Date()) }); };
  const check = () => {
    // held back for a slow reader (run): its silence isn't the job's, for as long as the reader still takes some
    const heldBack = heldUp(child);
    if (heldBack && reading()) return heard();
    if (w.stopped || mono() - last < silent.secs * 1000) return;
    // output that came while this process was held up is read before the verdict
    setImmediate(() => {
      if (w.stopped || stopped || running !== child || mono() - last < silent.secs * 1000) return;
      w.stopped = true; w.unread = heldBack;
      try { child.stdin.end(); } catch {}
      kill = setTimeout(() => { if (running === child) { w.killed = true; try { child.kill("SIGKILL"); } catch {} } }, SILENT_KILL_MS);
    });
  };
  const w = {
    stopped: false, killed: false, unread: false,
    get started() { return last !== null; },
    child: (c) => { child = c; },
    output(text, from) {
      if (last === null) {
        if (from !== "err") return false;
        const started = (head += text).includes(startLine);
        head = head.slice(-MARK_LINE_MAX); // after the look: the job's first output can come with the mark
        if (!started) return false;
        const at = localIso(new Date());
        note({ startedAt: at, ...(limit ? { limitSecs: limit.secs } : {}), ...(silent ? { outAt: at, silentSecs: silent.secs } : {}) });
        if (silent) tick = setInterval(check, Math.min(5000, silent.secs * 250));
      }
      heard();
      return true;
    },
    end() { clearInterval(tick); clearTimeout(kill); },
  };
  return w;
}

const RUN_FILE = String.raw`[^\s"'|;&()<>=*]+\.(?:test|spec)\.[cm]?[jt]sx?`;
/** The test files at `commit` under the folder heavy was run in, the runner's own root. */
const repoTests = (commit) => gitOut(process.cwd(), "ls-tree", "-r", "--name-only", commit).split("\n").filter((f) => new RegExp(`^${RUN_FILE}$`).test(f));
/** At most this many files are named as still running; and kept while reading, each name at most 500 characters. */
const RUNNING_MAX = 8, FILES_KEPT = 5000;
/**
 * Which test files a run hasn't finished, from the runner's output (T769). Vitest names a file when it finishes
 * (" ✓ test/x.test.ts (3 tests) 9ms"), and before that only when a test in it logs ("stdout | test/x.test.ts > …") or,
 * with its verbose reporter, as each test ends; it never says that a file has started. So: the files that logged and
 * haven't finished, else the files `cmd` names that haven't finished, else (nothing named) what is left of the repo's
 * (`all()`), when that is few. The verbose reporter never says that a file has finished either, so a file with a test
 * ended may be done: those come latest first, and said to be so. A " RUN " line starts over: a repeat job runs the same files again.
 * `read(text, stream)` takes the output; `lines(all)` gives heavy's lines.
 */
export function testProgress(cmd) {
  const norm = (f) => f.replace(/^\.\//, "");
  const named = [...new Set((cmd.join(" ").match(new RegExp(RUN_FILE, "g")) ?? []).map(norm))];
  const mark = new RegExp(`^\\s*([✓✗×❯↓]|stdout \\||stderr \\|)\\s+(?:\\|[^|]+\\|\\s+)?(${RUN_FILE})(?:\\s+(\\(\\d+ tests?\\b)|\\s|$)`);
  const part = { out: "", err: "" };
  let done = new Set(), logged = new Set(), ticked = new Set(), last = null;
  return {
    read(text, from = "out") {
      const ls = (part[from] + text).split("\n");
      part[from] = ls.pop().slice(-MARK_LINE_MAX);
      for (const raw of ls) {
        const l = raw.replace(/\x1b\[[0-9;]*m/g, "");
        if (/^\s*RUN\s+v\d/.test(l)) { done = new Set(); logged = new Set(); ticked = new Set(); last = null; continue; }
        const m = mark.exec(l);
        if (!m || m[2].length > 500) continue;
        last = norm(m[2]);
        const to = m[3] ? done : /^std/.test(m[1]) ? logged : ticked;
        to.delete(last); to.add(last); // the latest last
        if (to.size > FILES_KEPT) to.delete(to.values().next().value);
      }
    },
    lines(all = () => []) {
      const left = (fs) => fs.filter((f) => ![...done].some((d) => d === f || d.endsWith("/" + f) || f.endsWith("/" + d)));
      const list = (fs) => fs.slice(0, RUNNING_MAX).join(", ") + (fs.length > RUNNING_MAX ? ` and ${fs.length - RUNNING_MAX} more` : "");
      const n = `${done.size} file${done.size === 1 ? "" : "s"} finished`;
      const rest = left(named);
      if (ticked.size) {
        const quiet = left([...new Set([...logged, ...named])]).filter((f) => !ticked.has(f));
        return [...(quiet.length ? [`no test ended yet in: ${list(quiet)}`] : []), `a test ended in, latest first (the verbose reporter doesn't say when a file is done): ${list([...ticked].reverse())}`];
      }
      const begun = left([...logged]).reverse();
      if (begun.length) return [`started and not finished: ${list(begun)} (${n})`, ...(rest.some((f) => !begun.includes(f)) ? [`named and not finished: ${list(rest.filter((f) => !begun.includes(f)))}`] : [])];
      if (rest.length) return [`${rest.length === 1 ? "still running" : "not finished (running or still to start)"}: ${list(rest)} (${n})`];
      if (named.length) return [`every test file the command names had finished (${n})`];
      const others = done.size ? left(all()) : [];
      if (others.length && others.length <= RUNNING_MAX) return [`not finished, of the repo's test files (the run may leave some out): ${list(others)} (${n})`];
      return [`the output doesn't name the file still running: ${n}${last ? `, the last ${last}` : ""}. Name the files in the command to see which one it is`];
    },
  };
}
/**
 * A PC job's time limit (T360), from its project's past runs (pastRuns: oldest first): `times` the longest of the last
 * 5 PC runs with its label and kind, else with its command and kind, at least `floorMin`; `defaultMin` with none of its
 * own (T628: a new job never borrows a limit from other, shorter jobs of its kind; one was cut off at the floor). A run counts when it ran to its end: not lost (255, 76), stopped (124, 128 and up)
 * or unrun (126, 127). The longest, not the median: under load the same suite runs 3 to 5 times its quiet length, and a
 * limit from its quiet runs would stop good ones (the T360 report). `--limit` (`limit`): minutes, or "none".
 * `machine`: whose runs count (the Mac's jobs have a limit the same way, T776). Returns { secs, words } or null for none.
 */
export function limitFor(runs, { label, kind = null, cmd = "", machine = "pc" }, limit = null, cfg = { ...JOB_LIMIT, ...(MACHINE.pcJobLimit ?? {}) }) {
  if (limit === "none") return null;
  if (typeof limit === "number") return { secs: limit * 60, words: `${minWords(limit * 60)}, from --limit` };
  const done = (runs ?? []).filter((r) => r?.machine === machine && Number.isFinite(r.secs) && Number.isInteger(r.code) && r.code < LIMIT && r.code !== LOST_PC);
  const sameKind = (r) => (r.kind ?? null) === (kind ?? null);
  const pools = [
    [done.filter((r) => r.label === label && sameKind(r)).slice(-5), "its label's last"],
    [done.filter((r) => r.cmd === cmd && sameKind(r)).slice(-5), "its command's last"],
  ];
  const [pool, whose] = pools.find(([p]) => p.length) ?? [[], ""];
  if (!pool.length) return { secs: cfg.defaultMin * 60, words: `${cfg.defaultMin} min, the default: no runs of its own to go by` };
  const longest = Math.max(...pool.map((r) => r.secs)), secs = Math.max(cfg.floorMin * 60, cfg.times * longest);
  const of = `${whose} ${pool.length} run${pool.length > 1 ? "s" : ""}`;
  return { secs, words: `${minWords(secs)}: ${cfg.times}× the longest of ${of} (${minWords(longest)})${secs > cfg.times * longest ? `, raised to the ${cfg.floorMin} min floor` : ""}` };
}

/** A times line's T376 fields: the card (from the branch), the commit run (HEAD; `dirty` when the tree had uncommitted
 *  changes) and its tree, and the seconds waited (the laptop slot from `asked` to `t0`, then the PC slot from `linkAt`,
 *  the ssh's start, until `slotAt` when the PC side said so) apart from the seconds running. The snapshot, the push and
 *  the ssh setup before `linkAt` count as running (review 1), as does the whole of t0..end with no PC mark. The quiet-PC
 *  wait (T493), `quietAt` to `quietEnd` (the end of the run when its end line never came), is quietSecs, out of runSecs;
 *  only the part after the PC slot and before the end counts. */
export function timesFields({ branch = "", snap = null, asked, t0, linkAt = null, slotAt = null, quietAt = null, quietEnd = null, end }) {
  const from = linkAt && linkAt >= t0 ? linkAt : t0;
  const pcWait = slotAt && slotAt >= from && slotAt <= end ? slotAt - from : 0;
  const qFrom = Math.max(quietAt ?? end, from + pcWait), qTo = Math.min(quietEnd ?? end, end);
  const quiet = quietAt != null && qTo > qFrom ? qTo - qFrom : 0;
  const r = (ms) => Math.round(ms / 100) / 10;
  return {
    card: branch ? branchCodes(branch)[0] ?? null : null,
    branch: branch || null,
    commit: snap?.head ?? null,
    dirty: snap?.dirty ?? null,
    tree: snap?.tree ?? null,
    waitSecs: r(Math.max(0, t0 - asked) + pcWait),
    quietSecs: r(quiet),
    runSecs: r(end - t0 - pcWait - quiet),
  };
}

/** How many benches make a card's day worth a warning (T493). */
export const BENCH_WARN_AT = 7;
const dayOf = (d) => localIso(d).slice(0, 10);
const nth = (n) => (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
/** The warning for a bench that is its card's BENCH_WARN_AT-th or later today (T493): `runs` (pastRuns) counted by
 *  card, kind bench and local day. Null for another kind, no card, or fewer. Nothing is refused. */
export function benchWarning(runs, { kind, card }, now = new Date()) {
  if (kind !== "bench" || !card) return null;
  const today = dayOf(now);
  const n = runs.filter((r) => r.kind === "bench" && r.card === card && r.at && dayOf(new Date(r.at)) === today).length + 1;
  return n >= BENCH_WARN_AT ? `ringmaster heavy: warning: this is ${card}'s ${n}${nth(n)} bench today (a bench has the PC to itself; nothing is refused)` : null;
}

/** Records the run and returns the closing line: this time, beside the other machine's last time for the same command. */
export function recordTime(entry) {
  const rows = pastRuns();
  const other = entry.machine === "pc" ? "laptop" : "pc";
  const alone = entry.machine === "mac" || addedOnes.has(entry.machine); // its times say nothing about the other two
  const last = !alone && rows.filter((r) => r.cmd === entry.cmd && r.machine === other && r.code === 0).at(-1);
  fs.mkdirSync(stateDir(), { recursive: true });
  fs.appendFileSync(timesFile(), JSON.stringify(entry) + "\n");
  return `ringmaster heavy: ${fmt(entry.secs)} on ${called(entry.machine)} (exit ${entry.code})` +
    (alone ? "" : last ? `; ${other} last: ${fmt(last.secs)} (${last.at.slice(0, 10)})` : `; no ${other} time yet`);
}

/** The PC's free space at this job's start, in GB (PC_FREE_MARK), or null. */
let pcFree = null;
/** ringLowDisk's run for this job, begun when the PC said its free space. */
let lowDisk = null;
const lowFile = () => path.join(stateDir(), "pc-low.json");
/** Notes the PC's free space (T882): true at the first job under LOW_GB, once until LOW_END_GB is free again. */
export function noteFree(gb, now = new Date()) {
  if (!Number.isFinite(gb)) return false;
  if (gb >= LOW_END_GB) rm(lowFile());
  if (gb >= LOW_GB) return false;
  fs.mkdirSync(stateDir(), { recursive: true });
  // wx: of two jobs at once, one rings
  try { fs.writeFileSync(lowFile(), JSON.stringify({ since: localIso(now), gb }) + "\n", { flag: "wx" }); return true; } catch { return false; }
}
/** Warns of a nearly full PC, and rings the PM once per low spell. Never fails the job. */
async function ringLowDisk() {
  if (!(pcFree < LOW_GB)) { try { if (pcFree !== null) noteFree(pcFree); } catch {} return; }
  console.error(`ringmaster heavy: warning: the pc had only ${pcFree} GB free when this job started`);
  try {
    if (!noteFree(pcFree)) return;
    const { bell } = await import("./board/actions.mjs");
    bell(projectPaths(PROJECT), { kind: "held-merge", id: "PC-low", text: `alarm: the PC has ${pcFree} GB of disk left (under ${LOW_GB}). Jobs still run, and pack their checkouts as they end. See what fills it: ssh ${host()} 'du -sh ~/* /tmp | sort -rh | head'. Said once until ${LOW_END_GB} GB is free.` });
  } catch (e) { console.error(`ringmaster heavy: couldn't tell the PM: ${e.message}`); }
}

const downFile = () => path.join(stateDir(), "pc-down.json");
export const PC_DOWN_ID = "PC-down";

/** The board's run item for a PC that is set up but hasn't answered since `since` (an ISO time), or null. */
export function pcDownItem(since = readJson(downFile(), {}).since) {
  if (!since) return null;
  const hhmm = new Date(since).toTimeString().slice(0, 5);
  return {
    id: PC_DOWN_ID,
    title: `PC set up but unreachable since ${hhmm}; jobs running on the laptop`,
    what: `ringmaster heavy couldn't reach ${host()} over SSH (2 s) at ${hhmm}, so heavy jobs run on the laptop. Check the PC is on and signed in. This goes away by itself once the PC answers.`,
    commands: [`ssh ${host()} uptime`],
    auto: "heavy",
  };
}

/** Whether heavy runs may go on the laptop: no PC set up, or the last probe found it down (pc-down.json, cleared by the
 *  next `ringmaster heavy` that reaches it). No probe here: the tool guard asks before every Bash call. */
export const pcDown = () => !host() || fs.existsSync(downFile());

/**
 * Records what a probe found: the first miss of a set-up PC starts <state>/pc-down.json and puts the item on the
 * board; an answer (or no PC set up) clears both. Later misses change nothing, so the item isn't repeated per job.
 * Returns the item while the PC is down, else null.
 */
export function notePc(pc, now = new Date()) {
  const was = readJson(downFile(), {}).since;
  const down = pc.configured && !pc.reachable;
  if (down && !was) { fs.mkdirSync(stateDir(), { recursive: true }); writeJson(downFile(), { since: localIso(now) }); }
  if (!down && was) rm(downFile());
  if (down !== !!was) {
    const w = readJson(WATCH, null);
    if (w) {
      const runs = (w.runs ?? []).filter((r) => r.id !== PC_DOWN_ID);
      if (down) runs.push(pcDownItem());
      writeJson(WATCH, { ...w, runs });
    }
  }
  return down ? pcDownItem() : null;
}

/** <out>/machine.json for a bench: which machine made these numbers (scripts/bench-compare.mjs reads it). */
export function tagBench(outDir, machine, extra = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "machine.json"), JSON.stringify({ machine, at: new Date().toISOString(), ...extra }, null, 1) + "\n");
}

const WT_PREFIX = "heavy-wt-";
const LOCKFILES = ["pnpm-lock.yaml", "package-lock.json"];
/**
 * A laptop job's own checkout of `commit` (T578): a detached worktree of `top` under the lock folder, named for this
 * process (a leftover of a killed heavy is removed by the next one, sweepTrees). Dependencies as the PC's checkout has
 * them, by the lockfiles in the root and one folder down: `top`'s node_modules linked (linkMods: entry by entry, its own caches) where `top` has them and its
 * lockfile there is the commit's; where the lockfile differs, installed in the worktree (the config's `heavy.install`
 * at the root, else pnpm or npm by the lockfile), so the run never uses packages the commit didn't ask for. A folder
 * `top` has no node_modules for gets none (the laptop ran without them before). `out` (--out) inside the repo is
 * copied back to the same place in `top`'s folder at the end. Returns { dir, cwd(from), done() }.
 */
export function commitTree(top, commit, out = null, install = CONFIG.heavy?.install) {
  sweepTrees(top);
  fs.mkdirSync(lockDir(), { recursive: true });
  const dir = fs.mkdtempSync(path.join(lockDir(), `${WT_PREFIX}${process.pid}-`));
  const done = () => {
    if (out) {
      const o = outPaths(top, out);
      const from = path.join(dir, path.relative(top, o.local));
      if (o.inRepo && fs.existsSync(from)) { try { fs.mkdirSync(o.local, { recursive: true }); fs.cpSync(from, o.local, { recursive: true }); } catch (e) { console.error(`ringmaster heavy: couldn't bring back ${out}: ${e.message}`); } }
    }
    removeTree(top, dir);
  };
  try {
    git(["-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", dir, commit], { cwd: top, stdio: ["ignore", "pipe", "pipe"] });
    const sh = (how, d) => {
      const t = mono();
      const r = spawnSync("sh", ["-c", how], { cwd: path.join(dir, d), stdio: ["ignore", 2, 2] });
      if (r.status !== 0) throw new Error(`the install in ${d}/ failed (exit ${r.status ?? r.signal})`);
      console.error(`ringmaster heavy: installed in ${d}/ in ${((mono() - t) / 1000).toFixed(1)} s`);
    };
    const byLock = (lock) => (lock === "package-lock.json" ? "npm ci --silent" : "pnpm install --frozen-lockfile --prefer-offline --reporter=silent");
    // a workspace (review 1): its packages' node_modules (any depth) and the root's links into them belong to this tree,
    // so it installs here, whole, never linked from the checkout
    if (isWorkspace(dir)) {
      const lock = LOCKFILES.find((f) => fs.existsSync(path.join(dir, f)));
      // neither (T582): it would run with no node_modules at all, a false red; not run, saying why
      if (!install && !lock) throw new Error(`${commit.slice(0, 10)} is a workspace with no lockfile (${LOCKFILES.join(", ")}) and the config has no heavy.install, so it can't be installed in the laptop's worktree`);
      console.error(`ringmaster heavy: installing at ${commit.slice(0, 10)} (a workspace: its packages link to each other)`);
      sh(install || byLock(lock), ".");
    } else {
      const dirs = ["."];
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && e.name !== ".git" && e.name !== "node_modules") dirs.push(e.name);
      // each folder with a lockfile and the checkout's node_modules: linked when what was installed there is the
      // commit's lockfile (review 1: the install record, not the checkout's lockfile, which a landing moves without an install)
      const plan = dirs.flatMap((d) => {
        const lock = LOCKFILES.find((f) => fs.existsSync(path.join(dir, d, f)));
        const mods = path.join(top, d, "node_modules");
        if (!lock || !fs.existsSync(mods) || fs.existsSync(path.join(dir, d, "node_modules"))) return [];
        return [{ d, lock, mods, same: installedIs(mods, lock, path.join(dir, d, lock)) }];
      });
      const changed = plan.filter((p) => !p.same);
      // the config's command installs for every folder at once, at the root: then nothing is linked, so it never writes
      // into the checkout's own node_modules
      if (install && changed.length) {
        console.error(`ringmaster heavy: installing (what the checkout installed isn't ${commit.slice(0, 10)}'s lockfile: ${changed.map((p) => `${p.d}/${p.lock}`).join(", ")})`);
        sh(install, ".");
      } else {
        for (const p of plan) {
          if (p.same) { linkMods(p.mods, path.join(dir, p.d, "node_modules")); continue; }
          console.error(`ringmaster heavy: installing in ${p.d}/ (what the checkout installed isn't its lockfile at ${commit.slice(0, 10)})`);
          sh(byLock(p.lock), p.d);
        }
      }
    }
  } catch (e) { removeTree(top, dir); throw e; }
  // the same folder in the commit; its root when the folder isn't there (or isn't inside the checkout)
  return { dir, cwd: (from) => { const rel = path.relative(top, from), to = path.join(dir, rel); return rel && !rel.startsWith("..") && !path.isAbsolute(rel) && fs.existsSync(to) ? to : dir; }, done };
}
/** The checkout's node_modules for a worktree (T582): a folder of its own holding a link to each entry of `mods`, less
 *  the tools' caches (.vite, .vite-temp, vitest's, .cache), so a run in the worktree caches beside its own code and
 *  never reads or writes the checkout's. */
export function linkMods(mods, to) {
  fs.mkdirSync(to);
  for (const n of fs.readdirSync(mods)) if (!isCache(n)) fs.symlinkSync(path.join(mods, n), path.join(to, n));
}
const isCache = (n) => /^\.(vite|vitest|cache)\b/.test(n);
/** `env` for a run in the worktree `dir` of the checkout `top` (T582): each path in it (a value, or a part of a
 *  :-separated list) at or under `top` points at the same place in `dir` when that's there (RINGMASTER_PROJECT, PWD,
 *  node_modules/.bin on PATH), so nothing in the run reaches back into the checkout. A path to what the worktree
 *  hasn't (an ignored data folder) stays. */
export function pointEnv(env, top, dir) {
  const tops = [...new Set([top, (() => { try { return fs.realpathSync(top); } catch { return top; } })()])];
  const one = (p) => {
    for (const t of tops) {
      if (p !== t && !p.startsWith(t + "/")) continue;
      const to = dir + p.slice(t.length);
      return p === t || fs.existsSync(to) ? to : p;
    }
    return p;
  };
  const out = {};
  for (const [k, v] of Object.entries(env)) out[k] = typeof v === "string" && tops.some(t => v.includes(t)) ? v.split(":").map(one).join(":") : v;
  return out;
}
/** A pnpm workspace (pnpm-workspace.yaml naming packages) or an npm/yarn one (package.json "workspaces") at `dir`. */
export function isWorkspace(dir) {
  try { if (/^packages\s*:/m.test(fs.readFileSync(path.join(dir, "pnpm-workspace.yaml"), "utf8"))) return true; } catch {}
  try { return !!JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).workspaces; } catch { return false; }
}
/** Whether the packages installed in `mods` are those of the lockfile at `lockPath` (review 1), by the install's own
 *  record: pnpm's node_modules/.pnpm/lock.yaml (a copy of the lockfile it installed, compared whole), npm's
 *  node_modules/.package-lock.json. npm's isn't a copy (T582): it is the tree npm put in node_modules, with no root entry
 *  and none for an optional package skipped on this machine, so it is compared package by package on what decides the
 *  files installed: the same packages, each at the same version, integrity (its contents), resolved (its source: a git
 *  dependency's commit) and link (a workspace link), less the lockfile's optional packages not installed. No record, or
 *  a different one: not. A package the record lacks is fine only when npm would skip it here (T591 round 2): marked
 *  optional or devOptional and its os, cpu or libc excluding this machine (skippedHere). devOptional alone isn't enough:
 *  npm writes it for a dev dependency that is also an optional peer (typescript, @types/node), installed in every dev
 *  install, so a branch adding one must reinstall. */
export function installedIs(mods, lock, lockPath) {
  try {
    if (lock === "pnpm-lock.yaml") return fs.readFileSync(path.join(mods, ".pnpm/lock.yaml"), "utf8") === fs.readFileSync(lockPath, "utf8");
    const { "": _root, ...want } = JSON.parse(fs.readFileSync(lockPath, "utf8")).packages ?? {};
    const have = JSON.parse(fs.readFileSync(path.join(mods, ".package-lock.json"), "utf8")).packages ?? {};
    const of = (p) => JSON.stringify([p?.version, p?.integrity, p?.resolved, !!p?.link]);
    return Object.keys(have).every((k) => k in want && of(want[k]) === of(have[k])) && Object.keys(want).every((k) => k in have || skippedHere(want[k]));
  } catch { return false; }
}
/** Whether npm skips the lockfile entry `p` on this machine: an optional (or devOptional) package whose os, cpu or libc
 *  list excludes this platform, arch or C library, read as npm reads them (npm-install-checks): a list matches when it
 *  names the value, is ["any"], or holds only "!" entries none of which names it; libc is checked on Linux only. */
export function skippedHere(p, { platform = process.platform, arch = process.arch, libc = libcHere() } = {}) {
  if (p?.optional !== true && p?.devOptional !== true) return false;
  const fits = (value, list) => {
    if (!Array.isArray(list) || !list.length || (list.length === 1 && list[0] === "any")) return true;
    if (list.includes("!" + value)) return false;
    return list.includes(value) || list.every((e) => e.startsWith("!"));
  };
  return !fits(platform, p.os) || !fits(arch, p.cpu) || (platform === "linux" && !fits(libc, p.libc));
}
/** This machine's C library as npm names it: glibc when node reports a glibc runtime, else musl (Linux only). */
function libcHere() {
  try { return process.report?.getReport?.().header?.glibcVersionRuntime ? "glibc" : "musl"; } catch { return "glibc"; }
}
/** Removes the worktree `dir` from the repository it belongs to (T582: the lock folder is every project's, so a swept
 *  tree can be another project's; its .git file names that repository), else from `top`'s; then prunes that
 *  repository's worktree entries, which drops only those whose folder is gone, never a live one. */
function removeTree(top, dir) {
  const owner = treeOwner(dir);
  const g = (a) => { try { git(owner ? ["--git-dir", owner, ...a] : a, { cwd: top, stdio: ["ignore", "pipe", "pipe"] }); } catch {} };
  g(["worktree", "remove", "--force", dir]);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  g(["worktree", "prune"]);
}
/** The git folder of the repository that worktree `dir` belongs to, from its .git file ("gitdir: <repo's
 *  git folder>/worktrees/<name>"); null when it can't be read. */
export function treeOwner(dir) {
  try {
    const m = fs.readFileSync(path.join(dir, ".git"), "utf8").match(/^gitdir: (.+)$/m);
    const wt = m && path.resolve(dir, m[1].trim());
    return wt && path.basename(path.dirname(wt)) === "worktrees" ? path.dirname(path.dirname(wt)) : null;
  } catch { return null; }
}
/** Removes the laptop worktrees (commitTree) whose heavy is gone: killed before its own cleanup ran. */
export function sweepTrees(top) {
  let names = [];
  try { names = fs.readdirSync(lockDir()); } catch { return; }
  for (const n of names) {
    const pid = Number(n.slice(WT_PREFIX.length).split("-")[0]);
    if (n.startsWith(WT_PREFIX) && pid > 0 && !alive(pid)) removeTree(top, path.join(lockDir(), n));
  }
}

/** The command on the laptop: ran to its end when it exited by itself (T530); one that couldn't start, or was ended by a
 *  signal (heavy's stop included), didn't. */
async function laptopRun(o, top = "") {
  // HEAVY_COMMIT (T578): that commit, in a worktree of its own, never the checkout's files (a PR check or a landing
  // round starts from the main checkout); without it the working tree, as before
  let wt = null;
  if (process.env.HEAVY_COMMIT && top) {
    try { wt = commitTree(top, contentOf(top).commit, o.out); }
    catch (e) { notRun(`heavy couldn't check out ${process.env.HEAVY_COMMIT} on the laptop: ${e.message}`); console.error(`ringmaster heavy: couldn't check out ${process.env.HEAVY_COMMIT} on the laptop: ${e.message}`); return 75; }
  }
  const cwd = wt?.cwd(process.cwd());
  let code;
  // in the worktree, paths in the env that name the checkout name the worktree (T582: RINGMASTER_PROJECT and the like)
  const env = { ...(wt ? pointEnv(process.env, top, wt.dir) : process.env), HEAVY_MACHINE: "laptop", ...(cwd ? { PWD: cwd } : {}) };
  try { code = await run(o.cmd[0], o.cmd.slice(1), { env, ...(cwd ? { cwd } : {}) }); }
  finally { wt?.done(); }
  if (lastEnd?.error) notRun(`the command couldn't start: ${lastEnd.error}`);
  else if (lastEnd?.sig) notRun(`the command was ended by ${lastEnd.sig}`, true);
  else if (lastEnd && Number.isInteger(lastEnd.code)) ranTo(lastEnd.code, "laptop");
  else notRun("the command didn't start");
  return code;
}

/** The project's iOS build, from its config's `ios` (T776): { build, bundleId, scheme, where (xcodebuild's -project or
 *  -workspace), device } or { error } naming the keys that are missing. `scheme` defaults to the project's or workspace's
 *  name, `device` (a simulator device type) to the newest iPhone Pro the Mac has. */
export function iosConfig(ios = CONFIG.ios) {
  const v = (k) => (typeof ios?.[k] === "string" ? ios[k].trim() : "");
  const file = v("workspace") || v("project"), scheme = v("scheme") || path.basename(file).replace(/\.\w+$/, "");
  const missing = [...(v("build") ? [] : ["build"]), ...(scheme ? [] : ["project (or workspace, or scheme)"]), ...(v("bundleId") ? [] : ["bundleId"])];
  // its folder on the Mac is emptied before each job, so the name can only be one folder's
  if (!/^\w[\w.-]*$/.test(repo())) return { error: `a --kind ios job needs a plain folder name for the project on the Mac: ${JSON.stringify(repo())} (heavy.repo in .ringmaster/config.json, else its name) isn't one` };
  if (missing.length) return { error: `a --kind ios job needs "ios" in the project's .ringmaster/config.json: missing ${missing.join(", ")}. All of it: "ios": { "build": "<command that builds the web app and syncs it>", "project": "ios/App/App.xcodeproj" (or "workspace", or a "scheme" alone), "bundleId": "com.example.app" }, and "scheme" and "device" if the defaults don't fit` };
  return { build: v("build"), bundleId: v("bundleId"), scheme, where: file ? [v("workspace") ? "-workspace" : "-project", file] : [], device: v("device") };
}

// no forwards: a job needs none, a port already taken there would warn on every connection, and a project's code there
// gets no use of this machine's keys or screen
const MAC_SSH = ["BatchMode=yes", "ConnectTimeout=5", "ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no"].flatMap((v) => ["-o", v]);
/** Shell for the Mac, first on each connection that writes there: stops (75) as any user but MAC_USER (the host can change
 *  while a job waits, and another user's files aren't ours), or when heavy's folder is a link. */
const macSafe = `[ "$(id -un)" = ${MAC_USER} ] || { echo "ringmaster heavy: the mac's SSH host logs in as $(id -un), not ${MAC_USER}; nothing there is touched" >&2; exit 75; }; ` +
  '[ ! -L "$HOME/ringmaster-heavy" ] || { echo "ringmaster heavy: ~/ringmaster-heavy on the mac is a link, so nothing in it is touched" >&2; exit 75; }';
/** The Mac as this machine finds it: { configured, host, reachable, user, missing }, `missing` the tools it lacks. Read-only. */
export function probeMac(h = macHost()) {
  if (!h) return { configured: false };
  const look = 'echo "user $(id -un)"; xcrun --find simctl >/dev/null 2>&1 && xcodebuild -version >/dev/null 2>&1 || echo "lacks Xcode"; command -v pnpm >/dev/null || echo "lacks pnpm"; perl -e "alarm 10; exec @ARGV" xcrun simctl list runtimes 2>/dev/null | grep -q "^iOS " || echo "lacks an iOS simulator runtime (or simctl didn\'t answer)"';
  const r = spawnSync(sshBin(), [...MAC_SSH, h, "bash -c " + q(look)], { encoding: "utf8", timeout: 20_000 });
  const user = /^user (.+)$/m.exec(r.stdout ?? "")?.[1];
  if (r.status !== 0 && !user) return { configured: true, host: h, reachable: false };
  return { configured: true, host: h, reachable: true, user, missing: [...r.stdout.matchAll(/^lacks (.+)$/gm)].map((m) => m[1]) };
}
/** Why the Mac can't take a job, or "". */
const macProblem = (m) => !m.configured ? 'no mac set up: "mac" in the machine config (an SSH host), or RINGMASTER_MAC'
  : !m.reachable ? "the mac doesn't answer" : m.user !== MAC_USER ? `the mac's SSH host logs in as ${m.user}, not ${MAC_USER}, the user its builds run as` : m.missing.length ? `the mac lacks ${m.missing.join(", ")}` : "";

/**
 * The job on the Mac (T776), for its bash 3.2 (no flock or setsid there, so perl takes the lock and `set -m` makes the
 * groups): waits for the Mac's own lock, puts the uploaded copy in the project's place, installs, builds, starts the app
 * and runs the checks. Each step is a process group of its own, stopped whole when it ends, at the limit (exit LIMIT) and
 * when the laptop goes (stdin, a pipe it holds open, ends); the simulator device is shut down at every end. What fails
 * before the project's own build, or in the simulator, is exit 75 with no end line: the job didn't run.
 */
export const INSTALL = 'for f in pnpm-lock.yaml package-lock.json */pnpm-lock.yaml */package-lock.json; do [ -f "$f" ] || continue; case "$f" in *pnpm-lock.yaml) i="pnpm install --frozen-lockfile --reporter=silent";; *) i="npm ci --silent";; esac; ( cd "$(dirname "$f")" && $i ) || exit; done';
export function macScript({ ios, cmd, env, token, label, cwdRel = "", shot = false, waitS = 1800, limit = 0, settle = 40, simS = 60, r = repo(), install = CONFIG.heavy?.install }) {
  const how = install || INSTALL;
  return [
    `root="$HOME/ringmaster-heavy"; p="$root/"${q(r)}; in="$root/.in-${token}"; dd="$p/dd"; out="$p/out-${token}"; id=${q(ios.bundleId)}`,
    macSafe,
    // groups are made with set -m on for just the start of each: left on, bash 3.2 reports every job that ends (disown too)
    "exec 8<&0 </dev/null",
    'grp=; timer=; watch=; udid=; app=; held=; ended=',
    'say() { echo "ringmaster heavy: $*" >&2; }',
    'end() { [ -z "$1" ] || kill -KILL -- "-$1"; } 2>/dev/null',
    // TERM first, so what the job runs can tidy up; whatever is left after a moment is killed
    // the short simctl calls, each run as a step: one that never answers can't outlast the limit or a dropped
    // link, and the bound ends it where neither can: a job with no limit, and finish's own
    `simctl() { perl -e 'alarm shift; exec @ARGV or exit 127' ${simS} xcrun simctl "$@"; }`,
    `finish() { rc=$?; trap '' TERM INT HUP USR1 PIPE; if [ -n "$grp" ]; then kill -TERM -- "-$grp" 2>/dev/null; sleep 0.5; end "$grp"; fi; end "$timer"; end "$watch"`,
    '  [ -z "$udid" ] || step simctl shutdown "$udid" >/dev/null 2>&1',
    `  rm -rf "$in"; [ -z "$held" ] || rm -f "$root/who"; [ -z "$ended" ] || echo "${JOB_END_MARK} ${token} rc=$rc" >&2; exit "$rc"; }`,
    "trap finish EXIT; trap 'ended=; exit 143' TERM INT HUP; trap 'ended=; exit 141' PIPE",
    `trap 'ended=; exit ${LIMIT}' USR1`,
    "set -m; { cat <&8 >/dev/null; kill -TERM $$; } >/dev/null 2>&1 9>&- & watch=$!; set +m; disown $watch",
    // a step runs in the background and is waited for, so a signal is acted on at once
    'step() { set -m; "$@" 8<&- 9>&- & grp=$!; set +m; wait "$grp"; local rc=$?; end "$grp"; grp=; return "$rc"; }',
    `lock() { perl -MFcntl=:flock -e 'open(my $f, ">&=", 9) or exit 2; exit(flock($f, LOCK_EX | LOCK_NB) ? 0 : 1)'; }`,
    `exec 9>>"$root/lock"; said=; until lock; do [ -n "$said" ] || say "waiting for the mac: $(cat "$root/who" 2>/dev/null || echo a job)"; said=1; [ "$SECONDS" -lt ${waitS} ] || { say "gave up waiting for the mac"; exit 75; }; sleep 1; done; held=1`,
    `echo ${q(label)}" since $(date -u +%H:%MZ)" > "$root/who"`,
    `find "$root" -mindepth 1 -maxdepth 1 -name '.in-*' ! -name ".in-${token}" -mmin +120 -exec rm -rf {} +`,
    'for f in "$p" "$dd" "$dd/Build"; do [ ! -L "$f" ] || { say "$f is a link, so nothing in it is touched"; exit 75; }; done',
    `mkdir -p "$p" && find "$p" -mindepth 1 -maxdepth 1 -name 'out-*' -mmin +120 -exec rm -rf {} +`,
    'rm -rf "$p/tree" "$dd/Build/Products" && mv "$in" "$p/tree" && mkdir "$out" && cd "$p/tree" || { say "couldn\'t set up $p"; exit 75; }',
    // the project's commands run through job, which alone sets the variables sent along: none can change this script's own
    // (its own are read first, so what's sent along can't stand in for them either)
    `job() { export HEAVY_MACHINE=mac HEAVY_OUT="$out" IOS_UDID="$udid" IOS_BUNDLE_ID="$id" IOS_APP="$app"; ${Object.entries(env).map(([k, v]) => `export ${k}=${q(v)}; `).join("")}exec "$@"; }`,
    // the limit counts the install too: it runs the project's code, with the Mac's one slot held
    ...(limit > 0 ? [`set -m; { sleep ${limit}; kill -USR1 $$; } >/dev/null 2>&1 8<&- 9>&- & timer=$!; set +m; disown $timer`] : []),
    `say "installing the dependencies"; step job bash -c ${q(how)} >&2 || { say "the install failed (exit $?)"; exit 75; }`,
    // the job itself, from here on: its end is told
    `ended=1; say "building"; step job bash -c ${q(ios.build)} || { rc=$?; say ${q(`the project's build (${ios.build}) failed`)}" (exit $rc)"; exit "$rc"; }`,
    `step xcodebuild -quiet ${[...ios.where, "-scheme", ios.scheme].map(q).join(" ")} -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$dd" CODE_SIGNING_ALLOWED=NO build || { rc=$?; say "xcodebuild failed (exit $rc)"; exit "$rc"; }`,
    'app=; for a in "$dd/Build/Products/Debug-iphonesimulator/"*.app; do [ "$(plutil -extract CFBundleIdentifier raw -o - "$a/Info.plist" 2>/dev/null)" != "$id" ] || app=$a; done',
    '[ -n "$app" ] || { say "the build made no app with the bundle id $id"; exit 1; }',
    // the simulator: a device of the project's own, made once
    "sim() { ended=; say \"$1\"; exit 75; }",
    `mute() { sim "simctl $1 failed or didn't answer in ${simS} s"; }`,
    `type=${q(ios.device)}; [ -n "$type" ] || { step simctl list devicetypes > "$p/simctl" || mute "list devicetypes"; type=$(sed -nE 's/^(iPhone [0-9]+ Pro) \\(.*/\\1/p' "$p/simctl" | sort -k2,2n | tail -1); }`,
    // known by the id written down when it was made, never by its name: it is erased
    `u=; if [ -f "$p/devices" ]; then step simctl list devices available > "$p/simctl" || mute "list devices"; while read -r d t; do [ "$t" != "$type" ] || ! grep -qF "($d)" "$p/simctl" || u=$d; done < "$p/devices"; fi`,
    `[ -n "$u" ] || { step simctl create ${q(`ringmaster-${r}`)}" $type" "$type" > "$p/simctl" || mute create; u=$(cat "$p/simctl"); [ -n "$u" ] || sim "couldn't make a simulator device ($type)"; echo "$u $type" >> "$p/devices"; }`,
    'step simctl shutdown "$u" >/dev/null 2>&1; udid=$u',
    'step xcrun simctl erase "$udid" && step xcrun simctl bootstatus "$udid" -b >/dev/null || sim "the simulator didn\'t start"',
    'step xcrun simctl install "$udid" "$app" || { rc=$?; say "the app didn\'t install on the simulator"; exit "$rc"; }',
    'step xcrun simctl launch "$udid" "$id" > "$p/launched" || { rc=$?; say "the app didn\'t start on the simulator"; exit "$rc"; }',
    ...(cmd.length
      ? [`cd ${q("./" + cwdRel)} || exit; say "running the checks"; step job ${cmd.map(q).join(" ")}; exit $?`]
      // an erased device starts its first app slowly: still black 15 s in, drawn by 30, on the real run (T776)
      : [`step sleep ${settle}`,
        // simulator apps are processes of the Mac's own: one gone by now crashed as it started
        'pid=$(sed -nE "s/.*: ([0-9]+)$/\\1/p" "$p/launched"); [ -z "$pid" ] || kill -0 "$pid" 2>/dev/null || { say "the app closed by itself after it started"; exit 1; }',
        ...(shot ? ['step xcrun simctl io "$udid" screenshot "$out/launch.png" >/dev/null || sim "the screenshot failed"'] : []),
        "exit 0"]),
  ].join("\n");
}

/** Runs a --kind ios job on the Mac (T776): the tree up, macScript, HEAVY_OUT back. Its exit code, 75 when it couldn't
 *  start, LIMIT or LOST_PC as on the PC. */
async function macRun(o, ios, top, endCard, limit = null, snap = contentOf(top)) {
  const h = macHost(), token = endToken();
  const opts = [...MAC_SSH, ...linkOpts(spawnSync(sshBin(), ["-G", h], { encoding: "utf8" }).stdout ?? "")];
  let packed = null;
  const into = `"$HOME/ringmaster-heavy/.in-${token}"`;
  const up = await run(sshBin(), [...opts, h, "bash -c " + q(`${macSafe}; mkdir -p ${into} && tar -xf - -C ${into} && cat >/dev/null || { rm -rf ${into}; exit 1; }`)], { stdio: ["pipe", "inherit", "inherit"], onChild: (c) => {
    const tar = spawn("git", ["archive", "--format=tar", snap.commit], { cwd: top, stdio: ["ignore", "pipe", "inherit"] });
    packed = new Promise((done) => { tar.once("error", () => done(1)); tar.once("close", (code) => done(code ?? 1)); });
    c.once("exit", (code) => { if (code !== 0) tar.kill(); });
    c.stdin.on("error", () => {});
    tar.stdout.pipe(c.stdin);
  } });
  if (stopped) return stopped;
  if (up !== 0 || await packed !== 0) { notRun("heavy couldn't copy the tree to the Mac"); console.error("ringmaster heavy: couldn't copy the tree to the mac; nothing ran"); return 75; }
  const names = (process.env.HEAVY_ENV ?? "").split(/[\s,]+/).filter((k) => /^[A-Za-z_]\w*$/.test(k) && !/^(HEAVY_(MACHINE|OUT)|IOS_(UDID|BUNDLE_ID|APP))$/.test(k) && process.env[k] !== undefined);
  const script = macScript({ ios, cmd: o.cmd, env: Object.fromEntries(names.map((k) => [k, process.env[k]])), token, label: o.label, cwdRel: path.relative(top, process.cwd()), shot: !!o.out,
    waitS: Number(process.env.HEAVY_WAIT || 1800), limit: limit?.secs ?? 0, settle: Number(process.env.HEAVY_IOS_SETTLE ?? 40), simS: Number(process.env.HEAVY_SIMCTL_WAIT || 60) });
  const sshLog = path.join(lockDir(), `heavy-ssh-${process.pid}.log`);
  rm(sshLog);
  const t0 = mono();
  let tail = "", endRc = null;
  const code = await run(sshBin(), [...opts, "-E", sshLog, h, "bash -c " + q(script)], { stdio: ["pipe", "inherit", "pipe"], onMarks: [],
    onEnd: (t) => { tail = (tail + t).slice(-8192); endRc = pcEnded(tail, token) ?? endRc; } });
  let said = "";
  try { said = fs.readFileSync(sshLog, "utf8"); } catch {}
  rm(sshLog);
  if (said) process.stderr.write(said);
  if (stopped) { notRun("heavy was stopped on the laptop while the job ran", true); return stopped; }
  if (endRc !== code && linkLost(code, said)) {
    const words = lostWords((mono() - t0) / 1000, "the Mac");
    console.error(`ringmaster heavy: ${words}: the link dropped, so the job's state there is unknown (it stops itself once the Mac sees the link gone; the next job waits for that). Exit ${LOST_PC}.`);
    endCard?.("lost", words);
    notRun(`the link to the Mac dropped (${words})`, true);
    return LOST_PC;
  }
  if (limit && code === LIMIT && endRc === null) {
    console.error(`ringmaster heavy: stopped at its limit of ${limit.words}. ${LIMIT_HINT} See why it ran long; a longer one: --limit <min>. Exit ${LIMIT}.`);
    endCard?.("limit", `stopped at its ${minWords(limit.secs)} limit`);
    notRun(`heavy stopped it at its limit of ${limit.words}`, true);
  } else if (endRc === code) ranTo(code, "mac");
  else notRun(`the Mac side ended (exit ${code}) before the job did: a step before the build failed, or the simulator did`, true);
  if (o.out) {
    const local = process.env.HEAVY_OUT_LOCAL || path.resolve(o.out);
    fs.mkdirSync(local, { recursive: true });
    const back = code === 75 && !outcome.ran ? 0 : await run(process.env.HEAVY_RSYNC || "rsync", ["-a", "--safe-links", "-e", [sshBin(), ...opts].map(q).join(" "), `${h}:ringmaster-heavy/${repo()}/out-${token}/`, local + "/"]);
    outcome.filesReturned = back === 0 && !(code === 75 && !outcome.ran);
    if (back !== 0) console.error(`ringmaster heavy: couldn't bring back ${o.out} from the mac`);
  }
  return code;
}

/** Where a job's command and files are on an added computer: --out inside the repo follows the tree, else a folder of its own. */
const addedOut = (top, out) => { const { local, remote, inRepo } = outPaths(top, out, "tree"); return { local, there: inRepo ? remote : "out" }; };

/** Runs a job on a computer that was added (T988, core/join/jobs.mjs): the tree up, the job, its files back. The checks
 *  come right before anything is sent: a place can be waited for long, and a new approval made meanwhile. Its exit code,
 *  LIMIT or LOST_PC as on the PC. `refused` says why its command never started there: main tries the next machine. */
async function addedRun(o, { computer, project, jobs }, top, slot, endCard, limit = null, snap = contentOf(top)) {
  const { pressKeys } = await import("./press-sign.mjs"), { loginFor } = await import("./join/computer.mjs");
  const { approved, leaving } = await import("./join/approved.mjs"), keys = pressKeys();
  computer = approved(keys).find((c) => c.ok && c.id === computer.id) ?? computer;
  project = computer.projects?.find((p) => p.root === project.root) ?? project;
  const why = jobs.refusal(computer, { project, kind: o.kind, keys });
  if (why) { notRun(why); return { refused: why }; }
  const to = jobs.sshArgs(computer, loginFor(project)), token = endToken(), name = jobs.slotName(o.kind, slot);
  // the copies have a time limit: a computer that takes the link and then nothing would hold this job, and its place, for good
  const copyMs = Number(process.env.HEAVY_COPY_MS || 15 * 60_000);
  let late = false;
  const ssh = (script, { onChild, ms = copyMs, ...opts }) => {
    let t; late = false;
    return run(sshBin(), [...to, "bash -c " + q(script)], { ...opts, onChild: (c) => { t = setTimeout(() => { late = true; c.kill("SIGKILL"); }, ms); onChild?.(c); } }).finally(() => clearTimeout(t));
  };
  const drop = () => ssh(jobs.dropLines(name, token), { stdio: ["ignore", "ignore", "ignore"], ms: 30_000 });
  const never = async (why) => { await drop(); const no = `${computer.name}: ${why}`; notRun(no); return { refused: no }; };
  let packed = null;
  const up = await ssh(jobs.intoLines(token), { stdio: ["pipe", "ignore", "inherit"], onChild: (c) => {
    const tar = spawn("git", ["archive", "--format=tar", snap.commit], { cwd: top, stdio: ["ignore", "pipe", "inherit"] });
    packed = new Promise((done) => { tar.once("error", () => done(1)); tar.once("close", (code) => done(code ?? 1)); });
    c.once("exit", (code) => { if (code !== 0) tar.kill(); });
    c.stdin.on("error", () => {});
    tar.stdout.pipe(c.stdin);
  } });
  const cut = () => (Object.hasOwn(leaving(), computer.id) ? `${computer.name} is being removed, so the board stopped the job there` : "heavy was stopped on the laptop while the job ran");
  if (stopped) { if (Object.hasOwn(leaving(), computer.id)) notRun(cut()); return { code: stopped }; }
  if (up !== 0 || await packed !== 0) return never(late ? `the files took longer than ${minWords(copyMs / 1000)} to get there` : "the files couldn’t be copied there");
  const out = o.out ? addedOut(top, o.out) : null;
  // nothing the caller's environment names goes along: only how many tests at once, and where the files go
  const env = Object.fromEntries(["TEST_ALL", "TEST_WORKERS", ...(out ? ["CAPDIR"] : [])].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  if (process.env.HEAVY_ENV) console.error(`ringmaster heavy: HEAVY_ENV isn't sent to an added computer: ${process.env.HEAVY_ENV}`);
  const script = jobs.jobScript({ slot: name, cmd: o.cmd, env, cwdRel: path.relative(top, process.cwd()), out: out?.there, local: out?.local, limit: limit?.secs ?? 0, token, install: CONFIG.heavy?.install });
  const sshLog = path.join(lockDir(), `heavy-ssh-${process.pid}.log`);
  rm(sshLog);
  const t0 = mono(), silent = silentLimit(o.kind, o.limit), quiet = quietWatch({ silent, limit, token });
  let tail = "", endRc = null, endSig = null, child = null, printed = 0;
  const code = await run(sshBin(), ["-E", sshLog, ...to, "bash -c " + q(script)], { stdio: ["pipe", "pipe", "pipe"],
    onChild: (c) => { child = c; quiet.child(c); },
    onOut: (t, from) => { quiet.output(t, from); if ((printed += t.length) > jobs.BACK.printed) child.kill(); },
    onEnd: (t) => { tail = (tail + t).slice(-8192); const rc = pcEnded(tail, token); if (rc !== null) { endRc = rc; endSig = pcSignal(tail, token); } } });
  quiet.end();
  let said = "";
  try { said = fs.readFileSync(sshLog, "utf8"); } catch {}
  rm(sshLog);
  if (said) process.stderr.write(said);
  if (stopped) { notRun(cut(), true); return { code: stopped }; }
  // no start line: the job never started when that computer's own exit says so (it comes after the line would have), or
  // when ssh never got in. After any other end (the link went, ssh was killed) it may have, unseen: that computer notices
  // a dead link only after a minute, and the install can end in that time. Another machine would then run it twice
  const tooMuch = printed > jobs.BACK.printed, unseen = !quiet.started && !tooMuch && code >= 128 && !(code === 255 && neverIn(said));
  if (!quiet.started && !tooMuch && !unseen) return never(jobs.NOT_STARTED[code] ?? (code === 255 ? "it couldn’t be reached for the job" : `a step before the job failed there (exit ${code})`));
  // files that won't be fetched go too, when the job had already ended and kept them; and the uploaded ones, when it may
  // never have taken them
  const over = async (code) => { if (out || !quiet.started) await drop(); return { code }; };
  if (tooMuch) {
    console.error(`ringmaster heavy: stopped: it printed more than ${jobs.BACK.printed >> 20} MB. Exit ${LIMIT}.`);
    notRun(`heavy stopped it: it printed more than ${jobs.BACK.printed >> 20} MB`, true);
    return over(LIMIT);
  }
  if (unseen || (endRc !== code && linkLost(code, said))) {
    const words = lostWords((mono() - t0) / 1000, computer.name);
    console.error(`ringmaster heavy: ${words}: the link dropped, so the job's state there is unknown (it stops itself once that computer sees the link gone). Exit ${LOST_PC}.`);
    endCard?.("lost", words);
    notRun(`the link to ${computer.name} dropped (${words})`, true);
    return over(LOST_PC);
  }
  if (quiet.stopped || (limit && code === LIMIT && endRc === null && mono() - t0 >= limit.secs * 1000)) {
    const words = quiet.stopped ? `after ${silent.words} with no output` : `at its limit of ${limit.words}`;
    console.error(`ringmaster heavy: stopped ${words}. ${LIMIT_HINT} See why it ${quiet.stopped ? "went quiet" : "ran long"}; a longer one: --limit <min>. Exit ${LIMIT}.`);
    endCard?.("limit", quiet.stopped ? `stopped ${words}` : `stopped at its ${minWords(limit.secs)} limit`, quiet.stopped ? { silent: true } : {});
    notRun(`heavy stopped it ${words}`, true);
    return over(LIMIT);
  }
  if (endRc === code && endSig) notRun(`the command was ended by SIG${endSig} on ${computer.name}`, true);
  else if (endRc === code) ranTo(code, computer.id);
  else { notRun(`${computer.name} ended the job (exit ${code}) before its command did`, true); return over(code); }
  if (out) {
    const into = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-back-"));
    let back = null, why = "";
    try {
      const got = ssh(jobs.backLines(name, out.there), { stdio: ["ignore", "pipe", "inherit"], raw: true, onChild: (c) => {
        // it stops the moment it is more than a job may send, or isn't files
        back = jobs.takeBack(c.stdout, into).catch((e) => { why = e.message; c.kill("SIGKILL"); });
      } });
      const rc = await got, n = await back;
      if (late) why = `they took longer than ${minWords(copyMs / 1000)}`;
      if (!why && rc !== 0) why = `the copy ended with ${rc}`;
      if (!why) {
        const local = process.env.HEAVY_OUT_LOCAL || out.local;
        // again: the job can have run for an hour since the first look
        const bad = jobs.outProblem(top, local);
        if (bad) throw new Error(bad);
        jobs.land(into, local);
        if (n.dropped) console.error(`ringmaster heavy: ${n.dropped} file${n.dropped === 1 ? "" : "s"} from ${computer.name} left out: a name that starts with a dot, is HEAD, or isn't plain`);
      }
    } catch (e) { why ||= e.message; } finally { fs.rmSync(into, { recursive: true, force: true }); }
    outcome.filesReturned = !why;
    if (why) { await drop(); console.error(`ringmaster heavy: brought nothing back to ${o.out} from ${computer.name}: ${why}`); }
  }
  return { code };
}

/** The added computers a job may go to (T988), noted in addedOnes, in the order to try them: the one --on names, or, with
 *  no name, each that takes this kind for this project. A refusal by name is { error }. */
async function addedFor(o, lands, top) {
  const by = o.on && !["pc", "laptop", "mac"].includes(o.on) ? o.on.toLowerCase() : "";
  if (lands) return by ? { error: `the PR check and the landing queue's suite never run on a computer you added: their pass lets work land` } : { ids: [] };
  if (!PROJECT || (o.on && !by)) return by ? { error: "this isn't a project the board knows" } : { ids: [] };
  const [{ approved, leaving, mayRun }, { place, pressKeys }, jobs] = await Promise.all([import("./join/approved.mjs"), import("./press-sign.mjs"), import("./join/jobs.mjs")]);
  // RINGMASTER_PROJECT can name another project than the files here belong to: the approval is for that project's files only
  if (place(top) !== place(PROJECT)) return by ? { error: `these files aren't ${NAME}'s: run it from a checkout of ${NAME}` } : { ids: [] };
  const keys = pressKeys();
  const all = approved(keys), ids = [];
  const named = all.filter((c) => c.name.toLowerCase() === by);
  if (by && !named.length && Object.values(leaving()).some((c) => c.name.toLowerCase() === by)) return { error: `${o.on} is being removed` };
  if (by && !named.length) return { error: `no computer you added is called ${o.on} (Settings, Computers)` };
  if (named.length > 1) return { error: `two computers you added are called ${o.on}: rename one in Tailscale and add it again` };
  for (const computer of by ? named : all) {
    const why = !computer.ok ? `${computer.name}’s approval doesn’t check out: ${computer.why}` : !mayRun(computer.id, PROJECT, keys) ? `you didn’t pick ${NAME} for ${computer.name}` : jobs.noPlace(computer, o.kind);
    if (why && by) return { error: why };
    // under the name it was approved with: its login there comes from that, whatever the project is called now
    const project = computer.projects?.find((p) => p.root === place(PROJECT));
    // on its own, a job goes only where nothing is known to be wrong, and only one that needs nothing it isn't sent
    if (why || (!by && (computer.system !== "Linux" || !o.kind || process.env.HEAVY_ENV || jobs.lastCheck(computer.id)?.state === "failed"))) continue;
    addedOnes.set(computer.id, { computer, project, jobs, lock: jobs.lockName(computer, o.kind), places: jobs.placesFor(computer, o.kind) });
    ids.push(computer.id);
  }
  return { ids };
}

async function main() {
  // what a killed job had sent to the PC (T1042), once the killed copy's other end there has seen it end
  if (process.argv[2] === "--unsend") {
    if (!SENT.test(process.argv[3] ?? "") || !host()) process.exit(2);
    process.exit(spawnSync(sshBin(), [...SSH_OPTS, host(), `sleep 2; rm -rf -- ~/${process.argv[3]}`], { stdio: "ignore", timeout: 30_000 }).status ?? 1);
  }
  let o;
  // HEAVY_RESULT (T530): written at every exit; an old one never stands for this run
  if (process.env.HEAVY_RESULT) { rm(process.env.HEAVY_RESULT); process.on("exit", writeResult); }
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { notRun(`heavy refused the job: ${e.message}`); console.error(e.message); process.exit(2); }
  // runHeavy's, and it stays set for the command: a heavy that a landing check starts is part of what lets work land
  const lands = !!process.env.HEAVY_LANDS;
  let top = "";
  try { top = git(["rev-parse", "--show-toplevel"], { stdio: ["ignore", "pipe", "ignore"] }); } catch {}
  // a marked timing run (T496) goes through; its times line says why
  const no = o.timing ? "" : await memberSuiteRefusal(o.cmd, top);
  if (no) { notRun(`heavy refused the job: ${no}`); console.error(`ringmaster heavy: ${no}. A deliberate whole-suite timing run: add --timing "<why>" (it goes on its times line).`); process.exit(2); }
  if (o.timing) console.error(`ringmaster heavy: a timing run (T496): ${o.timing}`);
  const shut = await closePcRefusal(o, { branch: top ? gitOut(top, "branch", "--show-current") : "" });
  if (shut) { notRun(`heavy refused the job: ${shut}`); console.error(`ringmaster heavy: ${shut}`); process.exit(2); }
  // --later (T516): queued for a waiter of its own, which runs it on an empty PC and posts its numbers on the card's thread
  if (o.later) { notRun("queued to run later (--later)"); const { queueLater } = await import("./bench-later.mjs"); process.exit(await queueLater(o, top)); }
  let ios = null;
  if (o.on === "mac") {
    ios = iosConfig();
    if (ios.error) { notRun(`heavy refused the job: ${ios.error}`); console.error(`ringmaster heavy: ${ios.error}`); process.exit(2); }
    const no = !top ? "asked for the mac, but this isn't a git checkout" : macProblem(probeMac());
    if (no) { notRun(`the Mac didn't take it: ${no}`); console.error(`ringmaster heavy: ${no}; nothing ran`); process.exit(75); }
  }
  // the computers that were added (T988): the one --on names, or those that may take it when the PC is off or full
  if (!o.out && !ios) o.out = impliedOut(o.cmd);
  let extra = ios || !top ? { ids: [] } : await addedFor(o, lands, top);
  const byName = !!o.on && !["pc", "laptop", "mac"].includes(o.on);
  if (byName && !top) extra = { error: "this isn't a git checkout" };
  if (extra.ids?.length) {
    const { outProblem } = await import("./join/jobs.mjs");
    const bad = o.kind === "capture" && !o.out ? "a capture there needs --out <dir> (or CAPDIR): only that folder comes back" : o.out ? outProblem(top, process.env.HEAVY_OUT_LOCAL || o.out) : "";
    if (bad) extra = byName ? { error: bad } : { ids: [] };
  }
  if (extra.error) { notRun(`${o.on} didn't take it: ${extra.error}`); console.error(`ringmaster heavy: ${extra.error}; nothing ran`); process.exit(75); }
  const pc = o.on === "laptop" || ios || byName ? { configured: false } : probePc();
  if (o.on !== "laptop" && !ios && !byName) { try { if (notePc(pc)) console.error("ringmaster heavy: the pc is set up but not answering; the board says so"); } catch (e) { console.error(`ringmaster heavy: couldn't note the pc's state: ${e.message}`); } }
  const c = ios ? { machine: "mac", reason: "asked, ios" } : byName ? { machine: extra.ids[0], reason: "asked" + (o.kind ? `, ${o.kind}` : "") } : choose(o, pc);
  if (c.error) {
    notRun(`the PC didn't take it: ${c.error}`);
    if (process.env.HEAVY_LATER && pc.configured && !pc.reachable) outcome.pcDown = true;
    console.error(`ringmaster heavy: ${c.error}`); process.exit(75);
  }
  // on the PC only --out comes back (taken from CAPDIR or a ~/.cache/pm-out path, above): refuse a capture with none
  if (c.machine === "pc" && !o.out && o.kind === "capture") {
    notRun("heavy refused the job: a capture on the pc needs --out");
    console.error("ringmaster heavy: a capture on the pc needs --out <dir> (or CAPDIR): only that folder comes back to the laptop. Add it, or --on laptop.");
    process.exit(2);
  }
  // the PC runs a snapshot of a git checkout; a job started outside one stays on the laptop
  if (!top && c.machine === "pc") { if (o.on === "pc") { notRun("the PC didn't take it: this isn't a git checkout"); console.error("ringmaster heavy: asked for the pc, but this isn't a git checkout"); process.exit(75); } Object.assign(c, { machine: "laptop", reason: "not in a git checkout" }); }
  // a suite or build the PC would take goes to the laptop when every PC slot is busy and the laptop is free;
  // --on and benches (whose numbers belong to one machine) stay put. A computer that was added comes before the laptop (T988)
  let machines = c.machine === "pc" && !o.on && o.kind !== "bench" ? ["pc", ...extra.ids, "laptop"] : c.machine === "laptop" && !o.on ? [...extra.ids, "laptop"] : [c.machine];
  const slotsOf = (m) => (m === "pc" ? Math.max(1, Number(pc.slots) || 1) : addedOnes.get(m)?.places ?? 1);
  // the job's card for the watchdog: waiting, then running; gone when this process exits
  // its branch and head too, so a job whose branch has merged can be freed (T121)
  const branch = process.env.HEAVY_BRANCH !== undefined ? process.env.HEAVY_BRANCH : top ? gitOut(top, "branch", "--show-current") : "", head = top ? gitOut(top, "rev-parse", "HEAD") : "";
  let finishCapture, card, summary = "";
  if (o.kind === "capture" && o.out) {
    const { captureCard, startCapture } = await import("./capture-limit.mjs");
    try {
      card = captureCard({ ...o, branch, top });
      if (!card) summary = "; no card found: default limit";
      finishCapture = startCapture(card, process.env.HEAVY_OUT_LOCAL || path.resolve(o.out), stateDir());
    } catch (e) {
      notRun(e.message);
      console.error(`ringmaster heavy: ${e.message}`);
      process.exit(2);
    }
  }
  // a later bench's own run (T516): its card says so, so the watchdog never reads it as its member waiting on the PC,
  // and never frees it when its branch merges (the card doesn't wait for its numbers)
  const later = process.env.HEAVY_LATER || "";
  // a lost card (T284) outlives the process, for the board; this job's start takes down the tree's earlier lost ones
  let lost = false;
  try { clearLost(top || process.cwd()); const card = noteJob({ tree: top || process.cwd(), label: o.label, kind: o.kind, machine: machines[0], on: addedOnes.get(machines[0])?.computer.name, state: "waiting", ...(branch ? { branch } : {}), ...(head ? { head } : {}), ...(later ? { later } : {}) }); process.on("exit", () => { if (!lost) rm(card); }); } catch {}
  // a card kept after the job ends (endedCard): "lost" (T284) or "limit" (T360), its words under that key
  const endCard = (state, words, more = {}) => { try { noteJob({ state, [state]: words, ...more }); lost = true; } catch {} };
  try { const w = benchWarning(pastRuns(), { kind: o.kind, card: branch ? branchCodes(branch)[0] ?? null : null }); if (w) console.error(w); } catch {}
  const asked = Date.now();
  const checkNight = later && process.send && process.env.HEAVY_LATER_CLOSES
    ? laterNightCheck(process.env.HEAVY_LATER_CLOSES.split(",").map(Number), msg => process.send(msg)) : undefined;
  let got, limit, t0, snap = null, code, handlers = false;
  for (;;) {
    got = await acquire(machines, slotsOf, o.label, o.kind === "bench", { closePc: !!o.closePc, checkNight, behind: !!o.behind }).catch((e) => {
      if (e.missed) { notRun(e.message); process.exit(75); }
      if (e.gaveUp) giveUp();
      throw e;
    });
    // a bench may have waited hours for an empty PC: one switched off meanwhile is down (75, a later bench's waiter
    // tries again), not a lost link (76) with a lost card (T516 round 1)
    if (o.kind === "bench" && got.machine === "pc" && !probePc().reachable) {
      got.release();
      notRun("the PC stopped answering while this bench waited for it");
      console.error("ringmaster heavy: the pc stopped answering while this bench waited for it; nothing ran");
      process.exit(75);
    }
    const one = addedOnes.get(got.machine);
    console.log(`on ${one?.computer.name ?? got.machine}: ${got.machine === c.machine || c.machine === "laptop" ? c.reason : "pc busy" + (o.kind ? `, ${o.kind}` : "")}`);
    if (got.machine === "pc" && !o.out) console.error("ringmaster heavy: no --out, so only the output and exit code come back; files the job writes stay on the pc");
    // its limit on the PC (T360), from this project's past runs, said once so a member knows before it bites
    limit = got.machine !== "laptop" ? limitFor(pastRuns(), { label: o.label, kind: o.kind, cmd: o.cmd.join(" "), machine: got.machine }, o.limit) : null;
    if (got.machine !== "laptop") console.error(limit ? `ringmaster heavy: limit ${limit.words} (--limit <min> or --limit none to change it)` : "ringmaster heavy: no limit (--limit none)");
    const hush = got.machine === "pc" || one ? silentLimit(o.kind, o.limit) : null;
    if (hush) console.error(`ringmaster heavy: stopped too if it prints nothing for ${hush.words}, so let its output through (no \`| tail\`, no log file)`);
    if (!handlers) { for (const sig of Object.keys(STOP_CODES)) process.on(sig, () => stopRunning(sig)); handlers = true; }
    if (!one) c.machine = got.machine;
    let refused = "";
    try { noteJob({ machine: got.machine, state: "running", on: one?.computer.name }); } catch {}
    t0 = Date.now();
    // what runs (T376: its card, commit and tree go on the times line); a failure here leaves them off, never the run
    snap = null;
    try { if (top) snap = contentOf(top); } catch {}
    outcome = null;
    try {
      if (one) ({ code, refused = "" } = await addedRun(o, one, top, got.slot, endCard, limit, snap ?? undefined));
      else code = c.machine === "pc" ? await runPc(o, pc, top, got.slot, endCard, limit, snap ?? undefined)
        : c.machine === "mac" ? await macRun(o, ios, top, endCard, limit, snap ?? undefined) : await laptopRun(o, top);
      if (stopped) {
        code = stopped;
        if (outcome?.ran !== false) notRun("heavy was stopped while the job ran", outcome?.taken === true);
      }
      if (o.kind === "bench" && o.out && !stopped && !benchBusy) tagBench(path.resolve(o.out), c.machine, { ...(top ? { commit: snap?.head ?? git(["rev-parse", "HEAD"], { cwd: top }) } : {}), ...(c.machine === "pc" && pc.renderer ? { renderer: pc.renderer } : {}) });
    } finally { got.release(); }
    if (one && !refused) c.machine = got.machine;
    // it may not go there now, or never started there (T988): another machine takes it, unless it was asked by name
    if (refused) {
      // a stop that came during its check, which blocks (Remove was pressed, T989), counts here, not on the next machine
      await new Promise((ok) => setImmediate(ok));
      console.error(`ringmaster heavy: ${refused}; nothing ran there`);
      if (stopped || byName) process.exit(stopped || 75);
      machines = machines.filter((m) => m !== got.machine);
      try { noteJob({ machine: machines[0], on: addedOnes.get(machines[0])?.computer.name, state: "waiting" }); } catch {}
      continue;
    }
    // a bench whose PC side found a job from elsewhere on the PC (T516): nothing ran; wait for an empty PC again
    // (its mark and BENCH_BUSY together: a bench that printed the mark itself and ended some other way ran)
    if (!(benchBusy && code === BENCH_BUSY) || stopped) { benchBusy = false; break; }
    benchBusy = false; pcSlotAt = pcQuietAt = pcQuietEnd = pcLinkAt = null;
    try { noteJob({ state: "waiting" }); } catch {}
    await sleep(Number(process.env.HEAVY_BENCH_RETRY_MS) || BENCH_RETRY_MS);
    if (stopped) { notRun("heavy was stopped while a bench waited to start again"); process.exit(stopped); }
  }
  const end = Date.now();
  const entry = { at: new Date().toISOString(), machine: c.machine, ...(addedOnes.has(c.machine) ? { on: called(c.machine) } : {}), kind: o.kind, label: o.label, cmd: o.cmd.join(" "), secs: (end - t0) / 1000, code, ...timesFields({ branch, snap, asked, t0, linkAt: pcLinkAt, slotAt: pcSlotAt, quietAt: pcQuietAt, quietEnd: pcQuietEnd, end }), ...(c.machine === "pc" && Number.isFinite(pcFree) ? { freeGb: pcFree } : {}), ...(o.timing ? { timing: o.timing } : {}), ...(later ? { later } : {}) };
  if (finishCapture) {
    entry.card = card || null;
    if (outcome?.filesReturned || (c.machine === "laptop" && outcome?.ran)) {
      try {
        // over its limit is a warning on the record (T774); the exit code stays the command's own
        const { words, warning } = finishCapture(c.machine === "pc");
        summary += "; " + words;
        if (warning) {
          entry.warning = words;
          console.error(`ringmaster heavy: ${warning}${code === 0 ? " The capture passed: don't run it again." : ""}`);
        }
      } catch (e) {
        console.error(`ringmaster heavy: ${e.message}`);
        entry.code = code = code || 1;
      }
    }
  }
  console.log(recordTime(entry) + summary);
  // a later bench's waiter reads the run from here (T516, core/bench-later.mjs)
  resultEntry = { ...entry, asked: new Date(asked).toISOString() };
  await flushed();
  process.exit(code);
}

if (isMain(import.meta.url)) main();
