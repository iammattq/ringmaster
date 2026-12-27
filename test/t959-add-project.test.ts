// T959: a project added from the board. The list is the git repos directly inside the folder terminal setup starts from
// (never a linked worktree), and adding one runs `ringmaster init` in it. The server runs with a home of its own, so
// ~/Projects is a throwaway folder; the page's half is test/t959-add-project-page.test.ts.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firstProject } from "../core/setup/flow.mjs";
import { configHooks } from "../core/pre-push.mjs";
import { addProject, listed, repos } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

/** What an add says besides on a git below 2.54, which runs no hooks from config (the PC's). */
const old = (name: string) => (configHooks() ? {} : { warning: `${name} is set up, but one Git check isn’t on. Rule check, which keeps a Knowledge rule from changing until you approve it: it needs Git 2.54 or newer, and this computer’s is older.` });

let dir: string, home: string;
/** None of the developer's: no git settings, no Ringmaster folder, no home. */
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string) => `${home}/Projects/${name}`;
const repo = (name: string) => { fs.mkdirSync(at(name), { recursive: true }); git(at(name), "init", "-q", "-b", "main"); put(at(name) + "/README.md", name); git(at(name), "add", "."); git(at(name), "commit", "-qm", "first"); return at(name); };
const machine = (projects: string[] = []) => put(dir + "/machine.json", { designer: "Sam", tailscale: { cli: dir + "/none" }, projects });
const setUp = (name: string, called = name) => { put(repo(name) + "/.ringmaster/config.json", { name: called }); put(at(name) + "/.ringmaster/decisions.json", { decide: [], look: [], run: [] }); return at(name); };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t959-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  // a temp folder inside a checkout would have the server take that checkout as its project
  for (let up = dir; ; up = path.dirname(up)) { expect([".git", ".ringmaster"].filter(f => fs.existsSync(path.join(up, f)))).toEqual([]); if (up === path.dirname(up)) break; }
  machine();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the repos listed", () => {
  it("are the git repos directly inside the folder, by name, with the project each one is", () => {
    repo("tally"); repo("Harbour"); const notes = setUp("field-notes", "Field Notes");
    fs.mkdirSync(at("plain")); put(at("file.txt"), "x"); repo("deep/inner"); repo(".hidden");
    expect(repos([{ name: "Field Notes", root: notes }], home)).toEqual([{ folder: "field-notes", project: "Field Notes" }, { folder: "Harbour", project: null }, { folder: "tally", project: null }]);
  });

  it("leave out linked worktrees, even one with a project's config in it", () => {
    const tally = repo("tally");
    put(tally + "/.ringmaster/config.json", { name: "tally" }); git(tally, "add", "."); git(tally, "commit", "-qm", "config");
    git(tally, "worktree", "add", "-q", at("tally-fix"), "-b", "fix");
    expect(fs.existsSync(at("tally-fix") + "/.ringmaster/config.json")).toBe(true);
    expect(repos([], home).map(r => r.folder)).toEqual(["tally"]);
  });

  it("offer a repo with a config that isn't on this board, and find a project registered through a link", () => {
    setUp("old"); setUp("kept");
    fs.symlinkSync(home, dir + "/way");
    expect(repos([{ name: "kept", root: dir + "/way/Projects/kept" }], home)).toEqual([{ folder: "kept", project: "kept" }, { folder: "old", project: null, settings: true }]);
  });

  it("are none with no such folder, and listing runs nothing a repo's settings name", () => {
    git(repo("tally"), "config", "core.fsmonitor", `touch ${dir}/ran; false`);
    expect(repos([], home)).toHaveLength(1);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    fs.rmSync(home + "/Projects", { recursive: true });
    expect(repos([], home)).toEqual([]);
  });

  it("come from the folder terminal setup starts at", async () => {
    let asked = "";
    const ui: any = { show: (p: any) => p, update() {}, line: async (v: string) => { asked = v; throw new Error("stop"); } };
    await expect(firstProject(ui, { env: {}, root: "/r", home, cwd: "/", io: { exec: async () => ({ code: 1, out: "" }) } } as any)).rejects.toThrow("stop");
    expect(asked).toBe("~/Projects/");
  });
});

describe("adding one", () => {
  const add = (folder: unknown, served: { name: string; root: string }[] = [], log: string[] = []) => addProject(folder as string, served, { home, env: env(), log: (m: string) => { log.push(m); } });

  it("adds what init adds in the terminal, and only that", async () => {
    const one = repo("one"), two = repo("two");
    expect(await add("one")).toEqual({ ok: true, root: one, github: true, ...old("one") });
    execFileSync("node", [ROOT + "/core/init.mjs"], { cwd: two, env: env() });
    const files = (r: string) => git(r, "status", "--porcelain", "-uall", "--ignored").split("\n").sort();
    expect(files(one)).toEqual(files(two));
    expect(files(one).join()).toContain(".ringmaster/config.json");
    expect(read(dir + "/machine.json").projects).toEqual([one, two]);
    const hooks = (r: string) => git(r, "config", "--get-regexp", "^hook\\.");
    expect(hooks(one)).toBe(hooks(two));
    expect(fs.readFileSync(one + "/README.md", "utf8")).toBe("one");
  });

  it("keeps the files a repo has already", async () => {
    const old = setUp("old");
    put(old + "/.ringmaster/decided.md", "mine");
    expect((await add("old")).ok).toBe(true);
    expect(fs.readFileSync(old + "/.ringmaster/decided.md", "utf8")).toBe("mine");
  });

  it("goes by its folder, whatever project the server's own settings name", async () => {
    const other = repo("other"), one = repo("one");
    const r = await addProject("one", [], { home, env: { ...env(), RINGMASTER_PROJECT: other, GIT_DIR: other + "/.git", RINGMASTER_PROJECT_CONFIG: dir + "/x.json", RINGMASTER_PROJECT_CONFIG_ROOT: other }, log() {} });
    expect(r).toEqual({ ok: true, root: one, github: true, ...old("one") });
    expect(fs.existsSync(other + "/.ringmaster")).toBe(false);
  });

  it("refuses what isn't one of the list's, changing nothing", async () => {
    repo("tally"); fs.mkdirSync(at("plain")); git(at("tally"), "worktree", "add", "-q", at("tree"), "-b", "x");
    put(dir + "/away/.git/HEAD", "ref: refs/heads/main\n"); fs.symlinkSync(dir + "/away", at("link"));
    for (const f of ["plain", "tree", "link", "nope", "../Projects/tally", at("tally"), "", ".", "..", undefined, 3, ["tally"]]) expect(await add(f)).toEqual({ ok: false, error: "That isn’t a Git repo in ~/Projects" });
    expect(read(dir + "/machine.json").projects).toEqual([]);
  });

  it("refuses one that is a project already, a name that is taken and a name with a slash", async () => {
    const kept = setUp("kept"); setUp("twin", "kept"); setUp("bad", "../up");
    const served = [{ name: "kept", root: kept }];
    expect((await add("kept", served)).error).toBe("kept is already set up");
    expect((await add("twin", served)).error).toContain("already a project called kept");
    expect((await add("bad", served)).error).toContain("a name has no slash");
    expect(read(dir + "/machine.json").projects).toEqual([]);
  });

  it("refuses a folder git can't read, with the path in the log alone", async () => {
    put(at("broken") + "/.git/HEAD", "x");
    const log: string[] = [], r = await add("broken", [], log);
    expect(r).toEqual({ ok: false, error: "Git can’t read broken: the board’s log says why" });
    expect(log.join()).toContain(at("broken"));
    expect(fs.existsSync(at("broken") + "/.ringmaster")).toBe(false);
  });

  it("refuses one whose own files lead out of its folder or aren't plain, writing nothing there", async () => {
    const out = dir + "/out"; fs.mkdirSync(out); put(out + "/todo.json", [{ id: "x" }]);
    const config = (name: string, v: object) => put(repo(name) + "/.ringmaster/config.json", { name, ...v });
    config("up", { dataDir: "../../../out" }); config("rooted", { dataDir: out }); config("whole", { dataDir: "." }); config("gitted", { dataDir: ".git/x" }); config("odd", { dataDir: ["a"] });
    config("absolute", { dataDir: at("absolute") + "/private" });
    fs.symlinkSync(out, repo("linked") + "/.ringmaster");
    config("inner", {}); fs.symlinkSync(out, at("inner") + "/.ringmaster/tasks");
    config("todo", {}); fs.symlinkSync(out + "/todo.json", at("todo") + "/.ringmaster/todo.json");
    config("dangling", {}); fs.symlinkSync(out + "/later.md", at("dangling") + "/.ringmaster/decided.md");
    config("onward", { dataDir: "a/b" }); fs.symlinkSync(out, at("onward") + "/a");
    fs.mkdirSync(repo("pipe") + "/.ringmaster"); execFileSync("mkfifo", [at("pipe") + "/.ringmaster/config.json"]);
    fs.rmSync(repo("hooks") + "/.git/hooks", { recursive: true, force: true }); fs.symlinkSync(out, at("hooks") + "/.git/hooks");
    git(repo("path"), "config", "core.hooksPath", out);
    put(repo("broken") + "/.ringmaster/config.json", "{");
    const names = fs.readdirSync(home + "/Projects");
    expect(names).toHaveLength(15);
    for (const f of names) expect(await add(f)).toEqual({ ok: false, error: `${f} can’t be added from the board: its Ringmaster or Git files aren’t plain ones in its own folder. Run ringmaster init there` });
    expect(fs.readdirSync(out)).toEqual(["todo.json"]);
    expect(read(dir + "/machine.json").projects).toEqual([]);
  });

  it("adds one with a data folder of its own inside it, and hooks of its own", async () => {
    put(repo("inside") + "/.ringmaster/config.json", { name: "inside", dataDir: "private" });
    git(at("inside"), "config", "core.hooksPath", ".husky");
    expect((await add("inside")).ok).toBe(true);
    expect(fs.existsSync(at("inside") + "/private/decisions.json")).toBe(true);
  });

  it("refuses with the machine's settings unreadable, leaving them as they are", async () => {
    repo("tally"); put(dir + "/machine.json", '{ "projects": ["/a",');
    const log: string[] = [];
    expect((await add("tally", [], log)).error).toBe("This computer’s Ringmaster settings can’t be read: the board’s log says why");
    expect(log.join()).toContain(dir + "/machine.json");
    expect(fs.readFileSync(dir + "/machine.json", "utf8")).toBe('{ "projects": ["/a",');
    expect(fs.existsSync(at("tally") + "/.ringmaster")).toBe(false);
  });

  it("says when a Git check didn't go in", async () => {
    put(repo("tally") + "/.git/config.lock", "");
    const log: string[] = [], r = await add("tally", [], log);
    expect(r).toEqual({ ok: true, root: at("tally"), github: true, warning: "tally is set up, but two Git checks aren’t on. Push check, which keeps private data from being pushed: it couldn’t be installed. Rule check, which keeps a Knowledge rule from changing until you approve it: it couldn’t be installed." });
    expect(log.join()).toContain("WARNING");
  });
});

it("the projects a machine file lists: none with no file or no list in it, null when it can't be read as one", () => {
  const f = dir + "/listed.json", of = (text: string) => { put(f, text); return listed(f, () => {}); };
  expect(listed(f)).toEqual([]);
  expect(of('{ "source": "/r" }')).toEqual([]);
  expect(of('{ "projects": ["/gone"] }')).toEqual(["/gone"]);
  for (const bad of ["", '{ "projects": ["/a",', '{ "projects": "/a" }', '{ "projects": null }', "null"]) expect(of(bad), bad).toBeNull();
  expect(listed(dir, () => {})).toBeNull();
});

describe("on the board server", () => {
  let child: ChildProcess | null = null, port = 0;
  const serve = (...args: string[]) => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
  const stop = async () => { const c = child; child = null; if (c && c.exitCode === null) { c.removeAllListeners("exit"); await new Promise<void>(r => { c.once("exit", () => r()); c.kill(); }); } };
  afterEach(stop);
  const send = (method: string, to: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: to, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const add = (folder: unknown, headers = {}) => send("POST", "/api/add-project", { folder }, headers);
  /** An open page's key, from its own socket on this test's server. */
  const page = (project: string) => new Promise<{ key: string; end: () => void }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: `/api/live?project=${project}`, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let all = head.toString("latin1");
      const look = () => { const m = /"type":"key","key":"([^"]+)"/.exec(all); if (m) resolve({ key: m[1]!, end: () => socket.destroy() }); };
      socket.on("data", d => { all += d.toString("latin1"); look(); }); socket.on("error", () => {}); look();
    });
    r.on("error", reject); r.end();
  });

  it("lists and adds the first project with none served, and serves it with no restart", async () => {
    repo("tally");
    await serve();
    expect((await send("GET", "/api/repos")).json).toEqual({ ok: true, computer: os.hostname().split(".")[0], where: "~/Projects", ask: expect.stringMatching(/^[a-z ]+$/), who: ["name", "email"], repos: [{ folder: "tally", project: null }], folders: [] });
    expect(await add("tally")).toEqual({ status: 200, json: { ok: true, project: "tally", github: true, ...old("tally") } });
    expect((await send("GET", "/api/state?project=tally")).json.project.name).toBe("tally");
    expect((await send("GET", "/api/repos")).json.repos).toEqual([{ folder: "tally", project: "tally", github: true }]);
  });

  it("needs an open board's key once a project is served", async () => {
    machine([setUp("kept")]); repo("tally");
    await serve();
    expect((await add("tally")).status).toBe(403);
    expect((await add("tally", { "x-board-key": "made-up" })).status).toBe(403);
    expect(fs.existsSync(at("tally") + "/.ringmaster")).toBe(false);
    const p = await page("kept");
    try {
      expect((await add("tally", { "x-board-key": p.key })).json).toEqual({ ok: true, project: "tally", github: true, ...old("tally") });
      expect((await send("GET", "/api/state?project=kept")).json.projects.map((x: any) => x.name)).toEqual(["kept", "tally"]);
      expect(await add("tally", { "x-board-key": p.key })).toEqual({ status: 400, json: { ok: false, error: "tally is already set up" } });
    } finally { p.end(); }
  });

  it("adds with no key only while the computer lists no project", async () => {
    const gone = [403, "This computer’s projects can’t be opened, so none can be added from the board. Run ringmaster init in the repo’s folder"];
    const unread = [403, "This computer’s Ringmaster settings can’t be read: the board’s log says why"];
    repo("tally");
    await serve();
    for (const [text, [status, error]] of [
      [JSON.stringify({ projects: [dir + "/gone", at("tally")] }), gone], ['{ "projects": ["/a",', unread],
    ] as [string, [number, string]][]) {
      put(dir + "/machine.json", text);
      expect(await add("tally"), text).toEqual({ status, json: { ok: false, error } });
      expect(await add("tally", { "x-board-key": "made-up" }), text).toEqual({ status, json: { ok: false, error } });
      expect(await send("GET", "/api/repos"), text).toEqual({ status, json: { ok: false, error } });
      expect(fs.readFileSync(dir + "/machine.json", "utf8")).toBe(text);
      expect(fs.existsSync(at("tally") + "/.ringmaster")).toBe(false);
    }
    // as `ringmaster install` leaves it before a first project: a file, no list in it
    put(dir + "/machine.json", { source: dir });
    expect((await add("tally")).status).toBe(200);
  });

  it("adds the first with no machine file at all", async () => {
    repo("tally"); fs.rmSync(dir + "/machine.json");
    await serve();
    expect((await add("tally")).status).toBe(200);
    expect(read(dir + "/machine.json").projects).toEqual([at("tally")]);
  });

  it("adds one at a time", async () => {
    repo("one"); repo("two");
    await serve();
    const both = await Promise.all([add("one"), add("two")]);
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
    expect(read(dir + "/machine.json").projects).toHaveLength(1);
  });

  it("refuses another site, a form, a read-only board and a board of one project", async () => {
    const kept = setUp("kept"); repo("tally");
    await serve();
    expect((await add("tally", { origin: "http://elsewhere.example" })).status).toBe(403);
    expect((await add("tally", { "content-type": "text/plain" })).status).toBe(415);
    await stop(); await serve("--read-only");
    expect((await add("tally")).json.error).toBe("the board is read-only");
    expect(await send("GET", "/api/repos")).toEqual({ status: 403, json: { ok: false, error: "the board is read-only" } });
    await stop(); await serve("--project", kept);
    expect((await add("tally")).json.error).toBe("This board shows one project only");
    expect(await send("GET", "/api/repos")).toEqual({ status: 409, json: { ok: false, error: "This board shows one project only" } });
    expect(read(dir + "/machine.json").projects).toEqual([]);
  });
});
