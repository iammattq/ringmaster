#!/usr/bin/env node
// A project's knowledge base (T508, T506's design: private/specs/T506-ideas.md, "Knowledge base"): concepts, the
// designer's view of the game in plain words, one markdown file each under a `knowledge/` folder.
//
//   ringmaster concept save <project> <slug>     the PM's half of a Save from a Brainstorm's concept draft
//
// Where (`knowledgeOf`): the project config's `knowledge`, "public" (<repo>/knowledge/, travels with the code) or
// "private" (<dataDir>/knowledge/, never published). Unset: private when the project has `publicRepo` (its releases
// publish the whole tracked tree, core/publish.mjs), else public. Private is refused when the data folder is itself in
// the published tree (tracked in a repo that has `publicRepo`), naming the fix.
//
// The draft (questions.mjs addSummary, the Brainstorm's own session writes it) has this shape, and Save checks it
// (`conceptProblems`): frontmatter with `type` only (mechanic, study or tool), `# Title`, then `## What it is`, `## Why`,
// `## Still open`, `## Changes` with one line `<date> · <Q id> · created from the Brainstorm`. The first concept,
// private/knowledge/ideas.md, is the model.
//
// Save (the board's `concept-save`) keeps the edited text in <data>/concepts.json under the draft's id ({ slug, text,
// question, at }) and rings the PM; `concept save` takes the newest unsaved entry for that slug and writes it:
//   private  <data>/knowledge/<slug>.md, committed where the data folder's files are (its own repo, as the PM's notes
//            are; or the project's main through `ringmaster commit`, as briefs are, when the data folder is in it); no
//            branch, no merge
//   public   <repo>/knowledge/<slug>.md on branch knowledge/<slug>, committed without touching any checkout, then
//            merged by the project's normal path with Save as the designer's go (no merge ask): with a dev repo
//            (devRemote) `ringmaster pr open`, then `ringmaster merge knowledge/<slug>` once its checks pass (waited for
//            a few minutes; else the line says what to run); with none, the merge straight away. D-T508save: a branch
//            with a Save waiting at its head (`saveAt`) and a diff of that one plain file only (`conceptOnly`) skips
//            the landing queue's whole suite (core/merge.mjs merges it at once); the PR and its
//            private-name scan still run. Any other branch, even one changing a knowledge file alone, is ordinary.
//            The merge marks the Save saved; `concept save` after a merge run by hand finds it merged and makes no
//            second commit
// A second save of a slug updates the file: the new text, with the old Changes lines kept above its own (its "created"
// read as "updated"). The entry gets `saved: { at, rel, file, commit?, branch? }` (or `error`), which the thread shows.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { MACHINE_FILE, projectPaths } from "./paths.mjs";

export const TYPES = ["mechanic", "study", "tool"];
export const SECTIONS = ["What it is", "Why", "Still open", "Changes"];
/** A slug: a file name with no path in it. */
export const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A concept's file in a project's repo (public), and its branch. */
export const CONCEPT_FILE = /^knowledge\/[a-z0-9][a-z0-9-]{0,63}\.md$/;
export const CONCEPT_BRANCH = /^knowledge\/([a-z0-9][a-z0-9-]{0,63})$/;
/** The longest a concept may be when saved, in characters: the draft is asked for ~1.5k tokens (~6,000 characters);
 *  this leaves room for the designer's edits. */
export const CONCEPT_MAX = 12_000;

/** <data>/concepts.json: the saves, by draft id (the Summarize turn's question id). Written by the board on Save and
 *  by `concept save` after it, never at once (the PM acts on the bell). */
export const savesFile = (p) => path.join(p.data, "concepts.json");
export const readSaves = (p) => { const s = readJson(savesFile(p), {}); return s && typeof s === "object" && !Array.isArray(s) ? s : {}; };

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
const real = (d) => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };

/**
 * D-T508save: the one concept file a diff changes, or "" when it changes anything else. `raw` is `git diff --raw
 * --no-renames` output: exactly one line, knowledge/<slug>.md added or changed (not deleted) as a plain file (mode
 * 100644: not a symlink, which would serve its target, nor an executable or a submodule).
 */
export function conceptOnly(raw) {
  const lines = String(raw ?? "").split("\n").filter(Boolean);
  if (lines.length !== 1) return "";
  const m = /^:\d{6} (\d{6}) [0-9a-f]+(?:\.\.\.)? [0-9a-f]+(?:\.\.\.)? ([AM])\t(.+)$/.exec(lines[0]);
  return m && m[1] === "100644" && CONCEPT_FILE.test(m[3]) ? m[3] : "";
}
/** conceptOnly on repo `root`'s diff over `range` (`main...<sha>` for a branch against main: from their merge base). */
export const conceptDiff = (root, range) => conceptOnly(tryGit(root, "diff", "--raw", "--no-renames", range) ?? "");

/**
 * The Save waiting on concept branch `branch` at exactly `sha`: [draft id, entry] from <data>/concepts.json, or null.
 * The gate's go (D-T508save): pr.mjs skips the suite and merge.mjs merges only for this.
 */
export function saveAt(data, branch, sha) {
  if (!CONCEPT_BRANCH.test(String(branch ?? "")) || !sha) return null;
  const slug = CONCEPT_BRANCH.exec(branch)[1];
  return Object.entries(readSaves({ data })).find(([, s]) => s?.slug === slug && !s.saved && s.branch?.name === branch && s.branch?.commit === sha) ?? null;
}
/** Records draft `id`'s concept as saved (the merge of its branch, or `concept save`). */
export function markSaved(data, id, saved) {
  const all = readSaves({ data });
  if (!all[id]) return;
  const { error, ...rest } = all[id];
  writeJson(savesFile({ data }), { ...all, [id]: { ...rest, saved } });
}

/** Whether the data folder's files are in the project's published tree: the project has `publicRepo`, and the data
 *  folder is tracked in the project's own repo (not its own repo, not git-ignored). */
export function dataPublished(p) {
  if (!p.config?.publicRepo) return false;
  const top = tryGit(p.data, "rev-parse", "--show-toplevel");
  if (!top || real(top) !== real(p.project)) return false;
  return tryGit(p.project, "check-ignore", "-q", path.relative(p.project, p.data) || ".") === null;
}

/** Where project `p` keeps its concepts: { mode: "public" | "private", dir, error }. */
export function knowledgeOf(p) {
  const v = p.config?.knowledge;
  if (v !== undefined && v !== "public" && v !== "private") return { mode: "", dir: "", error: `the project config's knowledge is ${JSON.stringify(v)}: "public" or "private", or leave it out` };
  const mode = v ?? (p.config?.publicRepo ? "private" : "public");
  if (mode === "public") return { mode, dir: path.join(p.project, "knowledge"), error: "" };
  if (dataPublished(p)) return { mode, dir: path.join(p.data, "knowledge"), error: `"knowledge": "private" would publish its concepts: ${p.data} is tracked in ${p.project}, whose releases publish the whole tracked tree (publicRepo). Set "knowledge": "public", or make the data folder its own repo or git-ignore it` };
  return { mode, dir: path.join(p.data, "knowledge"), error: "" };
}

/** The frontmatter block and the body after it: { fields: [[key, value]], body } (none: fields empty, body the text). */
export function frontmatter(text) {
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(String(text ?? ""));
  if (!m) return { fields: [], body: String(text ?? "") };
  const fields = m[1].split("\n").map(l => /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], x[2].trim()]);
  return { fields, body: String(text).slice(m[0].length) };
}
/** The concept's title: its first `# ` line. */
export const titleOf = (text) => /^#[ \t]+(.+?)\s*$/m.exec(frontmatter(text).body)?.[1] ?? "";
/** A slug from a title: lower case, words joined by hyphens, at most 6 words and 64 characters. */
export function slugOf(title) {
  const words = String(title ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  return words.slice(0, 6).join("-").slice(0, 64).replace(/-+$/, "");
}

/** The `## <name>` sections of a body, in order: [{ name, lines }]. */
function sections(body) {
  const out = [];
  for (const line of String(body).split("\n")) {
    const h = /^##[ \t]+(.+?)\s*$/.exec(line);
    if (h) out.push({ name: h[1], lines: [] });
    else if (out.length) out.at(-1).lines.push(line);
  }
  return out;
}

/**
 * A model's reply as a draft: a code fence around it and any lines before its frontmatter (or its title, with none)
 * taken off; the frontmatter cut to `type` alone, `type` set to `fallback` when it isn't one of TYPES.
 */
export function draftOf(reply, fallback = "mechanic") {
  let t = String(reply ?? "").replace(/\r/g, "").trim();
  const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(t);
  if (fence) t = fence[1].trim();
  const start = t.search(/^---[ \t]*$/m), title = t.search(/^#[ \t]/m);
  const from = start >= 0 && (title < 0 || start < title) ? start : title;
  if (from > 0) t = t.slice(from);
  const { fields, body } = frontmatter(t);
  const type = fields.find(([k]) => k === "type")?.[1].toLowerCase();
  return `---\ntype: ${TYPES.includes(type) ? type : fallback}\n---\n\n${body.trim()}\n`;
}

/** What's wrong with a concept's shape, as plain lines (none: it's fine). */
export function conceptProblems(text) {
  const t = String(text ?? ""), out = [];
  if (t.length > CONCEPT_MAX) out.push(`it is ${t.length.toLocaleString("en-CA")} characters; the most is ${CONCEPT_MAX.toLocaleString("en-CA")}`);
  const { fields, body } = frontmatter(t);
  const type = fields.find(([k]) => k === "type")?.[1];
  if (!type) out.push(`its frontmatter needs a type (${TYPES.join(", ")})`);
  else if (!TYPES.includes(type)) out.push(`type ${type} isn't one of ${TYPES.join(", ")}`);
  const extra = fields.map(([k]) => k).filter(k => k !== "type");
  if (extra.length) out.push(`its frontmatter has only type for now (not ${extra.join(", ")})`);
  if (!titleOf(t)) out.push("it needs a # Title");
  const have = sections(body).map(s => s.name.toLowerCase());
  const missing = SECTIONS.filter(s => !have.includes(s.toLowerCase()));
  if (missing.length) out.push(`it needs the section${missing.length > 1 ? "s" : ""} ${missing.map(s => `## ${s}`).join(", ")}`);
  return out;
}

/** The Changes lines of a concept (its list items, a wrapped line joined to the item it continues). */
export function changesOf(text) {
  const s = sections(frontmatter(text).body).find(x => x.name.toLowerCase() === "changes");
  if (!s) return [];
  const items = [];
  for (const l of s.lines) {
    if (/^\s*[-*][ \t]+/.test(l)) items.push(l.trim());
    else if (l.trim() && items.length) items[items.length - 1] += " " + l.trim();
    else if (l.trim()) items.push(`- ${l.trim()}`);
  }
  return items;
}

/** A save over an existing concept: the new text, its Changes section the old lines then its own new ones ("created
 *  from" read as "updated from", since the concept was there). */
export function withChanges(old, text) {
  if (!old) return text;
  const was = changesOf(old), norm = (l) => l.replace(/\s+/g, " ").trim();
  const fresh = changesOf(text).map(l => l.replace(/\bcreated from\b/, "updated from")).filter(l => !was.some(w => norm(w) === norm(l)));
  const lines = [...was, ...fresh];
  const t = String(text).replace(/\n*$/, "\n");
  const at = t.search(/^##[ \t]+changes[ \t]*$/im);
  const head = at < 0 ? t.trimEnd() + "\n\n" : t.slice(0, at);
  const rest = at < 0 ? "" : t.slice(at).replace(/^.*\n/, "");
  const after = rest.search(/^##[ \t]/m);
  return `${head}## Changes\n\n${lines.join("\n")}\n${after < 0 ? "" : "\n" + rest.slice(after)}`;
}

/** The commit trailer line, when the project has one. */
const trailer = (p) => (p.config?.commitTrailer ? `\n\n${p.config.commitTrailer}` : "");

/** Commits `file` (in the data folder) where the data folder's files are kept: its own repo (as the PM's notes are), or
 *  the project's main through `ringmaster commit` (as briefs are). Returns the commit, or "" with nothing to commit; a
 *  file the project's repo ignores is never committed (pm-commit.sh's update-index would add it all the same, and it
 *  would be pushed and released). */
function commitPrivate(p, file, msg, deps) {
  const top = tryGit(p.data, "rev-parse", "--show-toplevel");
  if (!top) return "";
  if (real(top) === real(p.project)) {
    if (spawnSync("git", ["-C", p.project, "check-ignore", "-q", "--", path.relative(p.project, file)]).status === 0) return "";
    const r = (deps.spawn ?? spawnSync)(path.join(path.dirname(fileURLToPath(import.meta.url)), "pm-commit.sh"), [msg, path.relative(p.project, file)],
      { cwd: p.project, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: p.project } });
    if (r.status !== 0) throw new Error(`ringmaster commit failed: ${String(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
    return String(r.stdout).trim().split(" ")[0] ?? "";
  }
  const rel = path.relative(top, file);
  git(top, "add", "--", rel);
  if (tryGit(top, "diff", "--cached", "--quiet", "--", rel) !== null) return "";
  execFileSync("git", ["-C", top, "commit", "-q", "-m", msg + trailer(p), "--", rel], { stdio: ["ignore", "ignore", "pipe"] });
  return git(top, "rev-parse", "--short", "HEAD");
}

/** Commits `text` as knowledge/<slug>.md on branch knowledge/<slug> (from main, or the branch where it is already),
 *  without touching a checkout or the index (as pm-commit.sh does). Returns { commit, branch, old: the file's text on
 *  main before }. */
function commitBranch(p, slug, textFor, msg) {
  const branch = `knowledge/${slug}`, rel = `knowledge/${slug}.md`;
  // the branch, while it has work main hasn't; else main (a merged branch starts again from main)
  const had = tryGit(p.project, "rev-parse", "--verify", "-q", `refs/heads/${branch}`);
  const main = git(p.project, "rev-parse", "main");
  const base = had && spawnSync("git", ["-C", p.project, "merge-base", "--is-ancestor", had, main]).status !== 0 ? had : main;
  const old = tryGit(p.project, "show", `main:${rel}`) ?? "";
  const text = textFor(old);
  const index = path.join(os.tmpdir(), `concept-index-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const run = (args, input) => execFileSync("git", ["-C", p.project, ...args], { encoding: "utf8", env, ...(input !== undefined ? { input } : {}) }).trim();
  try {
    run(["read-tree", base]);
    const blob = run(["hash-object", "-w", "--stdin"], text);
    run(["update-index", "--add", "--cacheinfo", `100644,${blob},${rel}`]);
    const tree = run(["write-tree"]);
    if (tree === git(p.project, "rev-parse", `${base}^{tree}`)) return { commit: "", sha: base === main ? "" : base, branch, text };
    const c = run(["commit-tree", tree, "-p", base], msg + trailer(p));
    git(p.project, "update-ref", `refs/heads/${branch}`, c);
    return { commit: c.slice(0, 8), sha: c, branch, text };
  } finally { fs.rmSync(index, { force: true }); }
}

/**
 * `concept save`: the newest unsaved entry for `slug` in concepts.json, written where the project keeps its concepts
 * (knowledgeOf) and recorded as saved. Returns { line } (what it did, one line) or throws with why not.
 */
export function saveConcept(p, slug, deps = {}) {
  const now = deps.now ?? (() => new Date().toISOString());
  if (!SLUG.test(slug)) throw new Error(`${JSON.stringify(slug)} isn't a slug (lower-case letters, digits and hyphens)`);
  const saves = readSaves(p);
  const [id, entry] = Object.entries(saves).filter(([, s]) => s?.slug === slug && !s.saved).sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))[0] ?? [];
  if (!entry) {
    const done = Object.values(saves).filter(s => s?.slug === slug && s.saved).sort((a, b) => Date.parse(b.saved.at) - Date.parse(a.saved.at))[0];
    if (done) return { line: `saved already: ${done.saved.rel}${done.saved.commit ? ` at ${done.saved.commit}` : ""} (${done.question ?? "a Brainstorm"})` };
    throw new Error(`no concept waiting to be saved as ${slug} (concepts.json)`);
  }
  const mark = (fields) => writeJson(savesFile(p), { ...readSaves(p), [id]: { ...readSaves(p)[id], ...fields } });
  const fail = (why) => { mark({ error: why }); throw new Error(why); };
  const where = knowledgeOf(p);
  if (where.error) fail(where.error);
  const problems = conceptProblems(entry.text);
  if (problems.length) fail(`the concept isn't in shape: ${problems.join("; ")}`);
  const rel = `knowledge/${slug}.md`, msg = `Concept ${slug}: saved from ${entry.question ?? "a Brainstorm"}`;
  if (where.mode === "private") {
    const file = path.join(where.dir, `${slug}.md`);
    if (linkedDir(where.dir)) fail(`${where.dir} isn't a plain folder (a link or a file): move it away, then save again`);
    if (notPlain(file)) fail(`${file} isn't a plain file (a link or a folder): move it away, then save again`);
    let old = "";
    try { old = fs.readFileSync(file, "utf8"); } catch {}
    fs.mkdirSync(where.dir, { recursive: true });
    fs.writeFileSync(file, withChanges(old, entry.text));
    let commit = "";
    try { commit = commitPrivate(p, file, msg, deps); } catch (e) { fail(e.message); }
    mark({ saved: { at: now(), rel, file, ...(commit ? { commit } : {}) }, error: undefined });
    return { line: `saved: ${file}${old ? " (updated)" : ""}${commit ? `, commit ${commit}` : ""}` };
  }
  // public: its branch merged already (the merge left to the PM, run since; the merge marks it, this is the fallback):
  // saved, with no second commit
  const was = entry.branch?.commit;
  if (was && tryGit(p.project, "merge-base", "--is-ancestor", was, "main") !== null) {
    mark({ saved: { at: now(), rel, file: path.join(p.project, rel), commit: git(p.project, "rev-parse", "--short=10", "main") }, error: undefined });
    return { line: `saved: ${entry.branch.name} at ${was.slice(0, 10)} is merged into main already; marked saved` };
  }
  // public: on its branch, then merged by the project's normal path; Save is the go (the entry, at this head)
  const r = commitBranch(p, slug, (old) => withChanges(old, entry.text), msg);
  if (!r.sha) { mark({ saved: { at: now(), rel, file: path.join(p.project, rel) }, error: undefined }); return { line: `saved: ${rel} is already this text on main` }; }
  mark({ branch: { at: now(), name: r.branch, commit: r.sha }, error: undefined });
  const out = [`branch: ${r.branch} at ${r.sha.slice(0, 10)}: ${rel}`];
  const tool = (name, args) => (deps.tool ?? runTool)(p, name, args);
  if (p.config?.devRemote) {
    const o = tool("pr", ["open", r.branch]);
    if (o.status !== 0) fail(`ringmaster pr open ${r.branch} failed: ${lastLine(o)}`);
    out.push(...o.out.split("\n").filter(Boolean));
  }
  // the merge, retried while the PR's checks are still to pass (the scan runs on GitHub)
  const until = Date.now() + (deps.waitMs ?? (Number(process.env.RINGMASTER_CONCEPT_WAIT_MS) >= 0 && process.env.RINGMASTER_CONCEPT_WAIT_MS ? Number(process.env.RINGMASTER_CONCEPT_WAIT_MS) : MERGE_WAIT_MS));
  for (;;) {
    const m = tool("merge", [r.branch]);
    if (m.status === 0) {
      out.push(...m.out.split("\n").filter(Boolean));
      // the merge marked it saved (merge.mjs concept); recorded here as well, with the same main
      mark({ saved: { at: now(), rel, file: path.join(p.project, rel), commit: git(p.project, "rev-parse", "--short=10", "main") }, error: undefined });
      return { line: out.join("\n") };
    }
    if (!/checks still to pass/.test(m.out) || Date.now() >= until) {
      if (/checks still to pass/.test(m.out)) return { line: [...out, `merge: ${lastLine(m)}; run ringmaster merge ${r.branch} once they pass: the merge marks it saved`].join("\n") };
      fail(`ringmaster merge ${r.branch} stopped: ${lastLine(m)}`);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, deps.pollMs ?? 20_000);
  }
}

/** How long `concept save` waits for a concept PR's checks (its private-data scan) before leaving the merge to the PM
 *  (RINGMASTER_CONCEPT_WAIT_MS sets it, for tests). */
const MERGE_WAIT_MS = 5 * 60_000;
const lastLine = (r) => r.out.trim().split("\n").pop() ?? "";
/** `ringmaster <name> <args>` (core/<name>.mjs) on project `p`: { status, out } (stdout and stderr together). */
function runTool(p, name, args) {
  const r = spawnSync("node", [path.join(path.dirname(fileURLToPath(import.meta.url)), `${name}.mjs`), ...args], { encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: p.project }, cwd: p.project });
  return { status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** Whether `file` exists as anything but a plain file (a symlink, a folder): absent is fine. */
const notPlain = (file) => { try { return !fs.lstatSync(file).isFile(); } catch { return false; } };

/** Whether the knowledge folder `dir` is itself a link (or not a folder): absent is fine. */
const linkedDir = (dir) => { try { return !fs.lstatSync(dir).isDirectory(); } catch { return false; } };

/** The file a saved concept opens from (the board's /api/knowledge): <knowledge dir>/<slug>.md, or "" (a bad slug, no
 *  file, or not a plain file inside the knowledge folder; a linked file or a linked knowledge folder is never followed). */
export function conceptFile(p, slug) {
  if (!SLUG.test(String(slug ?? ""))) return "";
  const { dir, error } = knowledgeOf(p);
  if (error && !dir) return "";
  const f = path.join(dir, `${slug}.md`);
  try {
    if (linkedDir(dir) || !fs.lstatSync(f).isFile()) return "";
    // inside <project or data>/knowledge itself, not wherever a linked folder points
    return path.dirname(fs.realpathSync(f)) === path.join(fs.realpathSync(path.dirname(dir)), path.basename(dir)) ? f : "";
  } catch { return ""; }
}

/** Project `name`'s paths, from the machine's registered projects. */
function projectNamed(name) {
  const roots = readJson(MACHINE_FILE, {}).projects ?? [];
  return roots.map(r => projectPaths(r)).find(p => p.name === name) ?? null;
}

function main(argv) {
  const [cmd, name, slug] = argv;
  if (cmd !== "save" || !name || !slug) { console.error("usage: ringmaster concept save <project> <slug>"); return 2; }
  const p = projectNamed(name);
  if (!p) { console.error(`concept: no registered project ${name}`); return 2; }
  try { console.log(saveConcept(p, slug).line); return 0; }
  catch (e) { console.error(`concept: ${e.message}`); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
