#!/usr/bin/env node
// The suite on main after a merge (T104). Every S merge goes through before the whole suite: `ringmaster merge` then
// starts the suite on the merged commit, in the background, through `ringmaster heavy --kind suite --on pc` (the
// project config's `suite`, default "pnpm test"). So does a merge with --fix-red. The harness starts it, never the PM
// (D261: the PM runs no suites).
//   green   main is fine; a red before it is cleared
//   red     a watch.json alarm (it rings the PM, the board shows it) and every further `ringmaster merge` is refused,
//           naming the run, until a run is green again: the fix merges with `ringmaster merge … --fix-red`, whose own
//           suite after it clears the red when green
//   unrun   the PC didn't take it (down or not set up), or heavy stopped it at its time limit (T360, exit 124 with
//           heavy's stop line), or a newer merge's run replaced it in its quiet wait (T488, below): nothing changes; a
//           red stays red
// Main going red (green or unrun before it, not a red rerun) is an incident on the metrics log (T180, area harness:
// core/metrics-events.mjs).
// Its state is STATE/main-suite.json ({ id, label, commit, after, state, at, log, ended? }); each run's output is in
// STATE/main-suite-<id>.log. A run that finishes after a newer one replaced it (neither the record nor its pending) leaves the
// newer one's state alone, red or green: an older red never overwrites a newer green.
//
//   ringmaster suite status   the last run on main
//   ringmaster suite run      the designer's rerun on main as it is now (a flaky red), offered on the red card (its
//                             Rerun button, core/board/actions.mjs); refused from the PM's session
//
// Held for green (T156): a merge refused only because main is red, on an approved answer (the doorbell's routine Merge or
// Good, or the PM's own run with an approved decide or look), is recorded in STATE/held-merges.json ([{ branch, id, args,
// at }], core/merge.mjs). The red card lists them. When a run turns green, each runs once through `ringmaster merge`, in
// the order held, with --expect (so an answer the designer changed meanwhile is refused): one that goes through is told
// to the PM in the doorbell's digest, one that refuses rings the PM (a `held-merge` bell line). Fix merges are never held.
//
// Tested once (T480, D-testonce): before starting the suite after a merge, `ringmaster merge` looks in heavy's times
// (<state>/heavy-times.jsonl) for a passing whole-suite run on the PC of the merged commit's tree (coveringRun): the PR
// suite's or a member's own. Found, no run starts: the merge is recorded green on main (coverSuite, `covered` naming that run), so a
// red clears and the held merges go as on any green. A whole-suite run is one booked as a suite whose command is exactly
// the config's suite (bare or as `sh -c`), or the package script it names run bare (wholeSuiteCmds): file args, flags,
// env settings or anything chained make it partial. The merge tree equals the branch's only when the branch already
// held main, so a main that moved in between gives another tree and the suite runs as before.
//
// Quiet first (T488, D-T488wait): a run after a merge waits QUIET_MS (5 min) before it asks for the PC, and a newer
// merge's run replaces it meanwhile (the record's `replaced` names it: unrun, "replaced by a newer merge"), so a burst of
// merges costs one run, on the last. When the wait ends the run tests main's head as it is then (the record's commit
// moves to it), never an older merged commit. A run already going (`started`) is never stopped: a merge meanwhile is
// noted on it (`next`: the last such merge, however many), and when it ends, its result recorded for the commit it
// tested as always, one more run starts on main's newest head, after the quiet wait counted from that last merge. The
// designer's rerun (`ringmaster suite run`) starts at once (or right after a run going).
// A run counts as going only while its runner (`runner`, the `suite.mjs _run <id>` process) lives: one whose runner is
// gone (a restart, a crash) is replaced like a waiting one ("its run had stopped"), never left `running` for ever. Every
// write of the record (startSuite, coverSuite, a run's own) reads and writes it whole under main-suite.json.lock.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, PROJECT, STATE, WATCH, harnessEnv, needProject } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { bellFile } from "./board/actions.mjs";
import { projectPaths } from "./paths.mjs";
import { incident } from "./metrics-events.mjs";
import { LIMIT, pastRuns } from "./heavy.mjs";
import { proc } from "./proc.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FILE = () => `${STATE}/main-suite.json`;
export const RED_ID = "W-main-red";

/** The last suite run on main, or null. */
export const lastRun = () => readJson(FILE(), null);
/** The red run holding merges, or null. */
export const redRun = () => { const r = lastRun(); return r?.state === "red" ? r : null; };

/** The merges held for green (T156): [{ branch, id, args, answers, at, running? }], oldest first. `answers`: the answers
 *  it was held on (the decide's or look's, and its paired look's), which core/pm-guard.mjs counts as handled while they
 *  stand. `running`: when runHeld started it (an entry leaves the list only once its merge has an outcome). */
export const HELD = () => `${STATE}/held-merges.json`;
export const readHeld = () => { const l = readJson(HELD(), []); return Array.isArray(l) ? l.filter(h => h?.branch && h?.id && Array.isArray(h.args)) : []; };
/** How the red card names a held merge: its branch's codes, then its decide or look ("T153 (L-T153)"). */
export const heldName = (h) => { const c = branchCodes(h.branch); return c.length ? `${c.join(", ")} (${h.id})` : `${h.branch} (${h.id})`; };
/** Records a merge held for green, after any held before it; the same branch and item again replaces its args in place. */
export function holdMerge({ branch, id, args, answers = {} }) {
  const l = readHeld(), at = l.findIndex(h => h.branch === branch && h.id === id);
  const h = { branch, id, args, answers, at: new Date().toISOString() };
  if (at >= 0) l[at] = { ...h, at: l[at].at }; else l.push(h);
  fs.mkdirSync(STATE, { recursive: true });
  writeJson(HELD(), l);
  setWatch(lastRun());
  return l;
}

/** The red card: an alarm in watch.json (the watchdog keeps it there while main-suite.json is red). `rerunning` while a
 *  newer run is queued or going (a rerun, or a fix's suite): the card says so and its Rerun is off. `held`: the merges
 *  that run on green (T156). */
export function redItem(r, held = readHeld()) {
  const names = held.map(heldName);
  return {
    id: RED_ID,
    title: `Main is red: the suite after ${r.after} failed (run ${r.id})`,
    what: `The whole suite failed on main at ${r.commit} (${r.label}; its output in ${r.log}). Every merge is held until main is green: the fix merges with ringmaster merge <branch> … --fix-red, and the suite after it clears this when it passes. If the failure is flaky, rerun it.${r.pending ? " Rerunning the suite…" : ""}${names.length ? ` Held: ${names.join(", ")}.` : ""}`,
    commands: ["ringmaster suite run"],
    auto: "suite",
    dismiss: false,
    ...(r.pending ? { rerun: { at: r.pending.at, label: r.pending.label } } : {}),
    ...(names.length ? { held: names } : {}),
  };
}

function setWatch(r) {
  const w = readJson(WATCH, null) ?? { runs: [] };
  const runs = (w.runs ?? []).filter(x => x.id !== RED_ID);
  if (r?.state === "red") runs.push(redItem(r));
  writeJson(WATCH, { ...w, runs });
}

/** How long a run after a merge waits for no newer merge before it asks for the PC (T488). SUITE_QUIET_MS overrides
 *  it (the tests' setting, vitest.config.mjs). */
export const QUIET_MS = 5 * 60_000;
const quietMs = () => { const v = process.env.SUITE_QUIET_MS; return v !== undefined && v !== "" && Number(v) >= 0 ? Number(v) : QUIET_MS; };
/** How often a run in its quiet wait looks whether a newer one replaced it. */
const POLL_MS = 2000;
export const REPLACED = "replaced by a newer merge";
/** Why a started run is replaced: its runner (`suite.mjs _run <id>`, pid `runner`) is gone, a restart or a crash. */
export const STOPPED = "its run had stopped";
/** Whether started run `r` is still going: its runner's pid is still `suite.mjs _run <id>` (a reused pid isn't). */
const going = (r) => Boolean(r?.runner) && new RegExp(`suite\\.mjs _run ${r.id}$`).test(proc.info(r.runner)?.args ?? "");
/** How long a held lock counts as live: every write under it takes milliseconds, so older is a dead writer's. */
const LOCK_STALE_MS = 10_000;
/** Runs `fn` holding the record's lock (a folder made exclusively), so startSuite, coverSuite and a run's record() never
 *  write over each other's read: each reads, changes and writes the record whole. A lock older than LOCK_STALE_MS is
 *  taken over. */
function withLock(fn) {
  fs.mkdirSync(STATE, { recursive: true });
  const lock = `${FILE()}.lock`;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

/** Starts the suite on `commit` of main in the background; `after` names what merged. It asks for the PC after `quiet`
 *  ms with no newer run (T488; the designer's rerun passes 0). A run still in its quiet wait is replaced (named in the
 *  record's `replaced`); a run already going is left to finish, and this merge is noted on it as its `next` (D-T488wait):
 *  the record returned then is that note, state "next". Returns the run's record. */
export function startSuite({ commit, after, quiet = quietMs() }) {
  fs.mkdirSync(STATE, { recursive: true });
  const id = `${Date.now().toString(36)}`;
  const now = new Date();
  let was, r;
  const noted = withLock(() => {
    was = lastRun();
    // the run going or waiting: the record, or the run beside a red
    const old = was?.state === "running" ? was : was?.pending?.state === "running" ? was.pending : null;
    if (old?.started && going(old)) {
      const next = { commit, after, at: now.toISOString(), quiet };
      writeJson(FILE(), withRun(was, old.id, (x) => ({ ...x, next })));
      return { id: old.id, label: `main suite after ${after}`, commit, after, state: "next", at: next.at, log: old.log };
    }
    r = { id, label: `main suite after ${after}`, commit, after, state: "running", at: now.toISOString(), quietUntil: new Date(now.getTime() + quiet).toISOString(), log: `${STATE}/main-suite-${id}.log` };
    // a run still waiting, or one marked going whose runner is gone (it would hold `running` for ever)
    if (old) r.replaced = { id: old.id, commit: old.commit, after: old.after, state: "unrun", why: old.started ? STOPPED : REPLACED };
    // a red stays red (and named) until a run is green: the new run is recorded beside it
    writeJson(FILE(), was?.state === "red" ? { ...was, pending: r } : r);
    return null;
  });
  if (noted) return noted;
  const out = fs.openSync(r.log, "w");
  const env = harnessEnv();
  spawn("node", [`${here}/suite.mjs`, "_run", id], { detached: true, stdio: ["ignore", out, out], env, cwd: PROJECT }).unref();
  // the red card says the rerun is going at once, not at the watchdog's next tick
  if (was?.state === "red") setWatch(lastRun());
  return r;
}

/** The `cmd`s heavy-times.jsonl books for a whole run of `suite` (T480): the suite as is or as `sh -c <suite>` (the
 *  harness's own runs), and, when the suite is a package script ("pnpm test", "npm run test:all"), that script's body
 *  from `scripts` run bare, through npx, pnpm exec or pnpm. A body with quotes, `$`, parentheses, a pipe, `;`, `&` or a
 *  redirect adds none; one with a leading env setting ("TEST_ALL=1 vitest run") still adds them, read as typed. */
export function wholeSuiteCmds(suite, scripts = {}) {
  const out = [suite, `sh -c ${suite}`];
  const m = suite.match(/^(?:pnpm(?: run)?|npm run|yarn(?: run)?) ([\w:.-]+)$/);
  const body = m && typeof scripts?.[m[1]] === "string" ? scripts[m[1]].trim() : "";
  if (body && !/[;&|<>`$()\\"']/.test(body)) out.push(body, `npx ${body}`, `pnpm exec ${body}`, `pnpm ${body}`);
  return out;
}

/** The latest of `runs` (heavy's times, oldest first) that passed the whole suite on `tree`: booked as a suite, on the
 *  PC, exit 0, its command one of `cmds` (wholeSuiteCmds); null with none. Only a PC run ran the very tree it records
 *  (the snapshot is what runs there); a laptop run runs the live folder, which HEAVY_COMMIT or an edit mid-run can make
 *  another tree than the one booked (security review). A run marked `--timing` (T496) never covers: it was made to
 *  time the suite, not to pass the card's code, so main's suite still runs. */
export function passedRun(runs, tree, cmds) {
  if (!tree) return null;
  const cmdOf = (c) => String(c ?? "").trim().replace(/^--\s+/, "");
  return (runs ?? []).filter(r => r?.kind === "suite" && r.machine === "pc" && r.code === 0 && r.tree === tree && !r.timing && cmds.includes(cmdOf(r.cmd))).at(-1) ?? null;
}

const gitOut = (...a) => execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
/** The passing whole-suite run that already covers `commit`'s code (T480), or null (also when git can't say). */
export function coveringRun(commit, runs = pastRuns()) {
  try {
    const tree = gitOut("rev-parse", `${commit}^{tree}`);
    let scripts = {};
    try { scripts = JSON.parse(gitOut("show", `${commit}:package.json`))?.scripts ?? {}; } catch {}
    return passedRun(runs, tree, wholeSuiteCmds(CONFIG.suite || "pnpm test", scripts));
  } catch { return null; }
}

/** Records `commit` green on main without a run (T480): `by` (coveringRun) passed this code already. It replaces any
 *  record, a red, or a run still going on older code (that run's result is then left out, as a newer run's would make
 *  it); the red card goes, and the merges held for green run in the background (they wait for this merge's lock). */
export function coverSuite({ commit, after, by }) {
  fs.mkdirSync(STATE, { recursive: true });
  const at = new Date().toISOString();
  const r = { id: `${Date.now().toString(36)}`, label: `main suite after ${after}`, commit, after, state: "green", at, ended: at, covered: { label: by.label, at: by.at, tree: by.tree } };
  withLock(() => writeJson(FILE(), r));
  setWatch(r);
  if (readHeld().length) {
    const env = harnessEnv();
    spawn("node", [`${here}/suite.mjs`, "_held"], { detached: true, stdio: "ignore", env, cwd: PROJECT }).unref();
  }
  return r;
}

/** Writes the result `next(now)` of run `id`, only while it is still the run of record or its pending: a run a newer
 *  one replaced writes nothing (an older red never overwrites a newer green). Read and written under the record's lock,
 *  so a startSuite's write (a newer run, or a `next`) is never lost, nor written over. */
function record(id, next) {
  withLock(() => {
    const now = lastRun() ?? {};
    if (now.id !== id && now.pending?.id !== id) return;
    writeJson(FILE(), next(now));
  });
}

/** Run `id` in record `now`: the record itself or its pending; null once a newer run replaced it. */
const runIn = (now, id) => (now?.id === id ? now : now?.pending?.id === id ? now.pending : null);
/** Record `now` with run `id` (itself or its pending) changed by `f`. */
const withRun = (now, id, f) => (now.id === id ? f(now) : { ...now, pending: f(now.pending) });
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
/** Main's head now, as `commit` (its length), or `commit` itself when main is still there; null when git can't say. */
function mainHead(commit) {
  try {
    const head = gitOut("rev-parse", "main");
    return head === gitOut("rev-parse", `${commit}^{commit}`) ? commit : gitOut("rev-parse", `--short=${Math.max(7, commit.length)}`, "main");
  } catch { return null; }
}

/** Runs the recorded run `id` (in the background process startSuite started) and records its result: after its quiet
 *  wait, on main's head then, unless a newer run replaced it first (T488); then, with a merge noted on it meanwhile
 *  (`next`), starts the one run after it. */
async function runIt(id) {
  let r = runIn(lastRun(), id);
  if (!r) { console.error(`ringmaster suite: no run ${id} recorded`); process.exit(1); }
  const replaced = () => console.log(`ringmaster suite: ${r.label} at ${r.commit}: unrun, ${REPLACED}; main keeps its state`);
  const until = Date.parse(r.quietUntil ?? r.at);
  while (Date.now() < until) {
    await sleep(Math.min(POLL_MS, until - Date.now()));
    if (!runIn(lastRun(), id)) return replaced();
  }
  // the newest main, never an older merged commit
  const head = mainHead(r.commit);
  if (head && head !== r.commit) {
    console.log(`ringmaster suite: main moved during the quiet wait: testing ${head}, not ${r.commit}`);
    r = { ...r, commit: head };
    record(id, (now) => withRun(now, id, (x) => ({ ...x, commit: head })));
  }
  // going from here: a newer merge no longer replaces it, it notes itself as `next` (D-T488wait), while this process
  // (`runner`) lives. Marked before the PC is asked, and only while still the run of record
  record(id, (now) => withRun(now, id, (x) => ({ ...x, started: new Date().toISOString(), runner: process.pid })));
  if (!runIn(lastRun(), id)?.started) return replaced();
  const on = process.env.RINGMASTER_SUITE_ON || "pc";
  const cmd = CONFIG.suite || "pnpm test";
  const res = spawnSync("node", [`${here}/heavy.mjs`, r.label, "--kind", "suite", "--on", on, "sh", "-c", cmd], { cwd: PROJECT, env: { ...harnessEnv(), HEAVY_COMMIT: r.commit }, encoding: "utf8", maxBuffer: 256 << 20 });
  process.stdout.write(res.stdout ?? ""); process.stdout.write(res.stderr ?? "");
  const code = res.status;
  const { state, why } = suiteState(code, res.stderr);
  if (why) console.log(`ringmaster suite: ${r.label} at ${r.commit} ${why}: unrun, not red; main keeps its state`);
  const done = { ...r, state, ended: new Date().toISOString(), code };
  let wasRed = false, next = null;
  record(id, (now) => {
    wasRed = now.state === "red";
    next = runIn(now, id)?.next ?? null;
    // any newer run going meanwhile, kept beside a red
    const other = now.id !== id && now.state === "running" ? now : now.pending?.id !== id ? now.pending : undefined;
    if (state === "red") return { ...done, pending: other };
    if (state === "green") return done;
    return now.state === "red" ? { ...now, pending: undefined } : done;
  });
  setWatch(lastRun());
  console.log(`ringmaster suite: ${r.label} at ${r.commit}: ${state}`);
  if (wentRed(lastRun(), id, wasRed)) incident(DATA, "harness", `main red: ${r.label} at ${r.commit} (run ${id})`);
  // green is written: the merges held for it go, once each (T156)
  const now = lastRun();
  if (state === "green" && now?.id === id && now.state === "green") runHeld();
  // merges landed while it ran: one more run, on main's newest head, after the quiet wait from the last of them; none
  // when a run is going or waiting already (a held merge's, just started)
  const cur = lastRun();
  if (next && cur?.state !== "running" && cur?.pending?.state !== "running") {
    const quiet = Math.max(0, Date.parse(next.at) + (next.quiet ?? quietMs()) - Date.now());
    const n = startSuite({ commit: mainHead(next.commit) ?? next.commit, after: next.after, quiet });
    console.log(`ringmaster suite: main moved while it ran (last: ${next.after}): ${n.label} starts at ${n.quietUntil} (run ${n.id})`);
  }
}

/** A run's state from heavy's exit and stderr: unrun when the PC didn't take it, or when heavy stopped it at its time
 *  limit (T360: exit LIMIT with heavy's own stop line; a command's own 124 is still red). `why` names a limit stop. */
export function suiteState(code, stderr = "") {
  if (code === 0) return { state: "green" };
  if (/ringmaster heavy: asked for the pc, but/.test(stderr ?? "")) return { state: "unrun" };
  const limit = code === LIMIT && (stderr ?? "").match(/ringmaster heavy: stopped at its limit of (\d+(?:\.\d+)? (?:s|min))/);
  if (limit) return { state: "unrun", why: `was stopped at its limit of ${limit[1]}` };
  return { state: "red" };
}

/** Whether run `id` turned main red (T180): it's the run of record now, red, and the record before it wasn't. */
export const wentRed = (now, id, wasRed) => now?.id === id && now.state === "red" && !wasRed;

const said = (args, flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
/** Appends a phrase to the doorbell's digest (doorbell/hooks/routine.ts): the PM reads it on its next turn. */
function digest(text) {
  const f = `${STATE}/bell-digest.json`, l = readJson(f, []);
  writeJson(f, [...(Array.isArray(l) ? l : []), { id: `held-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text }].slice(-50));
}
/** Rings the PM with `text` (a `held-merge` bell line), as a refused routine merge rings it. */
function ring(id, text) {
  const f = bellFile(projectPaths(PROJECT));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify({ v: 1, at: new Date().toISOString(), kind: "held-merge", id, text }) + "\n");
}

/** How long a held merge's `running` mark stands: past the merge's own limit (300 s) and the merge lock's wait (120 s),
 *  a mark this old is from a run that died before its outcome was written, and the next green runs it again. */
const RUNNING_MS = 10 * 60_000;
/** Runs each merge held for green once, in the order held, through `ringmaster merge` as the doorbell runs it (its args
 *  carry --expect). Each is marked running first and leaves the list only once its merge has an outcome, so a run that
 *  dies in between loses nothing: the next green runs it again (--expect still guards it). One held again (main went red
 *  meanwhile) stays on the list, unmarked. */
export function runHeld(log = console.log) {
  const bin = process.env.RINGMASTER_BIN || `${here}/../bin/ringmaster`;
  const same = (a, b) => a.branch === b.branch && a.id === b.id && a.at === b.at;
  const mark = (h, running) => writeJson(HELD(), readHeld().map(x => (same(x, h) ? (({ running: _, ...rest }) => (running ? { ...rest, running } : rest))(x) : x)));
  const drop = (h) => writeJson(HELD(), readHeld().filter(x => !same(x, h)));
  for (const listed of readHeld()) {
    // read again just before marking it (T480 review): another pass that started meanwhile (a cover's _held beside a
    // green's) may have run it, or have it in hand
    const h = readHeld().find(x => same(x, listed));
    if (!h) continue;
    // another green's runHeld has it in hand
    if (h.running && Date.now() - Date.parse(h.running) < RUNNING_MS) continue;
    if (h.running) log(`ringmaster suite: held merge ${heldName(h)} was started at ${h.running} with no outcome: running it again`);
    mark(h, new Date().toISOString());
    const r = spawnSync(bin, ["merge", ...h.args], { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 300_000 });
    const out = (r.stdout ?? "").split("\n").map(l => l.trim()).filter(Boolean), err = (r.stderr ?? "").split("\n").map(l => l.trim()).filter(Boolean);
    const shown = `ringmaster merge ${h.branch} ${h.id}`, answer = said(h.args, "--expect");
    if (r.status === 4) { mark(h, null); log(`ringmaster suite: ${heldName(h)} held again (main is red)`); continue; }
    drop(h);
    if (r.status === 0) {
      const idle = out.filter(l => l.startsWith("rebase: ") && l.includes("SendMessage")).map(l => l.slice(8));
      digest(`merged ${h.branch} on green (${h.id} ${answer}, held while main was red)${idle.length ? `; ${idle.join("; ")}` : ""}`);
      log(`ringmaster suite: held merge ${heldName(h)} went through`);
      continue;
    }
    const stop = err.find(l => /stopped at|Error/.test(l)) ?? err[0] ?? (r.error ? r.error.message : `exit ${r.status}`);
    const last = out.filter(l => /^(guard|merge|answer|done|now|release|sync|rebase|close): /.test(l)).pop();
    const advice = out.some(l => /^merge: .* merged into main/.test(l))
      ? `The merge stands on main: finish the rest by hand (what merge didn't get to after "${last}").`
      : `Nothing was merged: act on it, then merge again (${shown}) or clear ${h.id} with ringmaster answer.`;
    ring(h.id, `The designer answered ${h.id} ${answer}; main was red, so the harness held the merge, and on green it ran ${shown} and it stopped: ${stop}${last ? ` (last step: ${last})` : ""}. ${advice}`);
    log(`ringmaster suite: held merge ${heldName(h)} refused: ${stop}`);
  }
}

if (isMain(import.meta.url)) {
  needProject();
  const [cmd, id] = process.argv.slice(2);
  if (cmd === "_run" && id) await runIt(id);
  else if (cmd === "_held") runHeld();
  else if (cmd === "status" || !cmd) {
    const r = lastRun();
    const quiet = (x) => (x?.state === "running" && Date.parse(x.quietUntil) > Date.now() ? `, waiting for merges to go quiet until ${x.quietUntil}` : "");
    console.log(r ? `${r.label} at ${r.commit}: ${r.state} (${r.ended ?? r.at})${quiet(r)}${[r, r.pending].some(x => x?.next) ? `; one more run after it, on main's newest (last merge: ${(r.next ?? r.pending.next).after})` : ""}${r.covered ? `, covered by ${r.covered.label}'s pass` : ""}${r.pending ? `; a newer run is going (${r.pending.label})` : ""}` : "No suite has run on main after a merge.");
  } else if (cmd === "run") {
    // D261: the PM runs no suites; the rerun is the designer's, from the red card
    if (process.env.RINGMASTER_PM === "1") { console.error("ringmaster suite run: the PM runs no suites (D261); the designer reruns a flaky red from its card"); process.exit(1); }
    const commit = execFileSync("git", ["-C", PROJECT, "rev-parse", "--short=10", "main"], { encoding: "utf8" }).trim();
    const r = startSuite({ commit, after: "a rerun", quiet: 0 });
    console.log(`Started ${r.label} at ${commit} in the background (its output in ${r.log})`);
  } else { console.error("usage: ringmaster suite status|run"); process.exit(2); }
}
