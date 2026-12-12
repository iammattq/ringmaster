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
//   or LOST_MAX drops, and says so on the thread. A record left "waiting" by a reboot isn't resumed: queue it again.
// - Its record: <state>/benches/<id>.json { id, card, label, cmd, out, limit, cwd, cwdRel, project, commit, branch,
//   queuedAt, code, state: "waiting" | "posted" | "failed", tries, posted?, error? }, its output <id>.log beside it, and heavy's
//   times line for the run <id>.result.json (HEAVY_RESULT).
// - The thread's line: "Bench <label>: <its last output lines>, ran <time>, waited <n> min" (with its exit when not 0).
//   The same line goes to the PM's inbox (T518, D-T518 A): a progress line in <data>/inbox/bench.jsonl, which the PM's
//   check-in shows ("bench progress: Bench fps: …"). It doesn't ring: nothing waits on a bench's numbers.
// - Each queue tidies <state>/benches/ first (pruneBenches, T518): a finished record (posted or failed) and its log,
//   result and copy go KEEP_DAYS after its last write; a record still "waiting" whose waiter is gone (a reboot, a failed
//   start; no process runs `bench-later.mjs run <record>`, START_MIN after its last write) is marked failed, its copy
//   removed and the PM told in the same inbox file which card's bench was lost (T528); a copy with no record (a queue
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
import { CARD_ID, onBoard, say } from "./card-chat.mjs";
import { contentOf, fmt } from "./heavy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const laterDir = (state = process.env.HEAVY_STATE || STATE) => path.join(state, "benches");
/** How long the waiter waits before trying again while the PC is down or its link dropped (HEAVY_LATER_RETRY_MS for tests). */
const retryMs = () => Number(process.env.HEAVY_LATER_RETRY_MS) || 5 * 60_000;
export const GIVE_UP_H = 24;
export const LOST_MAX = 3;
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
    cwd, cwdRel: path.relative(top, cwd), project, commit: snap.commit, branch: b, queuedAt: localIso(now), code, state: "waiting", tries: 0,
  };
  const file = path.join(dir, `${id}.json`);
  writeJson(file, rec);
  start(file);
  console.log(`queued: ${o.label} runs when the PC is empty (alone, as a bench always does); its numbers go on ${card}'s thread. Nothing waits for them. Its log: ${path.join(dir, `${id}.log`)}`);
  return 0;
}

/** The environment a waiter's unit gets: what heavy and the waiter read (a user unit starts from the user manager's). */
const UNIT_ENV = /^(PATH|HOME|USER|LANG|SSH_AUTH_SOCK|HEAVY_\w+|RINGMASTER_\w+|XDG_\w+)$/;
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

/** Runs heavy once for the record, its output passed on (to the log) and kept; resolves { code, output }. */
function runOnce(rec, resultFile) {
  const cwd = fs.existsSync(rec.cwd) ? rec.cwd : path.join(rec.project, rec.cwdRel);
  const args = [path.join(rec.code ?? HERE, "heavy.mjs"), rec.label, "--kind", "bench", "--on", "pc",
    ...(rec.out ? ["--out", rec.out] : []), ...(rec.limit != null ? ["--limit", String(rec.limit)] : []), ...rec.cmd];
  const env = { ...process.env, HEAVY_COMMIT: rec.commit, HEAVY_BRANCH: rec.branch ?? "", HEAVY_LATER: rec.card, HEAVY_RESULT: resultFile, RINGMASTER_PROJECT: rec.project };
  return new Promise((resolve) => {
    let output = "";
    const keep = (b) => { output = (output + b.toString("utf8")).slice(-64_000); };
    const c = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    c.stdout.on("data", (b) => { process.stdout.write(b); keep(b); });
    c.stderr.on("data", (b) => { process.stderr.write(b); keep(b); });
    c.on("error", (e) => resolve({ code: 127, output: output + e.message }));
    c.on("exit", (code) => resolve({ code: code ?? 1, output }));
  });
}

/** Posts `text` on the card's thread, and the same line in the PM's inbox (noteInbox); the record keeps what happened. */
function post(file, rec, text, state, speak = say) {
  const error = speak(projectPaths(rec.project), rec.card, text);
  writeJson(file, { ...rec, state: error ? "failed" : state, posted: text, ...(error ? { error } : {}) });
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
export function waiterRuns(file, root) {
  const all = argvList(root);
  if (!all) return true;
  return all.some((argv) => {
    const r = argv.indexOf("run");
    return r > 0 && /bench-later\.mjs$/.test(argv[r - 1]) && path.resolve(argv[r + 1] ?? "") === path.resolve(file);
  });
}

/** Tidies the benches folder (T518): see the header. `runs(file)`: whether its waiter runs (waiterRuns); `note(rec,
 *  text)`: the PM's line for a lost bench (inboxLine, the file noteInbox writes). Returns what it did: { removed: [ids], ended: [ids marked failed],
 *  copies: [ids whose copy went], orphans: [log and result files removed with no record] }. */
export function pruneBenches({ dir = laterDir(), now = Date.now(), runs = waiterRuns, note = inboxLine } = {}) {
  const done = { removed: [], ended: [], copies: [], orphans: [] };
  let names;
  try { names = fs.readdirSync(dir); } catch { return done; }
  const age = (f) => { try { return now - fs.statSync(f).mtimeMs; } catch { return 0; } };
  const rm = (f) => fs.rmSync(f, { recursive: true, force: true });
  const ids = new Set(names.filter((n) => n.endsWith(".json") && !n.endsWith(".result.json")).map((n) => n.slice(0, -5)));
  for (const id of ids) {
    const file = path.join(dir, `${id}.json`), copy = path.join(dir, id);
    const rec = readJson(file, null);
    if (!rec) continue;
    if (rec.state === "waiting") {
      if (age(file) < START_MIN * 60_000 || runs(file)) continue;
      writeJson(file, { ...rec, state: "failed", error: "its waiter ended before the bench ran (a reboot, or it never started): queue it again" });
      done.ended.push(id);
      // nothing posts for a waiter that's gone: the PM hears here (T528), on the inbox only (a queue's tidy doesn't write threads)
      try { note(rec, `Bench ${rec.label ?? id}: lost: its waiter ended before the bench ran (a reboot, or it never started), so ${rec.card ?? "its card"} gets no numbers. Queue it again with ringmaster heavy ${rec.label ?? "<label>"} --kind bench --later …`); } catch { /* the tidy goes on */ }
      if (fs.existsSync(copy)) { rm(copy); done.copies.push(id); }
      continue;
    }
    if (rec.state !== "posted" && rec.state !== "failed") continue; // not a bench record: leave it be
    if (age(file) >= KEEP_DAYS * 86_400_000) {
      for (const f of [file, path.join(dir, `${id}.log`), path.join(dir, `${id}.result.json`), copy]) rm(f);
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
    const m = n.match(/^(.+?)\.(log|result\.json)$/);
    if (!m || ids.has(m[1]) || age(path.join(dir, n)) < KEEP_DAYS * 86_400_000) continue;
    rm(path.join(dir, n)); done.orphans.push(n);
  }
  return done;
}

/** The waiter: runs the bench until it gets a result (the PC down or a dropped link: wait and again), then posts it,
 *  and removes its copy of core/ (the copy's folder beside the record, nothing else).
 *  `run(rec, resultFile)` runs it once ({ code, output }), `speak` posts (card-chat's say): tests pass their own. */
export async function waiter(file, { run = runOnce, speak = say } = {}) {
  const rec = readJson(file, null);
  if (!rec) { console.error(`bench-later: no record at ${file}`); return 2; }
  try { return await runUntilDone(file, rec, run, speak); }
  finally {
    const own = file.replace(/\.json$/, "");
    if (rec.code && path.dirname(rec.code) === own) fs.rmSync(own, { recursive: true, force: true });
  }
}

async function runUntilDone(file, rec, run, speak) {
  const resultFile = file.replace(/\.json$/, ".result.json");
  let lost = 0, downSince = null;
  for (;;) {
    rec = { ...rec, tries: (rec.tries ?? 0) + 1 };
    writeJson(file, rec);
    console.error(`bench-later: ${localIso(new Date())}: try ${rec.tries} of ${rec.label} for ${rec.card}`);
    fs.rmSync(resultFile, { force: true });
    let { code, output } = await run(rec, resultFile);
    const r = readJson(resultFile, null);
    // heavy ran it to its end (T530: the result says ran): post what it found, pass or fail; any other ending (a lost
    // link, the PC down) goes by heavy's exit below
    if (r?.ran === true) { post(file, rec, resultLine(rec, r, output), "posted", speak); return 0; }
    // how long the PC has been down: since the first of this run of 75s, not since it was queued (a bench may wait for
    // an empty PC for days inside heavy)
    downSince = code === 75 ? downSince ?? Date.now() : null;
    const downH = downSince === null ? 0 : (Date.now() - downSince) / 3600_000;
    if (code === 76) lost++;
    if (code === 75) lost = 0; // a dropped link then the PC down (switched off for the night): the drops start over
    const retry = (code === 75 && downH < GIVE_UP_H) || (code === 76 && lost < LOST_MAX);
    if (!retry) {
      const why = code === 75 ? `the PC stayed down for ${GIVE_UP_H} h` : code === 76 ? `its link to the PC dropped ${lost} times` : `heavy exited ${code} without running it`;
      post(file, rec, `Bench ${rec.label}: didn't run: ${why}. Last lines: ${ownLines(output).slice(-3).join(" · ") || "none"}. Queue it again with ringmaster heavy ${rec.label} --kind bench --later …`, "failed", speak);
      return 1;
    }
    console.error(`bench-later: ${code === 75 ? "the PC isn't answering" : "the link dropped"}; trying again in ${Math.round(retryMs() / 60_000) || "<1"} min`);
    await new Promise((res) => setTimeout(res, retryMs()));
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
