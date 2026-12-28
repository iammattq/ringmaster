#!/usr/bin/env node
// A later bench (T516, D-T516): `ringmaster heavy <label> --kind bench --later [--card <ID>] <command…>` returns at once.
// A waiter of its own, started here in a systemd user unit of its own (setsid where there's no systemd-run) so closing
// the member doesn't end it, its output in a log, runs the bench when the PC is empty, alone as a bench always runs,
// and posts its numbers on the card's thread (the PM's `ringmaster say`). Nothing waits for it: the card goes on to review, look and merge.
//
// - What runs is what was there when it was queued: the working tree's snapshot commit (heavy's snapshot), run through
//   HEAVY_COMMIT, from the folder it was queued in (the project's checkout, at the same place, when that folder is gone),
//   with the branch it was queued on (HEAVY_BRANCH) so its times line keeps its card. The code that runs it is what was
//   there too: core/ is copied to <state>/benches/<id>/core when it's queued, the waiter and its heavy run from that copy
//   (never the queuing worktree's core/, which a reused slot may have switched to another branch: T516 round 2), and the
//   copy is removed when the bench ends (posted or failed), or at once when the copy fails partway (T518). A record from
//   before the copy (no `code`) runs this core/.
// - The run is `ringmaster heavy … --on pc`: while the PC is down (heavy exits 75) or the link drops (76, times line or
//   not) the waiter waits RETRY_MS and runs it again; never the laptop. It gives up after GIVE_UP_H hours down in a row,
//   MISSED_MAX missed nights or LOST_MAX drops, and says so on the thread. The watchdog resumes orphaned waiters after START_MIN.
// - Whose turn it is: one waiting bench at a time, of every project's on this machine, goes to the PC: those of cards still
//   open first, then the oldest (`turn`). While it runs, a job waiting for the PC stops it (`YIELDS` times at most) and it
//   waits for an empty PC again, so it never holds up a test or a landing. A bench whose card was closed, or whose branch
//   has changed the code it was queued on, is dropped, with a line on the thread (`outdated`): looked at every LOOK_MS.
// - Its record: <state>/benches/<id>.json { id, card, label, cmd, out, limit, cwd, cwdRel, project, commit, branch,
//   queuedAt, code, state: "waiting" | "posted" | "failed", tries, yields?, recoverable, restarts?, closes?, pending?, benchLine?,
//   lost?, downSince?, lastProbe?, posted?, error? }. Beside it are <id>.log, heavy's <id>.result.json (HEAVY_RESULT)
//   and <id>.result.json.dispatch with the current try's PC name and script token.
// - The thread's line: "Bench <label>: <its last output lines>, ran <time>, waited <n> min" (with its exit when not 0).
//   The same line goes to the PM's inbox (T518, D-T518 A): a progress line in <data>/inbox/bench.jsonl, which the PM's
//   check-in shows ("bench progress: Bench fps: …"). It doesn't ring: nothing waits on a bench's numbers.
// - Each queue tidies <state>/benches/ first (pruneBenches, T518): a finished record (posted or failed) and its log,
//   result and copy go KEEP_DAYS after its last write. Recovery runs before pruning. A copy with no record (a queue
//   that died) goes START_MIN after it was made; a log or result with no record goes KEEP_DAYS after its last write (T528).
//
//   node core/bench-later.mjs run <record>    the waiter (started by queueLater)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT, STATE, projectPaths } from "./paths.mjs";
import { isMain, readJson, writeJson, localIso } from "./queue-lib.mjs";
import { argvList } from "./proc.mjs";
import { branchCodes } from "./board/origins.mjs";
import { CARD_ID, onBoard, placeOf, say, thread } from "./card-chat.mjs";
import { benchLaterHours, contentOf, fmt, line, remoteBenchStatus } from "./heavy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const laterDir = (state = process.env.HEAVY_STATE || STATE) => path.join(state, "benches");
/** How long the waiter waits before trying again while the PC is down or its link dropped (HEAVY_LATER_RETRY_MS for tests). */
const retryMs = () => Number(process.env.HEAVY_LATER_RETRY_MS) || 5 * 60_000;
export const GIVE_UP_H = 24;
const MISSED_MAX = 3;
const RESTART_MAX = 3;
export const LOST_MAX = 3;
/** How many times a running bench steps aside for a waiting job; after that it runs to its end, or a busy night would
 *  start it over for ever. */
export const YIELDS = 2;
/** How often a waiting or running bench looks whether it should still go (HEAVY_LATER_LOOK_MS for tests). */
const lookMs = () => Number(process.env.HEAVY_LATER_LOOK_MS) || 60_000;
/** The longest a thread line's output part gets. */
const OUT_MAX = 1200;
/** How long a finished bench's record, log and result are kept (pruneBenches). */
export const KEEP_DAYS = 14;
/** How long a waiting record (or a copy with no record) may go without a waiter before it's a dead one's: the time a
 *  waiter takes to start, with room. */
export const START_MIN = 10;
/** The inbox file a bench's line goes to for the PM (T518). */
export const BENCH_INBOX = "bench.jsonl";

/**
 * Queues a later bench (heavy's --later): tidies the benches folder (`prune`), writes its record, starts its waiter
 * detached, says where its numbers will appear. Returns heavy's exit code: 0 queued, 2 refused (no checkout, no card, a
 * card not on the board), 1 core/ couldn't be copied.
 * `start(record)`: starts the waiter (tests pass their own); `here`: the core/ copied for it (this one's).
 */
export async function queueLater(o, top, { cwd = process.cwd(), project = PROJECT, start = startWaiter, branch = null, now = new Date(), here = HERE, prune = pruneBenches } = {}) {
  if (!top) { console.error("ringmaster heavy: a --later bench runs a snapshot of a git checkout, and this isn't one"); return 2; }
  const b = branch ?? (git(top, "branch", "--show-current") || "");
  const card = o.card || branchCodes(b)[0] || "";
  if (!CARD_ID.test(card)) { console.error(`ringmaster heavy: a --later bench posts its numbers on a card's thread: ${card ? `${card} isn't a card id` : "this branch names no card"}; add --card <ID>`); return 2; }
  if (project && !onBoard(projectPaths(project), card)) { console.error(`ringmaster heavy: ${card} isn't a card on the board, so its numbers would have nowhere to go; add --card <ID>`); return 2; }
  const snap = contentOf(top);
  const id = `${card}-${now.getTime()}-${process.pid}`;
  const dir = laterDir();
  fs.mkdirSync(dir, { recursive: true });
  try { prune({ dir }); } catch (e) { console.error(`ringmaster heavy: couldn't tidy ${dir}: ${e.message}`); }
  const code = path.join(dir, id, "core");
  // a copy that fails partway leaves no record, so nothing would ever remove it: remove it here (T518)
  try { fs.cpSync(here, code, { recursive: true }); }
  catch (e) { fs.rmSync(path.join(dir, id), { recursive: true, force: true }); console.error(`ringmaster heavy: couldn't copy core/ for the bench (${e.message}); nothing was queued`); return 1; }
  const rec = {
    id, card, label: o.label, cmd: o.cmd, out: o.out ? path.resolve(o.out) : null, limit: o.limit ?? null,
    cwd, cwdRel: path.relative(top, cwd), project, commit: snap.commit, branch: b, queuedAt: localIso(now), code, state: "waiting", tries: 0, recoverable: true,
  };
  const file = path.join(dir, `${id}.json`);
  writeJson(file, rec);
  start(file);
  console.log(`queued: ${o.label} starts ${benchLaterHours()} local when the PC and its queue are empty; its numbers go on ${card}'s thread. Nothing waits for them. Its log: ${path.join(dir, `${id}.log`)}`);
  return 0;
}

/** The environment a waiter's unit gets: what heavy and the waiter read (a user unit starts from the user manager's). */
const UNIT_ENV = /^(PATH|HOME|USER|LANG|TZ|SSH_AUTH_SOCK|HEAVY_\w+|RINGMASTER_\w+|XDG_\w+)$/;
/**
 * Starts the waiter for `file` so it outlives the member: closing a member stops its window's systemd scope and every
 * process in it, setsid or not (T516 round 1). Where systemd-run is, the waiter is a user unit of its own
 * (ringmaster-bench-<id>, --collect, as core/pm-restart.mjs opens the PM), its output appended to the record's log;
 * elsewhere (or if systemd-run fails) a detached process (setsid); either way from the record's copy of core/. Returns
 * "unit <name>" or "detached".
 * `systemdRun`: the unit runner (BENCH_LATER_SYSTEMD_RUN in tests).
 */
export function startWaiter(file, { systemdRun = process.env.BENCH_LATER_SYSTEMD_RUN || "systemd-run", env = process.env } = {}) {
  const logFile = file.replace(/\.json$/, ".log");
  const args = [path.join(readJson(file, null)?.code ?? HERE, "bench-later.mjs"), "run", file];
  const unit = `ringmaster-bench-${path.basename(file, ".json").replace(/[^A-Za-z0-9_.-]/g, "_")}`;
  const setenv = Object.entries(env).filter(([k, v]) => UNIT_ENV.test(k) && v !== undefined).map(([k, v]) => `--setenv=${k}=${v}`);
  const r = spawnSync(systemdRun, ["--user", "--unit", unit, "--collect", "--quiet", "-p", `StandardOutput=append:${logFile}`, "-p", `StandardError=append:${logFile}`, ...setenv, process.execPath, ...args], { stdio: "ignore", timeout: 15_000 });
  if (r.status === 0) return `unit ${unit}`;
  const log = fs.openSync(logFile, "a");
  const c = spawn(process.execPath, args, { detached: true, stdio: ["ignore", log, log], env });
  c.unref();
  fs.closeSync(log);
  return "detached";
}

/** The job's own output lines, heavy's own lines left out. */
export const ownLines = (text) => String(text ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() && !/^(ringmaster heavy:|on (pc|laptop): )/.test(l));

/** The thread's line for a finished run (`r`: heavy's times line for it; `output`: what it printed). */
export function resultLine(rec, r, output) {
  const lines = ownLines(output).slice(-6);
  let what = lines.join(" · ") || "no output";
  if (what.length > OUT_MAX) what = "…" + what.slice(-OUT_MAX);
  const runS = Number(r?.runSecs ?? r?.secs ?? 0);
  const ended = r?.at ? Date.parse(r.at) : Date.now();
  const waited = Math.max(0, Math.round((ended - Date.parse(rec.queuedAt)) / 60_000 - runS / 60));
  const exit = r && r.code !== 0 ? ` (exit ${r.code})` : "";
  return `Bench ${rec.label}${exit}: ${what}, ran ${fmt(runS)}, waited ${waited} min`;
}

/** A file whose change leaves a bench's numbers standing: a guide or a test. */
const noCode = (f) => /\.md$|\.test\.|(?:^|\/)tests?\//.test(f);
/** Why a waiting bench's numbers would say nothing any more, or "": its card was closed, or its branch's own commits since
 *  (not what a merge of main brought in) changed code it was queued on. A branch that is gone can't say, so it stands. */
export function outdated(rec) {
  if (!rec.project) return "";
  const paths = projectPaths(rec.project);
  if (placeOf(paths, rec.card)?.item.closed) return `${rec.card} was closed`;
  const tip = rec.branch && git(rec.project, "rev-parse", "--verify", "-q", `refs/heads/${rec.branch}`);
  if (!tip) return "";
  const list = (...a) => git(rec.project, "-c", "core.quotePath=false", ...a).split("\n").filter(Boolean);
  const own = new Set(list("log", "--first-parent", "--no-merges", "--name-only", "--format=", `${rec.commit}..${tip}`));
  const data = path.relative(rec.project, paths.data) + "/";
  const files = own.size ? list("diff", "--name-only", rec.commit, tip).filter((f) => own.has(f) && !noCode(f) && !f.startsWith(data)) : [];
  return files.length ? `${rec.branch} has changed ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""} since it was queued` : "";
}

/** The waiting bench of the machine that goes next, its record's file: of those with a waiter running, one whose card is
 *  still open before one whose card has landed, then the oldest. `dir`: one project's benches; its siblings are the others'. */
export function turn(dir = laterDir(), argvs = argvList()) {
  const states = path.dirname(path.dirname(dir)), out = [];
  let names = [];
  try { names = fs.readdirSync(states); } catch {}
  for (const d of names.map((n) => path.join(states, n, path.basename(dir)))) {
    let files = [];
    try { files = fs.readdirSync(d).filter((n) => n.endsWith(".json") && !n.endsWith(".result.json")); } catch { continue; }
    for (const file of files.map((n) => path.join(d, n))) {
      const rec = readJson(file, null);
      if (rec?.state !== "waiting" || !runsIn(argvs, file)) continue;
      const card = rec.project ? placeOf(projectPaths(rec.project), rec.card)?.item : null;
      out.push({ file, landed: Boolean(card?.finished || card?.closed), at: Date.parse(rec.queuedAt) || 0 });
    }
  }
  return out.sort((a, b) => Number(a.landed) - Number(b.landed) || a.at - b.at || a.file.localeCompare(b.file))[0]?.file ?? null;
}

/** Runs heavy once for the record, its output passed on (to the log) and kept; resolves { code, output }. `stop()`, asked
 *  every LOOK_MS: whether to stop it now. */
function runOnce(rec, resultFile, closes, notify, fd, stop) {
  const cwd = fs.existsSync(rec.cwd) ? rec.cwd : path.join(rec.project, rec.cwdRel);
  const args = [path.join(rec.code ?? HERE, "heavy.mjs"), rec.label, "--kind", "bench", "--on", "pc",
    ...(rec.out ? ["--out", rec.out] : []), ...(rec.limit != null ? ["--limit", String(rec.limit)] : []), ...rec.cmd];
  const env = { ...process.env, HEAVY_COMMIT: rec.commit, HEAVY_BRANCH: rec.branch ?? "", HEAVY_LATER: rec.card, HEAVY_LATER_CLOSES: closes.join(","), HEAVY_RESULT: resultFile, RINGMASTER_PROJECT: rec.project };
  return new Promise((resolve) => {
    let output = "";
    const keep = (b) => { output = (output + b.toString("utf8")).slice(-64_000); };
    const c = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc", fd] });
    c.on("message", notify);
    const look = setInterval(() => { if (stop()) { clearInterval(look); c.kill("SIGTERM"); } }, lookMs());
    c.stdout.on("data", (b) => { process.stdout.write(b); keep(b); });
    c.stderr.on("data", (b) => { process.stderr.write(b); keep(b); });
    c.on("error", (e) => { clearInterval(look); resolve({ code: 127, output: output + e.message }); });
    // A descendant can keep heavy's output pipes open after its result is final.
    c.on("exit", (code) => { clearInterval(look); resolve({ code: code ?? 1, output }); });
  });
}

/** Posts `text` on the card's thread, and the same line in the PM's inbox (noteInbox); the record keeps what happened. */
function post(file, rec, text, state, speak = say) {
  // Journal the exact message and its timestamp before appending. A crash
  // between the append and the record rename must not repeat a night/result.
  rec.pending = { text, state, at: new Date().toISOString() };
  writeJson(file, rec);
  deliver(file, rec, speak);
}

function deliver(file, rec, speak) {
  const { text, state, at } = rec.pending;
  const paths = projectPaths(rec.project);
  const sent = rec.project && thread(paths, rec.card).some(l => l.from === "pm" && l.at === at && l.text === text);
  const error = sent ? "" : speak(paths, rec.card, text, at);
  delete rec.pending;
  rec.state = error && state !== "waiting" ? "failed" : state;
  rec.posted = text;
  if (error) rec.error = error;
  writeJson(file, rec);
  console.error(error ? `bench-later: couldn't post on ${rec.card}'s thread: ${error}` : `bench-later: posted on ${rec.card}'s thread: ${text}`);
  try { noteInbox(rec, text, error); } catch (e) { console.error(`bench-later: couldn't write the PM's inbox line: ${e.message}`); }
}

/** The PM's line for a bench's result (T518): a progress line in the project's inbox/bench.jsonl, not led by the card's
 *  code (a member's progress led by it counts as work on the card: checkin's stalls, the board's progress). */
export function noteInbox(rec, text, error = "", at = new Date()) {
  const where = error ? `couldn't post it on ${rec.card}'s thread: ${error}` : `on ${rec.card}'s thread`;
  inboxLine(rec, `${text} (${where})`, at);
}
/** Writes `text` as a progress line in the PM's bench inbox file; nothing for a record with no project. */
export function inboxLine(rec, text, at = new Date()) {
  if (!rec.project) return;
  const inbox = projectPaths(rec.project).inbox;
  fs.mkdirSync(inbox, { recursive: true });
  fs.appendFileSync(path.join(inbox, BENCH_INBOX), JSON.stringify({ at: at.toISOString(), kind: "progress", text }) + "\n");
}

/** Whether a process runs the waiter for `file` (`node …/bench-later.mjs run <file>`), read through proc.mjs; true where
 *  there are no processes to read (nothing is swept on a guess). */
export const waiterRuns = (file, root) => runsIn(argvList(root), file);
function runsIn(all, file) {
  if (!all) return true;
  return all.some((argv) => {
    const r = argv.indexOf("run");
    return r > 0 && /bench-later\.mjs$/.test(argv[r - 1]) && path.resolve(argv[r + 1] ?? "") === path.resolve(file);
  });
}

// Lock the stable log inode, never the JSON (writeJson replaces it). Heavy
// inherits the open description so a dead parent can't leave a second owner.
// The kernel releases it at last close, including a crash during startup.
function claim(file) {
  return lockDescriptor(fs.openSync(file.replace(/\.json$/, ".log"), "a"));
}

function lockDescriptor(fd) {
  const lock = spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
  if (lock.status === 0) return fd;
  fs.closeSync(fd);
  if (lock.status === 1) return null;
  throw new Error("could not lock the waiter log");
}

function lost(file, rec, reason, speak, retry = "Queue it again") {
  const quote = arg => /^[\w./=-]+$/.test(arg) ? arg : "'" + String(arg).replaceAll("'", "'\\''") + "'";
  const cmd = ["ringmaster", "heavy", rec.label, "--kind", "bench", "--later", "--card", rec.card,
    ...(rec.out ? ["--out", rec.out] : []), ...(rec.limit != null ? ["--limit", rec.limit] : []), ...(rec.cmd ?? ["…"])];
  rec.error = reason;
  post(file, rec, `Bench ${rec.label}: lost: ${reason}. ${retry} with ${cmd.map(quote).join(" ")}`, "failed", speak);
}

function unavailable(rec) {
  if (!rec.code || !["bench-later.mjs", "heavy.mjs"].every(n => fs.existsSync(path.join(rec.code, n)))) return "the copied core is gone";
  if (rec.project) {
    const paths = projectPaths(rec.project);
    if (!onBoard(paths, rec.card) || placeOf(paths, rec.card)?.item.closed) return "the card is closed or gone";
    if (rec.branch && !git(rec.project, "rev-parse", "--verify", `refs/heads/${rec.branch}`)) return "the branch is gone";
    if (!rec.commit || !git(rec.project, "rev-parse", "--verify", `${rec.commit}^{commit}`)) return "the queued snapshot is gone";
  }
  if (!rec.recoverable && rec.tries) return "the old waiter recorded no dispatch information";
  if (rec.restarts >= RESTART_MAX) return `the waiter disappeared after ${RESTART_MAX} restarts`;
  return "";
}

// Resume a pending thread write first, then prefer a completed result even
// when its checkout is gone. No result after dispatch is never safe to replay.
function reconcile(file, rec, speak, probe) {
  if (rec.pending) {
    deliver(file, rec, speak);
    if (rec.state !== "waiting") return true;
  }
  const result = file.replace(/\.json$/, ".result.json");
  const r = readJson(result, null);
  if (r?.ran === true) {
    const log = fs.readFileSync(file.replace(/\.json$/, ".log"), "utf8");
    const output = log.split(/^bench-later: .*: try \d+ of .*\n/m).at(-1);
    post(file, rec, resultLine(rec, r, output), "posted", speak);
    return true;
  }
  // A reboot can interrupt the waiter between heavy's failed probe and cleanup.
  if (r?.pcDown === true || !fs.existsSync(result + ".dispatch")) return false;
  const status = probe(readJson(result + ".dispatch", null) ?? {});
  if (status === "absent") lost(file, rec, "the previous PC run ended without a result", speak);
  else lost(file, rec, `the previous run ${status === "live" ? "is" : "may be"} still live on the PC`, speak,
    "Once you confirm it has ended, you can queue it again");
  return true;
}

export function recoverBenches({ dir = laterDir(), now = Date.now(), runs = waiterRuns, start = startWaiter,
  speak = say, probe = remoteBenchStatus } = {}) {
  const ended = [];
  if (!fs.existsSync(dir)) return ended;
  const stale = file => now - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? now) >= START_MIN * 60_000;
  // Give the previous bench-line holder first chance to reacquire the real
  // machine lock. A saved flag never grants admission.
  const waiting = fs.readdirSync(dir).filter(n => n.endsWith(".json") && !n.endsWith(".result.json"))
    .map(n => path.join(dir, n)).filter(stale).map(file => ({ file, rec: readJson(file, null) }))
    .filter(x => x.rec?.state === "waiting").sort((a, b) => Number(!!b.rec.benchLine) - Number(!!a.rec.benchLine)
      || Date.parse(a.rec.queuedAt) - Date.parse(b.rec.queuedAt));
  for (const { file } of waiting) {
    if (runs(file)) continue;
    let fd;
    try {
      try { fd = claim(file); }
      catch (e) {
        // A broken log still needs one reporter across simultaneous scans.
        fd = lockDescriptor(fs.openSync(dir, "r"));
        if (fd === null) continue;
        const rec = readJson(file, null);
        if (rec?.state === "waiting" && stale(file)) lost(file, rec, "cannot claim the waiter: " + e.message, speak);
        continue;
      }
      if (fd === null) continue;
      const rec = readJson(file, null);
      if (rec?.state !== "waiting" || !stale(file)) continue;
      if (!reconcile(file, rec, speak, probe)) {
        const why = unavailable(rec);
        if (why) lost(file, rec, why, speak);
        else {
          // Renew the ten-minute startup grace under lock before handing off.
          rec.restarts = (rec.restarts ?? 0) + 1;
          writeJson(file, rec);
          fs.closeSync(fd);
          fd = null;
          try { start(file); } catch (e) { lost(file, rec, "could not start the waiter: " + e.message, speak); }
        }
      }
      if (rec.state === "failed") ended.push(path.basename(file, ".json"));
    } catch (e) { console.error(`bench-later: recovery of ${file} failed: ${e.message}`); }
    finally { if (fd != null) fs.closeSync(fd); }
  }
  return ended;
}

/** Recover first. Pruning itself never ends a waiting record. */
export function pruneBenches({ dir = laterDir(), now = Date.now(), runs = waiterRuns } = {}) {
  const done = { removed: [], ended: recoverBenches({ dir, now, runs }), copies: [], orphans: [] };
  let names;
  try { names = fs.readdirSync(dir); } catch { return done; }
  const age = (f) => { try { return now - fs.statSync(f).mtimeMs; } catch { return 0; } };
  const rm = (f) => fs.rmSync(f, { recursive: true, force: true });
  const ids = new Set(names.filter((n) => n.endsWith(".json") && !n.endsWith(".result.json")).map((n) => n.slice(0, -5)));
  for (const id of ids) {
    const file = path.join(dir, `${id}.json`), copy = path.join(dir, id);
    const rec = readJson(file, null);
    if (!rec) continue;
    if (rec.state !== "posted" && rec.state !== "failed") continue; // not a bench record: leave it be
    if (age(file) >= KEEP_DAYS * 86_400_000) {
      for (const f of [file, path.join(dir, `${id}.log`), path.join(dir, `${id}.result.json`), path.join(dir, `${id}.result.json.dispatch`), copy]) rm(f);
      done.removed.push(id);
    } else if (fs.existsSync(copy)) { rm(copy); done.copies.push(id); }
  }
  // a copy with no record: a queue that died between the copy and the record
  for (const n of names) {
    const f = path.join(dir, n);
    if (ids.has(n) || !fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() || age(f) < START_MIN * 60_000) continue;
    rm(f); done.copies.push(n);
  }
  // a log or result with no record beside it (its record removed by hand, a waiter that wrote after its record went)
  for (const n of names) {
    const m = n.match(/^(.+?)\.(log|result\.json(?:\.dispatch)?)$/);
    if (!m || ids.has(m[1]) || age(path.join(dir, n)) < KEEP_DAYS * 86_400_000) continue;
    rm(path.join(dir, n)); done.orphans.push(n);
  }
  return done;
}

/** The waiter: runs the bench until it gets a result (the PC down or a dropped link: wait and again), then posts it,
 *  and removes its copy of core/ (the copy's folder beside the record, nothing else).
 *  `run(rec, resultFile)` runs it once ({ code, output }), `speak` posts (card-chat's say): tests pass their own. */
export async function waiter(file, { run = runOnce, speak = say, probe = remoteBenchStatus, next = turn, busy = () => line("pc").length > 0 } = {}) {
  const fd = claim(file);
  if (fd === null) return 0;
  const rec = readJson(file, null);
  try {
    if (!rec) { console.error(`bench-later: no record at ${file}`); return 2; }
    if (rec.state !== "waiting") return 0;
    if (reconcile(file, rec, speak, probe)) return rec.state === "posted" ? 0 : 1;
    return await runUntilDone(file, rec, run, speak, fd, { next, busy });
  } finally {
    fs.closeSync(fd);
    const own = file.replace(/\.json$/, "");
    if (rec?.state !== "waiting" && rec?.code && path.dirname(rec.code) === own) fs.rmSync(own, { recursive: true, force: true });
  }
}

// Build local calendar dates rather than adding 24 hours across a clock change.
function nightCloses(queuedAt, end) {
  const queued = new Date(queuedAt);
  const [hour, minute] = end.split(":").map(Number);
  const close = day => +new Date(queued.getFullYear(), queued.getMonth(), queued.getDate() + day, hour, minute);
  const first = close(0) <= +queued ? 1 : 0;
  return Array.from({ length: MISSED_MAX }, (_, i) => close(first + i));
}

const dateLabel = date => date.toLocaleDateString("en-US", { month: "short", day: "numeric" });

async function runUntilDone(file, rec, run, speak, fd, { next, busy }) {
  const resultFile = file.replace(/\.json$/, ".result.json");
  const [start, end] = benchLaterHours().split("-");
  const closes = rec.closes ??= nightCloses(rec.queuedAt, end);
  const windowName = start > end ? "night" : "window";
  let { lost = 0, downSince = null, lastProbe = null } = rec;
  // Both the retry loop and heavy's lock wait can cross a close, including
  // several in one sleep. Only this waiter consumes closes and writes the thread.
  function missed(through, why, outage = false) {
    while (through >= closes[0]) {
      const close = new Date(closes.shift());
      const next = new Date(close);
      if (start < end) next.setDate(next.getDate() + 1);
      const stop = !closes.length || outage;
      const what = !closes.length ? `missed ${MISSED_MAX} ${windowName}s` : `missed the ${windowName}`;
      let text = `Bench ${rec.label} ${what} ending ${dateLabel(close)}${why}.`;
      if (stop) text += ` Stopped waiting. Queue it again with ringmaster heavy ${rec.label} --kind bench --later …`;
      else if (through < closes[0]) {
        // On waking, only promise a retry for a window that hasn't already passed.
        const [hour, minute] = start.split(":").map(Number);
        next.setHours(hour, minute, 0, 0);
        text += through >= +next ? " Still queued for the current window." : ` Still queued for ${dateLabel(next)} at ${start} local.`;
      }
      post(file, rec, text, stop ? "failed" : "waiting", speak);
      if (stop) return true;
    }
    return false;
  }
  const pause = " while the waiter was paused, possibly because the laptop was asleep";
  const noAnswer = " because the PC wasn't answering";
  const gap = retryMs() + 60_000;
  const outageMs = GIVE_UP_H * 3600_000;
  const outageReason = `the PC failed every reachability check for ${GIVE_UP_H} h`;
  const mine = () => { const f = next(path.dirname(file)); return !f || path.resolve(f) === path.resolve(file); };
  // why the run in hand was stopped: "outdated" and "turn" while it waits for the PC, "yield" once it runs there
  let stopped = "";
  const stop = () => {
    if (!fs.existsSync(resultFile + ".dispatch")) stopped = outdated(rec) ? "outdated" : mine() ? "" : "turn";
    else if ((rec.yields ?? 0) < YIELDS && busy()) stopped = "yield";
    return stopped;
  };
  for (;;) {
    const old = outdated(rec);
    if (old) { rec.error = old; post(file, rec, `Bench ${rec.label} dropped: ${old}. Its numbers would be for old code`, "failed", speak); return 1; }
    if (!mine()) {
      if (missed(Date.now(), " while other benches went first")) return 1;
      lastProbe = Date.now();
      await new Promise((res) => setTimeout(res, lookMs()));
      continue;
    }
    stopped = "";
    const before = Date.now();
    const paused = before - (lastProbe ?? Date.parse(rec.queuedAt)) > gap;
    // When both limits fall together, confirm the outage before posting one final line.
    const confirm = before >= closes[0] && !paused && downSince !== null && before - downSince >= outageMs;
    if (!confirm && missed(before, paused ? pause : downSince !== null ? noAnswer : "")) return 1;
    rec.tries = (rec.tries ?? 0) + 1;
    rec.benchLine = false;
    writeJson(file, rec);
    console.error(`bench-later: ${localIso(new Date())}: try ${rec.tries} of ${rec.label} for ${rec.card}`);
    fs.rmSync(resultFile, { force: true });
    fs.rmSync(resultFile + ".dispatch", { force: true });
    const { code, output } = await run(rec, resultFile, [...closes], ({ through, paused, benchLine }) => {
      if (benchLine) { rec.benchLine = true; writeJson(file, rec); return; }
      if (confirm) missed(before, noAnswer);
      missed(through, paused ? pause : " while waiting for other jobs to finish");
    }, fd, stop);
    rec.benchLine = false;
    // Count only consecutive restarts without a completed heavy attempt.
    rec.restarts = 0;
    if (!closes.length) return 1;
    const r = readJson(resultFile, null);
    // A successful confirming probe can return a result without a close notification.
    if (confirm && !r?.pcDown && missed(before, noAnswer)) return 1;
    // heavy ran it to its end (T530: the result says ran): post what it found, pass or fail; any other ending (a lost
    // link, the PC down) goes by heavy's exit below
    if (r?.ran === true) { post(file, rec, resultLine(rec, r, output), "posted", speak); return 0; }
    if (stopped) {
      if (stopped === "yield") { rec.yields = (rec.yields ?? 0) + 1; writeJson(file, rec); console.error(`bench-later: ${rec.label} stopped for a job waiting for the PC (${rec.yields} of ${YIELDS}); it waits for an empty PC again`); }
      lastProbe = Date.now();
      continue;
    }
    // Only consecutive failed reachability probes count. A 75 can also
    // mean setup failed, or the PC went away after hours in the queue.
    const now = Date.now();
    const down = code === 75 && r?.pcDown === true;
    if (down) fs.rmSync(resultFile + ".dispatch", { force: true });
    // Heavy can spend hours running or waiting. That time is never evidence of sleep.
    downSince = down ? (paused || now - before > gap ? now : downSince ?? now) : null;
    lastProbe = now;
    if (code === 76) lost++;
    if (code === 75) lost = 0;
    Object.assign(rec, { downSince, lastProbe, lost });
    writeJson(file, rec);
    const outage = downSince !== null && now - downSince >= outageMs;
    const reason = outage ? ` because ${outageReason}` : down ? noAnswer : code === 76 ? " because the link to the PC dropped" : "";
    if (missed(now, reason, outage)) return 1;
    const retry = (code === 75 && !outage) || (code === 76 && lost < LOST_MAX);
    if (!retry) {
      const why = code === 75 ? outageReason : code === 76 ? `its link to the PC dropped ${lost} times` : `heavy exited ${code} without running it`;
      post(file, rec, `Bench ${rec.label}: didn't run: ${why}. Last lines: ${ownLines(output).slice(-3).join(" · ") || "none"}. Queue it again with ringmaster heavy ${rec.label} --kind bench --later …`, "failed", speak);
      return 1;
    }
    const delay = Math.min(retryMs(), closes[0] - now);
    const problem = down ? "the PC isn't answering" : code === 75 ? "the PC didn't take the bench" : "the link dropped";
    console.error(`bench-later: ${problem}; trying again in ${Math.round(delay / 60_000) || "<1"} min`);
    await new Promise((res) => setTimeout(res, delay));
  }
}

function git(cwd, ...args) {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
}

if (isMain(import.meta.url)) {
  const [cmd, file] = process.argv.slice(2);
  if (cmd !== "run" || !file) { console.error("usage: node core/bench-later.mjs run <record>"); process.exit(2); }
  waiter(path.resolve(file)).then((c) => process.exit(c));
}
