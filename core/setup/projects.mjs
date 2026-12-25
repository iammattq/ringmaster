// The projects this computer could have (T959): the git repos in the folder terminal setup starts from, and adding one
// the way `ringmaster init` does, for the board. Terminal setup (flow.mjs) asks for a folder instead and runs the same init.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { badName } from "../paths.mjs";
import { configHooks } from "../pre-push.mjs";

/** Where projects are kept: terminal setup's first answer, and the one folder the board lists. */
export const PROJECTS_FOLDER = "~/Projects/";
const INIT = fileURLToPath(new URL("../init.mjs", import.meta.url));
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
/** A repo's main checkout: its .git is a folder with a HEAD. A linked worktree's and a submodule's is a file. No git runs
 *  here: a listed repo's own settings can name commands that git would run. */
const isRepo = (dir) => { try { return fs.lstatSync(path.join(dir, ".git")).isDirectory() && fs.existsSync(path.join(dir, ".git", "HEAD")); } catch { return false; } };

/**
 * The git repos directly inside PROJECTS_FOLDER, by name, each with the name it is served under when it is a project
 * already (`served`: the board's { name, root }), else null. A repo set up once but not on this board counts as new: init
 * adds only what it misses.
 * @returns {{ folder: string, project: string | null }[]}
 */
export function repos(served, home = homedir()) {
  const at = path.join(home, PROJECTS_FOLDER.slice(2)), known = new Map(served.map((p) => [real(p.root), p.name]));
  let found;
  try { found = fs.readdirSync(at, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  return found.filter((d) => d.isDirectory() && !d.name.startsWith(".") && isRepo(path.join(at, d.name)))
    .map((d) => ({ folder: d.name, project: known.get(real(path.join(at, d.name))) ?? null }))
    .sort((a, b) => a.folder.localeCompare(b.folder, undefined, { numeric: true, sensitivity: "base" }));
}

/** The environment init runs with: nothing in it says which project or repo, since its folder does. */
const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)|RINGMASTER_PROJECT(_CONFIG(_ROOT)?)?)$/.test(k)));
const run = (cmd, args, opts) => new Promise((done) => execFile(cmd, args, { encoding: "utf8", timeout: 60_000, ...opts }, (e, out, err) => done({ ok: !e, out: String(out), err: String(err) })));

/**
 * What a repo's own files say its project is, { name, data }, or null when they aren't plain ones that stay in it: a data
 * folder elsewhere, a link or a pipe among its Ringmaster files, or Git's settings or hooks kept in another place. Init and
 * the board would follow those out of the repo. Read here rather than with projectPaths, which the server's own settings
 * can point at another config.
 */
function ownFiles(root) {
  const kind = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
  const plain = (p) => { const s = kind(p); return !s || s.isFile() || (s.isDirectory() && fs.readdirSync(p, { withFileTypes: true, recursive: true }).every((e) => e.isFile() || e.isDirectory())); };
  const file = path.join(root, ".ringmaster", "config.json"), git = path.join(root, ".git");
  try {
    if (!["knowledge", ".ringmaster"].every((d) => plain(path.join(root, d)))) return null;
    if (!kind(path.join(git, "config"))?.isFile() || kind(path.join(git, "commondir")) || !(kind(path.join(git, "hooks"))?.isDirectory() ?? true)) return null;
    const size = kind(file)?.size;
    if (size > 1e5) return null;
    const { name, dataDir } = size === undefined ? {} : JSON.parse(fs.readFileSync(file, "utf8")), dir = dataDir || ".ringmaster";
    if (typeof dir !== "string" || path.isAbsolute(dir) || (name && typeof name !== "string")) return null;
    const data = path.resolve(root, dir), steps = path.relative(root, data).split(path.sep);
    if (["", "..", ".git"].includes(steps[0])) return null;
    if (!steps.every((_, i) => kind(path.join(root, ...steps.slice(0, i + 1)))?.isDirectory() ?? true) || !plain(data)) return null;
    return { name: name || path.basename(root), data };
  } catch { return null; }
}

/** The projects the machine's config `file` lists, there or not: [] with no file, null when it can't be read as one. */
export function listed(file, log = console.error) {
  try {
    const { projects = [] } = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(projects)) return projects;
    log(`board: ${file} can't be read: its projects aren't a list`);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    log(`board: ${file} can't be read: ${e.message}`);
  }
  return null;
}
export const UNREADABLE = "This computer’s Ringmaster settings can’t be read: the board’s log says why";

/**
 * Adds `folder`, one of `repos`' own names (never a path), with `ringmaster init`: only missing files, and its line in
 * the machine's config. Resolves { ok, root }, with `warning` when a Git check didn't go in, or { ok: false, error }, in
 * words for the page; `log` hears the rest.
 */
export async function addProject(folder, served, { home = homedir(), env = process.env, log = console.error } = {}) {
  const no = (error) => ({ ok: false, error });
  const repo = typeof folder === "string" ? repos(served, home).find((r) => r.folder === folder) : undefined;
  if (!repo) return no(`That isn’t a Git repo in ${PROJECTS_FOLDER.slice(0, -1)}`);
  if (repo.project !== null) return no(`${folder} is already set up`);
  const at = real(path.join(home, PROJECTS_FOLDER.slice(2))), root = real(path.join(at, folder)), clean = cleanEnv(env);
  // the folder listed, not a link put in its place since
  if (root !== path.join(at, folder)) return no(`That isn’t a Git repo in ${PROJECTS_FOLDER.slice(0, -1)}`);
  // init reads a machine config it can't parse as an empty one, and would write that over the projects in it
  if (!listed(env.RINGMASTER_CONFIG || path.join(home, ".config/ringmaster/config.json"), log)) return no(UNREADABLE);
  const top = await run("git", ["-C", root, "rev-parse", "--show-toplevel"], { env: clean });
  if (!top.ok || real(top.out.trim()) !== root) { log(`board: git can't read ${root}: ${top.err.trim() || top.out.trim()}`); return no(`Git can’t read ${folder}: the board’s log says why`); }
  const own = ownFiles(root), hooks = await run("git", ["-C", root, "config", "--local", "--includes", "--type=path", "--get", "core.hooksPath"], { env: clean });
  if (!own || !(path.resolve(root, hooks.out.trim()) + path.sep).startsWith(root + path.sep)) return no(`${folder} can’t be added from the board: its Ringmaster or Git files aren’t plain ones in its own folder. Run ringmaster init there`);
  const { name, data } = own;
  if (badName(root, name)) return no(`${folder} can’t be added under the name in its .ringmaster/config.json: a name has no slash`);
  // the board's addresses go by name: a second project with one would open the first
  if (served.some((p) => p.name === name)) return no(`There’s already a project called ${name}. Give this one another name in its .ringmaster/config.json`);
  const init = await run(process.execPath, [INIT], { cwd: root, env: { ...clean, RINGMASTER_PROJECT: root } });
  // both checks as git has them now, not as init says: a git that runs no hooks from config never runs the second
  const has = async (dir, hook) => (await run("git", ["-C", dir, "config", "--get", `hook.${hook}.command`], { env: clean })).ok;
  const warning = !init.ok || (await has(root, "ringmaster-push") && await has(data, "ringmaster-rules"))
    ? (configHooks() ? "" : `${folder} is set up. One of its Git checks needs Git 2.54 or newer, and this computer’s is older`)
    : `${folder} is set up, but one of its Git checks isn’t on: the board’s log says why`;
  if (!init.ok || warning) log(`board: ringmaster init in ${root}: ${(init.err + init.out).trim()}`);
  return init.ok ? { ok: true, root, ...(warning ? { warning } : {}) } : no(`${folder} couldn’t be added: the board’s log says why`);
}
