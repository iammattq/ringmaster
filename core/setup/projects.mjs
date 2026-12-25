// The projects this computer could have (T959): the git repos in the folder terminal setup starts from, and adding one
// the way `ringmaster init` does, for the board. Terminal setup (flow.mjs) asks for a folder instead and runs the same init.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bareRepo } from "../knowledge.mjs";
import { badName, projectPaths } from "../paths.mjs";
import { shWord } from "./quote.mjs";
import { readJson } from "../queue-lib.mjs";
import { chosen, commitCommand, nameProblem, networkNames, recorded, runsOn } from "./computer.mjs";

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
 * adds only what it misses. Such a one has `settings`, and `runsOn` when they name another computer than this one (T961;
 * `machine`: its settings).
 * @returns {{ folder: string, project: string | null, settings?: true, runsOn?: string }[]}
 */
export function repos(served, home = homedir(), machine = {}) {
  const at = path.join(home, PROJECTS_FOLDER.slice(2)), known = new Map(served.map((p) => [real(p.root), p.name]));
  let found;
  try { found = fs.readdirSync(at, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  return found.filter((d) => d.isDirectory() && !d.name.startsWith(".") && isRepo(path.join(at, d.name)))
    .map((d) => {
      const root = path.join(at, d.name), project = known.get(real(root)) ?? null, away = project === null ? runsOn(root, machine) : null;
      return { folder: d.name, project, ...(project === null && fs.existsSync(path.join(root, ".ringmaster/config.json")) && { settings: true }), ...(away && { runsOn: away }) };
    })
    .sort((a, b) => a.folder.localeCompare(b.folder, undefined, { numeric: true, sensitivity: "base" }));
}

/** The environment init runs with: nothing in it says which project or repo, since its folder does. */
const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)|RINGMASTER_PROJECT(_CONFIG(_ROOT)?)?)$/.test(k)));
const run = (cmd, args, opts) => new Promise((done) => execFile(cmd, args, { encoding: "utf8", timeout: 60_000, ...opts }, (e, out, err) => done({ ok: !e, code: e ? e.code : 0, out: String(out), err: String(err) })));

/**
 * What a repo's own files say its project is, { name, data }, or null when they aren't plain ones that stay in it: a data
 * folder elsewhere, a link or a pipe among its Ringmaster files, a file with a second name (T975: a hard link, which may be
 * outside; a data folder's own Git objects have them after a local clone, and are never written to), or Git's settings or
 * hooks kept in another place. Init and
 * the board would follow those out of the repo. Read here rather than with projectPaths, which the server's own settings
 * can point at another config.
 */
function ownFiles(root) {
  const kind = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
  const alone = (p) => fs.lstatSync(p).nlink === 1 || p.includes(path.join(path.sep, ".git", "objects", path.sep));
  const plain = (p) => { const s = kind(p); return !s || (s.isFile() && alone(p)) || (s.isDirectory() && fs.readdirSync(p, { withFileTypes: true, recursive: true }).every((e) => e.isDirectory() || (e.isFile() && alone(path.join(e.parentPath, e.name))))); };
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

/** Whether init's push check would write only inside the repo at `root` (T975): the hooks folder Git uses there, and a
 *  pre-push in it, with every link followed. A folder the person set for all their repos is their own to have elsewhere. */
async function ownHooks(root, env) {
  const r = await run("git", ["-C", root, "config", "--show-scope", "--type=path", "--get", "core.hooksPath"], { env });
  if (!r.ok && r.code !== 1) return false; // 1: not set
  const [scope, set = ""] = r.out.replace(/\n$/, "").split("\t");
  if (path.isAbsolute(set) && !["local", "worktree"].includes(scope)) return true;
  const inside = (p) => {
    if (!fs.lstatSync(p, { throwIfNoEntry: false })) return inside(path.dirname(p));
    try { return (fs.realpathSync(p) + path.sep).startsWith(root + path.sep); } catch { return false; } // a link to nothing yet
  };
  const dir = path.resolve(root, set || ".git/hooks");
  return inside(dir) && inside(path.join(dir, "pre-push"));
}

/** Text a repo wrote, on one line and with nothing hidden: control, direction and blank-looking characters by their codes. */
const seen = (s) => String(s).replace(/\n/g, "\\n").replace(/[\p{C}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]|(?! )\p{Zs}/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

/**
 * The commands that come with the repo at `root` and that Ringmaster would run on this computer or the PC (T975): those its
 * config names, those of the servers it gives its members, and the checks of the items in its queue.
 * { commands: [{ when, run }], agree, odd }, where `agree` stands for exactly this list: a yes to it is no yes to another. Nothing to ask ("" and []) for a repo with none, and for one that
 * `projects`, the machine's list, has already. `data`: its data folder, when no config says it yet. `odd`: the setting that
 * isn't written as its runner expects, or is blank where the runner would still use it, "" for none. A runner makes text of a list ("install": ["x"] runs x), so what one
 * would run can't be shown for sure, and the repo isn't added.
 */
export function repoCommands(root, projects = [], data = undefined) {
  if (projects.some((p) => typeof p === "string" && real(p) === real(root))) return { commands: [], agree: "", odd: "" };
  const at = projectPaths(root), c = at.config ?? {}, raw = [];
  let odd = "";
  const text = (key, v) => { if (v == null || typeof v === "string") return v?.trim() ? v : ""; odd ||= key; return ""; };
  const list = (key, v) => { if (v == null || Array.isArray(v)) return v ?? []; odd ||= key; return []; };
  // for a script's path or a folder's name, which a runner uses blank too: node on "" is the project's folder, so its index.js
  const must = (key, v) => { const t = text(key, v); if (!t) odd ||= key; return t; };
  text("dataDir", c.dataDir);
  const add = (when, key, v, before = "") => { const run = text(key, v); if (run) raw.push({ when, run: before + run }); };
  for (const w of list("extraWatch", c.extraWatch)) add("Every few minutes, without asking you", "extraWatch", must("extraWatch", w), "node ");
  for (const g of list("extraGuards", c.extraGuards)) add("Each time the PM stops", "extraGuards", must("extraGuards", g), "node ");
  add(c.deployInstall && c.deploy ? "When a member starts, and when you press Deploy" : "When a member starts", "install", c.install);
  // the servers in its .mcp.json, in members' sessions only with memberMcp (core/team.sh): the command that starts one, and
  // the one Claude Code runs for the headers of one with an address
  const word = (v) => shWord(typeof v === "string" ? v : JSON.stringify(v) ?? "");
  const servers = c.memberMcp === true ? readJson(root + "/.mcp.json", {})?.mcpServers : null;
  for (const s of Object.values(servers && typeof servers === "object" ? servers : {})) {
    if (s?.headersHelper) add("When a member starts", ".mcp.json", typeof s.headersHelper === "string" ? s.headersHelper : JSON.stringify(s.headersHelper));
    if (s?.command) add("When a member starts", ".mcp.json", [...Object.entries(s.env ?? {}).map(([k, v]) => `${k}=${word(v)}`), word(s.command), ...[s.args ?? []].flat().map(word)].join(" "));
  }
  add("Before a test or build job, on whichever computer runs it", "heavy.install", c.heavy?.install);
  add("To reach the PC", "heavy.pc", c.heavy?.pc, "ssh ");
  // the PC's script has the project's folder there as it is, so more than a plain name would run too (core/heavy.mjs `repo`)
  const name = text("name", c.name), there = c.heavy?.repo ? must("heavy.repo", c.heavy.repo) : name;
  if (there && there !== path.basename(root) && !/^\w[\w.-]*$/.test(there)) add("In the script of each job on the PC", "heavy.repo", there);
  add("When the iPhone app is built", "ios.build", c.ios?.build);
  for (const k of ["fastChecks", "touchedTests", "prTestsCmd"]) add("When a branch is checked", k, c[k]);
  for (const l of list("localChecks", c.localChecks)) add("When a branch is checked", "localChecks", l?.run);
  add("Before work is merged", "suite", c.suite);
  add("When you press Deploy", "deploy", c.deploy);
  // the queue's own runner takes nothing but text
  const queued = readJson((data ?? at.data) + "/decisions.json", {})?.run;
  for (const r of Array.isArray(queued) ? queued : []) if (typeof r?.verify === "string") add("When you answer Done to an item in its queue", "verify", r.verify);
  const agree = raw.length ? crypto.createHash("sha256").update(JSON.stringify(raw)).digest("hex").slice(0, 12) : "";
  return { commands: raw.map(({ when, run }) => ({ when, run: seen(run) })), agree, odd };
}
/** `commands` with each `when` once: [when, its commands]. */
export const byWhen = (commands) => [...new Set(commands.map((c) => c.when))].map((when) => [when, commands.filter((c) => c.when === when).map((c) => c.run)]);

/** The Git checks init couldn't turn on, by its own lines (`out`), in words for the page: a sentence each. */
const DOES = { push: "Push check, which keeps private data from being pushed", rule: "Rule check, which keeps a Knowledge rule from changing until you approve it" };
const checksOff = (out) => [...out.matchAll(/^ {2}WARNING: the (push|rule) check isn't on: ([^(\n]*)/gm)].map(([, which, why]) => `${DOES[which]}: ${why.trim().replaceAll("'", "’")}.`);

/** The projects the machine's config `file` lists, there or not: [] with no file, null when it can't be read as one. */
export function listed(file, log = console.error) {
  try {
    const settings = JSON.parse(fs.readFileSync(file, "utf8")), { projects = [] } = settings;
    if (Array.isArray(projects) && typeof settings === "object" && !Array.isArray(settings)) return projects;
    log(`board: ${file} can't be read: ${Array.isArray(projects) ? "it holds no settings" : "its projects aren't a list"}`);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    log(`board: ${file} can't be read: ${e.message}`);
  }
  return null;
}
export const UNREADABLE = "This computer’s Ringmaster settings can’t be read: the board’s log says why";

/**
 * Adds `folder`, one of `repos`' own names (never a path), with `ringmaster init`: only missing files, and its line in
 * the machine's config. `computer` names this computer, for a new project on one with no name yet; a project that runs on
 * another computer is added only with `anyway` (T961). Resolves { ok, root }, with `warning` naming each Git check that isn't
 * on, and `commit`, the command that tells other computers, when its new settings name this one; or { ok: false, error }, in
 * words for the page. One that brings commands of its own (repoCommands) is added only with their `agree`: without it, or
 * with another list's, the reply has `commands` and `agree` too. `log` hears the rest.
 */
export async function addProject(folder, served, { computer, anyway = false, agree, home = homedir(), env = process.env, log = console.error } = {}) {
  const no = (error) => ({ ok: false, error });
  const repo = typeof folder === "string" ? repos(served, home).find((r) => r.folder === folder) : undefined;
  if (!repo) return no(`That isn’t a Git repo in ${PROJECTS_FOLDER.slice(0, -1)}`);
  if (repo.project !== null) return no(`${folder} is already set up`);
  const at = real(path.join(home, PROJECTS_FOLDER.slice(2))), root = real(path.join(at, folder)), clean = cleanEnv(env);
  // the folder listed, not a link put in its place since
  if (root !== path.join(at, folder)) return no(`That isn’t a Git repo in ${PROJECTS_FOLDER.slice(0, -1)}`);
  // init reads a machine config it can't parse as an empty one, and would write that over the projects in it
  // `file` in full: init runs in the repo, where a relative one would be another file (T975)
  const file = path.resolve(env.RINGMASTER_CONFIG || path.join(home, ".config/ringmaster/config.json"));
  if (!listed(file, log)) return no(UNREADABLE);
  let machine = {};
  try { machine = JSON.parse(fs.readFileSync(file, "utf8")); } catch {} // none yet: listed said so
  const away = runsOn(root, machine);
  if (away && anyway !== true) return no(`${folder} already runs on ${away}, with its own board and PM`);
  const naming = computer !== undefined && !repo.settings && !chosen(machine), called = typeof computer === "string" ? computer.trim() : "";
  const wrong = naming ? nameProblem(called, machine, await networkNames(machine)) : "";
  if (wrong) return no(wrong);
  // the board would serve the project by that config, not by the one looked at here (T975, projectPaths)
  if (env.RINGMASTER_PROJECT_CONFIG && (!env.RINGMASTER_PROJECT_CONFIG_ROOT || path.resolve(env.RINGMASTER_PROJECT_CONFIG_ROOT) === root)) return no("This board was started with a project config from another place, so it can’t add projects. Run ringmaster init in the repo’s folder");
  const top = await run("git", ["-C", root, "rev-parse", "--show-toplevel"], { env: clean });
  if (!top.ok || real(top.out.trim()) !== root) { log(`board: git can't read ${root}: ${top.err.trim() || top.out.trim()}`); return no(`Git can’t read ${folder}: the board’s log says why`); }
  const own = ownFiles(root);
  if (!own || !(await ownHooks(root, clean))) return no(`${folder} can’t be added from the board: its Ringmaster or Git files aren’t plain ones in its own folder. Run ringmaster init there`);
  const { name, data } = own;
  if (bareRepo(data)) return no(`${folder} can’t be added: its data folder is a bare Git repo, and Git would run commands that repo’s settings name`);
  if (badName(root, name)) return no(`${folder} can’t be added under the name in its .ringmaster/config.json: a name has no slash`);
  // the board's addresses go by name: a second project with one would open the first
  if (served.some((p) => p.name === name)) return no(`There’s already a project called ${name}. Give this one another name in its .ringmaster/config.json`);
  const { odd, ...ask } = repoCommands(root, listed(file, log) ?? []);
  if (odd) return no(`${folder} can’t be added: “${odd}” in its .ringmaster/config.json is blank or isn’t plain text, so what it would run can’t be shown`);
  if (ask.commands.length && agree !== ask.agree) return { ...no(agree === undefined ? `${folder} brings commands of its own. Reload the board to see them first` : `${folder}’s commands have changed since you looked. These are the ones it has now`), ...ask };
  const init = await run(process.execPath, [INIT, ...(naming ? ["--computer", called] : []), ...(away ? ["--anyway"] : []), ...(ask.agree ? ["--agree", ask.agree] : [])], { cwd: root, env: { ...clean, RINGMASTER_PROJECT: root, RINGMASTER_CONFIG: file } });
  const off = init.ok ? checksOff(init.out) : [];
  const warning = off.length ? `${folder} is set up, but ${off.length === 1 ? "one Git check isn’t" : "two Git checks aren’t"} on. ${off.join(" ")}` : "";
  if (!init.ok || warning) log(`board: ringmaster init in ${root}: ${(init.err + init.out).trim()}`);
  const commit = !repo.settings && recorded(root) ? commitCommand(root, home) : "";
  return init.ok ? { ok: true, root, ...(warning ? { warning } : {}), ...(commit ? { commit } : {}) } : no(`${folder} couldn’t be added: the board’s log says why`);
}
