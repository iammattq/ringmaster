// Process by tier (T104, D-T104, D-T104c). A card's tier is set once, when it's taken (`ringmaster next take <n> --tier
// S|V|L|H`), and kept in taken.json; `team` and `merge` read it from there.
//   S  small: product files only, one area, about 50 changed lines or fewer. No brief template, a Sonnet member, a
//      diff-only review the PM records (`ringmaster reviewed`), then `ringmaster merge <branch>` with no decide or look.
//   V  a visible product change: a look; Good merges.
//   L  product logic with no look: a merge decide.
//   H  harness: anything under the harness paths below; the guard files are H at any size. At most H_MAX H
//      cards being built at once (a built one waiting on review, the designer or the landing frees its place, D-effq2),
//      never one whose Touches overlap an unmerged H card's (D-harnessLine) that isn't done; once it is, stacked on its
//      branch (T1038, stackOn). A card of any other tier whose Touches name a harness path keeps its tier and takes its
//      place on that line too (T934).
// Two cards that share only test files or guides (.md) never wait for each other, on that line or off it (T1039).
// The path lists live here, in code, until a second project needs different ones (the PM, T104).
//
// Also here: the cards still running (taken, not closed, not finished), the paths a card touches (its brief's
// `Touches:` line, its branch's diff), and the holds `ringmaster next` writes itself from them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ANSWERS, BOARD, DATA, INBOX, NEXT, PROJECT, QUEUE, STATE, TAKEN, TASKS } from "./paths.mjs";
import { QueueBusy, isMain, readJson, withQueueLock, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { handoffs, briefCodes, finalCodes, leadingCodes } from "./board/progress.mjs";
import { liveBase, memberBranches } from "./notices.mjs";
import { taskIds } from "./stats.mjs";
import { IN_REVIEW, poolNames, poolSize, poolSource, whyNotFree } from "./pool.mjs";
import { append } from "./metrics-events.mjs";
import { readLedger } from "./ledger.mjs";
import { readEvents } from "./stamps.mjs";
import { heldPick } from "./pm-config.mjs";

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

/** Whether two cards may both change what this path or pattern names with neither waiting (T1039, L-T1035-b): a test file,
 *  as the study counted one (T1035: 48 pairs sharing only those never clashed), or a written guide. A package.json, a
 *  tsconfig and the test runner's config aren't tests, wherever they sit. A folder isn't one either, unless all under it is ("test/"): what a card changes
 *  in "playbook/" could be code. */
export const sharedFreely = (p) => !HARNESS_FILES.test(path.basename(p)) && !/^tsconfig\b.*\.json$/.test(path.basename(p)) && /^(?:\.\/)?(?:test|board\/e2e)(?:\/|$)|\/tests\/|\.test\.|\.md$/.test(p);

/** The first pair of entries from `a` and `b` that overlap, as the more specific of the two (a file over a folder);
 *  null if none do. Every hold and refusal over a shared file asks this one, so what may be shared freely is left out
 *  here, for all of them (T1039). */
export function firstOverlap(a, b) {
  const [mine, theirs] = [a, b].map(l => l.filter(p => !sharedFreely(p)));
  for (const x of mine) for (const y of theirs) if (overlaps(x, y)) return matches(x, lit(y)) && !isGlob(y) ? y : x;
  return null;
}

/** firstOverlap of a waiting card's Touches with what a running card touches: its branch's files and its Touches. Two
 *  cards naming one folder ("core/") needn't touch one file (T245), so a folder waits only for files the other touches in
 *  it, or for the folder itself once the other names it too and touches any file there, a test or a guide included: the
 *  start refuses those two (refuseOverlap), so the take and the check-in must hold them (T1039). `wide`: what counts as a
 *  folder. */
export function folderOverlap(mine, theirs, wide = isFolder) {
  const folders = mine.filter(wide), files = theirs.filter(p => !wide(p));
  return firstOverlap(mine.filter(p => !wide(p)), theirs) ?? firstOverlap(folders, files)
    ?? firstOverlap(folders.filter(p => files.some(f => overlaps(p, f))), theirs);
}

// words with a slash, a dot or a star that name no path: a web address, "and/or", a version, a bold word
const URL_WORD = /:\/\/|^\/\/|^www\./i, NOT_PATHS = /^(?:\/|n\/a|and\/or|either\/or|e\.g|i\.e|v?\d+(?:\.\d+)+|\*\*[^/]*\*\*)$/i;
/** Whether a word among prose on a Touches line is a path beyond doubt: a glob or folder ("test/"), or a file by its
 *  extension. "read/write" and "stats.source" aren't. */
const surePath = (w) => /\w.*\/$|\w.*\*|\*.*\w|\/[^/]*\.\w+$|^\.(?:git|env|npm)[\w.-]*$|^[\w@.-]+\.(?:[cm]?[jt]sx?|jsonl?|md|css|html|sh|ya?ml|toml|txt|svg|png|py|rs|swift|plist|sql|glsl)$/i.test(w) && !/^[.!?]\w*[-*]/.test(w);
/** A sentence on the line that names what is not touched ("Not core/a.mjs, core/b.mjs."), and the words after which a
 *  comma's piece does ("nothing in core/"). */
const NOT_SENTENCE = /(^|[.;]\s+)(?:\*\*)?(?:Not|Nothing|No)\b.*?(?=[.;]\s|$)/g, NOT_THESE = /^(?:not|nothing|no|never|without|except|outside)$/i;
/** The fields that say what a card does not touch. */
const NOT_FIELDS = ["Not", "Not this", "Not in this card", "Not in scope", "Out of scope", "Exclusions"];
/** A brief's fields: every label in playbook/brief-template.md (a test holds the two together) and the others briefs use.
 *  Named, since a Touches line may label its own parts: "HUD: hud.css; Build: bar.ts" is all Touches. */
const FIELDS = [...NOT_FIELDS, "Target", "Captures", "Touches", "Scope",
  "Watch", "Done", "Steps", "Report", "Stop if", "Settled", "Typecheck", "Dry run", "Codex", "Image reference", "Image dropped", "Judged",
  "Designer", "The designer", "Concepts", "Bench", "Notes", "Why", "Context", "Background", "Read", "Read first", "Base", "Tier", "Owner", "Checks"];
/** Where the next field starts on the same line: "Touches: none. Done = test/a.ts passes.", "core/a.mjs **Not:** src/". */
const NEXT_FIELD = new RegExp(String.raw`(?:^|\s)(?:\*\*)?(?:${FIELDS.join("|")})(?:\*\*)?(?::| =)`);
/** A field's label inside the list, after a comma, a semicolon or "and": "test/a.ts, Checks: core/heavy.mjs, core/b.mjs".
 *  The list goes on past it (T923: every path after it was lost); "Done =" and NOT_FIELDS end it there too. */
const LIST_FIELD = new RegExp(String.raw`(?:[,;]|\sand)\s+(?:\*\*)?(?:${FIELDS.filter(f => !NOT_FIELDS.includes(f)).join("|")})(?:\*\*:|:(?:\*\*)?)`, "g");
/** A Touches' text with those labels taken out, each a new piece and a new sentence of it (";\n", for pathsIn). Only when
 *  the list names a path before the first: "the launcher; Read: docs/a.md" doesn't say what the card changes. With
 *  `every` always: a check that reads every Touches must miss none. */
function pastLabels(s, every) {
  const at = s.search(LIST_FIELD);
  return at < 0 || !(every || pathsIn(s.slice(0, at)).length) ? s : s.replace(LIST_FIELD, ";\n");
}
const upToField = (s, every) => { const t = pastLabels(s, every); return t.slice(0, NEXT_FIELD.exec(t)?.index); };
/** Whether a brief is a small fix's (a paragraph, or a short file): it has none of the template's own lines. */
const isSmallText = (text) => !/^\s*(?:[-*]\s+)?(?:\*\*)?(?:Target|Stop if|Settled):/m.test(text);
/** A rule quoted from a Knowledge document (knowledge-docs.mjs passageText; a test holds the two together): the line that
 *  names it, then its words in quotes, on one line or wrapped by hand, to a line's end in the same paragraph. Its last
 *  line break goes too: a blank line left inside a Touches list would end the list there. */
const PASSAGE = /^[ \t]*From the rule [\w-]+ in “.*” \(knowledge\/documents\/.*\):[ \t]*\n[ \t]*“(?:.*|(?:.|\n(?![ \t]*\n))*?)”[ \t]*$\n?/gm;
/** A brief's or a card's text without the rules it quotes (T906): a "Touches:" or "Done =" in a rule's words is the
 *  rule's, never the brief's. */
export const ownWords = (text) => String(text ?? "").replace(/\r\n?/g, "\n").replace(PASSAGE, "");
/** The texts of a brief's Touches: the line that starts with it, else, in a `small` fix's, the first in a sentence (any
 *  other brief may only speak of "Touches: core/a.mjs"); with `every`, each one there is, on a line of its own or in a
 *  sentence; with `own`, each on a line of its own. */
function touchesTexts(text, { small, every, own }) {
  const all = ownWords(text);
  const found = [...all.matchAll(/(?<=^|\s)(?:\*\*)?Touches:(?:\*\*)?/g)].map(m => ({
    own: /^\s*(?:[-*]\s+)?$/.test(all.slice(all.lastIndexOf("\n", m.index - 1) + 1, m.index)), after: all.slice(m.index + m[0].length),
  }));
  const one = found.find(f => f.own) ?? (small ? found[0] : undefined);
  return (every ? found : own ? found.filter(f => f.own) : one ? [one] : []).map(f => touchesText(f.after, every));
}
/** One Touches' text, from what comes `after` its label: the rest of that line or, when it is empty, the lines below it,
 *  to the next blank line; each line only up to the next field (a label inside the list is no end, LIST_FIELD); of a
 *  list's item only what leads ("core/a.mjs: what changes" names core/a.mjs), or what follows a label ("the CLI:
 *  bin/ringmaster"). */
function touchesText(after, every) {
  const [line, ...below] = after.split("\n");
  if (line.trim()) return upToField(line, every);
  const out = [];
  for (const l of below) {
    if (!l.trim() && !out.length) continue;
    if (!l.trim() || /^(?:#|(?:\*\*)?[A-Z][\w ]*(?::| =))/.test(l)) break;
    const item = /^\s*[-*]\s+(.*)$/.exec(l)?.[1], [head, ...rest] = pastLabels(item ?? "", every).split(/:\s/);
    out.push(item === undefined ? l : /[/.*]/.test(head) || !rest.length ? head : rest.join(": "));
  }
  return out.map(l => upToField(l, every)).join(", ");
}
/** A brief's `Touches:` line as paths and globs, separated by commas, spaces or both (T897: a line of paths with spaces
 *  read as none, so its card was held for no overlap and passed every check on it), or its list on the lines below. What
 *  a comma's piece says in parentheses, line numbers ("core/a.mjs:20-40"), and words that aren't a path ("the brief
 *  template", "and/or", "v0.63.0") are left out, as is what follows a "not" or "nothing in"; a bare "core/heavy" among
 *  prose counts only in backticks; a web address never does. [] when there is none. `small`: whether it is a small
 *  fix's, where a Touches in a sentence counts too; from its text when the caller doesn't know. `every`: the paths of
 *  every Touches in it, for a check that a second one mustn't hide a file from; `own`: of those on their own lines. One
 *  in a quoted rule never counts (ownWords). */
export function parseTouches(text, { small = isSmallText(ownWords(text)), every = false, own = false } = {}) {
  return [...new Set(touchesTexts(text, { small, every, own }).flatMap(pathsIn))];
}
/** The paths a Touches' text names (parseTouches). */
function pathsIn(touches) {
  return touches.replace(NOT_SENTENCE, "$1").split(/[,\n]/).flatMap(piece => {
    const said = piece.replace(/\(.*?\)/g, " ").split(/\s+/), not = said.findIndex(w => NOT_THESE.test(w));
    const words = said.slice(0, not < 0 ? undefined : not)
      .map(raw => ({ quoted: raw.startsWith("`"), w: raw.replace(/`/g, "").replace(/^[("']+|[)"'.;:]+$/g, "").replace(/(\w):\d[\d-]*$/, "$1") }))
      .filter(x => x.w && !URL_WORD.test(x.w)).map(x => ({ ...x, path: /[/.*]/.test(x.w) && !NOT_PATHS.test(x.w) }));
    const prose = words.some(x => !x.path);
    return words.filter(x => x.path && (!prose || surePath(x.w) || (x.quoted && /^[\w@.-]+\/[\w@./-]+$/.test(x.w)))).map(x => x.w);
  });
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

/** The Touches of a card's brief in the data folder. Only a small fix's (tier S, or a paragraph taken as anything but H,
 *  T934) may name them in a sentence alone; any other brief needs a line of its own that names a path. Then every Touches
 *  in it counts (T923: one in its Target was lost, and a card on the same file started beside it). */
const cardTouches = ({ id, tier }) => (id ? briefTouches(briefOf(id), tier) : []);
/** cardTouches' reading of a brief's `text`, for a card of `tier`. */
function briefTouches(text, tier) {
  const small = tier === "S" || (tier !== "H" && isSmallText(ownWords(text)));
  return small || parseTouches(text, { own: true }).length ? parseTouches(text, { every: true }) : [];
}
/** A card's Touches: its own `touches` and its brief's. */
export const allTouches = (item) => [...(Array.isArray(item.touches) ? item.touches : []), ...cardTouches(item)];

/** Whether a Touches entry names a harness path; a pattern does too when a harness file in the repo matches it (T934: a
 *  leading star over merge.mjs is core/merge.mjs, board/ then *.json is board/package.json). A whole folder ("board/")
 *  says nothing of the one package.json in it. */
const namesHarness = (p) => isHarness(p) || (isGlob(p) && !isFolder(p) && git("ls-files").split("\n").some(f => f && isHarness(f) && matches(p, f)));
/** The harness paths a card's Touches name; [] when none. */
export const harnessTouches = (item) => allTouches(item).filter(namesHarness);
/** Whether a card is on the harness line: its tier is H or, whatever its tier, its Touches name a harness path (T934: T928,
 *  taken as V, changed core/ask.mjs beside the line). The tier it was given stays on it. */
export const onHarnessLine = (item) => item.tier === "H" || harnessTouches(item).length > 0;

/** The files a branch changes against main (`git diff --name-only main...<branch>`). */
export const branchFiles = (branch) => git("diff", "--name-only", `main...${branch}`).split("\n").filter(Boolean);

/* ---------------- running cards on the same files (T765) ---------------- */

const changed = (range, run = git) => run("diff", "--name-only", "--no-renames", range).split("\n").filter(Boolean);

/** The files a branch changes itself: against main, and against `base` too while it's stacked on one, so neither its
 *  base's files nor what a merge of main brought in count. A rename counts as both its names. */
export function ownFiles(branch, base = liveBase(branch), run = git) {
  const files = changed(`main...${branch}`, run);
  if (!base) return files;
  const past = new Set(changed(`${base}...${branch}`, run));
  return files.filter(f => past.has(f));
}

/** Of `files`, those both branches changed since they last shared a commit: once one has merged the other in, only what
 *  either changes after that. */
function sinceShared(a, b, files) {
  const fork = git("merge-base", a, b);
  if (!fork) return files;
  const [x, y] = [a, b].map(ref => new Set(changed(`${fork}..${ref}`)));
  return files.filter(f => x.has(f) && y.has(f));
}

/**
 * The pairs of running branches that change the same files: [{ a, b, files }], a and b two of `branches`
 * ([{ branch, ids, base }]). A pair stacked one on the other, directly or through others, or carrying the same card is
 * left out, and so is a file they may share freely (T1039). `filesOf(x)` is the files x changes itself; `still(a, b, files)`
 * keeps those that still differ.
 */
export function runningOverlaps(branches, filesOf = x => ownFiles(x.branch, x.base), still = (a, b, files) => sinceShared(a.branch, b.branch, files)) {
  const baseOn = new Map(branches.map(x => [x.branch, x.base]));
  const under = (x) => { const out = new Set(); for (let b = x.base; b && !out.has(b); b = baseOn.get(b) ?? liveBase(b)) out.add(b); return out; };
  const all = branches.map(x => ({ x, files: new Set(filesOf(x)), under: under(x) }));
  const out = [];
  all.forEach((p, i) => {
    for (const q of all.slice(i + 1)) {
      if (p.under.has(q.x.branch) || q.under.has(p.x.branch) || p.x.ids?.some(c => q.x.ids?.includes(c))) continue;
      const both = [...p.files].filter(f => q.files.has(f) && !sharedFreely(f));
      const files = both.length ? still(p.x, q.x, both) : [];
      if (files.length) out.push({ a: p.x, b: q.x, files });
    }
  });
  return out;
}

/**
 * The running cards' branches: [{ branch, ids, base, at, built }]. A card's branch is its member's, else (its member on
 * another card since) the one it was last launched on, while that is still a branch. `at` is when its first card was
 * taken; `built`, that every card on it is done and waits to land.
 */
export function runningBranches({ running = runningCards(), members = memberBranches(), events = readEvents(DATA), inbox = readInboxes() } = {}) {
  const on = members.map(m => ({ branch: m.branch, codes: assignedCodes(m.branch, events) ?? branchCodes(m.branch) }));
  const cards = new Map();
  for (const t of running) {
    const last = () => events.filter(e => e?.kind === "launched" && e.branch && e.codes?.includes(t.id)).at(-1)?.branch;
    const branch = on.find(m => m.codes.includes(t.id))?.branch ?? last();
    if (!branch || (!cards.has(branch) && !git("rev-parse", "--verify", "-q", `refs/heads/${branch}`))) continue;
    cards.set(branch, [...(cards.get(branch) ?? []), t]);
  }
  return [...cards].map(([branch, ts]) => ({
    branch, ids: ts.map(t => t.id), base: liveBase(branch), at: ts.map(t => t.at ?? "").sort()[0], built: ts.every(t => isBuilt(t, inbox)),
  }));
}

/** Which of two running branches is further behind, so merges the other in: the one still being built when the other is
 *  done, else the one with fewer commits of its own, else the later start. */
export function furtherBehind(a, b, commits = x => Number(git("rev-list", "--count", "--first-parent", "--no-merges", x.branch, "^main", ...(x.base ? [`^${x.base}`] : [])))) {
  if (a.built !== b.built) return a.built ? b : a;
  const [m, n] = [commits(a), commits(b)];
  if (m !== n) return m < n ? a : b;
  return String(a.at) > String(b.at) ? a : b;
}

/** The most shared files an overlap's line names. */
const OVERLAP_FILES = 5;
/**
 * The check-in's lines for the running branches on the same files, each pair once, and again when a new file joins:
 * { lines, seen }, `seen` the files rung by pair, for the next check-in's `previous`. A pair is kept while both cards
 * run, so a file that leaves and comes back doesn't ring again.
 */
export function overlapAlarms(branches, previous = {}, { overlaps = runningOverlaps, behind = furtherBehind } = {}) {
  const key = (a, b) => JSON.stringify([a, b].sort());
  const lines = [], seen = {}, live = new Set(branches.map(x => x.branch));
  for (const [k, files] of Object.entries(previous)) if (JSON.parse(k).every(b => live.has(b))) seen[k] = files;
  for (const { a, b, files } of overlaps(branches)) {
    const k = key(a.branch, b.branch), was = seen[k] ?? [];
    const fresh = files.filter(f => !was.includes(f));
    if (!fresh.length) continue;
    seen[k] = [...was, ...fresh];
    const last = behind(a, b), first = last === a ? b : a, name = x => x.ids.join("+");
    const all = [...fresh, ...files.filter(f => was.includes(f))], more = all.length - OVERLAP_FILES;
    lines.push(`alarm: ${name(a)} and ${name(b)} both change ${all.slice(0, OVERLAP_FILES).join(", ")}${more > 0 ? `, +${more} more` : ""}: ${name(last)} is further behind, so it merges ${name(first)} in when that lands, or early if both are near done`);
  }
  return { lines, seen };
}

/** The cards dispatch gave a branch (T602, D-effq B): the codes of its latest `launched` event, the stamp `ringmaster
 *  team` puts on the metrics log at each start or resume (core/stamps.mjs: each brief's own codes, so
 *  fix/t585-t560-comment-minors given T585's brief is T585 alone). null when the branch has no launch on record. */
export function assignedCodes(branch, events = readEvents(DATA)) {
  const l = events.filter(e => e?.kind === "launched" && e.branch === branch && Array.isArray(e.codes) && e.codes.length).at(-1);
  return l ? [...new Set(l.codes)] : null;
}

/** The fixes a branch carries: the cards dispatch gave it (assignedCodes, T602); for a branch with no launch on record,
 *  the codes its name gives, then those leading its commits since main (a batch's branch names only its first and last,
 *  fix/t160-t162; each fix's commits start with its code). */
export function fixCodes(branch, ref = branch, events = undefined) {
  const assigned = assignedCodes(branch, events);
  if (assigned) return assigned;
  let subjects = "";
  try { subjects = git("log", "--reverse", "--format=%s", `main..${ref}`); } catch { /* no such branch */ }
  const codes = [...branchCodes(branch)];
  for (const s of subjects.split("\n")) for (const c of leadingCodes(s)) if (!codes.includes(c)) codes.push(c);
  return codes;
}

/** The tier of the cards a branch carries (fixCodes: the cards assigned to it, T602; their tiers in taken.json): the
 *  one tier they share, else null (untiered, or mixed). */
export function branchTier(branch, taken = readJson(TAKEN, []), events = undefined) {
  const tiers = [...new Set(fixCodes(branch, branch, events).map(c => takenCard(c, taken)?.tier))];
  return tiers.length === 1 && tiers[0] ? tiers[0] : null;
}

/* ---------------- holds ---------------- */

/** The most H cards being built at once (D-harnessLine, D-effq2), and never one whose Touches overlap an unmerged H
 *  card's. The hold's words name it (H_BUILDING). */
export const H_MAX = 4;
/** The hold's words when H_MAX H cards are being built: "four harness cards being built". */
const H_BUILDING = `${["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][H_MAX] ?? H_MAX} harness card${H_MAX === 1 ? "" : "s"} being built`;

/** The paths each running card of `cards` touches, by its id: the files its branch changes itself (so not its base's) and
 *  its Touches, those it was launched with included. As refuseOverlap reads them (T1038): a card this leaves free, or
 *  ready on one branch, isn't refused there. */
function runningFiles(cards, { board, inbox, events = readEvents(DATA) }) {
  const on = new Map(runningBranches({ running: cards, members: memberBranches(board), events, inbox }).flatMap(b => b.ids.map(id => [id, b])));
  return new Map(cards.map(t => {
    const b = on.get(t.id);
    return [t.id, [...(b ? [...ownFiles(b.branch, b.base), ...stampedTouches(b.branch, t.id, events)] : []), ...allTouches(t)]];
  }));
}

/** Whether the work on `branch` has a safety question open (T1038): one on the board not answered with a dismissal, or, at
 *  its head, a review the PM confirmed or is still sorting, or a dispute whose answer wasn't one ("Require a fix" sends it
 *  back). Read as security-review.mjs openDisputes, disputeRuling and verdictFile do; that module imports this one and most
 *  of the harness with it, so it isn't imported here. */
function safetyOpen(branch, head) {
  const ids = assignedCodes(branch) ?? branchCodes(branch), given = readJson(ANSWERS, {}) ?? {}, queued = readJson(QUEUE, {})?.decide;
  const asked = Array.isArray(queued) ? queued : [];
  // a question that replaced another has its own options, so there an answer that begins with Dismiss counts (T921)
  const dismissed = (answer, again) => { const a = String(answer ?? "").split(/\nImages: | · Images: /, 1)[0].trim(); return a === "Dismiss the finding" || (!!again && /^dismiss\b/i.test(a)); };
  if (asked.some(d => ids.some(id => String(d?.id).startsWith(`D-${id}security`)) && !dismissed(given[d.id], d.supersedes))) return true;
  const v = readJson(`${STATE}/security-verdicts/${createHash("sha256").update(`${branch}:${head}`).digest("hex")}.json`, {});
  if (v?.verdict === "confirmed" || v?.verdict === "pending") return true;
  if (v?.verdict !== "disputed" || !v.decide) return false;
  const lines = readLedger().flatMap(x => x.entries), filed = (q) => { const own = lines.filter(e => e.id === q); return own.find(e => !e.supersededBy) ?? own.at(-1); };
  let q = v.decide;
  for (const seen = new Set(); !seen.has(q);) { seen.add(q); q = asked.find(d => d?.supersedes === q)?.id ?? (asked.some(d => d?.id === q) ? q : filed(q)?.supersededBy ?? q); }
  return !dismissed(asked.some(d => d?.id === q) ? given[q] : filed(q)?.answer, q !== v.decide);
}

/**
 * Whether a card that needs or shares files with the unlanded cards `codes` can start now (T1038, D-T1035hold):
 * { on, base } when each is done, not sent back since and with no safety question open, and one's branch holds all the
 * others' (one card's always does): `base` is that branch, to stack it on. { on, lands: true } when each is, but no one
 * branch holds them all: one must land first. Else { on }, the first that isn't; with `above` when that is no card of
 * `codes` but one whose branch is under `base`: the card on `base`.
 */
function stackOn(codes, facts) {
  const heads = new Map(), done = codes.map(c => blockerDone(c, facts));
  const head = (b) => { if (b && !heads.has(b)) heads.set(b, git("rev-parse", "-q", "--verify", `refs/heads/${b}`)); return heads.get(b); };
  const waits = (b) => b?.state !== "done" || (head(b.branch) && safetyOpen(b.branch, head(b.branch)));
  const open = codes.find((c, i) => waits(done[i]));
  if (open) return { on: open };
  const branches = [...new Set(done.map(b => b.branch))];
  const base = branches.every(b => head(b)) && branches.find(b => { const s = stackOf(b); return branches.every(x => s.has(x)); });
  if (base) {
    // the base holds the work of every unlanded card under it too, so each of those must be done as well
    const running = new Set(runningCards(facts.taken, facts.finished).map(t => t.id));
    const under = [...stackOf(base)].flatMap(b => assignedCodes(b) ?? branchCodes(b)).find(c => running.has(c) && !codes.includes(c) && waits(blockerDone(c, facts)));
    if (under) return { on: under, above: codes[done.findIndex(b => b.branch === base)] };
  }
  return base ? { on: codes[0], base } : { on: codes[0], lands: true };
}

/** Why a card waits for the cards it shares files with: `shared` [[id, file], …], and `under`, the running cards the PM's
 *  own hold stacks it on. stackOn's answer, with `on` as { after, why, reason } and `shared` itself. */
function sharedBlock(shared, under, facts, { was, cards = [] } = {}) {
  const { on, above, ...at } = stackOn([...new Set([...shared.map(([id]) => id), ...under])], facts);
  const file = shared.find(([id]) => id === on)?.[1], why = file ? `same ${file}` : above ? `${above} is stacked on it` : was?.reason ?? "it is stacked on it";
  return { after: cards.find(t => t.id === on) ?? { id: on }, why, reason: `after ${on}, ${why}`, shared, ...at };
}

/**
 * Whether running card `t` (its taken entry) is built (T604, D-effq2): a member reported it done since it was taken (a
 * `done` line in any inbox, led by its code, or led by none on a branch named for it), and no send-back for it came after
 * that done (an `answer` with `back: true`: `ringmaster reply --back`). A send-back is the card's when its branch names
 * the code; one with no branch (before T433) when the last done before it in that inbox is the card's. A pool slot's
 * inbox holds many cards' lines, so another card's send-back there never makes this one count again. Neither a rebase
 * notice (also an `answer` with `back`) nor the member's `rebased` line changes it: merging main in is a repair, not a
 * round of building, and a member still building may get one. blockerDone also waits for pending conflicts.
 */
export function isBuilt(t, inbox = readInboxes()) {
  const since = Date.parse(t.at ?? "") || 0;
  const forCard = (branch) => !!branch && branchCodes(branch).includes(t.id);
  const led = (l) => { const lead = leadingCodes(l.text); return lead.length ? lead.includes(t.id) : forCard(l.branch); };
  let done = 0, back = 0;
  for (const box of Object.values(inbox)) {
    let lastDoneMine = false; // whether this inbox's latest done is this card's
    for (const l of box) {
      const at = Date.parse(l.at) || 0;
      if (l.kind === "done") {
        lastDoneMine = led(l);
        if (lastDoneMine && at >= since) done = Math.max(done, at);
      } else if (l.kind === "answer" && l.back === true && l.notice !== "rebase" && (l.branch ? forCard(l.branch) : lastDoneMine)) back = Math.max(back, at);
    }
  }
  return done > 0 && done > back;
}

/**
 * Why H card `id` can't start now, or null if it can (D-harnessLine, D-effq2); an H card here is any on the harness line
 * (onHarnessLine), whatever tier it was taken as (T934). H_MAX H cards are being built (taken,
 * not merged or closed, and not built: isBuilt), or an unmerged one's Touches (its branch's diff, its brief's line),
 * built or not, overlap `id`'s (its brief's line, plus `touches`); a card with no Touches line, new or unmerged, can't
 * show it's separate, so it overlaps every one. A built card waiting on review, the designer or the landing no longer
 * takes a place (D-effq2, T604: the designer accepted that a new H card may start from a main without a reviewed,
 * unlanded harness change); a send-back makes it count again until its next done.
 * `ahead` (T897): queued H cards that start before it, counted as if taken: being built, each with its brief's Touches.
 * { after, cards, building, why, reason }: `after` is the card the hold waits for (with H_MAX being built, the earliest
 * taken of them; the take is checked again once one is done), `cards` every unmerged H card, `building` those being
 * built, `why` the words after the code (H_BUILDING, "same core/next.mjs"). On shared files it also has `shared`, every
 * running card it shares one with, on the line or off it, and `base` once it can start stacked on that branch (T1038, stackOn): harnessRoom counts that
 * as room.
 */
export function harnessBlock(id, { touches = [], stackedOn = [], was, ahead = [], files, taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }), inbox = readInboxes() } = {}) {
  // a card stacked on a running H card (held after it, D-T130) builds on that card's branch: it neither counts against
  // the line nor overlaps it (T245)
  const finished = finishedCodes(taken), running = runningCards(taken, finished);
  const others = running.filter(t => t.id !== id && !stackedOn.includes(t.id)), line = others.filter(onHarnessLine)
    .sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  const queued = ahead.filter(t => t.id && t.id !== id && !stackedOn.includes(t.id)), cards = [...line, ...queued];
  if (!cards.length) return null;
  const now = line.filter(t => !isBuilt(t, inbox)), building = [...now, ...queued];
  const block = (after, why) => ({ after, cards, building, why, reason: `after ${after.id}, ${why}` });
  if (building.length >= H_MAX) return block(building[0], now.length >= H_MAX ? H_BUILDING : `${H_BUILDING} or ahead of it in the queue`);
  const mine = [...touches, ...cardTouches({ id, tier: "H" })];
  // no brief at all (T934): the reason names the command that writes one (the board says it in its own words, ruleHold)
  if (!mine.length) return block(cards[0], id && !briefOf(id) ? `no brief yet, so no Touches line to show it's separate: write it with ringmaster new-task ${id} <slug> "<title>" --body <file>, then take it again` : "no Touches line to show it's separate");
  const blank = cards.find(t => !cardTouches(t).length);
  if (blank) return block(blank, `${blank.id} has no Touches line to show it's separate`);
  files ??= runningFiles(others, { board, inbox });
  const shared = cards.flatMap(t => {
    const f = folderOverlap(mine, files.get(t.id) ?? allTouches(t));
    return f ? [[t.id, f]] : [];
  });
  if (!shared.length) return null;
  // once it waits on a shared file, every running card counts as refuseOverlap counts it, or its start would be refused: one
  // off the line, and one that names the same folder. It starts on one branch that holds them all (T1038)
  for (const t of others) if (!shared.some(([c]) => c === t.id)) { const f = firstOverlap(mine, files.get(t.id) ?? allTouches(t)); if (f) shared.push([t.id, f]); }
  const branches = memberBranches(board), under = stackedOn.filter(c => running.some(t => t.id === c));
  return { cards, building, ...sharedBlock(shared, under, { taken, finished, inbox, branchOf: who => branches.find(b => b.name === who)?.branch ?? "" }, { was, cards }) };
}

/** The hold `ringmaster next` writes from a block (harnessBlock's or sharedBlock's), `why` "H" or "touches". One on shared
 *  files keeps in `auto` every card it shares one with (`cards`), and `base`, the branch to start it on, once it is ready
 *  (T1038), or `lands`, when they are all done and one must land first. A hold from before T1038 has none of the three, and
 *  a version from before it reads past them. Its time stays while its words do, or while it waits on shared files, whichever
 *  card is named; one that goes back on hold is new. */
function autoHold(block, why, prior) {
  // a stacked hold it replaces stays with it (T887): what the card is stacked on is still asked about, and it comes back
  const was = prior?.auto ? prior.was : prior?.stacked?.length ? prior : undefined;
  const same = prior?.reason === block.reason || (prior?.auto?.cards && block.shared);
  const kept = prior?.auto && prior.at && same && !(prior.auto.base && !block.base);
  return { reason: block.reason, at: kept ? prior.at : new Date().toISOString(),
    auto: { after: block.after.id, why, ...(block.shared ? { cards: block.shared.map(([id]) => id) } : {}), ...(block.base ? { base: block.base } : {}), ...(block.lands ? { lands: true } : {}) },
    ...(was ? { was } : {}) };
}

/** The hold an H card gets when it can't start (harnessBlock's answer), and the one `ringmaster next hold <id> --after
 *  harness` writes: it follows the harness line, not one card (T132). Every `next` run checks it again: its words follow
 *  whichever H cards run, and it clears once fewer than H_MAX are being built and no unmerged one overlaps; before that it
 *  is ready, once it can start stacked on those that do (T1038). */
export const harnessHold = (block, prior) => autoHold(block, "H", prior);

/**
 * What the harness line says of queued card `item` (T887): harnessBlock's answer, null when it has room. The one check
 * of `next take --tier H`, `next hold --after harness`, the automatic hold (refreshHolds) and the PM guard's ready holds,
 * with the same facts of the card: its touches, and the cards it is stacked on, also while the line's own hold stands in
 * for the PM's. T859 heard "room now" from one and "full" from another five times in half an hour. `id` when it's taken
 * under another code (--as).
 */
export const harnessWait = (item, { id = item.id, ...facts } = {}) => harnessBlock(id, {
  touches: item.tier === "H" ? (Array.isArray(item.touches) ? item.touches : []) : harnessTouches(item).length ? allTouches(item) : [],
  stackedOn: pmHold(item)?.stacked ?? [],
  was: pmHold(item),
  ...facts,
});
/** harnessWait's answer, null also for a card that can start stacked on the done ones it shares files with (T1038). A hold
 *  the PM wrote names its own base, so on one of those it stands. */
export const harnessRoom = (item, facts = {}) => {
  const b = harnessWait(item, facts);
  return b?.base && !(item.hold && !item.hold.auto) ? null : b;
};

/** Whether a queued card takes a place on the harness line when it starts (T897): its tier or a harness path in its Touches
 *  says so (onHarnessLine), the line's hold is on it or, with no tier and no Touches, its category. */
export function queuedHarness(item) {
  if (onHarnessLine(item) || item.hold?.auto?.why === "H") return true;
  return !item.tier && !allTouches(item).length && item.category === "harness";
}

/**
 * The pool members free to take a card now (T603, D-effq D, review 1): the ones `team auto`'s pick would take, by its
 * own test (pool.mjs whyNotFree, dry: nothing closed), so a hold this lifts is never one team auto puts back: a member
 * with nothing in hand, or one kept only because its last card can come back (in review), which pick takes when no
 * other is free. A parked member is busy besides (it waits on something; idle-beside-held reads it so too). The card's
 * agent and model don't narrow it: any slot runs either agent. { size, free, busy, since }: busy as [name, why];
 * `since` (ms) when each free member got free, its last own report's time when that is a done or rebased (the slot's
 * card finished then), else none known.
 */
export function freeMembers({ size = poolSize(poolSource(), () => {}), board = readJson(BOARD, { people: [] }), why = (name, o = {}) => whyNotFree(name, { board, dry: true, ...o }), inbox = null } = {}) {
  const free = [], busy = [], since = {};
  for (const name of poolNames(size)) {
    const row = (board.people ?? []).find(p => String(p?.who ?? "").split(" ")[0] === name);
    if (row?.park) { busy.push([name, `parked: ${row.park}`]); continue; }
    let w = why(name);
    if (w.startsWith(IN_REVIEW) && !why(name, { review: false })) w = "";
    if (w) { busy.push([name, w]); continue; }
    free.push(name);
    const last = handoffs((inbox ??= readInboxes())[name] ?? []).finished;
    const at = Date.parse(last?.at ?? "");
    if (Number.isFinite(at)) since[name] = at;
  }
  return { size, free, busy, since };
}

/** A capacity hold (T603): the card is ready, but no pool member is free for it. `pool` marks it, as `team auto`'s
 *  own no-free-member hold (core/pool.mjs poolHold) is marked; both are the harness's, lifted by refreshHolds. */
export const isCapacityHold = (hold) => !!hold && (hold.pool === true || hold.auto?.why === "pool");
/** The capacity hold's words: "no free member (pool of 5, all busy)", or naming the cards ahead that the free ones go to. */
function capacityReason({ size, free }, ahead) {
  if (!free.length) return `no free member (pool of ${size}, all busy)`;
  return `no free member (pool of ${size}: ${free.length === 1 ? "the free one goes" : `the ${free.length} free go`} to ${ahead.join(", ")}, ahead of it)`;
}

/**
 * A queued card's state (T603, Done 1): "blocked" (a real dependency: a hold the PM wrote, on a card, the designer or a
 * release, or a Touches overlap), "startable" (ready, but no free member or no H slot: a capacity or harness-line
 * hold, or an overlap it can start stacked on, T1038), or "free" (ready, with a member free beside it). A hold the PM wrote whose blockers are all done (T435, ready)
 * still reads blocked here: its wait once ready goes on its `started` event (holdMins).
 */
export const queueState = (hold) => (!hold ? "free" : isCapacityHold(hold) || hold.auto?.why === "H" || hold.auto?.base ? "startable" : "blocked");

/**
 * How an automatic hold on shared files that was `prior` and is now `hold` lifted (T1038), for the metrics log's
 * "auto-hold" event: { after, file, lifted }: `after` the cards it waited for, `file` the one its words name, `lifted`
 * "done" (it can start stacked on them, also one first held when they were done already) or "landing" (one landed, or all
 * did). null when it didn't: still waiting, ready already, or its cards were dropped or its files changed.
 */
function liftedAt(prior, hold, { taken, finished, running }) {
  const fileOf = (h) => /^after \S+, same (.+)$/.exec(h?.reason ?? "")?.[1];
  if (prior?.auto?.base) return null;
  const file = prior?.auto && (fileOf(prior) ?? (prior.auto.cards ? fileOf(hold) : undefined));
  if (!file) return hold?.auto?.base ? { after: hold.auto.cards, file: fileOf(hold), lifted: "done" } : null;
  const hasLanded = (c) => finished.has(c) && !taken.find(t => t.id === c)?.closed;
  const after = prior.auto.cards ?? [prior.auto.after], landed = after.some(hasLanded);
  if (hold?.auto?.base) return { after, file, lifted: (prior.auto.lands && landed) || hasLanded(prior.auto.after) ? "landing" : "done" };
  return landed && !after.some(c => running.some(t => t.id === c)) && !hold?.auto?.cards ? { after, file, lifted: "landing" } : null;
}

/** Each queued card's state as last logged (T603): { <code>: "blocked" | "startable" | "free" }. */
const QUEUE_STATES = `${DATA}/metrics/queue-states.json`;
/**
 * A card leaves the queue (next.mjs take or unqueue, T603 review 1): its kept state goes, so the next refresh doesn't log
 * it gone again; `gone` logs its last state's end now (an unqueue, a take under another code: no started of its own).
 */
export function queueGone(code, { gone = true } = {}) {
  if (!code) return;
  const was = readJson(QUEUE_STATES, {});
  if (code in was) { delete was[code]; writeJson(QUEUE_STATES, was); }
  if (gone) append(DATA, { kind: "queue-state", code, state: "gone" });
}

/**
 * The holds `ringmaster next` writes itself (T104), on `list` (next.json's items) in place: a queued card whose Touches
 * (its brief's line, or its own `touches`) overlap a running card's (its branch's diff against main, and its brief's
 * Touches) is held after it, naming the file ("after T87, same board/src/ly1/Board.tsx"); a hold written this way
 * clears when the card it waits for is no longer running (merged, closed or finished), and is ready before that, once every
 * card it shares a file with is done and one branch holds them all (T1038, stackOn); it goes back on hold when that stops. A hold the PM wrote is never
 * touched. Then the capacity holds (T603): the cards left with no hold are ready; in queue order, the first ones get
 * the free members (freeMembers), one each, and the rest are held "no free member" until one frees, when the next run
 * lifts it. A harness card gets one only if the line has room for it beside the harness cards ahead that got theirs
 * (T897), else it is held on the line and the member goes to the next card: every card left free can be taken (team auto's poolHold too, whose words stand while it holds). Every change of a card's state (queueState)
 * logs {kind: "queue-state", code, state} on the metrics log (`log`): a card that was held for want of a member is
 * logged free from when its member got free (freeMembers' `since`), not from this run; a card off the queue logs
 * "gone". The last ones, and when each was logged, are kept in metrics/queue-states.json
 * (`states`, `saveStates`), so a release can count the minutes a card stood ready with a member free (metrics-events.mjs
 * freeMinutes). Returns whether next.json's holds changed.
 */
export function refreshHolds(list, { taken = readJson(TAKEN, []), board = readJson(BOARD, { people: [] }), members = () => freeMembers({ board }), log = (e) => append(DATA, e), states = () => readJson(QUEUE_STATES, {}), saveStates = (m) => writeJson(QUEUE_STATES, m) } = {}) {
  const finished = finishedCodes(taken), running = runningCards(taken, finished);
  const branches = memberBranches(board);
  let inbox; // read once, and only when a hold needs it
  const facts = { taken, finished, get inbox() { return inbox ??= readInboxes(); }, branchOf: who => branches.find(b => b.name === who)?.branch ?? "" };
  const files = runningFiles(running, { board, inbox: {} }); // whether a branch is built isn't asked of it
  const before = new Map(list.map(x => [x, x.hold])), holds = () => JSON.stringify(list.map(x => x.hold ?? null)), old = holds();
  const ready = []; // the cards left with no hold but a capacity one, in queue order
  const wasCapacity = new Map(list.filter(x => isCapacityHold(x.hold)).map(x => [x, Date.parse(x.hold.at ?? "")]));
  const sharedWith = (item) => {
    const mine = allTouches(item);
    return mine.length ? running.filter(t => t.id !== item.id).flatMap(t => { const f = firstOverlap(mine, files.get(t.id)); return f ? [[t.id, f]] : []; }) : [];
  };
  const freeAt = new Map(); // when each card's free spell began, when that is earlier than now (review 1, Done 4)
  for (const item of list) {
    if (item.hold && !item.hold.auto && !isCapacityHold(item.hold)) continue;
    // the harness line's hold (T132): held while harnessRoom says so, its words following the running H cards; a card known
    // to be H (its take or its hold on the line said so) is held again when the line fills before it's taken (T887)
    if (item.hold?.auto?.why === "H" || (item.tier === "H" && !item.hold)) {
      const b = harnessWait(item, { taken, board, files, inbox: facts.inbox });
      if (b) { item.hold = harnessHold(b, item.hold); continue; }
      if (item.hold) {
        // a named card still running with no tier recorded (taken before tiers, or by hand) keeps it, as before T132; one on
        // the line by its Touches is in harnessRoom's answer already (T934). Not a hold that names its cards, or one on a
        // shared file: those are worked out again below (T1038)
        if (!item.hold.auto.cards && !sharedWith(item).length && running.some(t => t.id === item.hold.auto.after && !t.tier && !onHarnessLine(t))) continue;
        const was = item.hold.was;
        delete item.hold;
        // the PM's stacked hold it replaced comes back while a card it is stacked on still runs (T887)
        if (running.some(t => was?.stacked?.includes(t.id))) { item.hold = was; continue; }
      }
    }
    const shared = sharedWith(item);
    if (!shared.length) { ready.push(item); continue; }
    const block = sharedBlock(shared, [], facts);
    // ready, but on the harness line by its Touches alone: the line may be full
    const full = block.base && onHarnessLine(item) ? harnessRoom({ ...item, hold: undefined }, { taken, board, files, inbox: facts.inbox }) : null;
    item.hold = full ? harnessHold(full, item.hold) : autoHold(block, "touches", item.hold);
  }
  // the capacity holds (T603): the free members go to the first ready cards; the rest wait for one
  if (ready.length) {
    const m = members();
    // the earliest freed member to the first card: a card held for want of one is free from when it got its member
    const sinces = m.free.map(n => m.since?.[n]).map(t => (Number.isFinite(t) ? t : Infinity)).sort((a, b) => a - b);
    const given = [], ahead = []; // the cards that got a member, and the harness ones of them
    for (const item of ready) {
      const i = given.length;
      if (i < m.free.length) {
        const prior = before.get(item), harness = queuedHarness({ ...item, hold: prior });
        const b = harness ? harnessWait({ ...item, hold: prior }, { taken, board, files, inbox: facts.inbox, ahead }) : null;
        if (b) {
          // the same wait keeps its hold: the check above lifts it, since only running cards count there
          item.hold = prior?.auto?.why === "H" && prior.reason === b.reason && prior.auto.after === b.after.id ? prior : harnessHold(b, prior);
          continue;
        }
        given.push(item);
        if (harness) ahead.push(item);
        const held = wasCapacity.get(item);
        if (wasCapacity.has(item) && Number.isFinite(sinces[i])) freeAt.set(item, Math.min(Date.now(), Math.max(Number.isFinite(held) ? held : 0, sinces[i])));
        delete item.hold;
        continue;
      }
      const reason = capacityReason(m, given.map(x => x.id ?? JSON.stringify(x.text)));
      // team auto's own (poolHold, no auto) names each busy member's reason: its words stand while the pool is full
      if (isCapacityHold(item.hold) && (item.hold.reason === reason || !item.hold.auto)) continue;
      // one wait, however its words change: a capacity hold keeps its time
      item.hold = { reason, at: isCapacityHold(item.hold) && item.hold.at ? item.hold.at : new Date().toISOString(), pool: true, auto: { why: "pool" } };
    }
  }
  // each card's state, and its changes on the metrics log; the last ones logged kept beside it (states/saveStates)
  // ({ <code>: { state, at } }: at when that state was logged, so a backdated free never lands before it)
  const was = states() ?? {}, now = {}, stamp = new Date().toISOString();
  for (const item of list) {
    if (!item.id) continue;
    const lifted = liftedAt(before.get(item), item.hold, { taken, finished, running });
    if (lifted) log({ kind: "auto-hold", code: item.id, ...lifted });
  }
  for (const item of list) {
    if (!item.id) continue;
    const state = queueState(item.hold), before = was[item.id];
    if (before?.state === state) { now[item.id] = before; continue; }
    const from = state === "free" && freeAt.has(item) ? Math.max(freeAt.get(item), Date.parse(before?.at ?? "") || 0) : NaN;
    const at = Number.isFinite(from) && from < Date.now() ? new Date(from).toISOString() : null;
    now[item.id] = { state, at: at ?? stamp };
    log({ kind: "queue-state", code: item.id, state, ...(at ? { at } : {}) });
  }
  // a card gone from the queue by any route (a take under another code, the board's own removal): its last state ends
  for (const code of Object.keys(was)) if (!(code in now)) log({ kind: "queue-state", code, state: "gone" });
  if (JSON.stringify(was) !== JSON.stringify(now)) saveStates(now);
  return holds() !== old;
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

export const outsideReason = reason => /\b[DL]-[A-Za-z0-9]+|\bv\d+\.\d+/.test(String(reason ?? ""));

/** `--after T87,T108` (commas or spaces) → ["T87", "T108"], each once, as given (resolveCodes finds each card's own
 *  spelling, T771); the harness line in any case is "HARNESS". */
export const parseAfter = (text) => [...new Set(String(text ?? "").split(/[\s,]+/).map(s => s.trim()).filter(Boolean).map(s => (/^harness$/i.test(s) ? "HARNESS" : s)))];

/**
 * Codes as the PM typed them (`--after`, `--from`), each resolved to a known card as it is stored (T771): its exact
 * spelling first, else the one known code it matches in any case (t668a → T668a), else the taken card whose `was` it
 * is, in any case (T692 → T668a, taken `--as T668a`). { codes, unknown, ambiguous: [{ code, cards }] }: `codes` the
 * stored spellings, each once; a code matching two known cards in different cases (T5a and T5A) is ambiguous, never
 * picked.
 */
export function resolveCodes(given, { known = knownCodes(), taken = readJson(TAKEN, []) } = {}) {
  const codes = [], unknown = [], ambiguous = [];
  const low = (c) => String(c).toLowerCase();
  for (const code of given) {
    let cards = known.has(code) ? [code] : [...known].filter(k => low(k) === low(code));
    if (!cards.length) cards = [...new Set((Array.isArray(taken) ? taken : []).filter(t => t.id && t.was && low(t.was) === low(code)).map(t => t.id))];
    if (!cards.length) unknown.push(code);
    else if (cards.length > 1) ambiguous.push({ code, cards });
    else if (!codes.includes(cards[0])) codes.push(cards[0]);
  }
  return { codes, unknown, ambiguous };
}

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
 * its member reported it done, a done line in their inbox led by its code (or led by none, on its branch), with no send-back after it (an
 * answer with `back`: `reply --back`, or an unresolved rebase notice) and not older than the card's take (a reused code's old line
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
    const h = handoffs(box).cards.get(code);
    if (!h?.ready || (Date.parse(h.done.at) || 0) < since) continue;
    const at = Date.parse(h.ready.at) || 0;
    if (line && line.at >= at) continue;
    const branch = h.done.branch || branchOf(who) || "";
    line = { at, branch, who };
  }
  if (card?.closed) { const end = Date.parse(card.closed.at); return { code, state: "closed", at: line?.at ?? end, end, branch: "", who: "" }; }
  if (card?.finished || finished.has(code)) { const end = Date.parse(card?.finished?.at ?? mergedAt[code] ?? ""); return { code, state: "merged", at: line?.at ?? end, end, branch: "", who: "" }; }
  return line && { code, state: "done", ...line };
}

/** A time as the designer's clock reads it: "18:36". */
const clock = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };

/**
 * The held cards that are ready (T435): a hold the PM wrote whose every `--after` card is done
 * (blockerDone), or merged or closed for a `merged` hold (`--merged`). [{ id, item, blockers, at, reheld }]: `at` (ms) when the last of them got done, NaN when one's time isn't
 * known; `reheld` when the hold was written after that (a re-hold with new words: one with the same words keeps its
 * time, core/next.mjs). Also an automatic hold on shared files, once every card it shares one with is done and one branch
 * holds them all (T1038, stackOn): `base` is that branch, and `reheld` is never set, since no one chose to hold it. The
 * harness line's other holds and the capacity ones never are. Show only (D-T116): nothing here lifts or starts a card.
 */
export function readyHolds(list, facts = {}) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (item?.hold?.auto) {
      const { cards } = item.hold.auto, all = cards?.length ? [...new Set([...cards, ...(item.hold.was?.after ?? [])])].map(c => blockerDone(c, facts)) : [null];
      const blockers = all.every(Boolean) ? all.filter(b => b.state === "done") : [];
      const { base } = blockers.length ? stackOn(blockers.map(b => b.code), facts) : {};
      // held only since the last of them was done, when it was queued after that
      if (base) out.push({ id: item.id, item, blockers: blockers.map(b => ({ ...b, branch: b.branch === base ? base : "" })), base, at: Math.max(Date.parse(item.hold.at), ...blockers.map(b => b.at)), reheld: false });
      continue;
    }
    const after = item?.hold?.after ?? [];
    if (!after.length) continue;
    const blockers = after.map(c => blockerDone(c, facts));
    // a --merged hold (core/next.mjs) waits for the merge: a done that isn't merged yet doesn't make it ready
    if (!blockers.every(b => b && (!item.hold.merged || b.state !== "done"))) continue;
    const at = Math.max(...blockers.map(b => (item.hold.merged ? b.end : b.at)));
    out.push({ id: item.id, item, blockers, at, reheld: !(Date.parse(item.hold.at) <= at) });
  }
  return out;
}

/** The hold the PM wrote on a queued card, also while the harness line's own stands in for it (harnessHold's `was`). */
export const pmHold = (item) => (item?.hold?.auto ? item.hold.was : item?.hold);
/** A hold the PM wrote, as one thing to ring for (T887): when it was written and what it waits on. The check-in and the PM
 *  guard each say it is ready once per key, however its blockers go on (done, sent back, done again, merged). An automatic
 *  one's names its cards and its base (T1038); back on hold it is a new one (autoHold), so it rings again. */
export const holdKey = (hold) => [hold.at ?? "", (hold.auto?.cards ?? hold.after ?? []).join(","), ...(hold.merged ? ["merged"] : []), ...(hold.auto?.base ? [hold.auto.base] : [])].join(" ");
/** The hold a card is rung for: an automatic one that is ready (T1038), else the PM's (pmHold). */
export const rungHold = (item) => (item?.hold?.auto?.base ? item.hold : pmHold(item));

/** STATE's file of the ready holds the PM guard has asked about (T887): { <card>: holdKey }. */
export const READY_RUNG = "ready-rung.json";

/** The ready holds that can start now, in queue order (T887): not one held again since, nor one on the harness line (`line`)
 *  while the line has no room for it (harnessRoom) beside those named before it (T897), since its take would be refused.
 *  `ahead`: queued cards that start first. The automatic ones (T1038) come after the PM's, wherever they are in the queue,
 *  and after the cards with no hold (`free`): one that shares a file with any of those is left out, since whichever starts
 *  first has the other refused. */
export function startableHolds(list, facts = {}, room = harnessRoom, { ahead = [], free = list.filter(x => !x.hold), line = onHarnessLine } = {}) {
  const ready = readyHolds(list, facts).filter(r => !r.reheld), named = new Set(ahead), out = new Set();
  const add = (r) => {
    if (line(r.item) && room(r.item, { ahead: [...named].filter(line) })) return;
    if (r.base && [...named].some(x => firstOverlap(allTouches(r.item), allTouches(x)))) return;
    named.add(r.item);
    out.add(r);
  };
  ready.filter(r => !r.base).forEach(add);
  for (const x of free) named.add(x);
  ready.filter(r => r.base).forEach(add);
  return ready.filter(r => out.has(r));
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
  const bases = r.base ? [r.base] : [...new Set(r.blockers.filter(b => b.state === "done" && b.branch).map(b => b.branch))];
  const take = `ringmaster next take ${r.id}`;
  return bases.length
    ? `start it stacked: ${take}, then ringmaster team … --base ${bases.join(" (or ")}${bases.length > 1 ? ")" : ""}`
    : `start it: ${take}, then ringmaster team …`;
}

/** The cards in `list` that `x`, one with no number yet, could be: those with its time and text (T896). */
export const lookalikes = (list, x) => list.filter(y => y?.at === x.at && y?.text === x.text);
/** Queued card `x`, read earlier, in `list` as it is now (T896): by its id, else by its time and text; undefined when it's
 *  gone, or when two could be it. */
export const cardNow = (list, x) => {
  if (x.id) return list.find(y => y?.id === x.id);
  const same = lookalikes(list, x);
  return same.length === 1 ? same[0] : undefined;
};

/** next.json with its automatic holds brought up to date (written back when they changed). They are worked out from git,
 *  so outside the queue's lock (T896); each changed one is then put on the queue as it is under the lock, unless that
 *  card's hold was changed meanwhile. Returns the queue as it is then. With the queue busy nothing is written: the holds
 *  are only this caller's, and the next run writes them. How a hold lifted ("auto-hold", T1038) is logged only as it is
 *  written, or that next run would log it again. */
export function refreshNext(writeJson) {
  const list = readJson(NEXT, []);
  if (!Array.isArray(list)) return list;
  const holdOf = (x) => JSON.stringify(x?.hold ?? null), was = list.map(holdOf);
  const lifts = [];
  if (!refreshHolds(list, { log: e => (e.kind === "auto-hold" ? lifts.push(e) : append(DATA, e)) })) return list;
  try {
    return withQueueLock(DATA, () => {
      const now = readJson(NEXT, []);
      if (!Array.isArray(now)) return now;
      let changed = false;
      const written = new Set();
      list.forEach((x, i) => {
        const card = holdOf(x) === was[i] ? null : cardNow(now, x);
        if (!card || holdOf(card) !== was[i]) return;
        if (x.hold) card.hold = x.hold; else delete card.hold;
        changed = true;
        written.add(card.id);
      });
      if (changed) writeJson(NEXT, now);
      for (const e of lifts) if (written.has(e.code)) append(DATA, e);
      return now;
    });
  } catch (e) {
    if (!(e instanceof QueueBusy)) throw e;
    console.error("The queue is busy: its automatic holds weren't written; the next run writes them");
    return list;
  }
}

/* ---------------- the team's side (core/team.sh) ---------------- */

/** A task as `ringmaster team` was given it: a brief file (absolute, in the project or its data folder, or in git on main
 *  or on `branch`, whatever its extension, as team.sh's load_brief looks), else a paragraph. { file, text, codes }: a
 *  file's codes are its name's and title's; a paragraph's, the code it starts with. A brief only on the branch gives its
 *  name's alone: its member can edit the title, and a resume's stamp would then name another card, and its tier (an S
 *  one merges with no decide or look). So does the name of one gone from there; with a space in it, it reads as a
 *  paragraph, and a resume's stamp keeps the codes of the launch before (core/stamps.mjs, T923). */
export function readTask(task, branch) {
  const cands = path.isAbsolute(task) ? [task] : [path.join(PROJECT, task), path.join(DATA, task)];
  const file = cands.find(c => { try { return fs.statSync(c).isFile(); } catch { return false; } });
  if (file) { const text = fs.readFileSync(file, "utf8"); return { file, text, codes: briefCodes(file, text) }; }
  for (const ref of task ? ["main", ...(branch ? [branch] : [])] : []) {
    const text = git("show", "--end-of-options", `${ref}:${task}`);
    if (text) return { file: null, text, codes: briefCodes(task, ref === "main" ? text : "") };
  }
  const text = String(task).trim(), codes = leadingCodes(text).slice(0, 1);
  return { file: null, text, codes: codes.length || /\s/.test(text) ? codes : briefCodes(text, ""), paragraph: true };
}

/** The cards `ringmaster team`'s tasks name; a paragraph naming none takes the branch's codes. */
const codesOf = (branch, tasks) => tasks.flatMap(t => { const r = readTask(t, branch); return r.codes.length ? r.codes : branchCodes(branch); });

/** The tier `ringmaster team` opens a member with: the one tier of the cards its tasks name (a paragraph naming none
 *  takes the branch's codes). "" when the cards have none (taken before tiers, or not from the queue). Throws when the
 *  tasks mix tiers. */
export function teamTier(branch, tasks, taken = readJson(TAKEN, [])) {
  const codes = codesOf(branch, tasks);
  const tiers = [...new Set(codes.map(c => takenCard(c, taken)?.tier ?? ""))];
  if (tiers.length > 1) throw new Error(`the tasks' cards have different tiers (${codes.map(c => `${c} ${takenCard(c, taken)?.tier ?? "none"}`).join(", ")}); only S cards go together`);
  return tiers[0] ?? "";
}

/** The card's { agent, model, effort } pick `ringmaster team` opens a member with (T407, T408).
 *  Throws when batched tasks mix agents, models, or efforts. */
export function teamPick(branch, tasks, taken = readJson(TAKEN, [])) {
  const codes = codesOf(branch, tasks);
  const cards = codes.map(c => ({ c, t: takenCard(c, taken) }));
  const agents = [...new Set(cards.map(({ t }) => t?.agent ?? ""))];
  if (agents.length > 1) throw new Error(`the tasks' cards have different agents (${cards.map(({ c, t }) => `${c} ${t?.agent || "default"}`).join(", ")}); only cards on the same agent go together`);
  const models = [...new Set(cards.map(({ t }) => t?.model ?? ""))];
  if (models.length > 1) throw new Error(`the tasks' cards have different models (${cards.map(({ c, t }) => `${c} ${t?.model || "default"}`).join(", ")}); only cards on the same model go together`);
  const efforts = [...new Set(cards.map(({ t }) => t?.effort ?? ""))];
  if (efforts.length > 1) throw new Error(`the tasks' cards have different efforts (${cards.map(({ c, t }) => `${c} ${t?.effort || "default"}`).join(", ")}); only cards on the same effort go together`);
  // who picked the model (T562): "designer" only when every card with a model records the designer's board pick
  const modelBy = models[0] && cards.every(({ t }) => !t?.model || t.modelBy === "designer") ? "designer" : "";
  const agentBy = agents[0] && cards.every(({ t }) => t?.agentBy === "designer") ? "designer" : "";
  return { agent: agents[0] ?? "", model: models[0] ?? "", effort: efforts[0] ?? "", modelBy, agentBy, codes };
}

/** The cards in `file` (next.json, taken.json), for a check that can't pass on a list it didn't read: no file is an empty
 *  list; one that can't be read, or isn't a list, throws, saying `what` can't be checked. */
function listOrThrow(file, what) {
  const no = (why) => new Error(`${file} ${why}, so ${what} can't be checked: nothing started. Repair it, then start the member`);
  let list;
  try { list = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return []; throw no(e instanceof SyntaxError ? "isn't JSON" : `can't be read (${e.code ?? e.message})`); }
  if (!Array.isArray(list)) throw no("isn't a list");
  return list;
}
/** `git`, for the same checks: a command that fails throws, where git() answers "". */
function gitOrThrow(...a) {
  try { return execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim(); }
  catch (e) { throw new Error(`git ${a[0]} failed (${String(e.stderr || e.message).trim().split("\n")[0]}), so what is running beside the card can't be checked: nothing started. Repair it, then start the member`); }
}
const queueOrThrow = () => listOrThrow(NEXT, "whether the card is still in Queued");
const takenOrThrow = () => listOrThrow(TAKEN, "what is running beside the card");

/** Throws when a card of a fresh start's tasks is still in Queued and not taken (T897): its member would build a card the
 *  board shows as waiting, outside the harness line's count and every overlap check. */
export function refuseUntaken(branch, tasks, { taken = takenOrThrow(), queue = queueOrThrow() } = {}) {
  const has = (list, c) => Array.isArray(list) && list.some(t => t?.id === c && !t.closed && !t.finished);
  // every code a paragraph starts with ("T7, T8: …"), where the rest of team reads only the first, and a branch's brief's
  // title, which the rest doesn't trust: here one more code can only refuse
  const more = tasks.flatMap(t => { const r = readTask(t, branch); return r.paragraph ? leadingCodes(r.text) : briefCodes(t, r.text); });
  const ids = [...new Set([...codesOf(branch, tasks), ...more])].filter(c => has(queue, c) && !has(taken, c));
  if (ids.length) throw new Error(`${ids.join(" and ")} ${ids.length === 1 ? "is" : "are"} still in Queued, so nothing counts ${ids.length === 1 ? "it" : "them"} as started: take ${ids.length === 1 ? "it" : "each"} first (${ids.map(c => `ringmaster next take ${c} --tier <S|V|L|H>`).join("; ")}), then start the member`);
}

/** What one of `ringmaster team`'s tasks starts: { ids, touches }, its cards and the files its brief and they name. */
function startOf(branch, task, taken) {
  const ids = codesOf(branch, [task]);
  return { ids, touches: [...new Set([...briefTouches(readTask(task, branch).text, takenCard(ids[0], taken)?.tier), ...ids.flatMap(c => allTouches(takenCard(c, taken) ?? { id: c }))])] };
}
/** The files a launch's tasks name, for its stamp (core/stamps.mjs): a later start reads them there (T962). */
export const launchTouches = (branch, tasks, taken = readJson(TAKEN, [])) => [...new Set(tasks.flatMap(t => startOf(branch, t, taken).touches))];
/** The Touches a running card was launched with on `branch`, by its latest stamp that has them. A launch from before T962
 *  has none: its card's own Touches and its brief in tasks/ are read then, as they are beside a stamp too. */
const stampedTouches = (branch, id, events) => events.filter(e => e?.kind === "launched" && e.branch === branch && e.codes?.includes(id) && Array.isArray(e.touches)).at(-1)?.touches ?? [];

/** `branch` and every branch it is stacked on, through `base` when it isn't recorded as stacked yet. */
function stackOf(branch, base = liveBase(branch)) {
  const out = new Set([branch]);
  for (let b = base; b && !out.has(b); b = liveBase(b)) out.add(b);
  return out;
}

/**
 * Throws when a fresh start's Touches overlap a running card's, as refreshHolds works overlaps out (T962: T954 and T955
 * started beside T803 on core/board/actions.mjs, and nothing said so). A running card is one with a branch
 * (runningBranches): one only taken counts once it starts, or two taken together would each refuse the other. What it
 * touches is what its branch changes itself (ownFiles, so not its base's files) and its Touches, those it was launched
 * with included (stampedTouches). Left out: the branches this one is stacked on (`base`, ringmaster team's --base, and
 * that one's own), whose changes it holds, and those stacked on it; never another card on the same base. A brief whose
 * cards all run on this branch already is no new overlap, nor is one whose cards all run on the branch it is compared
 * with; each other brief of a batch is checked. Git failing refuses the start: an empty answer would read as nothing
 * running.
 */
export function refuseOverlap(branch, tasks, { base = "", taken = takenOrThrow(), events = readEvents(DATA), running = runningBranches({ running: runningCards(taken), events }) } = {}) {
  const here = running.filter(x => x.branch === branch).flatMap(x => x.ids);
  const starts = tasks.map(t => startOf(branch, t, taken)).filter(s => s.touches.length && !(s.ids.length && s.ids.every(c => here.includes(c))));
  if (!starts.length) return;
  gitOrThrow("for-each-ref", "refs/heads"); // the branch lookups above read a git that fails as no such branch
  const under = stackOf(branch, base || undefined);
  const shared = running.filter(x => !under.has(x.branch) && !stackOf(x.branch).has(branch)).flatMap(x => {
    const theirs = [...ownFiles(x.branch, x.base, gitOrThrow), ...x.ids.flatMap(c => [...allTouches(takenCard(c, taken)), ...stampedTouches(x.branch, c, events)])];
    const hits = starts.filter(s => !(s.ids.length && s.ids.every(c => x.ids.includes(c))))
      .map(s => ({ ids: s.ids, files: s.touches.map(p => firstOverlap([p], theirs)).filter(Boolean) })).filter(h => h.files.length);
    return hits.length ? [{ ...x, ids: hits.flatMap(h => h.ids), files: [...new Set(hits.flatMap(h => h.files))], name: x.ids.join("+") }] : [];
  });
  if (!shared.length) return;
  const more = (fs) => (fs.length > OVERLAP_FILES ? `, +${fs.length - OVERLAP_FILES} more` : "");
  const who = shared.map(x => `${x.name} (${x.branch}) on ${x.files.slice(0, OVERLAP_FILES).join(", ")}${more(x.files)}`).join(" and ");
  // a base helps only when it holds every one of them, and what this start is stacked on already
  const on = shared.find(x => { const s = stackOf(x.branch); return shared.every(y => s.has(y.branch)) && (!base || s.has(base)); });
  const wait = `once ${shared.map(x => x.name).join(" and ")} ${shared.length > 1 ? "land" : "lands"}`;
  const ids = [...new Set(shared.flatMap(x => x.ids))];
  throw new Error(`${ids.join("+") || branch}'s Touches overlap running work: ${who}. Nothing started: ${on ? `stack it with --base ${on.branch}${on.built ? "" : ` once ${on.name} is done`}, or run this again ${wait}` : `run this again ${wait}`}`);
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
    const r = readTask(t, branch);
    const missing = [!/(^|\s)(\*\*)?Done =/m.test(ownWords(r.text)) && "Done =", !parseTouches(r.text, { small: true }).length && "Touches:"].filter(Boolean);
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
//   node core/tiers.mjs pick <branch> <task…>    agent, model, effort, modelBy, agentBy, card IDs
//   node core/tiers.mjs untaken <branch> <task…> [--base <branch>]   refuses (exit 1) when one of their cards is still in
//                                                Queued, or names a file a running card changes (T962), --base's aside
//   node core/tiers.mjs small <branch> <task…>   an S card's brief files, one a line (paragraphs written to tasks/)
if (isMain(import.meta.url)) {
  const [cmd, branch, ...tasks] = process.argv.slice(2);
  const base = cmd === "untaken" && tasks.at(-2) === "--base" ? tasks.splice(-2)[1] : "";
  try {
    if (cmd === "tier" && branch && tasks.length) console.log(teamTier(branch, tasks));
    else if (cmd === "pick" && branch && tasks.length) {
      // a decide's pick (T782) counts only while that decide still holds, and the designer's own only as signed (T803):
      // re-checked at every start, fresh or resumed
      const taken = readJson(TAKEN, []).map(t => { const h = heldPick(t); if (h.why) console.error(`ringmaster team: ${h.why}`); return h.card; });
      const p = teamPick(branch, tasks, taken); console.log(`${p.agent}\n${p.model}\n${p.effort}\n${p.modelBy}\n${p.agentBy}\n${p.codes.join(", ")}`); }
    else if (cmd === "untaken" && branch && tasks.length) { refuseUntaken(branch, tasks); refuseOverlap(branch, tasks, { base }); }
    else if (cmd === "small" && branch && tasks.length) console.log(smallBriefs(branch, tasks).join("\n"));
    else { console.error("usage: node core/tiers.mjs tier|pick|untaken|small <branch> <task…>"); process.exit(2); }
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

/* ---------------- comment-only changes (T602, D-effq B) ---------------- */

/** The languages whose comments codeLines tells apart. */
export const COMMENT_LANGS = /\.(mjs|js|ts|tsx)$/;
const TEST_FILE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
/**
 * A JS/TS file's code with its comments taken out, line by line (a comment's newlines kept, so lines stay lines; a
 * one-line block comment stands as a space), each line's end trimmed. Strings and templates (with their ${…}) are
 * read as code. null when the scan can't be sure where the comments are (T602 review 3: no regex/division guessing):
 * any `/` in code that doesn't start `//` or `/*` (a division or a regex alike), JSX in a .tsx (its text can hold `//`),
 * a \r, U+2028 or U+2029 anywhere (they end lines too), something left open, or a stray brace.
 */
export function codeLines(text, file = "x.mjs") {
  const src = String(text ?? ""), n = src.length, out = [];
  if (/[\r\u2028\u2029]/.test(src)) return null;
  const tsx = /\.tsx$/.test(file);
  let line = "", i = 0;
  const stack = [];                  // per open template: the depth of `{` inside its current ${…}
  const push = (c) => { if (c === "\n") { out.push(line.trimEnd()); line = ""; } else line += c; };
  if (src.startsWith("#!")) { while (i < n && src[i] !== "\n") push(src[i++]); }
  // a template's literal part, from i (just past its ` or }), to its end (`) or its next ${; false when left open
  const template = () => {
    while (i < n) {
      const c = src[i];
      if (c === "\\") { push(c); push(src[i + 1] ?? ""); i += 2; continue; }
      if (c === "`") { push(c); i++; return true; }
      if (c === "$" && src[i + 1] === "{") { push("$"); push("{"); i += 2; stack.push(0); return true; }
      push(c); i++;
    }
    return false;
  };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) return null;
      const body = src.slice(i + 2, end);
      if (body.includes("\n")) { for (const ch of body) if (ch === "\n") push("\n"); } else push(" ");
      i = end + 2; continue;
    }
    // any other / is a division or a regex, and a regex can hold // or /*: can't tell
    if (c === "/") return null;
    if (c === "'" || c === '"') {
      push(c); i++;
      for (;;) {
        if (i >= n || src[i] === "\n") return null;
        if (src[i] === "\\") { push(src[i]); push(src[i + 1] ?? ""); i += 2; continue; }
        const ch = src[i++]; push(ch);
        if (ch === c) break;
      }
      continue;
    }
    if (c === "`") { push(c); i++; if (!template()) return null; continue; }
    if (tsx && c === "<" && /[A-Za-z>]/.test(d ?? "")) return null;
    if (c === "{") { if (stack.length) stack[stack.length - 1]++; push(c); i++; continue; }
    if (c === "}") {
      if (stack.length && stack[stack.length - 1] === 0) { stack.pop(); push(c); i++; if (!template()) return null; continue; }
      if (stack.length) stack[stack.length - 1]--;
      push(c); i++; continue;
    }
    push(c); i++;
  }
  if (stack.length) return null;
  out.push(line.trimEnd());
  return out;
}

/** Whether a file's change from `before` to `after` is only comments and blank lines (T602): the same code lines, in
 *  order, once comments and blank lines are gone. false when either side can't be scanned (codeLines' null). */
export function commentOnly(before, after, file) {
  if (!COMMENT_LANGS.test(file)) return false;
  const a = codeLines(before, file), b = codeLines(after, file);
  if (!a || !b) return false;
  const code = (ls) => ls.filter(l => l.trim());
  const x = code(a), y = code(b);
  return x.length === y.length && x.every((l, k) => l === y[k]);
}

/** Whether a harness file may change by comments alone and still be S (T602): a JS/TS file outside GUARD_PATHS and
 *  HARNESS_FILES, not a test. */
export const commentable = (f) => COMMENT_LANGS.test(f) && !isGuard(f) && !HARNESS_FILES.test(path.basename(f)) && !TEST_FILE.test(f) && !f.includes(" => ");

/** A file's change on `ref` against its merge base with main is comment-only (commentOnly; a file missing on a side
 *  reads as empty). */
export function commentOnlyAt(ref, file) {
  if (!commentable(file)) return false;
  const base = git("merge-base", "main", ref);
  if (!base) return false;
  return commentOnly(git("show", `${base}:${file}`), git("show", `${ref}:${file}`), file);
}

/** Why a branch's real diff isn't an S merge (T104: the diff, not the label): a harness path, a guard file or a
 *  lockfile in it, or more than S_LINES changed lines per fix. [] when it is small. A harness file whose change is only
 *  comments (`isComments(file)`, T602: commentOnlyAt) doesn't count as a harness path; its lines still count. */
export function notSmall(diff, fixes = 1, isComments = () => false) {
  const why = [];
  const guard = diff.filter(d => isGuard(d.file)).map(d => d.file);
  const harness = diff.filter(d => isHarness(d.file) && !isGuard(d.file) && !(commentable(d.file) && isComments(d.file))).map(d => d.file);
  const locks = diff.filter(d => isLockfile(d.file)).map(d => d.file);
  if (guard.length) why.push(`it touches guard files (${guard.join(", ")}), H at any size`);
  if (harness.length) why.push(`it touches harness paths (${harness.join(", ")})`);
  if (locks.length) why.push(`it changes lockfiles (${locks.join(", ")})`);
  const lines = diff.filter(d => !isLockfile(d.file)).reduce((n, d) => n + d.lines, 0);
  if (lines > S_LINES * fixes) why.push(`${lines} changed lines, over ${S_LINES * fixes} (${S_LINES} a fix, ${fixes} fix${fixes === 1 ? "" : "es"})`);
  return why;
}

