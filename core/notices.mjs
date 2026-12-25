// Notices from the harness to members (T65): after a merge into main, each member whose branch now conflicts with it is
// told once, in its inbox, and its own hook (core/member-notes.mjs) shows the notice in its session. A member with no
// conflict hears nothing, a stacked one (T125) included: its base lands by a merge, so main's code is already under it
// (T519). The notice says merge main into the branch, never rebase: the approved commits stay, only the conflict fix is
// new, and the merge's guard (mainMergedIn) lets the go, the review and the look stand across it.
//
// Once means once per conflict (T775): the same branch at the same head, conflicting in the same files, is not told again
// when main moves on. A new conflicted file or a new head that still conflicts is a new conflict.
//
// A notice is an inbox line {at, kind: "answer", back: true, notice: "rebase", text}: an `answer` with `back` is what
// `ringmaster reply --back` writes, so the board reads the card as Building again (core/board/progress.mjs) and hides the
// line from the card, as it does any answer. An idle member's mailbox (mailbox/, T101) puts an answer line in as its next prompt; for one started before it
// the merge names the idle ones for the PM to SendMessage.
//
// Checked again at delivery (T121): a notice names its branch (and, for a stacked one, its base). One the member hasn't
// been shown yet is dropped once it no longer holds: its branch is in main (merged, or gone), or merges cleanly (the
// member merged main in, or main moved past the clash); a stacked one once main is under the branch. Dropping voids the line in
// place (`"kind":"answer"` becomes `"kind":"voided"`, the same length, so no byte moves, the shown count stays right and
// an append racing with it is never lost): the member's hook, its mailbox and the board then read past it. The member's
// hook checks git itself before it shows one (member-notes.mjs); the mailbox can't run git, so every merge and watchdog
// tick drops the stale ones first (dropStale). Each drop is a `rebase-notice-dropped` line in STATE/agents.jsonl.
//
// A notice for a conflict also goes on the metrics events log (T376) as {kind: "back", why: "conflict", notice: "rebase"}.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOARD, DATA, INBOX, NAME, PROJECT, STATE, TASKS, TEAM, WATCH, treeAt } from "./paths.mjs";
import { append } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { treeGit } from "./tree-git.mjs";

const TOLD = () => `${STATE}/rebase-told.json`;
const git = (cwd, ...a) => { try { return execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

/** The members with a worktree on a branch of their own: [{ name, tree, branch, head }]. A row with no `tree` (one older
 *  than T165, which writes it only into the rows it adds) has its worktree looked for where `ringmaster team` makes it,
 *  <team>/<name> (T207). */
export function memberBranches(board = readJson(BOARD, { people: [] }), team = TEAM, root = PROJECT) {
  const out = [];
  for (const p of board.people ?? []) {
    const name = String(p.who).split(" ")[0];
    const tree = treeAt(p.tree) || (team ? `${team}/${name}` : "");
    if (!tree || !fs.existsSync(tree)) continue;
    const read = (...a) => { try { return treeGit(tree, a, root).trim(); } catch { return ""; } };
    const branch = read("branch", "--show-current");
    if (!branch || branch === "main" || branch === "master") continue;
    out.push({ name, tree, branch, head: read("rev-parse", "HEAD") });
  }
  return out;
}

/** The files `branch` conflicts in when merged into `main` (git merge-tree, nothing written to any checkout); [] when it
 *  merges cleanly or is already in main. */
export function conflictFiles(branch, main = "main", root = PROJECT) {
  if (spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", branch, main]).status === 0) return [];
  const r = spawnSync("git", ["-C", root, "merge-tree", "--write-tree", "--name-only", "--no-messages", main, branch], { encoding: "utf8" });
  if (r.status === 129) return oldConflictFiles(branch, main, root); // git before 2.38 has no --write-tree
  if (r.status !== 1) return [];
  return r.stdout.split("\n").slice(1).map(l => l.trim()).filter(Boolean);
}

/** The same for git before 2.38: the old three-way `git merge-tree <base> <main> <branch>`, whose sections ("changed in
 *  both", then base/our/their lines naming the file, then a diff) carry conflict markers where the two sides clash. */
export function oldConflictFiles(branch, main = "main", root = PROJECT) {
  const base = git(root, "merge-base", main, branch);
  if (!base) return [];
  const out = new Set();
  let file = "";
  for (const l of git(root, "merge-tree", base, main, branch).split("\n")) {
    if (/^\S/.test(l) && !/^[@+-]/.test(l)) file = "";
    const m = /^ {2}(?:base|our|their) +\d+ [0-9a-f]+ (.+)$/.exec(l);
    if (m) file = m[1];
    else if (file && l.startsWith("+<<<<<<<")) out.add(file);
  }
  return [...out];
}

/** The branch `branch` is stacked on (T125: `ringmaster team … --base` records it in git config), or "". */
export const baseOf = (branch, root = PROJECT) => git(root, "config", "--get", `branch.${branch}.ringmasterBase`);

/** Whether `ref` is in `main` (false when either is missing). */
export const inMain = (ref, main = "main", root = PROJECT) => spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", ref, main]).status === 0;

/** The base `branch` is stacked on while that base is still a branch with commits not in `main` (T765), else "". */
export function liveBase(branch, main = "main", root = PROJECT) {
  const base = baseOf(branch, root);
  return base && git(root, "rev-parse", "--verify", "-q", `refs/heads/${base}`) && !inMain(base, main, root) ? base : "";
}

/**
 * Whether `to` is `from` with only merges of main on top (T519): approved commits never rewritten, the conflict fix the
 * only new code. Every first-parent commit in from..to is a merge whose first parent is the one before it (the last's
 * `from`) and whose second is in `main`, and its hand-made part (`git show --remerge-diff`: the merge as committed against
 * the one git would make) touches only files that conflicted. Returns { merges: [sha], fix: [files], conflicted: [files] }
 * (fix: the files the hand-made parts touch), or { why } when it isn't: then the move is new work.
 */
export function mainMergedIn(from, to, main = "main", root = PROJECT) {
  const full = r => git(root, "rev-parse", "--verify", "-q", `${r}^{commit}`);
  const a = full(from), b = full(to);
  if (!a || !b) return { why: `${!a ? from : to} isn't a commit here` };
  if (a === b) return { merges: [], fix: [], conflicted: [] };
  if (spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", a, b]).status !== 0) return { why: `${b.slice(0, 10)} doesn't descend from ${a.slice(0, 10)} (rewritten: a rebase or an amend)` };
  const chain = git(root, "rev-list", "--first-parent", "--parents", `${a}..${b}`).split("\n").filter(Boolean).map(l => l.split(" "));
  const merges = [], fix = new Set(), conflicted = new Set();
  let next = b;
  for (const [sha, p1, p2, ...more] of chain) {
    if (sha !== next) return { why: `${a.slice(0, 10)} isn't on ${b.slice(0, 10)}'s first-parent line (rewritten)` };
    if (!p2 || more.length) return { why: `${sha.slice(0, 10)} (${git(root, "log", "-1", "--format=%s", sha).slice(0, 60)}) isn't a merge of ${main}` };
    if (!inMain(p2, main, root)) return { why: `${sha.slice(0, 10)} merges ${p2.slice(0, 10)}, which isn't in ${main}` };
    const redone = redoMerge(sha, p1, p2, root);
    if (!redone) return { why: `git couldn't redo ${sha.slice(0, 10)}` };
    const { clash, hand } = redone;
    const extra = hand.filter(f => !clash.includes(f));
    if (extra.length) return { why: `${sha.slice(0, 10)}'s fix changes ${extra.slice(0, 3).join(", ")}${extra.length > 3 ? ` and ${extra.length - 3} more` : ""}, which didn't conflict` };
    merges.push(sha);
    hand.forEach(f => fix.add(f));
    clash.forEach(f => conflicted.add(f));
    next = p1;
  }
  if (next !== a) return { why: `${a.slice(0, 10)} isn't on ${b.slice(0, 10)}'s first-parent line (rewritten)` };
  return { merges, fix: [...fix], conflicted: [...conflicted] };
}

/** A merge `sha` of `p1` and `p2` redone: { clash: the files that conflict, hand: the files the commit changes from the
 *  merge git makes (git show --remerge-diff) }, or null. Git before 2.38 (no merge-tree --write-tree, nor 2.36's
 *  --remerge-diff) redoes it in a throwaway worktree: the auto-merge, conflict markers and all, against the commit. */
export function redoMerge(sha, p1, p2, root) {
  const r = spawnSync("git", ["-C", root, "-c", "core.quotePath=false", "merge-tree", "--write-tree", "--name-only", "--no-messages", p1, p2], { encoding: "utf8" });
  if (r.status === 0 || r.status === 1) {
    const clash = r.status === 1 ? r.stdout.split("\n").slice(1).map(l => l.trim()).filter(Boolean) : [];
    const d = spawnSync("git", ["-C", root, "-c", "core.quotePath=false", "show", "--remerge-diff", "--format=", "--name-only", sha], { encoding: "utf8" });
    if (d.status !== 0) return null; // unread is refused, never taken as no hand-made change
    return { clash, hand: d.stdout.split("\n").filter(Boolean) };
  }
  if (r.status !== 129) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-remerge-"));
  const at = (...a) => spawnSync("git", ["-C", tmp, "-c", "core.quotePath=false", "-c", "rerere.enabled=false", "-c", "core.hooksPath=/dev/null", "-c", "user.name=ringmaster", "-c", "user.email=ringmaster@localhost", ...a], { encoding: "utf8" });
  try {
    if (spawnSync("git", ["-C", root, "worktree", "add", "-q", "--detach", tmp, p1]).status !== 0) return null;
    const m = at("merge", "-q", "--no-commit", "--no-ff", p2);
    if (m.status !== 0 && m.status !== 1) return null;
    const clash = at("diff", "--name-only", "--diff-filter=U").stdout.split("\n").filter(Boolean);
    at("add", "-A");
    const d = at("diff", "--cached", "--name-only", sha);
    if (d.status !== 0) return null;
    return { clash: [...new Set(clash)], hand: d.stdout.split("\n").filter(Boolean) };
  } finally {
    spawnSync("git", ["-C", root, "worktree", "remove", "--force", tmp]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Whether a member's session is idle (no hook will run until it's woken): the watchdog's state for it. */
export function isIdle(name, watch = readJson(WATCH, {})) {
  const s = watch.people?.[name]?.state;
  return !s || ["idle", "done", "stopped"].includes(s);
}

/** Appends a notice to a member's inbox; `extra` (branch, base) lets delivery check it again (T121). */
export function notify(name, text, kind = "rebase", extra = {}) {
  fs.mkdirSync(INBOX, { recursive: true });
  fs.appendFileSync(`${INBOX}/${name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "answer", back: true, notice: kind, text, ...extra }) + "\n");
}

/** Recheck at delivery too: a card can enter the landing queue after the notice was written.
 *  The queue sends unresolved conflicts back itself (suite.mjs sendBack). A sent-back card needs its member. */
function deferredWhy(branch, main, root) {
  const held = readJson(`${STATE}/held-merges.json`, []);
  if (Array.isArray(held) && held.some(h => h?.branch === branch && !h.back)) return `${branch} is waiting in the landing queue`;
  const base = baseOf(branch, root);
  // Match stackOf: a deleted base no longer holds up the branch.
  if (base && git(root, "rev-parse", "--verify", "-q", `refs/heads/${base}`) && !inMain(base, main, root)) {
    return `${branch} is waiting for ${base} to land`;
  }
  return "";
}

/** Why a rebase notice no longer holds (T121), or "" while it does. A notice naming no branch (written before T121) holds. */
export function staleWhy(line, main = "main", root = PROJECT) {
  if (line?.notice !== "rebase" || !line.branch) return "";
  if (!git(root, "rev-parse", "--verify", "-q", `refs/heads/${line.branch}`)) return `${line.branch} is gone`;
  if (inMain(line.branch, main, root)) return `${line.branch} is in ${main}`;
  const deferred = deferredWhy(line.branch, main, root);
  if (deferred) return deferred;
  if (line.base) return inMain(main, line.branch, root) ? `${main} is under ${line.branch}` : "";
  return conflictFiles(line.branch, main, root).length ? "" : `${line.branch} no longer conflicts with ${main}`;
}

/** Voids inbox line `i` of `file` in place: its `"kind":"answer"` becomes `"kind":"voided"`. False when it isn't one. */
export function voidLine(file, i) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return false; }
  let off = 0;
  for (let k = 0; k < i; k++) { off = buf.indexOf(10, off) + 1; if (!off) return false; }
  const end = buf.indexOf(10, off);
  const line = buf.subarray(off, end < 0 ? buf.length : end);
  const at = line.indexOf('"kind":"answer"');
  if (at < 0) return false;
  const fd = fs.openSync(file, "r+");
  try { fs.writeSync(fd, "voided", off + at + '"kind":"'.length); } finally { fs.closeSync(fd); }
  return true;
}

/** Logs a dropped notice in STATE/agents.jsonl. */
export function logDrop(name, line, why) {
  try { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(`${STATE}/agents.jsonl`, JSON.stringify({ at: new Date().toISOString(), event: "rebase-notice-dropped", name, branch: line.branch, why, notice: line.at }) + "\n"); } catch {}
}

/** Drops (voids and logs) `name`'s unseen rebase notices that no longer hold: those past the member's shown count
 *  (STATE/member-notes/<name>.json). Returns [{ name, branch, why }]. */
export function dropStaleFor(name, main = "main") {
  const file = `${INBOX}/${name}.jsonl`;
  let lines;
  try { lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean); } catch { return []; }
  const from = readJson(`${STATE}/member-notes/${name}.json`, null)?.n ?? 0, out = [];
  for (let i = from; i < lines.length; i++) {
    let l;
    try { l = JSON.parse(lines[i]); } catch { continue; }
    if (l?.kind !== "answer" || l.notice !== "rebase") continue;
    const why = staleWhy(l, main);
    if (why && voidLine(file, i)) { logDrop(name, l, why); out.push({ name, branch: l.branch, why }); }
  }
  return out;
}

/** dropStaleFor for every inbox. */
export function dropStale(main = "main") {
  let files = [];
  try { files = fs.readdirSync(INBOX).filter(f => f.endsWith(".jsonl")); } catch { return []; }
  return files.flatMap(f => dropStaleFor(f.slice(0, -6), main));
}

/** What a member was told (T775): its branch, its head and the files that conflict. Main's head is no part of it. */
const conflictKey = (m, files) => `${m.branch}:${m.head}:${JSON.stringify([...files].sort())}`;

/** Whether `was`, `m`'s rebase-told.json entry, is for this conflict. One written before T775 is
 *  "<main head>:<branch head>", and counts when the branch conflicted in the same files with that main. */
function sameConflict(was, m, files) {
  if (!was) return false;
  const old = /^([0-9a-f]{40,64}):([0-9a-f]{40,64})$/.exec(was);
  return old ? old[2] === m.head && conflictKey(m, conflictFiles(m.head, old[1])) === conflictKey(m, files) : was === conflictKey(m, files);
}

/** Whether the newest rebase notice in `m`'s inbox for its branch was dropped before the member saw it (voided, T121):
 *  the member never heard of the conflict, so it is sent again, but it is still the one round. */
function lastNoticeVoided(m) {
  let lines;
  try { lines = fs.readFileSync(`${INBOX}/${m.name}.jsonl`, "utf8").split("\n"); } catch { return false; }
  for (const raw of lines.reverse()) {
    let l;
    try { l = JSON.parse(raw); } catch { continue; }
    if (l?.notice === "rebase" && l.branch === m.branch) return l.kind === "voided";
  }
  return false;
}

/** Whether main's move from `from` to `to` changed only the board's own files: the data folder and the tasks folder
 *  (T775). False when git can't say, when nothing changed, or when those folders are outside the repo. */
function boardOnly(from, to) {
  const dirs = [DATA, TASKS].map(d => path.relative(PROJECT, d)).filter(d => d && !d.startsWith("..") && !path.isAbsolute(d));
  // --no-renames: a file moved into the board's folder must show the path it left too
  const files = git(PROJECT, "diff", "--name-only", "--no-renames", "-z", from, to).split("\0").filter(Boolean);
  return files.length > 0 && files.every(f => dirs.some(d => f.startsWith(d + "/")));
}

/**
 * After main moved to `main`'s head (`what` names the merge): each member branch that now conflicts gets one notice, once
 * per conflict (conflictKey). Returns [{ name, branch, files, idle, session, text }] for the members told this time.
 * `skip`: a branch not to check (the one just merged).
 */
export function rebaseNotices(what, { skip = "", main = "main" } = {}) {
  const mainHead = git(PROJECT, "rev-parse", main);
  if (!mainHead) return [];
  dropStale(main);
  const told = readJson(TOLD(), {}), watch = readJson(WATCH, {}), out = [];
  let changed = false;
  const then = `fix the conflict in those files only, rerun the touched tests, then report.sh rebased "<ID> merged main in, checks green" (your inbox only: no message to the PM, T85). Never rebase or force-push: your reviewed commits stay as they are, so the review, the look and the go stand (T519).`;
  for (const m of memberBranches()) {
    if (m.branch === skip || deferredWhy(m.branch, main, PROJECT)) continue;
    const files = conflictFiles(m.branch, main);
    if (!files.length) {
      // over: the same files clashing again later is a new conflict
      if (told[m.name]) { delete told[m.name]; changed = true; }
      continue;
    }
    const same = sameConflict(told[m.name], m, files);
    if (same && !lastNoticeVoided(m)) continue;
    const shown = files.slice(0, 6).join(", ") + (files.length > 6 ? ` and ${files.length - 6} more` : "");
    const text = `main moved: ${what}; your branch ${m.branch} conflicts in ${shown}; merge main into your branch (git merge main, no rebase), ${then}`;
    notify(m.name, text, "rebase", { branch: m.branch });
    if (!same) conflictRound(m);
    told[m.name] = conflictKey(m, files);
    changed = true;
    out.push({ ...m, files, idle: isIdle(m.name, watch), session: `${NAME}-${m.name}`, text });
  }
  if (changed) writeJson(TOLD(), told);
  return out;
}

/** A rebase notice for a conflict is a round of the card's work (T376, T375's metric 2): a back-like event with why
 *  conflict on the metrics log, marked `notice` so it isn't taken for the PM's send-back (first pass, the review claim). */
const conflictRound = (m) => append(DATA, { kind: "back", code: branchCodes(m.branch)[0] ?? null, member: m.name, branch: m.branch, why: "conflict", notice: "rebase" });

/** The watchdog's part: when main has moved since its last tick (STATE/main-seen.json), the same notices, unless
 *  the move changed only the board's files (T775). Each tick first drops unseen notices that no longer hold (T121), for
 *  the idle members' mailboxes. */
export function watchMain() {
  const head = git(PROJECT, "rev-parse", "main");
  if (!head) return [];
  dropStale();
  const seen = readJson(`${STATE}/main-seen.json`, {}).head;
  if (seen === head) return [];
  writeJson(`${STATE}/main-seen.json`, { head });
  if (!seen || boardOnly(seen, head)) return [];
  return rebaseNotices(git(PROJECT, "log", "-1", "--format=%s", head).slice(0, 120));
}
