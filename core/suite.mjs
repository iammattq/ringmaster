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
//      in the queue, as does a fix whose PR still points to another head. Failed PR checks: sent back to its member, the go standing. Any other refusal (the designer changed
//      the answer, a new head with no new go) leaves the queue and rings the PM.
//      A card planned in a version after one still untagged (T658, core/version-gate.mjs) isn't taken: it waits for that
//      release, never rung as stuck, and `ringmaster release tagged` starts the runner again. A card's code comes from
//      its branch, else its decide or look, else its brief (cardCodes, T884); one with none the plan or the cards know
//      can't be held so, and rings the PM once (warnUncoded).
//   2. merge them onto main in a scratch ref (refs/landing/tip; `git merge-tree` and `git commit-tree`, never the
//      checkout), in order. A conflict with main sends that card back to its member to merge main in (never rebase: the
//      go stands only for a fix built on the head it approved, T517 6b); the others go on. One that conflicts only with a
//      card ahead of it in the batch stays queued, waiting behind that card (T532). Nothing here rebases a waiting card.
//   3. the fingerprint (fingerprint): the tree's files less the config's `fingerprintIgnore` (the board's own files).
//      A fingerprint that already passed with the same command lands without a run; else the whole suite (the config's
//      fastChecks, then its suite) runs once through `ringmaster heavy --kind suite --on pc` on the scratch commit.
//   4. green: main fast-forwards to the tested commit (`merge.mjs _ff`, under merge.lock), and each card's merge
//      finishes there (answer, done line, PR comment and push, close: `merge … --landed`). Main moved meanwhile (a board
//      commit, a direct land): the batch is merged again onto it and lands only on the same fingerprint, else it runs
//      again.
//   5. red: the failed files rerun once (T514's rerun); all passing is a flake (logged in pr-reruns.jsonl, as a PR's
//      rerun is): it lands. Still red: the failed files run against each card alone on main; a card that fails is sent
//      back (rung to the PM with the test names; the designer's go stands), the rest go first into the next round; one
//      holding a culprit's commits (stacked on it) waits for it instead. No single culprit (or no failed files to run):
//      the next round takes half as many. Every card failing alone (a one-card batch too): the failed files (or the whole
//      run) on main alone first, twice if red; main red twice pauses the queue (landing.json's `mainRed`, T532) with no
//      card sent back, until main's code changes or a check-in's rerun of main's failed files passes (logged "main red
//      cleared on rerun").
//   unrun (T530: any run of the round that heavy doesn't say ran to its end: the PC didn't take it, the link dropped,
//   heavy's limit, heavy killed): nothing lands, no one is sent back; the check-in starts the runner again. A card
//   unrun twice in a row at the same head, after the PC took the job (heavy's `taken`), rings the PM once (noteUnrun).
// What it is doing is in STATE/landing.json, for the board's landing line (core/landing-line.mjs).
// Paused (T762, D-landpause: `ringmaster suite pause "<why>"`, on the designer's word): landing.json's `paused: { why,
// at, by }`. A running round's PC job is stopped through heavy's own stop (SIGTERM: its ssh ends, so the PC side's
// watcher stops the job and frees its slot) and the runner ends that round as "paused" (no unrun, no incident); no
// round starts (not the check-in's kick, nor main red's rerun) until `ringmaster suite resume`. The queue and its
// answers stay: a go meanwhile still queues its card. Cards not sent back wait on "paused", which never rings stuck.
//
//   ringmaster suite status   the landing queue and its last round
//   ringmaster suite pause "<why>" | resume   stop landing (a running round too) until resumed (T762)
//   ringmaster suite requeue <ID> --flake "<why>"   retry a confirmed flake on the approved head
//   ringmaster suite log [--days n] [--json]   the queue's own log (STATE/landing-rounds.jsonl, T531): per day, cards
//                             landed, go-to-main, whole runs per card, rounds by outcome, minutes waited; the spec's limits
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, NEXT, PM_NAME, PROJECT, STATE, TAKEN, harnessEnv, needProject, projectPaths } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { bellFile } from "./board/actions.mjs";
import { byCode } from "./board/progress.mjs";
import { pastRuns, runHeavy } from "./heavy.mjs";
import { proc } from "./proc.mjs";
import { failedFiles } from "./flaky.mjs";
import { RERUNS, filesCmd, readPrs, rerunFiles, rerunResults } from "./pr.mjs";
import { incident, readEvents } from "./metrics-events.mjs";
import { checkoutRefusal, doneLine, isBumpBranch, NOT_MAIN, stoppedLine } from "./merge.mjs";
import { names } from "./release.mjs";
import { reviewOf } from "./reviewed.mjs";
import { baseOf, conflictFiles, inMain } from "./notices.mjs";
import { pausedLine, pauseLine } from "./landing-line.mjs";
import { gateFor, idCode, sureCode, waitsWords } from "./version-gate.mjs";
import { assignedCodes, blockerWords, freeMembers, harnessRoom, holdFacts, queuedHarness, refreshHolds, startWords, startableHolds } from "./tiers.mjs";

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

/** The queue (T517; T156's held-merges.json, kept for core/pm-guard.mjs): [{ branch, id, args, answers, on, at, codes, names?, sha?, back?, fixing?, uncoded? }],
 *  in approval order. `id`: the decide or look (null for an S card); `args`: its merge again, with --expect; `answers`:
 *  the answers it was approved on, which pm-guard counts as handled while they stand; `back`: { at, why, head } when it
 *  was sent back (a conflict or a failed test), until its fix is reviewed; then `fixing` (the same), so merge's
 *  guard still knows the go stands for a reviewed fix built on the approved head; `names`: what else the
 *  plan may name it by, its paired look and any code of its branch or title that `codes` leaves out (T884); `uncoded`:
 *  the PM was rung that it has no card number (T884). */
export const HELD = () => `${STATE}/held-merges.json`;
/** The mark that keeps a release from before T517 off the queue (T529). That release kept its red hold in this same file:
 *  a main suite it started (`suite.mjs _run`, still alive after the sync to a newer release) ran `ringmaster merge` on
 *  green for every entry with no `on`, and its check hold took `on: "checks"`. On 2026-12-06 one did that to T518 while
 *  the landing queue was testing it, and main got a tree no suite had passed. An entry marked "landing" is neither's. */
const ON = "landing";
/** Every entry reads (and so is written back) with `on: "landing"` (T529): see fenceQueue. */
export const readHeld = () => { const l = readJson(HELD(), []); return Array.isArray(l) ? l.filter(h => h?.branch && Array.isArray(h.args)).map(h => (h.on === ON ? h : { ...h, on: ON })) : []; };
/** Marks the entries a release before T529 queued (no `on`), so the file on disk is fenced before a round tests them. */
export function fenceQueue() {
  const unmarked = () => { const raw = readJson(HELD(), []); return Array.isArray(raw) && raw.some(h => h?.branch && Array.isArray(h.args) && h.on !== ON); };
  // every entry marked already (every round after the first): no lock to take (T595); a go writing meanwhile marks its own
  if (!unmarked()) return;
  withHeld(() => { if (unmarked()) writeJson(HELD(), readHeld()); });
}
/** Every code the project knows: the release plan's items (one naming a look or decide, its card's too) and the cards
 *  queued and taken, by their real codes. */
function knownCodes(plan = readJson(`${DATA}/releases.json`, [])) {
  const cards = [NEXT, TAKEN].flatMap(f => { const l = readJson(f, []); return byCode(Array.isArray(l) ? l : []).map(t => t.id); });
  const items = (Array.isArray(plan) ? plan : []).flatMap(v => (Array.isArray(v?.items) ? v.items : []));
  const known = new Set([...cards, ...items]);
  for (const i of items) { const c = idCode(i, known); if (c) known.add(c); }
  return known;
}
/** A queued or merging card's decide or look, then the other names its merge knew it by: its entry's `names`, and the
 *  paired look its `answers` hold (an entry from before T884 has no `names`). */
const idsOf = (h) => [...new Set([h.id, ...(h.names ?? []), ...Object.keys(h.answers ?? {})].filter(Boolean))];
/** A queued or merging card's codes (T884, D-gatecode): those recorded on its entry; else the first of these to name a
 *  card the project knows, or failing that the first to name any: `found` (its branch's codes; merge adds its title's),
 *  its decide or look id's (sureCode), its paired look's, the brief its branch was launched on (tiers.mjs assignedCodes). [] with none. */
export function cardCodes(h, found = branchCodes(h.branch)) {
  if (h.codes?.length) return h.codes;
  const known = knownCodes(), sources = [() => found, ...idsOf(h).map(id => () => [sureCode(id, known)].filter(Boolean)), () => assignedCodes(h.branch) ?? []];
  let first = [];
  for (const of of sources) {
    const codes = of();
    if (codes.some(c => known.has(c))) return codes;
    if (!first.length) first = codes;
  }
  return first;
}
/** What the plan may name a queued or merging card by, in order (T884): its codes; its decide or look, then its
 *  `names`, each as written ("D-linkfix"); then each by the card in it (idCode). Its brief's codes count only as cardCodes has them,
 *  with no other: a review may have dropped one. */
const planNames = (h, known) => [codesOf(h), ...idsOf(h).map(id => [id]), ...idsOf(h).map(id => [idCode(id, known)].filter(Boolean))];
/** The versions a queued or merging card waits for (version-gate.mjs gateFor), by the first of its names an open version
 *  holds: a branch's other code never hides its look's. Not the latest version of them all: a card in v1 that also
 *  waited for v1's tag would keep v1 from ever being whole. */
export function gateOf(h, plan = readJson(`${DATA}/releases.json`, [])) {
  // every queued card's codes too, so an item stands for the same card whichever of them asks
  const known = new Set([...knownCodes(plan), ...readHeld().flatMap(x => x.codes ?? []), ...codesOf(h)]);
  return gateFor(plan, planNames(h, known), known);
}
/** Whether the done line a queued or merging card's merge will write ticks plan item `item` off (T884): its codes are its
 *  branch's and title's (merge.mjs doneLine), never one read from its look's id or its brief; an S merge's are its own. */
function ticks(h, item) {
  const at = (h.args ?? []).indexOf("--done"), words = at < 0 ? undefined : h.args[at + 1];
  return names(item, { text: h.id ? doneLine({ id: h.id, title: h.item?.title }, h.branch, null, words) : `(${(h.codes ?? branchCodes(h.branch)).join(", ")})` });
}
/** The warning for a card whose codes neither the release plan nor the card list knows (T884): the version gate can't
 *  hold it for a release. "" when one is known, for a version bump (no card of its own), and for a code there is nothing
 *  to check against (no plan and no cards). It says to plan the number it has, or with none its decide, look or branch;
 *  and to unplan that once it lands when its done line won't tick it off (ticks), or its version would wait on it. */
export function uncodedWords(h, plan) {
  if (isBumpBranch(h.branch)) return "";
  const known = knownCodes(plan), none = !cardCodes(h).length;
  if (planNames(h, known).flat().some(c => known.has(c)) || (!none && !known.size)) return "";
  const item = codesOf(h)[0], unplan = ticks(h, item) ? "" : `, then ringmaster release unplan <that version> ${item} once it lands, or that version keeps waiting on it`;
  return `${heldName(h)} has no card number the release plan or the card list knows, so no planned version can hold it back: it lands as soon as its checks pass. If it belongs to a later version, run ringmaster release plan <that version> ${item}${unplan}`;
}
/** How a queued card is named: its codes (cardCodes), else the branch, then its decide or look ("T153 (L-T153)"). */
export const heldName = (h) => { const c = cardCodes(h); return `${c.length ? c.join(", ") : h.branch}${h.id ? ` (${h.id})` : ""}`; };
/** The card codes a queued card lands (cardCodes; for the board's line and the version gate), else its decide or look,
 *  else the branch. */
export const codesOf = (h) => { const c = cardCodes(h); return c.length ? c : [h.id ?? h.branch]; };
/** Adds a card to the queue, after every card before it; the same branch again replaces its entry in place (its place
 *  and `at` kept, a send-back cleared). Returns the queue. */
export function holdMerge({ branch, id = null, args, answers = {}, codes, names, item, sha }) {
  return withHeld(() => {
    const l = readHeld(), at = l.findIndex(h => h.branch === branch);
    // `q`: this go's own mark, so the runner's last look at the queue tells a card it never saw from one it did (T532)
    const h = { branch, id, args, answers, ...(sha ? { sha } : {}), ...(codes?.length ? { codes } : {}), ...(names?.length ? { names } : {}), ...(item ? { item } : {}), on: ON, at: new Date().toISOString(), q: crypto.randomUUID().slice(0, 8) };
    // a card queued again keeps its place, its `at` and what it waits on (T531), and that it was rung as uncoded (T884)
    if (at >= 0) l[at] = { ...h, at: l[at].at, ...(l[at].waiting ? { waiting: l[at].waiting } : {}), ...(l[at].uncoded ? { uncoded: true } : {}) }; else l.push(h);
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
const setLanding = (patch) => {
  fs.mkdirSync(STATE, { recursive: true });
  const next = { ...readLanding(), ...patch };
  if (next.state === "idle") {
    delete next.stepAt;
    delete next.stepAbout;
  }
  writeJson(STATEFILE(), next);
};

// ---- the queue's own log (T531) ----

/** STATE/landing-rounds.jsonl, append only: one `round` line per round, { at, kind: "round", started, roundAt, cards: [{ code,
 *  branch, queuedAt }], outcome, why, runs: [{ step, secs, verdict }], culprits, flake, cap }, and one `wait` line per
 *  change in what a queued card waits on, { at, kind: "wait", code, branch, on, since } (on: pc, checks, reviewer,
 *  member; then landed or left, which end its waiting). `ringmaster suite log` reads it. */
export const ROUNDS = () => `${STATE}/landing-rounds.jsonl`;
let logFailed = false;
/** Appends a line; a write that fails never stops the queue, and says so once per process (T595), not per line. */
const appendLog = (line) => {
  try { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(ROUNDS(), JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n"); }
  catch (e) { if (!logFailed) { logFailed = true; console.error(`landing: the queue's log (${ROUNDS()}) wasn't written: ${e.message}; its lines are lost until it can be`); } }
};
/** Return a confirmed flake to the next round without replacing its approval or queue position. */
function requeue(id, why) {
  return withHeld(() => {
    const queue = readHeld();
    const matches = queue.filter(h => h.id === id || codesOf(h).includes(id));
    if (matches.length > 1) throw new Error(`${id} matches more than one queued card`);
    const [h] = matches;
    if (!h?.back) throw new Error(`${id} isn't sent back`);
    if (h.back.why.startsWith("it conflicts with main")) throw new Error(`${id} was sent back for a conflict with main`);
    const head = git("rev-parse", `refs/heads/${h.branch}^{commit}`);
    if (head !== h.back.head) throw new Error(`${id}'s head moved. Review the fix instead.`);

    delete h.back;
    h.q = crypto.randomUUID().slice(0, 8); // a running round may already have skipped the old entry
    h.waiting = { on: runsOn(), since: new Date().toISOString() };
    writeJson(HELD(), queue);
    const card = { code: codesOf(h).join(", "), branch: h.branch };
    appendLog({ kind: "requeue", ...card, head, why });
    appendLog({ kind: "wait", ...card, ...h.waiting });
    return heldName(h);
  });
}

/** The outcomes a round line can have. */
export const OUTCOMES = ["landed", "landed after a flake", "already passed", "sent back", "split", "unrun", "tested green but not landed", "nothing ready", "runner died", "main red", "paused", "main red cleared on rerun"];
const cardsOf = (l) => l.map(h => ({ code: codesOf(h).join(", "), branch: h.branch, queuedAt: h.at ?? null }));
/** The queue's entries for the codes a running round shows (landing.json's `cards`); a code no longer queued, alone. */
const cardsByCodes = (codes = []) => { const q = readHeld(); return [...new Set(codes.map(c => q.find(h => codesOf(h).includes(c)) ?? { branch: null, codes: [c], at: null }))]; };
/** Logs a round. "nothing ready" with the same why as the last round logged (each check-in starts a round: ~144 a day)
 *  is left out (T595); any change, in outcome or in what a card waits on, is logged. landing.json's `lastRound` keeps it. */
export function logRound({ started, roundAt, cards = [], outcome, why = null, runs = [], culprits = [], flake = null, cap = null, deferred = [] }) {
  const key = `${outcome}\n${why}`;
  // a paused queue (T532) is checked each check-in too: the same pause is logged once
  if ((outcome === "nothing ready" || outcome === "paused") && readLanding().lastRound === key) return;
  appendLog({ kind: "round", started, roundAt, cards: cardsOf(cards), outcome, why, runs, culprits: culprits.map(c => codesOf(c).join(", ")), flake, cap, ...(deferred.length ? { deferred } : {}) });
  setLanding({ lastRound: key });
}

/** What a queued card waits on (T531 step 3), kept on its entry as `waiting: { on, card?, since, rung? }`: card (T532:
 *  another queued card, named in `card`: one it conflicts with that goes first, or the base it's stacked on, with any
 *  release it needs in versions), conflict (T690: files that conflict with main),
 *  main (T532: main fails on its own, the queue paused), pc, or laptop where
 *  the queue's suite runs there (T582) (ready: waiting for a round, or in one), checkout or landing (T582: tested green,
 *  its fast-forward refused for the main checkout's state or another reason; rung already), checks (its PR's checks run), reviewer (its fix is pushed, not reviewed yet), member (sent back,
 *  its branch not moved), release (T658: planned in a version after one still untagged; `versions` names those, and it
 *  never rings stuck: ringStuck's DO has no entry for it). A change appends a wait line. The first one a card gets starts at its go (or its send-back),
 *  so its minutes count from there. `landed` and `left` end it (no entry left to mark). `fresh` (a send-back) always
 *  starts a new wait at the send-back, even on the same thing: a second send-back is its own wait, rung on its own. */
function setWait(h, on, { fresh = false, rung = false, card = null, versions = null, files = [] } = {}) {
  const now = new Date().toISOString();
  if (on === "landed" || on === "left") {
    appendLog({ kind: "wait", code: codesOf(h).join(", "), branch: h.branch, on, since: now });
    return;
  }
  let line = null;
  patchHeld(h.branch, (x) => {
    const vs = versions?.length ? versions : null;
    const wait = { on, ...(card ? { card } : {}), ...(vs ? { versions: vs } : {}), ...(files.length ? { files } : {}) };
    const old = x.waiting;
    if (!fresh && old?.on === on && (old.card ?? null) === card && String(old.versions ?? "") === String(vs ?? "") &&
        JSON.stringify(old.files ?? []) === JSON.stringify(files)) return x;
    const since = fresh ? x.back?.at ?? now : old ? now : (on === "member" || on === "reviewer") && x.back?.at ? x.back.at : x.at ?? now;
    line = { kind: "wait", code: codesOf(x).join(", "), branch: x.branch, ...wait, since };
    return { ...x, waiting: { ...wait, since, ...(rung ? { rung } : {}) } };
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
  conflict: (h) => `ask its member to merge main into ${h.branch} and resolve the conflict`,
  guard: (h) => `the merge guard is still pending: check \`ringmaster suite status\` for ${h.branch}`,
  checks: (h) => `its PR's checks are still running: look at them on its PR (${h.branch})`,
  reviewer: (h) => `its fix is pushed and not reviewed: run the reviewer on it, then \`ringmaster reviewed ${h.branch} <head>\``,
  member: (h) => `it was sent back${h.back?.why ? ` (${h.back.why})` : ""} and its branch hasn't moved: make sure its member is on the fix`,
  card: (h) => `it waits behind ${h.waiting.card} (it conflicts with it, or is stacked on it): see where ${h.waiting.card} stands in \`ringmaster suite status\``,
};
/** A wait in words: "the PC", "its PR's checks", "T12" (T532: behind that card), "its member". */
const waitWords = (w) => {
  const conflict = w.files?.length ? `a conflict with main in ${w.files.join(", ")}` : "";
  if (w.on === "conflict") return conflict;
  if (w.on === "guard") return "the merge guard";
  if (w.on === "card") return w.card + (w.versions?.length ? ` (which ${waitsWords(w.versions)})` : "") + (conflict ? ` and ${conflict}` : "");
  if (w.on === "release") return w.versions?.length ? `the release of ${w.versions.join(", ")}${w.card ? ` (it holds ${w.card}'s commits)` : ""}` : "a release";
  if (w.on === "checkout") return "the main checkout (it tested green, but main couldn't move there)";
  if (w.on === "landing") return "the landing itself, which failed (the next round tries again)";
  return w.on === "pc" ? "the PC" : w.on === "laptop" ? "the laptop" : w.on === "checks" ? "its PR's checks" : w.on === "main" ? "a main that passes" : w.on === "paused" ? "the pause (ringmaster suite resume)" : `its ${w.on}`;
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
      // A queued dependency gets its own alarm. Don't ring every card behind it too.
      if (w.on === "card") {
        const behind = w.card?.split(", ") ?? [];
        if (w.versions?.length || l.some(b => b !== h && codesOf(b).some(code => behind.includes(code)))) continue;
      }
      h.waiting = { ...w, rung: true }; changed = true; due.push(h);
    }
    if (changed) writeJson(HELD(), l);
  });
  // each alert on its own (T590): one whose bell append fails gets its mark back off, so the next check-in rings it
  // again, and the others still ring; the mark taken first, under the lock, keeps two check-ins from ringing one twice
  const rung = rings(due, (h) => {
    const mins = Math.round((now - Date.parse(h.waiting.since)) / 60_000);
    ring(h.id ?? codesOf(h)[0], `${heldName(h)} has waited in the landing queue on ${waitWords(h.waiting)} for ${mins} min (since ${h.waiting.since}): ${DO[h.waiting.on](h)}.`);
  }, (h) => patchHeld(h.branch, (x) => (x.waiting?.rung && x.waiting.since === h.waiting.since && x.waiting.on === h.waiting.on ? { ...x, waiting: { ...x.waiting, rung: false } } : x)));
  return rung;
}
/** Rings each of `cards` with `fn` (T590): one whose ring throws is handed to `unmark` (its rung mark taken back off,
 *  so it rings again next time) and the rest still ring; the first error is thrown once all have had their turn.
 *  Returns the cards rung. */
function rings(cards, fn, unmark) {
  const rung = [];
  let error = null;
  for (const h of cards) {
    try { fn(h); rung.push(h); }
    catch (e) { error ??= e; try { unmark(h); } catch {} }
  }
  if (error) throw error;
  return rung;
}

/** Recent wall times include waiting for the PC. Keep short diagnostic runs out of the whole suite estimate. */
export function stepSecs(step, count, rounds, heavyRuns = pastRuns) {
  let total = 0, weights = 0, n = 0;
  for (let i = rounds.length - 1; i >= 0 && n < 10; i--) {
    const r = rounds[i], size = r.cards?.length;
    if (r.kind !== "round" || !size || !Array.isArray(r.runs)) continue;
    const runs = r.runs.filter(x => x && Number.isFinite(x.secs));
    const matches = runs.filter(x => step === "finding which card" ? x.step !== "main alone" && x.step?.endsWith?.(" alone") : x.step === step);
    if (matches.some(x => x.verdict === "unrun")) continue;
    let secs = matches.reduce((sum, x) => sum + x.secs, 0);
    // One check per card. For the final merge use the non-PC portion of successful rounds.
    if (step === "finding which card" && matches.length) secs *= count / matches.length;
    if (step === "landing" && ["landed", "landed after a flake", "already passed"].includes(r.outcome)) {
      // Older logs only have started (before PR checks), so they cannot time this step.
      if (!r.roundAt) continue;
      secs = ((Date.parse(r.at) - Date.parse(r.roundAt)) / 1000 - runs.reduce((sum, x) => sum + x.secs, 0)) * count / size;
    }
    if (!(secs > 0)) continue;
    const weight = 0.95 ** n++ * (size === count ? 1.3 : 1);
    total += secs * weight;
    weights += weight;
  }
  if (weights) return Math.max(1, total / weights);
  if (step !== "whole suite") return step === "landing" ? 5 * count : 30 * (step === "finding which card" ? count : 1);
  const times = heavyRuns().filter(r => /^landing (?!rerun |main )/.test(r?.label ?? "") && !r.label.endsWith(" alone") &&
    r.kind === "suite" && r.code === 0 && r.machine === "pc" && r.secs > 0).slice(-5).map(r => r.secs).sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] ?? null;
}

// ---- telling the PM ----

/** Rings the PM with `text` (a `held-merge` bell line, as T156's held merges did). */
function ring(id, text) {
  const f = bellFile(projectPaths(PROJECT));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify({ v: 1, at: new Date().toISOString(), kind: "held-merge", id, text }) + "\n");
}
/**
 * The queued cards that can start now (T664), by the PM guard's own tests on next.json (core/pm-guard.mjs): its
 * automatic holds (Touches overlaps, the harness line, the free members: tiers.mjs refreshHolds) brought up to date on a
 * copy, nothing written or logged; a card they leave with no hold has a free member of its own. Then the held cards that
 * are ready (startableHolds: hold-ready's list), as many as members are left. A harness card is named only if the line
 * has room for it beside the harness cards named before it (T897), so the PM can take every card named, in order. [{ id, how }]: `how` the command to take it. `free` the free members' names.
 */
export function startable({ list = readJson(NEXT, []), members = () => freeMembers(), facts = () => holdFacts(), refresh = refreshHolds } = {}) {
  if (!Array.isArray(list) || !list.length) return { cards: [], free: [] };
  const m = members();
  if (!m.free.length) return { cards: [], free: [] };
  const copy = structuredClone(list);
  refresh(copy, { members: () => m, log: () => {}, saveStates: () => {} });
  const name = (x) => x.id ?? JSON.stringify(x.text);
  const free = copy.filter(x => !x.hold);
  const open = free.map(x => ({ id: name(x), how: `start it: ringmaster next take ${x.id ?? "<n>"}, then ringmaster team …` }));
  const left = m.free.length - open.length;
  const waits = copy.some(x => (x.hold?.auto ? x.hold.auto.base : x.hold?.after?.length));
  const ready = left > 0 && waits ? startableHolds(copy, facts(), harnessRoom, { ahead: free, line: queuedHarness }).slice(0, left) : [];
  return { cards: [...open, ...ready.map(r => ({ id: name(r.item), how: `its blockers done (${r.blockers.map(blockerWords).join("; ")}): ${startWords(r)}` }))], free: m.free };
}
/** Rings the PM once for a landing of `landed` that leaves queued cards startable with a member free (T664,
 *  D-landwake): one held-merge line per landing round, naming the landed cards, each startable card and its command.
 *  Starts nothing (D-T116). Returns whether it rang. */
export function wakePm(landed, deps = {}) {
  const { cards, free } = startable(deps);
  if (!cards.length) return false;
  const one = cards.length === 1;
  ring("landing-wake", `Landed ${landed.join(", ")} on main, and ${one ? "a queued card can" : `${cards.length} queued cards can`} start now, with ${free.slice(0, cards.length).join(", ")} free: ${cards.map(c => `${c.id} (${c.how})`).join("; ")}. Start ${one ? "it" : "each"} now, or hold ${one ? "it" : "one"} with a reason if it must still wait.`);
  return true;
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
  const due = [];
  for (const card of batch) {
    let rung = false;
    patchHeld(card.branch, (x) => {
      const same = x.unrun?.head === card.sha, already = same && !!x.unrun.rung;
      const n = same ? (x.unrun.n ?? 1) + 1 : 1;
      rung = n >= 2 && !already;
      return { ...x, unrun: { head: card.sha, n, why, ...(already || rung ? { rung: true } : {}) } };
    });
    if (rung) due.push(card);
  }
  // a ring that fails takes its mark back off (T590): the next unrun at that head rings it
  rings(due, (card) => ring(card.id ?? codesOf(card)[0], `${heldName(card)} is still in the landing queue, but its run didn't run to its end twice in a row at ${String(card.sha).slice(0, 10)}: ${why}. Nothing was sent back; the queue keeps trying. Look at why (a failing install at that commit, the PC) and act on it.`),
    (card) => patchHeld(card.branch, (x) => (x.unrun?.head === card.sha && x.unrun.rung ? { ...x, unrun: { ...x.unrun, rung: false } } : x)));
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
  try { clearOldSuite(); } catch {}
  const l = withHeld(() => {
    const x = readLanding();
    if (x.state !== "running" || runnerLive()) return null;
    setLanding({ state: "idle", cards: [], step: undefined });
    return x;
  });
  if (!l) return false;
  // stopped by a pause (T762): not a death, no incident; logged once as the pause. Only a pause that found this round's
  // runner live (paused.round: the round it stopped); a runner dead before the pause came is still a death
  if (l.paused?.round && l.paused.round === l.at) {
    logRound({ started: l.at ?? new Date().toISOString(), cards: cardsByCodes(l.cards ?? []), outcome: "paused", why: pauseWords(l.paused), cap: l.cap ?? null });
    return true;
  }
  const why = `the landing runner died mid-round (${l.step ?? "whole suite"} on ${(l.cards ?? []).join(", ") || "no cards"}, since ${l.at ?? "?"})`;
  logRound({ started: l.at ?? new Date().toISOString(), cards: cardsByCodes(l.cards ?? []), outcome: "runner died", why, cap: l.cap ?? null });
  incident(DATA, "harness", `${why}; the runner starts again`);
  return true;
}

/** STATE/main-suite.json: main's suite after a merge, from releases before T517. Nothing reads it since; a run one of
 *  those left `running` (or `next`) when its runner died (ringmaster's mxcgmjxn, 2026-12-06, T529) stays that way. */
export const OLD_SUITE = () => `${STATE}/main-suite.json`;
/** Ends a run in OLD_SUITE left going by a release before T517 (T595): once its runner (`suite.mjs _run <id>`) is gone,
 *  it's set `unrun` with why, so the file no longer says a suite runs. A live runner leaves it alone. Called with the dead
 *  runner's check (reviveLanding); after the first, the file reads ended and no process is looked at. Returns whether it
 *  ended one. */
export function clearOldSuite(list = () => proc.list()) {
  const r = readJson(OLD_SUITE(), null);
  if (!r?.id || (r.state !== "running" && r.state !== "next")) return false;
  const runner = new RegExp(`suite\\.mjs _run ${String(r.id).replace(/[^\w-]/g, "")}$`);
  // an empty list is a platform that couldn't list, not one with no runner: unknown, so left alone (T595 review)
  const procs = list();
  if (!procs.length || procs.some(p => runner.test(p.args ?? ""))) return false;
  writeJson(OLD_SUITE(), { ...r, state: "unrun", ended: new Date().toISOString(), why: "a main suite from a release before T517 whose runner is gone; the landing queue replaced it (T595)" });
  return true;
}

/** Starts the runner in the background unless one is going (the merge that queued a card; the check-in). Returns
 *  whether it started one. */
export function kickLanding() {
  // paused (T762): nothing starts; the queued cards wait on the pause (marked outside the lock: setWait takes it)
  if (readLanding().paused) { pausedWaits(); return false; }
  // under held.lock: two kicks at once (a merge and the check-in) start one runner, never two
  return withHeld(() => {
    if (readLanding().paused || runnerLive() || !readHeld().length) return false;
    const out = fs.openSync(`${STATE}/landing.log`, "a");
    const child = spawn("node", [`${here}/suite.mjs`, "_land"], { detached: true, stdio: ["ignore", out, out], env: harnessEnv(), cwd: PROJECT });
    child.unref();
    // the lock names the runner from its start, so a second kick (or a check of it) never finds none while it loads
    if (child.pid) writeJson(LOCK(), { pid: child.pid, at: new Date().toISOString() });
    return true;
  });
}

// ---- the designer's pause (T762, D-landpause) ----

/** A round that meets a pause ends there (round: logged "paused"). */
/** Whether this runner's last round ended on a pause: a resume before its last look runs another round (land). */
let endedPaused = false;
class Paused extends Error { constructor(paused) { super(`landing is paused: ${paused.why}`); this.paused = paused; } }
const stopIfPaused = () => { const p = readLanding().paused; if (p) throw new Paused(p); };
/** A pause in words, the same each time (its round line is logged once while it stands). */
const pauseWords = (p) => `landing paused by ${p.by ?? "?"} at ${p.at ?? "?"}: ${p.why}`;
/** Each queued card not sent back waits on the pause: no stuck ring (ringStuck's DO has no entry for it). */
function pausedWaits() { for (const h of readHeld()) if (!h.back && h.waiting?.on !== "paused") setWait(h, "paused"); }
const pauser = () => (process.env.RINGMASTER_PM === "1" ? PM_NAME || "the PM" : (() => { try { return os.userInfo().username; } catch { return "?"; } })());
const aliveNow = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const until = (ok, ms) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; sleepMs(100); } return true; };
/** `pid` and everything under it, from `list` (proc.list()). */
const treeOf = (pid, list) => { const out = [pid]; for (let i = 0; i < out.length; i++) for (const p of list) if (p.ppid === out[i] && !out.includes(p.pid)) out.push(p.pid); return out; };

/** Stops the running round's PC job for a pause (T762 step 1): heavy's own stop, SIGTERM to each `heavy.mjs` the
 *  runner started (T350: heavy stops its ssh, so the PC side's watcher stops the job and frees its slot there). The
 *  runner's run then returns, it meets the pause and ends the round ("paused"). A heavy still there after `graceMs` is
 *  killed with what it started (its ssh: the PC side stops when its stdin ends). Returns what it did, in words. */
export function stopRound({ graceMs = 20_000, list = () => proc.list() } = {}) {
  if (!runnerLive()) return "no round was running";
  const runner = Number(readJson(LOCK(), {})?.pid);
  // the list is read again while waiting: a heavy the runner starts after its pre-run check of the pause (and before the
  // pause's mark) is stopped too, not left to run the whole suite
  const jobs = [];
  const sweep = () => {
    for (const p of list()) if (p.ppid === runner && /\bheavy\.mjs\b/.test(p.args ?? "") && !jobs.includes(p.pid)) {
      jobs.push(p.pid);
      try { process.kill(p.pid, "SIGTERM"); } catch {}
    }
  };
  sweep();
  until(() => { sweep(); return !runnerLive(); }, graceMs);
  const left = jobs.filter(aliveNow);
  if (left.length) {
    const all = list();
    for (const pid of left.flatMap(j => treeOf(j, all))) try { process.kill(pid, "SIGKILL"); } catch {}
    until(() => !runnerLive(), 5_000);
  }
  const ran = jobs.length ? `its PC job stopped${left.length ? " (killed after it didn't stop by itself)" : ""}` : "no PC job was running";
  if (!runnerLive()) return `the running round ended (${ran})`;
  const l = readLanding();
  return `the runner is in its ${l.state === "running" ? l.step ?? "whole suite" : "card checks"} step (${ran}): it ends the round when that step ends, and starts nothing new`;
}

/** `ringmaster suite pause "<why>"` (T762): marks landing.json `paused` under held.lock, the queue and every card's
 *  answers left as they are, then stops a running round (stopRound). Throws where landing is off. */
export function pause(why, { by = pauser(), say = console.log, stop = stopRound } = {}) {
  if (!landingOn()) throw new Error("landing is off here: there is no queue to pause (a go merges at once)");
  let mark;
  const was = withHeld(() => {
    const x = readLanding();
    if (x.paused) return x.paused;
    // round: the running round this pause stops (reviveLanding: its runner gone after this is the pause, not a death)
    mark = { why, at: new Date().toISOString(), by, ...(x.state === "running" && runnerLive() ? { round: x.at } : {}) };
    setLanding({ paused: mark });
    return null;
  });
  if (was) return say(`landing: already paused (${pauseWords(was)}); nothing changed`);
  appendLog({ kind: "pause", why, by });
  pausedWaits();
  const stopped = stop();
  // a runner's landing.json write racing the pause's can drop the mark (setLanding reads and writes unlocked): set again
  withHeld(() => { if (!readLanding().paused) setLanding({ paused: mark }); });
  say(`landing: paused: ${why}; ${stopped}; the queue keeps its ${readHeld().length} card(s) and their answers. ringmaster suite resume starts it again`);
}
/** `ringmaster suite resume` (T762): clears the pause and starts the runner. Throws where landing is off. */
export function resume({ say = console.log } = {}) {
  if (!landingOn()) throw new Error("landing is off here: there is no queue to resume");
  const was = withHeld(() => { const p = readLanding().paused; if (p) setLanding({ paused: undefined }); return p; });
  if (!was) return say("landing: not paused; nothing changed");
  appendLog({ kind: "resume", why: was.why });
  const started = kickLanding();
  say(`landing: resumed (it was ${pauseWords(was)}); ${started ? "the runner starts a round" : readHeld().length ? "the runner is going already" : "the queue is empty"}`);
}

/** `ringmaster commit`'s warning (T762 step 4): a commit to main while a landing round runs, holding any path outside
 *  fingerprintIgnore, changes the code the round tests against, so its green result won't land and the batch runs
 *  again. One line naming those paths, or null. `files` are relative to the project's main checkout. */
export function commitWarning(files, { landing = readLanding(), live = runnerLive, ignore = ignoreOf() } = {}) {
  if (landing.state !== "running" || !live()) return null;
  const code = files.map(f => path.relative(PROJECT, path.resolve(PROJECT, f))).filter(f => !ignored(f, ignore));
  if (!code.length) return null;
  return `ringmaster commit: a landing round is running (${(landing.cards ?? []).join(", ") || "a batch"}) and ${code.join(", ")} ${code.length === 1 ? "is" : "are"} outside fingerprintIgnore: the round's green result won't land and the batch will run again on the new main`;
}

const bin = () => process.env.RINGMASTER_BIN || `${here}/../bin/ringmaster`;
const STOPPED = "ringmaster merge stopped at ";
/** What a merge.mjs run (`_ff`, `--check`) that failed says (T622): { why, crash }. A guard's refusal is merge.mjs's own
 *  "ringmaster merge stopped at …" line on stderr (its Stop, whatever the exit code): `why` is that line's reason. Any
 *  other failure is a crash (it didn't start, a module not found, a throw, a signal, a timeout): `why` is the real
 *  error line (node's "Error: Cannot find module …"), never the trailing "Node.js vNN" line, a stack line or a blank. */
export function mergeFailure(r, limitS = null) {
  const lines = (r.stderr ?? "").split("\n").map(l => l.trimEnd()).filter(l => l.trim());
  const stop = lines.filter(l => l.startsWith(STOPPED)).pop();
  if (stop && !r.signal && !r.error) return { why: stop.slice(STOPPED.length), crash: false };
  const error = lines.find(l => /^(?:[\w.]*Error|Uncaught\b)[\w ]*(?:\[[\w-]+\])?:/.test(l));
  const last = lines.filter(l => !/^Node\.js v\d/.test(l) && !/^\s+at /.test(l) && !/^\s*[\^{}]\s*$/.test(l)).pop();
  const how = r.error?.code === "ETIMEDOUT" ? `it ran past its limit${limitS ? ` of ${limitS} s` : ""} and was stopped`
    : r.error ? `it didn't start (${r.error.message})`
    : r.signal ? `it was killed by ${r.signal}` : null;
  const said = error ?? last;
  return { why: [how, said].filter(Boolean).join(": ") || `it exited ${r.status} and said nothing`, crash: true };
}
/** A queued card's guard, now (`merge … --check`): { ok, sha, msg } when it can land; { pending } while its PR's checks
 *  run; else { why }. */
export function check(h, script = `${here}/merge.mjs`) {
  const r = spawnSync("node", [script, ...h.args, "--check"], { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 120_000 });
  if (r.status === 0) {
    try { const j = JSON.parse((r.stdout ?? "").trim().split("\n").pop()); if (j?.sha && j?.msg) return { ok: true, sha: j.sha, msg: j.msg }; } catch {}
    return { why: `its check printed no commit (${(r.stdout ?? "").trim().split("\n").pop()})` };
  }
  const f = mergeFailure(r, 120);
  // a check that crashed (T622) refuses nothing: the card stays queued and the PM is rung once (round)
  if (f.crash) return { crash: true, why: `its merge check failed: ${f.why}` };
  if (r.status === 4) return { pending: true, why: f.why };
  if (r.status === 5) return { back: true, why: f.why.replace(/^guard: /, "") };
  return { why: f.why };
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

/** merge's guard words for a card stacked on a base the queue sent back (`merge … --check`, exit 4, T532 step 2). */
const STACK_HELD = /is stacked on (\S+), which (?:the landing queue sent back|is in the landing queue)/;

// A queued base normally passes merge's stack guard. Even when the PR gate only
// says "checks still to pass", the local stack and merge tree can say more.
// This describes a wait only: it never changes the guard verdict or batch.
function pendingWait(h, why, queued, gates) {
  const held = STACK_HELD.exec(why)?.[1];
  if (!held && /the reviewer passes its fix/.test(why)) return { on: "reviewer" };
  const branch = held || baseOf(h.branch);
  const base = branch && queued.find(b => b.branch === branch && b !== h);
  const files = conflictFiles(h.branch);
  if (held || (base && !inMain(branch))) {
    return { on: "card", card: base ? codesOf(base).join(", ") : branch, versions: base && !base.back ? gates.get(base).versions : [], files };
  }
  if (files.length) return { on: "conflict", files };
  return { on: /checks still to pass/.test(why) ? "checks" : "guard" };
}
/** The queue entries the last round read (T532 step 6), by seenKey: a go's own `q`, else its branch and time. */
let seen = new Set();
const seenKey = (h) => `${h.branch}\0${h.q ?? h.at ?? ""}`;
/** Whether the queue holds a card the last round never read (queued, or queued again, since it began). */
export const unseen = () => readHeld().some(h => !seen.has(seenKey(h)));
/** "test/a.test.ts, test/b.test.ts", or "the whole suite" when no files were named. */
const failedWords = (files) => (files?.length ? files.join(", ") : "the whole suite");
const isAncestor = (a, b) => spawnSync("git", ["-C", PROJECT, "merge-base", "--is-ancestor", a, b]).status === 0;

// Find the first main commit containing sha, even when another card was the
// merge's second parent. Only the log uses the subject to name that card.
function carrier(sha) {
  const history = git("rev-list", "--first-parent", "--reverse", `${sha}..main`).split("\n").filter(Boolean);
  let lo = 0, hi = history.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (isAncestor(sha, history[mid])) hi = mid;
    else lo = mid + 1;
  }
  const at = history[lo] ?? sha;
  return isAncestor(sha, `${at}^1`) ? sha : at;
}

// Older entries have no approved sha. Never infer one from a branch or a done line.
// Pending checks and runner failures can retry. A guard refusal needs PM action.
function finishCarried(entries, say) {
  const remaining = [], landed = [];
  for (const h of entries) {
    if (!h.sha || !isAncestor(h.sha, "main")) {
      remaining.push(h);
      continue;
    }
    if (branchHead(h) !== h.sha) {
      // A newer fix still needs its normal checks. Its old head is common to
      // every new branch off main, so it cannot identify a stack this round.
      remaining.push({ ...h, sha: undefined });
      continue;
    }
    const at = carrier(h.sha);
    const r = spawnSync("flock", ["-w", "120", "-E", "75", `${STATE}/merge.lock`, "node", `${here}/merge.mjs`, ...h.args, "--landed", at, "--carried"],
      { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 900_000 });
    if (r.status !== 0) {
      const { why, crash } = mergeFailure(r, 900);
      if (r.status === 4 || crash) {
        if (h.finishWhy !== why) {
          say(`landing: ${heldName(h)} is on main but its finish stopped: ${why}`);
          patchHeld(h.branch, x => ({ ...x, finishWhy: why }));
        }
        setWait(h, /checks still to pass/.test(why) ? "checks" : "guard");
        continue;
      }
      // A later step may already have dropped the card. Never drop a newer go.
      withHeld(() => {
        const queue = readHeld();
        if (queue.some(x => seenKey(x) === seenKey(h)))
          writeJson(HELD(), queue.filter(x => seenKey(x) !== seenKey(h)));
      });
      setWait(h, "left");
      const line = stoppedLine(h.branch, at, why);
      say(line);
      ring(h.id ?? codesOf(h)[0], line);
      continue;
    }
    setWait(h, "landed");
    landed.push(h);
    say(`landing: ${codesOf(h)[0]} landed through ${git("show", "-s", "--format=%s", at)} at ${at.slice(0, 10)}`);
  }
  return { remaining, landed };
}

// Respect approval order except where a later entry is a base of an earlier one.
function basesFirst(queued) {
  const ordered = [];
  for (const h of queued) {
    const at = h.sha && !h.back ? ordered.findIndex(x => x.sha && h.sha !== x.sha && isAncestor(h.sha, x.sha)) : -1;
    if (at < 0) ordered.push(h);
    else ordered.splice(at, 0, h);
  }
  return ordered;
}

// Every release wait is a prefix of the same plan. The longest prefix covers the
// card and all the release-held heads it carries, including deeper stacks.
function releaseGate(h, sha, waits) {
  let versions = waits.get(h), card = null;
  if (sha) for (const [base, gate] of waits) {
    if (base === h || base.back || !base.sha || !gate.length || gate.length < versions.length) continue;
    if (isAncestor(base.sha, sha)) {
      versions = gate;
      card = codesOf(base)[0];
    }
  }
  return { versions, card };
}

/** Says, and rings the PM, once for each queued card whose codes nothing knows (T884, uncodedWords): the gate can't hold
 *  it. Marked on its entry before the ring, as ringStuck does, and unmarked if the ring fails. */
function warnUncoded(queued, plan, say) {
  const due = queued.filter(h => !h.uncoded && uncodedWords(h, plan));
  for (const h of due) patchHeld(h.branch, x => ({ ...x, uncoded: true }));
  rings(due, (h) => {
    const words = uncodedWords(h, plan);
    say(`landing: warning: ${words}`);
    ring(h.id ?? codesOf(h)[0], `${words}.`);
  }, (h) => patchHeld(h.branch, ({ uncoded, ...x }) => x));
}

function releaseWait(h, { versions, card }, say) {
  if (!versions.length) return false;
  if (h.waiting?.on !== "release" || String(h.waiting.versions) !== String(versions) || (h.waiting.card ?? null) !== card) {
    const who = card ? `${codesOf(h)[0]} holds ${card}'s commits: it` : heldName(h);
    say(`landing: ${who} ${waitsWords(versions)}`);
  }
  setWait(h, "release", { versions, card });
  return true;
}

/** Main fails on its own, twice (T532 step 4): main is broken, not a card. Sends no card back; logs one main-red
 *  incident naming the files, rings the PM once, and marks landing.json `mainRed: { fp, files, at }` (fp: main's
 *  fingerprint, the board's files left out): no round starts while main's code is that code (round's step 0). Ends the
 *  round, returning false. */
function pauseOnMain(main, failed, { say, ignore, batch, conflicted, ended, names }) {
  const fp = fingerprint(main, ignore), at = new Date().toISOString();
  const waiting = readHeld().filter(h => !h.back);
  const why = `main fails ${failedWords(failed)} on its own, twice (at ${main.slice(0, 10)}): landing paused until main's code changes or the files pass again`;
  setLanding({ state: "idle", cards: [], step: undefined, mainRed: { fp, files: failed, at }, last: { at, landed: [], back: [], why } });
  for (const h of waiting) setWait(h, "main");
  incident(DATA, "harness", `main red: ${failedWords(failed)} fail${failed.length === 1 ? "s" : ""} on main alone at ${main.slice(0, 10)}: the landing queue paused, no card sent back`, "main-red");
  ring("landing-main-red", `Main fails ${failedWords(failed)} on its own, run twice at ${main.slice(0, 10)}: main is broken, not a card. The landing queue is paused and sent no card back (${waiting.length} wait: ${waiting.flatMap(codesOf).join(", ") || "none"}). It goes on by itself once main's code changes, or once those files pass on main at a check-in's rerun; a fix reaches main only by the designer's \`ringmaster land <ID> --direct\`. A board-only commit keeps it paused.`);
  say(`landing: ${why}`);
  ended("main red", { cards: batch, culprits: conflicted, why: `${names}; ${why}` });
  return false;
}

// A fix may arrive while another batch runs, even if every remaining entry still says sent back.
function branchHead(h) {
  try { return git("rev-parse", `refs/heads/${h.branch}^{commit}`); }
  catch { return ""; }
}
function movedHead(h) {
  const head = branchHead(h);
  return head === h.back?.head ? "" : head;
}
const moreWaiting = () => readHeld().some(h => !h.back || movedHead(h));

function markFixing(h) {
  if (h.back) patchHeld(h.branch, ({ back, ...x }) => ({ ...x, fixing: back }));
}

// The guard reports both the local PR record and GitHub's head this way (pr.mjs gate).
// A closed or missing PR, a rewrite or a changed answer still takes the normal refusal path.
function fixWait(h, c, head) {
  if (!(h.back || h.fixing)) return false;
  const reviewer = c.pending && c.why?.includes("the reviewer passes its fix");
  const stalePr = c.why?.startsWith(`guard: ${h.branch}'s PR #`) && / is at \S+( on GitHub)?, not the [a-f0-9]+ being merged/.test(c.why);
  if (!reviewer && !stalePr) return false;
  const sha = head();
  if (!sha) return false;
  if (stalePr) markFixing(h);
  // The review and PR can catch up separately. Both steps share one reminder per new head.
  if (h.reminded !== sha) {
    const short = sha.slice(0, 10);
    ring(h.id ?? codesOf(h)[0], `${heldName(h)} stays queued at ${short}. ${reviewer ? "Review the new head" : "Its PR is at another head. Verify the review of the new head"}, then run ringmaster reviewed ${h.branch} ${short} and ringmaster pr open ${h.branch}.`);
    patchHeld(h.branch, x => ({ ...x, reminded: sha }));
  }
  setWait(h, reviewer ? "reviewer" : "guard", { rung: true });
  return true;
}

function queueLabel(h) {
  const on = h.waiting?.on;
  // T1008: every card says what it waits on, not only a sent-back one. No round has looked at it yet, or its wait is over
  // and the next round will set a new one: a send-back that has a new go, a pause that was resumed
  const over = !h.back && (on === "member" || (on === "paused" && !readLanding().paused));
  if (over || (!h.back && !h.fixing && !on)) return `${heldName(h)} (waiting for the next round)`;
  // Between recording the review and the next guard check, use the local records only.
  if (h.back || on === "reviewer" || on === "checks") {
    const head = movedHead(h);
    if (head && reviewOf(h.branch)?.head === head) {
      const pr = readPrs()[h.branch];
      const ready = !CONFIG.devRemote || (pr?.head === head && pr.checks?.head === head && pr.checks.state === "pass");
      return `${heldName(h)} (${ready ? "ready" : pr?.head !== head ? "waiting for PR update" : "waiting for PR checks"})`;
    }
    if (h.back) return `${heldName(h)} (sent back: ${h.back.why})`;
  }
  const label = on === "guard" && h.reminded ? "waiting for PR update"
    : !on || on === "pc" || on === "laptop" ? "ready" : `waiting for ${waitWords(h.waiting)}`;
  return `${heldName(h)} (${label})`;
}

/** What `ringmaster suite status` prints (T1008: the asker's landing block is this text too, core/asker.mjs
 *  landingContext): each queued card with what it waits on, a pause and its reason, the round running and since when (else
 *  the last one). Read only. */
export function statusText() {
  const q = readHeld(), l = readLanding(), out = [];
  out.push(q.length ? `The landing queue: ${q.map(queueLabel).join("; ")}` : "The landing queue is empty.");
  if (l.paused) out.push(`${pauseLine(l.paused, q)}: paused by ${l.paused.by ?? "?"} at ${l.paused.at ?? "?"}; no round starts until ringmaster suite resume, and a Good or Merge still queues its card.`);
  if (l.mainRed && l.state !== "running") out.push(`${pausedLine(l.mainRed, q)}: no round until main's code changes or the files pass again (it failed on its own at ${l.mainRed.at}; each check-in reruns them); a fix reaches main by the designer's ringmaster land <ID> --direct.`);
  if (l.state === "running") out.push(`Landing now: ${(l.cards ?? []).join(", ")} (${l.step ?? "whole suite"}, since ${l.at})`);
  else if (l.last) out.push(`Last round (${l.last.at}): ${l.last.landed?.length ? `landed ${l.last.landed.join(", ")}` : "nothing landed"}${l.last.back?.length ? `; sent back ${l.last.back.map(b => `${b.code} (${b.why})`).join(", ")}` : ""}${l.last.why ? `; ${l.last.why}` : ""}`);
  out.push(`Landing is ${landingOn() ? "on" : "off"} here; the runner is ${runnerLive() ? "going" : "not going"}.`);
  return out.join("\n");
}

/** One round of the queue. Returns true when another round should follow at once (something landed or was sent back
 *  and cards still wait), false when it's done for now (nothing ready, or the PC didn't run it). */
export async function round(say = console.log, deps = {}) {
  // the round's line in the queue's own log (T531): each PC run timed, with its verdict
  const r = { began: new Date().toISOString(), runs: [], cap: null, logged: false, behind: [], standing: null };
  try {
    const more = await roundOf(say, deps, r);
    // the cards past the cap weren't checked: they wait on what the batch in front of them does (T595). Behind a
    // refusal that stands (rung already, for the batch), on it, rung, so no "waited on the PC" ring follows; behind
    // anything else, on the round (the PC, the laptop), whatever they waited on when last checked (T591 item 1: a real
    // stall behind the cap still rings)
    for (const h of r.behind) setWait(h, r.standing ?? runsOn(), r.standing ? { rung: true } : {});
    return more;
  }
  catch (e) {
    // paused meanwhile (T762): the round ends here, its PC job stopped or not started; nothing lands, no one is sent
    // back, nothing counts as unrun. Logged once as "paused"
    if (e instanceof Paused) {
      endedPaused = true;
      setLanding({ state: "idle", cards: [], step: undefined });
      pausedWaits();
      if (!r.logged) { r.logged = true; logRound({ started: r.began, cards: r.batch ?? [], outcome: "paused", why: pauseWords(e.paused), runs: r.runs, cap: r.cap }); }
      say(`landing: paused (${e.paused.why})${r.batch?.length ? `: ${r.batch.flatMap(codesOf).join(", ")} stay queued` : ""}`);
      return false;
    }
    // a round that throws is logged once, as the runner dying, with the runs it made and its cap (T595); one that logged
    // its end already isn't logged again, and land() doesn't log it a second time
    if (!r.logged) {
      const l = readLanding();
      logRound({ started: r.began, cards: cardsByCodes(l.state === "running" ? l.cards : []), outcome: "runner died", why: `the runner stopped: ${e?.message ?? e}`, runs: r.runs, cap: r.cap });
    }
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { roundLogged: true });
  }
}
async function roundOf(say, deps, ctx) {
  const { began, runs } = ctx;
  const { checkOf = check, run: pcRunOf = heavy, ff: ffOf = fastForward, cmd = wholeCmd(), wake = wakePm } = deps;
  // paused (T762): before each PC run and the fast-forward, and after each run (a pause stops the run it finds)
  const pcRun = (...a) => { stopIfPaused(); const x = pcRunOf(...a); stopIfPaused(); return x; };
  const ff = (...a) => { stopIfPaused(); return ffOf(...a); };
  stopIfPaused();
  const landing = readLanding();
  const cap = Math.max(1, Math.min(CAP, landing.cap ?? CAP));
  ctx.cap = cap;
  const ignore = ignoreOf();
  const run = (label, c, commit, step) => {
    const t = Date.now(), x = pcRun(label, c, commit);
    runs.push({ step, secs: Math.round((Date.now() - t) / 100) / 10, verdict: x.state });
    return x;
  };
  const ended = (outcome, more = {}) => { ctx.logged = true; logRound({ started: began, outcome, runs, cap, deferred: ctx.deferred ?? [], ...more }); };
  fenceQueue();
  // the queue as this round reads it: the runner's last look (land) runs another round for a card queued after it (T532)
  const entries = readHeld();
  seen = new Set(entries.map(seenKey));
  const { remaining: queued, landed: recovered } = finishCarried(entries, say);
  if (recovered.length) {
    ended("landed", { cards: recovered, why: "already on main" });
    const landed = recovered.flatMap(codesOf);
    setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed, back: [] } });
    announceLanding(landed, say, wake);
    return queued.length > 0;
  }
  // 0. paused (T532 step 4): main failed on its own; no round while its code is the code that failed
  if (landing.mainRed) {
    const fp = fingerprint(git("rev-parse", "main"), ignore);
    // a red that heals by itself (a clock-bound test, the PC's setup) is seen too: main's failed files run once each
    // check-in (the files only, never the whole suite; a pause with none named waits for main's code)
    const files = landing.mainRed.files ?? [];
    if (fp === landing.mainRed.fp && files.length) {
      const t = Date.now(), x = pcRun("landing main paused", filesCmd(files, scriptsAt(git("rev-parse", "main"))), git("rev-parse", "main"));
      if (x.state === "green") {
        setLanding({ mainRed: undefined });
        logRound({ started: began, outcome: "main red cleared on rerun", why: `main passes ${failedWords(files)} on its own now (it failed them at ${landing.mainRed.at}): the queue goes on`, runs: [{ step: "main paused", secs: Math.round((Date.now() - t) / 100) / 10, verdict: x.state }], cap });
        say(`landing: main passes ${failedWords(files)} on its own now: the pause is cleared, the queue goes on`);
      }
    }
    if (readLanding().mainRed && fp === landing.mainRed.fp) {
      for (const h of queued) if (!h.back) setWait(h, "main");
      setLanding({ state: "idle", cards: [], step: undefined });
      ended("paused", { why: `main fails ${failedWords(landing.mainRed.files)} on its own (fingerprint ${fp.slice(0, 12)}): no round until main's code changes or the files pass again` });
      return false;
    }
    if (readLanding().mainRed) {
      setLanding({ mainRed: undefined });
      say(`landing: main's code changed since it failed ${failedWords(landing.mainRed.files)} on its own: the queue goes on`);
    }
  }
  // 1. the ready cards, in order; what each waits on (T531)
  const ready = [], crashed = [];
  // the release plan, for the version gate (T658): read once a round
  const plan = deps.plan ?? readJson(`${DATA}/releases.json`, []);
  const waits = new Map(queued.map(h => [h, gateOf(h, plan)]));
  const gates = new Map(queued.map(h => [h, releaseGate(h, h.sha, waits)]));
  warnUncoded(queued, plan, say);
  for (const h of basesFirst(queued)) {
    let head = null;
    const headNow = () => head ??= branchHead(h);
    if (h.back && (!headNow() || headNow() === h.back.head)) { setWait(h, "member"); continue; } // a sent-back card waits until its branch moves (the fix)
    // planned in a version after one still untagged (T658): it waits for that release, taking no place in the batch and
    // no guard check; `ringmaster release tagged` starts the queue again
    if (releaseWait(h, gates.get(h), say)) continue;
    // past the cap: not checked this round, so what it waited on when last checked (its checks, say) may be stale: it
    // waits on the round at once, before ringStuck reads it here or the check-in reads it during the run (T595 review);
    // a standing refusal stays. Once the round's end is known it may wait on a refusal instead (round)
    if (ready.length >= cap) { ctx.behind.push(h); if (!STANDING.includes(h.waiting?.on)) setWait(h, runsOn()); continue; }
    const c = checkOf(h);
    // its check crashed (T622: merge.mjs gone with a pruned release, a throw, a timeout): no guard refused it, so it stays
    // queued, waiting on the landing itself; the PM is rung once for the round's crashes (checkCrashed, below)
    if (c.crash) { crashed.push({ h, why: c.why }); continue; }
    if (fixWait(h, c, headNow)) continue;
    if (c.pending) {
      if (c.why?.includes("checks still to pass")) markFixing(h);
      const wait = pendingWait(h, c.why ?? "", queued, gates);
      setWait(h, wait.on, wait);
      continue;
    }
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
    // A reviewed fix or pre-T736 entry can supply a different checked head.
    if (c.sha !== h.sha && releaseWait(h, releaseGate(h, c.sha, waits), say)) continue;
    // its fix is being tested: no longer shown as sent back, but still a fix of a send-back to merge's guard (`fixing`)
    markFixing(h);
    // a standing refusal (STANDING) stays until a round runs it again or it lands
    if (!STANDING.includes(h.waiting?.on)) setWait(h, runsOn());
    ready.push({ ...h, sha: c.sha, msg: c.msg });
  }
  checkCrashed(crashed, say);
  ringStuck();
  if (!ready.length) {
    setLanding({ state: "idle", cards: [], step: undefined });
    const reasons = readHeld().map(h => {
      const code = codesOf(h).join(", "), w = h.waiting;
      if (w?.on === "release") return `${code} ${waitsWords(w.versions)}`;
      return `${code} on ${w?.on === "card" || w?.on === "conflict" ? waitWords(w) : w?.on ?? "?"}`;
    });
    ended("nothing ready", { why: reasons.join("; ") || "the queue is empty" });
    return false;
  }
  // 2. onto main, in a scratch ref
  const main = git("rev-parse", "main");
  let { tip, merged, conflicts } = chain(main, ready);
  // a card that conflicts only with a card before it in the batch (T532 step 1) isn't sent back: main doesn't hold that
  // card yet, so merging main in would change nothing. It stays queued, untouched, behind it: once that card lands it
  // conflicts with main and goes back then; if that card doesn't land, it lands without it
  const deferred = ctx.deferred = [], sent = [];
  for (const x of conflicts) {
    const { card, files, why } = x;
    // stacked on a card sent back for its conflict in this pass (T532 step 2): it carries that card's commits, so it
    // conflicts through them; it waits for that card's fix, not blamed (its member would resolve the base's conflict apart)
    const base = sent.find(a => a.sha !== card.sha && isAncestor(a.sha, card.sha));
    if (base) {
      setWait(card, "card", { card: codesOf(base).join(", ") });
      say(`landing: ${heldName(card)} holds ${heldName(base)}'s commits and conflicts through them: it waits for that card`);
      continue;
    }
    if (!why && !chain(main, [card]).conflicts.length) {
      const before = merged.filter(m => ready.indexOf(m.card) < ready.indexOf(card)).map(m => m.card);
      const behind = before.find(b => chain(main, [b, card]).conflicts.length) ?? null;
      const on = behind ? codesOf(behind).join(", ") : before.flatMap(codesOf).join(", ");
      setWait(card, "card", { card: on });
      deferred.push({ code: codesOf(card).join(", "), behind: on, files });
      say(`landing: ${heldName(card)} conflicts with ${on}${files.length ? ` in ${files.join(", ")}` : ""}, not with main: it stays queued behind ${on}`);
      continue;
    }
    sendBack(card, `it conflicts with main${files.length ? ` in ${files.join(", ")}` : ` (${why})`}: merge main into it (don't rebase: its go stands for a fix built on the approved head)`, card.sha, say);
    sent.push(card);
  }
  const conflicted = sent;
  let batch = merged.map(m => m.card);
  ctx.batch = batch;
  if (!batch.length) {
    ended("sent back", { cards: ready, culprits: conflicted, why: "every ready card conflicts with main" });
    return moreWaiting();
  }
  git("update-ref", "refs/landing/tip", tip);
  const codes = batch.flatMap(codesOf);
  const fp = fingerprint(tip, ignore);
  const started = new Date().toISOString();
  const history = readRounds();
  const about = stepSecs("whole suite", batch.length, history);
  const beginStep = (step, stepAbout = about == null ? null : stepSecs(step, batch.length, history)) =>
    setLanding({ step, stepAt: new Date().toISOString(), stepAbout });
  setLanding({ state: "running", cards: codes, at: started, about, stepAt: started, stepAbout: about, step: "whole suite", cap });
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
        beginStep("rerun");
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
          beginStep("finding which card");
          for (const card of batch) {
            const one = chain(main, [card]);
            if (!one.merged.length) continue;
            const x = run(`landing ${codesOf(card).join(", ")} alone`, filesCmd(failed, scriptsAt(one.tip)), one.tip, `${codesOf(card).join(", ")} alone`);
            if (x.state === "unrun") return unrun(`${codesOf(card).join(", ")}'s own run`, x);
            if (x.state === "red") culprits.push(card);
          }
        }
        const names = failed.length ? `${failed.length} test file${failed.length === 1 ? "" : "s"} failed (${failed.join(", ")})` : `the whole suite failed (exit ${r.code})`;
        // every card fails alone (a one-card batch too): main itself may be what fails (T532 step 3). The failed files
        // (or, with none named, the whole run) on main alone; red, once more (a flake on main carries on)
        const everyFails = batch.length === 1 || (culprits.length > 0 && culprits.length === batch.length);
        let mainPasses = false;
        if (everyFails) {
          const mainCmd = failed.length ? filesCmd(failed, scriptsAt(main)) : cmd;
          for (const step of ["main alone", "main alone again"]) {
            beginStep(step, failed.length ? undefined : about);
            const x = run(`landing ${step}`, mainCmd, main, step);
            if (x.state === "unrun") return unrun(`${step}'s run`, x);
            if (x.state === "green") { mainPasses = true; if (step !== "main alone") say(`landing: main failed ${failedWords(failed)} on its own, then passed: a flake on main; the round goes on`); break; }
          }
          if (!mainPasses) {
            // 4. main is broken (a --direct land, the PC's setup): no card is sent back; the queue pauses on main's code
            ranAgain(batch);
            return pauseOnMain(main, failed, { say, ignore, batch, conflicted, ended, names });
          }
        }
        // every run of the round ran: the unrun count starts over (a rerun that never runs still reaches two in a row)
        ranAgain(batch);
        // a card holding a culprit's commits (stacked on it, T532 step 2) fails through it: it waits for that card
        const onBase = culprits.filter(c => culprits.some(b => b !== c && b.sha !== c.sha && isAncestor(b.sha, c.sha)));
        const blamed = culprits.filter(c => !onBase.includes(c));
        if (blamed.length && (blamed.length < batch.length || batch.length === 1)) {
          for (const c of onBase) {
            const base = blamed.find(b => isAncestor(b.sha, c.sha)) ?? blamed[0];
            setWait(c, "card", { card: codesOf(base).join(", ") });
            say(`landing: ${heldName(c)} holds ${heldName(base)}'s commits and fails through them: it waits for that card`);
          }
          const also = everyFails ? `; main alone passes` : "";
          for (const c of blamed) sendBack(c, `${names} with it on main${also}`, c.sha, say);
          setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed: [], back: blamed.map(c => ({ code: codesOf(c).join(", "), why: `${names}${also}` })) } });
          ended("sent back", { cards: batch, culprits: [...conflicted, ...blamed], why: `${names}${also}` });
          return moreWaiting();
        }
        // every card fails alone and main passes, or no one card fails alone, or no failed files to run each alone: half
        // as many next round
        const half = Math.max(1, Math.ceil(batch.length / 2));
        const how = everyFails ? "every card fails alone and main passes" : failed.length ? "no one card fails alone" : "no failed files named to run each card alone";
        setLanding({ state: "idle", cards: [], step: undefined, cap: half, last: { at: new Date().toISOString(), landed: [], back: [], split: codes, why: `${names}; ${how}` } });
        say(`landing: ${codes.join(", ")} failed together and ${how} (${names}): the next round takes ${half}`);
        ended("split", { cards: batch, culprits: conflicted, why: `${names}; ${how}; the next round takes ${half}` });
        return true;
      }
    }
  }
  // 4. green: main fast-forwards to the tested code, and each card's merge finishes
  ranAgain(batch);
  notePassed(fp, cmd);
  beginStep("landing");
  const res = ff(batch, fp);
  if (!res.ok) {
    // the cards stay queued, waiting on this: the board's line says why (landing-line.mjs reads `waiting` and `why`, T622)
    setLanding({ state: "idle", cards: [], step: undefined, last: { at: new Date().toISOString(), landed: [], back: [], waiting: codes, why: res.why } });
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
      ctx.standing = checkoutRefusal(res.why) ? "checkout" : "landing";
      for (const card of batch) setWait(card, ctx.standing, { rung: true });
    }
    return res.again ?? false;
  }
  const landed = [...(res.landed ?? codes)];
  // only the cards _ff says landed are marked so and counted (T595); any other stays queued as it was
  const done = res.landed ? batch.filter(c => codesOf(c).some(x => landed.includes(x))) : [...batch];
  for (const card of done) setWait(card, "landed");
  const carried = finishCarried(readHeld(), say).landed;
  done.push(...carried);
  for (const code of carried.flatMap(codesOf)) if (!landed.includes(code)) landed.push(code);
  setLanding({ state: "idle", cards: [], step: undefined, cap: CAP, last: { at: new Date().toISOString(), landed, back: [], ...(flake ? { flake } : {}), mins: Math.round((Date.now() - Date.parse(started)) / 60000) } });
  ended(flake ? "landed after a flake" : already ? "already passed" : "landed", { roundAt: started, cards: done, culprits: conflicted, flake, why: already ? `fingerprint ${fp.slice(0, 12)} passed already` : null });
  announceLanding(landed, say, wake, flake);
  return moreWaiting();
}

function announceLanding(landed, say, wake, flake) {
  digest(`landed ${landed.join(", ")} on main${flake ? ` (a flake on the way: ${flake.join(", ")})` : ""}`);
  say(`landing: landed ${landed.join(", ")}`);
  // T664 (D-landwake): a landing that leaves a queued card startable, with a member free, rings the PM once, so the
  // card starts without waiting for its next turn. A failure here never undoes the landing
  try { if (wake(landed)) say("landing: rang the PM: a queued card can start"); }
  catch (e) { say(`landing: couldn't check the queue for a card to start: ${e?.message ?? e}`); }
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
  // a function, so a `$&` or `$'` in the path is never a replacement pattern (T595)
  const at = why?.replace("the main checkout", () => `the main checkout (${PROJECT})`);
  ring(batch[0].id ?? codes[0], !checkoutRefusal(why)
    ? `${names} tested green, but landing failed: ${why}. The cards stay queued and the next round tries again; look at ${STATE}/landing.log before it does.`
    // a guard line that says what to do already ("…, then merge again"): no second advice, and no merge to run (T582)
    : /then merge again$/.test(why)
      ? `${names} tested green but didn't land: ${at.replace(/,? then merge again$/, "")}; no need to merge again: ${queued}`
      : why.startsWith(NOT_MAIN)
        // its "land: " start left off: "didn't land: land: …" said it twice (T595)
        ? `${names} tested green but didn't land: ${at.replace(/^land: /, "")}. Check out main there; ${queued}`
        : `${names} tested green but didn't land: ${at}. Clean or commit the files it names; ${queued}`);
  say(`landing: rang the PM: ${codes.join(", ")} tested green but didn't land`);
}

/** The cards whose merge check crashed this round (T622), [{ h, why }]: each waits on the landing (a
 *  standing wait: no stuck ring), and the PM is rung once per reason (landing.json's `checkCrashed`), so a check-in that
 *  meets the same crash every round doesn't ring every round. A round with no crash (an empty queue too) clears it. */
function checkCrashed(crashed, say) {
  if (!crashed.length) { if (readLanding().checkCrashed) setLanding({ checkCrashed: undefined }); return; }
  for (const { h } of crashed) setWait(h, "landing", { rung: true });
  // the board's line names the crash while the cards wait on it (landing-line.mjs: `waiting` and `why`)
  setLanding({ last: { at: new Date().toISOString(), landed: [], back: [], waiting: crashed.flatMap(x => codesOf(x.h)), why: crashed[0].why } });
  const why = crashed[0].why, names = crashed.map(x => heldName(x.h)).join(", ");
  say(`landing: ${names} stay queued: ${why}`);
  if (readLanding().checkCrashed === why) return;
  setLanding({ checkCrashed: why });
  ring(crashed[0].h.id ?? codesOf(crashed[0].h)[0], `${names} stay in the landing queue, but ${crashed.length > 1 ? "their merge checks" : "its merge check"} didn't run: ${why}. No guard refused ${crashed.length > 1 ? "them" : "it"}, so nothing was dropped; fix what broke the check (see ${STATE}/landing.log) and the next round checks ${crashed.length > 1 ? "them" : "it"} again.`);
}

/** Lands a tested batch (`merge.mjs _ff`, under merge.lock, as `ringmaster merge` runs): { ok, landed } or { ok:
 *  false, why, again, crash? }. `script`: merge.mjs, another only in a test. */
export function fastForward(batch, fp, script = `${here}/merge.mjs`) {
  const r = spawnSync("flock", ["-w", "120", "-E", "75", `${STATE}/merge.lock`, "node", script, "_ff", fp, ...batch.map(c => c.branch)], { cwd: PROJECT, env: { ...process.env, RINGMASTER_PROJECT: PROJECT }, encoding: "utf8", timeout: 900_000 });
  process.stdout.write(r.stdout ?? ""); process.stdout.write(r.stderr ?? "");
  const last = (r.stdout ?? "").trim().split("\n").filter(l => l.startsWith("landed: ")).pop();
  if (r.status === 0) return { ok: true, landed: last ? last.slice(8).split(", ") : undefined };
  if (r.status === 75) return { ok: false, why: "the merge lock was busy for 2 minutes", again: true };
  const f = mergeFailure(r, 900);
  // a crash (T622) keeps the batch queued, rung once (notLanded), as a refusal that stands does
  if (f.crash) return { ok: false, why: `its fast-forward failed: ${f.why}`, crash: true, again: false };
  // main moved to other code: the batch runs again on it
  return { ok: false, why: f.why, again: r.status === 3 };
}

/** The runner: rounds until nothing is ready, one runner per project (landing.lock). `deps`: round's, for the tests. */
export async function land(say = console.log, deps = {}) {
  fs.mkdirSync(STATE, { recursive: true });
  if (runnerLive()) return say("landing: a runner is going already");
  writeJson(LOCK(), { pid: process.pid, at: new Date().toISOString() });
  try {
    // a runner that died mid-round, not yet noticed by the check-in (a go started this one first): logged once (T531)
    reviveLanding();
    for (let i = 0; i < 50; i++) {
      if (await round(say, deps)) continue;
      // the last look at the queue and the lock's removal under held.lock (T532 step 6): a go queuing a card meanwhile
      // either is read here (another round) or finds no runner and starts one (kickLanding, under the same lock)
      // paused (T762): no other round, whatever was queued meanwhile; a resume after the release starts a runner
      // a resume between that round's end and here: its kick found this runner, so this runner goes on
      if (withHeld(() => { if ((unseen() || endedPaused) && !readLanding().paused) return false; release(); return true; })) return;
      endedPaused = false;
    }
  } catch (e) {
    const l = readLanding();
    // a throw inside a round is logged there, with its runs and cap (T595)
    if (!e?.roundLogged) logRound({ started: l.state === "running" ? l.at : new Date().toISOString(), cards: cardsByCodes(l.state === "running" ? l.cards : []), outcome: "runner died", why: `the runner stopped: ${e.message}` });
    setLanding({ state: "idle", cards: [], step: undefined });
    incident(DATA, "harness", `landing queue stopped: ${e.message}`);
    throw e;
  } finally {
    withHeld(release);
  }
}
/** Removes landing.lock when it's this runner's. */
const release = () => { if (readJson(LOCK(), {})?.pid === process.pid) fs.rmSync(LOCK(), { force: true }); };

// ---- ringmaster suite log (T531 step 6) ----

/** The log's lines (bad lines skipped). */
export const readRounds = (file = ROUNDS()) => { try { return fs.readFileSync(file, "utf8").split("\n").flatMap(l => { try { const j = JSON.parse(l); return j && typeof j === "object" ? [j] : []; } catch { return []; } }); } catch { return []; } };
const LANDED = new Set(["landed", "landed after a flake", "already passed"]);
const dayOf = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** The median of sorted `s`: the middle one, or the mean of the two middle ones on an even count (T595). */
const mid = (s) => (!s.length ? null : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
const tenth = (s) => (s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : null);
const one = (n) => Math.round(n * 10) / 10;
/** The minutes a card waited for an earlier version's release (T658's `release` wait lines) between `from` and `to`
 *  (ISO or ms), from the log's `lines` (T659): each release wait runs from its since to the card's next wait line's since
 *  (to `to` when none follows), clipped to from..to. `key`: the card's branch, or one of its codes (a wait line's code
 *  can be several, "T525, T526"). Go to main leaves these minutes out; they stay in `waited.release`. */
export function releaseMins(lines, key, from, to) {
  const a = typeof from === "number" ? from : Date.parse(from), b = typeof to === "number" ? to : Date.parse(to);
  if (!key || !(b > a)) return 0;
  const mine = (w) => w?.kind === "wait" && (w.branch === key || String(w.code ?? "").split(/,\s*/).includes(key));
  const ws = lines.filter(mine).sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
  let ms = 0;
  ws.forEach((w, i) => {
    if (w.on !== "release") return;
    const end = i + 1 < ws.length ? Date.parse(ws[i + 1].since) : b;
    const start = Math.max(Date.parse(w.since), a), stop = Math.min(end, b);
    if (stop > start) ms += stop - start;
  });
  return ms / 60_000;
}
/** The go-to-main median limit, in minutes: the config's `landingGoToMainMins` (the spec's per-project target), else
 *  none. */
export const goToMainMins = (config = CONFIG) => { const v = Number(config?.landingGoToMainMins); return Number.isFinite(v) && v > 0 ? v : null; };
/** Above this many conflicts told per 100 landings, two cards on one file cost more than the wait did (T1038, D-T1035hold). */
const CONFLICTS_MAX = 30;
/** The conflicts members were told of from `from` to `now` (ms), from the metrics `events`, against `landed` cards: main's
 *  (notices.mjs: main moved under a card) and a base's (stack.mjs: the card it is stacked on moved, T1037). */
export function conflictsTold(events, landed, from, now) {
  const mine = events.filter(e => { const t = Date.parse(e.at); return t >= from && t <= now; });
  const main = mine.filter(e => e.kind === "back" && e.notice === "rebase").length, base = mine.filter(e => e.kind === "base-conflict").length;
  const per100 = landed ? Math.round((main + base) / landed * 100) : null;
  return { main, base, landed, per100, over: per100 !== null && per100 > CONFLICTS_MAX };
}
/** The daily numbers from the log's `lines`, over the last `days` local days to `now`. `queued`: the branches in the
 *  queue now (a wait still open counts to now only for these; a card gone with no end line counts nothing open).
 *  Returns { days: [{ day, landed, goToMain: { median, slowestTenth }, wholeRuns, runsPerCard, rounds: { <outcome>: n },
 *  red: { break, flake, unrun }, waited: { <on>: min } }], all: the same over the window, limits: [...], conflicts:
 *  conflictsTold's over the window, from the metrics `events` }. */
export function summary(lines, { days = 7, now = Date.now(), queued = [], goLimit = goToMainMins(), events = [] } = {}) {
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
  const inWin = (iso) => { const t = Date.parse(iso); return t >= from.getTime() && t <= now; };
  const by = new Map();
  const blank = (day) => ({ day, landed: 0, go: [], wholeRuns: 0, rounds: {}, red: { break: 0, flake: 0, unrun: 0 }, waited: {}, sentBackForBreak: 0, tested: new Set() });
  const get = (day) => { if (!by.has(day)) by.set(day, blank(day)); return by.get(day); };
  for (let d = new Date(from); d.getTime() <= now; d.setDate(d.getDate() + 1)) get(dayOf(d.toISOString()));
  const all = blank("all");
  for (const l of lines.filter(x => x.kind === "round" && inWin(x.at))) {
    for (const d of [get(dayOf(l.at)), all]) {
      d.rounds[l.outcome] = (d.rounds[l.outcome] ?? 0) + 1;
      const whole = (l.runs ?? []).filter(r => r.step === "whole suite" && r.verdict !== "unrun");
      d.wholeRuns += whole.length;
      // each card once however many rounds tested it (T595)
      if (whole.length) for (const c of l.cards ?? []) d.tested.add(c.branch ?? c.code);
      if (LANDED.has(l.outcome)) {
        d.landed += (l.cards ?? []).length;
        // less any wait for an earlier version's release (T659): the plan held it, not the queue
        for (const c of l.cards ?? []) if (c.queuedAt) d.go.push((Date.parse(l.at) - Date.parse(c.queuedAt)) / 60_000 - releaseMins(lines, c.branch ?? c.code, c.queuedAt, l.at));
      }
      const red = whole.some(r => r.verdict === "red");
      // a flake is one whether its batch then landed or its fast-forward was refused (T595)
      if (l.outcome === "landed after a flake" || (l.outcome === "tested green but not landed" && l.flake?.length)) d.red.flake++;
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
      if (w.on === "landed" || w.on === "left") return;
      const end = i + 1 < ws.length ? Date.parse(ws[i + 1].since) : queued.includes(branch) ? now : null;
      if (end === null) return;
      // a wait started before the window counts from the window's start (T595), on that day
      const start = Math.max(Date.parse(w.since), from.getTime()), stop = Math.min(end, now);
      if (!(stop > start)) return;
      const mins = (stop - start) / 60_000;
      for (const d of [get(dayOf(new Date(start).toISOString())), all]) d.waited[w.on] = one((d.waited[w.on] ?? 0) + mins);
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
    { what: "cards sent back for a real break (the guessed break rate)", limit: "about 1 in 10 (a guess)", measured: all.tested.size ? `${all.sentBackForBreak} in ${all.tested.size} tested` : "no cards tested", over: false },
  ];
  return { from: dayOf(from.toISOString()), days: [...by.values()].sort((a, b) => a.day.localeCompare(b.day)).map(done), all: total, limits, conflicts: conflictsTold(events, all.landed, from.getTime(), now) };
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
  const c = s.conflicts;
  if (c) out.push(`Conflicts told per 100 landings: ${c.per100 ?? "no cards landed"} (main moved ${c.main}, a card's base moved ${c.base}; ${c.landed} landed)${c.over ? `: above ${CONFLICTS_MAX}: put the holds back` : ""}`);
  return out.join("\n");
}

if (isMain(import.meta.url)) {
  needProject();
  const [cmd] = process.argv.slice(2);
  if (cmd === "_land") await land();
  else if (cmd === "requeue") {
    if (process.env.RINGMASTER_PM !== "1") {
      console.error("Only the PM can requeue a confirmed flake.");
      process.exit(2);
    }
    const [id, flag, why, ...extra] = process.argv.slice(3);
    if (!id || flag !== "--flake" || !why?.trim() || extra.length) {
      console.error('usage: ringmaster suite requeue <ID> --flake "<why>"');
      process.exit(2);
    }
    try { console.log(`landing: ${requeue(id, why.trim())} requeued for the next round on its existing approval`); }
    catch (e) { console.error(`landing: ${e.message}`); process.exit(1); }
  } else if (cmd === "pause" || cmd === "resume") {
    // the designer's word, through the PM: a member's resume would undo it (as requeue, above)
    if (process.env.RINGMASTER_PM !== "1") {
      console.error(`Only the PM can ${cmd} the landing queue.`);
      process.exit(2);
    }
    const why = process.argv.slice(3).join(" ").trim();
    if (cmd === "pause" && !why) { console.error('usage: ringmaster suite pause "<why>"'); process.exit(2); }
    if (cmd === "resume" && why) { console.error("usage: ringmaster suite resume"); process.exit(2); }
    try { cmd === "pause" ? pause(why) : resume(); }
    catch (e) { console.error(`landing: ${e.message}`); process.exit(1); }
  } else if (cmd === "_commitwarn") {
    // never fails the commit: a warning or nothing
    try { const w = commitWarning(process.argv.slice(3)); if (w) console.error(w); } catch {}
  } else if (cmd === "status" || !cmd) {
    console.log(statusText());
  } else if (cmd === "log") {
    const args = process.argv.slice(3), i = args.indexOf("--days"), days = i >= 0 ? Number(args[i + 1]) : 7;
    if (!Number.isInteger(days) || days < 1) { console.error("usage: ringmaster suite log [--days n] [--json]"); process.exit(2); }
    const s = summary(readRounds(), { days, queued: readHeld().map(h => h.branch), goLimit: goToMainMins(), events: readEvents(DATA) });
    console.log(args.includes("--json") ? JSON.stringify(s, null, 2) : logText(s));
  } else { console.error('usage: ringmaster suite status | pause "<why>" | resume | requeue <ID> --flake <why> | log [--days n] [--json]'); process.exit(2); }
}
