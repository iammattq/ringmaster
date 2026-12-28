#!/usr/bin/env node
// `ringmaster reviewed`: the PM records that its reviewer passed a branch at a head (T104, D-T104; any tier since T487).
// The PM vouches for its own review: nothing checks the review itself, only that the head is the branch's head now.
// `ringmaster merge <branch>` then merges an S branch at that same head with no decide or look (V, L and H still merge
// on a look or decide); a head that moved since is refused. A card sent back from the landing queue (T517,
// core/merge.mjs) whose fix moved the head lands at the new head only with a pass recorded there. `ringmaster pr open` no longer waits for one
// (T515: the PR opens at the member's first done, beside the review).
//
//   ringmaster reviewed <branch> <head> [--drop <ID>]…
//
// --drop (an S batch, T104): a fix the review rejected is dropped: its commits (those whose subject starts with its code)
// are reverted on the branch, in the worktree that has it checked out (it must be clean), the new head is the one
// recorded, and its card goes back to Queued, held ("dropped from <branch> by the review"), for the PM to send again.
// The PM only (RINGMASTER_PM=1): a member can't record its own pass.
//
// It also says what the next step would refuse (T905), recording the review all the same: the card's captures
// `looks add` would refuse as too old, by name, and a safety review missing at that head, with its commands.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { NEXT, PROJECT, STATE, TAKEN, needProject } from "./paths.mjs";
import { QueueBusy, isMain, readJson, withQueueLock, writeJson } from "./queue-lib.mjs";

/** The full sha a branch is at, or "" (the review records it whole: merge merges exactly that commit). */
export const fullHead = (branch) => { try { return execFileSync("git", ["-C", PROJECT, "rev-parse", "--verify", "--quiet", `${branch}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
import { leadingCodes } from "./board/progress.mjs";
import { openDisputes, verdictSteps } from "./security-review.mjs";
import { branchTier, fixCodes } from "./tiers.mjs";

export const REVIEWED = () => `${STATE}/reviewed.json`;
const USAGE = "usage: ringmaster reviewed <branch> <head> [--drop <ID>]…";

/** The pass recorded for a branch: { head, at, dropped? }, or undefined. */
export const reviewOf = (branch) => readJson(REVIEWED(), {})[branch];

/** The worktree that has `branch` checked out, or "". */
export function treeOf(branch) {
  const out = execFileSync("git", ["-C", PROJECT, "worktree", "list", "--porcelain"], { encoding: "utf8" });
  for (const block of out.split("\n\n")) {
    const tree = /^worktree (.*)$/m.exec(block)?.[1], b = /^branch refs\/heads\/(.*)$/m.exec(block)?.[1];
    if (tree && b === branch) return tree;
  }
  return "";
}

export function reviewed(argv) {
  const args = [...argv], drop = [];
  for (let i = args.indexOf("--drop"); i >= 0; i = args.indexOf("--drop")) {
    const id = args.splice(i, 2)[1];
    if (!id) throw new Error(USAGE);
    drop.push(id.toUpperCase());
  }
  const [branch, given] = args;
  if (!branch || !given || args.length > 2) throw new Error(USAGE);
  if (process.env.RINGMASTER_PM !== "1") throw new Error("only the PM records a review (its own reviewer's pass)");
  const tier = branchTier(branch);
  // a batch's dropped fixes are an S batch's (T104); a pass alone is any tier's (T487)
  if (drop.length && tier !== "S") throw new Error(`--drop is for an S batch, and ${branch} isn't an S card's branch (${tier ? `tier ${tier}` : "no tier in taken.json"})`);
  // the PM's sha, resolved once to the whole commit; it is what's recorded (never the branch re-read later, so a commit
  // landing meanwhile is never recorded as reviewed)
  const now = fullHead(branch);
  if (!now) throw new Error(`no branch ${branch}`);
  let sha = /^[0-9a-f]{7,40}$/i.test(given) ? fullHead(given) : "";
  if (sha !== now) throw new Error(`${branch} is at ${now.slice(0, 10)}, not ${given}: review the head it's at`);
  const codes = drop.length ? fixCodes(branch, sha) : [];
  for (const id of drop) if (!codes.includes(id)) throw new Error(`${id} isn't one of ${branch}'s fixes (${codes.join(", ")})`);
  if (drop.length && drop.length >= codes.length) throw new Error(`that drops every fix on ${branch}: close the cards instead (ringmaster next close)`);
  const said = [];
  let busy = false;
  if (drop.length) {
    const tree = treeOf(branch);
    if (!tree) throw new Error(`${branch} isn't checked out in any worktree, so its dropped fixes can't be reverted`);
    const g = (...a) => execFileSync("git", ["-C", tree, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (g("status", "--porcelain", "--untracked-files=no")) throw new Error(`${tree} has uncommitted changes: the dropped fixes are reverted there`);
    if (g("rev-parse", "HEAD") !== sha) throw new Error(`${branch} moved since ${given} (now ${g("rev-parse", "--short=10", "HEAD")}): review the head it's at`);
    for (const id of drop) {
      const shas = g("log", "--format=%H %s", `main..${sha}`).split("\n").filter(Boolean)
        .map(l => [l.slice(0, 40), l.slice(41)]).filter(([, s]) => leadingCodes(s).includes(id)).map(([h]) => h);
      if (!shas.length) throw new Error(`no commit on ${branch} starts with ${id}`);
      // newest first, so each reverts cleanly
      for (const sha of shas) {
        const r = spawnSync("git", ["-C", tree, "-c", "user.name=ringmaster", "-c", "user.email=ringmaster@localhost", "revert", "--no-edit", sha], { encoding: "utf8" });
        if (r.status !== 0) {
          spawnSync("git", ["-C", tree, "revert", "--abort"]);
          throw new Error(`reverting ${id}'s commit ${sha.slice(0, 10)} conflicts (aborted): drop it by hand, or send the batch back`);
        }
      }
      said.push(`${id} dropped: ${shas.length} commit${shas.length === 1 ? "" : "s"} reverted`);
    }
    // the head the reverts made, read right after the last one: that, not the branch, is what's recorded
    sha = g("rev-parse", "HEAD");
    // the dropped cards back to Queued, held for the PM
    const at = new Date().toISOString();
    const back = () => {
      const taken = readJson(TAKEN, []), next = readJson(NEXT, []);
      for (const id of drop) {
        const card = taken.find(t => t.id === id);
        if (!card) continue;
        next.push({ id, text: card.text, at: card.at, ...(card.images ? { images: card.images } : {}), ...(card.category ? { category: card.category } : {}), hold: { reason: `dropped from ${branch} by the review`, at } });
      }
      // (its taken.json entry stays, so the branch still reads as S; a card back in Queued isn't listed as started)
      writeJson(NEXT, next);
    };
    // the reverts are made by now, so it waits longer than a command does (T896); a queue still busy leaves only the cards
    // to put back: the review and its dropped codes are recorded all the same (the merge counts by them), then it says so
    try { withQueueLock(path.dirname(NEXT), back, 30); }
    catch (e) { if (!(e instanceof QueueBusy)) throw e; busy = true; }
  }
  const all = readJson(REVIEWED(), {});
  all[branch] = { head: sha, at: new Date().toISOString(), ...(drop.length ? { dropped: [...(all[branch]?.dropped ?? []), ...drop] } : {}) };
  writeJson(REVIEWED(), all);
  if (busy) throw new Error(`the queue was busy: ${drop.join(", ")} reverted on ${branch} and the review recorded at ${sha.slice(0, 10)}, but ${drop.length > 1 ? "they aren't" : "it isn't"} back in Queued: queue ${drop.length > 1 ? "them" : "it"} again with ringmaster next add (it gets a new number). Don't run this again`);
  const then = tier === "S" ? `merge it with ringmaster merge ${branch}` : `open its PR (ringmaster pr open ${branch}), then its look or merge decide`;
  // a safety dispute the designer hasn't answered holds the merge, so it comes before the merge question (T916)
  const open = openDisputes(branch), first = open.length ? `first the designer answers ${open.join(" and ")}, the safety dispute still open on the board; then ` : "";
  // an H card's safety review is a second record, made in its worktree on the whole sha (T887): the commands, ready to run,
  // under what is missing at this head (T905)
  const steps = verdictSteps(branch, sha, treeOf(branch));
  const missing = steps.length > 1 ? `no safety review is recorded at ${sha.slice(0, 10)}` : "it ran, but your verdict on it isn't recorded";
  return [...said, `reviewed: ${branch} at ${sha.slice(0, 10)}${drop.length ? " (after the reverts)" : ""}; ${first}${then}`,
    ...(steps.length ? [`its safety review comes first: ${missing}`, ...steps.map(s => `  ${s}`)] : [])];
}

/** The captures of the branch's own card (a stacked branch's commits carry its base's codes too) that `looks add` would refuse
 *  as too old for the reviewed head, by its own check (olderThan; T905): a line per reason, naming them. None for an S batch,
 *  which merges with no look. A warning only: the review is recorded by then. */
async function captureWarnings(branch) {
  // imported here only: self-review.mjs waits on looks.mjs, which imports this file
  if (branchTier(branch) === "S") return [];
  const { captureFiles, doneCard, tasksDirs } = await import("./self-review.mjs"), { olderThan } = await import("./looks.mjs");
  const tree = treeOf(branch), sha = reviewOf(branch)?.head, id = doneCard(branch, "") ?? fixCodes(branch, sha)[0];
  if (!id) return [];
  const dirs = tasksDirs(tree), files = captureFiles(id, dirs, tree), old = new Map();
  for (const f of files) {
    const why = olderThan({ branch }, sha, f, null, tree || PROJECT);
    if (why) old.set(why, [...(old.get(why) ?? []), f]);
  }
  const name = f => path.relative(dirs.map(d => path.join(d, "reports", id)).find(d => f.startsWith(d + path.sep)) ?? path.dirname(f), f);
  return [...old].map(([why, fs]) => `before its look: ${fs.length} of ${id}'s captures (${path.dirname(fs[0])}) would be refused: ${why}. Retake: ${fs.map(name).join(", ")}.`);
}

if (isMain(import.meta.url)) {
  needProject();
  const args = process.argv.slice(2);
  try {
    for (const l of reviewed(args)) console.log(l);
    // not awaited here: the check imports looks.mjs, which imports this file, and a top-level await would wait on itself
    captureWarnings(args.filter((a, i) => a !== "--drop" && args[i - 1] !== "--drop")[0]).then(ls => ls.forEach(l => console.log(l)), e => console.log(`its captures weren't checked: ${e.message}`));
  } catch (e) { console.error(`ringmaster reviewed: ${e.message}`); process.exit(e.message.startsWith("usage") ? 2 : 1); }
}
