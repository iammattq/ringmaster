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
//      A fingerprint that already passed with the same command lands without a run; else the whole suite (the config's
//      fastChecks, then its suite) runs once through `ringmaster heavy --kind suite --on pc` on the scratch commit.
//   4. green: main fast-forwards to the tested commit (`merge.mjs _ff`, under merge.lock), and each card's merge
//      finishes there (answer, done line, PR comment and push, close: `merge … --landed`). Main moved meanwhile (a board
//      commit, a direct land): the batch is merged again onto it and lands only on the same fingerprint, else it runs
//      again.
//   5. red: the failed files rerun once (T514's rerun); all passing is a flake (logged in pr-reruns.jsonl, as a PR's
//      rerun is): it lands. Still red: the failed files run against each card alone on main; a card that fails is sent
//      back (rung to the PM with the test names; the designer's go stands), the rest go first into the next round. No
//      single culprit (or no failed files to run): the next round takes half as many.
//   unrun (T530: any run of the round that heavy doesn't say ran to its end: the PC didn't take it, the link dropped,
//   heavy's limit, heavy killed): nothing lands, no one is sent back; the check-in starts the runner again. A card
//   unrun twice in a row at the same head, after the PC took the job (heavy's `taken`), rings the PM once (noteUnrun).
// What it is doing is in STATE/landing.json, for the board's landing line (core/landing-line.mjs).
//
//   ringmaster suite status   the landing queue and its last round
//   ringmaster suite log [--days n] [--json]   the queue's own log (STATE/landing-rounds.jsonl, T531): per day, cards
//                             landed, go-to-main, whole runs per card, rounds by outcome, minutes waited; the spec's limits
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
import { pastRuns, runHeavy } from "./heavy.mjs";
import { proc } from "./proc.mjs";
import { failedFiles } from "./flaky.mjs";
import { RERUNS, filesCmd, rerunFiles, rerunResults } from "./pr.mjs";
import { incident } from "./metrics-events.mjs";
import { checkoutRefusal, NOT_MAIN_REFUSAL } from "./merge.mjs";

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

/** The queue (T517; T156's held-merges.json, kept for core/pm-guard.mjs): [{ branch, id, args, answers, on, at, codes, back?, fixing? }],
 *  in approval order. `id`: the decide or look (null for an S card); `args`: its merge again, with --expect; `answers`:
 *  the answers it was approved on, which pm-guard counts as handled while they stand; `back`: { at, why, head } when it
 *  was sent back (a conflict or a failed test), until its branch moves past `head`; then `fixing` (the same), so merge's
 *  guard still knows the go stands for a reviewed fix built on the approved head. */
export const HELD = () => `${STATE}/held-merges.json`;
/** Every entry reads (and so is written back) with `on: "landing"` (T529): see fenceQueue. */
export const readHeld = () => { const l = readJson(HELD(), []); return Array.isArray(l) ? l.filter(h => h?.branch && Array.isArray(h.args)).map(h => (h.on === ON ? h : { ...h, on: ON })) : []; };
/** The mark that keeps a release from before T517 off the queue (T529). That release kept its red hold in this same file:
 *  a main suite it started (`suite.mjs _run`, still alive after the sync to a newer release) ran `ringmaster merge` on
 *  green for every entry with no `on`, and its check hold took `on: "checks"`. On 2026-12-06 one did that to T518 while
 *  the landing queue was testing it, and main got a tree no suite had passed. An entry marked "landing" is neither's. */
const ON = "landing";
/** Marks the entries a release before T529 queued (no `on`), so the file on disk is fenced before a round tests them. */
export const fenceQueue = () => withHeld(() => {
  const raw = readJson(HELD(), []);
  if (Array.isArray(raw) && raw.some(h => h?.branch && Array.isArray(h.args) && h.on !== ON)) writeJson(HELD(), readHeld());
});
/** How a queued card is named: its branch's codes, else the branch, then its decide or look ("T153 (L-T153)"). */
export const heldName = (h) => { const c = branchCodes(h.branch); return `${c.length ? c.join(", ") : h.branch}${h.id ? ` (${h.id})` : ""}`; };
/** The card codes a queued card lands (for the board's line): its branch's, else its decide or look, else the branch. */
export const codesOf = (h) => (h.codes?.length ? h.codes : branchCodes(h.branch).length ? branchCodes(h.branch) : [h.id ?? h.branch]);
/** Adds a card to the queue, after every card before it; the same branch again replaces its entry in place (its place
 *  and `at` kept, a send-back cleared). Returns the queue. */
export function holdMerge({ branch, id = null, args, answers = {}, codes }) {
  return withHeld(() => {
    const l = readHeld(), at = l.findIndex(h => h.branch === branch);
    const h = { branch, id, args, answers, ...(codes?.length ? { codes } : {}), on: ON, at: new Date().toISOString() };
    // a card queued again keeps its place, its `at` and what it waits on (T531)
    if (at >= 0) l[at] = { ...h, at: l[at].at, ...(l[at].waiting ? { waiting: l[at].waiting } : {}) }; else l.push(h);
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
/** The whole-suite passes here (STATE/landing-passed.json, the last 200): each a fingerprint with the command that passed
 *  on it ("<fingerprint> <sha256 of the command, 12 hex>"), so a changed suite or fastChecks never reuses an old pass
 *  (T526). An entry from before T526 (a bare fingerprint) names no command and counts for none: that code runs once more. */
const PASSED = () => `${STATE}/landing-passed.json`;
const passedFps = () => { const l = readJson(PASSED(), []); return Array.isArray(l) ? l : []; };
const passKey = (fp, cmd) => `${fp} ${crypto.createHash("sha256").update(String(cmd)).digest("hex").slice(0, 12)}`;
export const notePassed = (fp, cmd = wholeCmd()) => writeJson(PASSED(), [...passedFps().filter(x => x !== passKey(fp, cmd)), passKey(fp, cmd)].slice(-200));
export const hasPassed = (fp, cmd = wholeCmd()) => passedFps().includes(passKey(fp, cmd));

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

// ---- the queue's own log (T531) ----

/** STATE/landing-rounds.jsonl, append only: one `round` line per round, { at, kind: "round", started, cards: [{ code,
 *  branch, queuedAt }], outcome, why, runs: [{ step, secs, verdict }], culprits, flake, cap }, and one `wait` line per
 *  change in what a queued card waits on, { at, kind: "wait", code, branch, on, since } (on: pc, checks, reviewer,
 *  member; then landed or left, which end its waiting). `ringmaster suite log` reads it. */
export const ROUNDS = () => `${STATE}/landing-rounds.jsonl`;
const appendLog = (line) => { try { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(ROUNDS(), JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n"); } catch {} };
/** The outcomes a round line can have. */
export const OUTCOMES = ["landed", "landed after a flake", "already passed", "sent back", "split", "unrun", "tested green but not landed", "nothing ready", "runner died"];
const cardsOf = (l) => l.map(h => ({ code: codesOf(h).join(", "), branch: h.branch, queuedAt: h.at ?? null }));
/** The queue's entries for the codes a running round shows (landing.json's `cards`); a code no longer queued, alone. */
const cardsByCodes = (codes = []) => { const q = readHeld(); return [...new Set(codes.map(c => q.find(h => codesOf(h).includes(c)) ?? { branch: null, codes: [c], at: null }))]; };
export function logRound({ started, cards = [], outcome, why = null, runs = [], culprits = [], flake = null, cap = null }) {
  appendLog({ kind: "round", started, cards: cardsOf(cards), outcome, why, runs, culprits: culprits.map(c => codesOf(c).join(", ")), flake, cap });
}

/** What a queued card waits on (T531 step 3), kept on its entry as `waiting: { on, since, rung? }`: pc, or laptop where
 *  the queue's suite runs there (T582) (ready: waiting for a round, or in one), checkout or landing (T582: tested green,
 *  its fast-forward refused for the main checkout's state or another reason; rung already), checks (its PR's checks run), reviewer (its fix is pushed, not reviewed yet), member (sent back,
 *  its branch not moved). A change appends a wait line. The first one a card gets starts at its go (or its send-back),
 *  so its minutes count from there. `landed` and `left` end it (no entry left to mark). `fresh` (a send-back) always
 *  starts a new wait at the send-back, even on the same thing: a second send-back is its own wait, rung on its own. */
function setWait(h, on, { fresh = false, rung = false } = {}) {
  const now = new Date().toISOString();
  if (on === "landed" || on === "left") {
    appendLog({ kind: "wait", code: codesOf(h).join(", "), branch: h.branch, on, since: now });
    return;
  }
  let line = null;
  patchHeld(h.branch, (x) => {
    if (x.waiting?.on === on && !fresh) return x;
    const since = fresh ? x.back?.at ?? now : x.waiting ? now : (on === "member" || on === "reviewer") && x.back?.at ? x.back.at : x.at ?? now;
    line = { kind: "wait", code: codesOf(x).join(", "), branch: x.branch, on, since };
    return { ...x, waiting: { on, since, ...(rung ? { rung } : {}) } };
  });
  if (line) appendLog(line);
}
/** Where a ready card's round runs (T582): the laptop when the queue's suite runs there (RINGMASTER_SUITE_ON), else the PC. */
const runsOn = () => (process.env.RINGMASTER_SUITE_ON === "laptop" ? "laptop" : "pc");
/** What a card tested green but refused by its fast-forward waits on (T582, notLanded rang it already): the main
 *  checkout's state, or the landing itself. A round that only retries the landing keeps it; one that runs again doesn't. */
const STANDING = ["checkout", "landing"];

/** The stuck ring's limit, in minutes: the config's `landingStuckMins`, else 60. */
export const stuckMins = (config = CONFIG) => { const v = Number(config?.landingStuckMins); return Number.isFinite(v) && v > 0 ? v : 60; };
const DO = {
  pc: (h) => `it is ready and waits for a landing round or the PC: see \`ringmaster suite status\` and whether the PC answers`,
  laptop: (h) => `it is ready and waits for a landing round on the laptop: see \`ringmaster suite status\` and whether the laptop's slot is free`,
  checks: (h) => `its PR's checks are still running: look at them on its PR (${h.branch})`,
  reviewer: (h) => `its fix is pushed and not reviewed: run the reviewer on it, then \`ringmaster reviewed ${h.branch} <head>\``,
  member: (h) => `it was sent back${h.back?.why ? ` (${h.back.why})` : ""} and its branch hasn't moved: make sure its member is on the fix`,
};
/** Rings the PM once for each queued card that has waited on the same thing longer than the limit (T531 step 4): at the
 *  start of a round and from the check-in. Marks the wait rung, so it rings once per wait. Returns the cards rung. */
export function ringStuck(now = Date.now(), limit = stuckMins()) {
  const due = [];
  withHeld(() => {
    const l = readHeld();
    let changed = false;
    for (const h of l) {
      const w = h.waiting;
      if (!w || w.rung || !DO[w.on] || !(now - Date.parse(w.since) > limit * 60_000)) continue;
      h.waiting = { ...w, rung: true }; changed = true; due.push(h);
    }
    if (changed) writeJson(HELD(), l);
  });
  for (const h of due) {
    const mins = Math.round((now - Date.parse(h.waiting.since)) / 60_000);
    ring(h.id ?? codesOf(h)[0], `${heldName(h)} has waited in the landing queue on ${h.waiting.on === "pc" ? "the PC" : h.waiting.on === "laptop" ? "the laptop" : h.waiting.on === "checks" ? "its PR's checks" : `its ${h.waiting.on}`} for ${mins} min (since ${h.waiting.since}): ${DO[h.waiting.on](h)}.`);
  }
  return due;
}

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
  setWait(h, "member", { fresh: true });
  const go = h.id ? `The designer's go on ${h.id} (${answerOf(h) ?? "approved"})` : `The review's go on ${h.branch} (an S fix)`;
  ring(h.id ?? codesOf(h)[0], `${go} stands, but ${heldName(h)} didn't land: ${why}. Send it back to its member (one send-back, with this): once the fix is reviewed (ringmaster reviewed ${h.branch} <head>) and its PR's checks pass, it lands by itself. Don't ask the designer again.`);
  say(`landing: ${heldName(h)} sent back: ${why}`);
}

/** A batch's run didn't run to its end (T530): each card counts it at its head; the second in a row at the same head rings
 *  the PM once with the why (an install failing at the card's commit would otherwise loop quietly). Only runs the PC
 *  took count (round's unrun): a PC down or a wait given up rings nothing. A run that ran
 *  (ranAgain) starts the count over. */
export function noteUnrun(batch, why) {
  for (const card of batch) {
    let rung = false;
    patchHeld(card.branch, (x) => {
      const same = x.unrun?.head === card.sha, already = same && !!x.unrun.rung;
      const n = same ? (x.unrun.n ?? 1) + 1 : 1;
      rung = n >= 2 && !already;
      return { ...x, unrun: { head: card.sha, n, why, ...(already || rung ? { rung: true } : {}) } };
    });
    if (rung) ring(card.id ?? codesOf(card)[0], `${heldName(card)} is still in the landing queue, but its run didn't run to its end twice in a row at ${String(card.sha).slice(0, 10)}: ${why}. Nothing was sent back; the queue keeps trying. Look at why (a failing install at that commit, the PC) and act on it.`);
  }
}
const ranAgain = (batch) => { for (const card of batch) patchHeld(card.branch, ({ unrun, ...x }) => x); };

// ---- the runner ----

export const CAP = 8;
const LOCK = () => `${STATE}/landing.lock`;
/** Whether a runner is going: landing.lock names a live `suite.mjs _land` process. */
export function runnerLive() {
  const pid = Number(String(readJson(LOCK(), {})?.pid ?? ""));
  return Boolean(pid) && pid !== process.pid && /suite\.mjs _land\b/.test(proc.info(pid)?.args ?? "");
}
/** A runner that died mid-round (T531 step 5: killed, a reboot): landing.json says running and no runner is live. Sets it
 *  idle, logs the round as "runner died" and an incident; the caller (the check-in) then starts the runner again
 *  (kickLanding). Returns whether it found one. */
export function reviveLanding() {
  const l = withHeld(() => {
    const x = readLanding();
    if (x.state !== "running" || runnerLive()) return null;
    setLanding({ state: "idle", cards: [], step: undefined });
    return x;
  });
  if (!l) return false;
  const why = `the landing runner died mid-round (${l.step ?? "whole suite"} on ${(l.cards ?? []).join(", ") || "no cards"}, since ${l.at ?? "?"})`;
  logRound({ started: l.at ?? new Date().toISOString(), cards: cardsByCodes(l.cards ?? []), outcome: "runner died", why, cap: l.cap ?? null });
  incident(DATA, "harness", `${why}; the runner starts again`);
  return true;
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

/** Runs `cmd` on the PC at `commit` through ringmaster heavy (kind suite), with its verdict from heavy's result file
 *  (T530, runHeavy): { state: green | red | unrun, why?, code, text }. Only a run heavy says ran to its end is green or
 *  red; every other ending (the PC didn't take it, the link dropped, heavy's limit, heavy killed) is unrun. */
function heavy(label, cmd, commit) {
  const r = runHeavy(label, cmd, { commit, on: process.env.RINGMASTER_SUITE_ON || "pc", cwd: PROJECT, env: harnessEnv() });
  process.stdout.write(r.stdout); process.stdout.write(r.stderr);
  return r;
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
  const { checkOf = check, run: pcRun = heavy, ff = fastForward, cmd = wholeCmd() } = deps;
  const landing = readLanding();
  const cap = Math.max(1, Math.min(CAP, landing.cap ?? CAP));
  const ignore = ignoreOf();
  const began = new Date().toISOString();
  // the round's line in the queue's own log (T531): each PC run timed, with its verdict
  const runs = [];
  const run = (label, c, commit, step) => {
    const t = Date.now(), r = pcRun(label, c, commit);
    runs.push({ step, secs: Math.round((Date.now() - t) / 100) / 10, verdict: r.state });
    return r;
  };
  const ended = (outcome, more = {}) => logRound({ started: began, outcome, runs, cap, ...more });
  fenceQueue();
  // 1. the ready cards, in order; what each waits on (T531)
  const ready = [];
  for (const h of readHeld()) {
    let head = null;
    const headNow = () => { if (head === null) { head = ""; try { head = git("rev-parse", `refs/heads/${h.branch}^{commit}`); } catch {} } return head; };
    if (h.back && (!headNow() || headNow() === h.back.head)) { setWait(h, "member"); continue; } // a sent-back card waits until its branch moves (the fix)
    // past the cap: not checked this round. A standing refusal's wait (rung already, never rung again) goes back to
    // runsOn() too, so a real PC or laptop stall behind the cap still rings (T591)
    if (ready.length >= cap) { if (!h.waiting || STANDING.includes(h.waiting.on)) setWait(h, runsOn()); continue; }
    const c = checkOf(h);
    if (c.pending) { setWait(h, /the reviewer passes its fix/.test(c.why ?? "") ? "reviewer" : "checks"); continue; }
    if (c.back) {
      // its PR's checks failed: back to its member, the go standing
      // a card already sent back reaches here only at a new head (above): its fix failed too, so it goes back again at
      // that head (T530), rung once more
      sendBack(h, c.why, headNow(), say);
      continue;
    }
    if (!c.ok) {
      dropHeld(h.branch);
      setWait(h, "left");
      ring(h.id ?? codesOf(h)[0], `${heldName(h)} left the landing queue: its merge's guard refuses it now: ${c.why}. Nothing was merged: act on it, then merge again (ringmaster merge ${h.args.join(" ")}).`);
      say(`landing: ${heldName(h)} left the queue: ${c.why}`);
      continue;
    }
    // its fix is being tested: no longer shown as sent back, but still a fix of a send-back to merge's guard (`fixing`)
    if (h.back) patchHeld(h.branch, ({ back, ...x }) => ({ ...x, fixing: back }));
    // a standing refusal (STANDING) stays until a round runs it again or it lands
    if (!STANDING.includes(h.waiting?.on)) setWait(h, runsOn());
    ready.push({ ...h, sha: c.sha, msg: c.msg });
  }
  ringStuck();
  if (!ready.length) {
    setLanding({ state: "idle", cards: [], step: undefined });
    const w = readHeld();
    ended("nothing ready", { why: w.length ? w.map(h => `${codesOf(h).join(", ")} on ${h.waiting?.on ?? "?"}`).join("; ") : "the queue is empty" });
    return false;
  }
  // 2. onto main, in a scratch ref
  const main = git("rev-parse", "main");
  let { tip, merged, conflicts } = chain(main, ready);
  for (const { card, files, why } of conflicts) sendBack(card, `it conflicts with main and the cards before it${files.length ? ` in ${files.join(", ")}` : ` (${why})`}: merge main into it (don't rebase: its go stands for a fix built on the approved head)`, card.sha, say);
  const conflicted = conflicts.map(x => x.card);
  let batch = merged.map(m => m.card);
  if (!batch.length) {
    ended("sent back", { cards: ready, culprits: conflicted, why: "every ready card conflicts with main or the cards before it" });
    return readHeld().some(h => !h.back);
  }
  git("update-ref", "refs/landing/tip", tip);
  const codes = batch.flatMap(codesOf);
  const fp = fingerprint(tip, ignore);
  const started = new Date().toISOString();
  const about = aboutSecs();
  setLanding({ state: "running", cards: codes, at: started, about, step: "whole suite", cap });
  // 3. the whole suite, once, unless this code passed already
  let green = hasPassed(fp, cmd), flake = null;
  const already = green;
  if (green) say(`landing: ${codes.join(", ")}: this code passed the whole suite already, with this command (fingerprint ${fp.slice(0, 12)}); landing`);
  else {
    // a new run: what these cards wait on is that run again, a refusal rung before or not
    for (const card of batch) setWait(card, runsOn());
    say(`landing: ${codes.join(", ")} tested together at ${tip.slice(0, 10)} (fingerprint ${fp.slice(0, 12)})`);
    const r = run(`landing ${codes.join(", ")}`, cmd, tip, "whole suite");
    // T530: any run of the round (the whole run, the rerun, a card's own run) that didn't run to its end ends the round
    // unrun: nothing lands and no one is sent back
    const unrun = (what, { why, taken }) => {
      setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed: [], back: [], waiting: codes, why: `${what} didn't run: ${why}` } });
      say(`landing: ${codes.join(", ")} not run (${what}): ${why}; the check-in starts it again`);
      // only a job the PC took counts (a PC that never took it, or a wait given up, would ring once per queued card)
      if (taken) noteUnrun(batch, `${what} didn't run: ${why}`);
      ended("unrun", { cards: batch, culprits: conflicted, why: `${what} didn't run: ${why}` });
      return false;
    };
    if (r.state === "unrun") return unrun("the whole suite", r);
    green = r.state === "green";
    if (!green) {
      const scripts = scriptsAt(tip);
      const files = rerunFiles(r.text, r.code);
      // 5. red: the failed files once more (T514's rerun)
      if (files.length) {
        setLanding({ step: "rerun" });
        const rr = run(`landing rerun ${codes.join(", ")}`, filesCmd(files, scripts), tip, "rerun");
        if (rr.state === "unrun") return unrun("the rerun of the failed files", rr);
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
            const x = run(`landing ${codesOf(card).join(", ")} alone`, filesCmd(failed, scriptsAt(one.tip)), one.tip, `${codesOf(card).join(", ")} alone`);
            if (x.state === "unrun") return unrun(`${codesOf(card).join(", ")}'s own run`, x);
            if (x.state === "red") culprits.push(card);
          }
        }
        // every run of the round ran: the unrun count starts over (a rerun that never runs still reaches two in a row)
        ranAgain(batch);
        const names = failed.length ? `${failed.length} test file${failed.length === 1 ? "" : "s"} failed (${failed.join(", ")})` : `the whole suite failed (exit ${r.code})`;
        if (culprits.length && (culprits.length < batch.length || batch.length === 1)) {
          for (const c of culprits) sendBack(c, `${names} with it on main`, c.sha, say);
          setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed: [], back: culprits.map(c => ({ code: codesOf(c).join(", "), why: names })) } });
          ended("sent back", { cards: batch, culprits: [...conflicted, ...culprits], why: names });
          return readHeld().some(h => !h.back);
        }
        // no single culprit: half as many next round
        const half = Math.max(1, Math.ceil(batch.length / 2));
        setLanding({ state: "idle", cards: [], step: undefined, cap: half, last: { at: new Date().toISOString(), landed: [], back: [], split: codes, why: names } });
        say(`landing: ${codes.join(", ")} failed together and no one card fails alone (${names}): the next round takes ${half}`);
        ended("split", { cards: batch, culprits: conflicted, why: `${names}; the next round takes ${half}` });
        return true;
      }
    }
  }
  // 4. green: main fast-forwards to the tested code, and each card's merge finishes
  ranAgain(batch);
  notePassed(fp, cmd);
  setLanding({ step: "landing" });
  const res = ff(batch, fp);
  if (!res.ok) {
    setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed: [], back: [], why: res.why } });
    // T578: a refusal the next round won't clear by itself (a guard: the main checkout's uncommitted files, not a main
    // that moved) rings the PM, once per fingerprint and reason; the cards stay queued and land on a later round. The
    // same refusal again (each check-in retries it) is said and logged once too (T582), and the cards wait on its cause
    const standing = !res.again && readLanding().notLanded === notLandedKey(fp, res.why);
    if (!standing) {
      say(`landing: ${codes.join(", ")} tested green, but didn't land: ${res.why}`);
      ended("tested green but not landed", { cards: batch, culprits: conflicted, flake, why: res.why });
    }
    if (res.again) for (const card of batch) setWait(card, runsOn());
    else {
      notLanded(batch, fp, res.why, say);
      for (const card of batch) setWait(card, checkoutRefusal(res.why) ? "checkout" : "landing", { rung: true });
    }
    return res.again ?? false;
  }
  const landed = res.landed ?? codes;
  setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed, back: [], ...(flake ? { flake } : {}), mins: Math.round((Date.now() - Date.parse(started)) / 60000) } });
  for (const card of batch) setWait(card, "landed");
  ended(flake ? "landed after a flake" : already ? "already passed" : "landed", { cards: batch, culprits: conflicted, flake, why: already ? `fingerprint ${fp.slice(0, 12)} passed already` : null });
  digest(`landed ${landed.join(", ")} on main${flake ? ` (a flake on the way: ${flake.join(", ")})` : ""}`);
  say(`landing: landed ${landed.join(", ")}`);
  return readHeld().some(h => !h.back);
}

/** A batch tested green that its fast-forward refused, not to run again by itself (T578): rings the PM with the cards,
 *  the guard's reason and what to do, once per fingerprint and reason (landing.json's `notLanded`), so a check-in that
 *  retries the same refusal every round doesn't ring every round. The cards stay queued: the next round finds their
 *  fingerprint passed and lands them once the cause is gone. */
const notLandedKey = (fp, why) => `${fp} ${why}`;
export function notLanded(batch, fp, why, say = console.log) {
  const key = notLandedKey(fp, why);
  if (readLanding().notLanded === key) return;
  setLanding({ notLanded: key });
  const names = batch.map(heldName).join(", "), codes = batch.flatMap(codesOf);
  // the main checkout's state (merge.mjs's CHECKOUT_REFUSALS): the PM can clear it; anything else (a timeout, a crash,
  // an error after main moved) is the landing itself failing, said as it is (review 1)
  const queued = "the cards stay queued and land on the next round, usually no new run. Nothing to send back.";
  // each checkout refusal names the main checkout already: its path goes there, said once (T591)
  const at = why?.replace("the main checkout", `the main checkout (${PROJECT})`);
  ring(batch[0].id ?? codes[0], !checkoutRefusal(why)
    ? `${names} tested green, but landing failed: ${why}. The cards stay queued and the next round tries again; look at ${STATE}/landing.log before it does.`
    // a guard line that says what to do already ("…, then merge again"): no second advice, and no merge to run (T582)
    : /then merge again$/.test(why)
      ? `${names} tested green but didn't land: ${at.replace(/,? then merge again$/, "")}; no need to merge again: ${queued}`
      : why.startsWith(NOT_MAIN_REFUSAL)
        ? `${names} tested green but didn't land: ${at}. Check out main there; ${queued}`
        : `${names} tested green but didn't land: ${at}. Clean or commit the files it names; ${queued}`);
  say(`landing: rang the PM: ${codes.join(", ")} tested green but didn't land`);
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
    // a runner that died mid-round, not yet noticed by the check-in (a go started this one first): logged once (T531)
    reviveLanding();
    for (let i = 0; i < 50; i++) if (!(await round(say))) break;
  } catch (e) {
    const l = readLanding();
    logRound({ started: l.state === "running" ? l.at : new Date().toISOString(), cards: cardsByCodes(l.state === "running" ? l.cards : []), outcome: "runner died", why: `the runner stopped: ${e.message}` });
    setLanding({ state: "idle", cards: [], step: undefined });
    incident(DATA, "harness", `landing queue stopped: ${e.message}`);
    throw e;
  } finally {
    if (readJson(LOCK(), {})?.pid === process.pid) fs.rmSync(LOCK(), { force: true });
  }
}

// ---- ringmaster suite log (T531 step 6) ----

/** The log's lines (bad lines skipped). */
export const readRounds = (file = ROUNDS()) => { try { return fs.readFileSync(file, "utf8").split("\n").flatMap(l => { try { const j = JSON.parse(l); return j && typeof j === "object" ? [j] : []; } catch { return []; } }); } catch { return []; } };
const LANDED = new Set(["landed", "landed after a flake", "already passed"]);
const dayOf = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const mid = (s) => (s.length ? s[Math.floor((s.length - 1) / 2)] : null);
const tenth = (s) => (s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : null);
const one = (n) => Math.round(n * 10) / 10;
/** The go-to-main median limit, in minutes: the config's `landingGoToMainMins` (the spec's per-project target), else
 *  none. */
export const goToMainMins = (config = CONFIG) => { const v = Number(config?.landingGoToMainMins); return Number.isFinite(v) && v > 0 ? v : null; };
/** The daily numbers from the log's `lines`, over the last `days` local days to `now`. `queued`: the branches in the
 *  queue now (a wait still open counts to now only for these; a card gone with no end line counts nothing open).
 *  Returns { days: [{ day, landed, goToMain: { median, slowestTenth }, wholeRuns, runsPerCard, rounds: { <outcome>: n },
 *  red: { break, flake, unrun }, waited: { <on>: min } }], all: the same over the window, limits: [...] }. */
export function summary(lines, { days = 7, now = Date.now(), queued = [], goLimit = goToMainMins() } = {}) {
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
  const inWin = (iso) => { const t = Date.parse(iso); return t >= from.getTime() && t <= now; };
  const by = new Map();
  const blank = (day) => ({ day, landed: 0, go: [], wholeRuns: 0, rounds: {}, red: { break: 0, flake: 0, unrun: 0 }, waited: {}, sentBackForBreak: 0, tested: 0 });
  const get = (day) => { if (!by.has(day)) by.set(day, blank(day)); return by.get(day); };
  for (let d = new Date(from); d.getTime() <= now; d.setDate(d.getDate() + 1)) get(dayOf(d.toISOString()));
  const all = blank("all");
  for (const l of lines.filter(x => x.kind === "round" && inWin(x.at))) {
    for (const d of [get(dayOf(l.at)), all]) {
      d.rounds[l.outcome] = (d.rounds[l.outcome] ?? 0) + 1;
      const whole = (l.runs ?? []).filter(r => r.step === "whole suite" && r.verdict !== "unrun");
      d.wholeRuns += whole.length;
      if (whole.length) d.tested += (l.cards ?? []).length;
      if (LANDED.has(l.outcome)) {
        d.landed += (l.cards ?? []).length;
        for (const c of l.cards ?? []) if (c.queuedAt) d.go.push((Date.parse(l.at) - Date.parse(c.queuedAt)) / 60_000);
      }
      const red = whole.some(r => r.verdict === "red");
      if (l.outcome === "landed after a flake") d.red.flake++;
      else if (red && (l.outcome === "sent back" || l.outcome === "split")) { d.red.break++; if (l.outcome === "sent back") d.sentBackForBreak += (l.culprits ?? []).length; }
      else if (l.outcome === "unrun") d.red.unrun++;
    }
  }
  // the minutes each wait lasted: from its since to the card's next wait line, or to now while it's still queued
  const waits = new Map();
  for (const w of lines.filter(x => x.kind === "wait" && x.branch)) { if (!waits.has(w.branch)) waits.set(w.branch, []); waits.get(w.branch).push(w); }
  for (const [branch, ws] of waits) {
    ws.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    ws.forEach((w, i) => {
      if (w.on === "landed" || w.on === "left" || !inWin(w.since)) return;
      const end = i + 1 < ws.length ? Date.parse(ws[i + 1].since) : queued.includes(branch) ? now : null;
      if (end === null) return;
      const mins = Math.max(0, (end - Date.parse(w.since)) / 60_000);
      for (const d of [get(dayOf(w.since)), all]) d.waited[w.on] = one((d.waited[w.on] ?? 0) + mins);
    });
  }
  const done = (d) => {
    const go = d.go.sort((a, b) => a - b);
    const { go: _, sentBackForBreak, tested, ...rest } = d;
    return { ...rest, goToMain: { median: go.length ? one(mid(go)) : null, slowestTenth: go.length ? one(tenth(go)) : null }, runsPerCard: d.landed ? Math.round(d.wholeRuns / d.landed * 100) / 100 : null };
  };
  const ran = all.wholeRuns;
  const total = done({ ...all, go: [...all.go] });
  const limits = [
    { what: "whole runs red from a real break", limit: "1 in 5 or fewer", measured: ran ? `${all.red.break} in ${ran}` : "no runs", over: ran > 0 && all.red.break / ran > 1 / 5 },
    { what: "whole runs red, then green on the rerun (a flake)", limit: "1 in 10 or fewer", measured: ran ? `${all.red.flake} in ${ran}` : "no runs", over: ran > 0 && all.red.flake / ran > 1 / 10 },
    { what: "whole runs per landed card", limit: "under 0.8", measured: total.runsPerCard ?? "no cards landed", over: total.runsPerCard !== null && total.runsPerCard >= 0.8 },
    { what: "go to main, median", limit: goLimit ? `${goLimit} min or less` : "none set (landingGoToMainMins)", measured: total.goToMain.median === null ? "no cards landed" : `${total.goToMain.median} min`, over: Boolean(goLimit) && total.goToMain.median !== null && total.goToMain.median > goLimit },
    { what: "cards sent back for a real break (the guessed break rate)", limit: "about 1 in 10 (a guess)", measured: all.tested ? `${all.sentBackForBreak} in ${all.tested} tested` : "no cards tested", over: false },
  ];
  return { from: dayOf(from.toISOString()), days: [...by.values()].sort((a, b) => a.day.localeCompare(b.day)).map(done), all: total, limits };
}
/** `ringmaster suite log`'s words for a summary. */
export function logText(s) {
  const out = [`The landing queue's log, ${s.from} to today:`];
  const words = (o) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  for (const d of [...s.days, { ...s.all, day: "all days" }]) {
    if (d.day !== "all days" && !Object.keys(d.rounds).length && !Object.keys(d.waited).length) { out.push(`${d.day}: no rounds`); continue; }
    out.push(`${d.day}: ${d.landed} card${d.landed === 1 ? "" : "s"} landed; go to main median ${d.goToMain.median ?? "-"} min, slowest tenth ${d.goToMain.slowestTenth ?? "-"} min; ${d.wholeRuns} whole run${d.wholeRuns === 1 ? "" : "s"} (${d.runsPerCard ?? "-"} per landed card)`);
    out.push(`  rounds: ${words(d.rounds)}; red: real break ${d.red.break}, flake after the rerun ${d.red.flake}, unrun ${d.red.unrun}`);
    out.push(`  minutes waited on: ${words(d.waited)}`);
  }
  out.push("Limits (the spec's, private/specs/testing-landing-queue.md):");
  for (const l of s.limits) out.push(`  ${l.over ? "OVER " : ""}${l.what}: ${l.measured} (limit ${l.limit})`);
  return out.join("\n");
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
  } else if (cmd === "log") {
    const args = process.argv.slice(3), i = args.indexOf("--days"), days = i >= 0 ? Number(args[i + 1]) : 7;
    if (!Number.isInteger(days) || days < 1) { console.error("usage: ringmaster suite log [--days n] [--json]"); process.exit(2); }
    const s = summary(readRounds(), { days, queued: readHeld().map(h => h.branch), goLimit: goToMainMins() });
    console.log(args.includes("--json") ? JSON.stringify(s, null, 2) : logText(s));
  } else { console.error("usage: ringmaster suite status | log [--days n] [--json]"); process.exit(2); }
}
