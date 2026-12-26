// Git in a folder a data file names (a board row's `tree`), with none of that repo's own commands run (T973). A cloned
// project can carry a second repo inside it and name that as a member's tree; a plain `git status` there runs whatever
// its config says to, as the designer. So: only in the project's own worktrees, and there with everything a read could
// start turned off. The settings go on git's command line and in its environment, which win over a repo's.
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { PROJECT } from "./paths.mjs";

// a status refreshing the index runs the post-index-change hooks, those in config included, which core.hooksPath
// doesn't reach: with no optional locks it never writes the index
const FLAGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "safe.bareRepository=explicit", "-c", "core.hooksPath=/dev/null", "-c", "log.showSignature=false"];
// a partial clone fetches an object it lacks, by a command its config can name; no transport at all covers git before 2.45
const ENV = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };
const FILTERS = ["config", "-z", "--show-scope", "--name-only", "--get-regexp", "^filter\\."];
const LIST = ["worktree", "list", "--porcelain"];
const OPTS = { encoding: "utf8", maxBuffer: 1 << 26 };

// a submodule's files are read by a git of its own, with its own filters: only its commit is compared
const argv = (dir, [cmd, ...a]) => ["-C", dir, ...FLAGS, cmd, ...(cmd === "status" ? ["--ignore-submodules=dirty"] : []), ...a];

/** The environment that empties each filter the repo's own config sets (`git status` runs them on a file whose time
 *  moved). One from the designer's global config (git-lfs) stays. `out` is what FILTERS printed. */
function envFor(out = "") {
  const w = out.split("\0"), names = new Set();
  for (let i = 0; i + 1 < w.length; i += 2) if (/^(local|worktree)$/.test(w[i]) && /\.(clean|process)$/.test(w[i + 1])) names.add(w[i + 1].slice(0, w[i + 1].lastIndexOf(".")));
  const env = { ...process.env, ...ENV };
  let n = Number(env.GIT_CONFIG_COUNT) || 0;
  for (const f of names) for (const [k, v] of [["clean", ""], ["process", ""], ["required", "false"]]) { env[`GIT_CONFIG_KEY_${n}`] = `${f}.${k}`; env[`GIT_CONFIG_VALUE_${n++}`] = v; }
  if (n) env.GIT_CONFIG_COUNT = String(n);
  return env;
}

const real = (f) => { try { return fs.realpathSync(f); } catch { return ""; } };
// the root by its own path too: with a separate git folder, or as a submodule, git lists that folder in its place
const treesIn = (out, root) => new Set([root, ...out.split("\n").filter(l => l.startsWith("worktree ")).map(l => l.slice(9))].map(real).filter(Boolean));

const said = new Set();
/** Says once per process that a folder was passed over. */
function skipped(dir, root) {
  if (said.has(`${root}\t${dir}`)) return;
  said.add(`${root}\t${dir}`);
  console.error(`git not run in ${dir}: not a worktree of ${root}`);
}

const run = (dir, a, env) => execFileSync("git", argv(dir, a), { ...OPTS, env, stdio: ["ignore", "pipe", "ignore"] });
/** Each project's worktrees as last listed, kept 2 s: one check-in asks many times. */
const lists = new Map();
/** Whether a folder is one of the project's worktrees, its main checkout included. One that exists and isn't is logged. */
export function isTree(dir, root = PROJECT) {
  const at = real(dir);
  if (!at || !root) return false;
  let l = lists.get(root);
  if (!l || Date.now() - l.at > 2000 || !l.trees.has(at)) {
    try { l = { at: Date.now(), trees: treesIn(run(root, LIST, envFor()), root) }; } catch { return false; }
    lists.set(root, l);
  }
  if (l.trees.has(at)) return true;
  skipped(dir, root);
  return false;
}
/** What git prints for `args` in a worktree of the project. Throws when git fails or the folder isn't one. */
export function treeGit(dir, args, root = PROJECT) {
  if (!isTree(dir, root)) throw new Error(`${dir} isn't a worktree of ${root}`);
  const at = real(dir); // the folder checked: git reads a link followed by ".." otherwise
  let filters = "";
  if (args[0] === "status") try { filters = run(at, FILTERS, envFor()); } catch (e) { if (e.status !== 1) throw e; } // 1: none set
  return run(at, args, envFor(filters));
}

/** Git in a folder that may be in no worktree of the project (T988), with the same turned off: { status, stdout, stderr }, its words
 *  in English. The caller looks for a bare repo there first (knowledge.mjs, bareRepo). */
export const gitIn = (dir, ...args) => spawnSync("git", argv(dir, args), { ...OPTS, env: { ...envFor(), LC_ALL: "C" } });

/** Git without stopping the board (T880): { code, out }, code null when it couldn't run or took over 10 s. */
const runLater = (dir, a, env) => new Promise(done => execFile("git", argv(dir, a), { ...OPTS, env, timeout: 10_000 }, (e, out) => done({ code: !e ? 0 : typeof e.code === "number" ? e.code : null, out })));
/** The same for the board's server, whose one thread never waits: the project's worktrees listed once, then
 *  `has(dir)` and `git(dir, ...args)`, null when git fails or the folder isn't one. null when they can't be listed. */
export async function treesLater(root) {
  const l = await runLater(root, LIST, envFor());
  if (l.code !== 0) return null;
  const trees = treesIn(l.out, root);
  const has = (dir) => { const at = real(dir); if (trees.has(at)) return true; if (at) skipped(dir, root); return false; };
  const git = async (dir, ...args) => {
    if (!has(dir)) return null;
    const at = real(dir);
    const f = args[0] === "status" ? await runLater(at, FILTERS, envFor()) : { code: 1, out: "" };
    if (f.code !== 0 && f.code !== 1) return null;
    const r = await runLater(at, args, envFor(f.out));
    return r.code === 0 ? r.out : null;
  };
  return { has, git };
}
