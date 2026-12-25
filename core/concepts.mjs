#!/usr/bin/env node
// @ references on cards (T509, T506's design: private/specs/T506-ideas.md, "@ references on cards", "Write path", Cost
// guard 3). A brief names the concepts its card touches on a line of its own, as `Codex:` and `Watch:` are lines:
//
//   Concepts: knowledge/<a>.md, knowledge/<b>.md        at most MAX (three); a fourth is refused
//
// The concept rides with the card from brief to merge:
//   brief  `ringmaster team` appends each concept's text to the member's first prompt, under "Concepts (the designer's
//          words; keep them true)" (`node core/concepts.mjs brief <project> <worktree>`, the brief on stdin). A missing file or
//          a fourth concept refuses the start. The brief file itself is never changed
//   build  the member edits a concept's body on its card branch when the work changes what it says, never its Changes
//          section, and its report says, per concept, on a line of its own:
//            - knowledge/<a>.md: updated: <what changed and why>
//            - knowledge/<a>.md: updated (design intent): <what the game now does differently, and why>
//            - knowledge/<a>.md: unchanged: <why>
//   look   `ringmaster looks add` (and `ask --look`, review-ask's) stamps the look with `concepts`: each concept's diff
//          (main...branch) beside its report line, or the report's "unchanged: <why>"; a design-intent change sets
//          `intent` and the board calls it out at the top of the look (`lookConcepts`)
//   merge  after the designer's Good, `ringmaster merge` (one line, `mergeChanges`) appends
//          `- <date> · <card> · <what changed and why>` (the report's words) to the Changes section of each concept the
//          branch changed, and folds it into the merge commit (amended, so one commit carries code, concept and line;
//          a merge a remote has already is never amended: the line gets a commit of its own). Written once per card.
//          The PM is the one writer of Changes lines (D-T506: they never conflict, and a builder never verifies its own
//          work); a branch that edited a Changes section itself is named, not stopped
//
// Where the files are: the project's `knowledge` setting (core/knowledge.mjs knowledgeOf). Public concepts
// (<repo>/knowledge/, a game's) go through all four steps. A private one (<data>/knowledge/, a harness's: the data
// folder's own repo, off any card branch) rides in the brief and its report line shows on the look, but nothing edits
// it on the branch or at merge: the merge names it for the PM to apply by hand.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { isMain } from "./queue-lib.mjs";
import { CONCEPT_FILE, changesOf, knowledgeOf } from "./knowledge.mjs";
import { readHeader, splitHeader } from "./okf.mjs";
import { MACHINE } from "./paths.mjs";
import { machineNames, namesRegex } from "./private-check.mjs";

/** The most concepts one card names (Cost guard 3: ~1.5k tokens each, at most three per brief). */
export const MAX = 3;
/** The heading of the block the member's prompt gets. */
export const HEADING = "Concepts (the designer's words; keep them true)";
/** The longest diff a look carries, in characters (a concept is at most 12,000; its diff rarely half that). */
export const DIFF_MAX = 8_000;

const tryGit = (cwd, ...args) => { try { return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }); } catch { return null; } };

/**
 * A brief's `Concepts:` line (above its Settled:): { files, problems }. Files are `knowledge/<slug>.md`, comma- or
 * space-separated, each once; anything else, or more than MAX, is a problem. No line: no files, no problems.
 */
export function conceptsOf(brief) {
  const text = String(brief ?? "");
  const settled = text.search(/^(?:\*\*)?Settled:/m);
  const top = settled < 0 ? text : text.slice(0, settled);
  const m = /^(?:\*\*)?Concepts:(?:\*\*)?[ \t]*(.*)$/m.exec(top);
  if (!m) return { files: [], problems: [] };
  const words = m[1].split(/[\s,]+/).map(w => w.replace(/^`|`$/g, "").replace(/^@/, "")).filter(Boolean);
  const files = [...new Set(words)], problems = [];
  const bad = files.filter(f => !CONCEPT_FILE.test(f));
  if (bad.length) problems.push(`${bad.map(b => JSON.stringify(b)).join(", ")} ${bad.length === 1 ? "isn't a concept file" : "aren't concept files"} (knowledge/<slug>.md)`);
  if (!files.length) problems.push("its Concepts: line names no file (knowledge/<slug>.md, comma-separated)");
  if (files.length > MAX) problems.push(`it names ${files.length} concepts; a card takes at most ${MAX} (Cost guard 3): split the card, or name the ${MAX} it changes most`);
  return { files: files.filter(f => CONCEPT_FILE.test(f)), problems };
}

/** Where concept `file` (knowledge/<slug>.md) is read: in `tree` (the member's worktree, or the project) when the project
 *  keeps its concepts public, else in the data folder. { mode, at } */
export function conceptPath(p, file, tree = p.project) {
  const { mode, dir } = knowledgeOf(p);
  return { mode, at: mode === "public" ? path.join(tree, file) : path.join(dir, path.basename(file)) };
}

/** The block the member's first prompt gets: each named concept's text under HEADING, with the rules in one line.
 *  { text, problems }: a missing concept is a problem (the start is refused); no Concepts: line gives "". */
export function briefBlock(p, brief, tree = p.project) {
  const { files, problems } = conceptsOf(brief);
  if (!files.length || problems.length) return { text: "", problems };
  const parts = [];
  for (const f of files) {
    const { mode, at } = conceptPath(p, f, tree);
    let body;
    try { if (!fs.lstatSync(at).isFile()) throw new Error(); body = fs.readFileSync(at, "utf8").trim(); }
    catch { problems.push(`${f} isn't there (${at}): save it first (Summarize to doc), or take it off the Concepts: line`); continue; }
    parts.push(`### ${f}${mode === "private" ? " (private: don't edit it; say in your report what should change)" : ""}\n\n${body}`);
  }
  if (problems.length) return { text: "", problems };
  const rule = "If your work changes what a concept says, edit its body on your branch in the same diff as the code; never touch its Changes section (the PM writes that line at merge). Your done report says, per concept, on a line of its own: \"- knowledge/<slug>.md: updated: <what and why>\" (\"updated (design intent): …\" when it changes what the game does, not how), or \"- knowledge/<slug>.md: unchanged: <why>\". playbook/MEMBER.md, Concepts.";
  return { text: `${HEADING}\n\n${rule}\n\n${parts.join("\n\n")}`, problems: [] };
}

/** A report's line for concept `file`: { status: "updated" | "unchanged" | "proposed", intent, words } or null. */
export function reportLine(report, file) {
  const esc = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*)?\`?@?${esc}\`?(?:\\*\\*)?[ \\t]*(?::|—|–| - )[ \\t]*(updated|unchanged|proposed)\\b[ \\t]*(\\(design intent\\))?[ \\t]*(?::|—|–| - )?[ \\t]*(.*)$`, "im").exec(String(report ?? ""));
  if (!m) return null;
  return { status: m[1].toLowerCase(), intent: !!m[2], words: m[3].trim() };
}

/** Card `card`'s brief text (<tasks>/<card>-*.md, the first) and its report (<tasks>/reports/<card>.md); "" for none. */
export function cardFiles(tasks, card) {
  const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  let briefs = [];
  try { briefs = fs.readdirSync(tasks).filter(f => f.startsWith(card + "-") && f.endsWith(".md")).sort(); } catch {}
  return { brief: briefs.length ? read(path.join(tasks, briefs[0])) : "", report: read(path.join(tasks, "reports", `${card}.md`)) };
}

/** Whether a concept's Changes lines differ between two texts (a branch that wrote its own). */
const changesEdited = (was, now) => changesOf(was).join("\n") !== changesOf(now).join("\n");

/** The hunks between two texts, "" when they are the same, null when git can't tell them apart. */
function hunks(a, b) {
  if (a === b) return "";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-look-"));
  try {
    fs.writeFileSync(path.join(tmp, "a"), a); fs.writeFileSync(path.join(tmp, "b"), b);
    const r = spawnSync("git", ["diff", "--no-index", "--text", "--no-color", "--no-ext-diff", "--no-textconv", "--", "a", "b"], { cwd: tmp, encoding: "utf8", maxBuffer: 64 << 20 });
    return r.status === 1 && /^@@ /m.test(r.stdout) ? r.stdout.slice(r.stdout.search(/^@@ /m)) : null;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** One file's `diff` as its words changed from text `was` to `now`: each side's header (core/okf.mjs splitHeader) is left
 *  out before they are compared, so a line that crosses between the two shows as added or taken out. When either header
 *  can't be read as one, words may be in it, so its own changed lines come too, after the others (a look is cut at DIFF_MAX). Only the header changed: the file's own
 *  lines are left, and no hunk. The whole diff, header and all, when a text couldn't be read (null) or the two can't be
 *  told apart. */
export function underHeader(diff, was, now) {
  const at = diff.search(/^@@ /m);
  if (at < 0 || was === null || now === null) return diff;
  const [a, b] = [was, now].map(t => { const { header, body } = splitHeader(t); return { header: header ?? "", body: header === null ? body : body.replace(/^(?:\r?\n)+/, "") }; });
  const odd = [a, b].some(({ header }) => header && (/^##/m.test(header) || readHeader(header).problems.length));
  const parts = [hunks(a.body, b.body), odd ? hunks(a.header, b.header) : ""];
  return parts.includes(null) ? diff : diff.slice(0, at) + parts.join("");
}

/** `file`'s text at `ref`: "" when it isn't there, null when git can't say. */
function textAt(cwd, ref, file) {
  const entry = tryGit(cwd, "ls-tree", "-z", ref, "--", file);
  return entry === null ? null : entry ? tryGit(cwd, "cat-file", "blob", entry.split("\t")[0].split(" ")[2]) : "";
}

/**
 * The look's concepts (step 3): for each of `codes` whose brief names any (the same cards the merge writes for; a
 * concept named twice shown once, for its first card), each concept as
 * { file, status, intent?, words, diff?, whole?, changesEdited? }. `whole`: underHeader has seen to the header, so the
 * board leaves none of the diff's lines out as one. status: "updated" (the branch changes the file; words from
 * the report, or "" when it has no line), "unchanged" (the report's why, or "no report line" when it has none),
 * "proposed" (a private concept: the report's words), "not updated" (the report says updated, the branch doesn't
 * change it, or git can't show the branch's change). [] when no card names one.
 */
export function lookConcepts(p, codes, branch, { base = "main" } = {}) {
  const seen = new Set();
  return [...new Set(codes)].flatMap(card => {
    const { brief, report } = cardFiles(p.tasks, card);
    const files = conceptsOf(brief).files.filter(f => !seen.has(f));
    files.forEach(f => seen.add(f));
    return files.map(file => {
      const said = reportLine(report, file);
      const { mode } = conceptPath(p, file);
      if (mode === "private") return { file, card, status: "proposed", intent: !!said?.intent, words: said ? said.words : "no report line", private: true };
      const at = (ref) => ref ? textAt(p.project, ref, file) : null;
      const raw = branch ? tryGit(p.project, "diff", "--text", "--no-color", "--no-ext-diff", "--no-textconv", `${base}...${branch}`, "--", file) : "";
      if (raw === null) return { file, card, status: "not updated", intent: !!said?.intent, words: `git can't show what ${branch} changes in it` };
      const diff = raw ? underHeader(raw, at(tryGit(p.project, "merge-base", base, branch)?.trim()), at(branch)) : "";
      if (!diff.trim()) {
        if (said?.status === "updated") return { file, card, status: "not updated", words: `the report says updated (${said.words}), but ${branch} doesn't change it` };
        return { file, card, status: "unchanged", words: said?.status === "unchanged" ? said.words : "no report line" };
      }
      const was = at(base) ?? "", now = at(branch) ?? "";
      const out = { file, card, status: "updated", intent: !!said?.intent, words: said?.status === "updated" ? said.words : "", diff: diff.length > DIFF_MAX ? diff.slice(0, DIFF_MAX) + "\n… (cut: the whole diff is git diff main..." + branch + " -- " + file + ")" : diff, whole: true };
      if (changesEdited(was, now)) out.changesEdited = true;
      return out;
    });
  });
}

/** `text` with `line` added as the last item of its Changes section (one made at the end when it has none); a header is
 *  never read as part of it. */
export function appendChange(text, line) {
  const all = String(text ?? "").replace(/\n*$/, "\n"), t = splitHeader(all).body, top = all.slice(0, all.length - t.length);
  const at = t.search(/^##[ \t]+changes[ \t]*$/im);
  if (at < 0) return `${all}\n## Changes\n\n${line}\n`;
  const start = t.indexOf("\n", at) + 1;
  const next = t.slice(start).search(/^##[ \t]/m);
  const end = next < 0 ? t.length : start + next;
  const section = t.slice(start, end).replace(/\s*$/, "");
  return `${top}${t.slice(0, start)}${section ? `${section}\n` : "\n"}${line}\n${next < 0 ? "" : "\n" + t.slice(end)}`;
}

/** One Changes line: `- <date> · <card> · <what changed and why>`. */
export const changeLine = (date, card, words) => `- ${date} · ${card} · ${String(words).replace(/\s+/g, " ").trim()}`;

/**
 * The merge's step (4): run right after `git merge` made HEAD the merge commit in the main checkout `p.project`. For
 * each of `codes`' briefs' concepts the merge changed (HEAD^1..HEAD), the report's "updated" words go on as a Changes
 * line, and the merge commit is amended to carry them. Returns the lines to print (none when no card names a concept).
 * Never throws: a concept it can't write is named for the PM, and so is one whose words name a private project (in a
 * project with publicRepo: the name check the branch passed never saw them).
 */
// `at`: the card's merge commit; a landing-queue landing (T517) passes the commit the queue tested, which is never amended
export function mergeChanges(p, codes, { date = new Date().toISOString().slice(0, 10), machine = MACHINE, at: mergeAt = "HEAD" } = {}) {
  const out = [], wrote = [];
  // a project with a public copy: the report's words go onto main, so another project's name in them stays off (T505)
  const leak = p.config?.publicRepo ? namesRegex(machineNames(machine).filter(n => n !== String(p.name ?? p.config?.name ?? "").toLowerCase())) : null;
  for (const card of [...new Set(codes)]) {
    const { brief, report } = cardFiles(p.tasks, card);
    const { files } = conceptsOf(brief);
    for (const file of files) {
      const said = reportLine(report, file);
      const { mode, at } = conceptPath(p, file);
      if (mode === "private") {
        out.push(said?.status === "proposed" || said?.status === "updated"
          ? `concepts: ${file} is private (${at}): apply ${card}'s proposed change by hand and add its Changes line: ${changeLine(date, card, said.words)}`
          : `concepts: ${file} is private: ${card}'s report says ${said ? `unchanged (${said.words})` : "nothing about it"}; no line`);
        continue;
      }
      const changed = (tryGit(p.project, "diff", "--name-only", `${mergeAt}^1`, mergeAt, "--", file) ?? "").trim();
      if (!changed) { out.push(`concepts: ${file} unchanged by ${card}${said?.status === "unchanged" ? ` (${said.words})` : ""}; no line`); continue; }
      const was = tryGit(p.project, "show", `${mergeAt}^1:${file}`) ?? "";
      let text;
      try { text = fs.readFileSync(at, "utf8"); } catch { out.push(`concepts: ${file} changed but can't be read at ${at}; add its Changes line by hand`); continue; }
      // the branch's side (HEAD^2), not the merged file: a retry after this step amended the merge sees its own line
      if (changesEdited(was, tryGit(p.project, "show", `${mergeAt}^2:${file}`) ?? was)) out.push(`concepts: warning: ${card}'s branch edited ${file}'s Changes section itself (the PM writes those lines): check it`);
      const words = said?.status === "updated" ? said.words : "";
      if (!words) { out.push(`concepts: ${file} changed, but ${card}'s report has no "updated: <what>" line for it: add its Changes line by hand (${changeLine(date, card, "<what changed and why>")})`); continue; }
      const line = changeLine(date, card, words);
      if (leak?.test(line)) { out.push(`concepts: ${card}'s words for ${file} name a private project; add its Changes line by hand, in other words`); continue; }
      // the card's line already there, whatever its date (a merge retried another day): written once
      const tail = line.slice(line.indexOf(" · "));
      if (changesOf(text).some(l => l.replace(/\s+/g, " ").trim().endsWith(tail))) { out.push(`concepts: ${file} has its line already`); continue; }
      fs.writeFileSync(at, appendChange(text, line));
      wrote.push(file);
      out.push(`concepts: ${file}: ${line.slice(2)}`);
    }
  }
  if (wrote.length) {
    try {
      execFileSync("git", ["-C", p.project, "add", "--", ...wrote], { stdio: "ignore" });
      // amend only a merge commit no remote has yet; once pushed, the lines go in a commit of their own
      const pushed = !!(tryGit(p.project, "branch", "-r", "--contains", "HEAD") ?? "").trim();
      const landed = mergeAt !== "HEAD";
      const amend = !landed && !pushed && !!tryGit(p.project, "rev-parse", "-q", "--verify", "HEAD^2");
      const msg = `Concept Changes: ${[...new Set(codes)].join(", ")} (${wrote.join(", ")})`;
      execFileSync("git", ["-C", p.project, "commit", "-q", ...(amend ? ["--amend", "--no-edit"] : ["-m", msg]), "--no-verify", "--", ...wrote], { stdio: ["ignore", "ignore", "pipe"] });
      if (landed) out.push(`concepts: the queue tested the landed merge, so the line${wrote.length > 1 ? "s" : ""} went in a commit of ${wrote.length > 1 ? "their" : "its"} own on main`);
      else if (!amend) out.push(`concepts: ${pushed ? "the merge is pushed already" : "HEAD isn't a merge commit"}, so the line${wrote.length > 1 ? "s" : ""} went in a commit of ${wrote.length > 1 ? "their" : "its"} own on main: push it`);
    } catch (e) {
      out.push(`concepts: warning: the Changes line${wrote.length > 1 ? "s" : ""} couldn't be folded into the merge commit (${String(e.stderr || e.message).trim().split("\n").pop()}): commit ${wrote.join(", ")} on main`);
    }
  }
  return out;
}

function main(argv) {
  const [cmd, project, tree] = argv;
  if (cmd !== "brief" || !project) { console.error("usage: node core/concepts.mjs brief <project> [<worktree>] < <brief>"); return 2; }
  return import("./paths.mjs").then(({ projectPaths }) => {
    const p = projectPaths(project);
    const { text, problems } = briefBlock(p, fs.readFileSync(0, "utf8"), tree || project);
    if (problems.length) { console.error(`its Concepts: line: ${problems.join("; ")}`); return 1; }
    if (text) console.log(text);
    return 0;
  });
}

if (isMain(import.meta.url)) Promise.resolve(main(process.argv.slice(2))).then(c => { process.exitCode = c; });
