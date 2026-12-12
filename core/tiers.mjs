// Process by tier (T104, D-T104, D-T104c). A card's tier is set once, when it's taken (`ringmaster next take <n> --tier
// S|V|L|H`), and kept in taken.json; `team` and `merge` read it from there.
//   S  small: product files only, one area, about 50 changed lines or fewer. No brief template, a Sonnet member, a
//      diff-only review the PM records (`ringmaster reviewed`), then `ringmaster merge <branch>` with no decide or look.
//   V  a visible product change: a look; Good merges.
//   L  product logic with no look: a merge decide.
//   H  harness: anything under the harness paths below; the guard files are H at any size. At most two H cards
//      at once (H_MAX), never two whose Touches overlap (D-harnessLine).
// The path lists live here, in code, until a second project needs different ones (the PM, T104).
//
// Also here: the cards still running (taken, not closed, not finished), the paths a card touches (its brief's
// `Touches:` line, its branch's diff), and the holds `ringmaster next` writes itself from them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BOARD, DATA, INBOX, NEXT, PROJECT, TAKEN, TASKS } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { briefCodes, finalCodes, leadingCodes } from "./board/progress.mjs";
import { memberBranches } from "./notices.mjs";
import { taskIds } from "./stats.mjs";

export const TIERS = ["S", "V", "L", "H"];
/** Harness paths: a diff touching any is H. */
export const HARNESS_PATHS = ["core/", "doorbell/", "bin/", "playbook/", ".claude/", "systemd/", ".ringmaster/"];
/** Files that steer the checks themselves, H wherever they sit (a package's scripts and dependencies, the test runner's
 *  config): an S fix can't change what its own suite runs. Tests (test/) stay product: S fixes add them. */
export const HARNESS_FILES = /^(package\.json|(vitest|vite|jest)\.(config|workspace)\.[cm]?[jt]s|vitest\.workspace\.json)$/;
/** Guard files: H at any size, never an S merge. */
export const GUARD_PATHS = ["core/merge.mjs", "core/tool-guard.mjs", "core/pm-guard.mjs", "core/settings/"];
/** Lockfiles: not product files, so never in an S diff (and never counted). */
export const LOCKFILES = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "deno.lock", "bun.lockb"];
/** The most changed lines (added + deleted) one S fix may have. */
export const S_LINES = 50;
/** The most fixes in one S batch. */
export const BATCH_MAX = 4;

const git = (...a) => { try { return execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }).trim(); } catch { return ""; } };

/* ---------------- paths and patterns ---------------- */

const isGlob = (p) => p.includes("*");
const lit = (p) => p.split("*")[0];
/** A Touches entry naming a whole folder: "core/" or "board/src/**". */
const isFolder = (p) => p.endsWith("/") || p.endsWith("/**");
const toRe = (p) => new RegExp("^" + p.split(/(\*\*|\*)/).map(s => s === "**" ? ".*" : s === "*" ? "[^/]*" : s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("") + "$");

/** Whether a Touches pattern (a path, a folder ending in "/", or a glob) covers a file path. */
export function matches(pattern, file) {
  const p = String(pattern).replace(/^\.\//, ""), f = String(file).replace(/^\.\//, "");
  if (isGlob(p)) return toRe(p).test(f) || toRe(p + "/**").test(f);
  if (p.endsWith("/")) return f.startsWith(p) || f === p.slice(0, -1);
  return f === p || f.startsWith(p + "/");
}

/** Whether two Touches patterns could name the same file. */
export function overlaps(a, b) {
  if (matches(a, lit(b)) || matches(b, lit(a))) return true;
  return isGlob(a) && isGlob(b) && (lit(a).startsWith(lit(b)) || lit(b).startsWith(lit(a)));
}

/** The first pair of entries from `a` and `b` that overlap, as the more specific of the two (a file over a folder);
 *  null if none do. */
export function firstOverlap(a, b) {
  for (const x of a) for (const y of b) if (overlaps(x, y)) return matches(x, lit(y)) && !isGlob(y) ? y : x;
  return null;
}

/** A brief's `Touches:` line as paths and globs: entries split on commas; words that aren't a path ("the brief template")
 *  are left out. [] when there is none. */
export function parseTouches(text) {
  const m = /(?:^|\s)(?:\*\*)?Touches:(?:\*\*)?\s*(.*)$/m.exec(String(text ?? ""));
  if (!m) return [];
  return m[1].split(",").map(s => s.replace(/\(.*?\)/g, "").replace(/`/g, "").trim()).filter(s => s && !/\s/.test(s) && /[/.*]/.test(s));
}

export const isHarness = (f) => HARNESS_PATHS.some(p => matches(p, f)) || HARNESS_FILES.test(path.basename(f));
export const isGuard = (f) => GUARD_PATHS.some(p => matches(p, f));
export const isLockfile = (f) => LOCKFILES.includes(path.basename(f));

/* ---------------- cards ---------------- */

/** The taken card with this code; undefined if none. */
export const takenCard = (id, taken = readJson(TAKEN, [])) => taken.find(t => t.id === id);

/** Main's merge commit subjects, newest first. */
export const mainMerges = () => git("log", "--merges", "--format=%s", "-n", "2000", "main").split("\n").filter(Boolean);

/** The codes finished (T131, D-T114m): a taken card with `finished` (merge or done wrote it, T114) or `closed` (`next
 *  close`), and the codes main's merge commits name in their final parenthetical. Never the board's done lines: a code
 *  reused in an old done line isn't this card finishing. */
export function finishedCodes(taken = readJson(TAKEN, [])) {
  return new Set([...taken.filter(t => t.id && (t.finished || t.closed)).map(t => t.id), ...mainMerges().flatMap(finalCodes)]);
}

/** The taken cards still running: not closed, not finished (on the card, T114, or by a merge on main). */
export function runningCards(taken = readJson(TAKEN, []), finished = finishedCodes(taken)) {
  return taken.filter(t => t.id && !t.closed && !t.finished && !finished.has(t.id));
}

/** A card's brief in the data folder (tasks/<code>-*.md), its text; "" if none. */
export function briefOf(id) {
  try {
    const f = fs.readdirSync(TASKS).find(n => n.startsWith(id + "-") && n.endsWith(".md"));
    return f ? fs.readFileSync(path.join(TASKS, f), "utf8") : "";
  } catch { return ""; }
}

/** The files a branch changes against main (`git diff --name-only main...<branch>`). */
export const branchFiles = (branch) => git("diff", "--name-only", `main...${branch}`).split("\n").filter(Boolean);

/** The fixes a branch carries: the codes its name gives, then those leading its commits since main (a batch's branch
 *  names only its first and last, fix/t160-t162; each fix's commits start with its code). */
export function fixCodes(branch, ref = branch) {
  let subjects = "";
  try { subjects = git("log", "--reverse", "--format=%s", `main..${ref}`); } catch { /* no such branch */ }
  const codes = [...branchCodes(branch)];
  for (const s of subjects.split("\n")) for (const c of leadingCodes(s)) if (!codes.includes(c)) codes.push(c);
  return codes;
}

/** The tier of the cards a branch carries (its codes in taken.json): the one tier they share, else null (untiered, or
 *  mixed). */
export function branchTier(branch, taken = readJson(TAKEN, [])) {
  const tiers = [...new Set(fixCodes(branch).map(c => takenCard(c, taken)?.tier))];
  return tiers.length === 1 && tiers[0] ? tiers[0] : null;
}

/* ---------------- holds ---------------- */

/** The most H cards running at once (D-harnessLine), and never two whose Touches overlap. The hold's words say "two". */
export const H_MAX = 2;

/** The paths a running card touches: its member's branch's diff against main, and its brief's Touches. */
function touchesOf(t, branches) {
  const b = branches.find(m => branchCodes(m.branch).includes(t.id));
  return [...(b ? branchFiles(b.branch) : []), ...parseTouches(briefOf(t.id))];
}

/**
 * Why H card `id` can't start now, or null if it can (D-harnessLine): H_MAX H cards already run, or a running one's
 * Touches (its branch's diff, its brief's line) overlap `id`'s (its brief's line, plus `touches`); a card with no
 * Touches line, new or running, can't show it's separate, so it overlaps every one. { after, cards, why, reason }: `after` is the card the
 * hold waits for (with H_MAX running, the earliest taken; the take is checked again once it finishes), `cards` every
 * running H card, `why` the words after the code ("two harness cards at a time", "same core/next.mjs").
 */
export function harnessBlock(id, { touches = [], stackedOn = [], taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }) } = {}) {
  // a card stacked on a running H card (held after it, D-T130) builds on that card's branch: it neither counts against
  // the line nor overlaps it (T245)
  const cards = runningCards(taken, finishedCodes(taken)).filter(t => t.tier === "H" && t.id !== id && !stackedOn.includes(t.id))
    .sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  if (!cards.length) return null;
  const block = (after, why) => ({ after, cards, why, reason: `after ${after.id}, ${why}` });
  if (cards.length >= H_MAX) return block(cards[0], "two harness cards at a time");
  const mine = [...touches, ...parseTouches(briefOf(id))];
  if (!mine.length) return block(cards[0], "no Touches line to show it's separate");
  const branches = memberBranches(board);
  for (const t of cards) {
    if (!parseTouches(briefOf(t.id)).length) return block(t, `${t.id} has no Touches line to show it's separate`);
    // a folder in its Touches holds it only against the files a running card touches there, not that card's own
    // folders (T245): two cards naming core/ needn't touch one file
    const theirs = touchesOf(t, branches), files = theirs.filter(p => !isFolder(p));
    const f = firstOverlap(mine.filter(p => !isFolder(p)), theirs) ?? firstOverlap(mine.filter(isFolder), files);
    if (f) return block(t, `same ${f}`);
  }
  return null;
}

/** The hold an H card gets when it can't start (harnessBlock's answer), and the one `ringmaster next hold <id> --after
 *  harness` writes: it follows the harness line, not one card (T132). Every `next` run checks it again: its words follow
 *  whichever H cards run, and it clears once fewer than H_MAX run and none overlaps. */
export const harnessHold = (block) => ({ reason: block.reason, at: new Date().toISOString(), auto: { after: block.after.id, why: "H" } });

/**
 * The holds `ringmaster next` writes itself (T104), on `list` (next.json's items) in place: a queued card whose Touches
 * (its brief's line, or its own `touches`) overlap a running card's (its branch's diff against main, and its brief's
 * Touches) is held after it, naming the file ("after T87, same board/src/ly1/Board.tsx"); a hold written this way
 * clears when the card it waits for is no longer running (merged, closed or finished). A hold the PM wrote is never
 * touched. Returns whether anything changed.
 */
export function refreshHolds(list, { taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }) } = {}) {
  const running = runningCards(taken, finishedCodes(taken));
  const branches = memberBranches(board);
  const theirs = running.map(t => ({ id: t.id, touches: touchesOf(t, branches) }));
  let changed = false;
  for (const item of list) {
    if (item.hold && !item.hold.auto) continue;
    // the harness line's hold (T132): held while harnessBlock says so, its words following the running H cards
    if (item.hold?.auto?.why === "H") {
      const b = harnessBlock(item.id, { touches: Array.isArray(item.touches) ? item.touches : [], taken, board });
      if (b) {
        if (item.hold.reason !== b.reason || item.hold.auto.after !== b.after.id) { item.hold = harnessHold(b); changed = true; }
        continue;
      }
      // a named card still running with no tier recorded (taken before tiers, or by hand) keeps it, as before T132
      if (running.some(t => t.id === item.hold.auto.after && !t.tier)) continue;
      delete item.hold; changed = true;
    }
    const mine = [...(Array.isArray(item.touches) ? item.touches : []), ...(item.id ? parseTouches(briefOf(item.id)) : [])];
    let hold = null;
    for (const t of mine.length ? theirs : []) {
      if (t.id === item.id) continue;
      const f = firstOverlap(mine, t.touches);
      if (f) { hold = { reason: `after ${t.id}, same ${f}`, auto: { after: t.id, why: "touches" } }; break; }
    }
    if (hold) {
      if (item.hold?.reason !== hold.reason) { item.hold = { ...hold, at: new Date().toISOString() }; changed = true; }
    } else if (item.hold?.auto) { delete item.hold; changed = true; }
  }
  return changed;
}

/**
 * The codes a hold may wait for (T116, `ringmaster next hold … --after`): the cards on the queue, the taken ones, the
 * codes members carry, and the codes finished (finishedCodes: a taken card's finished or closed, a merge on main).
 */
export function knownCodes({ list = readJson(NEXT, []), taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }) } = {}) {
  return new Set([
    ...(Array.isArray(list) ? list : []).map(x => x.id),
    ...taken.map(t => t.id),
    ...(board.people ?? []).flatMap(p => leadingCodes(p.now)),
    ...finishedCodes(taken),
  ].filter(Boolean));
}

/** `--after T87,T108` (commas or spaces) → ["T87", "T108"], each once, upper-cased. */
export const parseAfter = (text) => [...new Set(String(text ?? "").split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(Boolean))];

/** The codes a hold's reason names that its `after` doesn't list (T116): known cards only, since an unknown one can't
 *  be linked, and never the held card's own code `id` (--after refuses it). A code joined to a letter or digit by "-"
 *  is another thing's name, not a card (T132: D-T130 is a decision, L-T112 a look). An automatic hold (T104) names its
 *  own card and is left alone. */
export function holdDrift(hold, known, id) {
  if (!hold || hold.auto) return [];
  const after = new Set(hold.after ?? []);
  const words = String(hold.reason ?? "").replace(/[A-Za-z0-9]-[A-Z]{1,4}\d+[a-z]?\b/g, " ");
  return [...new Set(taskIds(words))].filter(c => c !== id && known.has(c) && !after.has(c));
}

/* ---------------- ready holds (T435) ---------------- */

/** Every member's inbox in folder `dir`: { <who>: [lines, oldest first] }; a line that isn't JSON is left out. */
export function readInboxes(dir = INBOX) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    let text = "";
    try { text = fs.readFileSync(path.join(dir, f), "utf8"); } catch {}
    out[f.slice(0, -6)] = text.split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
  }
  return out;
}

/** When main's merges were made, by each code their final parenthetical names: { <code>: ISO } (the newest merge). */
export function mainMergeTimes() {
  const out = {};
  for (const l of git("log", "--merges", "--format=%cI\t%s", "-n", "2000", "main").split("\n")) {
    const [at, ...s] = l.split("\t");
    if (at) for (const c of finalCodes(s.join("\t"))) out[c] ??= at;
  }
  return out;
}

/**
 * Whether card `code`, which a hold waits for, is done (T125, T435), or null while it isn't:
 *   { code, state: "closed" | "merged" | "done", at (ms, or NaN when not known), end?, branch, who }
 * "closed" and "merged": its taken card is closed or finished, or a merge on main names it (`finished`, T131). "done":
 * its member reported it done, a done or rebased line in their inbox led by its code (or led by none, on its branch), with no send-back after it (an
 * answer with `back`: `reply --back`, or a rebase notice) and not older than the card's take (a reused code's old line
 * isn't this card's). That line, not the PM's `ringmaster done` (which marks the taken card finished), is the member's
 * done. `at` is the done line's time when there is one, else when it was finished, closed or merged; `branch` is the
 * done line's own (report.sh records it), else the member's worktree's (`branchOf(who)`). `end` (merged or closed only):
 * when it was finished, closed or merged, which a `--merged` hold counts from.
 */
export function blockerDone(code, { taken = [], finished = new Set(), inbox = {}, branchOf = () => "", mergedAt = {} } = {}) {
  const card = taken.find(t => t.id === code);
  const since = Date.parse(card?.at ?? "") || 0;
  let line = null;
  for (const [who, box] of Object.entries(inbox)) {
    // led by its code; or led by none, on a branch named for it (report.sh records the branch: another project's T250 round 4
    // done read "Round 4: …" on feature/t250-ending-music). A line led by another code is that card's, whatever its branch
    const led = (l) => { const lead = leadingCodes(l.text); return lead.length ? lead.includes(code) : !!l.branch && branchCodes(l.branch).includes(code); };
    const i = box.findLastIndex(l => (l.kind === "done" || l.kind === "rebased") && led(l));
    if (i < 0 || box.slice(i + 1).some(l => l.kind === "answer" && l.back === true)) continue;
    const at = Date.parse(box[i].at) || 0;
    if (at < since || (line && line.at >= at)) continue;
    const branch = box.slice(0, i + 1).findLast(l => l.kind === "done" && l.branch && led(l))?.branch || branchOf(who) || "";
    line = { at, branch, who };
  }
  if (card?.closed) { const end = Date.parse(card.closed.at); return { code, state: "closed", at: line?.at ?? end, end, branch: "", who: "" }; }
  if (card?.finished || finished.has(code)) { const end = Date.parse(card?.finished?.at ?? mergedAt[code] ?? ""); return { code, state: "merged", at: line?.at ?? end, end, branch: "", who: "" }; }
  return line && { code, state: "done", ...line };
}

/** A time as the designer's clock reads it: "18:36". */
const clock = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };

/**
 * The held cards that are ready (T435): a hold the PM wrote (never an automatic one) whose every `--after` card is done
 * (blockerDone), or merged or closed for a `merged` hold (`--merged`). [{ id, item, blockers, at, reheld }]: `at` (ms) when the last of them got done, NaN when one's time isn't
 * known; `reheld` when the hold was written after that (a re-hold with new words: one with the same words keeps its
 * time, core/next.mjs). Show only (D-T116): nothing here lifts or starts a card.
 */
export function readyHolds(list, facts = {}) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const after = item?.hold && !item.hold.auto ? item.hold.after ?? [] : [];
    if (!after.length) continue;
    const blockers = after.map(c => blockerDone(c, facts));
    // a --merged hold (core/next.mjs) waits for the merge: a done that isn't merged yet doesn't make it ready
    if (!blockers.every(b => b && (!item.hold.merged || b.state !== "done"))) continue;
    const at = Math.max(...blockers.map(b => (item.hold.merged ? b.end : b.at)));
    out.push({ id: item.id, item, blockers, at, reheld: !(Date.parse(item.hold.at) <= at) });
  }
  return out;
}

/** blockerDone's and readyHolds' facts as they stand now: taken.json, the finished codes, the members' inboxes, main's
 *  merge times, and each member's worktree branch. */
export function holdFacts({ taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }) } = {}) {
  const branches = memberBranches(board);
  return { taken, finished: finishedCodes(taken), inbox: readInboxes(), mergedAt: mainMergeTimes(), branchOf: (who) => branches.find(b => b.name === who)?.branch ?? "" };
}

/** A blocker's words: "T250 done at 18:36 (stack on t250-x)", "T250 merged at 19:15", "T250 closed". */
export function blockerWords(b) {
  const t = b.state === "done" ? b.at : b.end ?? b.at; // merged or closed: when that happened, not the member's done
  const when = Number.isFinite(t) && t > 0 ? ` at ${clock(t)}` : "";
  return `${b.code} ${b.state}${when}${b.state === "done" && b.branch ? ` (stack on ${b.branch})` : ""}`;
}

/** How to start a ready card: stacked on its done blockers' branches (`team … --base`), else plainly from main. */
export function startWords(r) {
  const bases = [...new Set(r.blockers.filter(b => b.state === "done" && b.branch).map(b => b.branch))];
  const take = `ringmaster next take ${r.id}`;
  return bases.length
    ? `start it stacked: ${take}, then ringmaster team … --base ${bases.join(" (or ")}${bases.length > 1 ? ")" : ""}`
    : `start it: ${take}, then ringmaster team …`;
}

/** next.json with its automatic holds brought up to date (written back when they changed). */
export function refreshNext(writeJson) {
  const list = readJson(NEXT, []);
  if (Array.isArray(list) && refreshHolds(list)) writeJson(NEXT, list);
  return list;
}

/* ---------------- the team's side (core/team.sh) ---------------- */

/** A task as `ringmaster team` was given it: a brief file (absolute, or in the project or its data folder), else a
 *  paragraph. { file, text, codes }: a file's codes are its name's and title's; a paragraph's, the code it starts with. */
export function readTask(task) {
  const cands = path.isAbsolute(task) ? [task] : [path.join(PROJECT, task), path.join(DATA, task)];
  const file = cands.find(c => { try { return fs.statSync(c).isFile(); } catch { return false; } });
  if (file) { const text = fs.readFileSync(file, "utf8"); return { file, text, codes: briefCodes(file, text) }; }
  let text = git("show", `main:${task}`);
  if (text && /\.md$/.test(task)) return { file: null, text, codes: briefCodes(task, text) };
  text = String(task).trim();
  return { file: null, text, codes: leadingCodes(text).slice(0, 1), paragraph: true };
}

/** The tier `ringmaster team` opens a member with: the one tier of the cards its tasks name (a paragraph naming none
 *  takes the branch's codes). "" when the cards have none (taken before tiers, or not from the queue). Throws when the
 *  tasks mix tiers. */
export function teamTier(branch, tasks, taken = readJson(TAKEN, [])) {
  const codes = tasks.flatMap(t => { const r = readTask(t); return r.codes.length ? r.codes : branchCodes(branch); });
  const tiers = [...new Set(codes.map(c => takenCard(c, taken)?.tier ?? ""))];
  if (tiers.length > 1) throw new Error(`the tasks' cards have different tiers (${codes.map(c => `${c} ${takenCard(c, taken)?.tier ?? "none"}`).join(", ")}); only S cards go together`);
  return tiers[0] ?? "";
}

/** The card's { agent, model, effort } pick `ringmaster team` opens a member with (T407, T408).
 *  Throws when batched tasks mix agents, models, or efforts. */
export function teamPick(branch, tasks, taken = readJson(TAKEN, [])) {
  const codes = tasks.flatMap(t => { const r = readTask(t); return r.codes.length ? r.codes : branchCodes(branch); });
  const cards = codes.map(c => ({ c, t: takenCard(c, taken) }));
  const agents = [...new Set(cards.map(({ t }) => t?.agent ?? ""))];
  if (agents.length > 1) throw new Error(`the tasks' cards have different agents (${cards.map(({ c, t }) => `${c} ${t?.agent || "default"}`).join(", ")}); only cards on the same agent go together`);
  const models = [...new Set(cards.map(({ t }) => t?.model ?? ""))];
  if (models.length > 1) throw new Error(`the tasks' cards have different models (${cards.map(({ c, t }) => `${c} ${t?.model || "default"}`).join(", ")}); only cards on the same model go together`);
  const efforts = [...new Set(cards.map(({ t }) => t?.effort ?? ""))];
  if (efforts.length > 1) throw new Error(`the tasks' cards have different efforts (${cards.map(({ c, t }) => `${c} ${t?.effort || "default"}`).join(", ")}); only cards on the same effort go together`);
  // who picked the model (T562): "designer" only when every card with a model records the designer's board pick
  const modelBy = models[0] && cards.every(({ t }) => !t?.model || t.modelBy === "designer") ? "designer" : "";
  return { agent: agents[0] ?? "", model: models[0] ?? "", effort: efforts[0] ?? "", modelBy };
}

/**
 * An S card's brief (T104): no template, a paragraph or a short file saying what, where, `Done =` and `Touches:`. A
 * paragraph is kept as tasks/<ID>-small.md (its ID: the code it starts with, else the branch's) so the member reads a
 * file. Up to BATCH_MAX fixes go to one member on one branch (a batch). Returns the brief files, in order; throws with
 * what's missing.
 */
export function smallBriefs(branch, tasks) {
  if (tasks.length > BATCH_MAX) throw new Error(`a batch is at most ${BATCH_MAX} fixes, not ${tasks.length}`);
  const out = [];
  for (const t of tasks) {
    const r = readTask(t);
    const missing = [!/(^|\s)(\*\*)?Done =/m.test(r.text) && "Done =", !parseTouches(r.text).length && "Touches:"].filter(Boolean);
    const id = r.codes[0] ?? (tasks.length === 1 ? branchCodes(branch)[0] : undefined);
    if (!id) throw new Error(`${r.paragraph ? `"${r.text.slice(0, 40)}…"` : t} names no card: start it with its code ("T110: …")`);
    if (missing.length) throw new Error(`${id}'s small brief is missing ${missing.join(" and ")} (what, where, Done = and Touches:)`);
    if (r.file) { out.push(r.file); continue; }
    const file = path.join(TASKS, `${id}-small.md`);
    fs.mkdirSync(TASKS, { recursive: true });
    fs.writeFileSync(file, r.paragraph ? `# ${id}: small fix\n\n${r.text.replace(/^\s*[A-Z]{1,4}\d+[a-z]?\s*[:.-]?\s*/, "")}\n` : r.text);
    out.push(file);
  }
  return out;
}

//   node core/tiers.mjs tier <branch> <task…>    the tier team opens the member with ("" for none)
//   node core/tiers.mjs pick <branch> <task…>    four lines: agent, model, effort ("" for default), modelBy ("designer" or "")
//   node core/tiers.mjs small <branch> <task…>   an S card's brief files, one a line (paragraphs written to tasks/)
if (isMain(import.meta.url)) {
  const [cmd, branch, ...tasks] = process.argv.slice(2);
  try {
    if (cmd === "tier" && branch && tasks.length) console.log(teamTier(branch, tasks));
    else if (cmd === "pick" && branch && tasks.length) { const p = teamPick(branch, tasks); console.log(`${p.agent}\n${p.model}\n${p.effort}\n${p.modelBy}`); }
    else if (cmd === "small" && branch && tasks.length) console.log(smallBriefs(branch, tasks).join("\n"));
    else { console.error("usage: node core/tiers.mjs tier|pick|small <branch> <task…>"); process.exit(2); }
  } catch (e) { console.error(`ringmaster team: ${e.message}`); process.exit(1); }
}

/* ---------------- the merge's side (core/merge.mjs) ---------------- */

/** The real diff of a branch (or a commit) against main: [{ file, lines }] (`git diff --numstat main...<ref>`; a
 *  binary file counts 0 lines). */
export function diffOf(ref) {
  return git("diff", "--numstat", `main...${ref}`).split("\n").filter(Boolean).map(l => {
    const [a, d, ...f] = l.split("\t");
    return { file: f.join("\t"), lines: (Number(a) || 0) + (Number(d) || 0) };
  });
}

/** Why a branch's real diff isn't an S merge (T104: the diff, not the label): a harness path, a guard file or a
 *  lockfile in it, or more than S_LINES changed lines per fix. [] when it is small. */
export function notSmall(diff, fixes = 1) {
  const why = [];
  const guard = diff.filter(d => isGuard(d.file)).map(d => d.file);
  const harness = diff.filter(d => isHarness(d.file) && !isGuard(d.file)).map(d => d.file);
  const locks = diff.filter(d => isLockfile(d.file)).map(d => d.file);
  if (guard.length) why.push(`it touches guard files (${guard.join(", ")}), H at any size`);
  if (harness.length) why.push(`it touches harness paths (${harness.join(", ")})`);
  if (locks.length) why.push(`it changes lockfiles (${locks.join(", ")})`);
  const lines = diff.filter(d => !isLockfile(d.file)).reduce((n, d) => n + d.lines, 0);
  if (lines > S_LINES * fixes) why.push(`${lines} changed lines, over ${S_LINES * fixes} (${S_LINES} a fix, ${fixes} fix${fixes === 1 ? "" : "es"})`);
  return why;
}

