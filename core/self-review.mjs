#!/usr/bin/env node
// The self-review gate on a member's done (T512, D-selfreview): a card's report must carry a filled `## Self-review`
// section (playbook/MEMBER.md, Reporting, step 2), in the member's worktree's copy of the tasks folder or the main
// checkout's, before report.sh writes the done. Skipped for an S card (its tier in
// taken.json), a batch whose codes are all S cards, and a card with no brief in the tasks folder (a paragraph brief:
// a small fix, or a done that names no card). Never on progress, question, blocked or rebased. The same done is refused
// while a picture in the card's capture folder is older than a later commit on the branch to a board/ or site/ page (T887),
// as looks add would refuse it later.
//
//   node core/self-review.mjs done <branch> <text> <worktree>   report.sh's done: exit 0 to let it through, 1 with
//                                                    the reason (the whole step, for members who don't read MEMBER.md)
//   node core/self-review.mjs check <ID> [worktree]  the same check on one card, read-only (the dry run): prints
//                                                    `refuse: …`, `pass: …` or `skip: …`
import fs from "node:fs";
import path from "node:path";
import { PROJECT, TAKEN, TASKS } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { leadingId, taskIds } from "./stats.mjs";
import { fixCodes, takenCard } from "./tiers.mjs";

/** The step the refusal points at. */
export const STEP = "playbook/MEMBER.md, Reporting, step 2 (Self-review)";
/** The step itself, in the refusal: a project's members may read their own role file, not MEMBER.md, so the
 *  words carry what to do. */
export const HOW = "Before done, with the work committed and the report written: start one fresh-context, read-only " +
  "reviewer subagent (Sonnet) with the brief's path, `git diff <base>...HEAD`, the report and the capture folder; on " +
  "agy (no subagents), answer the questions yourself and say so. Four questions: (1) is every brief item and its " +
  "Done = met, with file:line; (2) is every claim in the report true in the code; (3) does every capture show what its " +
  "name and the report say (no pictures: say \"no pictures\"); (4) is every other place that decides the same thing " +
  "named, and what happens when each step that finishes later ends after the user left or acted again. Fix what comes " +
  "back, then add \"## Self-review\" to the " +
  `report: the four answers, what you fixed, what stays unchecked (${STEP})`;

/** The done's card: the done line's leading code, else the branch's, else the first code in the line. */
export const doneCard = (branch, text) => leadingId(text) ?? branchCodes(branch)[0] ?? taskIds(text)[0] ?? null;

/** A report's `## Self-review` section's text (up to the next `#` or `##` heading), trimmed; null with no heading.
 *  Headings may be indented up to three spaces (Markdown's rule); lines inside a fenced code block are never headings. */
export function selfReviewText(report) {
  const lines = String(report ?? "").split("\n");
  let fence = false;
  const heading = lines.map(l => {
    if (/^ {0,3}(```|~~~)/.test(l)) { fence = !fence; return null; }
    return fence ? null : l;
  });
  const at = heading.findIndex(l => l !== null && /^ {0,3}##\s+Self-review\b/i.test(l));
  if (at < 0) return null;
  const end = heading.findIndex((l, i) => i > at && l !== null && /^ {0,3}#{1,2}\s/.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
}

/** Whether `f`, a path in tasks folder `dir`, is there with no link on the way (T907: a linked tasks folder, one above it or
 *  a linked file led outside the project): from the member's copy (`tree`) down, or from `dir` itself when it is kept
 *  elsewhere, so the project's own tasks folder may be a link. */
function own(f, dir, tree = "") {
  // none there, or a link to nowhere, is no file; any other failure throws, so captures never pass unread
  const real = (d) => { try { return fs.realpathSync(d); } catch (e) { if (/^(ENOENT|ENOTDIR|ELOOP)$/.test(e.code)) return ""; throw e; } };
  const rel = tree ? path.relative(tree, dir) : "..", from = rel.startsWith("..") || path.isAbsolute(rel) ? dir : tree;
  return Boolean(real(f)) && real(f) === path.join(real(from), path.relative(from, f));
}

/** The card's briefs in the tasks folder by name alone (<ID>-*.md), a link too: nothing is opened. */
const briefNames = (id, tasks) => { try { return fs.readdirSync(tasks).filter(n => n.startsWith(id + "-") && n.endsWith(".md")); } catch { return []; } };

/** The card's brief file in the tasks folder (<ID>-*.md), or null; one reached by a link isn't read (own). */
export function briefFile(id, tasks = TASKS, tree = "") {
  try { const f = briefNames(id, tasks).find(n => own(path.join(tasks, n), tasks, tree)); return f ? path.join(tasks, f) : null; }
  catch { return null; }
}

/** The tasks folders to read, the member's worktree's copy first: a project whose tasks folder is in its repo (e.g.
 *  docs/tasks or .ringmaster/tasks) has the member commit the report on its branch. Only the main
 *  checkout's when the folder is outside the project or there is no worktree. */
export function tasksDirs(tree, tasks = TASKS, project = PROJECT) {
  const rel = path.relative(project, tasks);
  const mine = tree && rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? path.join(tree, rel) : null;
  return mine && path.resolve(mine) !== path.resolve(tasks) ? [mine, tasks] : [tasks];
}

/** Whether a done may go through: { ok, skip?, why }. `codes` are the branch's fix codes: a batch (more than one) goes
 *  through only when every code is an S card, so a stacked V/L/H branch (its base's codes in its commits) is still
 *  checked. `dirs`: the tasks folders, the worktree's first (tasksDirs); `tree`: the worktree. A report reached by
 *  a link isn't read (own); a brief counts by its name, so one that is a link still asks for the report (T922). */
export function gate({ id, codes = [], dirs = [TASKS], taken = readJson(TAKEN, []), tree = "" }) {
  const mine = (f, d) => { try { return own(f, d, tree); } catch { return false; } };
  if (!id) return { ok: true, skip: true, why: "names no card" };
  const t = Array.isArray(taken) ? taken : [];
  const all = [...new Set([id, ...codes])];
  if (all.every(c => takenCard(c, t)?.tier === "S")) return { ok: true, skip: true, why: all.length > 1 ? `a batch of S cards (${all.join(", ")})` : `${id} is an S card` };
  if (!dirs.some(d => briefNames(id, d).length)) return { ok: true, skip: true, why: `${id} has no brief in the tasks folder (a paragraph brief)` };
  const report = (d) => path.join(d, "reports", id + ".md"), at = dirs.find(d => mine(report(d), d)), file = at && report(at);
  // where to write it: the first tasks folder that exists (a worktree without the folder, ringmaster's ignored private/,
  // names the main checkout's)
  const home = dirs.find(d => mine(d, d)) ?? dirs.at(-1), linked = dirs.map(report).find(f => fs.existsSync(f));
  if (!file) return { ok: false, why: `${id} has no report at ${report(home)}${linked ? ` (${linked} is reached through a link, or can't be opened, so it isn't read)` : ""}. ${HOW}` };
  const s = selfReviewText(fs.readFileSync(file, "utf8"));
  if (s === null) return { ok: false, why: `${id}'s report (${file}) has no "## Self-review" section. ${HOW}` };
  if (!s) return { ok: false, why: `${id}'s report (${file}) has an empty "## Self-review" section. ${HOW}` };
  return { ok: true, why: `${id}'s report (${file}) has its Self-review` };
}

/** The card's pictures and recordings in <tasks>/reports/<ID>/, less the before frames: those show main, so they are
 *  meant to be older than the work. A folder reached by a link inside the member's copy (`tree`) isn't read, nor one by
 *  a link inside a tasks folder kept elsewhere, the project's own (own; readdir's recursive walk follows one). */
export function captureFiles(id, dirs, tree = "") {
  const roots = dirs.filter(d => own(path.join(d, "reports", id), d, tree)).map(d => path.join(d, "reports", id));
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []);
  return roots.flatMap(root => walk(root)
    .filter(f => /\.(?:png|jpe?g|webp|gif|webm|mp4)$/i.test(f))
    .filter(f => !/(?:^|[-_./ ])before(?:[-_./ ]|$)/i.test(path.relative(root, f)))).sort();
}
/** Why the card's captures don't show the branch's last page change, or can't be checked for it, or "". */
export async function staleCaptures(id, dirs, tree) {
  const { capturesBehind } = await import("./looks.mjs");
  let old;
  // captures that can't be checked aren't known to be fresh: refused with git's reason (T907)
  try { old = tree ? capturesBehind(tree, captureFiles(id, dirs, tree)) : null; } catch (e) { return `${id}'s captures can't be checked against the branch's page changes: ${e.message}`; }
  if (!old) return "";
  const names = old.frames.map(f => { const d = dirs.map(d => path.join(d, "reports", id)).find(d => f.startsWith(d + path.sep)); return path.relative(d, f); });
  return `${names.length} of ${id}'s captures (${path.dirname(old.frames[0])}) are older than ${old.sha} (${old.subject}), which touches ` +
    `${old.touched.slice(0, 3).join(", ")}${old.touched.length > 3 ? ` and ${old.touched.length - 3} more` : ""}. Retake: ${names.join(", ")}. ` +
    "Delete a frame no longer used; a frame of the old state has \"before\" in its name";
}
/** The whole check on a card's done: the Self-review section, then its captures (a card that needs no section, an S or a
 *  paragraph brief, too). */
async function check(o, tree) {
  const r = gate({ ...o, tree });
  if (!r.ok || !o.id) return r;
  const why = await staleCaptures(o.id, o.dirs, tree);
  return why ? { ok: false, why } : r;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "done") {
    const [branch = "", text = "", tree = ""] = args;
    const r = await check({ id: doneCard(branch, text), codes: branch ? fixCodes(branch) : [], dirs: tasksDirs(tree) }, tree);
    if (!r.ok) { console.error(`report.sh: done refused: ${r.why}. Nothing was written.`); process.exit(1); }
  } else if (cmd === "check") {
    const r = await check({ id: args[0], dirs: tasksDirs(args[1]) }, args[1]);
    console.log(`${r.ok ? (r.skip ? "skip" : "pass") : "refuse"}: ${r.why}`);
  } else {
    console.error("usage: node core/self-review.mjs done <branch> <text> | check <ID>");
    process.exit(2);
  }
}

if (isMain(import.meta.url)) await main();
