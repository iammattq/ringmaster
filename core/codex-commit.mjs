// The trusted commit for a Codex worker (T656). The worker runs in Codex's workspace-write sandbox, where its worktree's
// git dir is read-only: it edits files and asks to finish (codex-finish: a commit message, the files, its report); the
// launcher (core/codex-member.mjs, outside the sandbox) commits for it, only here, only after the worker has stopped.
//
//   start(tree, branch, project)   at the run's start: the worktree's real path, its git dir (found from the project's
//                                  own repo, never through the worktree's .git file, which the worker can see), the
//                                  branch it is on and its head
//   finishRefusal(at, files)       why the worktree as it is now can't be committed as asked, or null: still on the
//                                  branch and head recorded at start, the changed files exactly the ones asked for, each
//                                  inside the worktree (no link out, no folder, nothing in .git or .codex, no
//                                  .gitattributes or .gitmodules except clean copies merged from main)
//   commitFiles({ at, … })         the commit itself: a temporary index from the head, each file's blob written with no
//                                  filters, write-tree, commit-tree, then `git update-ref` with the expected old head (a
//                                  ref someone else moved fails it); the real index then reset to the new head for those
//                                  files.
//   snapshotCommit(at)             the worktree as it is, every changed file, as a commit on no ref (T657: what
//                                  `ringmaster heavy` runs for a worker; the same blobs, no filters, no ref moved).
// Every git call names the git dir and work tree recorded at start, and runs with no system config, no hooks and no
// fsmonitor; the reset and checkout that take the worker's paths read them literally (check-ignore refuses that).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const inside = (p, root) => p === root || p.startsWith(root.endsWith("/") ? root : root + "/");

/** git in `cwd`, trusted: none of the caller's GIT_* settings but who the author and committer are, no system config,
 *  no hooks, no fsmonitor. */
export function git(cwd, args, { env = {}, input } = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") || /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)$/.test(k)));
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    cwd, encoding: "utf8", input, env: { ...base, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", ...env },
  });
  return { ok: r.status === 0, out: (r.stdout ?? "").replace(/\n$/, ""), err: (r.stderr ?? "").trim() };
}
/** git on a recorded worktree: its git dir and work tree named, nothing found through the tree. */
export const gitAt = (at, args, opts) => git(at.tree, ["--git-dir", at.gitDir, "--work-tree", at.tree, ...args], opts);
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.err || "failed"}`); return r.out; };

/** The git dir of `tree` as a linked worktree of `project`: the one in the project's worktrees/ whose gitdir file names
 *  <tree>/.git. Or of the repo `tree` is the top of (the data repo, which no worker reaches). null when neither. */
export function gitDirOf(tree, project) {
  const common = git(project, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;
  if (!common) return null;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const want = path.join(tree, ".git");
  for (const n of (() => { try { return fs.readdirSync(path.join(common, "worktrees")); } catch { return []; } })()) {
    const d = path.join(common, "worktrees", n);
    let g; try { g = fs.readFileSync(path.join(d, "gitdir"), "utf8").trim(); } catch { continue; }
    if (g === want || path.join(real(path.dirname(g)) ?? "", ".git") === want) return real(d);
  }
  return real(tree) === real(path.dirname(common)) ? real(common) : null;
}

/** The worktree as a run starts: { tree, gitDir, branch, head }, or { error }. */
export function start(tree, branch, project) {
  let real; try { real = fs.realpathSync(tree); } catch { return { error: `${tree} isn't there` }; }
  const gitDir = gitDirOf(real, project);
  if (!gitDir) return { error: `${real} isn't a worktree of ${project}` };
  const at = { tree: real, gitDir, branch };
  const ref = gitAt(at, ["symbolic-ref", "-q", "HEAD"]).out;
  if (ref !== `refs/heads/${branch}`) return { error: `${real} is on ${ref.replace(/^refs\/heads\//, "") || "a detached HEAD"}, not ${branch}` };
  const head = gitAt(at, ["rev-parse", "--verify", "HEAD"]);
  if (!head.ok) return { error: `${real} has no commit on ${branch}` };
  return { ...at, head: head.out };
}

/** The worktree's changed paths (tracked and untracked, not ignored): [{ path, xy }]. */
export function changed(at) {
  const r = must(gitAt(at, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"]), "git status");
  return r.split("\0").filter(Boolean).map(e => ({ xy: e.slice(0, 2), path: e.slice(3) }));
}

const unmerged = e => e.xy.includes("U") || e.xy === "AA" || e.xy === "DD";
const indexDigest = at => createHash("sha256").update(must(gitAt(at, ["diff-index", "--cached", "--raw", "--no-abbrev", "--no-renames", "-z", at.head]), "read merge index")).digest("hex");

/** Start outside the sandbox. Resume only a merge recorded for this exact checkout. */
export function startMerge(at, previous) {
  const pending = gitAt(at, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).out;
  if (pending) {
    if (previous?.merge?.main === pending && previous.head === at.head && previous.branch === at.branch &&
        previous.tree === at.tree && previous.gitDir === at.gitDir) return previous.merge;
    throw new Error("another merge is already in progress");
  }
  const main = must(gitAt(at, ["rev-parse", "--verify", "refs/heads/main^{commit}"]), "cannot find main");
  const dirty = changed(at);
  if (dirty.length) throw new Error(`dirty worktree (${dirty[0].path})`);
  if (gitAt(at, ["merge-base", "--is-ancestor", main, at.head]).ok) throw new Error("main is already merged");
  const result = gitAt(at, ["-c", "rerere.enabled=false", "merge", "--no-commit", "--no-ff", "--no-autostash", "--no-overwrite-ignore", main]);
  if (gitAt(at, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).out !== main)
    throw new Error(result.err || result.out || "git merge failed");
  try {
    const paths = changed(at);
    const conflicts = paths.filter(unmerged).map(e => e.path);
    if (!result.ok && !conflicts.length) throw new Error(result.err || "git merge failed");
    for (const e of paths) {
      const why = FORBIDDEN(at, e.path, { main, conflicts });
      if (why) throw new Error(`${e.path} ${why}`);
    }
    return { main, conflicts, files: paths.map(e => e.path), index: indexDigest(at) };
  } catch (error) {
    must(gitAt(at, ["merge", "--abort"]), "undo failed merge");
    throw error;
  }
}

/** A file named in a finish request, as a clean path relative to the worktree, or null when it isn't one. */
export function cleanPath(p) {
  const s = String(p ?? "").trim().replace(/^\.\//, "");
  if (!s || path.isAbsolute(s)) return null;
  const n = path.posix.normalize(s);
  return n === "." || n === ".." || n.startsWith("../") ? null : n;
}
const FORBIDDEN = (at, p, merge = at.merge) => {
  const parts = p.split("/");
  if (parts.includes(".git")) return "is inside a .git folder";
  if (parts.includes(".codex")) return "is inside .codex/";
  if ([".gitattributes", ".gitmodules"].includes(parts.at(-1))) {
    // writeCommit keeps stage zero for clean merge paths. Compare that blob to the
    // pinned main commit. finishRefusal separately checks for worktree edits.
    if (merge && !merge.conflicts.includes(p)) {
      const main = gitAt(at, ["rev-parse", "--verify", `${merge.main}:${p}`]);
      const staged = gitAt(at, ["rev-parse", "--verify", `:0:${p}`]);
      if (main.ok && staged.ok && main.out === staged.out) return null;
    }
    return "sets git filters or submodules";
  }
  return null;
};

/** Each file as git will hold it: { path, mode, link? } for a file or link, { path, gone: true } for a deletion; or
 *  { error } for the first that can't be committed. */
function entries(at, files) {
  const out = [];
  for (const p of files) {
    const abs = path.join(at.tree, p);
    let dir; try { dir = fs.realpathSync(path.dirname(abs)); } catch { dir = null; }
    if (dir && !inside(dir, at.tree)) return { error: `${p}: its folder leads outside the worktree (${dir})` };
    const st = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (!st) {
      if (!at.merge?.conflicts.includes(p) && !gitAt(at, ["cat-file", "-e", `${at.head}:${p}`]).ok) return { error: `${p} isn't there and isn't in ${at.branch}` };
      out.push({ path: p, gone: true });
    } else if (st.isSymbolicLink()) {
      const target = fs.readlinkSync(abs);
      // the whole chain, not one hop: a link to an in-tree link that points out is a link out
      let to; try { to = fs.realpathSync(abs); } catch { return { error: `${p} is a link to nothing (${target})` }; }
      if (!inside(to, at.tree)) return { error: `${p} is a link out of the worktree (${target})` };
      out.push({ path: p, mode: "120000", link: target });
    } else if (st.isFile()) out.push({ path: p, mode: st.mode & 0o111 ? "100755" : "100644" });
    else return { error: `${p} is a ${st.isDirectory() ? "folder (a nested repository or submodule)" : "special file"}` };
  }
  return { list: out };
}

/** Why the worktree can't be committed as the request asks, or null. */
export function finishRefusal(at, files) {
  const ref = gitAt(at, ["symbolic-ref", "-q", "HEAD"]).out;
  if (ref !== `refs/heads/${at.branch}`) return `the worktree left ${at.branch} (it's on ${ref.replace(/^refs\/heads\//, "") || "a detached HEAD"})`;
  const head = gitAt(at, ["rev-parse", "--verify", "HEAD"]).out, tip = gitAt(at, ["rev-parse", "--verify", `refs/heads/${at.branch}`]).out;
  if (head !== at.head || tip !== at.head) return `${at.branch} moved during the run (${at.head.slice(0, 8)} at the start, ${tip.slice(0, 8)} now)`;
  const asked = [];
  for (const f of files) { const c = cleanPath(f); if (!c) return `${JSON.stringify(f)} isn't a path inside the worktree`; asked.push(c); }
  for (const p of asked) { const why = FORBIDDEN(at, p); if (why) return `${p} ${why}`; }
  const now = changed(at);
  const conflicts = new Set(at.merge?.conflicts);
  const bad = now.find(e => unmerged(e) && !conflicts.has(e.path));
  if (bad) return `${bad.path} is unmerged`;
  for (const e of now) { const why = FORBIDDEN(at, e.path); if (why) return `${e.path} changed and ${why}`; }
  const want = new Set(asked), have = new Set(now.map(e => e.path));
  if (at.merge) {
    if (gitAt(at, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).out !== at.merge.main) return "the recorded merge changed";
    if (indexDigest(at) !== at.merge.index) return "the merge index changed";
    const allowed = new Set(at.merge.files);
    for (const p of [...want, ...have]) if (!allowed.has(p)) return `${p} is outside the merge`;
    for (const p of allowed) if (!have.has(p)) return `${p} disappeared from the merge`;
    for (const e of now) {
      if (conflicts.has(e.path) ? !unmerged(e) : e.xy[1] !== " ") return `${e.path} changed outside conflict resolution`;
    }
  }
  const extra = [...have].filter(p => !want.has(p)), missing = [...want].filter(p => !have.has(p));
  if (extra.length) return `changed but not in the request: ${extra.join(", ")}`;
  if (missing.length) return `in the request but unchanged: ${missing.join(", ")}`;
  const e = entries(at, asked);
  if (e.error) return e.error;
  for (const f of e.list) {
    if (conflicts.has(f.path) && !f.gone && f.link === undefined &&
        /^(?:<{7,}|>{7,}|\|{7,}|={7,})(?:\s|$)/m.test(fs.readFileSync(path.join(at.tree, f.path), "utf8")))
      return `${f.path} still has conflict markers`;
  }
  return null;
}

/** Commits `files` (relative to the work tree) on at.branch, from at.head, with `message`: the new commit's hash. The
 *  branch moves only if it is still at at.head. `add`: [{ path, content }] committed from the launcher's own text,
 *  never read from or written through the work tree (a link there can't redirect them); git then checks them out.
 *  Throws on any failure, the branch untouched. */
export function commitFiles({ at, files, message, add = [] }) {
  const commit = writeCommit({ at, files, message, add });
  must(gitAt(at, ["update-ref", "-m", "ringmaster: Codex worker commit", `refs/heads/${at.branch}`, commit, at.head]), `update-ref ${at.branch}`);
  // the real index follows the new head for these files (anything else staged there is left as it was)
  const literal = { env: { GIT_LITERAL_PATHSPECS: "1" } };
  if (files.length) gitAt(at, ["reset", "-q", commit, "--", ...files], literal);
  if (at.merge) gitAt(at, ["merge", "--quit"]);
  // the launcher's own files onto disk by git, which replaces a link in their place and won't write through a
  // linked folder
  if (add.length) gitAt(at, ["checkout", "-q", commit, "--", ...add.map(f => f.path)], literal);
  return commit;
}

/** The worktree as it is now, every changed file (tracked and untracked, not ignored), as a commit on at.head that moves
 *  no ref and no index (T657: what `ringmaster heavy` runs for a Codex worker, made here with the trusted git calls
 *  instead of heavy's own `git add -A` through the worktree's .git file). { commit, head, tree, dirty }, as heavy's
 *  snapshot gives; throws when a file can't be taken (a link out, a nested repository). */
export function snapshotCommit(at) {
  const files = changed(at).map(e => e.path);
  const tree = () => must(gitAt(at, ["rev-parse", `${at.head}^{tree}`]), "rev-parse");
  if (!files.length) return { commit: at.head, head: at.head, tree: tree(), dirty: false };
  const commit = writeCommit({ at, files, message: "ringmaster heavy snapshot (Codex worker)" });
  return { commit, head: at.head, tree: must(gitAt(at, ["rev-parse", `${commit}^{tree}`]), "rev-parse"), dirty: true };
}

/** The commit of `files` and `add` on at.head, written but on no ref: its hash. */
function writeCommit({ at, files, message, add = [] }) {
  const e = entries(at, files);
  if (e.error) throw new Error(e.error);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-codex-index-"));
  try {
    const env = { GIT_INDEX_FILE: path.join(tmp, "index") };
    // In a merge the launcher's index already holds the clean blobs. Replace only unmerged
    // entries in a private copy, including when taking a PC snapshot.
    if (at.merge) fs.copyFileSync(path.join(at.gitDir, "index"), env.GIT_INDEX_FILE);
    else must(gitAt(at, ["read-tree", at.head], { env }), "read-tree");
    for (const f of e.list) {
      if (at.merge && !at.merge.conflicts.includes(f.path)) continue;
      if (f.gone) { must(gitAt(at, ["update-index", "--force-remove", "--", f.path], { env }), `update-index ${f.path}`); continue; }
      const blob = f.link !== undefined
        ? must(gitAt(at, ["hash-object", "-w", "--stdin"], { input: f.link }), `hash-object ${f.path}`)
        : must(gitAt(at, ["hash-object", "-w", "--no-filters", "--", f.path]), `hash-object ${f.path}`);
      must(gitAt(at, ["update-index", "--add", "--cacheinfo", `${f.mode},${blob},${f.path}`], { env }), `update-index ${f.path}`);
    }
    for (const f of add) {
      const blob = must(gitAt(at, ["hash-object", "-w", "--stdin"], { input: f.content }), `hash-object ${f.path}`);
      must(gitAt(at, ["update-index", "--add", "--cacheinfo", `100644,${blob},${f.path}`], { env }), `update-index ${f.path}`);
    }
    const tree = must(gitAt(at, ["write-tree"], { env }), "write-tree");
    const parents = at.merge ? ["-p", at.head, "-p", at.merge.main] : ["-p", at.head];
    return must(gitAt(at, ["commit-tree", tree, ...parents, "-F", "-"], { input: message.endsWith("\n") ? message : message + "\n" }), "commit-tree");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
