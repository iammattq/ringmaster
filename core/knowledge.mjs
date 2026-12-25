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
// (`conceptProblems`): a header with a `type` (mechanic, study or tool), `# Title`, then `## What it is`, `## Why`,
// `## Still open`, `## Changes` with one line `<date> · <Q id> · created from the Brainstorm`. The first concept,
// private/knowledge/ideas.md, is the model. Saving adds the header's `title`, from the `# Title`; any other key is kept.
//
// The folder is an OKF bundle (T939, core/okf.mjs): `index.md` and `log.md` are its contents and its history, never a
// concept, so neither is a slug. `ringmaster init` and the first private save write its top index.md (`rootFile`); a
// public save can't, as its branch may change the concept's file alone.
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
//
// Release notes (T536): knowledge/releases/<version>.md and knowledge/releases/index.md, written by `ringmaster release
// tagged` and `release notes` (core/release.mjs builds the text, core/release-notes.mjs; `saveNotes` here places it).
// The `releases/` folder holds only those: a concept's slug has no path, so no Save writes there, and CONCEPT_FILE
// (the concept-only merge) never matches a file in it.
//   private  <data>/knowledge/releases/, committed as a private concept is
//   public   D-T536pub (the designer, 2026-12-06): Release is the go for its notes page, as Save is for a concept. The
//            files go on branch release-notes/<version> (release-notes/backfill for the old ones), committed without
//            touching any checkout, recorded in <data>/release-notes.json at that head (`notesAt`), then `ringmaster pr
//            open` where there's a dev repo and `ringmaster merge release-notes/<…>`: no suite before or after, no merge
//            ask. Only for a branch whose whole diff is notes files of the versions its record names (`notesDiff`):
//            anything else on it is refused.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isReserved, readHeader, rootIndex, splitHeader, withFields } from "./okf.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { MACHINE_FILE, projectPaths } from "./paths.mjs";

export const TYPES = ["mechanic", "study", "tool"];
export const SECTIONS = ["What it is", "Why", "Still open", "Changes"];
/** A slug: a file name with no path in it, and not one OKF reserves (index, log). */
export const SLUG = /^(?!(?:index|log)$)[a-z0-9][a-z0-9-]{0,63}$/;
/** A concept's file in a project's repo (public), and its branch. */
export const CONCEPT_FILE = /^knowledge\/(?!(?:index|log)\.md$)[a-z0-9][a-z0-9-]{0,63}\.md$/;
export const CONCEPT_BRANCH = /^knowledge\/((?!(?:index|log)$)[a-z0-9][a-z0-9-]{0,63})$/;
/** A release's notes (T536): the slug the board serves ("releases/v0.38.0", "releases/index"), the file in a public
 *  project's repo, and the branch a public project's notes merge from (D-T536pub). */
export const NOTES_SLUG = /^releases\/(index|v\d+\.\d+\.\d+)$/;
export const NOTES_FILE = /^knowledge\/releases\/(index|v\d+\.\d+\.\d+)\.md$/;
export const NOTES_BRANCH = /^release-notes\/(v\d+\.\d+\.\d+|backfill)$/;
/** The longest a concept may be when saved, in characters: the draft is asked for ~1.5k tokens (~6,000 characters);
 *  this leaves room for the designer's edits. */
export const CONCEPT_MAX = 12_000;

/** <data>/concepts.json: the saves, by draft id (the Summarize turn's question id). Written by the board on Save and
 *  by `concept save` after it, never at once (the PM acts on the bell). */
export const savesFile = (p) => path.join(p.data, "concepts.json");
export const readSaves = (p) => { const s = readJson(savesFile(p), {}); return s && typeof s === "object" && !Array.isArray(s) ? s : {}; };

// a cloned project's knowledge or data folder can be a repo of its own whose settings name commands (T996): never git in a
// bare one, and none of the commands a read could start (core/tree-git.mjs has the same flags and says what each is for)
const SAFE = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "safe.bareRepository=explicit"];
const plainRepo = (cwd) => { const bare = bareRepo(cwd); if (bare) throw new Error(`git not run in ${cwd}: ${bare} is a bare Git repo, and Git would run commands that repo's settings name`); return cwd; };
const git = (cwd, ...args) => execFileSync("git", ["-C", plainRepo(cwd), ...SAFE, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
/** `git` for a read in a folder that init or an add looks at before the project is agreed to: no hooks and no fetch either.
 *  null when it fails. */
const look = (cwd, ...args) => { try { return execFileSync("git", ["-C", plainRepo(cwd), ...SAFE, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" } }).trim(); } catch { return null; } };
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
const real = (d) => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };
/** The bare Git repo a git run in `data` would find, or "" (T975): one with no .git, whose HEAD and settings lie among the
 *  folder's own files, so a cloned project can carry one. Git runs commands those settings name. Looked for
 *  here, since git has a setting against them only from 2.38 on. */
export function bareRepo(data) {
  for (let at = real(data); ; at = path.dirname(at)) {
    // a plain file at `data` has nothing in it, and no git runs there
    const has = (f) => { try { return fs.lstatSync(path.join(at, f), { throwIfNoEntry: false }); } catch (e) { if (e.code === "ENOTDIR") return undefined; throw e; } };
    if (has(".git")?.isFile() || has(".git/HEAD")) return "";
    if (has("HEAD") && (has("objects") || has("commondir"))) return at;
    if (at === path.dirname(at)) return "";
  }
}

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
 * D-T536pub: the release notes files a diff changes (knowledge/releases/<version>.md, …/index.md), or [] when it
 * changes anything else: every line of `git diff --raw --no-renames` one of them, added or changed as a plain file.
 */
export function notesOnly(raw) {
  const lines = String(raw ?? "").split("\n").filter(Boolean);
  const files = lines.map(l => { const m = /^:\d{6} (\d{6}) [0-9a-f]+(?:\.\.\.)? [0-9a-f]+(?:\.\.\.)? ([AM])\t(.+)$/.exec(l); return m && m[1] === "100644" && NOTES_FILE.test(m[3]) ? m[3] : ""; });
  return files.length && files.every(Boolean) ? files : [];
}
/** <data>/release-notes.json: a public project's notes branches, { <branch>: { commit, versions, at, saved? } }. */
const notesRecords = (data) => { const r = readJson(path.join(data, "release-notes.json"), {}); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; };
/**
 * The notes waiting on branch `branch` at exactly `sha` (D-T536pub: the gate's go, as saveAt is a concept's): its
 * record from <data>/release-notes.json, or null. `release tagged` and `release notes` write it, for tagged versions only.
 */
export function notesAt(data, branch, sha) {
  if (!NOTES_BRANCH.test(String(branch ?? "")) || !sha) return null;
  const r = notesRecords(data)[branch];
  return r && !r.saved && r.commit === sha ? r : null;
}
/**
 * The files notes branch `branch` at `sha` brings onto main in repo `root`, when it is a release-notes merge
 * (D-T536pub): its record at this head, and a diff of notes files only, each the index or a version its record names.
 * [] otherwise.
 */
export function notesDiff(root, data, branch, sha) {
  const rec = notesAt(data, branch, sha);
  if (!rec) return [];
  const files = notesOnly(tryGit(root, "diff", "--raw", "--no-renames", `main...${sha}`) ?? "");
  const ok = new Set(["knowledge/releases/index.md", ...(rec.versions ?? []).map(v => `knowledge/releases/${v}.md`)]);
  return files.every(f => ok.has(f)) ? files : [];
}
/** Records notes branch `branch` as on main (its merge, or the save that found it merged). */
export function markNotesSaved(data, branch, saved) {
  const all = notesRecords(data);
  if (!all[branch]) return;
  writeJson(path.join(data, "release-notes.json"), { ...all, [branch]: { ...all[branch], saved } });
}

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
  const top = look(p.data, "rev-parse", "--show-toplevel");
  if (!top || real(top) !== real(p.project)) return false;
  return look(p.project, "check-ignore", "-q", path.relative(p.project, p.data) || ".") === null;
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

/** The OKF bundles of project `p`: [{ dir, parts }], `parts` what each holds ("concepts", "releases", "documents"). The
 *  documents are always in the data folder; a public project's concepts and release notes are a bundle of their own. */
export function bundlesOf(p) {
  const own = path.join(p.data, "knowledge"), { dir } = knowledgeOf(p);
  return !dir || dir === own ? [{ dir: own, parts: ["concepts", "releases", "documents"] }] : [{ dir, parts: ["concepts", "releases"] }, { dir: own, parts: ["documents"] }];
}
/** Whether git has an index.md for folder `dir` (which may be gone from disk) in the checkout's commit or on main, where a
 *  private save commits (commitPrivate); with `staged`, in git's index too. */
function indexInGit(dir, staged) {
  let at = dir;
  while (!fs.existsSync(at) && at !== path.dirname(at)) at = path.dirname(at);
  const rel = path.join(path.relative(at, dir), "index.md");
  // ls-tree, not cat-file: a partial clone may lack the file itself, and nothing is fetched here
  return ["HEAD", "refs/heads/main", "refs/remotes/origin/main"].some(ref => !!look(at, "ls-tree", ref, "--", rel))
    || (staged && !!look(at, "ls-files", "--", rel));
}
/** The top index.md that bundle `b` is missing, { file, text }; null when something is there already, git has one that is
 *  only gone from disk (a new one would replace its words), or the folder is a link (nothing is written through one) or in
 *  a bare Git repo (T996: no git runs there to ask). */
export function rootFile(b) {
  const file = path.join(b.dir, "index.md");
  if (linkedDir(b.dir) || bareRepo(b.dir)) return null;
  try { fs.lstatSync(file); return null; } catch (e) { return e.code === "ENOENT" && !indexInGit(b.dir, true) ? { file, text: rootIndex(b.parts) } : null; }
}
/** Whether git's index has no index.md for folder `dir`, or has the very file that is on disk there: committing the file
 *  takes nothing staged away (T951). No when git can't say. */
function stagedAsIs(dir) {
  const staged = look(dir, "ls-files", "-s", "--", "index.md");
  return staged === "" || (!!staged && staged === `100644 ${look(dir, "hash-object", "--no-filters", "index.md")} 0\tindex.md`);
}
/** rootFile for the private folder a save writes in, written: its path, for the save's commit, or [] for none. One that an
 *  earlier save wrote and couldn't commit goes with this one's, unless another one is staged. */
function addRoot(p, dir) {
  const b = bundlesOf(p).find(x => x.dir === dir), file = path.join(dir, "index.md"), root = rootFile(b);
  if (root) fs.writeFileSync(root.file, root.text, { flag: "wx" });
  else if (linkedDir(dir) || !fs.existsSync(file) || notPlain(file) || fs.readFileSync(file, "utf8") !== rootIndex(b.parts) || indexInGit(dir, false) || !stagedAsIs(dir)) return [];
  return [file];
}

/** The header's fields and the body after it: { fields: [[key, value]], body } (none: fields empty, body the text); a
 *  value that isn't text (a list, nothing) is "". */
export function frontmatter(text) {
  const { header, body } = splitHeader(text);
  return { fields: readHeader(header).fields.map(f => [f.key, f.value ?? ""]), body };
}
/** The concept's title: its first `# ` line. */
export const titleOf = (text) => /^#[ \t]+(.+?)\s*$/m.exec(frontmatter(text).body)?.[1] ?? "";
/** A slug from a title: lower case, words joined by hyphens, at most 6 words and 64 characters; "the-index" for a name
 *  OKF reserves. */
export function slugOf(title) {
  const words = String(title ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const slug = words.slice(0, 6).join("-").slice(0, 64).replace(/-+$/, "");
  return isReserved(slug) ? `the-${slug}` : slug;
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

/** What's wrong with a concept's shape, as plain lines (none: it's fine). Its header may have any other key (OKF), but
 *  has to be readable. The three types are ours, for what we save: OKF takes any. */
export function conceptProblems(text) {
  const t = String(text ?? ""), out = [];
  if (t.length > CONCEPT_MAX) out.push(`it is ${t.length.toLocaleString("en-CA")} characters; the most is ${CONCEPT_MAX.toLocaleString("en-CA")}`);
  const { fields, body } = frontmatter(t);
  out.push(...readHeader(splitHeader(t).header).problems.map(w => `its frontmatter can't be read: ${w}`));
  const type = fields.find(([k]) => k === "type")?.[1];
  if (!type) out.push(`its frontmatter needs a type (${TYPES.join(", ")})`);
  else if (!TYPES.includes(type)) out.push(`type ${type} isn't one of ${TYPES.join(", ")}`);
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
  const all = String(text).replace(/\n*$/, "\n"), { body: t } = splitHeader(all);
  const at = t.search(/^##[ \t]+changes[ \t]*$/im);
  const head = at < 0 ? t.trimEnd() + "\n\n" : t.slice(0, at);
  const rest = at < 0 ? "" : t.slice(at).replace(/^.*\n/, "");
  const after = rest.search(/^##[ \t]/m);
  return `${all.slice(0, all.length - t.length)}${head}## Changes\n\n${lines.join("\n")}\n${after < 0 ? "" : "\n" + rest.slice(after)}`;
}

/** The file a save writes over `old` ("" for a new one): withChanges, with the header's `title` from the `# Title` (one
 *  written in the header stands) and every other key of either kept, the new text's first. */
export function savedConcept(old, text) {
  const fields = frontmatter(text).fields, has = (k) => fields.find(([x]) => x === k)?.[1];
  return withFields(withChanges(old, text), [["type", has("type")], ["title", has("title") || titleOf(text)]], old);
}

/** The commit trailer line, when the project has one. */
const trailer = (p) => (p.config?.commitTrailer ? `\n\n${p.config.commitTrailer}` : "");

/** Commits `file` (in the data folder) where the data folder's files are kept: its own repo (as the PM's notes are), or
 *  the project's main through `ringmaster commit` (as briefs are). Returns the commit, or "" with nothing to commit; a
 *  file the project's repo ignores is never committed (pm-commit.sh's update-index would add it all the same, and it
 *  would be pushed and released). */
export function commitPrivate(p, file, msg, deps = {}) {
  const files = [file].flat();
  if (bareRepo(p.data)) return ""; // one since setup looked (T975)
  const top = tryGit(p.data, "rev-parse", "--show-toplevel");
  if (!top) return "";
  if (real(top) === real(p.project)) {
    const rels = files.map(f => path.relative(p.project, f));
    if (rels.some(rel => tryGit(p.project, "check-ignore", "-q", "--", rel) !== null)) return "";
    const r = (deps.spawn ?? spawnSync)(path.join(path.dirname(fileURLToPath(import.meta.url)), "pm-commit.sh"), [msg, ...rels],
      { cwd: p.project, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: p.project } });
    if (r.status !== 0) throw new Error(`ringmaster commit failed: ${String(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
    const said = String(r.stdout).trim();
    return said === "nothing to commit" ? "" : said.split(" ")[0] ?? "";
  }
  const rels = files.map(f => path.relative(top, f));
  git(top, "add", "--", ...rels);
  if (tryGit(top, "diff", "--cached", "--quiet", "--", ...rels) !== null) return "";
  execFileSync("git", ["-C", plainRepo(top), ...SAFE, "commit", "-q", "-m", msg + trailer(p), "--", ...rels], { stdio: ["ignore", "ignore", "pipe"] });
  return git(top, "rev-parse", "--short", "HEAD");
}

/** Commits `text` as knowledge/<slug>.md on branch knowledge/<slug> (from main, or the branch where it is already),
 *  without touching a checkout or the index (as pm-commit.sh does). Returns { commit, branch, old: the file's text on
 *  main before }. */
function commitBranch(p, slug, textFor, msg) {
  const rel = `knowledge/${slug}.md`;
  const text = textFor(tryGit(p.project, "show", `main:${rel}`) ?? "");
  return { ...commitFiles(p, `knowledge/${slug}`, [{ rel, text }], msg), text };
}
/** Commits `files` ([{ rel, text }], paths in the repo) on `branch` (from main, or the branch where it is already
 *  with work main hasn't), without touching a checkout or the index. Returns { commit, sha, branch }: `commit` "" when
 *  the files are already this text there, `sha` "" when that is main itself. `fromMain` (T590: release notes, whose
 *  files are made whole each time): always from current main, so a branch made before another notes branch merged is
 *  made again on top of it, never left to conflict with it. */
function commitFiles(p, branch, files, msg, { fromMain = false } = {}) {
  // the branch, while it has work main hasn't; else main (a merged branch starts again from main)
  const had = fromMain ? null : tryGit(p.project, "rev-parse", "--verify", "-q", `refs/heads/${branch}`);
  const main = git(p.project, "rev-parse", "main");
  const base = had && spawnSync("git", ["-C", p.project, "merge-base", "--is-ancestor", had, main]).status !== 0 ? had : main;
  const index = path.join(os.tmpdir(), `concept-index-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const run = (args, input) => execFileSync("git", ["-C", p.project, ...args], { encoding: "utf8", env, ...(input !== undefined ? { input } : {}) }).trim();
  try {
    run(["read-tree", base]);
    for (const { rel, text } of files) {
      const blob = run(["hash-object", "-w", "--stdin"], text);
      run(["update-index", "--add", "--cacheinfo", `100644,${blob},${rel}`]);
    }
    const tree = run(["write-tree"]);
    if (tree === git(p.project, "rev-parse", `${base}^{tree}`)) return { commit: "", sha: base === main ? "" : base, branch };
    // made from main again, and the branch is this very change on this main already: it stands, unmoved
    const was = fromMain && tryGit(p.project, "rev-parse", "--verify", "-q", `refs/heads/${branch}`);
    if (was && tryGit(p.project, "rev-parse", `${was}^{tree}`) === tree && tryGit(p.project, "rev-parse", `${was}^`) === main) return { commit: "", sha: was, branch };
    const c = run(["commit-tree", tree, "-p", base], msg + trailer(p));
    git(p.project, "update-ref", `refs/heads/${branch}`, c);
    return { commit: c.slice(0, 8), sha: c, branch };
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
  const over = (old) => { try { return savedConcept(old, entry.text); } catch (e) { return fail(e.message); } };
  const rel = `knowledge/${slug}.md`, msg = `Concept ${slug}: saved from ${entry.question ?? "a Brainstorm"}`;
  if (where.mode === "private") {
    const file = path.join(where.dir, `${slug}.md`);
    if (linkedDir(where.dir)) fail(`${where.dir} isn't a plain folder (a link or a file): move it away, then save again`);
    if (notPlain(file)) fail(`${file} isn't a plain file (a link or a folder): move it away, then save again`);
    let old = "";
    try { old = fs.readFileSync(file, "utf8"); } catch {}
    fs.mkdirSync(where.dir, { recursive: true });
    fs.writeFileSync(file, over(old));
    let commit = "";
    try { commit = commitPrivate(p, [file, ...addRoot(p, where.dir)], msg, deps); } catch (e) { fail(e.message); }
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
  const r = commitBranch(p, slug, over, msg);
  if (!r.sha) { mark({ saved: { at: now(), rel, file: path.join(p.project, rel) }, error: undefined }); return { line: `saved: ${rel} is already this text on main` }; }
  mark({ branch: { at: now(), name: r.branch, commit: r.sha }, error: undefined });
  const out = [`branch: ${r.branch} at ${r.sha.slice(0, 10)}: ${rel}`];
  const m = openAndMerge(p, r.branch, out, deps);
  if (m.error) fail(m.error);
  // the merge marked it saved (merge.mjs concept); recorded here as well, with the same main
  if (m.merged) mark({ saved: { at: now(), rel, file: path.join(p.project, rel), commit: git(p.project, "rev-parse", "--short=10", "main") }, error: undefined });
  return { line: out.join("\n") };
}

/**
 * A branch whose go is already given (a concept's Save, a release's notes) through the project's normal path: its PR
 * opened where there's a dev repo, then `ringmaster merge <branch>`, retried while the PR's checks are still to pass
 * (the scan runs on GitHub). What each step said goes on `out`. Returns { merged: true }, { merged: false } (checks
 * still to pass after the wait: `out` says what to run) or { error }.
 */
function openAndMerge(p, branch, out, deps) {
  const tool = (name, args) => (deps.tool ?? runTool)(p, name, args);
  if (p.config?.devRemote) {
    const o = tool("pr", ["open", branch]);
    if (o.status !== 0) return { error: `ringmaster pr open ${branch} failed: ${lastLine(o)}` };
    out.push(...o.out.split("\n").filter(Boolean));
  }
  const until = Date.now() + (deps.waitMs ?? (Number(process.env.RINGMASTER_CONCEPT_WAIT_MS) >= 0 && process.env.RINGMASTER_CONCEPT_WAIT_MS ? Number(process.env.RINGMASTER_CONCEPT_WAIT_MS) : MERGE_WAIT_MS));
  for (;;) {
    const m = tool("merge", [branch]);
    if (m.status === 0) { out.push(...m.out.split("\n").filter(Boolean)); return { merged: true }; }
    if (!/checks still to pass/.test(m.out) || Date.now() >= until) {
      if (!/checks still to pass/.test(m.out)) return { error: `ringmaster merge ${branch} stopped: ${lastLine(m)}` };
      out.push(`merge: ${lastLine(m)}; run ringmaster merge ${branch} once they pass: the merge marks it saved`);
      return { merged: false };
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, deps.pollMs ?? 20_000);
  }
}

/** How long `concept save` waits for a concept PR's checks (its private-data scan) before leaving the merge to the PM
 *  (RINGMASTER_CONCEPT_WAIT_MS sets it, for tests). */
const MERGE_WAIT_MS = 5 * 60_000;
const lastLine = (r) => r.out.trim().split("\n").pop() ?? "";
/** `ringmaster <name> <args>` (core/<name>.mjs) on project `p`: { status, out } (stdout and stderr together). A `merge`
 *  runs under the project's merge lock, as `ringmaster merge` (bin/ringmaster) and the landing queue (core/suite.mjs)
 *  run theirs, so it never runs beside one of them (T542): a lock still busy after the wait (RINGMASTER_LOCK_WAIT
 *  seconds, 120 unless set) is status 75 with one plain line, and nothing merged. */
function runTool(p, name, args) {
  const node = ["node", path.join(path.dirname(fileURLToPath(import.meta.url)), `${name}.mjs`), ...args];
  const opts = { encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: p.project }, cwd: p.project };
  if (name !== "merge") return ran(spawnSync(node[0], node.slice(1), opts));
  const state = stateOf(p), wait = process.env.RINGMASTER_LOCK_WAIT || "120";
  fs.mkdirSync(state, { recursive: true });
  const r = spawnSync("flock", ["-w", wait, "-E", "75", `${state}/merge.lock`, ...node], opts);
  if (r.status === 75) return { status: 75, out: `the merge lock was busy for ${wait === "120" ? "2 minutes" : `${wait}s`} (another merge or the landing queue held it): nothing was merged; run it again` };
  return ran(r);
}
const ran = (r) => ({ status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` });
/** The state folder project `p`'s own tools use (core/paths.mjs STATE, as a child started with RINGMASTER_PROJECT set
 *  to it reads it): where its merge.lock is. */
const stateOf = (p) => (process.env.RINGMASTER_STATE || `${os.homedir()}/.local/state/ringmaster/${p.name || "_"}`).replace(/\/+$/, "");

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

/** The file a release's notes open from (T536; the board's /api/knowledge): <knowledge dir>/releases/<version>.md or
 *  …/releases/index.md for slug "releases/<version>" or "releases/index", or "" (any other path under the folder, no
 *  file, or not a plain file inside a plain releases folder: a link is never followed). */
export function notesFile(p, slug) {
  const m = NOTES_SLUG.exec(String(slug ?? ""));
  if (!m) return "";
  const { dir, error } = knowledgeOf(p);
  if (error && !dir) return "";
  const sub = path.join(dir, "releases"), f = path.join(sub, `${m[1]}.md`);
  try {
    if (linkedDir(dir) || linkedDir(sub) || !fs.lstatSync(f).isFile()) return "";
    return path.dirname(fs.realpathSync(f)) === path.join(fs.realpathSync(path.dirname(dir)), path.basename(dir), "releases") ? f : "";
  } catch { return ""; }
}
/** What the board's /api/knowledge serves for `slug`: a concept (a slug, no path) or a release's notes. */
export const knowledgeFile = (p, slug) => conceptFile(p, slug) || notesFile(p, slug);
/** The slug version `version`'s notes open by ("releases/v0.38.0") when their file is there to serve, else "". */
export const releaseNotes = (p, version) => (notesFile(p, `releases/${version}`) ? `releases/${version}` : "");
/** The versions that have a notes file: in the data folder (private), or on main (public: what a notes branch starts
 *  from, whatever a checkout holds). */
export function notedVersions(p) {
  const { mode, dir } = knowledgeOf(p);
  let names = [];
  if (mode === "public") names = (tryGit(p.project, "ls-tree", "--name-only", "main", "knowledge/releases/") ?? "").split("\n").map(n => path.basename(n));
  else if (dir) { try { names = fs.readdirSync(path.join(dir, "releases")); } catch {} }
  return names.map(n => /^(v\d+\.\d+\.\d+)\.md$/.exec(n)?.[1]).filter(Boolean);
}

/**
 * Release notes files placed where the project keeps its knowledge (T536). `files`: [{ name, text }] with name
 * "<version>.md" or "index.md"; `versions`: the tagged versions they are for; `msg`: the commit's subject.
 * Private: written under <data>/knowledge/releases/ and committed as a private concept is. Public (D-T536pub): on
 * branch release-notes/<version> (one version) or release-notes/backfill, recorded as the go at that head, its PR
 * opened where there's a dev repo, then merged with no suite. Returns { mode, files: [paths], commit, lines: [what it
 * did] }; throws with why not.
 */
export function saveNotes(p, files, { versions, msg }, deps = {}) {
  const where = knowledgeOf(p);
  if (where.error) throw new Error(where.error);
  const bad = files.find(f => !NOTES_FILE.test(`knowledge/releases/${f.name}`));
  if (bad) throw new Error(`${JSON.stringify(bad.name)} isn't a release's notes file (<version>.md or index.md)`);
  if (where.mode === "private") {
    const sub = path.join(where.dir, "releases");
    for (const d of [where.dir, sub]) if (linkedDir(d)) throw new Error(`${d} isn't a plain folder (a link or a file): move it away, then run it again`);
    const paths = files.map(f => path.join(sub, f.name));
    const linked = paths.find(notPlain);
    if (linked) throw new Error(`${linked} isn't a plain file (a link or a folder): move it away, then run it again`);
    fs.mkdirSync(sub, { recursive: true });
    files.forEach((f, i) => fs.writeFileSync(paths[i], f.text));
    const commit = commitPrivate(p, [...paths, ...addRoot(p, where.dir)], msg, deps);
    return { mode: "private", files: paths, commit, lines: [`notes: ${sub}${commit ? `, commit ${commit}` : " (nothing new to commit)"}`] };
  }
  // public (D-T536pub): Release is the go for its notes page, as Save is for a concept
  const now = deps.now ?? (() => new Date().toISOString());
  const branch = `release-notes/${versions.length === 1 ? versions[0] : "backfill"}`;
  const rels = files.map(f => `knowledge/releases/${f.name}`), paths = rels.map(r => path.join(p.project, r));
  // from current main (T590): the notes and the whole index are made again on it, so a branch left behind by another
  // version's notes merging first doesn't conflict with them (an add/add on the index); its PR's checks run on the new head
  const r = commitFiles(p, branch, files.map((f, i) => ({ rel: rels[i], text: f.text })), msg, { fromMain: true });
  if (!r.sha) return { mode: "public", files: paths, commit: "", lines: [`notes: already this text on main (${rels.length === 1 ? rels[0] : "knowledge/releases/"})`] };
  const file = path.join(p.data, "release-notes.json"), all = notesRecords(p.data);
  writeJson(file, { ...all, [branch]: { commit: r.sha, versions, at: now() } });
  const out = [`branch: ${branch} at ${r.sha.slice(0, 10)}: ${rels.length} notes file${rels.length === 1 ? "" : "s"}`];
  const m = openAndMerge(p, branch, out, deps);
  if (m.error) throw new Error(m.error);
  if (m.merged) markNotesSaved(p.data, branch, { at: now(), commit: git(p.project, "rev-parse", "--short=10", "main") });
  return { mode: "public", files: paths, commit: r.sha.slice(0, 10), lines: out };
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
