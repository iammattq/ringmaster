#!/usr/bin/env node
// The member pool (MP1): a fixed set of members, eng1…eng<pool>, reused task after task, each task in a new
// conversation. The size is `pool` in the data folder's settings.json (the board's settings popover writes it), else
// `pool` in .ringmaster/config.json, else 4; 1–10.
// Members named for a role (fable, harness, lev…) are outside the pool: the PM opens them by name as before.
//
//   ringmaster team pick                 the lowest free pool member's name, or why none is free (exit 1)
//     [--card <branch> <brief>]          `team auto`'s card (T561): with none free, the reasons become its hold when queued
//   ringmaster team auto <branch> <brief>    pick, then open that member (core/team.sh)
//   ringmaster team prune [--dry]        remove team worktrees outside the pool that are merged and clean
//   node core/pool.mjs rows [--dry]      drop the board's stale people rows (`ringmaster sync` runs it for each project, T121)
//
// Free: no Claude running in its worktree (a finished one is ended here, without --force), no task in hand (no `now`,
// or done reported: D315 keeps the card until the merge), no open question, and a clean worktree. Finished: it reported
// done since its task started, or its Claude has exited, or it has no task on the board and has been idle IDLE_MIN
// minutes (the sweep's rule, core/sessions.mjs), or its slot's Claude is idle on a branch merged into main (T152).
// Pool members work in slot windows that stay open (T103, core/slot.sh): ending a finished member ends its Claude and
// leaves the window, which then reads free. A member registered before slots (one window per task) closes as before.
// A member whose last card can still come back (T132) is kept too: the card is in review (done reported, not merged or
// closed), or a decide or look about it is open on the queue. It is picked only when no other member is free, and pick
// says so (`only`).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ANSWERS, BOARD, CONFIG, DATA, INBOX, NAME, NEXT, PROJECT, QUEUE, SCRATCH, STATE, TAKEN, TEAM, needProject, treeAt } from "./paths.mjs";
import { QueueBusy, isMain, openItems, readJson, withQueueLock, writeJson } from "./queue-lib.mjs";
import { askOf, latestLine } from "./board/asks.mjs";
import { branchCodes, itemCodes } from "./board/origins.mjs";
import { writeBoardFile } from "./status.mjs";
import { isTree, treeGit } from "./tree-git.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { finishedCodes, runningCards } from "./tiers.mjs";
import { IDLE_MIN, START_GRACE_MS, boardNow, busy, busyDirs, close, entries, liveSessions, mergedIdle, probe, reportedDone } from "./sessions.mjs";

export const POOL_DEFAULT = 4, POOL_MIN = 1, POOL_MAX = 10;

/**
 * Where the pool's size comes from: the data folder's settings.json `pool` (the board writes it, git-ignored board
 * state), else the project config's `pool`, else nothing (4). `data` and `config` are a project's (projectPaths).
 */
export function poolSource(data = DATA, config = CONFIG) {
  const set = readJson(`${data}/settings.json`, {});
  const v = set && typeof set === "object" && set.pool !== undefined && set.pool !== null ? set.pool : config?.pool;
  return { pool: v };
}
/** The pool's size from a source ({ pool }): clamped to 1–10 (with a warning), 4 when left out. */
export function poolSize(config = poolSource(), warn = (m) => console.error(m)) {
  const v = config?.pool;
  if (v === undefined || v === null) return POOL_DEFAULT;
  const n = Number(v);
  if (!Number.isFinite(n)) { warn(`ringmaster: pool ${JSON.stringify(v)} isn't a number: using ${POOL_DEFAULT}`); return POOL_DEFAULT; }
  const c = Math.min(POOL_MAX, Math.max(POOL_MIN, Math.round(n)));
  if (c !== n) warn(`ringmaster: pool ${JSON.stringify(v)} is outside ${POOL_MIN}–${POOL_MAX}: using ${c}`);
  return c;
}
/** The pool members' names, in order: eng1…eng<n>. */
export const poolNames = (n = poolSize()) => Array.from({ length: n }, (_, i) => `eng${i + 1}`);
/** A pool member's name (any size up to the max): eng1…eng10. */
export const isPoolName = (name, n = poolSize(poolSource(), () => {})) => poolNames(n).includes(name);

const git = (tree, ...a) => treeGit(tree, a);
/** Uncommitted files in a worktree, untracked included; 0 when it doesn't exist or isn't one of the project's. */
export function dirtyCount(tree) {
  if (!fs.existsSync(tree)) return 0;
  try { return git(tree, "status", "--porcelain").split("\n").filter(Boolean).length; } catch { return 0; }
}

/** Ignored files a new task keeps in a reused worktree: installed packages, local env files, Claude's local settings,
 *  and the config's `keepIgnored` (names or globs, matched against each part of a path). */
export const KEEP_IGNORED = ["node_modules", ".env*", ".claude"];
const glob = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
/**
 * Removes the last task's ignored build output and caches from a worktree (`git clean -X`, minus what is kept), only
 * when it has no uncommitted work, tracked or untracked. Returns the paths removed, or null when it was left alone.
 */
export function cleanIgnored(tree, keep = [...KEEP_IGNORED, ...(CONFIG.keepIgnored ?? [])]) {
  if (!fs.existsSync(tree) || dirtyCount(tree)) return null;
  let listed;
  try { listed = git(tree, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z").split("\0").filter(Boolean); } catch { return null; }
  const kept = keep.map(glob);
  const gone = listed.filter(p => !p.replace(/\/$/, "").split("/").some(part => kept.some(r => r.test(part))));
  for (const p of gone) fs.rmSync(path.join(tree, p), { recursive: true, force: true });
  return gone;
}

/** What a member's fresh open keeps in its scratch folder: the context handoff (core/member-cap.mjs). */
export const KEEP_SCRATCH = ["context-handoff.md"];
/**
 * Empties a pool member's scratch folder (SCRATCH/<name>, MEMBER.md "Scratch") of the last task's files, on a fresh
 * open (T220): each task is a new conversation, so nothing there is read again. Kept: KEEP_SCRATCH, and anything a
 * running process is in. Left alone entirely while a Claude is live in the member's worktree or a process works in
 * the folder itself. Returns the names
 * removed, or null when it was left alone (or failed: a tidy-up never throws).
 */
export function cleanScratch(name) {
  try {
    const d = `${SCRATCH}/${name}`;
    if (!isPoolName(name) || !fs.existsSync(d)) return [];
    const tree = path.join(TEAM, name);
    if (liveSessions().some(s => s.cwd === tree || String(s.cwd).startsWith(tree + "/"))) return null;
    const inUse = busyDirs();
    if (inUse.includes(d)) return null;
    const gone = [];
    for (const f of fs.readdirSync(d)) {
      const p = `${d}/${f}`;
      if (KEEP_SCRATCH.includes(f) || inUse.some(x => x === p || x.startsWith(p + "/"))) continue;
      try { fs.rmSync(p, { recursive: true, force: true }); gone.push(f); } catch {}
    }
    return gone;
  } catch { return null; } // a tidy-up never blocks a task
}

const inboxLines = (name) => {
  let lines = [];
  try { lines = fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n").filter(Boolean); } catch {}
  return lines;
};
/** The member's latest inbox line, whoever wrote it, {} if none. */
export function lastLine(name) {
  try { return JSON.parse(inboxLines(name).at(-1) ?? "{}"); } catch { return {}; }
}
/** A line that says nothing about where the member's task stands (T166): the PM's plain answer (ringmaster reply) and
 *  the harness's notes under its card ("harness: …", core/sessions.mjs). A send-back or the rebase notice (an answer
 *  with back) puts the card back to Building, and a fresh open's "<ID> started" or a slot's "resumed in its slot" starts
 *  work: those count. */
const besideTheTask = (l) => (l.kind === "answer" && !l.back) || (l.kind === "progress" && /^harness: /.test(l.text ?? ""));
/** The kind ("done", "progress"…) of the member's own last report, past the lines besideTheTask skips; "" if none. A
 *  kind of done means the task in hand is finished. The watchdog reads it too. */
export function lastKind(name) {
  for (const raw of inboxLines(name).reverse()) {
    let l;
    try { l = JSON.parse(raw); } catch { continue; }
    if (!besideTheTask(l)) return l.kind ?? "";
  }
  return "";
}
/** The member's own last report finishes the task in hand: done, or rebased after the harness's rebase notice (T85;
 *  the board and checkin read it the same way). The watchdog reads it too. */
export const isFinished = (name) => reportedDone(name);

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The branch a member's question or blocker was filed on (T561): the line's own (an agy member's report carries it),
 *  else the branch its worktree (<team>/<name>) is on now; "" when neither (main, detached, no worktree). */
export function askBranch(name, line, team = TEAM) {
  if (line?.branch) return String(line.branch);
  if (!team) return "";
  try { const b = git(`${team}/${name}`, "branch", "--show-current").trim(); return b === "main" || b === "master" ? "" : b; } catch { return ""; }
}
const reEscape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The merge on main's first-parent line that brought `branch` in (T561), { sha, at } (ms), or null: a merge commit whose
 * second parent is the branch's tip and whose subject names the branch ("Merge <branch>…", its last path segment, or
 * git's "Merge branch '<branch>'"). The subject check keeps a stacked branch with no commits yet (its tip is its
 * base's, the base's merge's second parent) and a fresh branch (a main commit) from reading as merged. Looks back 500
 * merges. A fast-forward (a merge by hand) is found by ffMerge.
 */
export function branchMerge(branch, root = PROJECT) {
  if (!branch) return null;
  const run = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let tip;
  try { tip = run("rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`).trim(); } catch { return null; }
  const names = [branch, branch.split("/").pop()].map(reEscape).join("|");
  const named = new RegExp(String.raw`^Merge (?:branch '(?:${names})'|(?:${names})(?=[:\s]|$))`);
  let log = "";
  try { log = run("log", "--first-parent", "--merges", "-n", "500", "--format=%H%x09%P%x09%ct%x09%s", "main"); } catch { return null; }
  for (const l of log.split("\n")) {
    const [sha, parents = "", ct, subject = ""] = l.split("\t");
    if (parents.split(" ")[1] === tip && named.test(subject)) return { sha, at: Number(ct) * 1000 };
  }
  return ffMerge(branch, tip, run);
}
/**
 * A fast-forward merge of `branch` (T597), { sha, at } or null: its tip is on main's first-parent line (the last 500
 * commits) and its own work moved it once (its reflog has a commit, cherry-pick or merge commit). A fresh
 * branch, a stacked one with no commits yet, or one only ever fast-forwarded to main sits on a main commit too, but
 * doesn't read as merged. No reflog (a branch made by update-ref): not merged. `at` is the tip's commit time.
 */
function ffMerge(branch, tip, run) {
  let line = "", moves = [];
  try { line = run("rev-list", "--first-parent", "-n", "500", "main"); } catch { return null; }
  if (!line.split("\n").includes(tip)) return null;
  try { moves = run("reflog", "show", "--format=%gs", `refs/heads/${branch}`, "--").split("\n").filter(Boolean); } catch { return null; }
  // its own work moved it once (a commit, cherry-pick or merge commit; not a rebase, which a stacked branch with no
  // commits writes when rebased onto main): a branch only ever made or fast-forwarded
  // to main has none, and sits on main's line unmerged
  // since it was last made or reset (newest first): a branch reset onto main keeps its old commit lines below that
  const since = moves.findIndex(m => /^branch: (Created from|Reset to) |^reset: /.test(m));
  if (!moves.slice(0, since < 0 ? undefined : since).some(m => /^(commit|cherry-pick)|^merge .*: Merge made/.test(m))) return null;
  let ct = "";
  try { ct = run("log", "-1", "--format=%ct", tip).trim(); } catch {}
  return { sha: tip, at: Number(ct) * 1000 || 0 };
}
/** Whether `branch` was merged into main (T561): branchMerge found its merge. */
export const mergedBranch = (branch, root = PROJECT) => !!branchMerge(branch, root);
/** An open decide or look on the queue about `branch` (its branch, or one of its codes), or undefined: a member whose
 *  branch something on the queue still names is waiting on the designer, not idle after its card (T561, checkin). */
export function queueAbout(branch, { queue = readJson(QUEUE, {}), answers = readJson(ANSWERS, {}) } = {}) {
  const codes = new Set(branchCodes(branch));
  return openItems(queue ?? {}, answers ?? {}).filter(x => x.kind === "Decide" || x.kind === "Look")
    .find(x => x.branch === branch || itemCodes(x).some(c => codes.has(c))
      || [...codes].some(c => new RegExp(String.raw`(^|[^A-Za-z0-9])${c}(?![0-9])`).test([x.id, x.title, x.q, x.what, x.blocks].filter(Boolean).join(" "))));
}
/**
 * Why a member's open blocker (`line`, its latest) is stale, or "" (T561): it was filed on a branch merged into main
 * (`merged`, mergedBranch by default). A question is never stale: it is the designer's to answer (amber on the board
 * once 15 minutes old), whether or not anything on the queue names it.
 */
export function staleAsk(name, line, { merged = mergedBranch, team = TEAM } = {}) {
  if (line?.kind !== "blocked") return "";
  const branch = askBranch(name, line, team);
  if (!branch || !merged(branch)) return "";
  return `its blocker was filed on ${branch}, merged into main`;
}
/**
 * Closes every member's open blocker filed on a branch `match` accepts (T561: `ringmaster merge`, the merged branch;
 * `ringmaster next close`, a branch carrying the closed card's code): an `answer` line in its inbox saying `why`, which
 * reads as answered on the board and in the pool. An open question on such a branch is never closed (the designer's to
 * answer): it is listed in `open` for the caller to say. Returns { closed, open }, each [{ name, kind, branch }]. Never
 * throws.
 */
export function closeAsks(match, why, { inbox = INBOX, team = TEAM } = {}) {
  const closed = [], open = [];
  let files = [];
  try { files = fs.readdirSync(inbox).filter(f => f.endsWith(".jsonl")); } catch { return { closed, open }; }
  for (const f of files) {
    try {
      const name = f.slice(0, -".jsonl".length);
      const lines = fs.readFileSync(`${inbox}/${f}`, "utf8").trim().split("\n").slice(-20).map(l => { try { return JSON.parse(l); } catch { return null; } });
      const l = latestLine(lines);
      if (l?.kind !== "blocked" && l?.kind !== "question") continue;
      const branch = askBranch(name, l, team);
      if (!branch || !match(branch)) continue;
      if (l.kind === "question") { open.push({ name, kind: "question", branch }); continue; }
      fs.appendFileSync(`${inbox}/${f}`, JSON.stringify({ at: new Date().toISOString(), kind: "answer", by: "harness", branch, text: `harness: ${why}, so this blocker is closed: nothing to answer.` }) + "\n");
      closed.push({ name, kind: "blocker", branch });
    } catch {}
  }
  return { closed, open };
}
/** whyNotFree's reasons in plain words for a card's hold line (T561): no commands to run, quoted excerpts, paths or
 *  card codes (a code in a hold's reason reads to the PM guard as a card it waits for, T142). */
export const plainWhy = (w, name = "") => String(w)
  .replace(new RegExp("^" + IN_REVIEW + ".*$"), "its last card can still come back to it")
  // a quoted excerpt first, whole, whatever it holds ("(", ": ringmaster", T597)
  .replace(/ \(".*"\)/g, "")
  // close()'s refusal (T597): "<name> is …", its "(--force …)" and its paths
  .replace(name ? new RegExp(`^${reEscape(name)} (?=is |isn't )`) : /^$/, "its window ")
  .replace(/: (CONTINUE=1 )?ringmaster \S.*$/, "").replace(/ \([^)]*\)/g, "").replace(/ \([^)]*$/, "")
  .replace(/ in \/[^\s:;,]+/g, "")
  .replace(/ is unanswered$/, " is open").trim();
/**
 * `team auto`'s card (T561): the queued card its branch's code or its brief's file name names. With no member free, the
 * per-member reasons (plainWhy) become its hold, unless the PM's own hold is on it; when a member is free, a hold this
 * wrote earlier is lifted. A taken card (off the queue) has no hold: its reasons are only printed. Returns
 * { id, held?, cleared?, taken? } or null when the card isn't found on the queue or among the taken. Throws QueueBusy,
 * with nothing written, when the queue's lock can't be had (T896).
 */
export const poolHold = (branch, brief, why, opts = {}) => withQueueLock(path.dirname(opts.next ?? NEXT), () => setPoolHold(branch, brief, why, opts));
function setPoolHold(branch, brief, why, { next = NEXT, taken = readJson(TAKEN, []), size = poolSize(poolSource(), () => {}) } = {}) {
  const fromBrief = /^([A-Z]{1,4}\d+[a-z]?)\b/.exec(path.basename(String(brief ?? "")))?.[1];
  const codes = [...branchCodes(branch), ...(fromBrief ? [fromBrief] : [])];
  const list = readJson(next, []);
  const item = Array.isArray(list) ? list.find(x => x?.id && codes.includes(x.id)) : null;
  const reason = why ? `no free member to start it (pool of ${size}): ${why.map(([name, w]) => `${name}: ${plainWhy(w, name)}`).join("; ")}` : "";
  if (!item) {
    // a taken card (T597, a project's case: next take, then team auto) has no hold line: its reasons go on its thread
    const t = (Array.isArray(taken) ? taken : []).find(x => codes.includes(x?.id) && !x.closed && !x.finished);
    return t ? { id: t.id, taken: true, ...(reason ? { reason } : {}) } : null;
  }
  if (!why) {
    if (!item.hold?.pool) return { id: item.id };
    delete item.hold;
    writeJson(next, list);
    return { id: item.id, cleared: true };
  }
  if (item.hold && !item.hold.pool) return { id: item.id, kept: item.hold.reason };
  item.hold = { reason, at: item.hold?.reason === reason ? item.hold.at : new Date().toISOString(), pool: true };
  writeJson(next, list);
  return { id: item.id, held: reason };
}

/** The start of whyNotFree's answer for a member kept only because its last card can still come back (T132). */
export const IN_REVIEW = "its last card can come back: ";
/**
 * Why a member's last card can still come back to it (T132), or "": a card it carries (its board `now`'s leading codes,
 * its worktree's branch's) has a decide or look open on the queue, or is in review: done reported, and the card still
 * running (taken, not closed, not finished on main or the board).
 */
export function reviewWhy(name, { board = readJson(BOARD, { people: [] }), queue = readJson(QUEUE, {}), taken = readJson(TAKEN, []) } = {}) {
  let branch = "";
  try { branch = git(`${TEAM}/${name}`, "branch", "--show-current").trim(); } catch {}
  const codes = new Set([...leadingCodes(boardNow(board, name) ?? ""), ...(branch && branch !== "main" ? branchCodes(branch) : [])]);
  if (!codes.size) return "";
  const open = [...(queue?.decide ?? []).map(x => ["decide", x]), ...(queue?.look ?? []).map(x => ["look", x])]
    .find(([, x]) => (branch && x.branch === branch) || itemCodes(x).some(c => codes.has(c)));
  if (open) return `${IN_REVIEW}${open[1].id} (a ${open[0]}) is open on the queue`;
  if (!isFinished(name)) return "";
  // still reads the board's done lines as finishing (left as it was by T131, which moved the holds off them)
  const finished = new Set([...finishedCodes(taken), ...(board.done ?? []).flatMap(finalCodes)]);
  const running = runningCards(taken, finished).find(t => codes.has(t.id));
  return running ? `${IN_REVIEW}${running.id} is in review (done, not merged)` : "";
}

/**
 * Why a pool member can't take a new task now, or "" when it is free. A finished member's open window is closed on the
 * way (without --force: close() refuses one with uncommitted work), so the caller can open it again at once.
 */
export function whyNotFree(name, { now = Date.now(), board = readJson(BOARD, { people: [] }), dry = false, review = true } = {}) {
  const tree = `${TEAM}/${name}`;
  const task = boardNow(board, name);
  for (const e of entries().filter(x => x.name === name)) {
    const s = probe(e);
    if (!s.unit) continue; // a stale entry: close() drops it below
    // an idle Claude whose branch is in main is finished too (T152), done reported or not
    const done = isFinished(name) || !!mergedIdle(e, s);
    const where = e.slot ? "Claude running" : "window open";
    if (e.slot && s.pending) return "its slot is starting a task";
    if (!e.slot && !s.claude && now - e.started < START_GRACE_MS) return "its window is starting";
    if (s.claude) {
      const b = busy(s);
      if (b) return `${b}${task ? ` (${task})` : ""}`;
      const idle = Math.round((now - s.since) / 60000);
      if (!done && task) return `has a task (${task}), ${where}, idle ${idle} min`;
      if (!done && idle < IDLE_MIN) return `${where}, idle ${idle} min, no done reported`;
    }
    if (s.dirty) return `finished, but ${plural(s.dirty, "uncommitted file")} in ${tree}`;
  }
  const live = liveSessions().filter(s => path.resolve(s.cwd) === path.resolve(tree));
  if (live.length) return `a Claude session the registry didn't start is running in its worktree (${live.map(s => s.name ?? s.pid).join(", ")})`;
  // a window the registry can't see (a terminal other than ghostty, on a machine with systemd-run: core/open-window)
  // shows up once its Claude starts; until then, the fresh open's "<ID> started" line says it is on its way
  const l = lastLine(name);
  const slotted = entries().some(x => x.name === name && x.slot && probe(x).unit);
  if (!slotted && / started$/.test(l.text ?? "") && now - Date.parse(l.at) < START_GRACE_MS) return "its window is starting";
  // an unanswered question or blocker belongs to the task in hand: the PM's reply (ringmaster reply) must reach it
  // one filed on a branch since merged into main (T561) is stale: it doesn't hold the member
  if ((l.kind === "question" || l.kind === "blocked") && !staleAsk(name, l)) return `its ${l.kind === "blocked" ? "blocker" : "question"} is unanswered ("${String(l.text).slice(0, 60)}"): ringmaster reply ${name} first`;
  if (task && !isFinished(name)) return `has a task on the board (${task}) and no window: CONTINUE=1 ringmaster team ${name} <branch> - resumes it`;
  // another repo in the member's place (T973): nothing here can say what's uncommitted in it, so it isn't taken as free
  if (fs.existsSync(tree + "/.git") && !isTree(tree)) return `${tree} is a repo of its own, not a worktree of this project`;
  const d = dirtyCount(tree);
  if (d) return `${plural(d, "uncommitted file")} in ${tree}`;
  if (review) { const r = reviewWhy(name, { board }); if (r) return r; }
  // free: close its finished window, if it still has one (a slot's: end its Claude, if one still runs)
  if (!dry && entries().some(x => x.name === name && (!x.slot || probe(x).claude))) {
    const c = close(name, { why: "finished; picked for a new task (pool)" });
    if (!c.ok) return c.msg;
  }
  return "";
}

/** The lowest free pool member: { name, why, only? } (name null when none is free; why lists each busy member and
 *  why). When the only members left are kept because their last card can come back (T132), the lowest of them is
 *  picked and `only` says so. */
export function pick({ now = Date.now(), dry = false, size = poolSize() } = {}) {
  const board = readJson(BOARD, { people: [] });
  const why = [], soft = [], reasons = [];
  for (const name of poolNames(size)) {
    const w = whyNotFree(name, { now, board, dry });
    if (!w) return { name, why, reasons };
    if (w.startsWith(IN_REVIEW)) soft.push([name, w]);
    why.push(`${name}: ${w}`);
    reasons.push([name, w]);
  }
  for (const [name, w] of soft) {
    if (!whyNotFree(name, { now, board, dry, review: false }))
      return { name, why, reasons, only: `picked ${name} though ${w.slice(IN_REVIEW.length)}: no other member is free` };
  }
  return { name: null, why, reasons };
}

/**
 * The team worktrees `prune` removes: [{ name, tree, branch }] to remove, and [{ name, why }] kept. Only a worktree in
 * the team folder, outside the pool, not kept (config `keep`, or a `roles` name), with no registry entry, no Claude session and no
 * task on the board, whose branch (or detached commit) is merged into main and whose `git status` is empty (untracked
 * files included) goes. Branches are never deleted.
 */
export function prunePlan({ size = poolSize(), board = readJson(BOARD, { people: [] }) } = {}) {
  const remove = [], kept = [];
  if (!TEAM || !fs.existsSync(TEAM)) return { remove, kept };
  const pool = new Set(poolNames(size));
  // members prune never removes: the config's `keep` (names outside the pool) and its `roles` map's names
  const keep = new Set([...(Array.isArray(CONFIG.keep) ? CONFIG.keep : []), ...Object.keys(CONFIG.roles ?? {})].filter(x => typeof x === "string" && x !== "*"));
  const registered = new Set(entries().map(e => path.resolve(e.tree)));
  const live = liveSessions().map(s => path.resolve(s.cwd));
  // the project's own worktrees, by path: a folder in the team folder that isn't one is left alone
  const trees = new Map();
  let cur = null;
  for (const l of git(PROJECT, "worktree", "list", "--porcelain").split("\n")) {
    if (l.startsWith("worktree ")) { cur = { path: path.resolve(l.slice(9)), branch: "", head: "" }; trees.set(cur.path, cur); }
    else if (cur && l.startsWith("HEAD ")) cur.head = l.slice(5);
    else if (cur && l.startsWith("branch ")) cur.branch = l.slice(7).replace(/^refs\/heads\//, "");
  }
  for (const name of fs.readdirSync(TEAM).sort()) {
    const tree = path.resolve(TEAM, name);
    try { if (!fs.statSync(tree).isDirectory()) continue; } catch { continue; }
    const why = (w) => kept.push({ name, why: w });
    if (pool.has(name)) { why("in the pool"); continue; }
    if (keep.has(name)) { why("kept (config keep or roles)"); continue; }
    const wt = trees.get(tree);
    if (!wt) { why("not a worktree of this project"); continue; }
    if (registered.has(tree)) { why("has a window in the registry"); continue; }
    if (live.some(c => c === tree || c.startsWith(tree + "/"))) { why("a Claude session is running in it"); continue; }
    const task = boardNow(board, name);
    if (task) { why(`has a task on the board (${task})`); continue; }
    let status;
    try { status = git(tree, "status", "--porcelain").split("\n").filter(Boolean).length; } catch { why("git status failed"); continue; }
    if (status) { why(`${plural(status, "uncommitted file")}`); continue; }
    const ref = wt.branch || wt.head;
    let merged = false;
    try { execFileSync("git", ["-C", PROJECT, "merge-base", "--is-ancestor", ref, "main"], { stdio: "ignore" }); merged = true; } catch {}
    if (!merged) { why(`${wt.branch || "its commit " + wt.head.slice(0, 8)} isn't merged into main`); continue; }
    remove.push({ name, tree, branch: wt.branch || "(detached " + wt.head.slice(0, 8) + ")" });
  }
  return { remove, kept };
}

/** Removes what prunePlan names (`git worktree remove`, never --force; never a branch), logging each. */
export function prune({ dry = false } = {}) {
  const plan = prunePlan();
  const gone = [], failed = [];
  for (const r of plan.remove) {
    if (dry) continue;
    try {
      execFileSync("git", ["-C", PROJECT, "worktree", "remove", r.tree], { stdio: ["ignore", "ignore", "pipe"] });
      gone.push(r);
      fs.mkdirSync(STATE, { recursive: true });
      fs.appendFileSync(STATE + "/agents.jsonl", JSON.stringify({ at: new Date().toISOString(), event: "worktree-prune", name: r.name, tree: r.tree, branch: r.branch }) + "\n");
    } catch (e) { failed.push({ ...r, why: String(e.stderr ?? e.message).trim() }); }
  }
  return { ...plan, gone, failed };
}

/**
 * The board's people rows `ringmaster sync` drops (T121): a pool name past the pool's size (eng<n>) with no `now`, no
 * queued work, no Claude session running in its worktree (its row's tree, else <team>/<name>) and no question or
 * blocker open in its inbox. The PM's row, the pool's and every role name's (harness, lev, fable, config keep and
 * roles) are always kept (D-T121back). Returns
 * { drop: [{ name, why }], keep: [{ name, why }] }.
 */
export function staleRows({ size = poolSize(poolSource(), () => {}), board = readJson(BOARD, { people: [] }), live = liveSessions().map(s => path.resolve(s.cwd)), now = Date.now() } = {}) {
  const pool = new Set(poolNames(size)), drop = [], keep = [];
  const kept = new Set([...(Array.isArray(CONFIG.keep) ? CONFIG.keep : []), ...Object.keys(CONFIG.roles ?? {})]);
  const askIn = (name) => {
    try { return askOf(latestLine(fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").trim().split("\n").slice(-20).map(l => { try { return JSON.parse(l); } catch { return null; } })), now); } catch { return null; }
  };
  for (const p of board.people ?? []) {
    const name = String(p.who ?? "").split(" ")[0];
    const why = (list, w) => list.push({ name, why: w });
    if (name === "PM") { why(keep, "the PM"); continue; }
    if (pool.has(name)) { why(keep, "in the pool"); continue; }
    // a role-named member's row is never dropped (D-T121back): personOf/setNow need it when the member comes back
    if (!/^eng\d+$/.test(name) || kept.has(name)) { why(keep, "a role name"); continue; }
    if (p.now) { why(keep, `has a task (${p.now})`); continue; }
    if (Array.isArray(p.next) ? p.next.length : p.next) { why(keep, "has queued work"); continue; }
    const tree = p.tree ? path.resolve(treeAt(p.tree)) : TEAM ? path.resolve(TEAM, name) : "";
    if (tree && live.some(c => c === tree || c.startsWith(tree + "/"))) { why(keep, "a Claude session is running in its worktree"); continue; }
    const ask = askIn(name);
    if (ask) { why(keep, `its ${ask === "blocked" ? "blocker" : "question"} is open`); continue; }
    why(drop, `outside the pool (${size}): no task, no queued work, no session, nothing open`);
  }
  return { drop, keep };
}

/** Drops staleRows' rows from the board, each logged as `row-dropped` in STATE/agents.jsonl; `dry` writes nothing. */
export function dropRows({ dry = false } = {}) {
  const board = readJson(BOARD, null);
  if (!board?.people) return { drop: [], keep: [] };
  const r = staleRows({ board });
  if (dry || !r.drop.length) return r;
  const gone = new Set(r.drop.map(x => x.name));
  board.people = board.people.filter(p => !gone.has(String(p.who ?? "").split(" ")[0]));
  writeBoardFile(board);
  fs.mkdirSync(STATE, { recursive: true });
  const at = new Date().toISOString();
  fs.appendFileSync(STATE + "/agents.jsonl", r.drop.map(x => JSON.stringify({ at, event: "row-dropped", name: x.name, why: x.why })).join("\n") + "\n");
  return r;
}

/** Puts a taken card's no-free-member reasons on its thread (T597), unless its newest harness line there says the same.
 *  Returns the words for team auto's refusal. */
async function takenSay(h) {
  if (!h.reason) return "";
  const { say, thread } = await import("./card-chat.mjs");
  const { projectPaths } = await import("./paths.mjs");
  const p = projectPaths(PROJECT), text = `harness: team auto couldn't start ${h.id}: ${h.reason}`;
  const last = [...thread(p, h.id)].reverse().find(l => l?.from === "pm" && String(l.text ?? "").startsWith("harness: team auto"));
  if (last?.text === text) return ": its thread has these reasons already";
  const error = say(p, h.id, text);
  return error ? `, and they couldn't go on its thread (${error})` : ": these reasons are on its thread";
}

if (isMain(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2);
  needProject();
  if (cmd === "pick") {
    const size = poolSize(), dry = a.includes("--dry");
    // `team auto` names its card (T561): --card <branch> <brief>
    const ci = a.indexOf("--card"), card = ci >= 0 ? { branch: a[ci + 1], brief: a[ci + 2] } : null;
    const r = pick({ size, dry });
    let h = null;
    // a busy queue (T896) never costs the start its member: the card's hold stays as it was, said
    try { if (card && !dry) h = poolHold(card.branch, card.brief, r.name ? null : r.reasons, { size }); }
    catch (e) {
      if (!(e instanceof QueueBusy)) throw e;
      h = { busy: true };
      console.error(`The queue is busy: ${card.branch}'s card keeps its hold as it was${r.name ? ` (ringmaster next unhold <id> lifts it)` : ""}.`);
    }
    if (!r.name) {
      // T597: a card found neither queued nor taken (its branch's codes and brief name no card) is said too, so the
      // reasons aren't silently on no card
      const said = !h ? (card ? `\n${card.branch} names no queued or taken card, so these reasons are on no card's hold.` : "") : h.held ? `\n${h.id} is held with these reasons (the board shows them on its card).` : h.kept ? `\n${h.id} keeps its hold ("${h.kept}").` : h.taken ? `\n${h.id} is taken (off the queue), so it has no hold line${await takenSay(h)}.` : "";
      console.error(`ringmaster team: the pool is full (${size}): no member is free.\n  ${r.why.join("\n  ")}${said}\nWait for one to finish, or raise the pool (the board's settings, or "pool" in .ringmaster/config.json, up to ${POOL_MAX}).`);
      process.exit(1);
    }
    if (h?.cleared) console.error(`ringmaster team: ${h.id}'s no-free-member hold is lifted`);
    if (r.only) console.error(`ringmaster team: ${r.only}`);
    console.log(r.name);
  } else if (cmd === "clean-ignored") {
    const gone = cleanIgnored(a[0]);
    if (gone === null) console.log(`ringmaster team: ${a[0]} has uncommitted work: its ignored files are left as they are`);
    else if (gone.length) console.log(`ringmaster team: cleared the last task's ignored files in ${a[0]}: ${gone.join(", ")}`);
  } else if (cmd === "clean-scratch") {
    const gone = cleanScratch(a[0]);
    if (gone === null) console.log(`ringmaster team: ${a[0]}'s scratch folder is left as it is (a Claude or a process is working there, or it couldn't be read)`);
    else if (gone.length) console.log(`ringmaster team: cleared ${gone.length} of the last task's file${gone.length === 1 ? "" : "s"} from ${SCRATCH}/${a[0]}`);
  } else if (cmd === "prune") {
    const dry = a.includes("--dry");
    const r = prune({ dry });
    for (const x of r.remove) console.log(`${dry ? "would remove" : r.gone.includes(x) ? "removed" : "kept"} ${x.name}\t${x.tree}\t${x.branch} (branch kept)`);
    for (const x of r.failed) console.log(`couldn't remove ${x.name}: ${x.why}`);
    for (const x of r.kept) console.log(`keep ${x.name}\t${x.why}`);
    if (!r.remove.length) console.log("nothing to prune");
  } else if (cmd === "slot-keep") process.exit(isPoolName(a[0]) ? 0 : 3); // a slot's loop asks while free (core/slot.sh): 3 = outside the pool
  else if (cmd === "rows") {
    const dry = a.includes("--dry"), r = dropRows({ dry });
    console.log(r.drop.length ? `${NAME}: ${dry ? "would drop" : "dropped"} ${r.drop.length} people row${r.drop.length === 1 ? "" : "s"} from the board: ${r.drop.map(x => x.name).join(", ")}` : `${NAME}: no stale people rows`);
    if (dry) for (const x of r.drop) console.log(`  drop ${x.name}\t${x.why}`);
    if (dry) for (const x of r.keep) console.log(`  keep ${x.name}\t${x.why}`);
  }
  else if (cmd === "size") console.log(poolSize());
  else if (cmd === "names") console.log(poolNames().join(" "));
  else { console.error("usage: ringmaster team pick | auto <branch> <brief> | prune [--dry]"); process.exit(2); }
}
