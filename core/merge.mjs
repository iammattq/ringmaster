#!/usr/bin/env node
// The PM's whole merge in one command (T65): what it did by hand in 6 to 10 calls.
//
//   ringmaster merge <branch> <D###|L###> [--fix|--feature|--breaking] [--area harness|board] [--fixes <code>|old] [--member <name>] [--done '<words>'] [--fix-red]
//   ringmaster merge <branch> --fix|--feature|--breaking [--area harness|board] [--fixes <code>|old] [--member <name>] [--done '<words>'] [--fix-red]
//                                                                an S card's branch (T104): no decide or look; --done's
//                                                                words replace its first commit's subject as the done
//                                                                line (one fix only: a batch refuses it, T156)
//
// The done line's kind (T163, D-T163kind): the release planner reads it from the line's prefix ("Fix: ", "Breaking: ",
// none for a feature). It comes from the flag, else from the decide's `kind` (or its paired look's), else from the look
// merged alone; with none, the merge is refused at the guard, before anything is merged. An S merge needs the flag (one
// kind for every fix in a batch). A release/* branch writes no done line, so needs no kind.
// A fix's area (T180, M3 of the metrics plan): --area harness|board, else the decide's `area` (or its paired look's, or
// the look's merged alone); with none, a fix is refused at the guard, as a missing kind is. What it repairs comes the
// same way (--fixes, else `fixes`: a card's code, or old), and may be left out. Both go to the metrics log as a `repair`
// event per fix line (core/metrics-events.mjs), not on the line; a feature or breaking merge takes neither flag.
//
// Tiers (T104, core/tiers.mjs; the card's tier is in taken.json). V and L (and H) merge on a look or a decide, as here.
// An S branch merges with no id once the PM recorded its diff-only reviewer's pass at the branch's head (`ringmaster
// reviewed`): the guard checks the real diff against main, not the label (a harness path, a guard file, a lockfile, or
// over 50 changed lines a fix refuses: post a merge decide instead), and a head that moved since the review refuses. A
// batch's fixes each get a done line; a fix the review dropped (`reviewed --drop`) is left out. An S merge
// goes through before the whole suite (its member ran only the touched tests): the merge starts it on main, at the
// merged commit (core/suite.mjs). What merges is the reviewed commit itself (its full sha), never the branch name. While a suite on main is red,
// every merge is refused, naming the run, except one with --fix-red (the fix), whose merge starts the suite again.
// A project whose config has `"suiteAfter": "every"` (T342, D-suiteall) gets the suite after every merge, a decide's,
// a look's and a release/* bump's too, started once (--fix-red or not); unset, only S and --fix-red merges start it.
// Any other value is refused at the guard, before anything merges.
// No suite starts when the merged code already passed the whole suite (T480, core/suite.mjs coveringRun): main is
// recorded green from that run, and the merge says which.
//
// A look without `for` stands in for the decide (D-T84merge, T85): a bare "Good" on it is the approval. --expect (and
// --look-expect, for the paired look) refuse the merge unless the designer's answer is still exactly that (the doorbell's
// routine merges, T85). `ringmaster merge` and `ringmaster answer` run one at a time (bin/ringmaster's flock).
//
// Each step prints one line; the first that fails stops the command, says where, and exits 1:
//   1. guard      a branch stacked on another (T125, `team --base`) is refused until its base is in main, naming it (a
//                 base no longer a branch counts as not stacked, and the step says so); when the base has an approved
//                 decide or look on the queue, the base merges first, on it, with its own kind (T245), and then this one;
//                 the decide is on the queue with the designer's answer, which approves (Merge, Yes, or the rec's option), the branch has a recorded head (D339: never a
//                 merge without one; merge-heads.json is only read) and hasn't moved since (T48), and the main checkout
//                 is on main with no changes to tracked files, no staged changes, no merge in progress, and no local
//                 change or untracked file at a path the branch changes (T215: a refused or failed merge leaves the
//                 working tree as it found it; a refusing git merge rewinds the tree itself, and can lose files doing it)
//                 With a dev repository (config devRemote, T321), the branch's PR there is open at the commit being
//                 merged and both its required checks passed (core/pr.mjs gate, asked of GitHub then; an S merge too).
//                 Every merge in a project with a public copy (publicRepo, D-T505scope), PR or not: the commit being
//                 merged brings no private project's name onto main (T505,
//                 core/pr.mjs namesAt: the release's name check, as pr open runs it), each named as file:line
//   2. merge      git merge --no-ff, its message the decide's title and id and the commit trailer; a conflict is aborted.
//                 With a PR (T321): the approval commented on it (the designer's answer, or the PM's review for an S
//                 merge), then main pushed to the dev repo, which marks the PR merged (a failure is said, never a Stop)
//   3. answer     ringmaster answer <D###> (and the look paired with it), with the designer's words
//   4. done       the decide's title in plain words (or --done's words, when the title reads badly as what landed), as a
//                 done line ending "(<codes>, <D###>, <member>)"; the taken cards it names get `finished: {by: "merge", at}` (T114)
//                 A release/* branch (a version bump, T129) writes no done line and finishes no card: "done: none for a version bump"
//                 Each card it finishes that already has stats (<data>/stats/<ID>.json) gets a last round ending at the
//                 merge (T472): `node core/stats.mjs snap` in a detached process, appending to <ID>.rounds.jsonl only;
//                 it prints nothing here and can't fail or slow the merge
//   5. now        the member's `now` cleared (--member, else the member whose worktree is on the branch)
//   6. release    ringmaster release plan: the new done line into a planned version
//   7. sync       ringmaster sync in the background when this project is the harness's source (its log in STATE)
//   8. rebase     each other member whose branch now conflicts with main gets a notice (core/notices.mjs), and so does each
//                 one stacked on this branch (T125), conflict or not; an idle one is named with the SendMessage line to
//                 send, as no hook runs in an idle session
//      site       (T379) a merge whose diff touches site/ (in a project with site/build.sh) rebuilds the site's tailnet
//                 preview in the background: built on the PC at the merged commit (SITE_BASE_PATH=/preview/site,
//                 `ringmaster heavy --kind build --on pc`), then `ringmaster previews publish site`, its log in
//                 STATE/site-preview.log; one line says it started. Its failure never fails the merge. Others: no line
//      watch      (T374) each merged card whose brief has a `Watch: <signal>` line: the signal kept with the change (a
//                 `watch` event, core/metrics-events.mjs) for the check-in's comparison a week on; no line without one
//   9. close      the member's window, when its worktree is clean (D-close2; `ringmaster close`, never --force)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWERS, CONFIG, DATA, MACHINE, PROJECT, QUEUE, STATE, TAKEN, needProject, treeAt } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { headOf, recordedHead, stampOf } from "./merge-heads.mjs";
import { branchCodes } from "./board/origins.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { personOf, readBoardFile, setNow, writeBoardFile } from "./status.mjs";
import { logPm } from "./pm-log.mjs";
import { KINDS, addDone, finishTaken, takeKind, withKind } from "./done.mjs";
import { inMain, memberBranches, rebaseNotices } from "./notices.mjs";
import { approves, lookApproves, stackOf } from "./stack.mjs";
import { gate, landed, namesAt } from "./pr.mjs";
import { branchTier, briefOf, diffOf, fixCodes, notSmall, refreshNext } from "./tiers.mjs";
import { fullHead, reviewOf } from "./reviewed.mjs";
import { coverSuite, coveringRun, holdMerge, redRun, startSuite } from "./suite.mjs";
import { AREAS, WATCH_DAYS, append, areaWrong, readWatch, repairEvent, takeArea } from "./metrics-events.mjs";
/** Card `code`'s category (T213) from taken.json, for its repair event; undefined for none. */
const categoryOf = (code) => (readJson(TAKEN, []).find(t => t?.id === code)?.category) || undefined;

const USAGE = "ringmaster merge <branch> [<D###|L###>] [--fix|--feature|--breaking] [--area harness|board] [--fixes <code>|old] [--member <name>] [--done '<words>'] [--expect '<answer>'] [--look-expect '<answer>'] [--fix-red]";
const TRAILER = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>";
const here = path.dirname(fileURLToPath(import.meta.url));

class Stop extends Error {}
/** A merge held for green (T156): refused only because main is red, on an approved answer. Exit 4. */
class Held extends Stop {}
const git = (...a) => execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (...a) => { try { return git(...a); } catch { return ""; } };

/**
 * The main checkout's uncommitted changes to tracked files (T167, D-mergeData), less those inside the data folder: a
 * project that tracks it (docs/, say) has the board's own writes there. Throws the guard's Stop on any other
 * change; returns the guard's note on the ignored ones ("" for none). A data folder at or above the project root, or
 * outside it, excludes nothing.
 *
 * And nothing git merge would refuse is left to it (T215): a refusing git merge rewinds the tree itself (`stash create`,
 * `read-tree --reset -u HEAD`, then `stash apply --index`, its errors ignored), and when that apply fails, staged-new
 * files are gone from disk and edits reset, as another project's were. So it refuses here, naming them, before anything
 * touches the tree: a merge in progress, any staged change (the data folder's too), and a local edit or untracked file
 * at a path `ref` changes.
 */
function cleanCheckout(ref) {
  // a merge in progress would make git merge fail, and aborting it (reset --merge) deletes files staged as new
  if (tryGit("rev-parse", "-q", "--verify", "MERGE_HEAD")) throw new Stop(`guard: the main checkout has a merge in progress (MERGE_HEAD ${tryGit("rev-parse", "--short=10", "MERGE_HEAD")}): finish it or abort it by hand, then merge again`);
  // git merge won't run over staged changes, the data folder's included
  const staged = git("diff", "--cached", "--name-only", "-z").split("\0").filter(Boolean);
  if (staged.length) throw new Stop(`guard: the main checkout has staged changes, which git merge won't run over: ${staged.slice(0, 5).join(", ")}${staged.length > 5 ? ` and ${staged.length - 5} more` : ""}; commit or unstage them, then merge again`);
  // untrimmed: an entry starts with its status's space; its paths are from the repo's top folder
  const out = execFileSync("git", ["-C", PROJECT, "status", "--porcelain", "-z", "--untracked-files=no"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  const real = (f) => { try { return fs.realpathSync(f); } catch { return f; } };
  const rel = path.relative(real(git("rev-parse", "--show-toplevel")), real(DATA));
  const inData = rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? (f) => f.startsWith(rel + "/") : () => false;
  const other = [];
  let board = 0;
  for (let i = 0; i < out.length; i++) {
    const files = [out[i].slice(3)];
    // a rename or copy is followed by its origin
    if (/^[RC]|^.[RC]/.test(out[i])) files.push(out[++i]);
    if (files.every(inData)) board++;
    else other.push(files[0]);
  }
  if (other.length) throw new Stop(`guard: the main checkout has uncommitted changes to tracked files: ${other.slice(0, 5).join(", ")}${other.length > 5 ? ` and ${other.length - 5} more` : ""}`);
  // the files the merge changes (from the merge base), against the local ones: edited, or untracked on disk
  // a branch with no merge base with main (an orphan) fails here: a plain refusal, never a stack trace (T505 round 2)
  let diff;
  try { diff = git("diff", "--name-only", "--no-renames", "-z", `HEAD...${ref}`); }
  catch (e) { throw new Stop(`guard: ${ref} can't be compared with main (${String(e.stderr || e.message).trim().split("\n").pop()}): a branch with no history in common with main isn't merged. Nothing was merged`); }
  const changes = new Set(diff.split("\0").filter(Boolean));
  const local = execFileSync("git", ["-C", PROJECT, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  const inWay = local.map(e => e.slice(3)).filter(f => changes.has(f));
  if (inWay.length) throw new Stop(`guard: the merge changes files that have local changes in the main checkout: ${inWay.slice(0, 5).join(", ")}${inWay.length > 5 ? ` and ${inWay.length - 5} more` : ""}; commit, move or discard them, then merge again`);
  return board ? `; ignoring ${board} changed board file${board === 1 ? "" : "s"} in ${rel}/` : "";
}

/**
 * `git merge --no-ff -m <msg> <ref>` in the main checkout; on failure, throws the merge step's Stop. A conflict is
 * aborted only when this merge started one (MERGE_HEAD now exists; the guard refused one already in progress): a failure
 * before git started (local changes in the way) touched nothing, and its abort would be another merge's (T215).
 */
function gitMerge(msg, ref) {
  const r = spawnSync("git", ["-C", PROJECT, "merge", "--no-ff", "-m", msg, ref], { encoding: "utf8" });
  if (r.status === 0) return;
  const conflicted = tryGit("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
  const started = !!tryGit("rev-parse", "-q", "--verify", "MERGE_HEAD");
  if (started) spawnSync("git", ["-C", PROJECT, "merge", "--abort"]);
  throw new Stop(`merge: git merge failed${conflicted.length ? `, conflicts in ${conflicted.join(", ")}${started ? " (aborted; main is as it was)" : ""}` : `: ${gitSaid(r)}`}`);
}

/** git's refusal in one line: its first line, and the files it lists under it, indented (T167: "would be overwritten
 *  by merge:" names them only there). */
const gitSaid = (r) => {
  const [first, ...rest] = (r.stderr || r.stdout).trim().split("\n");
  const files = rest.filter(l => /^\s/.test(l)).map(l => l.trim()).filter(Boolean);
  return `${first}${files.length ? ` ${files.join(", ")}` : ""}`;
};

/** The decide's title as plain words: no leading "Merge" or run of codes before a colon ("T64: …"), no final parenthetical. */
export function plainTitle(title) {
  return String(title ?? "").replace(/\s+/g, " ").trim()
    .replace(/^merge\b\s*[:,-]?\s*/i, "")
    .replace(/^(?:[A-Z]{1,4}\d+[a-z]?(?:\s*[·,+&/]\s*|\s+and\s+)?)+:\s*/, "")
    .replace(/[\s?]+$/, "").replace(/\s*\([^()]*\)[\s.?]*$/, "").replace(/[\s?]+$/, "");
}

/** The PR gate (T321): with a dev repository set, the branch's PR open at `sha` with its checks passed; null with none.
 *  Its refusal is the guard's Stop. */
function prGate(branch, sha) {
  let named;
  // a check that can't run (no merge base with main, say) refuses in plain words, never a stack trace
  try { named = namesAt(branch, sha, `${branch} not merged`); }
  catch (e) { throw new Stop(`guard: the private-name check couldn't run on ${branch} at ${String(sha).slice(0, 10)} (${String(e.message).split("\n")[0]}). ${NO_KIND}`); }
  if (named) throw new Stop(`guard: ${named}`);
  try { return gate(branch, sha); } catch (e) { throw new Stop(`guard: ${e.message}`); }
}

export { approves, baseApproval, lookApproves } from "./stack.mjs";

/** Whether `branch` is a release branch (release/*): a version bump, not a feature or a fix (T129). */
export const isBumpBranch = (branch) => /^release\//.test(String(branch ?? ""));

/** `words` as a `kind` line (withKind), its words capitalized after any prefix ("Fix: Columns snap"). */
const kindCap = (words, kind) => withKind(words, kind).replace(/^((?:Fix|Breaking): )?(.)/, (_, p, c) => (p ?? "") + c.toUpperCase());

/** The done line for a merge: the plain title (as a `kind` line, T163), then "(codes, D###, member)". */
export function doneLine(item, branch, member, words, kind) {
  const title = String(item.title ?? item.q ?? "");
  const codes = [...new Set([...branchCodes(branch), ...leadingCodes(title), ...finalCodes(title)])];
  const plain = plainTitle(words ?? title) || branch;
  return `${kindCap(plain, kind)} (${[...codes, item.id, ...(member ? [member] : [])].join(", ")})`;
}

const NO_KIND = "Nothing was merged";
/**
 * The kind of a merge's done line (T163): the flag's, else the decide's `kind` (or its paired look's), else the look's
 * merged alone. Throws a Stop naming how to give it when there's none, or when it isn't fix, feature or breaking.
 */
export function kindFor(flag, item, pair) {
  const k = flag ?? item?.kind ?? pair?.kind;
  if (k === undefined) throw new Stop(`guard: no kind for ${item?.id ?? "this merge"}'s done line: give --fix, --feature or --breaking, or post the decide (or look) with "kind". ${NO_KIND}`);
  if (!KINDS.includes(k)) throw new Stop(`guard: ${item?.id ?? "the merge"}'s kind is fix, feature or breaking, not ${JSON.stringify(k)}. ${NO_KIND}`);
  return k;
}

/**
 * A fix's area and what it repairs (T180): the flags', else the decide's `area` and `fixes` (or its paired look's).
 * Throws a Stop when a fix has no area (or one that isn't harness or board), or a feature or breaking merge is given the
 * flags. Returns { area, fixes } for a fix, {} for the rest.
 */
export function areaFor(kind, tags, item, pair) {
  if (kind !== "fix") {
    const wrong = areaWrong(kind, tags);
    if (wrong) throw new Stop(`guard: ${wrong}. ${NO_KIND}`);
    return {};
  }
  const area = tags.area ?? item?.area ?? pair?.area, fixes = tags.fixes ?? item?.fixes ?? pair?.fixes;
  if (!area) throw new Stop(`guard: ${areaWrong("fix", {})}, or post the decide (or look) with "area". ${NO_KIND}`);
  if (!AREAS.includes(area)) throw new Stop(`guard: ${item?.id ?? "the merge"}'s area is harness or board, not ${JSON.stringify(area)}. ${NO_KIND}`);
  return { area, ...(fixes ? { fixes: String(fixes) } : {}) };
}
/** The flags that give `tags` again, for a held merge's args. */
const tagArgs = (tags) => [...(tags.area ? ["--area", tags.area] : []), ...(tags.fixes ? ["--fixes", tags.fixes] : [])];

/** A merge's line on the PM's log (T137): "Merged T5: <the done line's words>", its codes up front. */
export const mergedWords = (line) => {
  // the task codes standing alone in its final parenthetical (not D-T136m's, nor a decide's own number)
  const end = /\(([^()]*)\)[\s.]*$/.exec(line)?.[1] ?? "";
  const codes = [...new Set(end.split(/\s*,\s*/).filter(c => /^[A-Z]{1,4}\d+[a-z]?$/.test(c) && !/^[DFQL]\d+$/.test(c)))];
  return `Merged ${codes.length ? codes.join(", ") + ": " : ""}${line.replace(/\s*\([^()]*\)[\s.]*$/, "")}`;
};

/** What's wrong with a merge's flags (T156), named, or "": a refusal says which combination, not only the usage line. */
function usageWrong({ args, branch, id, mi, memberArg, di, words, ei, expect, li, lookExpect }) {
  const flag = args.find(a => /^--?[A-Za-z]/.test(a));
  if (flag) return `${flag} isn't a merge flag`;
  if (!branch) return "no branch named";
  if (args.length > 2) return `one branch and at most one decide or look, not ${args.length} words (${args.join(" ")})`;
  if (mi >= 0 && !memberArg?.trim()) return "--member needs a member's name";
  if (di >= 0 && !words?.trim()) return "--done needs the done line's words";
  if (ei >= 0 && expect === undefined) return "--expect needs the answer it expects";
  if (li >= 0 && lookExpect === undefined) return "--look-expect needs the answer it expects";
  if (!id && (ei >= 0 || li >= 0)) return `${ei >= 0 ? "--expect" : "--look-expect"} checks the designer's answer to a decide or look, and an S merge (no id) has none`;
  return "";
}

export function merge(argv, say = console.log) {
  let args, flagKind, tags;
  try { ({ kind: flagKind, rest: args } = takeKind([...argv])); const { rest, ...t } = takeArea(args); args = rest; tags = t; }
  catch (e) { throw new Stop(`usage: ${e.message}\n${USAGE}`); }
  const mi = args.indexOf("--member");
  const memberArg = mi >= 0 ? args.splice(mi, 2)[1] : undefined;
  const di = args.indexOf("--done");
  const words = di >= 0 ? args.splice(di, 2)[1] : undefined;
  // the doorbell's run (T85): the answers it acted on, so one the designer changed meanwhile is refused, not merged
  const ei = args.indexOf("--expect");
  const expect = ei >= 0 ? args.splice(ei, 2)[1] : undefined;
  const li = args.indexOf("--look-expect");
  const lookExpect = li >= 0 ? args.splice(li, 2)[1] : undefined;
  const fi = args.indexOf("--fix-red");
  const fixRed = fi >= 0 && !!args.splice(fi, 1);
  const [branch, id] = args;
  const wrong = usageWrong({ args, branch, id, mi, memberArg, di, words, ei, expect, li, lookExpect });
  if (wrong) throw new Stop(`usage: ${wrong}\n${USAGE}`);

  // 1. guard
  const every = suiteEvery();
  // the designer's answer: on the queue, answered, still what --expect says, and approving
  const answered = () => {
    const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {});
    // a look alone is its own merge approval (D-T84merge, T85): "Good" on it merges its branch
    const item = (q.decide ?? []).find(d => d.id === id) ?? (q.look ?? []).find(l => l.id === id && !l.for);
    if (!item) throw new Stop(`guard: ${id} isn't a decide (or a look without "for") on the queue`);
    const isLook = !(q.decide ?? []).includes(item);
    if (!String(given[id] ?? "").trim()) throw new Stop(`guard: the designer hasn't answered ${id} on the board`);
    const changed = (x, want) => { if (want !== undefined && String(given[x] ?? "").trim() !== want) throw new Stop(`guard: the designer's answer to ${x} is now "${String(given[x] ?? "").trim()}", not "${want}"`); };
    changed(id, expect);
    const pair = isLook ? undefined : (q.look ?? []).find(l => l.for === id);
    if (lookExpect !== undefined) {
      if (!pair) throw new Stop(`guard: ${id} has no paired look for --look-expect`);
      changed(pair.id, lookExpect);
    }
    if (!(isLook ? lookApproves(given[id]) : approves(given[id], item))) throw new Stop(`guard: the designer's answer to ${id} doesn't approve the merge: "${String(given[id]).trim()}"`);
    return { q, given, item, pair };
  };
  // main is red (T104): every merge waits for green, but the fix's
  const red = redRun();
  if (red && !fixRed) {
    const why = `main is red: run ${red.id} (${red.label}, at ${red.commit}) failed, so every merge is held until main is green (its output: ${red.log})`;
    // an approved merge is held for green (T156), with the answers it was approved on: it runs by itself when main passes
    let ok = null;
    if (id) try { ok = answered(); } catch (e) { if (!(e instanceof Stop)) throw e; }
    if (ok) {
      // the kind is checked before holding (T163): a merge held for green runs by itself, with no one to give it
      if (!isBumpBranch(branch)) areaFor(kindFor(flagKind, ok.item, ok.pair), tags, ok.item, ok.pair);
      const look = ok.pair && String(ok.given[ok.pair.id] ?? "").trim();
      const held = [branch, id, ...(flagKind ? [`--${flagKind}`] : []), ...tagArgs(tags), ...(memberArg ? ["--member", memberArg] : []), ...(words ? ["--done", words] : []),
        "--expect", String(ok.given[id]).trim(), ...(look ? ["--look-expect", look] : [])];
      const list = holdMerge({ branch, id, args: held, answers: { [id]: String(ok.given[id]).trim(), ...(look ? { [ok.pair.id]: look } : {}) } });
      throw new Held(`guard: ${why}. Held for green: ${branch} (${id}) merges by itself, once, when the suite on main passes (${list.length} held). Nothing was merged now`);
    }
    throw new Stop(`guard: ${why}. Merge the fix with --fix-red; the suite after it clears the red`);
  }
  // stacked (T125): the base goes in first, and the branch is rebased onto main after it
  // a base whose branch is gone (deleted after its merge) stacks nothing any more
  // (core/stack.mjs, the rule `ask` and `looks add` refuse by too, T373)
  const stack = stackOf(branch);
  const base = stack?.base;
  if (stack?.gone) say(`guard: ${branch} was stacked on ${base}, which is no longer a branch: merged as not stacked`);
  else if (stack) {
    // T245 (PM review v0.17.0, finding 6): the base's approved decide or look merges it first; with none, this waits
    const ok = stack.approval;
    if (!ok) throw new Stop(`guard: ${branch} is stacked on ${base}, which isn't in main yet: merge ${base} first, then the member rebases ${branch} onto main. ${branch} waits for that card's merge: no approved decide or look for ${base} is on the queue. ${NO_KIND}`);
    say(`guard: ${branch} is stacked on ${base}, not in main yet: merging ${base} first, on ${ok.id} ("${ok.answer.slice(0, 60)}")`);
    try { merge([base, ok.id], say); }
    catch (e) { if (e instanceof Stop && !(e instanceof Held)) throw new Stop(`${e.message} (merging the base ${base} first, on ${ok.id}; ${branch} not merged)`); throw e; }
    if (!inMain(base)) throw new Stop(`guard: ${base} merged on ${ok.id} but isn't in main; ${branch} not merged`);
  }
  if (!id) return small(branch, { memberArg, words, fixRed, red, say, flagKind, tags });
  const { q, given, item, pair } = answered();
  const isLook = !(q.decide ?? []).includes(item);
  const stamp = stampOf(item, q);
  if (stamp && stamp.branch !== branch) throw new Stop(`guard: ${id} is about ${stamp.branch}, not ${branch}`);
  const recorded = recordedHead(branch, q);
  if (!recorded) throw new Stop(`guard: ${branch} has no recorded head (D339): post its merge decide with "branch" (or a look), then merge`);
  const head = headOf(PROJECT, branch);
  if (!head) throw new Stop(`guard: no branch ${branch}`);
  // as the tool guard: a recorded head under 7 characters matches nothing
  if (recorded.length < 7 || !head.startsWith(recorded.slice(0, head.length))) {
    const log = tryGit("log", "--oneline", "--no-decorate", `${recorded}..${branch}`).split("\n").filter(Boolean);
    throw new Stop(`guard: ${branch} has moved since its head was recorded (${recorded} → ${head}${log.length ? `: ${log.slice(0, 5).join("; ")}` : ""}); review, re-post the decide or look, and merge again`);
  }
  const on = tryGit("symbolic-ref", "--short", "HEAD");
  if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  const ignored = cleanCheckout(branch);
  // the done line's kind (T163), and its words agreeing with it, before anything is merged
  const kind = isBumpBranch(branch) ? undefined : kindFor(flagKind, item, pair);
  if (kind) try { doneLine(item, branch, undefined, words, kind); } catch (e) { throw new Stop(`guard: ${e.message}. ${NO_KIND}`); }
  const repair = kind ? areaFor(kind, tags, item, pair) : {};
  const pr = prGate(branch, git("rev-parse", `refs/heads/${branch}^{commit}`));
  say(`guard: ${branch} is at its recorded head ${head}; ${id} answered "${String(given[id]).trim().slice(0, 60)}"${ignored}`);

  // 2. merge
  const title = String(item.title ?? item.q ?? item.what ?? "").replace(/\s+/g, " ").trim();
  const msg = `Merge ${branch.split("/").pop()}: ${plainTitle(title) || title.replace(/[\s?]+$/, "")} (${[...new Set([...branchCodes(branch), ...leadingCodes(title), ...finalCodes(title)])].concat(id).join(", ")})\n\n${CONFIG.commitTrailer ?? TRAILER}`;
  gitMerge(msg, branch);
  const merged = git("rev-parse", "--short=10", "HEAD");
  say(`merge: ${branch} merged into main at ${merged}`);
  if (pr) for (const l of landed(branch, `Approved by the designer on the board (${id}: "${String(given[id]).trim()}"); merged into main at ${merged}`)) say(l);

  // 3. answer (the paired look first: it shares the designer's answer batch)
  const look = isLook ? undefined : (q.look ?? []).find(l => l.for === id);
  for (const x of [look?.id, id].filter(Boolean)) {
    if (x !== id && !String(given[x] ?? "").trim()) continue;
    const a = spawnSync("node", [`${here}/answer.mjs`, x], { encoding: "utf8", env: process.env });
    if (a.status !== 0) throw new Stop(`answer: ringmaster answer ${x} failed: ${(a.stderr || a.stdout).trim()} (the merge stands at ${merged})`);
  }
  say(`answer: ${look && String(given[look.id] ?? "").trim() ? `${look.id} and ` : ""}${id} recorded and cleared`);

  // 4. done and 5. now, in one write of the board
  const board = readBoardFile();
  const member = memberArg ?? memberBranches(board).find(m => m.branch === branch)?.name;
  if (member && !personOf(board, member)) throw new Stop(`done: no one person on the board is ${member} (nothing written to the board; the merge and answer stand)`);
  // a release/* branch is a version bump (T129): no done line, so no feature in the next release, and no card finished
  const bumpOnly = isBumpBranch(branch);
  const line = bumpOnly ? null : doneLine(item, branch, member, words, kind);
  if (line) addDone(board, line);
  if (member) setNow(board, member, null);
  writeBoardFile(board);
  // the taken cards it merges are finished on the card itself (T114), not inferred later from the line
  const marked = line ? finishTaken(finalCodes(line), "merge") : [];
  snapRounds(marked);
  // the fix's repair on the metrics log (T180), keyed by its first card code, else the decide it merged on (T202)
  const logged = line && repair.area && append(DATA, () => repairEvent(line, finalCodes(line)[0] ?? id, { ...repair, category: categoryOf(finalCodes(line)[0]) }));
  say(line ? `done: ${line}${marked.length ? `; finished: ${marked.join(", ")}` : ""}${logged ? `; repair logged (${repair.area}${repair.fixes ? `, fixes ${repair.fixes}` : ""})` : ""}` : `done: none for a version bump (${branch})`);
  if (line) watchChange(finalCodes(line), merged, say);
  logPm(line ? mergedWords(line) : `Merged ${branch}`, "merged");
  say(member ? `now: ${member}'s now cleared` : "now: no member's worktree is on this branch (name one with --member)");

  if (fixRed || every) suiteAfter(merged, branch, say, red);
  return after({ branch, member, board, merged, id, say });
}

/** An S card's merge (T104): no decide or look; the PM's recorded review at the head and the real diff stand for them. */
function small(branch, { memberArg, words, fixRed, red, say, flagKind, tags }) {
  const tier = branchTier(branch);
  if (tier !== "S") throw new Stop(`guard: no decide or look named, and ${branch} isn't an S card's branch (${tier ? `tier ${tier}` : "no single tier in taken.json"}): merge it with its decide or look`);
  const review = reviewOf(branch);
  if (!review) throw new Stop(`guard: ${branch} has no recorded review: run the diff-only reviewer, then ringmaster reviewed ${branch} <head>`);
  // the reviewed commit itself, whole: what's checked, diffed and merged below is this sha, never the branch name, so a
  // commit landing on the branch meanwhile can't go in unreviewed
  const sha = fullHead(branch);
  if (!sha) throw new Stop(`guard: no branch ${branch}`);
  const head = sha.slice(0, 10);
  if (review.head.length < 7 || !sha.startsWith(review.head)) {
    const log = tryGit("log", "--oneline", "--no-decorate", `${review.head}..${sha}`).split("\n").filter(Boolean);
    throw new Stop(`guard: ${branch} has moved since its review (${review.head.slice(0, 10)} → ${head}${log.length ? `: ${log.slice(0, 5).join("; ")}` : ""}); review the new head and record it again`);
  }
  const dropped = review.dropped ?? [];
  const codes = fixCodes(branch, sha).filter(c => !dropped.includes(c));
  const diff = diffOf(sha);
  const why = notSmall(diff, Math.max(1, codes.length));
  if (why.length) throw new Stop(`guard: ${branch} isn't a small fix: ${why.join("; ")}. Post a merge decide (with "branch") and merge with its id`);
  const on = tryGit("symbolic-ref", "--short", "HEAD");
  if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  const ignored = cleanCheckout(sha);
  // T163: an S merge has no decide or look to carry the kind, so the flag gives it (one kind for every fix in a batch)
  if (!flagKind) throw new Stop(`guard: an S merge needs its done line's kind: give --fix, --feature or --breaking (one for every fix in the branch). ${NO_KIND}`);
  // T180: a fix's area from its flag (one for every fix in the branch)
  const repair = areaFor(flagKind, tags);
  const pr = prGate(branch, sha);
  say(`guard: ${branch} (S) is at its reviewed head ${head}; ${diff.length} file${diff.length === 1 ? "" : "s"}, ${diff.reduce((n, d) => n + d.lines, 0)} lines${dropped.length ? `; dropped by the review: ${dropped.join(", ")}` : ""}${ignored}`);

  // each fix's words: its first commit's subject, else its card
  const subjects = tryGit("log", "--reverse", "--format=%s", `main..${sha}`).split("\n").filter(Boolean);
  const taken = readJson(TAKEN, []);
  // --done's words replace the one fix's (T156); a batch has a line per fix, so one --done can't say which
  if (repair.fixes && codes.length > 1) throw new Stop(`guard: --fixes names what one fix repairs, but ${branch} is a batch of ${codes.length} fixes (${codes.join(", ")}): merge without --fixes. ${NO_KIND}`);
  if (words !== undefined && codes.length > 1) throw new Stop(`guard: --done gives one done line, but ${branch} is a batch of ${codes.length} fixes (${codes.join(", ")}), each with its own line from its first commit's subject: merge without --done, then reword a line with ringmaster done --edit <code> '<words>'`);
  const fixes = codes.map(c => {
    const s = subjects.find(x => leadingCodes(x).includes(c));
    const plain = plainTitle(words ?? s ?? taken.find(t => t.id === c)?.text ?? c) || c;
    const cap = plain.charAt(0).toUpperCase() + plain.slice(1);
    try { return { code: c, plain: cap, line: kindCap(cap, flagKind) }; }
    catch (e) { throw new Stop(`guard: ${c}: ${e.message}. ${NO_KIND}`); }
  });
  const title = fixes.length === 1 ? fixes[0].plain : `small fixes: ${fixes.map(f => f.plain).join("; ")}`;
  const msg = `Merge ${branch.split("/").pop()}: ${title} (${codes.join(", ")})\n\n${CONFIG.commitTrailer ?? TRAILER}`;
  gitMerge(msg, sha);
  const merged = git("rev-parse", "--short=10", "HEAD");
  say(`merge: ${branch} merged into main at ${merged} (its reviewed commit ${head})`);
  if (pr) for (const l of landed(branch, `Merged on the PM's review (D-T104, an S fix reviewed at ${review.head.slice(0, 10)}); merged into main at ${merged}`)) say(l);
  say(`answer: none (an S merge on the PM's review at ${review.head})`);

  const board = readBoardFile();
  const member = memberArg ?? memberBranches(board).find(m => m.branch === branch)?.name;
  if (member && !personOf(board, member)) throw new Stop(`done: no one person on the board is ${member} (nothing written to the board; the merge stands)`);
  const lines = fixes.map(f => `${f.line} (${[f.code, ...(member ? [member] : [])].join(", ")})`);
  for (const l of lines) addDone(board, l);
  if (member) setNow(board, member, null);
  writeBoardFile(board);
  const marked = finishTaken(codes, "merge");
  snapRounds(marked);
  // each fix's repair on the metrics log (T180)
  const logged = repair.area ? fixes.filter((f, i) => append(DATA, () => repairEvent(lines[i], f.code, { ...repair, category: categoryOf(f.code) }))).length : 0;
  say(`done: ${lines.join(" | ")}${marked.length ? `; finished: ${marked.join(", ")}` : ""}${logged ? `; ${logged === 1 ? "repair" : `${logged} repairs`} logged (${repair.area})` : ""}`);
  watchChange(codes, merged, say);
  logPm(fixes.map(f => `Merged ${f.code}: ${f.line}`).join("; "), "merged");
  say(member ? `now: ${member}'s now cleared` : "now: no member's worktree is on this branch (name one with --member)");
  const reviews = readJson(`${STATE}/reviewed.json`, {});
  delete reviews[branch];
  writeJson(`${STATE}/reviewed.json`, reviews);

  // every S merge gets the whole suite after it (T104 review): the member ran only the touched tests
  suiteAfter(merged, branch, say, red);
  return after({ branch, member, board, merged, id: codes.join(", "), say });
}

/** T472: a last stats round, ending now, for each finished card that has stats: a detached `stats.mjs snap` each, its
 *  output and any error dropped, so the merge says and waits for nothing. T475: then one detached `stats.mjs replies`,
 *  the same way, adding the replies since the last run to the ledger (it does nothing until the PM has built one). */
function snapRounds(codes) {
  const until = new Date().toISOString();
  const detached = (args) => {
    try {
      const p = spawn(process.execPath, [`${here}/stats.mjs`, ...args], { detached: true, stdio: "ignore", env: process.env, cwd: PROJECT });
      p.on("error", () => {});
      p.unref();
    } catch {}
  };
  for (const c of codes) if (fs.existsSync(`${DATA}/stats/${c}.json`)) detached(["snap", c, "--source", "merge", "--until", until]);
  detached(["replies", "--after-merge"]);
}

/**
 * T374: each merged card's `Watch:` line (its brief's) kept with the change, a `watch` event at the merge commit's
 * time, so the check-in compares its signal a week on. One line says what; a card with no Watch line says nothing, and a
 * word that names no signal is left out, said, never refused. Never throws: the merge stands.
 */
function watchChange(codes, merged, say) {
  try {
    const at = tryGit("show", "-s", "--format=%aI", "HEAD"), said = [];
    const when = new Date(Date.parse(at) || Date.now());
    for (const code of codes) {
      const w = readWatch(briefOf(code));
      if (!w) continue;
      if (w.signals.length && append(DATA, { kind: "watch", code, signals: w.signals, merged: when.toISOString(), merge: merged })) said.push(`${code} watches ${w.signals.join(", ")}`);
      if (w.bad.length) said.push(`${code}'s Watch line names no signal in ${w.bad.map(b => `"${b}"`).join(", ")} (left out)`);
    }
    if (said.length) say(`watch: ${said.join("; ")}; compared on ${new Date(when.getTime() + WATCH_DAYS * 86_400_000).toISOString().slice(0, 10)}`);
  } catch (e) { say(`watch: not kept (${e instanceof Error ? e.message : e})`); }
}

/** Whether the project's config asks for the suite after every merge (T342): `"suiteAfter": "every"`; unset is false,
 *  anything else a Stop, so a misspelt setting never merges as if it were off. */
function suiteEvery() {
  const v = CONFIG.suiteAfter;
  if (v === undefined || v === null) return false;
  if (v === "every") return true;
  throw new Stop(`guard: the project config's suiteAfter is ${JSON.stringify(v)}; the only setting is "every" (the suite after every merge), or leave it out (after S and --fix-red merges only). Nothing was merged`);
}

/** The suite on main after this merge (T104): started in the background through ringmaster heavy, unless this exact
 *  code already passed the whole suite (T480): then it is recorded green from that run, and none starts. */
function suiteAfter(merged, branch, say, red) {
  const by = coveringRun(merged);
  if (by) {
    coverSuite({ commit: merged, after: branch, by });
    say(`suite: not run again: this code already passed the whole suite (${by.label}, ${by.at}); main is green at ${merged}${red ? `, which clears the red of run ${red.id}` : ""}`);
    return;
  }
  const r = startSuite({ commit: merged, after: branch });
  say(`suite: started on main at ${merged}, after the merge (${r.label}; ${red ? `main is red since run ${red.id}: green clears it` : "a red result holds every further merge"})`);
}

/** Whether merge commit `merged` changed anything under site/ (against its first parent, main before the merge) and
 *  the project builds a site there (site/build.sh at that commit). T379. */
export function touchesSite(merged, project = PROJECT) {
  const diff = spawnSync("git", ["-C", project, "diff", "--name-only", `${merged}^1`, merged, "--", "site/"], { encoding: "utf8" });
  if (diff.status !== 0 || !diff.stdout.trim()) return false;
  return spawnSync("git", ["-C", project, "cat-file", "-e", `${merged}:site/build.sh`]).status === 0;
}

/** The shell line that rebuilds the site's preview (T379): the build on the PC at the merged commit (HEAVY_COMMIT, set
 *  by the caller), its out dir back on the laptop, then published as preview `site` only if the build came back whole
 *  (the laptop's copy is emptied first, so a failed bring-back leaves no index.html and the publish refuses). The copy
 *  is removed afterwards either way (publish keeps its own); the line exits with the build's or the publish's code. */
export function sitePreviewScript(rm, out, branch) {
  const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  return `rm -rf ${q(out)} && ${q(rm)} heavy ${q(`site preview after ${branch}`)} --kind build --on pc --out ${q(out)} sh -c ${q(`SITE_BASE_PATH=/preview/site site/build.sh ${q(out)}`)} && ${q(rm)} previews publish site ${q(out)}; s=$?; rm -rf ${q(out)}; exit $s`;
}

/** Starts the site preview's rebuild in the background when the merge touched site/ (T379); says one line then, none
 *  otherwise. Never throws: the merge has landed whatever happens here. */
function sitePreview(merged, branch, say) {
  try {
    if (!touchesSite(merged)) return;
    fs.mkdirSync(STATE, { recursive: true });
    // a dir per job (the merge's sha), so two site merges close together never empty each other's build
    const log = `${STATE}/site-preview.log`, out = `/tmp/ringmaster/${path.basename(PROJECT)}/site-preview-${merged}`;
    const rm = process.env.RINGMASTER_SITE_PREVIEW_RM || `${here}/../bin/ringmaster`;
    const fd = fs.openSync(log, "w");
    const env = { ...process.env, HEAVY_COMMIT: merged };
    delete env.RINGMASTER_PM;
    spawn("sh", ["-c", sitePreviewScript(rm, out, branch)], { detached: true, stdio: ["ignore", fd, fd], env, cwd: PROJECT }).unref();
    say(`site: the site touched, so its tailnet preview is rebuilding on the PC at ${merged} and publishing in the background (its result in ${log})`);
  } catch (e) {
    say(`site: couldn't start the site preview's rebuild (${e.message}); the merge stands`);
  }
}

/** The steps after the board is written: the release plan, sync, the automatic holds, rebase notices, close. */
function after({ branch, member, board, merged, id, say }) {
  // the new done line into a planned version (D318)
  const rp = spawnSync("node", [`${here}/release.mjs`, "plan"], { encoding: "utf8", env: process.env });
  if (rp.status !== 0) throw new Stop(`release: ringmaster release plan failed: ${(rp.stderr || rp.stdout).trim().split("\n")[0]} (the merge, answer and done line stand)`);
  // the plan's first line, and the version it readied by itself, if any (T100: "Cut <v>" is then in Your work)
  const out = rp.stdout.trim().split("\n").map(l => l.trim()), readied = out.find(l => / all its work has landed/.test(l));
  say(`release: ${out.find(Boolean) ?? "planned"}${readied ? `; ${readied}` : ""}`);

  // 6. sync
  const source = process.env.RINGMASTER_SOURCE || MACHINE.source || "";
  if (source && path.resolve(source) === path.resolve(PROJECT) && !process.env.RINGMASTER_MERGE_NO_SYNC) {
    fs.mkdirSync(STATE, { recursive: true });
    const log = `${STATE}/sync-after-merge.log`;
    const out = fs.openSync(log, "w");
    spawn(`${here}/../bin/ringmaster`, ["sync"], { detached: true, stdio: ["ignore", out, out], env: { ...process.env, RINGMASTER_SYNC_AFTER_MERGE: "1" } }).unref();
    say(`sync: started in the background (its result in ${log} and sync.json)`);
  } else say("sync: skipped (this project isn't the harness's source)");

  // T379: the site's tailnet preview, rebuilt when this merge touched site/
  sitePreview(merged, branch, say);

  // the automatic holds (T104): a card held only for this branch's files or its H card is free now
  refreshNext(writeJson);

  // 7. rebase notices
  const told = rebaseNotices(`${branch} merged at ${merged} (${id})`, { skip: branch });
  if (!told.length) say("rebase: no other member's branch conflicts with main");
  for (const t of told) {
    say(`rebase: ${t.name} (${t.branch}) ${t.base ? `is stacked on ${t.base}${t.files.length ? ` and conflicts in ${t.files.join(", ")}` : ""}` : `conflicts in ${t.files.join(", ")}`}: told in its inbox` +
      (t.idle ? `; it's idle, so SendMessage ${t.session}: "${t.text}"` : "; its hook shows it on its next tool call"));
  }

  // 9. close the member whose work this was, when its worktree is clean (the designer's standing OK, D-close2); a refusal
  // (busy, not opened by ringmaster team) is said, not a failure
  const tree = member ? treeAt(personOf(board, member)?.tree) || memberBranches(board).find(m => m.name === member)?.tree : undefined;
  if (!member) say("close: no member to close");
  else if (tree && spawnSync("git", ["-C", tree, "status", "--porcelain"], { encoding: "utf8" }).stdout.trim()) say(`close: ${member}'s worktree has uncommitted work; left open`);
  else {
    const c = spawnSync("node", [`${here}/sessions.mjs`, "close", member], { encoding: "utf8", env: process.env });
    say(`close: ${(c.stdout || c.stderr).trim().split("\n")[0] || `${member} closed`}`);
  }
  return told;
}

if (isMain(import.meta.url)) {
  needProject();
  try { merge(process.argv.slice(2)); }
  catch (e) {
    if (e instanceof Stop) { console.error(`ringmaster merge stopped at ${e.message}`); process.exit(e instanceof Held ? 4 : e.message.startsWith("usage") ? 2 : 1); }
    throw e;
  }
}
