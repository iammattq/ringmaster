// The projects this computer could have (T959): the git repos in the folder terminal setup starts from, and adding one
// the way `ringmaster init` does, for the board; since T1058 also a folder that isn't in Git yet, and a new one (folders.mjs
// has the paths and the Git start). Terminal setup (flow.mjs) asks for a folder instead and runs the same init.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bareRepo } from "../knowledge.mjs";
import { read as machineNow, set as setMachine } from "../machine.mjs";
import { badName, CONFIG, MACHINE_FILE, PROJECT, projectPaths, TEAM } from "../paths.mjs";
import { led, publicRepoProblem } from "../publish.mjs";
import { shWord } from "./quote.mjs";
import { isMain, readJson } from "../queue-lib.mjs";
import { isTree } from "../tree-git.mjs";
import { chosen, commitCommand, nameProblem, networkNames, recorded, runsOn } from "./computer.mjs";
import { folderNameProblem, gitStart, inside as foldersIn, kindOf, place, problem, unknownWho } from "./folders.mjs";

const INIT = fileURLToPath(new URL("../init.mjs", import.meta.url));
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/**
 * What can be added from the folder `place` found (`spot`; by itself, this computer's own), by name: `repos`, the git repos
 * directly in it, each with the name it is served under when it is a project already (`served`: the board's { name, root }),
 * else null; and `folders`, those Git knows nothing of. No git runs here: a listed repo's own settings can name commands
 * that git would run. One set up once but not on this board counts as new: init adds only what it misses. Such a one has
 * `settings`, and `runsOn` when they name another computer than this one (T961; `machine`: its settings). A link has
 * `leads`, the folder it leads to. `cant`, when there are any (T1068): the other folders in it, each with `why` it can't be
 * added, for the page to find by name.
 * @returns {{ repos: { folder: string, project: string | null, settings?: true, runsOn?: string, leads?: string }[], folders: { folder: string, settings?: true, runsOn?: string, leads?: string }[], cant?: { folder: string, why: string, leads?: string }[] }}
 */
export function addable(served, home = homedir(), machine = {}, env = process.env, spot = place(undefined, { machine, home: real(home), env })) {
  if (spot.error || spot.missing) return { repos: [], folders: [] };
  const known = new Map(served.map((p) => [real(p.root), p.name]));
  const found = foldersIn(spot.at, "plain", { machine, home: real(home), env, served: served.map((p) => p.root) }).map((f) => ({ ...f, project: known.get(f.root) ?? null }));
  // each root is where it really is already; one whose .git has gone, say, is still a project
  const cant = found.filter((f) => f.why || (f.project !== null && f.kind !== "repo")).map(({ folder, project, why, leads }) => ({ folder, why: project !== null ? "It’s already set up" : why, ...(leads && { leads }) }));
  const all = found.filter((f) => !f.why).map(({ folder, root, kind, leads, project }) => {
    const away = project === null ? runsOn(root, machine) : null;
    return { kind, row: { folder, project, ...(project === null && fs.existsSync(path.join(root, ".ringmaster/config.json")) && { settings: true }), ...(away && { runsOn: away }), ...(leads && { leads }) } };
  });
  return { repos: all.filter((f) => f.kind === "repo").map((f) => f.row), folders: all.filter((f) => f.kind === "plain" && f.row.project === null).map(({ row: { project, ...row } }) => row), ...(cant.length && { cant }) };
}
/** `list`, addable's, with `github` on each project of the board's that has no remote, so it can be put on GitHub (T1075). Git runs in those only: they
 *  are agreed to, and the board runs it there already. */
export async function withGitHub(list, served, env = process.env) {
  const none = async ({ project }) => { const at = project !== null && served.find((p) => p.name === project), r = at && (await run("git", ["-C", at.root, "remote"], { env: { ...cleanEnv(env), ...NO_FETCH } })); return !!r && r.ok && !r.out.trim(); };
  return { ...list, repos: await Promise.all(list.repos.map(async (r) => ((await none(r)) ? { ...r, github: true } : r))) };
}
/** Its git repos alone. */
export const repos = (served, home, machine, env) => addable(served, home, machine, env).repos;

/** The environment init runs with: nothing in it says which project or repo, since its folder does. */
const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)|RINGMASTER_PROJECT(_CONFIG(_ROOT)?)?)$/.test(k)));
/** For a read in a repo that isn't agreed to yet: a partial clone fetches what it lacks, by a command its settings can name (tree-git.mjs). */
const NO_FETCH = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };
const run = (cmd, args, opts) => new Promise((done) => execFile(cmd, args, { encoding: "utf8", timeout: 60_000, ...opts }, (e, out, err) => done({ ok: !e, code: e ? e.code : 0, out: String(out), err: String(err) })));

/**
 * What a repo's own files say its project is, { name, data }, or null when they aren't plain ones that stay in it: a data
 * folder elsewhere, a link or a pipe among its Ringmaster files, a file with a second name (T975: a hard link, which may be
 * outside; a data folder's own Git objects have them after a local clone, and are never written to), or Git's settings or
 * hooks kept in another place. Init and
 * the board would follow those out of the repo. Read here rather than with projectPaths, which the server's own settings
 * can point at another config. `git`: false for a folder Git isn't started in yet (T1058).
 */
function ownFiles(root, git = true) {
  const kind = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
  const alone = (p) => fs.lstatSync(p).nlink === 1 || p.includes(path.join(path.sep, ".git", "objects", path.sep));
  const plain = (p) => { const s = kind(p); return !s || (s.isFile() && alone(p)) || (s.isDirectory() && fs.readdirSync(p, { withFileTypes: true, recursive: true }).every((e) => e.isDirectory() || (e.isFile() && alone(path.join(e.parentPath, e.name))))); };
  const file = path.join(root, ".ringmaster", "config.json"), at = path.join(root, ".git");
  try {
    if (!["knowledge", ".ringmaster"].every((d) => plain(path.join(root, d)))) return null;
    if (git && (!kind(path.join(at, "config"))?.isFile() || kind(path.join(at, "commondir")) || !(kind(path.join(at, "hooks"))?.isDirectory() ?? true))) return null;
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

/** What's wrong with a config's `teamDir`, "" for nothing (T996): members' worktrees are made in it, so it can't be read as
 *  an option, be in the project (its own files could be there already as a repo with commands), or be among Git's settings. */
function teamDirProblem(root, dir, home, env) {
  if (!dir) return "";
  const not = (why) => `"teamDir" in its .ringmaster/config.json ${why}`;
  if (typeof dir !== "string" || !dir.trim() || dir.trim().startsWith("-") || /\p{C}/u.test(dir)) return not("isn't a folder's path");
  const under = (p, top) => (p + path.sep).startsWith(top + path.sep), at = path.resolve(root, dir);
  const theirs = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "git");
  for (const p of [at, led(at)]) {
    if (p.split(path.sep).some((s) => s.toLowerCase() === ".git") || under(p, theirs) || under(p, led(theirs))) return not("leads into a folder where Git keeps its settings");
    if (under(p, root) || under(p, led(root))) return not("is inside the project: members' folders go beside it");
  }
  return "";
}
/** The setting in the config `c` of the repo at `root` that Git or Claude Code would take for something else (T996), in
 *  words; "" when all are fine. Asked before a project is added, and before each member starts (team.sh). */
export function settingProblem(root, c, { home = homedir(), env = process.env } = {}) {
  const tools = c?.allowedTools ?? [], not = (why) => `"allowedTools" in its .ringmaster/config.json ${why}`;
  if (!Array.isArray(tools) || tools.some((t) => typeof t !== "string")) return not("isn't a list of plain text");
  if (tools.some((t) => /\p{C}/u.test(t))) return not("has one with a hidden character in it"); // bash drops a NUL, and what follows could be an option
  if (tools.some((t) => t.trim().startsWith("-"))) return not('has one starting with "-", which Claude Code would take as an option');
  return teamDirProblem(root, c?.teamDir, home, env) || publicRepoProblem(c?.publicRepo, root);
}
/** The bare Git repo that adding the project at `root` would run git in, "" for none: at each of its data folders or
 *  their knowledge/, or at the project's own knowledge/ (T996). */
export const bareIn = (root, datas) => [...datas, ...[root, ...datas].map((d) => path.join(d, "knowledge"))].map(bareRepo).find(Boolean) ?? "";

/** The folder on the way to the data folder `data`, or to where Knowledge is kept, that has a .git of its own, or "" (T1058).
 *  Ringmaster commits there with that one's hooks and settings; any .git at all, since one that isn't a repo yet becomes it. */
function ownGitIn(root, data) {
  const steps = path.relative(root, data).split(path.sep), way = steps.map((_, i) => steps.slice(0, i + 1).join("/"));
  // a plain file called knowledge has nothing in it
  const git = (d) => { try { return fs.lstatSync(path.join(root, d, ".git"), { throwIfNoEntry: false }); } catch (e) { if (e.code === "ENOTDIR") return undefined; throw e; } };
  return [...new Set([".ringmaster", ...way, "knowledge", ".ringmaster/knowledge", `${way.at(-1)}/knowledge`])].find(git) ?? "";
}

/**
 * What comes with the repo at `root` and Ringmaster would run or use on this computer or the PC (T975): the commands its
 * config names, those of the servers it gives its members, the tools its members may use unasked (T996), the folder theirs go
 * in (T998), and with `queue` the checks of the items in its queue. { raw: [{ when, run }], odd, prints }, where `prints` has
 * each setting's fingerprint (not the queue's): of the values as they are written, in any order, so other words here are no change to it. One
 * that isn't written as its runner expects has one too.
 */
function brings(root, data, queue) {
  const at = projectPaths(root), c = at.config ?? {}, raw = [], values = {};
  let odd = "";
  const keep = (key, v) => { (values[key] ??= []).push(JSON.stringify(v ?? null)); };
  const wrong = (key, v) => { odd ||= key; keep(key, v); };
  const text = (key, v) => { if (v == null || typeof v === "string") return v?.trim() ? v : ""; wrong(key, v); return ""; };
  const list = (key, v) => { if (v == null || Array.isArray(v)) return v ?? []; wrong(key, v); return []; };
  // for a script's path or a folder's name, which a runner uses blank too: node on "" is the project's folder, so its index.js
  const must = (key, v) => { const t = text(key, v); if (!t) wrong(key, v); return t; };
  text("dataDir", c.dataDir);
  const add = (when, key, v, before = "", written = v) => { const run = text(key, v); if (run) { raw.push({ when, run: before + run }); keep(key, written); } };
  for (const w of list("extraWatch", c.extraWatch)) add("Every few minutes, without asking you", "extraWatch", must("extraWatch", w), "node ");
  for (const g of list("extraGuards", c.extraGuards)) add("Each time the PM stops", "extraGuards", must("extraGuards", g), "node ");
  add(c.deployInstall && c.deploy ? "When a member starts, and when you press Deploy" : "When a member starts", "install", c.install);
  // the servers in its .mcp.json, in members' sessions only with memberMcp (core/team.sh): the command that starts one, and
  // the one Claude Code runs for the headers of one with an address
  const word = (v) => shWord(typeof v === "string" ? v : JSON.stringify(v) ?? "");
  const servers = c.memberMcp === true ? readJson(root + "/.mcp.json", {})?.mcpServers : null;
  for (const s of Object.values(servers && typeof servers === "object" ? servers : {})) {
    if (s?.headersHelper) add("When a member starts", ".mcp.json", typeof s.headersHelper === "string" ? s.headersHelper : JSON.stringify(s.headersHelper));
    if (s?.command) add("When a member starts", ".mcp.json", [...Object.entries(s.env ?? {}).map(([k, v]) => `${k}=${word(v)}`), word(s.command), ...[s.args ?? []].flat().map(word)].join(" "), "", [s.env, s.command, s.args]);
  }
  for (const t of list("allowedTools", c.allowedTools)) add("What members may run without asking", "allowedTools", t);
  // where it leads, so a link on the way that leads elsewhere now is a change too
  add("Members' folders go in", "teamDir", typeof c.teamDir === "string" && c.teamDir.trim() ? led(path.resolve(root, c.teamDir)) : c.teamDir);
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
  const queued = queue ? readJson((data ?? at.data) + "/decisions.json", {})?.run : [];
  for (const r of Array.isArray(queued) ? queued : []) if (typeof r?.verify === "string") add("When you answer Done to an item in its queue", "verify", r.verify);
  delete values.verify; // the team writes those all day, so one more or less is no change
  return { raw, odd, prints: Object.fromEntries(Object.entries(values).map(([key, v]) => [key, sha(JSON.stringify(v.sort()))])) };
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

/** Whether `projects`, the computer's list, has the one at `root`. */
const onList = (projects, root) => Array.isArray(projects) && projects.some((p) => typeof p === "string" && real(p) === real(root));

/**
 * What to ask before the repo at `root` is used here, by `machine`, this computer's settings: { commands: [{ when, run }],
 * agree, odd, changed, prints }, where `agree` stands for exactly this list: a yes to it is no yes to another. Nothing to ask
 * ("" and []) for a repo with none, and for a project it has already that brings what was agreed to (T998): `agreed` there has
 * each project's fingerprints as of the last yes, and `changed` names the settings that differ from them. One with none there
 * was added before they were kept, and counts as agreed to as it is. The queue's checks are asked about at the add only: the
 * team writes them all day.
 * `data`: its data folder, when no config says it yet. `odd`: the setting that isn't written as its runner expects, or is
 * blank where the runner would still use it, "" for none. A runner makes text of a list ("install": ["x"] runs x), so what
 * one would run can't be shown for sure, and the repo isn't added.
 */
export function agreement(root, { projects, agreed } = {}, data = undefined) {
  const known = onList(projects, root);
  const { raw, odd, prints } = brings(root, data, !known), was = known ? agreed?.[real(root)] : null;
  const changed = was && typeof was === "object" ? [...new Set([...Object.keys(was), ...Object.keys(prints)])].filter((k) => was[k] !== prints[k]) : [];
  if (known && !changed.length) return { commands: [], agree: "", odd: "", changed, prints };
  return { commands: raw.map(({ when, run }) => ({ when, run: seen(run) })), agree: raw.length ? sha(JSON.stringify(raw)).slice(0, 12) : "", odd, changed, prints };
}
/** agreement's list, code and `odd`: what a page asks with. */
export function repoCommands(root, projects = [], data = undefined, agreed = undefined) {
  const { commands, agree, odd } = agreement(root, { projects, agreed }, data);
  return { commands, agree, odd };
}
/** This computer's settings `machine` with what the project at `root` brings, `prints`, as agreed to. */
export const withAgreed = (machine, root, prints) => ({ ...machine, agreed: { ...machine.agreed, [real(root)]: prints } });
/** The settings `changed` names, in words. */
export const changedWords = (changed) => new Intl.ListFormat("en-GB").format(changed.map((k) => (k.startsWith(".") ? k : `"${k}"`)));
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

/** What Ringmaster's init adds that is for the repo to keep: the rest changes all day, and stays out of it. */
const KEPT = /^(\.ringmaster\/(config\.json|\.gitignore)|(.+\/)?(decided\.md|tasks\/\.gitkeep|knowledge\/index\.md))$/;
/** Why `v` can't be the name or email Git saves a commit under, or "". */
const whoProblem = (v) => (typeof v !== "string" || !v.trim() || v.length > 200 || /[\p{C}<>]/u.test(v) || v.trim().startsWith("-") ? "Git needs your name and your email for the first commit, each as plain text" : "");

/**
 * Adds `folder`, a name and never a path, in the folder `in` (left out, the one this computer's settings say), with
 * `ringmaster init`: only missing files, and its line in the machine's config. It must be a Git repo there, unless `start`
 * (T1058): then it is a folder Git knows nothing of, and Git is started in it first; or `make`: there is none of that name,
 * and it is made. `who`, { name?, email? }, is what Git needs for a first commit and doesn't know. A folder is where it says,
 * not a link: a link's row says where it leads.
 * `computer` names this computer, for a new project on one with no name yet; a project that runs on
 * another computer is added only with `anyway` (T961). Resolves { ok, root }, with `warning` naming each Git check that isn't
 * on, `commit`, the command that tells other computers, when its new settings name this one, `files` when there are
 * some that Git has none of yet, and `github` when it has no remote; or { ok: false, error }, in words for the page, which say what was made when
 * it stopped halfway. One that brings commands of its own (repoCommands) is added only with their `agree`: without it, or
 * with another list's, the reply has `commands` and `agree` too. In a repo it started itself the settings are committed
 * here. `log` hears the rest.
 */
export async function addProject(folder, served, { in: within, start = false, make = false, who = {}, computer, anyway = false, agree, home = homedir(), env = process.env, log = console.error } = {}) {
  home = real(home);
  let begun = ""; // what was made so far, in words: nothing is taken back
  const no = (error) => ({ ok: false, error: begun ? `${begun} It isn’t a project yet: ${error}` : error });
  // `file` in full: init runs in the repo, where a relative one would be another file (T975)
  const file = path.resolve(env.RINGMASTER_CONFIG || path.join(home, ".config/ringmaster/config.json"));
  let machine = {};
  try { machine = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch {} // none yet, or `listed` says so below
  const rules = { machine, home, env }, spot = place(within, rules), { at, where } = spot, begins = start || make;
  if (!at) return no(spot.error);
  const wrongName = make ? folderNameProblem(folder) : "";
  if (wrongName) return no(wrongName);
  const root = typeof folder === "string" && folder && !/^\.|[/\0]/.test(folder) ? path.join(at, folder) : "";
  // one there may be what an add that stopped halfway made: the list has it
  const taken = () => no(`There’s already something called ${folder} in ${where}. ${served.some((p) => real(p.root) === real(root)) ? "It’s already set up: open it from the list, or pick another name" : ["repo", "plain"].some((k) => kindOf(root) === k && !problem(root, k, rules)) ? "Add it from the list, or pick another name" : "Pick another name"}`);
  if (make) { if (fs.lstatSync(root, { throwIfNoEntry: false })) return taken(); }
  // the folder listed, not a link put in its place since, and still what the page said it was
  else if (!root || real(root) !== root || kindOf(root) !== (start ? "plain" : "repo")) return no(start && root ? `${folder} has changed since you looked. Pick it from the list again` : `That isn’t a Git repo in ${where}`);
  if (served.some((p) => real(p.root) === root)) return no(`${folder} is already set up`);
  const not = problem(root, make ? "new" : start ? "plain" : "repo", rules);
  if (not) return no(`${folder} can’t be ${make ? `made in ${where}` : "added"}: ${not}`);
  // init reads a machine config it can't parse as an empty one, and would write that over the projects in it
  if (!listed(file, log)) return no(UNREADABLE);
  const settings = fs.existsSync(path.join(root, ".ringmaster/config.json")), clean = cleanEnv(env);
  const away = runsOn(root, machine);
  if (away && anyway !== true) return no(`${folder} already runs on ${away}, with its own board and PM`);
  const naming = computer !== undefined && !settings && !chosen(machine), called = typeof computer === "string" ? computer.trim() : "";
  const wrong = naming ? nameProblem(called, machine, await networkNames(machine)) : "";
  if (wrong) return no(wrong);
  // the board would serve the project by that config, not by the one looked at here (T975, projectPaths)
  if (env.RINGMASTER_PROJECT_CONFIG && (!env.RINGMASTER_PROJECT_CONFIG_ROOT || path.resolve(env.RINGMASTER_PROJECT_CONFIG_ROOT) === root)) return no("This board was started with a project config from another place, so it can’t add projects. Run ringmaster init in the repo’s folder");
  const unread = async () => {
    const top = await run("git", ["-C", root, "rev-parse", "--show-toplevel"], { env: clean });
    if (top.ok && real(top.out.trim()) === root) return "";
    log(`board: git can't read ${root}: ${top.err.trim() || top.out.trim()}`);
    return `Git can’t read ${folder}: the board’s log says why`;
  };
  const notPlain = `${folder} can’t be added from the board: its Ringmaster or Git files aren’t plain ones in its own folder. Run ringmaster init there`;
  const cant = begins ? "" : await unread();
  if (cant) return no(cant);
  const own = ownFiles(root, !begins);
  if (!own || (!begins && !(await ownHooks(root, clean)))) return no(notPlain);
  const { name, data } = own;
  if (bareIn(root, [data])) return no(`${folder} can’t be added: its ${bareRepo(data) ? "data" : "knowledge"} folder is a bare Git repo, and Git would run commands that repo’s settings name`);
  const theirGit = start ? ownGitIn(root, data) : "";
  if (theirGit) return no(`${folder} can’t be added: its ${theirGit} folder came with a .git of its own, which can hold commands that would run each time Ringmaster saves there. Take that .git out first`);
  const wrongly = settingProblem(root, readJson(path.join(root, ".ringmaster/config.json"), {}), { home, env });
  if (wrongly) return no(`${folder} can’t be added: ${wrongly.replace(/"([^"]*)"/g, "“$1”").replaceAll("'", "’")}`);
  if (badName(root, name)) return no(`${folder} can’t be added under the name in its .ringmaster/config.json: a name has no slash`);
  // the board's addresses go by name: a second project with one would open the first
  if (served.some((p) => p.name === name)) return no(`There’s already a project called ${name}. ${make ? "Pick another name" : "Give this one another name in its .ringmaster/config.json"}`);
  const { odd, ...ask } = repoCommands(root, listed(file, log) ?? [], undefined, machine?.agreed);
  if (odd) return no(`${folder} can’t be added: “${odd}” in its .ringmaster/config.json is blank or isn’t plain text, so what it would run can’t be shown`);
  if (ask.commands.length && agree !== ask.agree) return { ...no(agree === undefined ? `${folder} brings commands of its own. Reload the board to see them first` : `${folder}’s commands have changed since you looked. These are the ones it has now`), ...ask };
  // whether there are files Git has none of yet: all of a folder new to it, or of a repo with nothing committed, as an add that stopped halfway leaves one
  const look = (...args) => run("git", ["-C", root, ...args], { env: { ...clean, ...NO_FETCH } });
  const none = async () => { const r = (await look("rev-parse", "-q", "--verify", "HEAD")).ok ? await look("ls-tree", "HEAD") : null; return !r || (r.ok && !r.out.trim()); };
  let had = !begins && fs.readdirSync(root).some((f) => f !== ".git" && f !== ".DS_Store") && (await none());
  if (begins) {
    const unknown = await unknownWho((cmd, args) => run(cmd, args, { env: clean })), unfit = unknown.map((k) => whoProblem(who?.[k])).find(Boolean);
    if (unfit) return no(unfit);
    if (make) {
      try {
        if (spot.missing) fs.mkdirSync(at, { recursive: true });
        fs.mkdirSync(root);
      } catch (e) { log(`board: ${root} can't be made: ${e.message}`); return e.code === "EEXIST" ? taken() : no(`${folder} couldn’t be made in ${where}: the board’s log says why`); }
      begun = `The folder ${where}/${folder} was made.`;
    } else if (kindOf(root) !== "plain") return no(`${folder} has changed since you looked. Pick it from the list again`);
    const hadGit = fs.existsSync(path.join(root, ".git")); // an empty one, so what is made is the repo in it (T1067)
    for (const args of gitStart(root, Object.fromEntries(unknown.map((k) => [k, who[k].trim()])))) {
      const r = await run("git", args, { env: clean }), made = hadGit ? kindOf(root) === "repo" : fs.existsSync(path.join(root, ".git"));
      if (made) begun = make ? `The folder ${where}/${folder} was made, and a .git folder in it.` : `${hadGit ? "Git was started" : "A .git folder was made"} in ${folder}, and its files are as they were.`;
      if (!r.ok) {
        log(`board: git ${args.join(" ")}: ${(r.err + r.out).trim()}`);
        return no(made ? `its empty first commit failed, and the board’s log says why. Once that is put right, run this in the folder and add it ${make ? "from the list" : "again"}: git commit --allow-empty -m 'Start the project'` : `Git couldn’t be started in ${folder}: the board’s log says why`);
      }
    }
    const cantNow = await unread();
    if (cantNow) return no(cantNow);
    if (!ownFiles(root) || !(await ownHooks(root, clean))) return no(notPlain);
    const theirs = await look("status", "--porcelain"); // a folder with nothing in it is nothing to commit
    had = !theirs.ok || theirs.out.split("\n").some((l) => l && l !== "?? .DS_Store");
  }
  const init = await run(process.execPath, [INIT, ...(naming ? ["--computer", called] : []), ...(away ? ["--anyway"] : []), ...(ask.agree ? ["--agree", ask.agree] : [])], { cwd: root, env: { ...clean, RINGMASTER_PROJECT: root, RINGMASTER_CONFIG: file } });
  const off = init.ok ? checksOff(init.out) : [];
  const warning = off.length ? `${folder} is set up, but ${off.length === 1 ? "one Git check isn’t" : "two Git checks aren’t"} on. ${off.join(" ")}` : "";
  if (!init.ok || warning) log(`board: ringmaster init in ${root}: ${(init.err + init.out).trim()}`);
  if (!init.ok) return no(`${folder} couldn’t be added: the board’s log says why`);
  const kept = begins && (await keep(root, [...init.out.matchAll(/^ {2}added (.+)$/gm)].map((m) => m[1]).filter((f) => KEPT.test(f)), clean, log));
  const commit = !settings && !kept && (begins || (!had && recorded(root))) ? commitCommand(root, home) : "";
  const remote = await look("remote");
  return { ok: true, root, ...(warning ? { warning } : {}), ...(commit ? { commit } : {}), ...(had ? { files: true } : {}), ...(remote.ok && !remote.out.trim() ? { github: true } : {}) };
}
/** Commits `files`, those init just added and nothing else, in a repo Ringmaster started (T1058). Whether it did. */
async function keep(root, files, env, log) {
  for (const args of [["add", "--", ...files], ["commit", "-m", "Set up Ringmaster", "--", ...files]]) {
    const r = files.length ? await run("git", ["-C", root, ...args], { env }) : { ok: true };
    if (!r.ok) { log(`board: Ringmaster's settings in ${root} weren't committed: ${(r.err + r.out).trim()}`); return false; }
  }
  return true;
}

/** Why no member of the project at `root` can start by what was agreed to (T998), "" when one can. A project added before
 *  that was kept has it kept now. */
function notAgreed(root) {
  if (!listed(MACHINE_FILE, () => {})) return `${MACHINE_FILE} can't be read, so what was agreed to for this project can't be checked. No member was started`;
  const machine = machineNow(), { changed, prints } = agreement(root, machine);
  if (changed.length) return `this project's ${changedWords(changed)} changed since the last yes to what it brings, so no member was started: to see what it brings now and agree, run in ${root}: ringmaster init`;
  if (onList(machine.projects, root) && !machine.agreed?.[real(root)]) {
    try { setMachine("agreed", withAgreed(machineNow(), root, prints).agreed); } catch (e) { console.error(`ringmaster team: what this project brings couldn't be kept as agreed to, so a change to it won't be noticed: ${e.message}`); }
  }
  return "";
}

// `node projects.mjs check [<member>]` (T996): team.sh asks before any git of its own. Exits 2 with why a member can't start:
// a setting as above, or something in the member's place that isn't its worktree, where git would do as its files say.
// `node projects.mjs start` (T998) is the same, and what the project brings must be what was agreed to.
if (isMain(import.meta.url) && ["check", "start"].includes(process.argv[2]) && PROJECT) {
  const dir = process.argv[3] ? `${TEAM}/${process.argv[3]}` : "", wrong = badName(PROJECT) || settingProblem(PROJECT, CONFIG); // a name with a slash moves the team folder too
  const why = wrong ? `${wrong}. No member was started` : dir && fs.existsSync(dir) && !isTree(dir) ? `${dir} is there already and isn't one of this project's worktrees. Move it away, then start the member again` : process.argv[2] === "start" ? notAgreed(PROJECT) : "";
  if (why) { console.error(`ringmaster team: ${why}`); process.exit(2); }
}
