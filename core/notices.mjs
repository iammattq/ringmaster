// Notices from the harness to members (T65): after a merge into main, each member whose branch now conflicts with it is
// told once, in its inbox, and its own hook (core/member-notes.mjs) shows the notice in its session. A member with no
// conflict hears nothing, unless its branch is stacked on another (T125: `ringmaster team … --base`, git config
// branch.<branch>.ringmasterBase): when that base is merged into main, the member is told to rebase onto main, once,
// conflict or not.
//
// A notice is an inbox line {at, kind: "answer", back: true, notice: "rebase", text}: an `answer` with `back` is what
// `ringmaster reply --back` writes, so the board reads the card as Building again (core/board/progress.mjs) and hides the
// line from the card, as it does any answer. An idle member's mailbox (mailbox/, T101) puts an answer line in as its next prompt; for one started before it
// the merge names the idle ones for the PM to SendMessage.
//
// Checked again at delivery (T121): a notice names its branch (and, for a stacked one, its base). One the member hasn't
// been shown yet is dropped once it no longer holds: its branch is in main (merged, or gone), or merges cleanly (the
// member rebased, or main moved past the clash); a stacked one once main is under the branch. Dropping voids the line in
// place (`"kind":"answer"` becomes `"kind":"voided"`, the same length, so no byte moves, the shown count stays right and
// an append racing with it is never lost): the member's hook, its mailbox and the board then read past it. The member's
// hook checks git itself before it shows one (member-notes.mjs); the mailbox can't run git, so every merge and watchdog
// tick drops the stale ones first (dropStale). Each drop is a `rebase-notice-dropped` line in STATE/agents.jsonl.
//
// A notice for a conflict also goes on the metrics events log (T376) as {kind: "back", why: "conflict", notice: "rebase"}.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { BOARD, DATA, INBOX, NAME, PROJECT, STATE, TEAM, WATCH, treeAt } from "./paths.mjs";
import { append } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";

const TOLD = () => `${STATE}/rebase-told.json`;
const git = (cwd, ...a) => { try { return execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

/** The members with a worktree on a branch of their own: [{ name, tree, branch, head }]. A row with no `tree` (one older
 *  than T165, which writes it only into the rows it adds) has its worktree looked for where `ringmaster team` makes it,
 *  <team>/<name> (T207). */
export function memberBranches(board = readJson(BOARD, { people: [] }), team = TEAM) {
  const out = [];
  for (const p of board.people ?? []) {
    const name = String(p.who).split(" ")[0];
    const tree = treeAt(p.tree) || (team ? `${team}/${name}` : "");
    if (!tree || !fs.existsSync(tree)) continue;
    const branch = git(tree, "branch", "--show-current");
    if (!branch || branch === "main" || branch === "master") continue;
    out.push({ name, tree, branch, head: git(tree, "rev-parse", "HEAD") });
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

/** Why a rebase notice no longer holds (T121), or "" while it does. A notice naming no branch (written before T121) holds. */
export function staleWhy(line, main = "main", root = PROJECT) {
  if (line?.notice !== "rebase" || !line.branch) return "";
  if (!git(root, "rev-parse", "--verify", "-q", `refs/heads/${line.branch}`)) return `${line.branch} is gone`;
  if (inMain(line.branch, main, root)) return `${line.branch} is in ${main}`;
  if (line.base) return inMain(main, line.branch, root) ? `${line.branch} is rebased onto ${main}` : "";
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

/**
 * After main moved to `main`'s head (`what` names the merge): each member branch that now conflicts gets one notice, once
 * per (main head, branch head). Returns [{ name, branch, files, idle, session, text }] for the members told this time.
 * `skip`: a branch not to check (the one just merged).
 */
export function rebaseNotices(what, { skip = "", main = "main" } = {}) {
  const mainHead = git(PROJECT, "rev-parse", main);
  if (!mainHead) return [];
  dropStale(main);
  const told = readJson(TOLD(), {}), watch = readJson(WATCH, {}), out = [];
  const then = `rerun your checks, then report.sh rebased "<ID> rebased onto main, checks green" (your inbox only: no message to the PM, T85).`;
  for (const m of memberBranches()) {
    if (m.branch === skip) continue;
    const files = conflictFiles(m.branch, main);
    const shown = files.slice(0, 6).join(", ") + (files.length > 6 ? ` and ${files.length - 6} more` : "");
    // stacked (T125): its base merged and main isn't under the branch yet: told once per base, conflict or not; after
    // that, the branch's conflicts are told as any other's
    const base = baseOf(m.branch);
    if (base && inMain(base, main) && !inMain(main, m.branch) && told[`${m.name}:base`] !== `${m.branch}:${base}`) {
      const key = `${m.branch}:${base}`;
      const text = `your base ${base} merged: rebase onto main (${what}); your branch ${m.branch}${files.length ? ` conflicts in ${shown}` : " was built on it"}; ${then}`;
      notify(m.name, text, "rebase", { branch: m.branch, base });
      if (files.length) conflictRound(m);
      told[`${m.name}:base`] = key;
      told[m.name] = `${mainHead}:${m.head}`;
      out.push({ ...m, files, base, idle: isIdle(m.name, watch), session: `${NAME}-${m.name}`, text });
      continue;
    }
    if (!files.length) continue;
    const key = `${mainHead}:${m.head}`;
    if (told[m.name] === key) continue;
    const text = `main moved: ${what}; your branch ${m.branch} conflicts in ${shown}; rebase onto main, ${then}`;
    notify(m.name, text, "rebase", { branch: m.branch });
    conflictRound(m);
    told[m.name] = key;
    out.push({ ...m, files, idle: isIdle(m.name, watch), session: `${NAME}-${m.name}`, text });
  }
  if (out.length) writeJson(TOLD(), told);
  return out;
}

/** A rebase notice for a conflict is a round of the card's work (T376, T375's metric 2): a back-like event with why
 *  conflict on the metrics log, marked `notice` so it isn't taken for the PM's send-back (first pass, the review claim). */
const conflictRound = (m) => append(DATA, { kind: "back", code: branchCodes(m.branch)[0] ?? null, member: m.name, branch: m.branch, why: "conflict", notice: "rebase" });

/** The watchdog's part: when main has moved since its last tick (STATE/main-seen.json), the same notices. Each tick
 *  first drops unseen notices that no longer hold (T121), for the idle members' mailboxes. */
export function watchMain() {
  const head = git(PROJECT, "rev-parse", "main");
  if (!head) return [];
  dropStale();
  const seen = readJson(`${STATE}/main-seen.json`, {}).head;
  if (seen === head) return [];
  writeJson(`${STATE}/main-seen.json`, { head });
  if (!seen) return [];
  return rebaseNotices(git(PROJECT, "log", "-1", "--format=%s", head).slice(0, 120));
}
