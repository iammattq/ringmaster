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
//           heavy's stop line): nothing changes; a red stays red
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
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, PROJECT, STATE, WATCH, needProject } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { bellFile } from "./board/actions.mjs";
import { projectPaths } from "./paths.mjs";
import { incident } from "./metrics-events.mjs";
import { LIMIT } from "./heavy.mjs";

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

/** Starts the suite on `commit` of main in the background; `after` names what merged. Returns the run's record. */
export function startSuite({ commit, after }) {
  fs.mkdirSync(STATE, { recursive: true });
  const id = `${Date.now().toString(36)}`;
  const r = { id, label: `main suite after ${after}`, commit, after, state: "running", at: new Date().toISOString(), log: `${STATE}/main-suite-${id}.log` };
  const was = lastRun();
  // a red stays red (and named) until a run is green: the new run is recorded beside it
  writeJson(FILE(), was?.state === "red" ? { ...was, pending: r } : r);
  const out = fs.openSync(r.log, "w");
  const env = { ...process.env };
  delete env.RINGMASTER_PM;
  spawn("node", [`${here}/suite.mjs`, "_run", id], { detached: true, stdio: ["ignore", out, out], env, cwd: PROJECT }).unref();
  // the red card says the rerun is going at once, not at the watchdog's next tick
  if (was?.state === "red") setWatch(lastRun());
  return r;
}

/** Writes the result `next(now)` of run `id`, only while it is still the run of record or its pending: a run a newer
 *  one replaced writes nothing (an older red never overwrites a newer green). Written to a temp file, and the record
 *  read again just before the rename, so a startSuite in between isn't lost. */
function record(id, next) {
  const mine = (now) => now.id === id || now.pending?.id === id;
  const now = lastRun() ?? {};
  if (!mine(now)) return;
  const file = FILE(), tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next(now), null, 2) + "\n");
  const again = lastRun() ?? {};
  if (JSON.stringify(again) !== JSON.stringify(now)) { fs.rmSync(tmp, { force: true }); if (mine(again)) record(id, next); return; }
  fs.renameSync(tmp, file);
}

/** Runs the recorded run `id` (in the background process startSuite started) and records its result. */
function runIt(id) {
  const rec = lastRun();
  const r = rec?.id === id ? rec : rec?.pending?.id === id ? rec.pending : null;
  if (!r) { console.error(`ringmaster suite: no run ${id} recorded`); process.exit(1); }
  const on = process.env.RINGMASTER_SUITE_ON || "pc";
  const cmd = CONFIG.suite || "pnpm test";
  const res = spawnSync("node", [`${here}/heavy.mjs`, r.label, "--kind", "suite", "--on", on, "sh", "-c", cmd], { cwd: PROJECT, env: { ...process.env, HEAVY_COMMIT: r.commit }, encoding: "utf8", maxBuffer: 256 << 20 });
  process.stdout.write(res.stdout ?? ""); process.stdout.write(res.stderr ?? "");
  const { state, why } = suiteState(res.status, res.stderr);
  if (why) console.log(`ringmaster suite: ${r.label} at ${r.commit} ${why}: unrun, not red; main keeps its state`);
  const done = { ...r, state, ended: new Date().toISOString(), code: res.status };
  let wasRed = false;
  record(id, (now) => {
    wasRed = now.state === "red";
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
  for (const h of readHeld()) {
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
  if (cmd === "_run" && id) runIt(id);
  else if (cmd === "status" || !cmd) {
    const r = lastRun();
    console.log(r ? `${r.label} at ${r.commit}: ${r.state} (${r.ended ?? r.at})${r.pending ? `; a newer run is going (${r.pending.label})` : ""}` : "No suite has run on main after a merge.");
  } else if (cmd === "run") {
    // D261: the PM runs no suites; the rerun is the designer's, from the red card
    if (process.env.RINGMASTER_PM === "1") { console.error("ringmaster suite run: the PM runs no suites (D261); the designer reruns a flaky red from its card"); process.exit(1); }
    const commit = execFileSync("git", ["-C", PROJECT, "rev-parse", "--short=10", "main"], { encoding: "utf8" }).trim();
    const r = startSuite({ commit, after: "a rerun" });
    console.log(`Started ${r.label} at ${commit} in the background (its output in ${r.log})`);
  } else { console.error("usage: ringmaster suite status|run"); process.exit(2); }
}
