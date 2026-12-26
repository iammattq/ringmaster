// T955: a Ringmaster with no projects. The board server's page used to hang on "no such project"; now GET /api/hello says
// what this Ringmaster is with no project needed, and the page shows a welcome with the next step. The server runs as in
// test/t885-designer-stamp.test.ts, but from a folder that is no git repo, so nothing stands in for a project.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proc } from "../core/proc.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

/** The nearest folder from `at` (a real path) up to the root that the server could take as its project, or null. */
const projectAbove = (at: string) => {
  for (let up = at; ; up = path.dirname(up)) {
    if ([".git", ".ringmaster"].some(f => fs.existsSync(path.join(up, f)))) return up;
    if (up === path.dirname(up)) return null;
  }
};

describe("GET /api/hello", () => {
  let dir: string, child: ChildProcess | null, port: number;
  const extra: ChildProcess[] = [];
  function env() {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT)_/.test(k)) e[k] = v;
    // git as it comes: none of the developer's settings, hooks or templates
    return { ...e, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
  }
  const serve = () => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs", "--read-only"], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
  const get = (at: string, headers: Record<string, string> = {}) => new Promise<{ status: number; body: string; json: any }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: at, headers: { host: `localhost:${port}`, ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let json = null; try { json = JSON.parse(t); } catch { /* not JSON */ } resolve({ status: res.statusCode!, body: t, json }); });
    }).on("error", reject);
  });
  const project = (name: string) => { put(`${dir}/${name}/.ringmaster/config.json`, { name }); put(`${dir}/${name}/.ringmaster/decisions.json`, { decide: [], look: [], run: [] }); return `${dir}/${name}`; };
  /** A live process with a Claude session file named as `name`'s PM. */
  const pm = (name: string) => {
    const p = spawn("sleep", ["60"]);
    extra.push(p);
    put(`${dir}/sessions/${p.pid}.json`, { pid: p.pid, name: "pm-" + name, cwd: `${dir}/${name}`, sessionId: "s-" + name, procStart: proc.start(p.pid!), startedAt: Date.now() });
    return p;
  };
  const gone = (p: ChildProcess) => new Promise<void>(r => { if (p.exitCode !== null || p.signalCode !== null) return r(); p.once("exit", () => r()); p.kill(); });

  beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t955-"))); fs.mkdirSync(dir + "/sessions"); fs.mkdirSync(dir + "/template");
    // a temp folder inside a checkout would have the server take that checkout as its project
    expect(projectAbove(dir)).toBeNull();
  });
  afterEach(async () => {
    for (const p of extra.splice(0)) await gone(p);
    if (child) { child.removeAllListeners("exit"); await gone(child); child = null; }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
  });

  it("answers with no projects, where the board's state can't", async () => {
    put(dir + "/machine.json", { designer: "Sam", boardTheme: "Cobalt Mono" });
    await serve();
    const r = await get("/api/hello");
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ version: null, release: null, computer: os.hostname().split(".")[0], boardTheme: "Cobalt Mono", projects: [] });
    expect((await get("/api/state")).json).toEqual({ ok: false, error: "no such project" });
  });

  it("names each project and whether its PM runs, and takes in one added while it runs", async () => {
    const one = project("one"), two = project("two");
    put(dir + "/machine.json", { designer: "Sam", projects: [one] });
    await serve();
    expect((await get("/api/hello")).json.projects).toEqual([{ name: "one", pmRunning: false }]);
    const p = pm("one");
    put(dir + "/machine.json", { designer: "Sam", projects: [one, two] });
    expect((await get("/api/hello")).json.projects).toEqual([{ name: "one", pmRunning: true }, { name: "two", pmRunning: false }]);
    // the PM's session file outlives it: a dead process is not a running PM
    await gone(p);
    expect((await get("/api/hello")).json.projects[0]).toEqual({ name: "one", pmRunning: false });
    // only names and PM state: no folder on this computer
    expect((await get("/api/hello?project=nope")).body).not.toContain(dir);
  });

  it("names the release its harness came from", async () => {
    const src = dir + "/src", git = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { env: env(), encoding: "utf8" }).trim();
    fs.mkdirSync(src);
    git("init", "-q"); git("commit", "-q", "--allow-empty", "-m", "x"); git("tag", "v1.2.3");
    put(dir + "/machine.json", { designer: "Sam", source: src });
    put(dir + "/h/sync.json", { commit: git("rev-parse", "HEAD") });
    await serve();
    expect((await get("/api/hello")).json.release).toBe("v1.2.3");
  });

  it("is refused to another host and another site, as every /api route is", async () => {
    put(dir + "/machine.json", { designer: "Sam" });
    await serve();
    expect((await get("/api/hello", { host: "evil.example" })).status).toBe(421);
    const other = await get("/api/hello", { origin: "https://evil.example" });
    expect(other.status).toBe(403);
    expect(other.body).not.toContain("projects");
    expect((await get("/api/hello", { origin: `http://localhost:${port}` })).status).toBe(200);
  });
});
