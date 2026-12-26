// T1067: a folder with an empty .git folder in it (Codex's sandbox leaves one, beside an empty .agents, .aws and .codex) is
// one Git knows nothing of, for the board's Add a project and for terminal setup. The rest is test/t1058-any-folder.test.ts.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firstProject } from "../core/setup/flow.mjs";
import { browse, kindOf } from "../core/setup/folders.mjs";
import { addable, addProject } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const EMPTY = [".git", ".agents", ".aws", ".codex"];
const FILES = { "index.html": "<p>hi", "src/app.js": "1", ".env": "KEY=x" };

let dir: string, home: string;
/** None of the developer's: no git settings, no Ringmaster folder, no home. */
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const P = () => home + "/Projects";
/** A folder as Codex leaves one: its own files, and the empty folders beside them. */
function prototype(name: string) {
  const at = `${P()}/${name}`;
  for (const [f, text] of Object.entries(FILES)) put(`${at}/${f}`, text);
  for (const d of EMPTY) fs.mkdirSync(`${at}/${d}`, { mode: 0o700 });
  return at;
}
const add = (name: string, how: object = {}, log: string[] = []) => addProject(name, [], { home, env: env(), start: true, log: (m: string) => { log.push(m); }, ...how } as any) as Promise<any>;
const listed = () => addable([], home, {}, env());
/** The repo at `at` has Ringmaster's settings in it and nothing else, and the person's files are as they were. */
function started(at: string) {
  expect(git(at, "log", "--format=%s", "main").split("\n")).toEqual(["Set up Ringmaster", "Start the project"]);
  expect(git(at, "ls-tree", "-r", "--name-only", "main").split("\n")).toEqual([".ringmaster/.gitignore", ".ringmaster/config.json", ".ringmaster/decided.md", ".ringmaster/knowledge/index.md", ".ringmaster/tasks/.gitkeep"]);
  untouched(at);
}
function untouched(at: string) {
  for (const [f, text] of Object.entries(FILES)) expect(fs.readFileSync(`${at}/${f}`, "utf8")).toBe(text);
  for (const d of EMPTY.slice(1)) expect(fs.readdirSync(`${at}/${d}`)).toEqual([]);
}

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1067-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/machine.json", JSON.stringify({ designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [] }));
  put(dir + "/gitconfig", "[user]\n\tname = Sam\n\temail = sam@example.com\n");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("a folder with an empty .git", () => {
  it("is listed as one not in Git, added, and its own files stay as they were", async () => {
    const at = prototype("proto");
    expect(listed()).toEqual({ repos: [], folders: [{ folder: "proto" }] });
    expect(browse("~/Projects", { home, env: env() })).toMatchObject({ ok: true, folders: [{ folder: "proto" }] });
    expect(await add("proto")).toMatchObject({ ok: true, root: at, files: `cd ~/Projects/proto && git add . && git commit -m "Add my files"` });
    started(at);
    expect(listed().repos).toMatchObject([{ folder: "proto" }]);
  });

  it("is added through the board's server", async () => {
    const at = prototype("proto");
    const child = spawn("node", [ROOT + "/core/board/server.mjs"], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let out = "";
        for (const s of [child.stdout, child.stderr]) s.on("data", d => { out += d; const m = /localhost:\d+/.exec(out); if (m) resolve("http://" + m[0]); });
        child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
      });
      expect(await (await fetch(url + "/api/repos")).json()).toMatchObject({ ok: true, repos: [], folders: [{ folder: "proto" }] });
      const r = await fetch(url + "/api/add-project", { method: "POST", headers: { origin: url, "content-type": "application/json" }, body: JSON.stringify({ folder: "proto", start: true }) });
      expect(await r.json()).toMatchObject({ ok: true, project: "proto" });
      expect((await (await fetch(url + "/api/state?project=proto")).json() as any).project.name).toBe("proto");
    } finally {
      child.removeAllListeners("exit");
      if (child.exitCode === null) await new Promise<void>(r => { child.once("exit", () => r()); child.kill(); });
    }
    started(at);
  });

  it("is still left out when its .git holds anything, is a file or a link, or is closed to this user", async () => {
    const swap: Record<string, (g: string) => void> = {
      stray: g => put(g + "/.note", "x"), hooks: g => fs.mkdirSync(g + "/hooks"), file: g => { fs.rmdirSync(g); put(g, ""); },
      link: g => { fs.rmdirSync(g); fs.mkdirSync(dir + "/empty"); fs.symlinkSync(dir + "/empty", g); }, dead: g => { fs.rmdirSync(g); fs.symlinkSync(dir + "/gone", g); },
      shut: g => fs.chmodSync(g, 0), unlisted: g => fs.chmodSync(g, 0o300), unentered: g => fs.chmodSync(g, 0o600),
    };
    for (const [name, change] of Object.entries(swap)) change(prototype(name) + "/.git");
    try {
      expect(listed()).toMatchObject({ repos: [], folders: [] });
      for (const name of Object.keys(swap)) {
        expect(kindOf(`${P()}/${name}`), name).toBe("other");
        expect((await add(name)).error, name).toBe(`${name} has changed since you looked. Pick it from the list again`);
        expect(fs.existsSync(`${P()}/${name}/.ringmaster`), name).toBe(false);
      }
      expect(fs.readdirSync(dir + "/empty")).toEqual([]);
    } finally { for (const name of ["shut", "unlisted", "unentered"]) fs.chmodSync(`${P()}/${name}/.git`, 0o700); }
  });

  it("says only what was made when Git stops halfway", async () => {
    put(dir + "/hooks/pre-commit", "#!/bin/sh\necho no >&2; exit 1\n"); fs.chmodSync(dir + "/hooks/pre-commit", 0o755);
    fs.appendFileSync(dir + "/gitconfig", `[core]\n\thooksPath = ${dir}/hooks\n`);
    const at = prototype("proto"), log: string[] = [];
    expect(await add("proto", {}, log)).toEqual({ ok: false, error: "Git was started in proto, and its files are as they were. It isn’t a project yet: its empty first commit failed, and the board’s log says why. Once that is put right, run this in the folder and add it again: git commit --allow-empty -m 'Start the project'" });
    expect(log.join()).toContain("no");
    untouched(at);
    // as it says: put right, and added again
    fs.rmSync(dir + "/hooks/pre-commit");
    git(at, "commit", "--allow-empty", "-m", "Start the project");
    expect(listed().repos).toMatchObject([{ folder: "proto" }]);
    expect((await add("proto", { start: false })).ok).toBe(true);
  });

  it("says Git couldn't be started when it can't write in that .git, and the folder can be picked again", async () => {
    const at = prototype("proto");
    fs.chmodSync(at + "/.git", 0o500);
    try {
      expect(await add("proto")).toEqual({ ok: false, error: "Git couldn’t be started in proto: the board’s log says why" });
      expect(fs.readdirSync(at + "/.git")).toEqual([]);
      expect(listed().folders).toEqual([{ folder: "proto" }]);
    } finally { fs.chmodSync(at + "/.git", 0o700); }
    expect((await add("proto")).ok).toBe(true);
    started(at);
  });

  it("is one to start Git in for terminal setup too", async () => {
    const at = prototype("proto"), seen: string[] = [], typed = ["~/Projects/proto"];
    let page: any = {};
    const look = () => { seen.push([...(page.lines ?? []), ...(page.body ?? [])].map((l: any) => l.text ?? l.field ?? "").join("\n")); };
    const ui: any = {
      show: (p: any) => (page = p), update: look,
      line: async (value: string) => ({ key: "enter", value: typed.shift() ?? value }),
      key: async (keys: string[]) => { look(); return keys[0]; },
    };
    const r = await firstProject(ui, { env: env(), root: ROOT, home, cwd: "/", io: { network: async () => [] } } as any) as any;
    expect(seen.join("\n")).toContain("~/Projects/proto isn't a git repo. Make it one:");
    expect(r).toMatchObject({ ok: true, dir: at });
    expect(git(at, "log", "--format=%s", "main")).toBe("Start the project");
    expect(fs.existsSync(at + "/.ringmaster/config.json")).toBe(true);
    untouched(at);
  });
});
