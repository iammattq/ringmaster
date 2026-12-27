// T1075: Put it on GitHub, Upload anyway: what can be let through, what never can, and that it stays let through for later
// pushes of that project to that repo only. GitHub is T1069's stand-in (t1069-gh.cjs), and Git's ssh one of the test's own that
// serves bare repos in a folder. Nothing leaves the computer. What the push check looks for is put together at run time, so
// that no file of this repo holds one.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { putOnGitHub } from "../core/setup/github.mjs";
import { withGitHub } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: string | Buffer | object) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2)); };
const TOKEN = "gh" + "p_" + "a1B2".repeat(10);
const PAT = ["pat", "elsewhere.org"].join("@"), KIM = ["kim", "elsewhere.org"].join("@");
const HOME = ["", "home", os.userInfo().username].join("/");
const GH = fs.readFileSync(path.join(__dirname, "t1069-gh.cjs"), "utf8").replace(/^#!.*/, `#!${process.execPath}`);

let dir: string, at: string, log: string[], more: Record<string, string>;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|GH|GITHUB|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: dir + "/home", GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_SSH_COMMAND: dir + "/ssh", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_GH: dir + "/gh", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", ...more };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();
const file = (f: string, v: string | Buffer = f) => put(`${at}/${f}`, v);
const commit = (words = "x") => { git(at, "add", "-A", "-f"); git(at, "commit", "-qm", words); return git(at, "rev-parse", "HEAD"); };
/** What the stand-in is told to be from now on. */
const hub = (is: object) => put(dir + "/gh.json", { ...JSON.parse(fs.readFileSync(dir + "/gh.json", "utf8")), ...is });
const repos = () => (JSON.parse(fs.readFileSync(dir + "/gh.json", "utf8")).repos ?? []).map((r: { full_name: string }) => r.full_name);
const calls = () => (fs.existsSync(dir + "/calls.txt") ? fs.readFileSync(dir + "/calls.txt", "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
/** What is on the stand-in's repo: its branches. */
const there = (full: string) => git(`${dir}/github/${full}.git`, "for-each-ref", "--format=%(refname) %(objectname)");
/** Any reply, loosely: each test looks at what it is about. */
const send = (press?: object): Promise<any> => putOnGitHub(at, press as any, { env: env(), log: (l: string) => log.push(l) });
type Found = { kind: string; value: string };
/** The press on Upload anyway: what was shown, sent back; `anyway` for another list. */
const upload = async (name?: string, anyway?: unknown) => { const r = await send(); return send({ name: name ?? r.name, account: r.account, head: r.head, anyway: anyway ?? r.found?.map(({ kind, value }: Found) => ({ kind, value })) }); };
const KEPT = () => dir + "/state/notes/github-allowed.json";
const kept = () => JSON.parse(fs.readFileSync(KEPT(), "utf8"));
const values = (r: { found: Found[] }) => r.found.map((f) => `${f.kind}: ${f.value}`).sort();
/** One of each kind, in the project's files. */
const four = () => { file("notes.md", `like hushhush\nask ${PAT}\nin ${HOME}\non boxxy\n`); return commit(); };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1075-")));
  more = {};
  for (const d of ["home", "sessions", "template", "tmp", "github"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", `[user]\n\tname = Sam\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n[url "file://${dir}/github/"]\n\tinsteadOf = https://github.com/\n`);
  put(dir + "/gh", GH); fs.chmodSync(dir + "/gh", 0o755);
  put(dir + "/gh.json", { account: "sam-x", token: TOKEN });
  log = [];
  at = dir + "/home/Projects/my notes";
  fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q", "-b", "main");
  put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [at, dir + "/home/Projects/hushhush", dir + "/home/Projects/velvet-otter"], pc: "sam@boxxy" });
  put(at + "/.ringmaster/config.json", { name: "notes" }); put(at + "/.ringmaster/decisions.json", { decide: [], look: [], run: [] });
  put(dir + "/ssh", `#!/bin/sh\n# git's ssh: serves the bare repo of that name, whatever computer was asked for\nfor last; do :; done\neval "set -- $last"\nexec "$1" "${dir}/github/\${2#/}"\n`); fs.chmodSync(dir + "/ssh", 0o755);
  fs.mkdirSync(dir + "/h"); fs.symlinkSync(ROOT, dir + "/h/current"); // the hook runs this checkout
  file("a.txt"); commit("Set up Ringmaster");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });


describe("the list", () => {
  it("is by the thing found, however it's written, with how many places and files and one place it's in", async () => {
    file("a/one.md", "x\nlike Velvet Otter and velvet-otter\n"); file("a/two.md", `VelvetOtter\n${PAT} ${KIM}\n${PAT.toUpperCase()}\n`); const first = commit(`by ${PAT}`);
    file("a/three.md", "on boxxy, like hushhush\n"); commit();
    const r = await send();
    expect(r.stops).toEqual([]);
    expect(r.found.map((f: any) => [f.kind, f.value.toLowerCase(), f.n, f.files]).sort()).toEqual([
      ["email", KIM, 1, 1], ["email", PAT, 3, 1], ["host", "boxxy", 1, 1], ["private name", "hushhush", 1, 1], ["private name", "velvet otter", 3, 2],
    ]);
    // a file before a commit's message, since it can be opened
    expect(r.found.find((f: Found) => f.value.toLowerCase() === PAT).where).toEqual({ name: "a/two.md", line: 2, commit: first.slice(0, 9) });
  });

  it("is whole however long it is", async () => {
    file("people.md", Array.from({ length: 300 }, (_, i) => PAT.replace("pat", `pat${i}`)).join("\n")); commit();
    const r = await send();
    expect(r.found).toHaveLength(300);
    expect((await upload()).ok).toBe(true);
    expect(kept().allowed).toHaveLength(300);
  });

  it("never says an address that may be part of a password", async () => {
    file("x.txt", `db://sam:${["hunter", "two", "elsewhere.org"].join("@")}/x\n`); commit();
    const r = await send();
    expect(r.found).toEqual([]);
    expect(r.stops).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain("elsewhere.org");
  });
});

describe("Upload anyway", () => {
  it("uploads with one press what was shown, and keeps it beside the board's own notes, not in the project", async () => {
    const head = four(), config = fs.readFileSync(at + "/.ringmaster/config.json", "utf8");
    expect(await upload()).toEqual({ ok: true, done: { name: "sam-x/my-notes", url: "https://github.com/sam-x/my-notes" }, unsaved: 0 });
    expect(there("sam-x/my-notes")).toBe(`refs/heads/main ${head}`);
    expect({ ...kept(), allowed: kept().allowed.map((f: Found) => f.kind).sort() }).toEqual({ root: at, repo: "sam-x/my-notes", allowed: ["email", "home path", "host", "private name"] });
    expect(fs.statSync(KEPT()).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(at + "/.ringmaster/config.json", "utf8")).toBe(config);
    expect(git(at, "status", "--porcelain")).toBe("");
  });

  it("never lets a secret through, in an old commit too, whatever is sent", async () => {
    file("k.js", `const t = "${TOKEN}";\n`); commit(); fs.rmSync(at + "/k.js"); four();
    const r = await send();
    expect(r.stops).toMatchObject([{ name: "k.js", why: "has what looks like a GitHub token" }]);
    expect(r.found).toHaveLength(4); // the rest is listed all the same
    const list = r.found.map(({ kind, value }: Found) => ({ kind, value }));
    for (const anyway of [list, [...list, { kind: "GitHub token", value: TOKEN }], [...list, { kind: "email", value: TOKEN }]]) expect(await upload(undefined, anyway)).toMatchObject({ changed: true, stops: r.stops });
    expect(repos()).toEqual([]);
    expect(fs.existsSync(KEPT())).toBe(false);
    expect(JSON.stringify([r, log])).not.toContain(TOKEN.slice(4, 20));
  });

  it("uploads nothing when anything found wasn't sent, or what was sent isn't a list of what can be let through", async () => {
    four();
    const r = await send(), list = r.found.map(({ kind, value }: Found) => ({ kind, value }));
    const swapped = list.map((f: Found) => ({ ...f, kind: f.kind === "email" ? "host" : f.kind }));
    for (const anyway of [[], list.slice(1), swapped, [...list, { kind: "secret", value: "x" }], [...list, null], [...list, { kind: "email" }], [...list, { kind: "email", value: " " }], "all", { length: 4 }, null, true]) {
      expect(await send({ name: r.name, account: r.account, head: r.head, anyway }), JSON.stringify(anyway)).toMatchObject({ ok: true, changed: true, found: r.found });
    }
    expect(await send({ name: r.name, account: r.account, head: r.head })).toMatchObject({ changed: true });
    expect(repos()).toEqual([]);
    expect(fs.existsSync(KEPT())).toBe(false);
  });

  it("checks the very commit that goes: one saved since the page looked uploads nothing", async () => {
    four();
    const r = await send(), anyway = r.found; file("more.md", `and ${KIM}\n`); const head = commit();
    expect(await send({ name: r.name, account: r.account, head: r.head, anyway })).toMatchObject({ changed: true, head });
    const again = await send({ name: r.name, account: r.account, head, anyway });
    expect(again.changed).toBe(true);
    expect(values(again)).toContain(`email: ${KIM}`);
    expect(repos()).toEqual([]);
  });

  it("asks once: a try after an upload that failed goes on, and asks for what is new alone", async () => {
    four(); hub({ broken: true });
    expect((await upload("mine")).made).toBeTruthy();
    expect(await send()).toMatchObject({ made: { name: "sam-x/mine" }, found: [], stops: [] });
    file("more.md", `and ${KIM}\n`); commit();
    expect(values(await send())).toEqual([`email: ${KIM}`]);
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/mine.git"]);
    expect(await upload()).toMatchObject({ ok: true });
    expect(kept().allowed).toHaveLength(5);
  });

  it("forgets it with the repo it was for", async () => {
    four(); hub({ broken: true }); await upload("mine"); hub({ repos: [] });
    expect(await upload()).toMatchObject({ ok: false, forget: true });
    expect(fs.existsSync(KEPT())).toBe(false);
    expect((await send()).found).toHaveLength(4);
  });

  it("puts none of it in the log, when an upload fails too", async () => {
    four(); hub({ broken: true });
    await upload("hushhush.boxxy");
    expect(log.join("\n")).toContain("the upload to GitHub failed");
    const none = () => { for (const v of ["hushhush", PAT, HOME, "boxxy"]) expect(log.join("\n").toLowerCase()).not.toContain(v.toLowerCase()); };
    none();
    // GitHub's own refusal names all four, and git says it after the push
    const bare = dir + "/github/sam-x/hushhush.boxxy.git", said = dir + "/said";
    execFileSync("git", ["init", "-q", "--bare", bare]);
    put(bare + "/hooks/pre-receive", `#!/bin/sh\necho "no: hushhush ${PAT} ${HOME} boxxy" | tee "${said}" >&2\nexit 1\n`); fs.chmodSync(bare + "/hooks/pre-receive", 0o755);
    log = [];
    const r = await upload();
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(said, "utf8")).toContain(PAT);
    expect(log.join("\n")).toContain("the upload to GitHub failed");
    none();
  });

  it("stays as it was with nothing found: nothing is kept", async () => {
    expect((await upload()).ok).toBe(true);
    expect(fs.existsSync(KEPT())).toBe(false);
  });
});

describe("a later push", () => {
  const SSH = "git@github.com:sam-x/my-notes.git";
  /** The project, uploaded with one of each let through, and its remote by ssh, which a push goes to for real. */
  const ready = async () => {
    four(); expect((await upload()).ok).toBe(true);
    execFileSync("node", [ROOT + "/core/pre-push.mjs", "install", at], { env: env(), stdio: "ignore" });
    git(at, "remote", "set-url", "origin", SSH);
    // one commit the repo hasn't got, with all that was let through in it: with nothing new to send, nothing is checked
    file("again.md", `hushhush, ${PAT}, ${HOME}, boxxy\n`); commit();
  };
  const push = (...a: string[]) => spawnSync("git", ["-C", at, "push", ...(a.length ? a : ["origin", "main"])], { encoding: "utf8", env: env() });
  /** The hook as git runs it, for an address nothing answers at here. */
  const hook = (url: string, cwd = at) => spawnSync("node", [ROOT + "/core/pre-push.mjs", "origin", url], { cwd, encoding: "utf8", env: env(), input: `refs/heads/main ${git(cwd, "rev-parse", "HEAD")} refs/heads/main ${"0".repeat(40)}\n` });
  const guard = () => JSON.parse(execFileSync("node", [ROOT + "/core/pre-push.mjs", "guard", at], { encoding: "utf8", env: env(), input: JSON.stringify({ remote: "origin", refs: [{ localRef: "refs/heads/main", localSha: git(at, "rev-parse", "HEAD"), remoteRef: "refs/heads/main", remoteSha: "0".repeat(40) }] }) }));

  it("goes through with what was let through, by a real git push with the hook", async () => {
    await ready();
    file("later.md", `HushHush, ${PAT.toUpperCase()}, ${HOME} and Boxxy again\n`); const head = commit(`for ${PAT}`);
    expect(guard()).toEqual([]);
    const r = push();
    expect(r.status, r.stderr).toBe(0);
    expect(there("sam-x/my-notes")).toBe(`refs/heads/main ${head}`);
  });

  it("is stopped for anything else: another address, another project, a secret, with one that was let through beside it too", async () => {
    await ready();
    const had = there("sam-x/my-notes");
    for (const [text, kind] of [[`${PAT}, ${KIM}`, "email"], ["hushhush, velvet-otter", "private name"], [`${PAT} ${TOKEN}`, "GitHub token"], [`${PAT} db://sam:pa/${KIM}/x`, "password in a URL"],
      [`${PAT} ${["db://sam:hunter", "a.example/x"].join("@")} db://sam:pa/${KIM}/x`, "password in a URL"]] as const) {
      file("later.md", text + "\n"); commit();
      const r = push();
      expect(r.status, text).not.toBe(0);
      expect(r.stderr).toMatch(new RegExp(`later\\.md:1: ${kind}`));
      expect(guard().map((h: { kind: string }) => h.kind)).toEqual([kind]);
      expect(r.stderr).not.toContain(TOKEN.slice(4, 20));
      if (kind === "password in a URL") expect(r.stderr).not.toContain(KIM.split("@")[0]);
      git(at, "reset", "-q", "--hard", "HEAD~1");
    }
    expect(there("sam-x/my-notes")).toBe(had);
  });

  it("is stopped at any other address, by a real git push too", async () => {
    await ready();
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/other.git"]);
    for (const url of ["git@github.com:sam-x/other.git", "git@elsewhere.example:sam-x/my-notes.git"]) {
      git(at, "remote", "add", "two", url); const r = push("two", "main:elsewhere"); git(at, "remote", "remove", "two");
      expect(r.status, url).not.toBe(0);
      expect(r.stderr).toContain("Push refused (T306)");
    }
    expect(there("sam-x/other")).toBe("");
    for (const url of ["https://github.com/sam-x/my-notes.git", "https://github.com/Sam-X/My-Notes", `https://sam-x${"@"}github.com/sam-x/my-notes.git`, "ssh://git@github.com/sam-x/my-notes.git", SSH]) expect(hook(url).status, url).toBe(0);
    for (const url of ["http://github.com/sam-x/my-notes.git", "https://github.com.elsewhere.example/sam-x/my-notes.git", "https://elsewhere.example/github.com/sam-x/my-notes.git", "https://github.com@elsewhere.example/sam-x/my-notes.git", "https://github.com/ada-x/my-notes.git",
      "https://github.com/sam-x/my-notes/../other.git", "https://github.com:8443/sam-x/my-notes.git", "https://github.com/sam-x/my-notes-2.git", "https://gist.github.com/sam-x/my-notes.git", `file://${dir}/github/sam-x/my-notes.git`, ""]) expect(hook(url).status, url).toBe(1);
  });

  it("is stopped where the remote sends to two repos, by the tool guard", async () => {
    await ready();
    git(at, "remote", "set-url", "--add", "--push", "origin", SSH);
    expect(guard()).toEqual([]);
    git(at, "remote", "set-url", "--add", "--push", "origin", "git@github.com:sam-x/other.git");
    expect(guard().length).toBeGreaterThan(0);
  });

  it("is stopped from another project, to the same repo", async () => {
    await ready();
    const two = dir + "/home/Projects/hushhush"; git(dir, "clone", "-q", at, two); put(two + "/.ringmaster/config.json", { name: "hush" });
    put(two + "/new.md", `${PAT}\n`); git(two, "add", "new.md"); git(two, "commit", "-qm", "x");
    expect(hook(SSH, two).status).toBe(1);
    // nor is it one that took the first one's name, or its place in the state folder
    put(two + "/.ringmaster/config.json", { name: "notes" });
    expect(hook(SSH, two).status).toBe(1);
  });

  it("is stopped when what was let through isn't there, is broken, or isn't this project's", async () => {
    await ready();
    expect(hook(SSH).status).toBe(0);
    const good = kept();
    for (const [what, is] of Object.entries({
      "not JSON": "{", nothing: "null", "a list": "[]", "no list": { ...good, allowed: undefined }, "another repo's": { ...good, repo: "sam-x/other" }, "another folder's": { ...good, root: dir },
      "with a secret's kind": { ...good, allowed: [...good.allowed, { kind: "GitHub token", value: "x" }] }, "not a value": { ...good, allowed: [...good.allowed, { kind: "email", value: 3 }] },
    })) { put(KEPT(), is); expect(hook(SSH).status, what).toBe(1); }
    put(dir + "/elsewhere.json", good); fs.rmSync(KEPT()); fs.symlinkSync(dir + "/elsewhere.json", KEPT());
    expect(hook(SSH).status, "a link").toBe(1);
    fs.rmSync(KEPT());
    expect(hook(SSH).status, "gone").toBe(1);
  });

  it("is stopped when that repo is the project's public copy", async () => {
    await ready();
    put(at + "/.ringmaster/config.json", { name: "notes", publicRepo: "Sam-X/my-notes" });
    expect(hook(SSH).status).toBe(1);
  });
});

it("offers Put it on GitHub on a row of the board's that has no remote, and on no other", async () => {
  const two = dir + "/home/Projects/two"; fs.mkdirSync(two); git(two, "init", "-q"); git(two, "remote", "add", "up", "https://example.com/x.git");
  const row = (folder: string, project: string | null) => ({ folder, project }) as any;
  const r = await withGitHub({ repos: [row("my notes", "notes"), row("two", "two"), row("three", null), row("gone", "gone")], folders: [] } as any, [{ name: "notes", root: at }, { name: "two", root: two }, { name: "gone", root: dir + "/gone" }] as any, env());
  expect(r.repos.map((x: any) => [x.folder, x.github])).toEqual([["my notes", true], ["two", undefined], ["three", undefined], ["gone", undefined]]);
});

describe("on the board server", () => {
  let child: ChildProcess | null = null, port = 0, key = "", said = "", end = () => {};
  const serve = (...args: string[]) => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    said = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => { said += d; const m = /localhost:(\d+)/.exec(said); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", (code) => reject(new Error("board exited " + code + ": " + said)));
  });
  afterEach(async () => { end(); end = () => {}; key = ""; const c = child; child = null; if (c && c.exitCode === null) { c.removeAllListeners("exit"); await new Promise<void>((r) => { c.once("exit", () => r()); c.kill(); }); } });
  /** An open page's key, from its own socket on this test's server. */
  const page = () => new Promise<void>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/live?project=notes", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let text = head.toString("latin1");
      const look = () => { const m = /"type":"key","key":"([^"]+)"/.exec(text); if (m) { key = m[1]!; end = () => socket.destroy(); resolve(); } };
      socket.on("data", (d) => { if (!key) { text += d.toString("latin1"); look(); } }); socket.on("error", () => {}); look();
    });
    r.on("response", (res) => reject(new Error(`no socket: ${res.statusCode}`))); r.on("error", reject); r.end();
  });
  const press = (body: object, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/github", method: "POST", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...(key && { "x-board-key": key }), ...headers } }, (res) => {
      let t = ""; res.on("data", (d) => { t += d; }); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject); r.end(JSON.stringify(body));
  });


  it("takes a list as long as what was found, and says none of it", async () => {
    file("people.md", Array.from({ length: 1500 }, (_, i) => PAT.replace("pat", `pät${i}.pat`)).join("\n")); commit();
    await serve(); await page();
    const { json: r } = await press({ project: "notes" });
    expect(r.found).toHaveLength(1500);
    const ask = { project: "notes", name: r.name, account: r.account, head: r.head };
    expect((await press(ask)).json).toMatchObject({ changed: true });
    expect((await press({ ...ask, anyway: r.found.map(({ kind, value }: Found) => ({ kind, value })) })).json.done).toEqual({ name: "sam-x/my-notes", url: "https://github.com/sam-x/my-notes" });
    expect(said).not.toContain("elsewhere.org");
  });
});
