// An idea's folder (T1042): what its discovery workers made, every round of it, and its guide.
//
//   <ideas>/<Q#>/guide.md                 its build guide, as the designer last saw it
//   <ideas>/<Q#>/<piece>/asked.md         what was asked for, round by round
//   <ideas>/<Q#>/<piece>/page/            where its worker writes: the page and what it is made from
//   <ideas>/<Q#>/<piece>/round-<n>/       each finished round, copied from there by the system
//
// <ideas> is ideas/ in the project's data folder when that is a private repo of its own; for a project with no such repo,
// a folder outside the product's repo with no git (ideasRoot). Git there ignores it. Only Park and Done save it (saveIdea):
// the latest round of each piece, what was asked and the guide, committed past the ignore; the files are then marked so no
// other commit takes up a later change. A deletion (eraseIdea) is committed too, and savedBefore asks git, not the idea's
// status, whether an old copy stays in its history. Each commit is made on an index of its own, so what else is staged or
// changed in that repo is neither committed nor touched.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const real = (f) => { try { return fs.realpathSync(f); } catch { return ""; } };
const IDEA = /^[A-Z]{1,4}\d+[a-z]?$/, PIECE = /^[a-z0-9][a-z0-9-]{0,60}$/, ROUND = /^round-([1-9]\d{0,5})$/;

function git(root, args, env = {}) {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 60_000, maxBuffer: 64 << 20, env: { ...process.env, ...env } });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]}: ${String(r.error?.message ?? r.stderr ?? "").trim().split("\n").at(-1) || `exit ${r.status}`}`);
  return r.stdout.trim();
}
/** The data folder when it is a git repo of its own (not a folder of the product's), or "". */
export function notesRepo(p) {
  const at = real(p.data);
  if (!at || at === real(p.project)) return "";
  try { return real(git(at, ["rev-parse", "--show-toplevel"])) === at ? at : ""; } catch { return ""; }
}
/** Where the project's ideas are kept. */
export function ideasRoot(p, repo = notesRepo(p)) {
  if (repo) return path.join(repo, "ideas");
  const own = crypto.createHash("sha256").update(path.resolve(p.project)).digest("hex").slice(0, 8);
  return path.join(process.env.RINGMASTER_IDEAS_DIR || path.join(os.homedir(), ".local/share/ringmaster-ideas"), `${String(p.name).replace(/[^A-Za-z0-9_-]/g, "-")}-${own}`);
}
/** The folder of idea `id`, or of one piece of it. Throws for a name that isn't one, and for one reached through a link. */
export function ideaFolder(p, id, piece = "", root = ideasRoot(p)) {
  if (!IDEA.test(id) || (piece && !PIECE.test(piece))) throw new Error(`${id}${piece ? `/${piece}` : ""} isn't an idea's folder`);
  const at = path.join(root, id, piece);
  for (let d = at; d.length >= root.length; d = path.dirname(d)) if (fs.lstatSync(d, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${d} is a link, not an idea's folder`);
  return at;
}
/** Makes it, and has git ignore the ideas (in the repo's own exclude file, which no commit carries). */
export function makeIdeaFolder(p, id, piece = "") {
  const repo = notesRepo(p), at = ideaFolder(p, id, piece, ideasRoot(p, repo));
  if (repo) {
    const file = path.resolve(repo, git(repo, ["rev-parse", "--git-path", "info/exclude"]));
    let had = ""; try { had = fs.readFileSync(file, "utf8"); } catch {}
    if (!had.split("\n").includes("/ideas/")) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${had && !had.endsWith("\n") ? "\n" : ""}/ideas/\n`); }
  }
  fs.mkdirSync(at, { recursive: true, mode: 0o700 });
  return at;
}
/** Puts the idea's build guide in its folder, as `text`; "" takes it out again (Discard). */
export function writeGuide(p, id, text) {
  if (!text) return fs.rmSync(path.join(ideaFolder(p, id), "guide.md"), { force: true });
  fs.writeFileSync(path.join(makeIdeaFolder(p, id), "guide.md"), `${text}\n`, { mode: 0o600 });
}
/** The kept rounds of a piece's folder, oldest first. */
export const roundsOf = (folder) => { try { return fs.readdirSync(folder, { withFileTypes: true }).filter(e => e.isDirectory() && ROUND.test(e.name)).map(e => Number(ROUND.exec(e.name)[1])).sort((a, b) => a - b); } catch { return []; } };

/** Copies `from` to `to` (gone first): files and folders only, no link and nothing whose name starts with a dot. */
export function copyPage(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true, filter: f => { const s = fs.lstatSync(f); return f === from || (!path.basename(f).startsWith(".") && (s.isDirectory() || s.isFile())); } });
}

/** One commit of idea `id`'s folder in `repo`: exactly `paths` there (none: the folder, or `piece` of it, is gone). Returns
 *  whether there was anything to commit. */
function commitFolder(repo, id, piece, paths, message) {
  const under = ["ideas", id, piece].filter(Boolean).join("/"), index = path.join(os.tmpdir(), `ringmaster-idea-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    for (let i = 0; ; i++) {
      let head = ""; try { head = git(repo, ["rev-parse", "-q", "--verify", "HEAD"]); } catch {}
      fs.rmSync(index, { force: true });
      git(repo, head ? ["read-tree", head] : ["read-tree", "--empty"], env);
      git(repo, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", under], env);
      if (paths.length) git(repo, ["add", "-f", "--", ...paths], env);
      const tree = git(repo, ["write-tree"], env);
      const same = head ? git(repo, ["rev-parse", `${head}^{tree}`]) === tree : !paths.length;
      if (!same) {
        const made = git(repo, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", message]);
        // someone else's commit came in between: made again on top of it
        try { git(repo, ["update-ref", "-m", message, "HEAD", made, head || "0".repeat(40)]); } catch (e) { if (i < 3) continue; throw e; }
      }
      // the repo's own index follows for this folder alone, and what is saved is held as it is until the next save
      const here = git(repo, ["ls-files", "-z", "--", under]).split("\0").filter(Boolean);
      if (here.length) mark(repo, "--no-skip-worktree", here);
      if (!same || here.length) { if (head || !same) git(repo, ["reset", "-q", "--", under]); }
      const now = git(repo, ["ls-files", "-z", "--", under]).split("\0").filter(Boolean);
      if (now.length) mark(repo, "--skip-worktree", now);
      return !same;
    }
  } finally { fs.rmSync(index, { force: true }); fs.rmSync(`${index}.lock`, { force: true }); }
}
function mark(repo, how, files) {
  const r = spawnSync("git", ["-C", repo, "update-index", how, "-z", "--stdin"], { input: files.join("\0") + "\0", encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) throw new Error(`git update-index: ${String(r.stderr ?? "").trim().split("\n").at(-1)}`);
}

/** Saves idea `id` in git (Park and Done): the latest round of each piece, what was asked for and the guide. Returns whether a
 *  commit was made; a project with no notes repo of its own has none to make, nor has a study that is an idea by itself. */
export function saveIdea(p, id) {
  const repo = IDEA.test(id) ? notesRepo(p) : "";
  if (!repo) return false;
  const at = ideaFolder(p, id, "", ideasRoot(p, repo));
  if (!fs.existsSync(at)) return false;
  makeIdeaFolder(p, id);
  const paths = fs.existsSync(path.join(at, "guide.md")) ? [`ideas/${id}/guide.md`] : [];
  for (const e of fs.readdirSync(at, { withFileTypes: true })) if (e.isDirectory() && PIECE.test(e.name)) {
    const last = roundsOf(path.join(at, e.name)).at(-1);
    if (fs.existsSync(path.join(at, e.name, "asked.md"))) paths.push(`ideas/${id}/${e.name}/asked.md`);
    if (last && fs.readdirSync(path.join(at, e.name, `round-${last}`)).length) paths.push(`ideas/${id}/${e.name}/round-${last}`);
  }
  return paths.length ? commitFolder(repo, id, "", paths, `Idea ${id} saved`) : false;
}
/** Deletes idea `id`'s folder, or one `piece` of it, and commits the deletion when git has it. Nothing there is no error, so
 *  a deletion that broke off can be done again. */
export function eraseIdea(p, id, piece = "") {
  const repo = notesRepo(p), at = ideaFolder(p, id, piece, ideasRoot(p, repo));
  fs.rmSync(at, { recursive: true, force: true });
  if (repo && tracked(repo, id, piece)) commitFolder(repo, id, piece, [], `Idea ${id}: ${piece ? "one piece" : "its folder"} deleted`);
}
const tracked = (repo, id, piece) => { try { return !!git(repo, ["ls-tree", "-r", "--name-only", "HEAD", "--", ["ideas", id, piece].filter(Boolean).join("/")]); } catch { return false; } };
/** Whether git's history holds a copy of idea `id`'s folder (or `piece`), which a deletion doesn't take out. A repo that can't
 *  say counts as holding one. */
export function savedBefore(p, id, piece = "") {
  const repo = IDEA.test(id) ? notesRepo(p) : "";
  if (!repo) return false;
  try { git(repo, ["rev-parse", "-q", "--verify", "HEAD"]); } catch { return false; }
  try { return !!git(repo, ["log", "--all", "--full-history", "-1", "--format=%H", "--", ["ideas", id, piece].filter(Boolean).join("/")]); } catch { return true; }
}
