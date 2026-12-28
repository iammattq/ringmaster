#!/usr/bin/env node
// The PM's whole merge in one command (T65): what it did by hand in 6 to 10 calls.
//
//   ringmaster merge <branch> <D###|L###> [--fix|--feature|--breaking] [--area harness|board|project] [--fixes <code>|old] [--member <name>] [--done '<words>']
//   ringmaster merge <branch> --fix|--feature|--breaking [--area harness|board|project] [--fixes <code>|old] [--member <name>] [--done '<words>']
//                                                                an S card's branch (T104): no decide or look; --done's
//                                                                words replace its first commit's subject as the done
//                                                                line (one fix only: a batch refuses it, T156)
//   ringmaster merge knowledge/<slug>                            a concept's branch (T508, `ringmaster concept save`): no
//                                                                decide or look: the designer's Save is the go, so its
//                                                                Save (<data>/concepts.json) must be at the branch's head,
//                                                                and the branch changes knowledge/<slug>.md only. No done
//                                                                line, no card; the PR gate and name check as any merge
//                                                                (D-T508save: its PR's suite was skipped, and so is the one after)
//
//   ringmaster merge release-notes/<version>                     a release's notes (T536, D-T536pub; `ringmaster release
//                                                                tagged` makes the branch): the designer's Release is the
//                                                                go, so its record (<data>/release-notes.json) must be at
//                                                                the branch's head, and the branch changes only that
//                                                                record's files under knowledge/releases/. As a concept's:
//                                                                no done line, no card, no suite; the PR gate and name check
//
// The done line's kind (T163, D-T163kind): the release planner reads it from the line's prefix ("Fix: ", "Breaking: ",
// none for a feature). It comes from the flag, else from the decide's `kind` (or its paired look's), else from the look
// merged alone; with none, the merge is refused at the guard, before anything is merged. An S merge needs the flag (one
// kind for every fix in a batch). A release/* branch writes no done line, so needs no kind.
// A fix's area (T180, M3 of the metrics plan): --area harness|board|project, else the decide's `area` (or its paired look's, or
// the look's merged alone); with none, a fix is refused at the guard, as a missing kind is. What it repairs comes the
// same way (--fixes, else `fixes`: a card's code, or old), and may be left out. Both go to the metrics log as a `repair`
// event per fix line (core/metrics-events.mjs), not on the line; a feature or breaking merge takes neither flag.
//
// Tiers (T104, core/tiers.mjs; the card's tier is in taken.json). V and L (and H) merge on a look or a decide, as here.
// An S branch merges with no id once the PM recorded its diff-only reviewer's pass at the branch's head (`ringmaster
// reviewed`): the guard checks the real diff against main, not the label (a harness path, a guard file, a lockfile, or
// over 50 changed lines a fix refuses: post a merge decide instead), and a head that moved since the review refuses. A
// batch's fixes each get a done line; a fix the review dropped (`reviewed --drop`) is left out. What merges is the
// reviewed commit itself (its full sha), never the branch name. A concept's merge (D-T508save: `ringmaster merge
// knowledge/<slug>` with its Save at the head, its one concept file changed only) merges at once, landing or not:
// docs the suite doesn't read.
//
// The landing queue (T517, core/suite.mjs): where landing is on (the config's `landing`, else on with a devRemote), the
// go doesn't merge. The guard runs whole, then the card joins the queue (`queue:`), its answers kept with it, and the
// queue's runner merges it onto main with the cards waiting beside it, runs the whole suite once, and finishes this
// merge for each card on green (`--landed`: steps 2 to 9 without git merge; main already holds the card). A PR whose
// checks still run waits in the queue. Off (no devRemote, or "landing": false), the go merges at once, with no whole
// suite. `ringmaster land <ID> --direct` is the designer's escape hatch: the queued card merges at once, as off
// (refused from the PM's session and from members').
// The queue merges, never rebases (T517 6b): each card goes onto main as it is, so PR heads don't move and PRs show as
// merged. A card sent back from the queue (a conflict, a failed test) lands on the go it had once the reviewer passes its
// fix, when the fix builds on the approved head (the guard below, as T515's held-for-checks fix was). The same holds
// before the queue (T548, D-T548what): an answered decide or look whose branch moved by a fix built on the approved head
// merges (or queues) on that answer once the reviewer passed the fix (`ringmaster reviewed`); only a rewrite is re-asked.
// A misspelt `landing` or `fingerprintIgnore` is refused at the guard, before anything merges.
//
// A look without `for` stands in for the decide (D-T84merge, T85): a bare "Good" on it is the approval. --expect (and
// --look-expect, for the paired look) refuse the merge unless the designer's answer is still exactly that (the doorbell's
// routine merges, T85). `ringmaster merge` and `ringmaster answer` run one at a time (bin/ringmaster's flock).
//
// --overnight (the overnight switch's timer, core/overnight.mjs): a decide with no answer yet merges on the designer's
// switch in place of their answer, when every condition there holds, asked again as the queue lands it. An answer they
// give meanwhile is the one that counts. The record says the switch merged it, never that they answered.
//
// Each step prints one line; the first that fails stops the command, says where, and exits 1:
//   1. guard      a branch stacked on another (T125, `team --base`) is refused until its base is in main, naming it (a
//                 base no longer a branch counts as not stacked when it merged before it was deleted, and the step says
//                 so; when nothing shows it did, the merge stops, T892); when the base has an approved
//                 decide or look on the queue, the base merges first, on it, with its own kind (T245), and then this one;
//                 the decide is on the queue with the designer's answer, which approves (Merge, Yes, or the rec's option), the branch has a recorded head (D339: never a
//                 merge without one; a gone look's head is the one its logged clear carries, T624) and hasn't moved since (T48; a fix built on it that the reviewer passed keeps the answer, T548), and the main checkout
//                 is on main with no changes to tracked files, no staged changes, no merge in progress, and no local
//                 change or untracked file at a path the branch changes (T215: a refused or failed merge leaves the
//                 working tree as it found it; a refusing git merge rewinds the tree itself, and can lose files doing it)
//                 A look the merge rests on (its own, its decide's paired one, or another approved on the branch) must show
//                 the page as it merges: when the branch's own commits changed a file the page loads since the look was
//                 checked, it's refused, naming them, until the look is re-taken (T980; ringmaster's own tree only)
//                 With a dev repository (config devRemote, T321), the branch's PR there is open at the commit being
//                 merged and both its required checks passed (core/pr.mjs gate, asked of GitHub then; an S merge too).
//                 Every merge in a project with a public copy (publicRepo, D-T505scope), PR or not: the commit being
//                 merged brings no private project's name onto main (T505,
//                 core/pr.mjs namesAt: the release's name check, as pr open runs it), each named as file:line
//                 The merge changes no rule's words in a Knowledge document but to words the designer approved in a
//                 question (T886, core/knowledge-docs.mjs treeRules), each rule named. What main would hold after it
//                 counts, not the branch's own change alone: two edits that are each fine can make other words together.
//                 landBatch asks it of each merge in the batch it lands, and gitMerge of the commit it made
//   2. merge      git merge --no-ff, its message the decide's title and id and the commit trailer; a conflict is aborted.
//                 With a PR (T321): the approval commented on it (the designer's answer, or the PM's review for an S
//                 merge), then main pushed to the dev repo, which marks the PR merged (a failure is said, never a Stop)
//      concepts   (T509, core/concepts.mjs mergeChanges) each concept the card's brief names (its Concepts: line) that the
//                 merge changed gets `- <date> · <card> · <words>` in its Changes section, the words the member's report's
//                 "updated: …" line; folded into the merge commit (amended), so one commit carries code, concept and line.
//                 A landing (--landed, T517) never amends the commit the queue tested: the lines go in a commit of their own.
//                 One that can't be written (no report line, private, a private name in the words) is named, never a Stop
//      rules      (T865, core/knowledge-docs.mjs landRules) each rule of a Knowledge document whose new wording the designer
//                 approved on this decide, or on one with no branch naming the card, gets it written in; never a commit of
//                 its own on main. One that can't be written is named, never a Stop. In a queue landing, whose output
//                 nobody reads, what the PM has to act on rings the bell too
//   3. answer     ringmaster answer <D###> (and the look paired with it), with the designer's words; the branch's other
//                 answered decides and looks are cleared with it (T773: an earlier round's), each named with its answer. One
//                 with no answer, or changed during the merge, stays on the board, named. An S merge has no
//                 approving item but clears the others too
//   4. done       the decide's title in plain words (or --done's words, when the title reads badly as what landed), as a
//                 done line ending "(<codes>, <D###>, <member>)"; the taken cards it names get `finished: {by: "merge", at}` (T114)
//                 A release/* branch (a version bump, T129) writes no done line and finishes no card: "done: none for a version bump"
//                 Each card it finishes that already has stats (<data>/stats/<ID>.json) gets a last round ending at the
//                 merge (T472): `node core/stats.mjs snap` in a detached process, appending to <ID>.rounds.jsonl only;
//                 it prints nothing here and can't fail or slow the merge
//   5. now        the member's `now` cleared (--member, else the member whose worktree is on the branch)
//   6. release    ringmaster release plan: the new done line into a planned version
//   7. sync       ringmaster sync in the background when this project is the harness's source (its log in STATE)
//   8. notices    each other member whose branch now conflicts with main gets a conflict notice (merge main in, never
//                 rebase: core/notices.mjs; printed as "conflict notice (merge main in): …"), and so does each
//                 one stacked on this branch (T125), conflict or not; an idle one is named with the SendMessage line to
//                 send, as no hook runs in an idle session
//      site       (T379) a merge whose diff touches site/ (in a project with site/build.sh) rebuilds the site's tailnet
//                 preview in the background: built on the PC at the merged commit (SITE_BASE_PATH=/preview/site,
//                 `ringmaster heavy --kind build --on pc`), then `ringmaster previews publish site`, its log in
//                 STATE/site-preview.log; one line says it started. Its failure never fails the merge. Others: no line
//      watch      (T374) each merged card whose brief has a `Watch: <signal>` line: the signal kept with the change (a
//                 `watch` event, core/metrics-events.mjs) for the check-in's comparison a week on; no line without one
//      asks       (T561) every member's open blocker filed on this branch (its report's branch, else its worktree's)
//                 gets an answer line saying the branch merged. An open question is never closed (the designer's to
//                 answer): a second line names it. None, no line
//   9. close      the member's window, when its worktree is clean (D-close2; `ringmaster close`, never --force)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, LEDGER, MACHINE, PROJECT, STATE, TAKEN, memberMarked, needProject, projectPaths, treeAt } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { ChangedDuringMerge, clearMerged, leftOnBranch, mergeAnswers } from "./answer.mjs";
import { headOf, stampOf } from "./merge-heads.mjs";
import { branchCodes } from "./board/origins.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { personOf, readBoardFile, setNow, writeBoardFile } from "./status.mjs";
import { logPm } from "./pm-log.mjs";
import { KINDS, addDone, finishTaken, takeKind, withKind } from "./done.mjs";
import { inMain, mainMergedIn, memberBranches, rebaseNotices, redoMerge } from "./notices.mjs";
import { approves, lookApproves, stackOf } from "./stack.mjs";
import { releaseKept } from "./kept-asks.mjs";
import { noteLanded, overnightWords, refusal as overnightRefusal } from "./overnight.mjs";
import { gate, landed, namesAt, readPrs } from "./pr.mjs";
import { branchTier, briefOf, commentOnlyAt, diffOf, fixCodes, notSmall, refreshNext } from "./tiers.mjs";
import { inferArea } from "./fix-area.mjs";
import { checkSecurityReview, safetyWait } from "./security-review.mjs";
import { fullHead, reviewOf } from "./reviewed.mjs";
import { cardCodes, chain, codesOf, dropHeld, fingerprint, hasPassed, holdMerge, ignoreOf, kickLanding, landingOn, readHeld, readLanding } from "./suite.mjs";
import { AREAS, AREA_WORDS, WATCH_DAYS, append, areaWrong, readEvents, readWatch, repairEvent, takeArea } from "./metrics-events.mjs";
import { CONCEPT_BRANCH, conceptDiff, markNotesSaved, markSaved, NOTES_BRANCH, notesAt, notesDiff, readSaves, saveAt, titleOf } from "./knowledge.mjs";
import { mergeChanges } from "./concepts.mjs";
import { branchRules, landRules, treeRules } from "./knowledge-docs.mjs";
import { bell } from "./board/actions.mjs";
import { readLedger } from "./ledger.mjs";
import { closeAsks } from "./pool.mjs";
import { drawnIn, pageFiles } from "./looks.mjs";
/** The Knowledge documents' step (T865), said. A queue landing's output goes to a log or nowhere, so there the lines the PM
 *  acts on (a file to commit, a warning not given before, an answer's notes) go on the bell too. */
function sayRules(landing, say) {
  const lines = landRules(projectPaths(PROJECT), landing);
  for (const l of lines) say(l);
  const act = lines.filter(l => (/^rules: \S+ in \S+ is live: /.test(l) ? /commit it/.test(l) : !/ still isn't written: /.test(l)));
  if (!landing.at || !act.length) return;
  try { bell(projectPaths(PROJECT), { kind: "held-merge", id: landing.id || landing.codes[0] || "rules", text: `${landing.codes.join(", ")} landed. ${act.join(" ")}` }); }
  catch (e) { say(`rules: warning: the PM wasn't rung (${e.message})`); }
}
/** The merge commit as it stands once the concepts' and the documents' lines are folded in, which gives it a new sha: what
 *  every step after names. A queue landing's is never amended. */
function amended(merged, mode, say) {
  const now = mode === "landed" ? merged : git("rev-parse", "--short=10", "HEAD");
  if (now !== merged) say(`merge: with those lines folded in, it is ${now}`);
  return now;
}
/** Card `code`'s category (T213) from taken.json, for its repair event; undefined for none. */
const categoryOf = (code) => (readJson(TAKEN, []).find(t => t?.id === code)?.category) || undefined;

const USAGE = "ringmaster merge <branch> [<D###|L###>] [--fix|--feature|--breaking] [--area harness|board|project] [--fixes <code>|old] [--member <name>] [--done '<words>'] [--expect '<answer>'] [--look-expect '<answer>'] [--direct]";
const TRAILER = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>";
const here = path.dirname(fileURLToPath(import.meta.url));

class Stop extends Error {}

/** The files the board page loads that `branch`'s own commits changed between a look's checked commit `was` and `full`
 *  (T980). What main brought in isn't the branch's, and a merge of it counts by its hand-made part (T519). [] in a project
 *  whose page's files aren't known (looks.mjs pageFiles: only ringmaster's own tree is). */
function pageChanged(was, full) {
  if (full.startsWith(was) || !pageFiles(PROJECT, full)) return [];
  const lines = (...a) => git("-c", "core.quotePath=false", ...a).split("\n").filter(Boolean), range = [`${was}...${full}`, "--not", "main"];
  let own, differ;
  try {
    own = new Set(lines("log", "--no-merges", "--no-renames", "--name-only", "--format=", ...range));
    for (const l of lines("rev-list", "--merges", "--parents", ...range)) {
      const [sha, p1, p2, more] = l.split(" "), redone = more ? null : redoMerge(sha, p1, p2, PROJECT);
      if (!redone) throw new Error(`git couldn't redo the merge ${sha.slice(0, 10)}`);
      redone.hand.forEach(f => own.add(f));
    }
    differ = new Set(lines("diff", "--no-renames", "--name-only", was, full));
  } catch (e) { throw new Stop(`guard: can't tell what changed on the page since ${was}, the commit the look was checked at (${String(e.stderr || e.message).trim().split("\n")[0]}). Nothing was merged`); }
  const then = drawnIn(PROJECT, was), now = drawnIn(PROJECT, full);
  return [...own].filter(f => differ.has(f) && (then(f) || now(f)));
}
/** T980 (T954 merged with its page changed after the Good): the looks a merge rests on, its own or its decide's paired one
 *  and any other approved on `branch`, are refused when no approved one shows the page as it is at `full`. `asked`: the
 *  branch's looks the designer hasn't answered Good; a paired one of those lets nothing through. */
function pageGuard(branch, full, looks, asked) {
  const old = [];
  let unread;
  for (const l of looks) {
    if (!l?.verifiedAt || l.study === true) continue;
    let files;
    try { files = pageChanged(String(l.verifiedAt), full); } catch (e) { unread ??= e; continue; } // another look may still show the page
    if (files.length) old.push({ id: l.id, was: l.verifiedAt, files });
    else if (!asked.includes(l.id)) return;
  }
  if (unread) throw unread;
  if (!old.length) return;
  const { id, was, files } = old[0], head = full.slice(0, 10);
  throw new Stop(`guard: ${id} was checked at ${was}, and ${branch} has since changed ${files.length === 1 ? "a file" : `${files.length} files`} its page loads: ${files.slice(0, 8).join(", ")}${files.length > 8 ? ` and ${files.length - 8} more` : ""}. Re-take the look at ${head} (new captures, then ringmaster looks add … --relook ${id}) and merge once the designer answers it Good${asked.length ? `; not answered Good yet: ${asked.join(", ")}` : ""}. If only a conflict fix with main changed them, --retake ${id} in its place keeps the Good. Nothing was merged`);
}

// Both direct and queued merges check the pinned commit. _ff repeats --check
// immediately before landing. --landed only finishes the bookkeeping. `items`: the
// decide or look this merge goes on, which lists what the review left open (T898). Called once the approval is checked: a
// review that only its landed base left too old is started again here, and the card waits in the queue for it (T1080).
function securityGuard(branch, sha, mode, items, say) {
  if (mode === "landed") return;
  try { checkSecurityReview(branch, sha, items, true); }
  catch (e) {
    let wait;
    try { wait = safetyWait(branch, sha); } catch (x) { throw new Stop(`guard: ${e.message} (it wasn't started again by itself: ${x.message})`); }
    if (!wait) throw new Stop(`guard: ${e.message}`);
    if (mode === "check") throw new Held(`guard: ${wait}`);
    if (mode === "direct") throw new Stop(`guard: ${wait}. Merge again after that`);
    say(`guard: ${wait}. The card waits in the landing queue until then`);
  }
}
/** A branch that changes the words of a Knowledge document's rule merges only with the designer's approval of those words
 *  (T886, core/knowledge-docs.mjs treeRules); every such rule is named. A check that can't run refuses. What is compared is
 *  main and the merge of the two; one that conflicts won't merge, so there the branch's own change is what is said. */
function rulesGuard(branch, sha, mode) {
  if (mode === "landed") return;
  let why;
  try {
    const p = projectPaths(PROJECT), { tip, conflicts } = chain("main", [{ sha, msg: branch }]);
    why = conflicts.length ? branchRules(p, sha) : treeRules(p, "main", tip);
  }
  catch (e) { throw new Stop(`guard: the rules ${branch} changes couldn't be checked (${String(e.stderr || e.message).trim().split("\n")[0]})`); }
  if (why.length) throw new Stop(`guard: ${branch}: ${why.join("\n  ")}`);
}
/** The starts of the refusals `_ff` (landBatch) gives for the main checkout's own state, which the PM can clear (T582):
 *  cleanCheckout's guard lines and the checkout not on main. core/suite.mjs's notLanded rings them with the checkout's
 *  advice (checkoutRefusal); the refusals below are built from these, so a rewording here moves both. */
const DIRTY = "guard: the main checkout has ", IN_WAY = "guard: the merge changes files that have local changes in the main checkout";
/** The checkout on another branch: suite.mjs's ring says to check out main, not to clean files (T591). */
export const NOT_MAIN = "land: the main checkout is on ";
export const CHECKOUT_REFUSALS = [DIRTY, IN_WAY, NOT_MAIN];
/** Whether `why` (a Stop's message) is a refusal for the main checkout's state (CHECKOUT_REFUSALS). */
export function checkoutRefusal(why) { return CHECKOUT_REFUSALS.some(p => String(why ?? "").startsWith(p)); }
/** A queued card not ready to land yet (T517, --check): its PR's checks still run. Exit 4. */
class Held extends Stop {}
/** A tested batch that can't land as tested (T517, _ff): main moved to other code, or a card changed: it runs again. Exit 3. */
class Again extends Stop {}
/** A queued card to send back to its member (T517, --check): its PR's checks failed; the go stands. Exit 5. */
class Back extends Stop {}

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
  if (tryGit("rev-parse", "-q", "--verify", "MERGE_HEAD")) throw new Stop(`${DIRTY}a merge in progress (MERGE_HEAD ${tryGit("rev-parse", "--short=10", "MERGE_HEAD")}): finish it or abort it by hand, then merge again`);
  // git merge won't run over staged changes, the data folder's included
  const staged = git("diff", "--cached", "--name-only", "-z").split("\0").filter(Boolean);
  if (staged.length) throw new Stop(`${DIRTY}staged changes, which git merge won't run over: ${staged.slice(0, 5).join(", ")}${staged.length > 5 ? ` and ${staged.length - 5} more` : ""}; commit or unstage them, then merge again`);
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
  if (other.length) throw new Stop(`${DIRTY}uncommitted changes to tracked files: ${other.slice(0, 5).join(", ")}${other.length > 5 ? ` and ${other.length - 5} more` : ""}`);
  // the files the merge changes (from the merge base), against the local ones: edited, or untracked on disk
  // a branch with no merge base with main (an orphan) fails here: a plain refusal, never a stack trace (T505 round 2)
  let diff;
  try { diff = git("diff", "--name-only", "--no-renames", "-z", `HEAD...${ref}`); }
  catch (e) { throw new Stop(`guard: ${ref} can't be compared with main (${String(e.stderr || e.message).trim().split("\n").pop()}): a branch with no history in common with main isn't merged. Nothing was merged`); }
  const changes = new Set(diff.split("\0").filter(Boolean));
  const local = execFileSync("git", ["-C", PROJECT, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  const inWay = local.map(e => e.slice(3)).filter(f => changes.has(f));
  if (inWay.length) throw new Stop(`${IN_WAY}: ${inWay.slice(0, 5).join(", ")}${inWay.length > 5 ? ` and ${inWay.length - 5} more` : ""}; commit, move or discard them, then merge again`);
  return board ? `; ignoring ${board} changed board file${board === 1 ? "" : "s"} in ${rel}/` : "";
}

/**
 * `git merge --no-ff -m <msg> <ref>` in the main checkout; on failure, throws the merge step's Stop. A conflict is
 * aborted only when this merge started one (MERGE_HEAD now exists; the guard refused one already in progress): a failure
 * before git started (local changes in the way) touched nothing, and its abort would be another merge's (T215). The commit
 * made is checked for the rules it changes (T886), as main can move after the guard; a refused one is taken back, main
 * moved only from that very commit. Nothing is checked or taken back when git made none (main held the branch already).
 */
function gitMerge(msg, ref) {
  // in git's own English, so "Already up to date" (no merge made) can be read
  const r = spawnSync("git", ["-C", PROJECT, "merge", "--no-ff", "-m", msg, ref], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  if (r.status === 0) {
    const [made, first, second] = git("rev-list", "--parents", "-1", "HEAD").split(" ");
    if (/^Already up[ -]to[ -]date/m.test(r.stdout) || second !== git("rev-parse", `${ref}^{commit}`)) return;
    let why;
    try { why = treeRules(projectPaths(PROJECT), first, made); } catch (e) { why = [`the rules it changes couldn't be checked (${String(e.stderr || e.message).trim().split("\n")[0]})`]; }
    if (!why.length) return;
    const back = [["update-ref", "refs/heads/main", first, made], ["read-tree", "-m", "-u", made, first]].every(a => spawnSync("git", ["-C", PROJECT, ...a]).status === 0);
    throw new Stop(`merge: main moved since the guard, and ${why.join("\n  ")}\n  ${back ? "The merge was taken back: main is as it was" : `The merge couldn't be taken back whole: look at the main checkout (it was ${made.slice(0, 10)}, on ${first.slice(0, 10)})`}`);
  }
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
function prGate(branch, sha, carriedHead) {
  let named;
  // a check that can't run (no merge base with main, say) refuses in plain words, never a stack trace
  try { named = namesAt(branch, sha, `${branch} not merged`); }
  catch (e) {
    const why = /merge-base/.test(String(e.message)) ? "no merge base with main: a branch with no history in common with main isn't merged" : String(e.message).split("\n")[0];
    throw new Stop(`guard: the private-name check couldn't run on ${branch} at ${String(sha).slice(0, 10)} (${why}). ${NO_KIND}`);
  }
  if (named) throw new Stop(`guard: ${named}`);
  try { return gate(branch, sha, CONFIG, carriedHead); } catch (e) { throw Object.assign(new Stop(`guard: ${e.message}`), { pending: !!e.pending, failed: !!e.failed }); }
}

/**
 * A release's notes merge (T536, D-T536pub: the designer, 2026-12-06, "Release is the go for its notes page, as Save is
 * for a concept"): branch release-notes/<version> (or release-notes/backfill), made by `ringmaster release tagged` or
 * `release notes` for tagged versions. Its record is in release-notes.json at this exact head, and its diff is only that
 * record's notes files under knowledge/releases/, so no merge ask and no suite before or after; the PR gate and
 * private-name check as any merge. Anything else on the branch is refused.
 */
function releaseNotes(branch, { say, flagKind, memberArg, words }) {
  if (flagKind || memberArg || words !== undefined) throw new Stop(`guard: a release's notes merge (${branch}) takes no kind, --member or --done: it writes no done line. Nothing was merged`);
  const sha = fullHead(branch);
  if (!sha) throw new Stop(`guard: no branch ${branch}`);
  const rec = notesAt(DATA, branch, sha);
  if (!rec) throw new Stop(`guard: no release notes wait on ${branch} at ${sha.slice(0, 10)} (release-notes.json): ringmaster release tagged <v> (or release notes <v>) makes the branch and records its head. Nothing was merged`);
  const files = notesDiff(PROJECT, DATA, branch, sha);
  if (!files.length) throw new Stop(`guard: ${branch} changes more than the notes of ${rec.versions?.join(", ") || "its versions"} under knowledge/releases/ (git diff main...${branch}), so it isn't a release's notes merge: give it a decide`);
  const on = tryGit("symbolic-ref", "--short", "HEAD");
  if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  const ignored = cleanCheckout(sha);
  const pr = prGate(branch, sha);
  const what = rec.versions?.length === 1 ? `${rec.versions[0]}'s release notes` : `the release notes of ${rec.versions?.length ?? 0} versions`;
  say(`guard: ${branch} is at its recorded head ${sha.slice(0, 10)}; ${files.length} notes file${files.length === 1 ? "" : "s"} under knowledge/releases/ only${ignored}`);

  gitMerge(`Merge ${branch}: ${what} (D-T536pub)\n\n${CONFIG.commitTrailer ?? TRAILER}`, sha);
  const merged = git("rev-parse", "--short=10", "HEAD");
  say(`merge: ${branch} merged into main at ${merged}`);
  markNotesSaved(DATA, branch, { at: new Date().toISOString(), commit: merged });
  if (pr) for (const l of landed(branch, `The designer's Release is the go for a release's notes (D-T536pub); merged into main at ${merged}`)) say(l);
  say("answer: none (a release's notes)");
  say("done: none for release notes");
  // no PM-log line of its own: the notes merge is part of the tag, and "Released <v>" stays the PM's newest line
  say("suite: not run: the merge changed release notes only (D-T536pub)");
  return after({ branch, member: undefined, board: readBoardFile(), merged, id: branch, say });
}

export { approves, baseApproval, lookApproves } from "./stack.mjs";

/** Whether `branch` is a release branch (release/*): a version bump, not a feature or a fix (T129). */
export const isBumpBranch = (branch) => /^release\//.test(String(branch ?? ""));

/** `words` as a `kind` line (withKind), its words capitalized after any prefix ("Fix: Columns snap"). */
const kindCap = (words, kind) => withKind(words, kind).replace(/^((?:Fix|Breaking): )?(.)/, (_, p, c) => (p ?? "") + c.toUpperCase());

/** The done line for a merge: the plain title (as a `kind` line, T163), then "(codes, D###, member)". A look with no
 *  title gives its codes by its `what`, as the merge's own subject does (T884). */
export function doneLine(item, branch, member, words, kind, existing = null) {
  const title = String(item.title ?? item.q ?? ""), named = String(item.title ?? item.q ?? item.what ?? "").replace(/\s+/g, " ").trim();
  const codes = [...new Set([...branchCodes(branch), ...leadingCodes(named), ...finalCodes(named)])];
  const missing = existing ? codes.filter(c => !existing.has(c)) : codes;
  if (codes.length && !missing.length) return null;
  const plain = plainTitle(words ?? title) || branch;
  return `${kindCap(plain, kind)} (${[...missing, item.id, ...(member ? [member] : [])].join(", ")})`;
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
 * A fix's area and what it repairs (T180): the flags', else the decide's `area` and `fixes` (or its paired look's), else
 * the area `infer` reads from the branch's changes (T887, fix-area.mjs), its words in `inferred`.
 * Throws a Stop when a fix has no area (or one that isn't harness, board or project), or a feature or breaking merge is given the
 * flags. Returns { area, fixes } for a fix, {} for the rest.
 */
export function areaFor(kind, tags, item, pair, infer = () => null) {
  if (kind !== "fix") {
    const wrong = areaWrong(kind, tags);
    if (wrong) throw new Stop(`guard: ${wrong}. ${NO_KIND}`);
    return {};
  }
  const said = tags.area ?? item?.area ?? pair?.area, read = said === undefined ? infer() : null;
  const area = said ?? read?.area, fixes = tags.fixes ?? item?.fixes ?? pair?.fixes;
  if (!area) throw new Stop(`guard: ${areaWrong("fix", {})}, or post the decide (or look) with "area". ${NO_KIND}`);
  if (!AREAS.includes(area)) throw new Stop(`guard: ${item?.id ?? "the merge"}'s area is ${AREA_WORDS}, not ${JSON.stringify(area)}. ${NO_KIND}`);
  return { area, ...(fixes ? { fixes: String(fixes) } : {}), ...(read ? { inferred: read.why } : {}) };
}
/** What a queued card's done line needs from its decide or look (T684), kept in its landing entry: the landing still has
 *  it if the item leaves the queue before the card lands. Its title, and its kind, area and fixes (else its paired look's);
 *  null when it has none of them. */
export function heldItem(item, pair) {
  if (!item) return null;
  const keep = Object.entries({ title: item.title ?? item.q ?? item.what, kind: item.kind ?? pair?.kind, area: item.area ?? pair?.area, fixes: item.fixes ?? pair?.fixes }).filter(([, v]) => v !== undefined && v !== null);
  return keep.length ? Object.fromEntries(keep) : null;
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

/**
 * The merge (see the header). `mode`, from the flags: "queue" (the go, landing on: the guard, then the card joins the
 * queue), "direct" (landing off, or --direct: git merge now), "check" (--check, the queue's: the guard alone; prints
 * { sha, msg } as JSON, exit 4 while the PR's checks run), "landed" (--landed <commit>, the queue's: main holds the card
 * at <commit> already; the rest of the merge). Returns the conflict notices (direct, landed), or { sha, msg } (check).
 */
export function merge(argv, say = console.log, carriedHead = null) {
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
  const flag = (f) => { const i = args.indexOf(f); return i >= 0 && !!args.splice(i, 1); };
  const direct = flag("--direct"), checkOnly = flag("--check"), overnight = flag("--overnight");
  if (overnight && direct) throw new Stop(`usage: --overnight goes through the landing queue, never --direct\n${USAGE}`);
  const ldi = args.indexOf("--landed");
  const landedAt = ldi >= 0 ? args.splice(ldi, 2)[1] : undefined;
  if (ldi >= 0 && !/^[0-9a-f]{7,40}$/.test(landedAt ?? "")) throw new Stop(`usage: --landed needs the commit main holds the card at\n${USAGE}`);
  // --direct is the designer's escape hatch (T517): never the PM's, never a member's
  if (direct && (process.env.RINGMASTER_PM === "1" || memberMarked())) throw new Stop(`guard: --direct (ringmaster land <ID> --direct) is the designer's alone: it lands a card without the whole suite. From ${process.env.RINGMASTER_PM === "1" ? "the PM's session" : "a member's session"} the go joins the landing queue. ${NO_KIND}`);
  // --landed is the landing queue's own (its runner, T517): it finishes a card already on main, so no other session runs it
  if (landedAt && sessionRole()) throw new Stop(`guard: --landed is the landing queue's runner's alone (it finishes a card the queue landed): refused from ${sessionRole()}. Nothing was merged`);
  const carried = landedAt && flag("--carried");
  const [branch, id] = args;
  const wrong = usageWrong({ args, branch, id, mi, memberArg, di, words, ei, expect, li, lookExpect });
  if (wrong) throw new Stop(`usage: ${wrong}\n${USAGE}`);

  // 1. guard
  let mode;
  try { ignoreOf(); mode = checkOnly ? "check" : landedAt ? "landed" : direct || !landingOn() ? "direct" : "queue"; }
  catch (e) { throw new Stop(`guard: ${e.message}. Nothing was merged`); }
  // the designer's answer: on the queue, answered, still what --expect says, and approving
  const answered = () => {
    const { q, given: board, snapshot, others, waiting } = mergeAnswers(id, branch);
    let given = board;
    // a look alone is its own merge approval (D-T84merge, T85): "Good" on it merges its branch
    const item = (q.decide ?? []).find(d => d.id === id) ?? (q.look ?? []).find(l => l.id === id && !l.for);
    if (!item && (mode === "check" || mode === "landed")) return { ...goneItem(q, given), snapshot, others, waiting };
    if (!item) throw new Stop(`guard: ${id} isn't a decide (or a look without "for") on the queue`);
    const isLook = !(q.decide ?? []).includes(item);
    const unanswered = !String(given[id] ?? "").trim(), bySwitch = overnight && unanswered;
    if (bySwitch) {
      // not once main holds the card: the check it repeats for a carried one, or its landing
      const why = mode === "landed" || carriedHead ? "" : overnightRefusal(branch, item, { queued: mode === "check", q, given });
      if (why) throw new Stop(`guard: ${id} waits for the designer: ${why}`);
      given = { ...given, [id]: overnightWords() };
    } else if (unanswered) throw new Stop(`guard: the designer hasn't answered ${id} on the board`);
    const changed = (x, want) => { if (want !== undefined && String(given[x] ?? "").trim() !== want) throw new Stop(`guard: the designer's answer to ${x} is now "${String(given[x] ?? "").trim()}", not "${want}"`); };
    changed(id, expect);
    const pair = isLook ? undefined : (q.look ?? []).find(l => l.for === id);
    if (lookExpect !== undefined && pair) changed(pair.id, lookExpect);
    if (!(isLook ? lookApproves(given[id]) : approves(given[id], item))) throw new Stop(`guard: the designer's answer to ${id} doesn't approve the merge: "${String(given[id]).trim()}"`);
    // "Merge as is, gaps listed" there puts the branch up for its own merge question (review-gate.mjs)
    if (item.sendBack === true || pair?.sendBack === true) throw new Stop(`guard: ${id} is a review's send-back question, so its answer merges nothing. Ask the merge on its own decide`);
    return { q, given, item, snapshot, others, waiting, bySwitch, pair: lookExpect !== undefined && !pair && !isLook ? goneLook() : pair };
  };
  // a queued card's own decide (or look alone) gone from the queue before it lands (T684, D-queueclear: `ringmaster answer`
  // cleared it, before answer refused a queued card's items): as goneLook, it lands on the answer its landing entry
  // recorded only when the metrics log holds that clear, approving, logged since the card joined the queue. The item is
  // rebuilt from the entry (its `item`: title, kind, area, fixes) and, for an entry from before it, the ledger's line; its
  // head is the one that clear logged (T624), never a newer re-post's. Withdrawn, never answered, or cleared on an answer
  // that doesn't approve: it leaves the queue, as before. Outside the queue's own runs it's refused, as before.
  const goneItem = (q, given) => {
    const entry = readHeld().find(h => h.branch === branch && h.id === id);
    if (!entry) throw new Stop(`guard: ${id} isn't a decide (or a look without "for") on the queue`);
    const since = Date.parse(entry.at);
    const cleared = readEvents(DATA).filter(e => e?.kind === "answered" && e.id === id && Date.parse(e.cleared ?? e.at) >= since).pop();
    if (!cleared) throw new Stop(`guard: ${id} isn't a decide (or a look without "for") on the queue: it left with no answer logged since the card was queued (${entry.at}), so it was withdrawn, not answered`);
    if (cleared.approved !== true) throw new Stop(`guard: ${id} left the queue on an answer that doesn't approve the merge, but the card was queued on "${expect ?? entry.answers?.[id] ?? ""}"`);
    const answer = String(entry.answers?.[id] ?? expect ?? "").trim();
    if (!answer) throw new Stop(`guard: ${id} left the queue approving, but the card's landing entry recorded no answer for it`);
    const ledger = readLedger(LEDGER).flatMap(sec => sec.entries).filter(e => e.id === id).pop();
    const item = { title: ledger?.title, ...(entry.item ?? {}), id, gone: true, ...(cleared.head ? { branch: cleared.branch ?? branch, head: String(cleared.head) } : {}) };
    say(`guard: ${id} was cleared approving since the card was queued: the card lands on the answer its landing entry recorded ("${answer.slice(0, 60)}")`);
    given = { ...given, [id]: answer };
    const pair = (q.look ?? []).find(l => l.for === id);
    if (lookExpect !== undefined && pair && String(given[pair.id] ?? "").trim() !== lookExpect) throw new Stop(`guard: the designer's answer to ${pair.id} is now "${String(given[pair.id] ?? "").trim()}", not "${lookExpect}"`);
    return { q, given, item, pair: lookExpect !== undefined && !pair ? goneLook() : pair };
  };
  // a queued card's paired look gone from the queue before it lands (T616: `ringmaster answer` cleared it): the card
  // lands on the look's answer its entry recorded (heldArgs' answers) only when the metrics log holds that clear,
  // approving (an answered event for the look, approved, logged after the card joined the queue). With none (a look
  // withdrawn, or only an earlier round's Good) or one that doesn't approve, it leaves the queue, as before.
  // Outside the landing queue's own runs (--check, --landed) a missing look is refused, as before.
  const goneLook = () => {
    const entry = (mode === "check" || mode === "landed") ? readHeld().find(h => h.branch === branch && h.id === id) : null;
    const answers = entry?.answers ?? {};
    const lookId = Object.keys(answers).find(k => k !== id && String(answers[k] ?? "").trim() === lookExpect);
    if (!lookId) throw new Stop(`guard: ${id} has no paired look for --look-expect`);
    const since = Date.parse(entry.at);
    const cleared = readEvents(DATA).filter(e => e?.kind === "answered" && e.id === lookId && Date.parse(e.cleared ?? e.at) >= since).pop();
    if (!cleared) throw new Stop(`guard: ${id}'s paired look ${lookId} left the queue with no answer logged since the card was queued (${entry.at}): it was withdrawn, not answered. ${id} has no paired look for --look-expect`);
    if (cleared.approved !== true) throw new Stop(`guard: ${id}'s paired look ${lookId} left the queue on an answer that doesn't approve the merge, but the card was queued on "${lookExpect}"`);
    say(`guard: ${id}'s paired look ${lookId} was cleared approving since the card was queued: the card lands on the answer its landing entry recorded ("${lookExpect.slice(0, 60)}")`);
    // its head, when the decide has none of its own: the one that clear logged, so the approval and the head it approved
    // come from the same answer (T624). Never merge-heads.json's: the look id may have been posted again at a newer head
    // and answered once more, and that later answer's head kept there with no event of its own
    return { id: lookId, gone: true, ...(cleared.head ? { branch, verifiedAt: String(cleared.head) } : {}) };
  };
  // a queued card's entry (T517): this merge again, with the answers it was approved on (--expect), so an answer the
  // designer changes meanwhile takes it off the queue
  const heldArgs = (ok) => {
    const look = ok?.pair && String(ok.given[ok.pair.id] ?? "").trim();
    const args = [branch, ...(id ? [id] : []), ...(flagKind ? [`--${flagKind}`] : []), ...tagArgs(tags), ...(memberArg ? ["--member", memberArg] : []), ...(words ? ["--done", words] : []),
      ...(ok?.bySwitch ? ["--overnight"] : id ? ["--expect", String(ok.given[id]).trim(), ...(look ? ["--look-expect", look] : [])] : [])];
    const keep = ok && heldItem(ok.item, ok.pair);
    return { branch, id: id ?? null, args, answers: id ? { [id]: String(ok.given[id]).trim(), ...(look ? { [ok.pair.id]: look } : {}) } : {}, ...(keep ? { item: keep } : {}) };
  };
  // the end of the guard, by mode: the queue's check prints what would land; the go queues the card; else on to git merge
  const settle = (sha, msg, codes, words, pairId) => {
    if (mode === "check") { console.log(JSON.stringify({ sha, msg })); return { sha, msg }; }
    // a landing finishes only the commit the guard approves, merged onto main: <sha> on main, its second parent that commit
    if (mode === "landed") {
      if (!isAncestor(landedAt, "main")) throw new Stop(`guard: --landed ${landedAt} isn't on main: nothing landed, so nothing is answered, done or closed`);
      const second = tryGit("rev-parse", "-q", "--verify", `${landedAt}^2^{commit}`);
      if (carried) {
        // No _ff preflight for this entry. Repeat the same guard under merge.lock,
        // including the recorded answers, review and PR checks, before any writes.
        const entry = readHeld().find(h => h.branch === branch && h.id === (id ?? null));
        if (!sha || entry?.sha !== sha || !isAncestor(sha, landedAt))
          throw new Stop(`guard: ${landedAt} does not carry ${branch}'s queued approved head`);
        const checked = merge([...entry.args, "--check"], () => {}, entry.sha);
        if (checked.sha !== sha || fullHead(branch) !== sha)
          throw new Stop(`guard: ${branch} moved from its queued approved head`);
      } else if (second !== String(sha)) throw new Stop(`guard: --landed ${landedAt} doesn't merge ${branch}'s approved commit ${String(sha).slice(0, 10)} (its second parent is ${second ? second.slice(0, 10) : "none"}): nothing is answered, done or closed`);
    }
    if (mode !== "queue" && mode !== "direct") return null;
    // the answer read once more, last thing before the card queues or merges: one changed during the checks stops it
    const ok = id ? answered() : null;
    if (mode === "direct") return null;
    // its codes (T884), kept on its entry: the branch's and title's, else its decide's or look's, else its brief's; an S
    // merge's are the ones its review kept
    const names = [pairId].filter(Boolean), own = !id && codes?.length ? codes : cardCodes({ branch, id: id ?? null, names }, codes?.length ? codes : undefined);
    const entry = heldArgs(ok);
    const l = holdMerge({ ...entry, codes: own, names, sha });
    const started = kickLanding();
    say(`queue: ${words}; ${branch} joins the landing queue (${l.length} waiting): it lands on main with the cards beside it once the whole suite passes on them together${started ? "" : readLanding().paused ? ` (landing is paused: ${readLanding().paused.why}; it lands after ringmaster suite resume)` : " (the queue's runner is going)"}. Nothing was merged now`);
    // the items it waits on stay on the queue (T684): the landing clears them, and answer refuses them meanwhile
    const items = [...new Set([...Object.keys(entry.answers), ...(ok?.pair?.id && !ok.pair.gone ? [ok.pair.id] : [])])];
    if (id) say(`queue: don't clear ${items.join(" or ")} with ringmaster answer: the landing clears ${items.length > 1 ? "them" : "it"} when ${branch} lands`);
    return [];
  };
  // stacked (T125): the base goes in first, then the branch, as it is (T519: never rebased)
  // a base whose branch is gone stacks nothing any more if it merged first; else its commits, in this branch too, would
  // land unapproved, and it stops here (T892). Not at --landed (or the check it repeats
  // for a carried card), where main holds the card already, unless it's a concept or release notes: they merge in any mode
  // (core/stack.mjs, the rule `ask` and `looks add` refuse by too, T373)
  const stack = stackOf(branch);
  const base = stack?.base;
  const baseHeld = base && readHeld().find(h => h.branch === base);
  // A reviewed fix loses its sent-back label before its PR is green. Keep the stack behind it until
  // the runner admits the base to a round (or it lands).
  // So does one whose safety review is read again (T1080): it isn't in the round either.
  const waitingSafety = mode === "check" && baseHeld?.waiting?.on === "safety";
  const waitingFix = waitingSafety || mode === "check" && baseHeld?.fixing && ["checks", "reviewer", "guard", "card", "conflict"].includes(baseHeld.waiting?.on);
  const baseQueued = baseHeld && !baseHeld.back && !waitingFix;
  const merges = (mode !== "landed" && !carriedHead) || (!id && (CONCEPT_BRANCH.test(branch) || NOTES_BRANCH.test(branch)));
  if (stack?.state === "deleted") { if (merges) throw new Stop(`guard: ${stack.why}. ${stack.fix}. ${NO_KIND}`); }
  else if (stack?.gone) say(`guard: ${branch} was stacked on ${base}, which is no longer a branch and is in main: merged as not stacked`);
  else if (stack && mode !== "direct" && baseQueued) say(`guard: ${branch} is stacked on ${base}, which is in the landing queue ahead of it`);
  // its base is queued but sent back (T532 step 2): it waits for the base's fix, still queued (exit 4), not dropped
  else if (stack && mode === "check" && waitingFix && !baseHeld.back) throw new Held(`guard: ${branch} is stacked on ${base}, which is in the landing queue waiting for its ${waitingSafety ? "safety review" : "fix"}`);
  else if (stack && mode === "check" && baseHeld) throw new Held(`guard: ${branch} is stacked on ${base}, which the landing queue sent back (${baseHeld.back.why}): it waits for ${base}'s fix to land first`);
  else if (stack && mode === "check") throw new Stop(`guard: ${branch} is stacked on ${base}, which isn't in main or the landing queue. ${NO_KIND}`);
  else if (stack) {
    // T245 (PM review v0.17.0, finding 6): the base's approved decide or look merges it first; with none, this waits
    const ok = stack.approval;
    if (!ok) throw new Stop(`guard: ${branch} is stacked on ${base}, which isn't in main yet: merge ${base} first; ${branch} then merges as it is (T519: never rebased). ${branch} waits for that card's merge: no approved decide or look for ${base} is on the queue. ${NO_KIND}`);
    say(`guard: ${branch} is stacked on ${base}, not in main yet: merging ${base} first, on ${ok.id} ("${ok.answer.slice(0, 60)}")`);
    try { merge([base, ok.id, ...(direct ? ["--direct"] : [])], say); }
    catch (e) { if (e instanceof Stop) throw new Stop(`${e.message} (merging the base ${base} first, on ${ok.id}; ${branch} not merged)`); throw e; }
    if (mode === "direct" && !inMain(base)) throw new Stop(`guard: ${base} merged on ${ok.id} but isn't in main; ${branch} not merged`);
  }
  if (!id && CONCEPT_BRANCH.test(branch)) return concept(branch, { say, flagKind, memberArg, words });
  if (!id && NOTES_BRANCH.test(branch)) return releaseNotes(branch, { say, flagKind, memberArg, words });
  if (!id) return small(branch, { memberArg, words, say, flagKind, tags, mode, landedAt, carried, carriedHead, settle });
  const { q, given, item, pair, snapshot, others, waiting, bySwitch } = answered();
  const went = bySwitch ? `${id}: ${given[id]}` : `${id} answered "${String(given[id]).trim().slice(0, 60)}"`;
  // a gone item (goneItem) is read as a decide: a look paired to it, if still queued, is answered with it
  const isLook = !item.gone && !(q.decide ?? []).includes(item);
  // a gone item's head is only the one its clear logged (T624): never a queued look's, which may be a newer re-post
  const stamp = item.gone ? (item.head ? { branch: item.branch, head: item.head } : null) : stampOf(item, q) ?? (pair?.gone && pair.verifiedAt ? { branch, head: pair.verifiedAt } : null);
  if (stamp && stamp.branch !== branch) throw new Stop(`guard: ${id} is about ${stamp.branch}, not ${branch}`);
  // the head the designer approved is the answered item's own (T553): a later item on the same branch, not answered
  // yet, records a newer head, and that one isn't approved. An item with no head of its own is refused (T555): the
  // branch's newest recorded head (recordedHead, the tool guard's for a raw git merge) may be a version never answered
  if (!stamp) throw new Stop(`guard: ${branch} has no recorded head (D339) from ${id}: the item carries no head of its own (no "branch" stamped with its head, no paired look), so its answer approves no version of ${branch}. Re-post its merge decide with "branch" (or a look), so it records the head, then merge on that`);
  const recorded = stamp.head;
  const head = headOf(PROJECT, branch);
  if (!head) throw new Stop(`guard: no branch ${branch}`);
  // as the tool guard: a recorded head under 7 characters matches nothing
  // a fix that moved the head after the designer's answer (T548, D-T548what; T517's send-back from the landing queue
  // and T515's held-for-checks before it): the answer stands for the fix's head once the reviewer passed it there
  // (ringmaster reviewed), queued or not, so it merges or lands without a new ask
  const queued = readHeld().find(h => (h.back || h.fixing) && h.branch === branch && h.id === id);
  const passed = reviewOf(branch)?.head, full = fullHead(branch);
  // the fix builds on the head the designer approved (a rebase that rewrote it is new code: a new ask)
  const descends = (to = full) => { try { git("merge-base", "--is-ancestor", recorded, to); return true; } catch { return false; } };
  const atRecorded = recorded.length >= 7 && head.startsWith(recorded.slice(0, head.length));
  const builtOn = !atRecorded && recorded.length >= 7 && !!full && descends();
  // main merged into the approved head to fix a conflict (T519): the approved commits are unchanged, and when the merge's
  // hand-made part (git show --remerge-diff) touches only files that conflicted, the answer and the review stand
  const mergedIn = !atRecorded && recorded.length >= 7 && full ? mainMergedIn(recorded, full) : null;
  const kept = !!mergedIn?.merges;
  // a pass stands across merges of main whose fix touches only conflicted files (T519), as the answer does
  const passedTo = () => passed && passed.length >= 7 && full && (full.startsWith(passed) || !!mainMergedIn(passed, full).merges);
  // the reviewer's pass is at the fix (itself built on the approved head), the head that commit or only T519's merges
  // of main past it: a fix that also merged main in follows the same rule
  const fixed = builtOn && !kept && !!passed && passed.length >= 7 && descends(passed) && !!passedTo();
  // a card sent back whose fix (built on the approved head) isn't reviewed yet waits in the queue, its go standing; a
  // rewrite falls to the moved-head refusal below, and leaves the queue
  // After a send-back even a conflict-only merge needs the review recorded at the new head (T720).
  if (mode === "check" && queued && builtOn && passed !== full) throw new Held(`guard: ${branch} moved after its send-back (${head}); it lands once the reviewer passes its fix (ringmaster reviewed ${branch} ${head})`);
  if (fixed) say(`guard: ${branch} moved past its recorded head ${recorded} ${queued ? "after its send-back" : "by a fix built on it"}; the reviewer passed ${passed.slice(0, 10)}: the answer stands${queued ? "" : " (no new ask)"}`);
  else if (kept) say(`guard: ${branch} merged main in on its recorded head ${recorded} (${mergedIn.merges.map(m => m.slice(0, 10)).join(", ")}), its fix touching only files that conflicted (${mergedIn.fix.join(", ") || "none"}): the answer stands; the reviewer reads the fix only (git show --remerge-diff ${mergedIn.merges.map(m => m.slice(0, 10)).join(" ")})`);
  else if (mode !== "landed" && !atRecorded) {
    const log = tryGit("log", "--oneline", "--no-decorate", `${recorded}..${branch}`).split("\n").filter(Boolean);
    const moved = `guard: ${branch} has moved since its head was recorded (${recorded} → ${head}${log.length ? `: ${log.slice(0, 5).join("; ")}` : ""})${mergedIn?.why ? `, not only by merging main in (${mergedIn.why})` : ""}`;
    // built on the approved head: the designer's answer waits for the reviewer's pass, not a new ask (T548)
    if (builtOn) throw new Stop(`${moved}; it builds on the approved head, so the answer stands once the reviewer passes the fix${passed ? ` (the review recorded is at ${passed.slice(0, 10)})` : ""}: review it, ringmaster reviewed ${branch} ${head}, and merge again (no new ask)`);
    throw new Stop(`${moved}; review, re-post the decide or look, and merge again`);
  }
  // with a dev repository (T515 round 2): pr open no longer waits for the review, so the decide or look merges only the
  // head the reviewer passed (ringmaster reviewed): a look posted before the review passes can't merge unreviewed code.
  if (CONFIG.devRemote && mode !== "landed" && !fixed && !passedTo())
    throw new Stop(`guard: ${branch} has no reviewer pass at its head ${head}${passed ? ` (the review recorded is at ${passed.slice(0, 10)})` : ""}: review it, ringmaster reviewed ${branch} ${head}, then merge`);
  if (mode === "direct") {
    const on = tryGit("symbolic-ref", "--short", "HEAD");
    if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  }
  // not once it's on main (--landed, or the check it repeats for a carried card)
  if (mode !== "landed" && !carriedHead) pageGuard(branch, full, [isLook ? item : pair, ...others.map(x => (q.look ?? []).find(l => l.id === x && lookApproves(given[x])))], [...waiting.filter(x => x !== pair?.id && (q.look ?? []).some(l => l.id === x)), ...(pair && !pair.gone && !lookApproves(given[pair.id]) ? [pair.id] : [])]);
  securityGuard(branch, full, mode, isLook ? { look: item } : { decide: item, look: pair }, say);
  rulesGuard(branch, full, mode);
  const ignored = mode === "direct" ? cleanCheckout(full) : "";
  // the done line's kind (T163), and its words agreeing with it, before anything is merged
  const kind = isBumpBranch(branch) ? undefined : kindFor(flagKind, item, pair);
  if (kind) try { doneLine(item, branch, undefined, words, kind); } catch (e) { throw new Stop(`guard: ${e.message}. ${NO_KIND}`); }
  const repair = kind ? areaFor(kind, tags, item, pair, () => inferArea(branch)) : {};
  if (repair.inferred) say(`${repair.inferred}; --area overrides it`);
  let pr = null;
  if (mode === "landed") pr = readPrs()[branch]?.number ? readPrs()[branch] : null;
  else try { pr = prGate(branch, full, carriedHead); }
  catch (e) {
    // checks still running: the queue waits for them (T517); the queue's check says so (exit 4); --direct refuses
    if (mode === "check" && e.failed) throw new Back(e.message);
    if (!e.pending || mode === "direct") throw e;
    if (mode === "check") throw new Held(e.message);
    say(`${e.message}: it waits in the landing queue until they pass`);
  }
  const how = atRecorded ? "its recorded head" : fixed ? `the fix the reviewer passed ${queued ? "after its send-back" : "on its approved head"}` : kept ? "its recorded head with main merged in," : "the commit the queue tested";
  say(`guard: ${branch} is at ${how} ${head}; ${went}${ignored}`);

  // 2. merge
  const title = String(item.title ?? item.q ?? item.what ?? "").replace(/\s+/g, " ").trim();
  const codes = [...new Set([...branchCodes(branch), ...leadingCodes(title), ...finalCodes(title)])];
  const msg = `Merge ${branch.split("/").pop()}: ${plainTitle(title) || title.replace(/[\s?]+$/, "")} (${codes.concat(id).join(", ")})\n\n${CONFIG.commitTrailer ?? TRAILER}`;
  const settled = settle(full, msg, codes.filter(c => c !== id), went, pair?.id);
  if (settled) return settled;
  let merged;
  if (mode === "landed") { merged = git("rev-parse", "--short=10", landedAt); say(`merge: ${branch} landed on main at ${merged}, tested with the cards beside it (the landing queue)`); }
  else { gitMerge(msg, full); merged = git("rev-parse", "--short=10", "HEAD"); say(`merge: ${branch} merged into main at ${merged}${direct ? " (--direct: no whole suite)" : ""}`); }
  for (const l of mergeChanges(projectPaths(PROJECT), codes, mode === "landed" ? { at: landedAt } : {})) say(l);
  // T865: before the answer clears, while the decide is still on the queue with the answer just checked
  sayRules({ id, codes, at: landedAt }, say);
  merged = amended(merged, mode, say);
  dropHeld(branch);
  if (pr) for (const l of landed(branch, `${bySwitch ? `Merged by the overnight switch the designer turned on (${id}, not answered yet)` : `Approved by the designer on the board (${id}: "${String(given[id]).trim()}")`}; ${mode === "landed" ? "landed on main through the landing queue, the whole suite passing," : "merged into main"} at ${merged}`)) say(l);

  // 3. answer (the paired look first: it shares the designer's answer batch)
  const look = isLook ? undefined : (q.look ?? []).find(l => l.for === id);
  const lookCleared = look && String(given[look.id] ?? "").trim();
  const clears = [lookCleared && look.id, !item.gone && id].filter(Boolean);
  const extras = clearAnswers({ id, snapshot, clears, others, merged, words: bySwitch ? { [id]: given[id] } : {} });
  // on the board for the morning; never in the way of a card that has landed
  if (bySwitch) try { say(`overnight: ${noteLanded({ codes: codes.filter(c => c !== id), title: plainTitle(title) || title, merged })} asks the designer to keep or undo it`); }
  catch (e) { say(`overnight: the morning question wasn't written (${e.message}): tell the designer ${branch} landed at ${merged}`); }
  say(item.gone ? `answer: ${lookCleared ? `${look.id} recorded and cleared; ` : ""}${id} was recorded and cleared already (before the landing)` : `answer: ${lookCleared ? `${look.id} and ` : ""}${id} recorded and cleared`);
  sayOthers(branch, { ...extras, waiting, given }, say);

  // 4. done and 5. now, in one write of the board
  const board = readBoardFile();
  const member = memberArg ?? memberBranches(board).find(m => m.branch === branch)?.name;
  if (member && !personOf(board, member)) throw new Stop(`done: no one person on the board is ${member} (nothing written to the board; the merge and answer stand)`);
  // a release/* branch is a version bump (T129): no done line, so no feature in the next release, and no card finished
  const bumpOnly = isBumpBranch(branch);
  const existing = carried ? new Set((board.done ?? []).flatMap(finalCodes)) : null;
  const line = bumpOnly ? null : doneLine(item, branch, member, words, kind, existing);
  if (line) addDone(board, line);
  if (member) setNow(board, member, null);
  writeBoardFile(board);
  // the taken cards it merges are finished on the card itself (T114), not inferred later from the line
  const marked = bumpOnly ? [] : finishTaken(carried ? codes : finalCodes(line), "merge");
  snapRounds(marked);
  // the fix's repair on the metrics log (T180), keyed by its first card code, else the decide it merged on (T202)
  const logged = line && repair.area && append(DATA, () => repairEvent(line, finalCodes(line)[0] ?? id, { ...repair, category: categoryOf(finalCodes(line)[0]) }));
  if (line || bumpOnly) say(line ? `done: ${line}${marked.length ? `; finished: ${marked.join(", ")}` : ""}${logged ? `; repair logged (${repair.area}${repair.fixes ? `, fixes ${repair.fixes}` : ""})` : ""}` : `done: none for a version bump (${branch})`);
  if (line) watchChange(finalCodes(line), merged, say);
  if (line || bumpOnly) logPm(line ? mergedWords(line) : `Merged ${branch}`, "merged");
  say(member ? `now: ${member}'s now cleared` : "now: no member's worktree is on this branch (name one with --member)");

  return after({ branch, member, board, merged, id, say });
}

/** Step 3's clear: the approving pair (none for an S merge) and the branch's other answered items (T773). Returns which of
 *  those others it cleared and which it left (clearMerged). */
function clearAnswers({ id, snapshot, clears, others, merged, words }) {
  if (!clears.length && !others.length) { releaseKept(); return { cleared: [], left: [] }; } // clearMerged does it for the rest (T936)
  try { return clearMerged(id, snapshot, clears, others, words); }
  catch (e) {
    const recovery = e instanceof ChangedDuringMerge
      ? ` Review the newer answer and images on ${e.id}. Its code has landed, so don't merge it again: the PM finishes this step and the ones after it`
      : "";
    throw new Stop(`answer: ${e.message} (the merge stands at ${merged}).${recovery}`);
  }
}
/** What became of the branch's other items (T773): those cleared, with their answers, and those left on the board. */
function sayOthers(branch, { cleared, left, waiting, given }, say) {
  if (cleared.length) say(`answer: also cleared, answered on ${branch}: ${cleared.map(x => `${x} ("${String(given[x]).replace(/\s+/g, " ").trim().slice(0, 60)}")`).join(", ")}`);
  const why = new Map(left.map(x => [x.id, x.why]));
  const on = leftOnBranch(branch, [...waiting, ...why.keys()]);
  if (on.length) say(`answer: still on the board for ${branch}, not cleared: ${on.map(x => `${x.id} (${why.get(x.id) ?? (x.answer ? "answered during the merge" : "no answer")})`).join(", ")}`);
}

/** An S card's merge (T104): no decide or look; the PM's recorded review at the head and the real diff stand for them. */
function small(branch, { memberArg, words, say, flagKind, tags, mode, landedAt, carried, carriedHead, settle }) {
  const tier = branchTier(branch);
  if (tier !== "S") throw new Stop(`guard: no decide or look named, and ${branch} isn't an S card's branch (${tier ? `tier ${tier}` : "no single tier in taken.json"}): merge it with its decide or look`);
  const review = reviewOf(branch);
  if (!review) throw new Stop(`guard: ${branch} has no recorded review: run the diff-only reviewer, then ringmaster reviewed ${branch} <head>`);
  // the reviewed commit itself, whole: what's checked, diffed and merged below is this sha, never the branch name, so a
  // commit landing on the branch meanwhile can't go in unreviewed
  const sha = fullHead(branch);
  if (!sha) throw new Stop(`guard: no branch ${branch}`);
  const head = sha.slice(0, 10);
  const atReview = review.head.length >= 7 && sha.startsWith(review.head);
  if (mode === "check" && !atReview && readHeld().some(h => h.branch === branch && (h.back || h.fixing))) throw new Held(`guard: ${branch} moved after its send-back (${head}); it lands once the reviewer passes its fix (ringmaster reviewed ${branch} ${head})`);
  if (mode !== "landed" && !atReview) {
    const log = tryGit("log", "--oneline", "--no-decorate", `${review.head}..${sha}`).split("\n").filter(Boolean);
    throw new Stop(`guard: ${branch} has moved since its review (${review.head.slice(0, 10)} → ${head}${log.length ? `: ${log.slice(0, 5).join("; ")}` : ""}); review the new head and record it again`);
  }
  const dropped = review.dropped ?? [];
  const codes = fixCodes(branch, sha).filter(c => !dropped.includes(c));
  const diff = diffOf(sha);
  // a harness file changed only in its comments may still go this way (T602)
  const why = notSmall(diff, Math.max(1, codes.length), (f) => commentOnlyAt(sha, f));
  if (why.length) throw new Stop(`guard: ${branch} isn't a small fix: ${why.join("; ")}. Post a merge decide (with "branch") and merge with its id`);
  if (mode === "direct") {
    const on = tryGit("symbolic-ref", "--short", "HEAD");
    if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  }
  securityGuard(branch, sha, mode, {}, say);
  rulesGuard(branch, sha, mode);
  const ignored = mode === "direct" ? cleanCheckout(sha) : "";
  // T163: an S merge has no decide or look to carry the kind, so the flag gives it (one kind for every fix in a batch)
  if (!flagKind) throw new Stop(`guard: an S merge needs its done line's kind: give --fix, --feature or --breaking (one for every fix in the branch). ${NO_KIND}`);
  // T180: a fix's area from its flag (one for every fix in the branch)
  const repair = areaFor(flagKind, tags, undefined, undefined, () => inferArea(branch));
  if (repair.inferred) say(`${repair.inferred}; --area overrides it`);
  let pr = null;
  if (mode === "landed") pr = readPrs()[branch]?.number ? readPrs()[branch] : null;
  else try { pr = prGate(branch, sha, carriedHead); }
  catch (e) {
    if (mode === "check" && e.failed) throw new Back(e.message);
    if (!e.pending || mode === "direct") throw e;
    if (mode === "check") throw new Held(e.message);
    say(`${e.message}: it waits in the landing queue until they pass`);
  }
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
  const { given, snapshot, others, waiting } = mergeAnswers(null, branch);
  const settled = settle(sha, msg, codes, `${branch} (S) reviewed at ${review.head.slice(0, 10)}`);
  if (settled) return settled;
  let merged;
  if (mode === "landed") { merged = git("rev-parse", "--short=10", landedAt); say(`merge: ${branch} landed on main at ${merged} (its reviewed commit ${head}), tested with the cards beside it (the landing queue)`); }
  else { gitMerge(msg, sha); merged = git("rev-parse", "--short=10", "HEAD"); say(`merge: ${branch} merged into main at ${merged} (its reviewed commit ${head})`); }
  for (const l of mergeChanges(projectPaths(PROJECT), codes, mode === "landed" ? { at: landedAt } : {})) say(l);
  sayRules({ codes, at: landedAt }, say);
  merged = amended(merged, mode, say);
  dropHeld(branch);
  if (pr) for (const l of landed(branch, `Merged on the PM's review (D-T104, an S fix reviewed at ${review.head.slice(0, 10)}); ${mode === "landed" ? "landed on main through the landing queue, the whole suite passing," : "merged into main"} at ${merged}`)) say(l);
  const extras = clearAnswers({ id: null, snapshot, clears: [], others, merged });
  say(`answer: none (an S merge on the PM's review at ${review.head})`);
  sayOthers(branch, { ...extras, waiting, given }, say);

  const board = readBoardFile();
  const member = memberArg ?? memberBranches(board).find(m => m.branch === branch)?.name;
  if (member && !personOf(board, member)) throw new Stop(`done: no one person on the board is ${member} (nothing written to the board; the merge stands)`);
  const existing = new Set(carried ? (board.done ?? []).flatMap(finalCodes) : []);
  const added = fixes.filter(f => !existing.has(f.code));
  const lines = added.map(f => `${f.line} (${[f.code, ...(member ? [member] : [])].join(", ")})`);
  for (const line of lines) addDone(board, line);
  if (member) setNow(board, member, null);
  writeBoardFile(board);
  const marked = finishTaken(codes, "merge");
  snapRounds(marked);
  // each fix's repair on the metrics log (T180)
  const logged = repair.area ? added.filter((f, i) => append(DATA, () => repairEvent(lines[i], f.code, { ...repair, category: categoryOf(f.code) }))).length : 0;
  if (lines.length) say(`done: ${lines.join(" | ")}${marked.length ? `; finished: ${marked.join(", ")}` : ""}${logged ? `; ${logged === 1 ? "repair" : `${logged} repairs`} logged (${repair.area})` : ""}`);
  if (added.length) watchChange(added.map(f => f.code), merged, say);
  if (added.length) logPm(added.map(f => `Merged ${f.code}: ${f.line}`).join("; "), "merged");
  say(member ? `now: ${member}'s now cleared` : "now: no member's worktree is on this branch (name one with --member)");
  const reviews = readJson(`${STATE}/reviewed.json`, {});
  delete reviews[branch];
  writeJson(`${STATE}/reviewed.json`, reviews);

  return after({ branch, member, board, merged, id: codes.join(", "), say });
}

/**
 * A concept's merge (T508): branch knowledge/<slug>, made by `ringmaster concept save` from the designer's Save, which is
 * the go (the designer, 2026-12-06: "save is ok"; no merge ask). Its Save is in concepts.json at this exact head, and its
 * diff is that one file (D-T508save), so no suite before or after; the PR gate and private-name check as any merge.
 */
function concept(branch, { say, flagKind, memberArg, words }) {
  if (flagKind || memberArg || words !== undefined) throw new Stop(`guard: a concept's merge (${branch}) takes no kind, --member or --done: it writes no done line. Nothing was merged`);
  const slug = CONCEPT_BRANCH.exec(branch)[1];
  const sha = fullHead(branch);
  if (!sha) throw new Stop(`guard: no branch ${branch}`);
  // the Save recorded at this exact head (with two Saves under one slug, the one the branch is at)
  const save = saveAt(DATA, branch, sha);
  if (!save) {
    const any = Object.entries(readSaves({ data: DATA })).filter(([, s]) => s?.slug === slug && s.branch?.name === branch && !s.saved);
    if (!any.length) throw new Stop(`guard: no Save waits on ${branch} (concepts.json): the designer's Save on the board is a concept's go; ringmaster concept save makes its branch`);
    throw new Stop(`guard: ${branch} is at ${sha.slice(0, 10)}, but no Save is at that head (${any.map(([id, s]) => `${id} at ${String(s.branch.commit).slice(0, 10)}`).join(", ")}): run ringmaster concept save again`);
  }
  const file = conceptDiff(PROJECT, `main...${sha}`);
  if (file !== `knowledge/${slug}.md`) throw new Stop(`guard: ${branch} changes more than knowledge/${slug}.md (git diff main...${branch}), so it isn't a concept's merge: give it a decide`);
  const on = tryGit("symbolic-ref", "--short", "HEAD");
  if (on !== "main") throw new Stop(`guard: the main checkout is on ${on || "a detached head"}, not main`);
  const ignored = cleanCheckout(sha);
  const pr = prGate(branch, sha);
  say(`guard: ${branch} is at its Save's head ${sha.slice(0, 10)} (${save[0]}, from ${save[1].question ?? "a Brainstorm"}); ${file} only${ignored}`);

  const title = titleOf(tryGit("show", `${sha}:${file}`)) || slug;
  gitMerge(`Merge ${branch}: the concept ${title} (${[save[0], save[1].question].filter(Boolean).join(", ")})\n\n${CONFIG.commitTrailer ?? TRAILER}`, sha);
  const merged = git("rev-parse", "--short=10", "HEAD");
  say(`merge: ${branch} merged into main at ${merged}`);
  markSaved(DATA, save[0], { at: new Date().toISOString(), rel: file, file: path.join(PROJECT, file), commit: merged });
  if (pr) for (const l of landed(branch, `Saved by the designer on the board (${save[0]}: Save is the go, D-T508save); merged into main at ${merged}`)) say(l);
  say("answer: none (a concept's Save)");
  say("done: none for a concept");
  logPm(`Merged ${branch}: the concept ${title}`, "merged");
  // D-T508save: no landing queue and no whole suite for docs the suite doesn't read
  say(`suite: not run: the merge changed ${file} only (D-T508save)`);
  return after({ branch, member: undefined, board: readBoardFile(), merged, id: save[0], say });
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

/** The steps after the board is written: the release plan, sync, the automatic holds, conflict notices, close. */
function after({ branch, member, board, merged, id, say }) {
  // the new done line into a planned version (D318)
  const rp = spawnSync("node", [`${here}/release.mjs`, "plan"], { encoding: "utf8", env: process.env });
  if (rp.status !== 0) throw new Stop(`release: ringmaster release plan failed: ${(rp.stderr || rp.stdout).trim().split("\n")[0]} (the merge, answer and done line stand)`);
  // the plan's first line
  say(`release: ${rp.stdout.trim().split("\n")[0].trim() || "planned"}`);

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

  // 7. conflict notices: merge main in, never rebase (T519, T520; the notice's kind is still named `rebase`)
  const told = rebaseNotices(`${branch} merged at ${merged} (${id})`, { skip: branch });
  if (!told.length) say("conflict notice (merge main in): no other member's branch conflicts with main");
  for (const t of told) {
    say(`conflict notice (merge main in): ${t.name} (${t.branch}) ${t.base ? `is stacked on ${t.base}${t.files.length ? ` and conflicts in ${t.files.join(", ")}` : ""}` : `conflicts in ${t.files.join(", ")}`}: told in its inbox` +
      (t.idle ? `; it's idle, so SendMessage ${t.session}: "${t.text}"` : "; its hook shows it on its next tool call"));
  }

  // T561: a blocker any member filed on this branch is moot now: closed, with the line saying why. A question stays open
  // (the designer's to answer) and is named
  const asks = closeAsks(b => b === branch, `${branch} merged into main (${id})`);
  if (asks.closed.length) say(`asks: closed ${asks.closed.map(a => `${a.name}'s blocker`).join(", ")} (filed on ${branch})`);
  if (asks.open.length) say(`asks: still open, the designer's to answer: ${asks.open.map(a => `${a.name}'s question`).join(", ")} (filed on ${branch})`);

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

/**
 * Lands a batch the queue tested green (T517; core/suite.mjs runs it under merge.lock): each card's guard again (the
 * queue's --check), the batch merged onto main as it is now, and only on the fingerprint tested (`fp`: a board commit
 * meanwhile keeps it; other code is an Again, and the batch runs again); then main fast-forwards to it in the checkout,
 * and each card's merge finishes (--landed). A card whose finish stops is said; its code is on main.
 */
export function landBatch(fp, branches, say = console.log) {
  if (sessionRole()) throw new Stop(`land: _ff is the landing queue's runner's alone (it moves main to a tested batch): refused from ${sessionRole()}; nothing landed`);
  if (!hasPassed(fp)) throw new Stop(`land: fingerprint ${String(fp).slice(0, 12)} hasn't passed the whole suite with the suite's command as it is now (no landing-passed.json entry): nothing landed`);
  const q = readHeld();
  const cards = branches.map(b => q.find(h => h.branch === b));
  if (cards.some(c => !c)) throw new Again(`land: ${branches.filter((b, i) => !cards[i]).join(", ")} left the landing queue meanwhile: the batch runs again without ${cards.filter(c => !c).length === 1 ? "it" : "them"}`);
  const ready = cards.map(h => {
    let c;
    try { c = merge([...h.args, "--check"], () => {}); }
    catch (e) { if (e instanceof Stop) throw new Again(`land: ${h.branch} can't land now (${e.message}): the batch runs again`); throw e; }
    return { ...h, sha: c.sha, msg: c.msg };
  });
  const on = tryGit("symbolic-ref", "--short", "HEAD");
  if (on !== "main") throw new Stop(`${NOT_MAIN}${on || "a detached head"}, not main: nothing landed`);
  const { tip, merged, conflicts } = chain(git("rev-parse", "main"), ready);
  if (conflicts.length) throw new Again(`land: main moved, and ${conflicts.map(c => c.card.branch).join(", ")} now conflict${conflicts.length === 1 ? "s" : ""} with it: the batch runs again`);
  if (fingerprint(tip) !== fp) throw new Again(`land: main moved to other code since the run (not only board files): the batch runs again on it`);
  // each merge as it stands on the ones before it: --check saw each card on main alone (T886)
  const p = projectPaths(PROJECT);
  for (const m of merged) {
    let why;
    try { why = treeRules(p, `${m.commit}^1`, m.commit); } catch (e) { why = [`the rules it changes couldn't be checked (${String(e.stderr || e.message).trim().split("\n")[0]})`]; }
    if (why.length) throw new Stop(`land: ${m.card.branch}, merged after the others in its batch: ${why.join("\n  ")}\n  Nothing landed`);
  }
  const ignored = cleanCheckout(tip);
  const r = spawnSync("git", ["-C", PROJECT, "merge", "--ff-only", "-q", tip], { encoding: "utf8" });
  if (r.status !== 0) throw new Stop(`land: git merge --ff-only failed: ${gitSaid(r)}; nothing landed`);
  tryGit("update-ref", "-d", "refs/landing/tip");
  say(`land: main fast-forwarded to ${tip.slice(0, 10)}: ${merged.map(m => heldNameOf(m.card)).join(", ")}${ignored}`);
  const landed = [];
  for (const m of merged) {
    try { merge([...m.card.args, "--landed", m.commit], say); landed.push(...codesOf(m.card)); }
    catch (e) {
      if (!(e instanceof Stop)) throw e;
      dropHeld(m.card.branch);
      say(stoppedLine(m.card.branch, m.commit, e.message));
      landed.push(...codesOf(m.card));
    }
  }
  say(`landed: ${landed.join(", ")}`);
  return landed;
}
/** What the queue says when a landed card's merge stops partway (T526): the step that stopped (the Stop's own first word:
 *  answer, done, release, …), and whose it is now. The code is on main, so nothing is merged or landed again: the PM
 *  runs the stopped step and the ones after it. */
export function stoppedLine(branch, commit, message) {
  const step = String(message).match(/^([a-z][\w-]*): /)?.[1];
  return `land: ${branch} is on main at ${String(commit).slice(0, 10)}, but its merge stopped at ${step ? `its ${step} step` : "a later step"} (${message}). Its code has landed, so don't merge it again: the PM fixes what stopped that step, then runs it and the steps after it (in the merge's order: answer, done, release, sync, conflict notices, close)`;
}
/** The session that may not run the landing queue's own steps (_ff, --landed): "the PM's session", "a member's session", or "". */
const sessionRole = () => (process.env.RINGMASTER_PM === "1" ? "the PM's session" : memberMarked() ? "a member's session" : "");
const isAncestor = (a, b) => spawnSync("git", ["-C", PROJECT, "merge-base", "--is-ancestor", a, b]).status === 0;
const heldNameOf = (h) => `${codesOf(h).join(", ")}${h.id ? ` (${h.id})` : ""}`;

/** `ringmaster land <ID> --direct` (T517): the designer's escape hatch: the queued card whose codes, decide or look, or
 *  branch is `code` merges now, without the whole suite. Refused from the PM's session and members' (merge's guard). */
export function landDirect(argv, say = console.log) {
  const [code, ...rest] = argv;
  if (!code || rest.length !== 1 || rest[0] !== "--direct") throw new Stop("usage: ringmaster land <ID> --direct   (the designer's: a queued card merges now, without the whole suite)");
  // a name two queued cards share names neither (T884): it skips the suite
  const found = readHeld().filter(x => x.branch === code || x.id === code || codesOf(x).includes(code));
  if (found.length > 1) throw new Stop(`guard: ${code} is ${found.length} queued cards: ${found.map(x => `${heldNameOf(x)} on ${x.branch}`).join("; ")}. Name its branch: ringmaster land <branch> --direct. Nothing was merged`);
  const h = found[0];
  if (!h) throw new Stop(`guard: ${code} isn't in the landing queue (ringmaster suite status lists it). ${NO_KIND}`);
  return merge([...h.args, "--direct"], say);
}

if (isMain(import.meta.url)) {
  needProject();
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === "_ff") landBatch(rest[0], rest.slice(1));
    else if (cmd === "_direct") landDirect(rest);
    else merge(process.argv.slice(2));
  }
  catch (e) {
    if (e instanceof Stop) { console.error(`ringmaster merge stopped at ${e.message}`); process.exit(e instanceof Held ? 4 : e instanceof Again ? 3 : e instanceof Back ? 5 : e.message.startsWith("usage") ? 2 : 1); }
    throw e;
  }
}
