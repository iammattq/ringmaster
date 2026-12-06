#!/usr/bin/env node
// The landing queue (T517, private/specs/testing-landing-queue.md): the whole suite runs once, before main, here only.
// Where landing is on (the config's `landing`, else on with a devRemote), the designer's go (Good on a look, a merge
// decide's answer, an S card's recorded review) doesn't merge: `ringmaster merge` checks it (its guard) and adds the
// card to the queue, STATE/held-merges.json (the file core/pm-guard.mjs reads the answers from), then starts the runner.
// Off, the go merges at once, with no whole suite (core/merge.mjs).
//
// The runner (`suite.mjs _land`, one per project: STATE/landing.lock holds its pid) works the queue in rounds:
//   1. take the waiting cards in approval order, up to `cap` (CAP, 8; halved after a red with no single culprit, back to
//      CAP after a green), each still passing the merge's guard (`merge … --check`: the answer stands, the head is the
//      reviewed one, the PR's checks passed). Checks still running, or a sent-back card's fix not reviewed yet: it waits
//      in the queue. Failed PR checks: sent back to its member, the go standing. Any other refusal (the designer changed
//      the answer, a new head with no new go) leaves the queue and rings the PM.
//   2. merge them onto main in a scratch ref (refs/landing/tip; `git merge-tree` and `git commit-tree`, never the
//      checkout), in order. A conflict sends that card back to its member to merge main in (never rebase: the go stands
//      only for a fix built on the head it approved, T517 6b); the others go on. Nothing here rebases a waiting card.
//   3. the fingerprint (fingerprint): the tree's files less the config's `fingerprintIgnore` (the board's own files).
//      A fingerprint that already passed lands without a run; else the whole suite (the config's fastChecks, then its
//      suite) runs once through `ringmaster heavy --kind suite --on pc` on the scratch commit.
//   4. green: main fast-forwards to the tested commit (`merge.mjs _ff`, under merge.lock), and each card's merge
//      finishes there (answer, done line, PR comment and push, close: `merge … --landed`). Main moved meanwhile (a board
//      commit, a direct land): the batch is merged again onto it and lands only on the same fingerprint, else it runs
//      again.
//   5. red: the failed files rerun once (T514's rerun); all passing is a flake (logged in pr-reruns.jsonl, as a PR's
//      rerun is): it lands. Still red: the failed files run against each card alone on main; a card that fails is sent
//      back (rung to the PM with the test names; the designer's go stands), the rest go first into the next round. No
//      single culprit (or no failed files to run): the next round takes half as many.
//   unrun (the PC didn't take it, or heavy's limit stopped it): nothing lands; the check-in starts the runner again.
// What it is doing is in STATE/landing.json, for the board's landing line (core/landing-line.mjs).
//
//   ringmaster suite status   the landing queue and its last round
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, PROJECT, STATE, harnessEnv, needProject, projectPaths } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { bellFile } from "./board/actions.mjs";
import { LIMIT, pastRuns } from "./heavy.mjs";
import { proc } from "./proc.mjs";
import { failedFiles } from "./flaky.mjs";
import { RERUNS, filesCmd, rerunFiles, rerunResults } from "./pr.mjs";
import { incident } from "./metrics-events.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Whether the project lands through the queue (T517): the config's `landing` (true or false), else on only with a
 *  devRemote. Throws on a `landing` that isn't true or false. */
export function landingOn(config = CONFIG) {
  const v = config?.landing;
  if (v === undefined) return typeof config?.devRemote === "string" && config.devRemote.trim() !== "";
  if (typeof v !== "boolean") throw new Error(`the project config's landing is ${JSON.stringify(v)}: give true (the go queues the card; the whole suite runs once before main) or false (the go merges at once); left out, it's on with a devRemote`);
  return v;
}

// ---- the queue ----

/** The queue (T517; T156's held-merges.json, kept for core/pm-guard.mjs): [{ branch, id, args, answers, at, codes, back?, fixing? }],
 *  in approval order. `id`: the decide or look (null for an S card); `args`: its merge again, with --expect; `answers`:
 *  the answers it was approved on, which pm-guard counts as handled while they stand; `back`: { at, why, head } when it
 *  was sent back (a conflict or a failed test), until its branch moves past `head`; then `fixing` (the same), so merge's
 *  guard still knows the go stands for a reviewed fix built on the approved head. */
export const HELD = () => `${STATE}/held-merges.json`;
export const readHeld = () => { const l = readJson(HELD(), []); return Array.isArray(l) ? l.filter(h => h?.branch && Array.isArray(h.args)) : []; };
/** How a queued card is named: its branch's codes, else the branch, then its decide or look ("T153 (L-T153)"). */
export const heldName = (h) => { const c = branchCodes(h.branch); return `${c.length ? c.join(", ") : h.branch}${h.id ? ` (${h.id})` : ""}`; };
/** The card codes a queued card lands (for the board's line): its branch's, else its decide or look, else the branch. */
export const codesOf = (h) => (h.codes?.length ? h.codes : branchCodes(h.branch).length ? branchCodes(h.branch) : [h.id ?? h.branch]);
/** Adds a card to the queue, after every card before it; the same branch again replaces its entry in place (its place
 *  and `at` kept, a send-back cleared). Returns the queue. */
export function holdMerge({ branch, id = null, args, answers = {}, codes }) {
  return withHeld(() => {
    const l = readHeld(), at = l.findIndex(h => h.branch === branch);
    const h = { branch, id, args, answers, ...(codes?.length ? { codes } : {}), at: new Date().toISOString() };
    if (at >= 0) l[at] = { ...h, at: l[at].at }; else l.push(h);
    writeJson(HELD(), l);
    return l;
  });
}
/** Drops `branch` from the queue: it landed, or its merge went another way (by hand, --direct, a stack's base). */
export const dropHeld = (branch) => withHeld(() => { const l = readHeld(); if (l.some(h => h.branch === branch)) writeJson(HELD(), l.filter(h => h.branch !== branch)); });
const patchHeld = (branch, f) => withHeld(() => writeJson(HELD(), readHeld().map(h => (h.branch === branch ? f(h) : h))));
/** Runs `f` holding STATE/held.lock: the queue's read-and-write (a go adding a card while the runner sends one back) and
 *  the runner's start are never interleaved. Created exclusively; one older than 30 s is a crashed holder's, taken over. */
export function withHeld(f) {
  fs.mkdirSync(STATE, { recursive: true });
  const lock = `${STATE}/held.lock`, wait = new Int32Array(new SharedArrayBuffer(4));
  for (let tries = 0; ; tries++) {
    try { fs.closeSync(fs.openSync(lock, "wx")); break; }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      let old = 0; try { old = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
      if (old > 30_000 || tries > 3000) { try { fs.rmSync(lock, { force: true }); } catch {} continue; }
      Atomics.wait(wait, 0, 0, 10);
    }
  }
  try { return f(); } finally { try { fs.rmSync(lock, { force: true }); } catch {} }
}

// ---- the fingerprint ----

/** A `fingerprintIgnore` entry as a test of a path: a folder or file and everything under it ("docs/tasks"), `*` one
 *  name's part, `**` any depth. */
const pattern = (p) => {
  const re = String(p).replace(/\/+$/, "").replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*");
  return new RegExp(`^${re}(?:/|$)`);
};
/** Whether `file` is left out of the fingerprint by `ignore` (the config's `fingerprintIgnore`): it matches an entry and
 *  no later `!` entry keeps it ("!docs/tasks/_template.md", a file a test reads). */
export function ignored(file, ignore = []) {
  let out = false;
  for (const e of ignore) {
    const keep = String(e).startsWith("!");
    if (pattern(keep ? e.slice(1) : e).test(file)) out = !keep;
  }
  return out;
}
/** The project's `fingerprintIgnore` (T517): a list of paths, explicit per project; none set is none ignored. Throws on
 *  one that isn't a list of strings. */
export function ignoreOf(config = CONFIG) {
  const v = config?.fingerprintIgnore ?? [];
  if (!Array.isArray(v) || v.some(x => typeof x !== "string" || !x.trim())) throw new Error(`the project config's fingerprintIgnore is ${JSON.stringify(v)}: give a list of paths (the board's own files, which no test reads; "!<path>" keeps one under them)`);
  return v;
}

const git = (...a) => execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 }).trim();
/** The fingerprint of `commit`'s code (T517): sha256 of its files' modes, blobs and paths (`git ls-tree -r`), less
 *  those `ignore` leaves out, so a board commit doesn't change it. */
export function fingerprint(commit, ignore = ignoreOf(), run = git) {
  const lines = run("ls-tree", "-r", "-z", "--full-tree", commit).split("\0").filter(Boolean)
    .filter(l => !ignored(l.slice(l.indexOf("\t") + 1), ignore));
  return crypto.createHash("sha256").update(lines.join("\n")).digest("hex");
}
/** The fingerprints that passed the whole suite here (STATE/landing-passed.json, the last 200). */
const PASSED = () => `${STATE}/landing-passed.json`;
const passedFps = () => { const l = readJson(PASSED(), []); return Array.isArray(l) ? l : []; };
export const notePassed = (fp) => writeJson(PASSED(), [...passedFps().filter(x => x !== fp), fp].slice(-200));
export const hasPassed = (fp) => passedFps().includes(fp);

// ---- the scratch merge ----

/** Merges `cards` ([{ sha, msg, … }]) onto `base` in order, as merge commits (main's first parent, the card's sha
 *  second, so its PR shows merged once main holds it), without the checkout: `git merge-tree --write-tree`, then
 *  `git commit-tree`. A card that conflicts is left out, with its files. Returns { tip, merged: [{ card, commit }],
 *  conflicts: [{ card, files }] }. */
export function chain(base, cards, run = git) {
  let tip = run("rev-parse", `${base}^{commit}`);
  const merged = [], conflicts = [];
  for (const card of cards) {
    const m = mergeTree(tip, card.sha);
    if (!m.tree) { conflicts.push({ card, files: m.files ?? [], ...(m.why ? { why: m.why } : {}) }); continue; }
    tip = run("commit-tree", m.tree, "-p", tip, "-p", card.sha, "-m", card.msg);
    merged.push({ card, commit: tip });
  }
  return { tip, merged, conflicts };
}

/** The tree of `a` and `b` merged: { tree }, or { files } on a conflict, or { why }. `git merge-tree --write-tree`
 *  (git 2.38 and later); an older git (the PC's 2.34) merges in a throwaway detached worktree instead. */
function mergeTree(a, b) {
  const r = spawnSync("git", ["-C", PROJECT, "merge-tree", "--write-tree", "--name-only", "--no-messages", a, b], { encoding: "utf8" });
  if (r.status === 0) return { tree: r.stdout.trim().split("\n")[0] };
  if (r.status === 1) return { files: r.stdout.trim().split("\n").slice(1).filter(Boolean) };
  if (!/usage: git merge-tree|unknown option/.test(`${r.stderr}${r.stdout}`)) return { why: (r.stderr || r.stdout).trim().split("\n")[0] };
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "landing-"));
  const at = (...x) => spawnSync("git", ["-C", wt, "-c", "user.name=landing", "-c", "user.email=landing@localhost", ...x], { encoding: "utf8" });
  try {
    const add = spawnSync("git", ["-C", PROJECT, "worktree", "add", "-q", "--detach", wt, a], { encoding: "utf8" });
    if (add.status !== 0) return { why: add.stderr.trim().split("\n")[0] };
    if (at("merge", "-q", "--no-commit", "--no-ff", b).status !== 0) return { files: at("diff", "--name-only", "--diff-filter=U").stdout.trim().split("\n").filter(Boolean) };
    return { tree: at("write-tree").stdout.trim() };
  } finally {
    spawnSync("git", ["-C", PROJECT, "worktree", "remove", "--force", wt]);
    fs.rmSync(wt, { recursive: true, force: true });
  }
}

// ---- what the board shows ----

/** The runner's state (STATE/landing.json): { state: "idle"|"running", cards, at, about, step, last: { at, landed,
 *  back: [{ code, why }], flake } }. */
export const STATEFILE = () => `${STATE}/landing.json`;
export const readLanding = () => readJson(STATEFILE(), null) ?? { state: "idle" };
const setLanding = (patch) => { fs.mkdirSync(STATE, { recursive: true }); writeJson(STATEFILE(), { ...readLanding(), ...patch }); };

/** About how long a whole run takes here, in seconds: the middle of the last 5 passing `landing` runs on the PC, else
 *  null. */
export function aboutSecs(runs = pastRuns()) {
  const s = runs.filter(r => /^landing /.test(r?.label ?? "") && r.kind === "suite" && r.code === 0 && r.machine === "pc").slice(-5).map(r => r.secs).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
}

// ---- telling the PM ----

/** Rings the PM with `text` (a `held-merge` bell line, as T156's held merges did). */
function ring(id, text) {
  const f = bellFile(projectPaths(PROJECT));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify({ v: 1, at: new Date().toISOString(), kind: "held-merge", id, text }) + "\n");
}
/** Appends a phrase to the doorbell's digest (doorbell/hooks/routine.ts): the PM reads it on its next turn. */
function digest(text) {
  const f = `${STATE}/bell-digest.json`, l = readJson(f, []);
  writeJson(f, [...(Array.isArray(l) ? l : []), { id: `landing-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text }].slice(-50));
}
const answerOf = (h) => { const i = h.args.indexOf("--expect"); return i >= 0 ? h.args[i + 1] : undefined; };
/** Sends a queued card back to its member (T517 step 1): marked `back` at its head, so it waits until the branch moves
 *  (the fix, reviewed), and rung to the PM; the designer's go stands. */
export function sendBack(h, why, head, say = console.log) {
  patchHeld(h.branch, (x) => ({ ...x, back: { at: new Date().toISOString(), why, head } }));
  const go = h.id ? `The designer's go on ${h.id} (${answerOf(h) ?? "approved"})` : `The review's go on ${h.branch} (an S fix)`;
  ring(h.id ?? codesOf(h)[0], `${go} stands, but ${heldName(h)} didn't land: ${why}. Send it back to its member (one send-back, with this): once the fix is reviewed (ringmaster reviewed ${h.branch} <head>) and its PR's checks pass, it lands by itself. Don't ask the designer again.`);
  say(`landing: ${heldName(h)} sent back: ${why}`);
}

// ---- the runner ----

export const CAP = 8;
const LOCK = () => `${STATE}/landing.lock`;
/** Whether a runner is going: landing.lock names a live `suite.mjs _land` process. */
export function runnerLive() {
  const pid = Number(String(readJson(LOCK(), {})?.pid ?? ""));
  return Boolean(pid) && pid !== process.pid && /suite\.mjs _land\b/.test(proc.info(pid)?.args ?? "");
}
/** Starts the runner in the background unless one is going (the merge that queued a card; the check-in). Returns
 *  whether it started one. */
export function kickLanding() {
  // under held.lock: two kicks at once (a merge and the check-in) start one runner, never two
  return withHeld(() => {
    if (runnerLive() || !readHeld().length) return false;
    const out = fs.openSync(`${STATE}/landing.log`, "a");
    const child = spawn("node", [`${here}/suite.mjs`, "_land"], { detached: true, stdio: ["ignore", out, out], env: harnessEnv(), cwd: PROJECT });
    child.unref();
    // the lock names the runner from its start, so a second kick (or a check of it) never finds none while it loads
    if (child.pid) writeJson(LOCK(), { pid: child.pid, at: new Date().toISOString() });
    return true;
  });
}

const bin = () => process.env.RINGMASTER_BIN || `${here}/../bin/ringmaster`;
/** A queued card's guard, now (`merge … --check`): { ok, sha, msg } when it can land; { pending } while its PR's checks
 *  run; else { why }. */
function check(h) {
  const r = spawnSync("node", [`${here}/merge.mjs`, ...h.args, "--check"], { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 120_000 });
  if (r.status === 0) {
    try { const j = JSON.parse((r.stdout ?? "").trim().split("\n").pop()); if (j?.sha && j?.msg) return { ok: true, sha: j.sha, msg: j.msg }; } catch {}
    return { why: `its check printed no commit (${(r.stdout ?? "").trim().split("\n").pop()})` };
  }
  const err = (r.stderr ?? "").trim().split("\n").filter(Boolean).pop() ?? (r.error ? r.error.message : `exit ${r.status}`);
  if (r.status === 4) return { pending: true, why: err.replace(/^ringmaster merge stopped at /, "") };
  if (r.status === 5) return { back: true, why: err.replace(/^ringmaster merge stopped at (?:guard: )?/, "") };
  return { why: err.replace(/^ringmaster merge stopped at /, "") };
}

/** Runs `cmd` on the PC at `commit` through ringmaster heavy (kind suite). Returns { code, text, stderr }. */
function heavy(label, cmd, commit) {
  const on = process.env.RINGMASTER_SUITE_ON || "pc";
  const r = spawnSync("node", [`${here}/heavy.mjs`, label, "--kind", "suite", "--on", on, "sh", "-c", cmd], { cwd: PROJECT, env: { ...harnessEnv(), HEAVY_COMMIT: commit }, encoding: "utf8", maxBuffer: 256 << 20 });
  process.stdout.write(r.stdout ?? ""); process.stdout.write(r.stderr ?? "");
  return { code: r.status, text: `${r.stdout ?? ""}\n${r.stderr ?? ""}`, stderr: r.stderr ?? "" };
}

/** A run's state from heavy's exit and stderr: unrun when the PC didn't take it, when it was killed (no exit code), or when heavy stopped it at its time
 *  limit (T360: exit LIMIT with heavy's own stop line; a command's own 124 is still red). `why` names why it's unrun. */
export function suiteState(code, stderr = "") {
  if (code === 0) return { state: "green" };
  // killed (a signal, no exit code): no test said red, so no card is blamed
  if (code === null || code === undefined) return { state: "unrun", why: "the run was killed before it finished" };
  if (/ringmaster heavy: asked for the pc, but/.test(stderr ?? "")) return { state: "unrun", why: "the PC didn't take it" };
  const limit = code === LIMIT && (stderr ?? "").match(/ringmaster heavy: stopped at its limit of (\d+(?:\.\d+)? (?:s|min))/);
  if (limit) return { state: "unrun", why: `was stopped at its limit of ${limit[1]}` };
  return { state: "red" };
}

/** The whole run's command: the config's fast checks (when its suite doesn't already hold them), then its suite. */
export function wholeCmd(config = CONFIG) {
  const suite = config?.suite || "pnpm test", fast = typeof config?.fastChecks === "string" ? config.fastChecks.trim() : "";
  return fast && !suite.includes(fast) ? `${fast} && ${suite}` : suite;
}
const scriptsAt = (commit) => { try { return JSON.parse(git("show", `${commit}:package.json`))?.scripts ?? {}; } catch { return {}; } };

/** The `cmd`s heavy-times.jsonl books for a whole run of `suite` (T480): the suite as is or as `sh -c <suite>`, and,
 *  when the suite is a package script ("pnpm test", "npm run test:all"), that script's body from `scripts` run bare,
 *  through npx, pnpm exec or pnpm. A body with quotes, `$`, parentheses, a pipe, `;`, `&` or a redirect adds none.
 *  core/heavy.mjs's member refusal and core/flaky.mjs read it. */
export function wholeSuiteCmds(suite, scripts = {}) {
  const out = [suite, `sh -c ${suite}`];
  const m = suite.match(/^(?:pnpm(?: run)?|npm run|yarn(?: run)?) ([\w:.-]+)$/);
  const body = m && typeof scripts?.[m[1]] === "string" ? scripts[m[1]].trim() : "";
  if (body && !/[;&|<>`$()\\"']/.test(body)) out.push(body, `npx ${body}`, `pnpm exec ${body}`, `pnpm ${body}`);
  return out;
}

/** One round of the queue. Returns true when another round should follow at once (something landed or was sent back
 *  and cards still wait), false when it's done for now (nothing ready, or the PC didn't run it). */
export async function round(say = console.log, deps = {}) {
  const { checkOf = check, run = heavy, ff = fastForward } = deps;
  const landing = readLanding();
  const cap = Math.max(1, Math.min(CAP, landing.cap ?? CAP));
  const ignore = ignoreOf();
  // 1. the ready cards, in order
  const ready = [];
  for (const h of readHeld()) {
    if (ready.length >= cap) break;
    if (h.back) {
      // a sent-back card waits until its branch moves (the fix)
      let head = "";
      try { head = git("rev-parse", `refs/heads/${h.branch}^{commit}`); } catch {}
      if (!head || head === h.back.head) continue;
    }
    const c = checkOf(h);
    if (c.pending) continue;
    if (c.back) {
      // its PR's checks failed: back to its member, the go standing
      let head = "";
      try { head = git("rev-parse", `refs/heads/${h.branch}^{commit}`); } catch {}
      if (!h.back) sendBack(h, c.why, head, say);
      continue;
    }
    if (!c.ok) {
      dropHeld(h.branch);
      ring(h.id ?? codesOf(h)[0], `${heldName(h)} left the landing queue: its merge's guard refuses it now: ${c.why}. Nothing was merged: act on it, then merge again (ringmaster merge ${h.args.join(" ")}).`);
      say(`landing: ${heldName(h)} left the queue: ${c.why}`);
      continue;
    }
    // its fix is being tested: no longer shown as sent back, but still a fix of a send-back to merge's guard (`fixing`)
    if (h.back) patchHeld(h.branch, ({ back, ...x }) => ({ ...x, fixing: back }));
    ready.push({ ...h, sha: c.sha, msg: c.msg });
  }
  if (!ready.length) { setLanding({ state: "idle", cards: [], step: undefined }); return false; }
  // 2. onto main, in a scratch ref
  const main = git("rev-parse", "main");
  let { tip, merged, conflicts } = chain(main, ready);
  for (const { card, files, why } of conflicts) sendBack(card, `it conflicts with main and the cards before it${files.length ? ` in ${files.join(", ")}` : ` (${why})`}: merge main into it (don't rebase: its go stands for a fix built on the approved head)`, card.sha, say);
  let batch = merged.map(m => m.card);
  if (!batch.length) return readHeld().some(h => !h.back);
  git("update-ref", "refs/landing/tip", tip);
  const codes = batch.flatMap(codesOf);
  const fp = fingerprint(tip, ignore);
  const started = new Date().toISOString();
  const about = aboutSecs();
  setLanding({ state: "running", cards: codes, at: started, about, step: "whole suite", cap });
  // 3. the whole suite, once, unless this code passed already
  let green = hasPassed(fp), flake = null;
  if (green) say(`landing: ${codes.join(", ")}: this code passed the whole suite already (fingerprint ${fp.slice(0, 12)}); landing`);
  else {
    say(`landing: ${codes.join(", ")} tested together at ${tip.slice(0, 10)} (fingerprint ${fp.slice(0, 12)})`);
    const r = run(`landing ${codes.join(", ")}`, wholeCmd(), tip);
    const s = suiteState(r.code, r.stderr);
    if (s.state === "unrun") {
      setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed: [], back: [], waiting: codes, why: s.why } });
      say(`landing: ${codes.join(", ")} not run: ${s.why}; the check-in starts it again`);
      return false;
    }
    green = s.state === "green";
    if (!green) {
      const scripts = scriptsAt(tip);
      const files = rerunFiles(r.text, r.code);
      // 5. red: the failed files once more (T514's rerun)
      if (files.length) {
        setLanding({ step: "rerun" });
        const rr = run(`landing rerun ${codes.join(", ")}`, filesCmd(files, scripts), tip);
        const results = rerunResults(files, rr.text, rr.code);
        const ok = rr.code === 0 && Object.values(results).every(x => x === "pass");
        try { fs.appendFileSync(RERUNS(), JSON.stringify({ at: new Date().toISOString(), branch: `landing ${codes.join(", ")}`, sha: tip, files, results, code: rr.code, green: ok, log: `${STATE}/landing.log` }) + "\n"); } catch {}
        if (ok) { green = true; flake = files; say(`landing: ${files.join(", ")} failed, then passed on a rerun: a flake, logged; landing`); }
      }
      if (!green) {
        const failed = files.length ? files : failedFiles(r.text);
        // still red: the failed files against each card alone on main
        let culprits = [];
        if (batch.length === 1) culprits = batch;
        else if (failed.length) {
          setLanding({ step: "finding which card" });
          for (const card of batch) {
            const one = chain(main, [card]);
            if (!one.merged.length) continue;
            const x = run(`landing ${codesOf(card).join(", ")} alone`, filesCmd(failed, scriptsAt(one.tip)), one.tip);
            if (x.code !== 0 && suiteState(x.code, x.stderr).state === "red") culprits.push(card);
          }
        }
        const names = failed.length ? `${failed.length} test file${failed.length === 1 ? "" : "s"} failed (${failed.join(", ")})` : `the whole suite failed (exit ${r.code})`;
        if (culprits.length && (culprits.length < batch.length || batch.length === 1)) {
          for (const c of culprits) sendBack(c, `${names} with it on main`, c.sha, say);
          setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed: [], back: culprits.map(c => ({ code: codesOf(c).join(", "), why: names })) } });
          return readHeld().some(h => !h.back);
        }
        // no single culprit: half as many next round
        const half = Math.max(1, Math.ceil(batch.length / 2));
        setLanding({ state: "idle", cards: [], step: undefined, cap: half, last: { at: new Date().toISOString(), landed: [], back: [], split: codes, why: names } });
        say(`landing: ${codes.join(", ")} failed together and no one card fails alone (${names}): the next round takes ${half}`);
        return true;
      }
    }
  }
  // 4. green: main fast-forwards to the tested code, and each card's merge finishes
  notePassed(fp);
  setLanding({ step: "landing" });
  const res = ff(batch, fp);
  if (!res.ok) {
    setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed: [], back: [], why: res.why } });
    say(`landing: ${codes.join(", ")} tested green, but didn't land: ${res.why}`);
    return res.again ?? false;
  }
  const landed = res.landed ?? codes;
  setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed, back: [], ...(flake ? { flake } : {}), mins: Math.round((Date.now() - Date.parse(started)) / 60000) } });
  digest(`landed ${landed.join(", ")} on main${flake ? ` (a flake on the way: ${flake.join(", ")})` : ""}`);
  say(`landing: landed ${landed.join(", ")}`);
  return readHeld().some(h => !h.back);
}

/** Lands a tested batch (`merge.mjs _ff`, under merge.lock, as `ringmaster merge` runs): { ok, landed } or { ok:
 *  false, why, again }. */
function fastForward(batch, fp) {
  const r = spawnSync("flock", ["-w", "120", "-E", "75", `${STATE}/merge.lock`, "node", `${here}/merge.mjs`, "_ff", fp, ...batch.map(c => c.branch)], { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 900_000 });
  process.stdout.write(r.stdout ?? ""); process.stdout.write(r.stderr ?? "");
  const last = (r.stdout ?? "").trim().split("\n").filter(l => l.startsWith("landed: ")).pop();
  if (r.status === 0) return { ok: true, landed: last ? last.slice(8).split(", ") : undefined };
  const why = (r.stderr ?? "").trim().split("\n").filter(Boolean).pop() ?? `exit ${r.status}`;
  if (r.status === 75) return { ok: false, why: "the merge lock was busy for 2 minutes", again: true };
  // main moved to other code: the batch runs again on it
  return { ok: false, why: why.replace(/^ringmaster merge stopped at /, ""), again: r.status === 3 };
}

/** The runner: rounds until nothing is ready, one runner per project (landing.lock). */
export async function land(say = console.log) {
  fs.mkdirSync(STATE, { recursive: true });
  if (runnerLive()) return say("landing: a runner is going already");
  writeJson(LOCK(), { pid: process.pid, at: new Date().toISOString() });
  try {
    for (let i = 0; i < 50; i++) if (!(await round(say))) break;
  } catch (e) {
    setLanding({ state: "idle", cards: [], step: undefined });
    incident(DATA, "harness", `landing queue stopped: ${e.message}`);
    throw e;
  } finally {
    if (readJson(LOCK(), {})?.pid === process.pid) fs.rmSync(LOCK(), { force: true });
  }
}

if (isMain(import.meta.url)) {
  needProject();
  const [cmd] = process.argv.slice(2);
  if (cmd === "_land") await land();
  else if (cmd === "status" || !cmd) {
    const q = readHeld(), l = readLanding();
    console.log(q.length ? `The landing queue: ${q.map(h => `${heldName(h)}${h.back ? ` (sent back: ${h.back.why})` : ""}`).join("; ")}` : "The landing queue is empty.");
    if (l.state === "running") console.log(`Landing now: ${(l.cards ?? []).join(", ")} (${l.step ?? "whole suite"}, since ${l.at})`);
    else if (l.last) console.log(`Last round (${l.last.at}): ${l.last.landed?.length ? `landed ${l.last.landed.join(", ")}` : "nothing landed"}${l.last.back?.length ? `; sent back ${l.last.back.map(b => `${b.code} (${b.why})`).join(", ")}` : ""}${l.last.why ? `; ${l.last.why}` : ""}`);
    console.log(`Landing is ${landingOn() ? "on" : "off"} here; the runner is ${runnerLive() ? "going" : "not going"}.`);
  } else { console.error("usage: ringmaster suite status"); process.exit(2); }
}
