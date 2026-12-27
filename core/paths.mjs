// Where things are, for every script in core/. Three places:
//   - the project: the designer's main checkout of the repo being worked on, with its config in .ringmaster/config.json.
//     RINGMASTER_PROJECT names it; left out, it is found from the folder the script runs in (a member's worktree counts
//     as its project's main checkout: the data lives there, never in a worktree);
//   - the harness copy the hooks run from, RINGMASTER_HARNESS (~/.local/share/ringmaster), made by `ringmaster sync`;
//   - the state the harness keeps for itself per project, RINGMASTER_STATE (~/.local/state/ringmaster/<project>).
// The machine's own settings (the designer's name, the terminal for team windows, the registered projects) are in
// ~/.config/ringmaster/config.json, RINGMASTER_CONFIG.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const trim = p => p.replace(/\/+$/, "");
/** A path resolved through its links, or as given when it doesn't exist. */
const realOr = p => { try { return fs.realpathSync(p); } catch { return p; } };

/** The project's main checkout for a folder: the main worktree of its git repo, else the nearest folder up with a
 *  .ringmaster/config.json; "" if neither. */
export function findProject(from = process.cwd()) {
  try {
    const common = execFileSync("git", ["-C", from, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (path.basename(common) === ".git") return path.dirname(common);
  } catch {}
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".ringmaster", "config.json"))) return d;
    if (d === path.dirname(d)) return "";
  }
}

/** A project's paths, from its main checkout (the board server works on several at once). */
export function projectPaths(root) {
  const project = root ? trim(root) : "";
  // RINGMASTER_PROJECT_CONFIG reads a project's config from elsewhere (the switch-over's dry runs, before the project has
  // one); with RINGMASTER_PROJECT_CONFIG_ROOT, for that project only (a board serving it beside registered projects)
  const only = process.env.RINGMASTER_PROJECT_CONFIG_ROOT;
  const override = process.env.RINGMASTER_PROJECT_CONFIG && (!only || path.resolve(only) === path.resolve(project)) ? process.env.RINGMASTER_PROJECT_CONFIG : "";
  const config = project ? readJson(override || path.join(project, ".ringmaster", "config.json"), {}) : {};
  const name = config.name || (project ? path.basename(project) : "");
  const data = project ? path.resolve(project, String(config.dataDir || ".ringmaster")) : "";
  return {
    project, config, name, data,
    /** The PM's Claude session name: pm-<project>, unless the config's pmName says otherwise (D252). */
    pmName: config.pmName ?? `pm-${name}`,
    queue: data + "/decisions.json",
    answers: data + "/decisions-answers.json",
    /** The images sent with an answer (T396): { id: [absolute paths] }, beside decisions-answers.json's words, never in them. */
    answerImages: data + "/decisions-answer-images.json",
    board: data + "/team-status.json",
    ledger: data + "/decided.md",
    inbox: data + "/inbox",
    todo: data + "/todo.json",
    next: data + "/next.json",
    taken: data + "/taken.json",
    ids: data + "/board-ids.json",
    watch: data + "/watch.json",
    dismissed: data + "/watch-dismissed.json",
    bell: data + "/bell.jsonl",
    /** The designer's questions from the board (T49): the board server writes them; the doorbell writes their answers. */
    questions: data + "/questions.json",
    questionAnswers: data + "/question-answers.json",
    tasks: data + "/tasks",
    handoff: data + "/PM-HANDOFF.md",
    team: project ? path.resolve(project, config.teamDir || `../${name}-team`) : "",
  };
}

const P = projectPaths(process.env.RINGMASTER_PROJECT || findProject());
export const PROJECT = P.project;
/** The project's config (.ringmaster/config.json); {} when there is no project. */
export const CONFIG = P.config;
export const NAME = P.name;
export const PM_NAME = P.pmName;
/** The data folder: the queue, the board, the ledger, the inbox, the briefs. `.ringmaster` unless the config says. */
export const DATA = P.data;
export const QUEUE = P.queue;
export const ANSWERS = P.answers;
export const ANSWER_IMAGES = P.answerImages;
export const BOARD = P.board;
export const LEDGER = P.ledger;
export const INBOX = P.inbox;
export const TODO = P.todo;
/** Approved work the designer queued for the PM. */
export const NEXT = P.next;
/** Queue items the PM took into work ([{id, text, at}]): new-task warns when one has no brief yet. Git-ignored like next.json. */
export const TAKEN = P.taken;
/** The watchdog's own file (core/watchdog.mjs is its only writer): who is alive, and its run items. */
export const WATCH = P.watch;
/** The watch.json alarms the designer answered "Not now" ([{id, title}]): the board adds, the watchdog forgets cleared ones. */
export const DISMISSED = P.dismissed;
export const TASKS = P.tasks;
export const HANDOFF = P.handoff;
/** Members' worktrees: `teamDir` in the config, else ../<name>-team beside the project. */
export const TEAM = P.team;
/** A member's session for certain (T428, done.mjs memberRefusal's test; T487: heavy's whole-suite refusal): its slot or agy name, or a cwd in the team
 *  folder. A session with none of them (a PM opened without RINGMASTER_PM) isn't refused on a guess. */
export function memberMarked(cwd = "", env = process.env, team = TEAM) {
  if (env.RINGMASTER_SLOT || env.RINGMASTER_AGY_NAME || env.RINGMASTER_CODEX_NAME) return true;
  const c = path.resolve(cwd || process.cwd());
  return Boolean(team) && c.startsWith(path.resolve(team) + "/");
}

/** Whether a member's whole-suite run is refused (T487, T513; T517): in every project with a `devRemote`, whose PR
 *  checks the touched tests and whose landing queue runs the whole suite once before main (core/suite.mjs), unless the
 *  config says `"suiteOncePerCard": false` (T513, D-suite4x: a project whose own rule lets members run whole suites).
 *  Without a devRemote a member keeps its whole-suite route. */
export const suiteOnce = (config = CONFIG) => config?.suiteOncePerCard !== false && typeof config?.devRemote === "string" && config.devRemote.trim() !== "";

/** The environment for a suite the harness itself starts (pr open's, the landing queue's): `env` without the PM's mark
 *  and a member's (RINGMASTER_SLOT, RINGMASTER_AGY_NAME), so its heavy child is never refused as a member's (T487). */
export function harnessEnv(env = process.env) {
  const e = { ...env };
  for (const k of ["RINGMASTER_PM", "RINGMASTER_SLOT", "RINGMASTER_AGY_NAME", "RINGMASTER_CODEX_NAME"]) delete e[k];
  return e;
}

/** The harness folder; the copy in use is HARNESS/current, a link to HARNESS/releases/<hash>. */
export const HARNESS = trim(process.env.RINGMASTER_HARNESS || os.homedir() + "/.local/share/ringmaster");
/** Where every project's state folder is, and what the machine keeps for all of them. Read at each call, not once at
 *  import: a process may set it later (the board's tests do). */
export const stateRoot = () => trim(process.env.RINGMASTER_STATE_ROOT || os.homedir() + "/.local/state/ringmaster");
/** The feedback intake (T817, core/feedback.mjs): every project's reports about Ringmaster, R-<n>.json, outside every
 *  repo. Raw text: read by code and the designer only (tool-guard.mjs refuses the PM and members, rule feedback-read). */
export const FEEDBACK = stateRoot() + "/feedback";
export const STATE = trim(process.env.RINGMASTER_STATE || `${os.homedir()}/.local/state/ringmaster/${NAME || "_"}`);
/** A project's state folder by its name: this process's own project's is STATE (RINGMASTER_STATE may move it). Throws for
 *  a name that isn't one folder's (T911): it comes from the project's own config, and "../x" would lead outside. */
export function stateFor(name) {
  if (typeof name !== "string" || !name.trim() || name === "." || name === ".." || /[/\\\0]/.test(name)) throw new Error(`not a project name for a state folder: ${JSON.stringify(name)}`);
  return name === NAME ? STATE : `${stateRoot()}/${name}`;
}
/** Why the project at `root` can't be worked with under its name, for the designer, or "" (T932): `name` is its config's
 *  (projectPaths), and stateFor refuses it. */
export function badName(root, name = projectPaths(root).name) {
  try { stateFor(name); return ""; } catch { return `${JSON.stringify(name)} can't be the name of the project at ${root}: a name is one folder's, with no slash. Give it another "name" in its .ringmaster/config.json`; }
}
const told = new Set();
/** Whether the registered project { name, root } has a name to work with; one that hasn't is said once (stderr) and is for
 *  the caller to skip, so it stops none of the others (T932). */
export function wellNamed({ name, root }) {
  const why = badName(root, name);
  if (why && !told.has(root)) { told.add(root); console.error(`ringmaster: skipped a project: ${why}`); }
  return !why;
}
/** The project folders `roots` without the badly named (wellNamed). Not for the checks that guard private names or rules:
 *  they read the whole registry (private-check.mjs, pre-push.mjs, rule-guard.mjs). */
export const namedRoots = (roots) => roots.filter(root => wellNamed({ name: projectPaths(root).name, root }));
export const MACHINE_FILE = process.env.RINGMASTER_CONFIG || os.homedir() + "/.config/ringmaster/config.json";
/** The machine's settings: { designer, terminal, workspace, source, projects }. */
export const MACHINE = readJson(MACHINE_FILE, {}) ?? {}; // a file of `null` mustn't keep the board from starting (T975)
/** Claude Code's record of each running session: <pid>.json with its name, cwd, status and statusUpdatedAt. */
export const CLAUDE_SESSIONS = process.env.RINGMASTER_CLAUDE_SESSIONS || os.homedir() + "/.claude/sessions";
/** Claude Code's transcripts: one folder per working directory (its path with every non-alphanumeric as "-"). */
export const CLAUDE_PROJECTS = trim(process.env.RINGMASTER_CLAUDE_PROJECTS || os.homedir() + "/.claude/projects");
/** The temp root (often a tmpfs with a per-user quota) and Claude Code's per-user scratch in it. Resolved, so paths
 *  compare with the ones processes report (macOS's /tmp is a link to /private/tmp, T270). On macOS too Claude Code's
 *  scratch is taken to be /tmp/claude-<uid> (so /private/tmp/claude-<uid>), not $TMPDIR's /var/folders/…: T267's open
 *  question 3, to be checked on a Mac (T272). */
export const TMP = realOr(trim(process.env.RINGMASTER_TMP || "/tmp"));
export const CLAUDE_TMP = TMP + "/claude-" + os.userInfo().uid;
/** Where the project's tools put scratch: the session clean-up empties what goes stale there (core/sessions.mjs). */
export const SCRATCH = `${TMP}/ringmaster/${NAME || "_"}`;
/** The PM's Claude transcripts: the folder Claude Code keeps for the main checkout. */
export const PM_PROJECT = os.homedir() + "/.claude/projects/" + PROJECT.replace(/[^A-Za-z0-9]/g, "-");

/** A path as the PM reads it in a message: relative to the project when inside it. */
export const rel = p => (PROJECT && p.startsWith(PROJECT + "/") ? p.slice(PROJECT.length + 1) : p);

/** A board row's worktree (`tree`) as a full path. Rows hold it relative to the project's main checkout (T311:
 *  "../<name>-team/eng1"), so a data folder kept in the repo carries no home path; an older row's full path is read as
 *  it is. "" for none; a relative row with no project to resolve it against is returned as it is. */
export const treeAt = (tree, root = PROJECT) => (!tree ? "" : path.isAbsolute(tree) || !root ? tree : path.resolve(root, tree));
/** A worktree as a board row holds it (T311): relative to the project's main checkout. */
export const treeRow = (tree, root = PROJECT) => (!tree || !root || !path.isAbsolute(tree) ? tree : path.relative(root, tree) || ".");

/** A look's file fields (T314): each holds a path or URL. An image card's look (T420) adds its phone capture and its
 *  still. */
export const LOOK_FILES = ["screenshot", "target", "recording", "phone", "still"];
const isUrl = p => /^https?:\/\//.test(p);
/** A look's file (its screenshot, target or recording) as a full path (T314). A look holds it relative to the project,
 *  or under the home folder as `~/…`, so a data folder that is pushed carries no home path; an older look's full path
 *  (or file:// URL) is read as it is. A web address, and a relative path with no project to resolve it against, come
 *  back as they are. */
export function lookAt(p, root = PROJECT, home = os.homedir()) {
  if (typeof p !== "string" || !p || isUrl(p)) return p;
  const s = p.startsWith("file://") ? p.slice(7) : p;
  if (s === "~" || s.startsWith("~/")) return home + s.slice(1);
  return path.isAbsolute(s) || !root ? s : path.resolve(root, s);
}
/** A look's file as the queue holds it (T314): relative to the project when inside it, `~/…` when under the home folder,
 *  else as given. A web address and an already relative or `~` path are left as they are. */
export function lookRow(p, root = PROJECT, home = os.homedir()) {
  if (typeof p !== "string" || !p || isUrl(p)) return p;
  const s = p.startsWith("file://") ? p.slice(7) : p;
  if (!path.isAbsolute(s)) return p;
  if (root && (s === root || s.startsWith(root + "/"))) return path.relative(root, s) || ".";
  if (home && home !== "/" && (s === home || s.startsWith(home + "/"))) return "~" + s.slice(home.length);
  return p;
}
/** Queue `q` with every look's files in the queue's form (lookRow): each queue write passes through it, so an older
 *  look's full path is rewritten on the next save (T314, as T311's board rows). Changes `q` in place and returns it. */
export function tidyLooks(q, root = PROJECT, home = os.homedir()) {
  for (const l of Array.isArray(q?.look) ? q.look : []) for (const k of LOOK_FILES) if (typeof l?.[k] === "string") l[k] = lookRow(l[k], root, home);
  return q;
}

/** Stops a script that needs a project when there is none. */
export function needProject() {
  if (PROJECT) return;
  console.error("ringmaster: no project here. Run it inside a project (one with .ringmaster/config.json, made by `ringmaster init`), or set RINGMASTER_PROJECT.");
  process.exit(2);
}
