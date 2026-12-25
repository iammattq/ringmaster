#!/usr/bin/env node
// The look gate. A `look` item on the designer's board must say what was checked and against what:
//   branch      the branch the look shows
//   verifiedAt  that branch's head commit when it was checked (a look goes stale when the branch moves on, except by
//               merges of main whose conflict fix touches only conflicted files none of which the pictures show, T519)
//   screenshot  a capture taken after that commit, not used by any other look
//   target      the reference it was compared against (a path in the project, or a URL)
// The PM adds looks only through this script; pm-guard blocks while any look fails, and the board hides failing ones.
//
//   ringmaster looks add '{"id":"L206","title":"…","what":"…","link":"…","branch":"feat/x","screenshot":"…","target":"…"}'
//        checks the look, stamps verifiedAt with the branch head, and appends it to decisions.json. A visual decision's
//        look adds `"for":"D288"`, a decide on the queue: the board pins the look over it and they're answered together
//   A look whose branch (or, with `for`, its decide's) is stacked on one (T125) that isn't in main and has no approved
//        merge on the queue is refused (T373): its merge would stop there (core/stack.mjs, the rule `ringmaster merge`'s
//        guard applies), naming the base and its state: unmerged, sent back, or no merge on the queue
//   ringmaster looks add '<json>' --capture <path>   the same, with the capture as its screenshot (T65): verifiedAt is
//        always the branch's head, so the look needs only id, what, branch and target besides. With no target, the
//        capture's `-before.png` beside it is the target when it exists (T142: x.png or x-after.png → x-before.png)
//   ringmaster looks add --file <path> [flags]   the same, its JSON read from a file (T905: quotes in the words cost tries): a
//        regular file or the shell's own <(…), at most 1 MB (T928)
//   A target is a file (in the project, or absolute) or a URL: anything else, prose included, is refused
//   The target is an image file (png, jpg or webp), the before of the same frame (T176, D-beforeAfter): the same frame
//        taken on main (or the reference the work copies) at the same size, theme, state and scroll. A look with no
//        before (a brand-new screen) says why in "noBefore": "<why>"; its target may then be any file or URL, and the
//        why is added to its `what` so the designer sees it. Before and after of different pixel sizes are refused
//        (T245, finding 5) unless `--sizes-differ "<why>"` is given: the why goes on the end of the look's `what`
//   A PNG screenshot that is mostly one colour (BLANK_SHARE of its pixels or more: a black or blank frame) is refused
//        (T245, L-T241's black thumbnail). JPEG and WebP screenshots, and PNGs it can't decode, aren't checked
//   `reference` (optional, T242): true when the target is a design the work copies rather than main's before; the
//        board then labels it Reference instead of Before. true or false, nothing else
//   ringmaster looks add '<json>' [--capture <path>] --relook <L-id>   a re-look (T152): the screenshot may be one the
//        earlier look <L-id> used, or (naming the look's own id) one taken before the branch's last commits, when no
//        commit since the commit it was checked at touches a rendered file (board/: the board's code, its @levain pins
//        and lockfile; in ringmaster's own tree also every file the page loads, below). The commits are counted from
//        <L-id>'s verified head (recorded at each add), else from the
//        newest branch commit no newer than the screenshot; a rebased commit with the same patch as before isn't
//        counted. It names the commits it let through, or refuses naming the commit that touched what.
//   A screenshot older than the head commit (T366) passes without --relook, in ringmaster's own tree (one with
//        core/board/server.mjs), when no commit after it touches a file the page loads: board/ less its capture scripts
//        (board/e2e/), the files the server reads at run time (.ringmaster/config.json, through paths.mjs, and the root
//        package.json, whose version the page shows), and every file outside board/ that board/'s code or the board
//        server (the page's data) imports, followed import by import at the head (relative imports only: import,
//        export … from, import()). "Since" is from the screenshot's base, the newest first-parent ancestor of the head
//        no newer than it: whatever the base-to-head diff changes counts, merges of main and conflict fixes included.
//        Otherwise it is refused naming the newest commit that did. In another project's tree the page's files aren't known, so a
//        screenshot older than the head is refused as before (unless only capture scripts changed since)
//   `recording` (optional, T221): a motion look's .webm, .mp4 or .gif (in the project, or absolute); with none, the first
//        such file its link, links or what names is taken. The board plays it on the look's card, muted and looping,
//        with the screenshot as its poster
//   A look with `branch` needs `kind` (T163, D-T163kind): "fix", "feature" or "breaking", the kind of the done line its
//        merge writes on "Good". A look with `for` takes its decide's, so needs its own only when the decide has none
//   `feature` (optional, as a decide's, T195): the feature the look shows. Its earlier Needs-work notes still open in the
//        ledger (a look answered "Needs work: <notes>" is recorded there by `ringmaster answer`) are printed, and the look
//        is refused without `"answers": "<how it addresses them>"`, which goes on the end of its what; it is stamped
//        `answering` with those notes' ids, and its Good closes them (marks them superseded by it). Under the catch-all
//        feature "General" only notes of the look's own lineage count (T202): its code's, its for-decide's or its branch's,
//        which count under any feature
//   A look whose feature has a settled decision near it (its title and what) that the designer answered against the PM's
//        rec (another option, None, Stop or another round) is refused without `"meets": "D-xxx: <how it differs from what
//        was rejected>"` (a list for several; a look `for` a decide may use the decide's), which goes on the end of its what (T202)
//   `link`: a path in the project that exists is turned into its file:// link (T239)
//   `options` with `rec` (T239, a look without `for`): the choices the look shows, `rec` one of them. The board lists them
//        under the look: Good answers with the rec (its answer stays "Good", so a look with `branch` merges on it as any
//        other), and another option answers with that option's words, which rings the PM and never merges
//   ringmaster looks edit <id> [--title <t>] [--what <w>]   rewords a look in place (T168): nothing else changes
//   Every refusal exits 1 with its reason on stderr (T221); a refused look `for` a queued decide also names that decide as
//        out of step (it went up first and now stands without its look)
//   A study look (T297, D-T297): `"study": true`, a page the designer opens rather than a capture of built work (an
//        HTML report, a design study, a comparison). Its `link` is the page's preview address, which `ringmaster previews
//        publish <name> <folder>` prints; the page must be up (its index.html in the previews folder). It has no
//        screenshot, target, branch, noBefore, recording or reference, and no --capture or --relook; the board's card
//        opens its link. The gate fails it once its page is gone
//   An image card's look (T420, D-imgproc: its id's, for-decide's or branch's card has an `Image reference:` brief line,
//        core/image-card.mjs) puts the picture beside the designer's reference: its target is the reference (filled in
//        when it has none; `reference` true; before and after may differ in size), `phone` is a capture of the picture
//        in the real card at phone size (portrait, PHONE_MAX px wide or less, not blank), and a look whose link is a page has
//        `still`, a static image of it. A study look on an image card is refused: the board shows the pair only on a capture look
//   ringmaster looks check     prints {"ok":[ids],"bad":{id: reason}} for the looks on the queue
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { ANSWERS, LEDGER, PROJECT as REPO, QUEUE, STATE, lookAt, lookRow, needProject, projectPaths, rel, stateFor, tidyLooks } from "./paths.mjs";
import { lookConcepts } from "./concepts.mjs";
import { briefPath, imageCardOf } from "./image-card.mjs";
import { formatEntry, isUnknown, lineage, meetsNote, nearest, notesFor, turnedDownNear } from "./ledger.mjs";
import { fileLink, isMain, readJson, writeJson } from "./queue-lib.mjs";
import { KINDS } from "./done.mjs";
import { AREAS, AREA_QUOTED } from "./metrics-events.mjs";
import { previewOf, previewsDir, published } from "./previews.mjs";
import { lookCode, pageAt, studyPage } from "./study-first.mjs";
import { headOf } from "./merge-heads.mjs";
import { marked } from "./memo.mjs";
import { fileMark, refStamp } from "./ref-stamp.mjs";
import { inferArea } from "./fix-area.mjs";
import { checkSecurityReview, outsideFindings, outsideRefusal } from "./security-review.mjs";
import { fullHead, reviewOf } from "./reviewed.mjs";
import { mainMergedIn } from "./notices.mjs";
import { lookApproves, pressHome, stackRefusal } from "./stack.mjs";
import { checkPress, onlyMainMerged } from "./press-sign.mjs";

/** Everything wrong with a question or a look, said in one refusal (T887: seven asks in a row were each refused for one more
 *  thing): the one problem as it reads, or a numbered list. `problems` keeps them apart. */
export class Refused extends Error {
  constructor(problems) {
    super(problems.length === 1 ? problems[0] : `${problems.length} things to fix (all of them, so one more try is enough):\n${problems.map((p, i) => `${i + 1}. ${p}`).join("\n")}`);
    this.problems = problems;
  }
}
/** A list of problems, and `attempt`: runs a check that throws, keeps what it threw, and goes on with `otherwise`. */
export function collector() {
  const problems = [];
  return { problems, attempt: (check, otherwise) => { try { return check(); } catch (e) { problems.push(...(e?.problems ?? [String(e?.message ?? e)])); return otherwise; } } };
}

/** Check the exact commit the question or look will carry, and that `items` ({ decide, look }) list what the safety review
 *  left open outside the change (T898). */
export function checkPostingReview(id, branch, head, items) {
  if (!head) throw new Error(`branch ${branch} not found: ${id} not added`);
  try { checkSecurityReview(branch, head, items); }
  catch (e) {
    // Only a missing review calls for running one. Keep merge's advice for every other failure.
    const reason = e.message.replace(/^(missing .+ security review for .+\. Run ringmaster security-review \S+) in its worktree$/,
      "$1 in the member's copy of the code, then record the reviewer's verdict before asking");
    throw new Error(`${id} not added: ${reason}`);
  }
}

const SEEN = STATE + "/look-screenshots.json";
/** Each look's branch and verified head as it was added (T152): a later --relook counts commits from there. */
const HEADS = STATE + "/look-heads.json";
/** A path whose change can change what a look shows: the board's code, its package pins and lockfile; not its capture
 *  scripts (board/e2e/, T245). */
const RENDERED = /^board\/(?!e2e\/)/;

function gitIn(root, ...args) {
  try { return gitOrThrow(root, ...args); } catch { return ""; }
}
/** The same, but a git that fails throws: for a caller to whom "" means an empty history. */
function gitOrThrow(root, ...args) {
  const r = spawnSync("git", ["-c", "core.quotePath=false", "-C", root, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]}: ${r.error?.message ?? (r.stderr.trim().split("\n")[0] || `exit ${r.status}`)}`);
  return r.stdout.trim();
}
const git = (...args) => gitIn(REPO, ...args);
const local = p => (p.startsWith("file://") ? p.slice(7) : p);
/** A look's file as a full path: from the project, `~/…` or full (T314, paths.mjs lookAt). */
const absIn = (root, p) => lookAt(p, root);
const abs = p => absIn(REPO, p);
const digest = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

/**
 * The commits on `head` that `base` doesn't have, each with the rendered files it touches: [{ sha, subject, rendered }]
 * (rendered: board/ less its capture scripts, or what `drawn` says).
 * A commit with the same patch as one on base's side (a rebase) isn't listed; merges aren't, their commits are. null when
 * base or head isn't a commit here.
 */
export function commitsSince(root, base, head, drawn = f => RENDERED.test(f)) {
  const git = (...a) => gitIn(root, ...a);
  if (!git("rev-parse", "--verify", "--quiet", `${base}^{commit}`) || !git("rev-parse", "--verify", "--quiet", `${head}^{commit}`)) return null;
  const out = git("log", "--cherry-pick", "--right-only", "--no-merges", "--format=%x00%h %s", "--name-only", `${base}...${head}`);
  return out.split("\0").filter(x => x.trim()).map(block => {
    const [line, ...files] = block.split("\n").filter(Boolean);
    const [sha, ...subject] = line.split(" ");
    return { sha, subject: subject.join(" "), rendered: files.filter(drawn) };
  });
}
/** Capture scripts (T245): a commit touching only these after the screenshot (the script that took it, committed after)
 *  doesn't make the screenshot stale. */
const CAPTURE = /^board\/e2e\//;
/** Whether every commit on `head` committed after `ms` touches only capture scripts (and at least one does). */
function captureOnlySince(root, head, ms) {
  const out = gitIn(root, "log", "--no-merges", "--format=%x00%ct", "--name-only", `--since=@${Math.floor(ms / 1000)}`, head);
  const later = out.split("\0").filter(x => x.trim()).map(b => b.split("\n").filter(Boolean)).filter(([ct]) => Number(ct) * 1000 > ms);
  return later.length > 0 && later.every(([, ...files]) => files.length > 0 && files.every(f => CAPTURE.test(f)));
}
/** The picture files (full paths) taken before a later commit on `head` that isn't on main and touches a page, in board/
 *  (less its capture scripts) or site/ (less its capture, build and deploy scripts) (T887): null, or { frames, sha, subject, touched } with the newest such commit. A
 *  merge counts by the files its conflict fix changed. Throws when there is no `base` to compare with (T907), or git
 *  can't read the branch's history. */
export function capturesBehind(root, files, head = "HEAD", base = "main") {
  if (!files.length) return null;
  if (!gitIn(root, "rev-parse", "--verify", "--quiet", `${base}^{commit}`)) throw new Error(`${base} isn't a commit in ${root}, so there is no history to compare with`);
  const page = f => RENDERED.test(f) || /^site\/(?!(?:capture|storyboard|build|deploy)\b[^/]*$)/.test(f);
  const commit = gitOrThrow(root, "log", "--cc", "--format=%x00%ct %h %s", "--name-only", `${base}..${head}`).split("\0").filter(x => x.trim()).map(block => {
    const [line, ...names] = block.split("\n").filter(Boolean), [, at, sha, subject] = /^(\d+) (\S+) ?(.*)$/.exec(line);
    return { at: Number(at) * 1000, sha, subject, touched: names.filter(page) };
  }).filter(c => c.touched.length).sort((a, b) => b.at - a.at)[0];
  const frames = commit ? files.filter(f => fs.statSync(f).mtimeMs < commit.at) : [];
  return frames.length ? { frames, sha: commit.sha, subject: commit.subject, touched: commit.touched } : null;
}
/** The most `--file` reads (T928). */
const FILE_MAX = 1024 * 1024;
/** The text of `file` for `--file` (T928): a regular file, not a link to one, or the pipe the shell opens for `<(…)`, which
 *  arrives as /dev/fd/<n> (or /proc/self/fd/<n>), already open here as <n>. Nothing else is read: a named pipe would wait
 *  for a writer, a device might never end. Throws what is wrong with it. */
function readItemFile(file) {
  const n = Number(/^\/(?:dev|proc\/self)\/fd\/(\d+)$/.exec(file)?.[1] ?? 0), shells = n > 2; // 0 to 2 are the command's own
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants, odd = new Error(`${file} isn't a regular file`);
  let fd;
  try { fd = shells ? n : fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK); }
  catch (e) { throw e.code === "ELOOP" || e.code === "ENXIO" ? odd : new Error(`can't read ${file}: ${e.code === "ENOENT" ? "no such file" : e.code}`); }
  try {
    const is = fs.fstatSync(fd);
    if (!(shells ? is.isFIFO() : is.isFile())) throw odd;
    const all = Buffer.alloc(FILE_MAX + 1);
    let size = 0, got;
    while (size < all.length && (got = fs.readSync(fd, all, size, all.length - size, null))) size += got;
    if (size > FILE_MAX) throw new Error(`${file} is over 1 MB, too big for an item`);
    return all.toString("utf8", 0, size);
  } catch (e) { throw e.code ? new Error(`can't read ${file}: ${e.code}`) : e; }
  finally { if (!shells) fs.closeSync(fd); }
}
const SCALAR = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y, ESCAPE = /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/y;
/** Where `text`, which JSON.parse refused, stops being JSON: "line 3, column 8" (T928). JSON.parse's own message quotes the
 *  text, and then names no place. */
function jsonBreak(text) {
  const open = []; // the closing brackets still to come
  let i = 0, next = "value"; // what may stand here: a "value", a "key", or what comes "after" a value
  const take = re => { re.lastIndex = i; if (!re.test(text)) return false; i = re.lastIndex; return true; };
  const space = () => { while (i < text.length && " \t\n\r".includes(text[i])) i++; };
  const string = () => {
    if (text[i] !== '"') return false;
    for (i++; text[i] !== '"';) { if (!(text[i] >= " ")) return false; if (text[i] !== "\\") i++; else if (!take(ESCAPE)) return false; }
    return !!++i;
  };
  for (let first = false; ; ) { // first: just inside an opening bracket, which may close at once
    space();
    const c = text[i], close = c !== undefined && c === open.at(-1);
    if (close && (first || next === "after")) { open.pop(); i++; next = "after"; first = false; }
    else if (next === "after") { if (c !== "," || !open.length) break; i++; next = open.at(-1) === "}" ? "key" : "value"; }
    else if (next === "key") { first = false; if (!string()) break; space(); if (text[i] !== ":") break; i++; next = "value"; }
    else if (c === "{" || c === "[") { open.push(c === "{" ? "}" : "]"); i++; next = c === "{" ? "key" : "value"; first = true; }
    else { first = false; if (!(c === '"' ? string() : take(SCALAR))) break; next = "after"; }
  }
  const lines = text.slice(0, i).split("\n");
  return `line ${lines.length}, column ${lines.at(-1).length + 1}`;
}
/** `--file <path>` (T905): the file's JSON text put in `args` at `at`, where the same JSON stands when it's typed on the line,
 *  so what follows is one path for both. Returns what is wrong with it, or "". */
export function jsonFromFile(args, at) {
  const i = args.indexOf("--file");
  if (i < 0) return "";
  const [, file] = args.splice(i, 2);
  if (!file || file.startsWith("--")) return "--file needs the path of a file with the item's JSON";
  if (args[at] !== undefined) return "give the item's JSON on the line or with --file, not both";
  let text;
  try { text = readItemFile(file); } catch (e) { return e.message; }
  try { JSON.parse(text); } catch { return `${file} isn't valid JSON: it breaks at ${jsonBreak(text)}`; }
  args[at] = text;
  return "";
}
/** Why a re-look's commits since its base rule it out (a commit touched a rendered file), or "". */
function relookProblem(look, head, root) {
  const commits = commitsSince(root, look.relook.base, head, drawnIn(root, head));
  if (!commits) return `re-look of ${look.relook.of}: its base ${look.relook.base} isn't a commit here`;
  const r = commits.find(c => c.rendered.length);
  return r ? `re-look of ${look.relook.of}: ${r.sha} (${r.subject}) touches ${listed(r.rendered)}, after the screenshot` : "";
}
const listed = files => `${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`;

/** The page's entry outside board/ (T366): the board server, whose modules make the data the page draws. Its presence
 *  marks ringmaster's own tree, the one tree whose page the gate knows. */
const SERVER = "core/board/server.mjs";
/** Files the board server reads at run time and shows from (T366 review 1): the project's config (paths.mjs) and the
 *  root package.json (server.mjs's ownVersion, the version on the page). */
const RUNTIME = [".ringmaster/config.json", "package.json"];
const CODE = /\.(?:[cm]?js|jsx?|tsx?|html)$/;
/** The specifiers of a file's relative imports: import … from, export … from, a bare import, import(). */
const IMPORT = /\b(?:import|export)\s*(?:[^'"`;()]*?\sfrom\s*)?["'](\.{1,2}\/[^"']+)["']|\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
const pageCache = new Map();
/**
 * The files that can change what the board page draws at commit `head` (T366), or null when `head` isn't ringmaster's
 * tree (no core/board/server.mjs): every code file in board/ but its capture scripts, the server, the files it reads at
 * run time (.ringmaster/config.json, the root package.json), and every file they
 * import, followed import by import (relative imports only; a type-only .d.ts never ships, so it isn't followed). Kept per
 * root and head, since the board checks every look on every poll.
 */
export function pageFiles(root, head) {
  const key = `${root}\0${head}`;
  if (pageCache.has(key)) return pageCache.get(key);
  const tree = new Set(gitIn(root, "ls-tree", "-r", "--name-only", head).split("\n").filter(Boolean));
  let page = null;
  if (tree.has(SERVER)) {
    page = new Set();
    let wave = [SERVER, ...RUNTIME.filter(f => tree.has(f)), ...[...tree].filter(f => RENDERED.test(f) && CODE.test(f))];
    while (wave.length) {
      for (const f of wave) page.add(f);
      const next = new Set();
      for (const [f, src] of blobs(root, head, wave)) {
        for (const m of src.matchAll(IMPORT)) {
          const to = resolveIn(tree, f, m[1] ?? m[2]);
          if (to && !page.has(to)) next.add(to);
        }
      }
      wave = [...next];
    }
  }
  if (pageCache.size >= 64) pageCache.delete(pageCache.keys().next().value);
  pageCache.set(key, page);
  return page;
}
/** Each file's text at commit `head`, read in one git call: [[file, text]]. */
function blobs(root, head, files) {
  let out;
  try { out = execFileSync("git", ["-C", root, "cat-file", "--batch"], { input: files.map(f => `${head}:${f}\n`).join(""), maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] }); } catch { return []; }
  const texts = [];
  let at = 0;
  for (const f of files) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const [, type, size] = out.subarray(at, nl).toString().split(" ");
    if (type === undefined || size === undefined) { at = nl + 1; continue; } // "<name> missing"
    texts.push([f, out.subarray(nl + 1, nl + 1 + Number(size)).toString()]);
    at = nl + 1 + Number(size) + 1;
  }
  return texts;
}
/** The tree file a relative import in `from` names, or null: as written, then with each code extension or index file
 *  (and a TypeScript `./x.js` that names x.ts). */
function resolveIn(tree, from, spec) {
  const p = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec.split("?")[0]));
  if (p.startsWith("..")) return null;
  const stem = p.replace(/\.[cm]?js$/, "");
  const tries = [p, ...[".ts", ".tsx", ".mjs", ".js", ".jsx"].flatMap(e => [p + e, `${p}/index${e}`]), stem + ".ts", stem + ".tsx"];
  return tries.find(t => tree.has(t)) ?? null;
}
/** Whether a file can change what a look in `root` shows at `head`: board/ less its capture scripts, and in ringmaster's
 *  tree every file the page loads (T366). */
export function drawnIn(root, head) {
  const page = pageFiles(root, head);
  return f => RENDERED.test(f) || !!page?.has(f);
}
/**
 * What a screenshot taken at `ms` misses at `head` (T366, review 1): null when it still shows the head, else { sha,
 * subject, touched }. Its base is the newest first-parent ancestor of head no newer than the screenshot (the tree it
 * could show); the page files the base-to-head diff changes are what it misses, so a merge that brings in main's
 * commits (made before the capture or after) and a conflict fix inside a merge both count, as does a restack. The
 * commit named is the newest in base..head touching one of them (a merge by its combined diff), else the head.
 */
export function drawnSince(root, head, ms, page) {
  const base = gitIn(root, "rev-list", "--first-parent", "-1", `--before=${Math.floor(ms / 1000)}`, head, "--");
  const subjectOf = c => gitIn(root, "log", "-1", "--format=%s", c);
  if (!base) return { sha: head.slice(0, 8), subject: subjectOf(head), touched: [], noBase: true };
  const touched = gitIn(root, "diff", "--name-only", base, head).split("\n").filter(f => f && (RENDERED.test(f) || page.has(f)));
  if (!touched.length) return null;
  const out = gitIn(root, "log", "--cc", "--format=%x00%h %s", "--name-only", `${base}..${head}`);
  for (const block of out.split("\0").filter(x => x.trim())) {
    const [line, ...files] = block.split("\n").filter(Boolean);
    const [sha, ...subject] = line.split(" ");
    const hit = files.filter(f => touched.includes(f));
    if (hit.length) return { sha, subject: subject.join(" "), touched: hit };
  }
  return { sha: head.slice(0, 8), subject: subjectOf(head), touched };
}

/** Why a look fails the gate, everything wrong with it (T887), or "" if it passes. `others` are the queue's other looks;
 *  `at` the project (the board server checks several). */
export const lookProblem = (look, others = [], at = { root: REPO, seen: SEEN }) => lookProblems(look, others, at).join("; ");
/** The same, one entry per problem. */
export function lookProblems(look, others = [], at = { root: REPO, seen: SEEN }) {
  if (look.study === true) return [studyProblem(look, at.root)].filter(Boolean);
  const git = (...a) => gitIn(at.root, ...a), abs = p => absIn(at.root, p);
  const head = look.branch ? git("rev-parse", "--verify", "--quiet", `${look.branch}^{commit}`) : "";
  // a branch that isn't there has no commit to check a look at, so it says that and not "no verifiedAt"
  const problems = ["branch", "verifiedAt", "screenshot", "target"].filter(k => !look[k] && !(k === "verifiedAt" && !head)).map(k => `no ${k}`);
  if (look.branch && !head) problems.push(`branch ${look.branch} not found`);
  // the commit the pictures are held to: the head, or the checked head when main was merged in on it since (T519)
  const shows = head && look.verifiedAt ? shownHead(look, head, at.root) : {};
  if (shows.why) problems.push(shows.why);
  // a re-look (T152) may reuse its earlier look's screenshot, or an older one, while nothing rendered changed since
  const re = look.relook?.base ? look.relook : null;
  const shot = look.screenshot ? abs(look.screenshot) : "";
  if (shot && !fs.existsSync(shot)) problems.push(`screenshot ${look.screenshot} not found`);
  else if (shot) {
    const old = shows.sha ? olderThan(look, shows.sha, shot, re, at.root) : "";
    if (old) problems.push(old);
    const seen = readJson(at.seen, {})[digest(shot)];
    if (others.some(o => o.id !== look.id && o.id !== re?.of && o.screenshot && abs(o.screenshot) === shot)) problems.push("screenshot used by another look");
    else if (seen && seen !== look.id && seen !== re?.of) problems.push(`screenshot already used by ${seen}`);
  }
  if (look.target && !/^(https?|file):\/\//.test(look.target) && !fs.existsSync(abs(look.target))) problems.push(`target ${look.target} not found`);
  return problems;
}
/** The commit a look's pictures are held to at `head`: { sha }, or { why } when the branch moved past what was checked. */
function shownHead(look, head, root) {
  if (head.startsWith(look.verifiedAt) && look.verifiedAt.length >= 7) return { sha: head };
  const stale = `stale: ${look.branch} is at ${head.slice(0, 8)}, the look was checked at ${look.verifiedAt}`;
  const m = look.verifiedAt.length >= 7 ? mainMergedIn(look.verifiedAt, head, "main", root) : null;
  if (!m?.merges) return { why: stale };
  // the conflict fix stands unless it touches what the pictures show (the re-look test: board/ and, in ringmaster's
  // tree, every file the page loads); in another project's tree, any file but a capture script
  const page = pageFiles(root, head);
  const pictured = m.fix.filter(f => page ? RENDERED.test(f) || page.has(f) : !CAPTURE.test(f));
  if (pictured.length) return { why: `${stale}: it merged main in, and the conflict fix touches ${listed(pictured)}, which the pictures show: take new pictures` };
  return { sha: gitIn(root, "rev-parse", `${look.verifiedAt}^{commit}`) };
}
/** Why a look's screenshot file `shot` is too old for commit `shows`, or "" (`ringmaster reviewed` asks it of the card's captures, T905). */
export function olderThan(look, shows, shot, re, root) {
  const taken = fs.statSync(shot).mtimeMs;
  if (taken >= Number(gitIn(root, "log", "-1", "--format=%ct", shows)) * 1000) return "";
  if (re) return relookProblem(look, shows, root) || "";
  // T366: in ringmaster's tree it still shows the head while nothing since its base touches a file the page loads
  const page = pageFiles(root, shows);
  if (!page) return captureOnlySince(root, shows, taken) ? "" : `screenshot is older than ${look.branch}'s head commit`;
  const c = drawnSince(root, shows, taken, page);
  if (!c) return "";
  return c.noBase ? `screenshot is older than every commit on ${look.branch}` : `screenshot is older than ${c.sha} (${c.subject}), which touches ${listed(c.touched)}, a file the page loads`;
}

/** Why a study look's page isn't up (T297), or "": its link is a preview address on this machine whose index.html is in
 *  the previews folder. The refusal names the exact page it wants (T887): the card's own published study page, else the
 *  file the page has to be. `root` is the look's project. */
export function studyProblem(look, root = REPO) {
  const name = look.link ? previewOf(look.link) : "";
  if (name && published(name)) return "";
  const dir = previewsDir(), code = lookCode(look), page = studyPage(code, { project: projectPaths(root).name, dir });
  const at = page && published(page.name, dir) ? pageAt(page.name, dir) : null;
  const want = at ? `: ${code}'s study page is ${at.file}, so ${look.id ?? "the look"}'s link is ${at.url}` : null;
  const publish = (n) => `ringmaster previews publish ${n} <folder>${code ? ` --card ${code} --study` : ""}`;
  const first = name || (code ? `${code.toLowerCase()}-study` : "<name>");
  const make = `${publish(first)} makes ${path.join(dir, first, "index.html")}, and ${look.id ?? "the look"}'s link is ${name ? look.link : code ? pageAt(first, dir).url : "the address it prints"}`;
  if (!look.link) return `no link: a study look's link is its page's preview address${want ?? `, and no study page is published${code ? ` for ${code}` : ""}: ${make}`}`;
  if (!name) return `its link ${look.link} isn't a preview address${want ?? `: ${make}`}`;
  return `its page ${name} isn't published (there is no ${path.join(dir, name, "index.html")})${want ?? `: ${make}`}`;
}

/** The answers the cards in the landing queue (T517, <state>/held-merges.json) were approved on, as [id, words] pairs;
 *  an entry from before `answers` stands by its --expect. */
export function heldAnswers(state = STATE) {
  return [].concat(readJson(`${state}/held-merges.json`, []) ?? []).flatMap(h => {
    const a = h?.answers ?? (h?.id && Array.isArray(h.args) ? { [h.id]: h.args[h.args.indexOf("--expect") + 1] } : {});
    return Object.entries(a ?? {}).map(([id, t]) => [id, String(t ?? "").trim()]);
  });
}
/** A stale Good can wait for a fix in the landing queue or under answer --hold. A park covers only
 *  the exact words still on the board. The Stop guard and the board share this rule. */
export function gateFailures(queue = readJson(QUEUE, {}), { state = STATE, ...at } = {}) {
  const project = { root: REPO, seen: SEEN, ...at };
  const { bad } = checkLooks(queue, project);
  const good = new Set(heldAnswers(state).filter(([, t]) => lookApproves(t)).map(([id]) => id));
  const stale = Object.keys(bad).filter(id => bad[id].startsWith("stale:"));
  if (!stale.length) return bad;
  const parked = readJson(`${state}/parked-answers.json`, {});
  const answers = readJson(projectPaths(project.root).answers, {});
  for (const id of stale) {
    const answer = String(answers?.[id] ?? "").trim();
    if (!good.has(id) && !(lookApproves(answer) && parked?.[id]?.text === answer)) continue;
    const look = queue.look.find(l => l.id === id);
    // excused only on the designer's own signed Good at the head it shows (T803)
    if (!checkPress("looks", pressHome(project.root), { id, words: "Good", item: look, head: look.verifiedAt, carries: (a, b) => onlyMainMerged(project.root, a, b) }).ok) continue;
    // Staleness short-circuits the picture checks. Hold the picture to the commit it
    // showed when approved, so a later fix doesn't make a valid screenshot too old.
    const why = lookProblem({ ...look, branch: look.verifiedAt }, queue.look, project);
    if (why) bad[id] = why;
    else delete bad[id];
  }
  return bad;
}

const gates = marked();
/**
 * gateFailures for the project `p` (projectPaths), as the board and its notifier ask it every few seconds (T880): the last
 * answer stands, a minute at most, until something it reads changes: the looks, their pictures, targets and pages, the answers and holds,
 * or a ref (ref-stamp.mjs). Asked afresh each time when a look's branch has no file mark.
 */
export function gateFor(p, queue) {
  const state = stateFor(p.name), seen = state + "/look-screenshots.json", at = { root: p.project, seen, state };
  const looks = Array.isArray(queue.look) ? queue.look : [];
  if (!looks.length) return {};
  const refs = refStamp(p.project, looks.filter(l => l?.study !== true).map(l => l?.branch));
  if (refs === null) return gateFailures(queue, at);
  const files = looks.flatMap(l => [l?.screenshot, /^https?:/.test(l?.target ?? "") ? "" : l?.target]).filter(Boolean).map(f => absIn(p.project, String(f)));
  let lost;
  const key = JSON.stringify([looks, refs, looks.map(l => { const n = l?.study === true && l.link ? previewOf(l.link) : ""; return n ? !!published(n) : null; }),
    [p.answers, seen, `${state}/held-merges.json`, `${state}/parked-answers.json`, ...files].map(fileMark)]);
  // the branch is there (it has a mark), so "not found" is git failing to run: not kept
  const bad = gates(p.project, key, () => { const b = gateFailures(queue, at); return Object.values(b).some(w => /(^|; )branch \S+ not found/.test(w)) ? void (lost = b) : b; });
  return { ...(bad ?? lost) };
}

/** Every look on the queue, sorted into those that pass and those that don't. */
export function checkLooks(queue = readJson(QUEUE, {}), at = { root: REPO, seen: SEEN }) {
  const looks = Array.isArray(queue.look) ? queue.look : [];
  const ok = [], bad = {};
  for (const l of looks) { const why = lookProblem(l, looks, at); if (why) bad[l.id] = why; else ok.push(l.id); }
  return { ok, bad };
}

const IMAGE = /\.(png|jpe?g|webp)$/i;
/** How to take a look's before, said when its target isn't one (T176). */
const HOW_BEFORE = "A visual look's target is the before of the same frame: take it with the same script and frame list on main's commit (or from the reference the work copies), at the same size, theme, state and scroll, as <frame>-before.png beside <frame>-after.png (--capture then finds it). A look with no before (a brand-new screen) says why instead: \"noBefore\": \"<why>\", shown on the look";

/** A look's `what` with its noBefore why on the end (T176), so the board shows it; kept when it's there already. */
export function withNoBefore(what, why) {
  const note = `(No before: ${String(why).trim()})`;
  return String(what).includes(note) ? String(what) : `${String(what).trimEnd()} ${note}`;
}

/** The look gate's read of the ledger (T195): the open Needs-work notes the look must answer (ledger.mjs notesFor: its
 *  feature's, unless that is "General", and its own lineage's, T202), and the look as it goes on (its what ending
 *  "(Answers L-T186d: <answers>)", `answering` the notes' ids). Throws naming the notes when it has open ones and no
 *  `answers`. `on` says what they were found by (the feature, or the codes). */
export function answerNotes(look, file = LEDGER) {
  const found = notesFor(look, file), open = found.map(n => n.entry), answers = String(look.answers ?? "").trim();
  if (!open.length) return { look, open };
  const on = [...new Set(found.map(n => n.by))].join(" and ");
  const list = open.map(e => `  ${formatEntry(e).slice(2)}`).join("\n");
  if (!answers) throw new Error(`${look.id} not added: the designer's Needs-work notes on ${on} are still open:\n${list}\nSay how this look addresses them: "answers": "<how>" (it goes on the end of the look's what), or check with the designer first if it doesn't.`);
  const ids = open.map(e => e.id), note = `(Answers ${ids.join(", ")}: ${answers})`;
  return { look: { ...look, answers, answering: ids, what: String(look.what).includes(note) ? look.what : `${String(look.what).trimEnd()} ${note}` }, open, on };
}

/** The `meets` check on a look (T202): the settled decisions nearest its title and what, on its feature, that the
 *  designer answered against the PM's rec. The look as it goes on (its what ending "(Meets D-xxx: <how>)"), and those
 *  lines. Throws naming them when the look has no `meets` for each; a look `for` a decide may use the decide's. */
export function meetLook(look, decide, file = LEDGER) {
  const down = turnedDownNear(nearest(`${look.title ?? ""} ${look.what ?? ""}`, 3, file, e => !isUnknown(e)), look.feature);
  const note = meetsNote(look.id, look.meets ?? decide?.meets, down);
  return { look: note && !String(look.what).includes(note) ? { ...look, what: `${String(look.what).trimEnd()} ${note}` } : look, down };
}

/** An image's pixel size from its header (PNG, JPEG or WebP), or null when it isn't one of those or is cut short. */
export function imageSize(file) {
  let b;
  try { b = fs.readFileSync(file); } catch { return null; }
  const size = (width, height) => (width > 0 && height > 0 ? { width, height } : null);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("ascii", 12, 16) === "IHDR") return size(b.readUInt32BE(16), b.readUInt32BE(20));
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 <= b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      // a start-of-frame (SOF0-15, but not DHT c4, JPG c8 or DAC cc) carries the size
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return size(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      if (m === 0xd9 || m === 0xda) return null;
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length >= 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8 ") return size(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    if (chunk === "VP8L") return size(1 + (b[21] | ((b[22] & 0x3f) << 8)), 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)));
    if (chunk === "VP8X") return size(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
  }
  return null;
}

/** The share of a screenshot's pixels that must be one colour for it to count as blank (T245): 99%. A real page with
 *  wide margins stays well under it; a black, white or spinner-only frame is over it. */
export const BLANK_SHARE = 0.99;
/**
 * The share of a PNG's pixels taken by its most common colour (each channel to within 8 levels; fully transparent pixels
 * are one colour), from 0 to 1, or null when the file isn't a PNG this can read: 8 or 16 bits per channel, not
 * interlaced, every colour type. T245 (PM review v0.17.0, finding 5): L-T241's thumbnail was a black frame.
 */
export function oneColourShare(file) {
  let b;
  try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47) return null;
  let w = 0, h = 0, depth = 0, type = -1, interlace = 0, palette = null, alpha = null;
  const idat = [];
  for (let i = 8; i + 8 <= b.length;) {
    const len = b.readUInt32BE(i), kind = b.toString("ascii", i + 4, i + 8), body = b.subarray(i + 8, i + 8 + len);
    if (body.length < len) return null;
    if (kind === "IHDR") { w = body.readUInt32BE(0); h = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === "PLTE") palette = body;
    else if (kind === "tRNS") alpha = body;
    else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    i += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!w || !h || !channels || interlace || !(depth === 8 || depth === 16) || (type === 3 && !palette)) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return null; }
  const bpp = channels * (depth / 8), stride = w * bpp;
  if (raw.length < h * (stride + 1)) return null;
  const counts = new Map();
  let prev = Buffer.alloc(stride), row = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, up = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      row[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const at = x * bpp, ch = (k) => row[at + k * (depth / 8)];
      let r, g, bl, al = 255;
      if (type === 3) { const ix = ch(0); r = palette[ix * 3]; g = palette[ix * 3 + 1]; bl = palette[ix * 3 + 2]; if (alpha && ix < alpha.length) al = alpha[ix]; }
      else if (type === 0 || type === 4) { r = g = bl = ch(0); if (type === 4) al = ch(1); }
      else { r = ch(0); g = ch(1); bl = ch(2); if (type === 6) al = ch(3); }
      const key = al === 0 ? -1 : ((r >> 3) << 10) | ((g >> 3) << 5) | (bl >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    [prev, row] = [row, prev];
  }
  return Math.max(...counts.values()) / (w * h);
}

/** The `-before.png` beside a capture (x.png or x-after.png → x-before.png), or null if there's none. */
export function beforeOf(capture) {
  const p = local(String(capture));
  if (!/\.png$/i.test(p) || /-before\.png$/i.test(p)) return null;
  const before = p.replace(/(-after)?\.png$/i, "-before.png");
  return fs.existsSync(abs(before)) ? before : null;
}

/**
 * A re-look's base (T152): the head the earlier look `of` was verified at (the queue's, else its record), or, for a
 * look reusing its own capture (`of` its own id, or no record), the newest branch commit no newer than the screenshot.
 */
function relookBase(look, of, q) {
  const earlier = (q.look ?? []).find(l => l.id === of && l.id !== look.id) ?? readJson(HEADS, {})[of];
  if (earlier?.verifiedAt) return { base: earlier.verifiedAt, from: `${of}'s verified head` };
  if (of !== look.id) throw new Error(`--relook ${of}: no record of ${of}'s verified head (looks added before T152 have none); name this look's own id to count from the screenshot's time`);
  const shot = abs(look.screenshot ?? "");
  if (!fs.existsSync(shot)) throw new Error(`screenshot ${look.screenshot} not found`);
  const base = git("rev-list", "-1", `--before=${Math.floor(fs.statSync(shot).mtimeMs / 1000)}`, `${look.branch ?? ""}^{commit}`, "--");
  if (!base) throw new Error(`--relook ${of}: no commit on ${look.branch} is older than the screenshot`);
  return { base: base.slice(0, 10), from: "the branch's head when the screenshot was taken" };
}

/** A look's `options` and `rec` (T239), checked and tidied in place: only on a look without `for` (its decide has the
 *  options), two or more distinct words, none that reads as the look's own answers (Good, Needs work), and a rec among them. */
export function lookOptions(look) {
  if (look.options === undefined && look.rec === undefined) return;
  const no = (why) => { throw new Error(`${look.id} not added: ${why}`); };
  if (look.for !== undefined) no(`a look for ${look.for} takes its decide's options: leave "options" and "rec" off the look`);
  if (!Array.isArray(look.options) || look.options.some(o => typeof o !== "string" || !o.trim())) no('"options" is a list of the choices, in words');
  look.options = look.options.map(o => o.replace(/\s+/g, " ").trim());
  const problems = [], also = (why) => problems.push(`${look.id} not added: ${why}`);
  if (look.options.length < 2) also('"options" needs two or more choices (one is just Good)');
  if (new Set(look.options.map(o => o.toLowerCase())).size !== look.options.length) also('"options" has the same choice twice');
  const own = look.options.find(o => /^(good|needs work)\b/i.test(o));
  if (own) also(`the option "${own}" reads as the look's own answer: name the choice itself`);
  if (typeof look.rec !== "string" || !look.options.includes(look.rec.replace(/\s+/g, " ").trim())) also(`"rec" is one of its options, word for word (${look.options.map(o => JSON.stringify(o)).join(", ")}): Good answers with it`);
  if (problems.length) throw new Refused(problems);
  look.rec = look.rec.replace(/\s+/g, " ").trim();
}

/**
 * Every check `looks add` runs on a look (T293: shared with `ringmaster ask --look`), writing nothing: returns the look
 * as it would go on and the commits a re-look lets through, or throws Refused naming everything it's refused for (T887). `q` is the queue to check
 * it against (a look's `for` must name a decide on it; ask passes the queue with its new decide already in).
 */
export function prepareLook(json, { capture, relook, sizesDiffer, retaken = false, q = readJson(QUEUE, null) } = {}) {
  const look = typeof json === "string" ? JSON.parse(json) : { ...json };
  if (!q) throw new Error(`can't read ${QUEUE}`);
  const { problems, attempt } = collector(), bad = (why) => { problems.push(why); };
  if (capture) look.screenshot = capture;
  // T239 (finding 9): a repo-relative path that exists, as its file:// link (the board opens links, not project paths)
  if (look.link !== undefined) look.link = fileLink(look.link, REPO);
  for (const k of ["id", "what"]) if (!look[k]) bad(`a look needs ${k}`);
  // a study look (T297): a page opened from its link, with none of a capture's fields
  if (look.study !== undefined && look.study !== true) bad(`${look.id} not added: "study" is true (a study page opened from its link) or left off, not ${JSON.stringify(look.study)}`);
  const study = look.study === true;
  if (study) {
    if (capture) bad(`${look.id} not added: a study look is its page, opened from its link: no --capture`);
    if (relook) bad(`${look.id} not added: a study look is its page, opened from its link: no --relook`);
    const extra = ["screenshot", "target", "branch", "noBefore", "recording", "reference"].filter(k => look[k] !== undefined && !(k === "screenshot" && capture));
    if (extra.length) bad(`${look.id} not added: a study look is its page, opened from its link: leave ${extra.map(k => `"${k}"`).join(", ")} off`);
  }
  attempt(() => lookOptions(look));
  if (look.reference !== undefined && typeof look.reference !== "boolean")
    bad(`${look.id} not added: "reference" is true (the target is a design the work copies) or false, not ${JSON.stringify(look.reference)}`);
  // the feature's open Needs-work notes (T195): printed, and the look needs "answers" while any are open
  const noted = attempt(() => answerNotes(look), { look, open: [] });
  if (noted.open.length) console.log(`Needs-work notes on ${noted.on} (${rel(LEDGER)}):\n${noted.open.map(e => `  ${formatEntry(e).slice(2)}`).join("\n")}`);
  else if (look.feature === undefined) console.log(`note: ${look.id} has no "feature": the designer's earlier Needs-work notes can't be checked against it`);
  Object.assign(look, noted.look);
  // a settled answer on its feature that turned the PM's rec down (T202): the look says how it differs
  const forDecide = look.for !== undefined ? (q?.decide ?? []).find(d => d.id === look.for) : undefined;
  // a study can't stand in for a merge's look (T297 review): a merge decide's look shows its branch, before and after
  if (study && forDecide?.branch !== undefined) bad(`${look.id} not added: ${look.for} merges ${forDecide.branch}, and a merge decide's look shows that branch (a screenshot and its before), not a study page. Put the study up on its own, or for a decide without a branch`);
  const met = attempt(() => meetLook(look, forDecide), { look, down: [] });
  if (met.down.length) console.log(`Turned down before, on ${look.feature}:\n${met.down.map(n => `  ${formatEntry(n.entry).slice(2)}`).join("\n")}`);
  Object.assign(look, met.look);
  // an image card's look (T420, D-imgproc): the picture beside the designer's reference, plus the picture in the card at
  // phone size, plus a still when the link is a page (a WebGL page can render black on a phone, L-T116-boombox2)
  const img = imageCardOf(look);
  if (img) attempt(() => imageLook(look, img, { study }));
  // T509: the card's concepts (its brief's Concepts: line), each one's diff on the branch or the report's why; set here,
  // never given
  delete look.concepts;
  const conceptsOn = look.branch ?? forDecide?.branch;
  if (!study && conceptsOn) {
    const concepts = lookConcepts(projectPaths(REPO), [...lineage({ ...look, branch: conceptsOn })], conceptsOn);
    if (concepts.length) {
      look.concepts = concepts;
      console.log(`concepts: ${concepts.map(c => `${c.file} ${c.status}${c.intent ? " (design intent)" : ""}${c.changesEdited ? ", its Changes section edited on the branch (the PM writes those lines)" : ""}`).join("; ")}`);
    }
  }
  if (!study && !look.target && capture) {
    const before = beforeOf(capture);
    if (before) { look.target = before; console.log(`target: ${before} (the capture's -before.png)`); }
  }
  const wrongTarget = problems.length;
  if (look.target && !/^(https?|file):\/\//.test(look.target) && !fs.existsSync(abs(look.target)))
    bad(`target must be a file or URL: no file at ${JSON.stringify(look.target)}`);
  // the pair (T176): the target is the before image of the same frame, unless the look says why it has none
  if (study) { /* no before: the page itself is what the designer opens */ }
  else if (look.noBefore !== undefined) {
    if (typeof look.noBefore !== "string" || !look.noBefore.trim()) bad(`${look.id} not added: "noBefore" says why the look has no before, in words`);
    else {
      look.noBefore = look.noBefore.trim();
      look.what = withNoBefore(look.what, look.noBefore);
    }
  } else if (problems.length === wrongTarget && (!look.target || /^https?:\/\//.test(look.target) || !IMAGE.test(local(look.target))))
    bad(`${look.id} not added: ${look.target ? `its target ${JSON.stringify(look.target)} isn't an image file (png, jpg or webp)` : "no target"}. ${HOW_BEFORE}.`);
  const targetSaid = problems.length > wrongTarget;
  // a motion look's recording (T221): named, or found in its what or links; the board plays it on the look's card
  const rec = study ? {} : recordingOf(look);
  if (rec.error) bad(`${look.id} not added: ${rec.error}`);
  if (rec.path) { if (look.recording !== rec.path) console.log(`recording: ${rec.path} (from its ${rec.from})`); look.recording = rec.path; }
  const looks = Array.isArray(q.look) ? q.look : [];
  if (looks.some(l => l.id === look.id)) bad(`${look.id} is already on the queue`);
  // `for`: the decide this look shows; the board pins the two together and they're answered in one batch
  if (look.for !== undefined) {
    if (!(q.decide ?? []).some(d => d.id === look.for)) bad(`${look.id} is for ${look.for}, which isn't a decide on the queue`);
    const taken = looks.find(l => l.for === look.for);
    if (taken) bad(`${taken.id} is already the look for ${look.for}`);
  }
  // T373: its branch (or its decide's) stacked on one that isn't in main, with no approved merge for it on the queue: its merge would stop
  const branch = look.branch ?? forDecide?.branch;
  const stacked = branch && fullHead(branch) ? stackRefusal(look.id, branch, { q }) : ""; // one that isn't there is said below
  if (stacked) bad(stacked);
  // its merge's done line needs a kind (T163): the look's own, or (a look with `for`) its decide's
  const decideKind = look.for !== undefined ? (q.decide ?? []).find(d => d.id === look.for)?.kind : undefined;
  if (look.kind !== undefined && !KINDS.includes(look.kind)) bad(`${look.id}'s kind is "fix", "feature" or "breaking", not ${JSON.stringify(look.kind)}`);
  else if (look.kind !== undefined && decideKind !== undefined && look.kind !== decideKind) bad(`${look.id}'s kind is ${look.kind}, but its decide ${look.for}'s is ${decideKind}: leave the look's out, it takes its decide's`);
  if (look.branch && look.kind === undefined && decideKind === undefined)
    bad(`${look.id} not added: a look with "branch" needs "kind": "fix", "feature" or "breaking", the kind of the done line its merge writes${look.for !== undefined ? ` (or ${look.for} carries it)` : ""}`);
  // T180: its merge refuses a fix without an area: a fix look with a branch carries a valid one, or (with `for`) its decide does
  const decideArea = look.for !== undefined ? (q.decide ?? []).find(d => d.id === look.for)?.area : undefined;
  if (look.area !== undefined && !AREAS.includes(look.area)) bad(`${look.id}'s area is ${AREA_QUOTED}, not ${JSON.stringify(look.area)}`);
  else if (look.area !== undefined && decideArea !== undefined && look.area !== decideArea) bad(`${look.id}'s area is ${look.area}, but its decide ${look.for}'s is ${decideArea}: leave the look's out, it takes its decide's`);
  const needsArea = look.branch && (look.kind ?? decideKind) === "fix" && look.area === undefined && !AREAS.includes(decideArea);
  // from what the branch changed (T887)
  const inferred = needsArea ? inferArea(look.branch) : null;
  if (inferred) { look.area = inferred.area; console.log(`${inferred.why}; "area" overrides it`); }
  else if (needsArea)
    bad(`${look.id} not added: a fix look with "branch" needs "area": ${AREA_QUOTED}, what broke (its merge logs the repair)${look.for !== undefined ? ` (or ${look.for} carries it)` : ""}`);
  // Pin the commit now, but report capture problems before asking for a review.
  const head = look.branch ? fullHead(look.branch) : "";
  if (study) delete look.verifiedAt;
  else look.verifiedAt = head && (headOf(REPO, head) || head);
  delete look.relook;
  let since = [];
  const earlier = relook && !study && head ? attempt(() => relookBase(look, relook, q)) : undefined;
  if (earlier) {
    const { base, from } = earlier;
    look.relook = { of: relook, base };
    since = commitsSince(REPO, base, look.verifiedAt, drawnIn(REPO, look.verifiedAt)) ?? [];
    console.log(`re-look of ${relook}: from ${base} (${from}) to ${look.verifiedAt}, ${since.length ? `${since.length} commit${since.length === 1 ? "" : "s"}` : "no commits"}`);
  }
  const share = look.screenshot ? oneColourShare(abs(look.screenshot)) : null;
  if (share !== null && share >= BLANK_SHARE)
    bad(`${look.id} not added: its screenshot ${look.screenshot} is ${Math.floor(share * 1000) / 10}% one colour, a blank or black frame (the limit is ${BLANK_SHARE * 100}%). Open the page, wait for it to draw, and capture it again.`);
  // a target already named above isn't said twice, nor a re-look whose base wasn't found held to its picture's age
  const why = lookProblems(look, looks).filter(w => !(targetSaid && /^(no target$|target )/.test(w)) && !(relook && !earlier && /^screenshot (is older|.* not found)/.test(w))).join("; ");
  if (why && study) bad(`${look.id} not added: ${why}`);
  else if (why) bad(`${look.id} fails the look gate: ${why}. Open the link, compare it with the target, take a fresh screenshot, and try again.`);
  if (study) { if (problems.length) throw new Refused(problems); return { look, since }; }
  const after = look.screenshot ? imageSize(abs(look.screenshot)) : null, before = look.target && IMAGE.test(local(look.target)) && !/^https?:\/\//.test(look.target) ? imageSize(abs(look.target)) : null;
  // T245 (finding 5): a pair of different sizes is refused unless the PM says why (it goes on the look's what)
  if (!img && after && before && (after.width !== before.width || after.height !== before.height)) {
    const sizes = `the target ${look.target} is ${before.width}×${before.height}, the screenshot ${look.screenshot} ${after.width}×${after.height}`;
    if (!sizesDiffer) bad(`${look.id} not added: its before and after differ in size (${sizes}); the slider lines them up only when they match. Take both at the same viewport, scroll and device scale, or give --sizes-differ "<why>" (shown on the look).`);
    else {
      look.what = `${String(look.what).trimEnd()} (Sizes differ: ${sizesDiffer})`;
      console.log(`note: ${look.id}'s before and after differ in size (${sizes}); the why is on its what`);
    }
  }
  if (head) attempt(() => checkPostingReview(look.id, look.branch, head, { decide: forDecide, look }));
  // T898: nor does a look added later put words into an answer already given (one retaken keeps its own)
  if (head && !retaken && forDecide && String(readJson(ANSWERS, {})[forDecide.id] ?? "").trim() && outsideFindings(look.branch, head).length)
    bad(`${look.id} not added: ${forDecide.id} is answered already, and the safety review left points outside this change open. Ask a new question that lists them, with this look`);
  if (problems.length) throw new Refused(problems);
  return { look, since };
}

/** The widest a phone-size capture is (T420): a retina phone's 430 CSS px at 3x. A phone capture is portrait too
 *  (taller than wide), so a desktop capture 1280 px wide fails though it is under this. */
export const PHONE_MAX = 1290;
/** Why a look's image file (its phone capture or still) won't do, or "": a png/jpg/webp that isn't blank. */
function lookImageProblem(file, what) {
  if (typeof file !== "string" || !file.trim()) return `no ${what}`;
  const f = abs(local(file));
  if (!fs.existsSync(f)) return `${what} ${file} not found`;
  if (!IMAGE.test(f) || !imageSize(f)) return `${what} ${file} isn't a png, jpg or webp image`;
  const share = oneColourShare(f);
  if (share !== null && share >= BLANK_SHARE) return `${what} ${file} is ${Math.floor(share * 1000) / 10}% one colour, a blank or black frame`;
  return "";
}
/**
 * The image-card rules on a look (T420, D-imgproc rule 4), in place: its target is the brief's reference (filled in when
 * it has none) and marked `reference`; `phone` is a capture of the picture in the real card at phone size (no wider
 * than PHONE_MAX px); a look whose link is a page, not an image, has `still`, a static image of that page. A study page
 * doesn't put the reference beside the result, so an image card's look is a capture look. Throws naming everything missing.
 */
export function imageLook(look, { card, brief }, { study = false } = {}) {
  const problems = [], said = why => `${look.id} not added: ${card} is an image card (its brief's Image reference: line). ${why}`;
  const no = why => { problems.push(said(why)); };
  if (study) throw new Error(said("Its look shows the picture beside the designer's reference on the board, so it is a capture look (screenshot the picture, target the reference, phone, still), not a study page."));
  const refs = brief.refs.map(r => ({ given: r.path, at: briefPath(r.path, { root: REPO }) }));
  if (refs.length) {
    const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
    if (!look.target) { look.target = refs[0].given; console.log(`target: ${refs[0].given} (${card}'s reference)`); }
    else if (!refs.some(r => real(r.at) === real(abs(local(look.target)))))
      no(`Its target is the designer's reference, so the board shows it beside the result: ${refs.map(r => r.given).join(" or ")}, not ${look.target}.`);
    if (look.reference === false) no('Its target is the designer\'s reference: "reference" is true (or left off).');
    look.reference = true;
  }
  const phone = lookImageProblem(look.phone, "phone capture");
  const size = phone ? null : imageSize(abs(local(look.phone)));
  if (phone) no(`It needs "phone": a capture of the picture in the real card at phone size (portrait, ${PHONE_MAX}px wide or less), to catch legibility and cropping: ${phone}.`);
  if (size && (size.width > PHONE_MAX || size.height <= size.width)) no(`Its phone capture ${look.phone} is ${size.width}x${size.height}px: take it at phone size, portrait (taller than wide) and ${PHONE_MAX}px wide or less.`);
  if (!phone) look.phone = lookRow(abs(local(look.phone)), REPO);
  const page = look.link && !IMAGE.test(local(String(look.link)).split(/[?#]/)[0]);
  if (page || look.still !== undefined) {
    const still = lookImageProblem(look.still, "still");
    if (still) no(`Its link ${look.link ?? ""} is a page: it needs "still", a static image of it as the designer's phone shows it (a WebGL page can render black, L-T116-boombox2): ${still}.`);
    else look.still = lookRow(abs(local(look.still)), REPO);
  }
  if (problems.length) throw new Refused(problems);
}

/** Puts a look `prepareLook` passed on queue `q` and writes it (with whatever else `q` carries: ask's new decide),
 *  recording its screenshot and verified head. */
export function saveLook({ look, since = [] }, q) {
  for (const c of since) console.log(`  ${c.sha} ${c.subject} (nothing rendered)`);
  if (look.study === true) {
    look.asked = new Date().toISOString();
    writeJson(QUEUE, tidyLooks({ ...q, look: [...(Array.isArray(q.look) ? q.look : []), look] }));
    console.log(`${look.id} added, a study: ${look.link}`);
    return;
  }
  recordCapture(look);
  look.asked = new Date().toISOString(); // when it was asked, for the metrics log's time to answer (T179)
  // its files go in relative to the project or as ~/… (T314), and every older look's with them
  writeJson(QUEUE, tidyLooks({ ...q, look: [...(Array.isArray(q.look) ? q.look : []), look] }));
  console.log(`${look.id} added, verified at ${look.branch} ${look.verifiedAt}`);
}

function recordCapture(look) {
  const seen = readJson(SEEN, {});
  seen[digest(abs(look.screenshot))] = look.id;
  writeJson(SEEN, seen);
  const heads = readJson(HEADS, {});
  heads[look.id] = { branch: look.branch, verifiedAt: look.verifiedAt };
  writeJson(HEADS, heads);
}

// The merge guard's moved-head rule (T519, T548). A review covers a descendant of the approved
// head and stands across subsequent merges of main. Even a reviewed rewrite needs a new look.
function retakeHead({ id, branch, verifiedAt }) {
  if (!branch || !/^[a-f0-9]{7,64}$/.test(verifiedAt ?? ""))
    throw new Error(`${id} has no approved branch head: post a new look`);
  const head = fullHead(branch);
  if (!head) throw new Error(`branch ${branch} not found`);
  if (mainMergedIn(verifiedAt, head).merges) return head;
  const buildsOn = to => spawnSync("git", ["-C", REPO, "merge-base", "--is-ancestor", verifiedAt, to]).status === 0;
  if (!buildsOn(head)) throw new Error(`${branch} no longer builds on ${verifiedAt}: a rewrite needs a new look`);
  const passed = reviewOf(branch)?.head;
  if (passed?.length >= 7 && buildsOn(passed) && mainMergedIn(passed, head).merges) return head;
  throw new Error(`${branch} moved beyond merges of main: review the fix and run ringmaster reviewed ${branch} ${head}`);
}

function retake(json, capture, id) {
  const q = readJson(QUEUE, null);
  const old = q?.look?.find(l => l.id === id);
  if (!old) throw new Error(`${id} isn't a look on the queue`);
  if (!lookApproves(readJson(ANSWERS, {})?.[id])) throw new Error(`${id} needs a bare Good before --retake`);
  const input = JSON.parse(json);
  for (const key of ["id", "branch"]) if (input[key] !== undefined && input[key] !== old[key])
    throw new Error(`--retake cannot change ${id}'s ${key}: post a new look`);
  const head = retakeHead(old);
  const press = checkPress("looks --retake", pressHome(), { id, words: "Good", item: old, branch: old.branch, head, carries: (a, b) => onlyMainMerged(REPO, a, b) });
  if (!press.ok) throw new Error(`${press.why}: post a new look`);
  // Run the usual add checks without colliding with this row or its pairing. Only the pictures
  // and stamp change. In particular, keep the original question and asked time.
  const target = input.target === undefined ? old.target : input.target;
  const { look } = prepareLook({ ...old, target }, { capture, retaken: true, q: { ...q, look: q.look.filter(l => l !== old) } });
  if (!head.startsWith(look.verifiedAt)) throw new Error(`${old.branch} moved during --retake: try again`);
  // T898: the points outside the change it listed are checked at the commit it was approved at
  if (outsideFindings(old.branch, head).length) old.approvedAt ??= old.verifiedAt;
  Object.assign(old, { screenshot: look.screenshot, target: look.target, verifiedAt: look.verifiedAt });
  recordCapture(old);
  writeJson(QUEUE, tidyLooks(q));
  console.log(`${id} retaken, verified at ${old.branch} ${old.verifiedAt}`);
}

function add(json, capture, relook, sizesDiffer) {
  const q = readJson(QUEUE, null);
  saveLook(prepareLook(json, { capture, relook, sizesDiffer, q }), q);
}

const RECORDING = /\.(webm|mp4|gif)$/i;
/** A look's recording (T221): its `recording` (a .webm, .mp4 or .gif file, in the project or absolute), else the first
 *  such file its link, links or what name that exists; `from` says where. `error` when a named one isn't such a file. */
export function recordingOf(look, root = REPO) {
  if (look.recording !== undefined) {
    const r = look.recording;
    if (typeof r !== "string" || /^https?:\/\//.test(r) || !RECORDING.test(local(r))) return { error: `"recording" is a .webm, .mp4 or .gif file, not ${JSON.stringify(r)}` };
    if (!fs.existsSync(absIn(root, r)) || !fs.statSync(absIn(root, r)).isFile()) return { error: `recording ${r} not found` };
    return { path: r, from: "recording" };
  }
  const found = (list, from) => {
    for (const c of list) if (typeof c === "string" && !/^https?:\/\//.test(c) && RECORDING.test(local(c)) && fs.existsSync(absIn(root, c))) return { path: c, from };
    return null;
  };
  const words = String(look.what ?? "").split(/\s+/).map(w => w.replace(/^[("'`]+|[)"'`,.;:!?]+$/g, ""));
  return found([look.link, ...(look.links ?? []).map(l => l?.url)], "links") ?? found(words, "what") ?? {};
}

/** When a refused look was `for` a decide already on the queue (T221): the line saying that decide now stands alone, or "".
 *  A decide goes up before its look (the look's `for` must name a queued decide), so a refusal leaves it unpaired. */
export function outOfStep(json, q = readJson(QUEUE, {})) {
  let look;
  try { look = JSON.parse(json); } catch { return ""; }
  const d = look?.for !== undefined && (q?.decide ?? []).find(x => x.id === look.for);
  if (!d) return "";
  return `${d.id} is out of step: it is on the queue without its look ${look.id ?? ""}. Fix the look and add it again now, or take ${d.id} down (ringmaster withdraw ${d.id} '<why>') before the designer answers it unseen.`;
}

/** Rewords look `id` in queue `q` in place (T168): only its title and what change, never its branch, screenshot,
 *  verifiedAt or anything else; a look with noBefore keeps its why on the end of a new what (T176). Pure: returns the new queue, or throws naming why not. */
export function editLook(q, id, { title, what } = {}) {
  if (title === undefined && what === undefined) throw new Error("say what changes: --title <t> and/or --what <w>");
  for (const [k, v] of [["title", title], ["what", what]]) if (v !== undefined && !String(v).trim()) throw new Error(`--${k} needs words`);
  const looks = Array.isArray(q?.look) ? q.look : [];
  if (!looks.some(l => l.id === id)) throw new Error(`${id} isn't a look on the queue${["decide", "run"].some(k => (q?.[k] ?? []).some(x => x.id === id)) ? " (it's another kind of item)" : ""}`);
  return { ...q, look: looks.map(l => l.id !== id ? l : { ...l, ...(title !== undefined ? { title } : {}), ...(what !== undefined ? { what: l.noBefore ? withNoBefore(what, l.noBefore) : what } : {}) }) };
}

if (isMain(import.meta.url)) {
  needProject();
  const args = process.argv.slice(2);
  if (args[0] === "edit") {
    const usage = "usage: ringmaster looks edit <id> [--title <t>] [--what <w>]";
    const [, id, ...rest] = args, words = {};
    if (!id || id.startsWith("-")) { console.error(usage); process.exit(2); }
    for (let i = 0; i < rest.length; i += 2) {
      const k = { "--title": "title", "--what": "what" }[rest[i]];
      if (!k || rest[i + 1] === undefined || rest[i + 1].startsWith("--")) { console.error(`ringmaster looks edit: ${k ? `${rest[i]} needs its words` : `only --title and --what change (not ${JSON.stringify(rest[i])})`}\n${usage}`); process.exit(2); }
      words[k] = rest[i + 1];
    }
    const q = readJson(QUEUE, null);
    if (!q) { console.error(`ringmaster looks edit: can't read ${QUEUE}`); process.exit(1); }
    try {
      const next = editLook(q, id, words), look = next.look.find(l => l.id === id), head = look.branch ? fullHead(look.verifiedAt) : "";
      // T898: a reworded look still lists what the safety review left open outside the change, and an approval stays on
      // the words it was given to
      const given = readJson(ANSWERS, {}), said = head && [id, look.for].find(x => x && String(given[x] ?? "").trim());
      if (said) throw new Error(`${id} not reworded: ${said} is answered already, and the answer is to the words it had`);
      const why = head ? outsideRefusal(outsideFindings(look.branch, head), { look, decide: look.for && next.decide?.find(d => d.id === look.for) }) : "";
      if (why) throw new Error(`${id} not reworded: ${why}`);
      writeJson(QUEUE, tidyLooks(next));
    }
    catch (e) { console.error(`ringmaster looks edit: ${e.message}`); process.exit(1); }
    console.log(`${id} reworded (${Object.keys(words).join(" and ")}); its branch, screenshot and verifiedAt are as they were`);
    process.exit(0);
  }
  const ti = args.indexOf("--retake");
  const retakeId = ti >= 0 ? args.splice(ti, 2)[1] : undefined;
  const ci = args.indexOf("--capture");
  const capture = ci >= 0 ? args.splice(ci, 2)[1] : undefined;
  const ri = args.indexOf("--relook");
  const relook = ri >= 0 ? args.splice(ri, 2)[1] : undefined;
  const si = args.indexOf("--sizes-differ");
  const sizesDiffer = si >= 0 ? args.splice(si, 2)[1] : undefined;
  if (si >= 0 && !String(sizesDiffer ?? "").trim()) { console.error('--sizes-differ needs a why: --sizes-differ "<why the before and after differ in size>"'); process.exit(2); }
  const wrong = args[0] === "add" ? jsonFromFile(args, 1) : "";
  if (wrong) { console.error(`ringmaster looks add: ${wrong}`); process.exit(2); }
  const [cmd, arg] = args;
  try {
    if (ti >= 0) {
      if (cmd !== "add" || !arg || args.length !== 2 || !retakeId || retakeId.startsWith("--") || !capture || ri >= 0 || si >= 0)
        throw new Error("usage: ringmaster looks add '<look json>' --capture <png> --retake <L-id>");
      retake(arg, capture, retakeId);
    } else if (cmd === "add" && arg && (ci < 0 || capture) && (ri < 0 || relook)) add(arg, capture, relook, sizesDiffer?.trim());
    else if (cmd === "check") console.log(JSON.stringify(checkLooks()));
    else { console.error("usage: ringmaster looks add '<look json>'|--file <json file> [--capture <path>] [--relook <L-id>] [--sizes-differ <why>] | ringmaster looks check"); process.exit(2); }
  } catch (e) {
    console.error(String(e.message ?? e));
    if (cmd === "add" && ti < 0) { const out = outOfStep(arg); if (out) console.error(out); }
    process.exit(1);
  }
}
