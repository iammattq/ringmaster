// Folders for the board's Add a project (T1058): the one it looks in, what is in it, and starting Git in one, as terminal
// setup does (flow.mjs). A page sends these paths, so each is followed to where it really leads and checked there, when it
// is listed and again when it is used. Only folders are named, never a file, and no Git runs in one that is just listed.
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { projectPaths } from "../paths.mjs";
import { shPath, shq } from "./quote.mjs";

export const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
/** `~/x` as a path, and a path as `~/x`. */
export const expand = (p, home) => (p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p);
export const short = (p, home) => (p === home ? "~" : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
const under = (p, top) => p === top || p.startsWith(top.endsWith(path.sep) ? top : top + path.sep);

/** Where projects are kept (`machine`: this computer's settings): the folder the board looks in and terminal setup starts from. */
export function projectsFolder(machine, home = homedir()) {
  const set = machine?.projectsFolder, p = typeof set === "string" ? expand(set.trim(), home) : "";
  return path.isAbsolute(p) ? path.resolve(p) : path.join(home, "Projects");
}

/** What `dir` is by its own .git, with no Git run in it: "repo" for a main checkout, "plain" for a folder Git knows nothing
 *  of, else "other" (a worktree, a submodule, a bare repo, a .git that isn't one, a folder that can't be read). An empty
 *  .git folder is nothing to Git (T1067: Codex's sandbox leaves one), but one closed to this user may be a repo. */
export function kindOf(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return "other";
    const has = (f) => fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false }), git = has(".git");
    if (git?.isDirectory() && fs.existsSync(path.join(dir, ".git", "HEAD"))) return "repo";
    const none = !git || (git.isDirectory() && !has(".git/HEAD") && !fs.readdirSync(path.join(dir, ".git")).length); // a closed one throws
    return !none || bare(has) ? "other" : "plain";
  } catch { return "other"; }
}
/** Why kindOf calls `dir`, one this user can open, "other", in words that go on from "it’s"/"it" (T1068): from the same files, with no Git run. */
function gitProblem(dir) {
  try {
    const has = (f) => fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false }), git = has(".git");
    if (bare(has)) return "it’s only a repo’s history, with none of its files to work on";
    let to = path.join(dir, ".git");
    if (git?.isDirectory()) fs.accessSync(to, fs.constants.R_OK | fs.constants.X_OK);
    else if (git?.isFile() && git.size < 5000) to = path.resolve(dir, /^gitdir: (.+)/.exec(fs.readFileSync(to, "utf8"))?.[1].trim() ?? ".git"); // it says where they are
    const there = (f) => fs.statSync(path.join(to, f), { throwIfNoEntry: false });
    if (!there("HEAD")) return "its Git files are broken";
    return there("commondir") ? "it’s another copy of a repo you have elsewhere" : "its Git files aren’t in the usual place";
  } catch { return "its Git files can’t be read"; }
}
const bare = (has) => !!has("HEAD") && !!(has("objects") || has("commondir"));
/** Whether Git keeps something in `dir` itself; an empty .git folder is nothing to it, and one closed to this user may be a repo. */
function gitAt(dir) {
  const has = (f) => fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false }), git = has(".git");
  const head = () => { try { return has(".git/HEAD"); } catch { return true; } };
  return !!(git && (!git.isDirectory() || head())) || bare(has);
}
/** A folder in `dir`, or in one of those, that Git keeps something in, by its path from there, or "": what holds repos is
 *  where they're kept, and Git started there would take each of them for a file of its own. */
function repoIn(dir, skip, deep = 2) {
  const all = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules").map((d) => d.name);
  const here = all.find((f) => { try { return gitAt(path.join(dir, f)) && !skip(path.join(dir, f)); } catch { return false; } }); // one that's closed to this user is only passed over
  if (here || deep < 2) return here ?? "";
  for (const f of all) try { const under = repoIn(path.join(dir, f), skip, deep - 1); if (under) return `${f}/${under}`; } catch {}
  return "";
}
/** The nearest folder from `at` up that Git keeps something in, or "". Not the home folder's own or one above it, unless
 *  `all`: settings kept in Git there don't make every folder part of a project. */
function repoAround(at, home, all) {
  for (let up = at; ; up = path.dirname(up)) {
    if (!all && up === home) return "";
    if (gitAt(up)) return up;
    if (up === path.dirname(up)) return "";
  }
}

/** Ringmaster's own folders, and its projects' folders of members' worktrees. */
function ours(machine, home, env) {
  const own = [env.RINGMASTER_HARNESS || path.join(home, ".local/share/ringmaster"), env.RINGMASTER_STATE_ROOT || path.join(home, ".local/state/ringmaster"), path.join(home, ".config/ringmaster"), env.RINGMASTER_USAGE_DIR, machine?.previewsDir];
  const roots = (Array.isArray(machine?.projects) ? machine.projects : []).filter((p) => typeof p === "string");
  const teams = roots.map((root) => [real(root), real(projectPaths(root).team)]).filter(([root, team]) => !under(root, team)).map(([, team]) => team);
  return { own: own.filter((p) => typeof p === "string" && p).map(real), teams, file: real(env.RINGMASTER_CONFIG || path.join(home, ".config/ringmaster/config.json")) };
}

const hidden = (at, home) => (under(at, home) ? path.relative(home, at) : at).split(path.sep).some((s) => s.startsWith("."));

/**
 * Why the folder `at`, a real path, can't be used, in words that go on from "it’s"/"it", or "" when it can. `use`: "look",
 * to look for projects in; "repo", a Git repo to add; "plain", a folder to start Git in; "new", one to be made. This user
 * must own it and be able to write in it; never / or the home folder (which may be looked in), nothing hidden, nothing of
 * Ringmaster's own, nothing inside a repo; and no Git started around one. `kept`: what `ours` says, for one who asks of many.
 */
export function problem(at, use, { machine = {}, home = homedir(), env = process.env, kept } = {}) {
  const look = use === "look";
  if (at === path.parse(at).root) return "it’s the top of the whole disk";
  if (!look && under(home, at)) return "it holds your home folder";
  if (hidden(at, home)) return "it’s hidden, or in a hidden folder";
  const { own, teams, file } = kept ?? ours(machine, home, env);
  if (own.some((p) => under(at, p) || (!look && under(p, at))) || (!look && under(file, at))) return "Ringmaster keeps its own files there";
  if (teams.some((p) => under(at, p))) return "a project’s workers have their folders there";
  try {
    if (use !== "new") {
      const is = fs.statSync(at), { R_OK, W_OK, X_OK } = fs.constants;
      if (!is.isDirectory()) return "it isn’t a folder";
      if (process.getuid && is.uid !== process.getuid()) return "it belongs to someone else on this computer";
      try { fs.accessSync(at, R_OK | W_OK | X_OK); } catch { fs.accessSync(at, R_OK | X_OK); return "you can’t write in it"; } // or it can't be read, as below
    }
    const around = repoAround(look ? at : path.dirname(at), home, use === "plain" || use === "new");
    if (around) return around === at ? "it’s a Git repo itself" : `it’s inside another Git repo, ${short(around, home)}`;
    let crew = false; // workers' repos are in it: said only when none of the person's own is
    const holds = use === "plain" ? repoIn(at, (f) => teams.some((p) => under(f, p)) && (crew = true)) : "";
    if (holds) return `there’s a Git repo in it, ${holds}. Look in this folder to add that one`;
    if (crew) return "a project’s workers have their folders there";
  } catch { return "it can’t be read"; }
  return "";
}

/** The folder a person named, `typed` (all of its path, or from ~), followed to where it leads: { at, where } or { error }. */
export function find(typed, home = homedir()) {
  if (typeof typed !== "string" || typed.length > 4096 || typed.includes("\0") || !/^(~?\/|~$)/.test(typed.trim())) return { error: "Give the folder’s full path, from ~/ or /" };
  const p = path.resolve(expand(typed.trim(), home)), none = { error: `There’s no folder at ${short(p, home)}` };
  try {
    const at = fs.realpathSync.native(p);
    return fs.statSync(at).isDirectory() ? { at, where: short(at, home) } : none;
  } catch { return none; }
}
/** The folder projects are looked for in, `typed` or this computer's own: { at, where }, with `missing` when it isn't there
 *  yet (only ~/Projects itself: a new project makes it), or { where, error } for one that can't be looked in. */
export function place(typed, { machine = {}, home = homedir(), env = process.env } = {}) {
  const usual = path.join(home, "Projects"), dir = typed ?? projectsFolder(machine, home), spot = find(dir, home);
  if (spot.error) return typeof dir === "string" && path.resolve(expand(dir.trim(), home)) === usual && !fs.lstatSync(usual, { throwIfNoEntry: false }) ? { at: usual, where: "~/Projects", missing: true } : { where: typeof dir === "string" ? short(dir, home) : "", ...spot };
  const why = problem(spot.at, "look", { machine, home, env });
  return why ? { where: spot.where, error: `Ringmaster can’t look in ${spot.where}: ${why}` } : spot;
}

/** The folders directly in `at` that aren't hidden, by name, each { folder, root, kind, leads?, why? }: a link by where it leads
 *  (`leads`), unless that is in `at` too. `why`: it can't be used for `use`, and the reason, a sentence (T1068); a repo of
 *  `at`'s own always can. One that is hidden, Ringmaster's own or workers' isn't here at all; `served`: the roots of projects
 *  whose workers count for that, besides those this computer's settings list. */
export function inside(at, use, { machine = {}, home = homedir(), env = process.env, served = [] } = {}) {
  const seen = new Set(), kept = ours(machine, home, env); // two links may lead to one folder
  kept.teams.push(...ours({ projects: served }, home, env).teams);
  const of = { machine, home, env, kept }, unnamed = (root) => hidden(root, home) || [...kept.own, ...kept.teams].some((p) => under(root, p));
  return fs.readdirSync(at, { withFileTypes: true }).filter((d) => !d.name.startsWith(".") && (d.isDirectory() || d.isSymbolicLink())).flatMap((d) => {
    const root = d.isDirectory() ? path.join(at, d.name) : real(path.join(at, d.name)), link = !d.isDirectory();
    if (link && (path.dirname(root) === at || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory())) return [];
    if (link && (seen.has(root) || !seen.add(root))) return [];
    const kind = kindOf(root), row = { folder: path.basename(root) || root, root, kind, ...(link && { leads: short(root, home) }) };
    const above = link && path.dirname(root) !== root && problem(path.dirname(root), "look", of); // it is added from there, so that must do too
    const why = above ? `it’s really in ${short(path.dirname(root), home)}, where Ringmaster can’t look`
      : kind === "other" ? problem(root, "repo", of) || gitProblem(root)
      : link || kind === "plain" ? problem(root, kind === "repo" ? "repo" : use, of) : "";
    return !why ? [row] : unnamed(root) ? [] : [{ ...row, why: why[0].toUpperCase() + why.slice(1) }];
  }).sort((a, b) => a.folder.localeCompare(b.folder, undefined, { numeric: true, sensitivity: "base" }));
}

/** What the page's folder browser shows of `typed` (this computer's own folder, or home, when left out): { ok, where, up,
 *  folders }, or { ok: false, error }. `up`: the folder above, null where that can't be looked in; `git`: a repo, so not
 *  one to look in. */
export function browse(typed, { home = homedir(), ...of } = {}) {
  home = real(home);
  let spot = place(typed, { home, ...of });
  if (typed === undefined && (spot.error || spot.missing)) spot = place("~", { home, ...of });
  if (spot.missing) return { ok: false, error: `There’s no folder at ${spot.where}` };
  if (spot.error) return { ok: false, error: spot.error };
  const above = path.dirname(spot.at);
  try {
    return { ok: true, where: spot.where, up: problem(above, "look", { home, ...of }) ? null : short(above, home), folders: inside(spot.at, "look", { home, ...of }).filter((f) => !f.why).map(({ folder, kind, leads }) => ({ folder, ...(kind === "repo" && { git: true }), ...(leads && { leads }) })) };
  } catch { return { ok: false, error: `${spot.where} can’t be read` }; }
}

/** Why a new project's folder can't be called `name`, in words, or "". No spaces: the PC's jobs put the name in commands. */
export function folderNameProblem(name) {
  if (typeof name !== "string" || !name) return "Give the project a name";
  if (name.length > 60) return "Keep the name to 60 characters";
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*$/u.test(name) && !name.endsWith(".") ? "" : "Use letters, numbers, dots and dashes only, starting with a letter or number";
}

/** What Git needs for a first commit and doesn't know yet, of "name" and "email", read outside any repo: what a new one sees. */
export async function unknownWho(exec) {
  const missing = [];
  for (const k of ["name", "email"]) { const r = await exec("git", ["-C", "/", "config", "--get", `user.${k}`]); if (r.code !== 0 || !r.out.trim()) missing.push(k); }
  return missing;
}
/** The Git commands that start a repo on main with an empty first commit (T282): `ringmaster team` branches from main, so a
 *  worker can start, and no file is added behind the person's back. `who`: { name?, email? }, kept in this repo's settings.
 *  Each is its words, and a value of the person's own. */
const starting = (who) => [["init -b main"], ...["name", "email"].filter((k) => who[k]).map((k) => [`config user.${k}`, who[k]]), ["commit --allow-empty -m", "Start the project"]];
/** Those as git's arguments, and as the one line terminal setup shows and runs (`make`: the folder too). */
export const gitStart = (dir, who = {}) => starting(who).map(([words, value]) => ["-C", dir, ...words.split(" "), ...(value === undefined ? [] : [value])]);
export const gitStartLine = (dir, who = {}, make = false) => [...(make ? [`mkdir -p ${shq(dir)}`] : []), ...starting(who).map(([words, value]) => `git -C ${shq(dir)} ${words}${value === undefined ? "" : ` ${shq(value)}`}`)].join(" && ");
/** What commits a person's own files in the repo at `root`, once they have looked them over. */
export const filesCommand = (root, home = homedir()) => `cd ${shPath(root, home)} && git add . && git commit -m "Add my files"`;
