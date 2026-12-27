// T1069: Put it on GitHub, the server's half. GitHub here is a stand-in: a `gh` of the test's own through RINGMASTER_GH, and
// bare repos in a folder, where the test's own Git settings send what goes to github.com. Nothing leaves the computer.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { putOnGitHub, repoName } from "../core/setup/github.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: string | Buffer | object) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2)); };
/** A key's shape, put together here so that no file of this repo holds one. */
const TOKEN = "gh" + "p_" + "a1B2".repeat(10);

/** The stand-in: what it's told to be is in gh.json beside it, what it was asked in calls.txt. */
const GH = fs.readFileSync(path.join(__dirname, "t1069-gh.cjs"), "utf8").replace(/^#!.*/, `#!${process.execPath}`);

let dir: string, at: string, log: string[], more: Record<string, string>;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|GH|GITHUB|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: dir + "/home", GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_GH: dir + "/gh", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", ...more };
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
const upload = async (name?: string) => { const r = await send(); return send({ name: name ?? r.name, account: r.account, head: r.head }); };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1069-")));
  more = {};
  for (const d of ["home", "sessions", "template", "tmp", "github"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", `[user]\n\tname = Sam\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n[url "file://${dir}/github/"]\n\tinsteadOf = https://github.com/\n`);
  put(dir + "/gh", GH); fs.chmodSync(dir + "/gh", 0o755);
  put(dir + "/gh.json", { account: "sam-x", token: TOKEN });
  log = [];
  at = dir + "/home/Projects/my notes";
  fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q", "-b", "main");
  put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [at] });
  put(at + "/.ringmaster/config.json", { name: "notes" }); put(at + "/.ringmaster/decisions.json", { decide: [], look: [], run: [] });
  file("a.txt"); commit("Set up Ringmaster");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

it("names a repo after its folder, in what GitHub takes", () => {
  for (const [from, to] of [["notes", "notes"], ["my notes", "my-notes"], ["  it's \"x\" ", "it-s-x"], ["café", "caf"], ["..", "project"], ["日本", "project"], ["-rf", "rf"], ["a.git", "a"], ["x".repeat(120), "x".repeat(100)]] as const) expect(repoName(from), from).toBe(to);
});

describe("before the press", () => {
  it("says the account, the name and what goes, and makes nothing", async () => {
    file("new.txt"); file("a.txt", "changed");
    const r = await send();
    expect(r).toEqual({ ok: true, account: "sam-x", name: "my-notes", branch: "main", head: git(at, "rev-parse", "HEAD"), files: 3, unsaved: 2, stops: [], found: [], points: [] });
    expect(repos()).toEqual([]);
    expect(calls().map((c) => c.args.at(-1))).toEqual(["user"]);
    expect(calls().every((c) => !c.cwd.startsWith(at))).toBe(true);
    expect(git(at, "remote")).toBe("");
  });

  it("offers nothing for a project with a remote, and asks gh nothing", async () => {
    git(at, "remote", "add", "elsewhere", "https://example.com/x.git");
    expect(await send()).toEqual({ ok: true, remote: true });
    expect(await send({ name: "x", account: "sam-x", head: git(at, "rev-parse", "HEAD") })).toEqual({ ok: true, remote: true, changed: true });
    expect(calls()).toEqual([]);
  });

  it("says what's missing: no gh, no sign-in, an old one, or no answer", async () => {
    more = { RINGMASTER_GH: dir + "/none" };
    const none = await send();
    expect(none.missing.why).toContain("isn’t on this computer");
    expect(none.missing.commands.at(-1)).toBe("gh auth login");
    more = {};
    for (const is of [{ out: true }, { out: false, stale: true }]) { hub(is); expect(await send()).toEqual({ ok: true, missing: { why: "gh isn’t signed in to GitHub on this computer.", commands: ["gh auth login"] } }); }
    hub({ stale: false, down: true });
    expect(await send()).toEqual({ ok: false, error: "GitHub isn’t answering. Try again in a moment" });
    expect(log.join("\n")).toContain("error connecting to api.github.com");
    expect(log.join("\n")).not.toContain(TOKEN.slice(4, 20));
  });

  it("points out what looks like a secret or is very big, in older commits too", async () => {
    file("old/.env", "x"); file("credentials.json", "{}"); fs.writeFileSync(at + "/film.bin", ""); fs.truncateSync(at + "/film.bin", 60e6); commit();
    fs.rmSync(at + "/old", { recursive: true }); fs.writeFileSync(at + "/film.bin", ""); fs.truncateSync(at + "/film.bin", 100 * 2 ** 20 + 1); commit(); fs.rmSync(at + "/film.bin"); commit();
    const r = await send();
    expect(r.stops).toEqual([]);
    expect(r.tooLarge).toBe(true);
    expect(r.points[0]).toEqual({ name: "film.bin", size: 100 * 2 ** 20 + 1, tooLarge: true, why: "it’s too big for GitHub, which takes files up to 100 MB", old: true });
    expect(r.points).toContainEqual({ name: "film.bin", size: 60e6, why: "it’s very big", old: true });
    expect(r.points).toContainEqual({ name: "old/.env", why: "its name says it holds passwords or keys", old: true });
    expect(r.points).toContainEqual({ name: "credentials.json", size: 2, why: "its name says it holds passwords or keys" });
    expect(r.points).toHaveLength(4);
    // and none of it goes
    expect(await send({ name: r.name, account: r.account, head: r.head })).toMatchObject({ changed: true, tooLarge: true });
    expect(repos()).toEqual([]);
  });

  it("says when Git LFS keeps some of it, in older commits too, and makes no repo that would stay empty", async () => {
    const pointer = (n: number) => `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize ${n}\n`;
    file("film.mov", pointer(84e6)); file("notes.md", `A pointer:\n\n${pointer(3)}`); commit(); file("film.mov", pointer(85e6)); file("old.mov", pointer(9)); commit(); fs.rmSync(at + "/old.mov"); commit();
    const r = await send(), why = "Git LFS keeps what’s in it";
    expect(r).toMatchObject({ lfs: true, stops: [] });
    expect(r.tooLarge).toBeUndefined();
    expect(r.points).toHaveLength(2);
    expect(r.points).toContainEqual({ name: "film.mov", size: 85e6, lfs: true, why });
    expect(r.points).toContainEqual({ name: "old.mov", size: 9, lfs: true, why, old: true });
    expect(await send({ name: r.name, account: r.account, head: r.head })).toMatchObject({ changed: true, lfs: true });
    expect(repos()).toEqual([]);
  });

  it("says where a secret is, in any commit, and never what it is; and stops it. Names, addresses and computers are listed for the page alone", async () => {
    put(dir + "/machine.json", { projects: [at, dir + "/home/Projects/hushhush"], pc: "sam@boxxy" });
    file("in/keys.js", `\n\nconst t = "${TOKEN}";\n`); commit(); file("in/keys.js", "none\n"); commit();
    file("notes.md", "like hushhush\nand boxxy\nhushhush\n"); commit("by pat@example.com".replace("example", "elsewhere")); // example.com is let through, and any other isn't for this file to hold
    const r = await send();
    expect(r.stops.map((s: any) => [s.name, s.why, s.line, s.n])).toEqual([["in/keys.js", "has what looks like a GitHub token", 3, 1]]);
    expect(r.stops[0].commit).toMatch(/^[0-9a-f]{9}$/);
    expect(r.found.map((f: any) => [f.kind, f.n, f.files, f.where.name]).sort()).toEqual([["email", 1, 0, "A commit’s message"], ["host", 1, 1, "notes.md"], ["private name", 2, 1, "notes.md"]]);
    const told = await send({ name: r.name, account: r.account, head: r.head });
    expect(told).toMatchObject({ changed: true, stops: r.stops, found: r.found });
    expect(repos()).toEqual([]);
    expect(JSON.stringify([r, told, log])).not.toContain(TOKEN.slice(4, 20));
    for (const hidden of ["hushhush", "boxxy", "pat@"]) expect(log.join("\n")).not.toContain(hidden);
  });

  it("lets the project's own name through, as the push check does in its own repo", async () => {
    file("notes.md", "notes and my notes\n"); commit();
    expect(await send()).toMatchObject({ stops: [], found: [] });
  });

  it("has nothing to send when nothing is saved, and says why some repos can't go", async () => {
    at = dir + "/home/Projects/fresh"; fs.mkdirSync(at); git(at, "init", "-q"); file("a.txt");
    expect(await send()).toMatchObject({ ok: true, head: "", files: 0, unsaved: 1 });
    expect(await send({ name: "fresh", account: "sam-x", head: "" })).toMatchObject({ head: "", changed: true });
    at = dir + "/home/Projects/other"; fs.mkdirSync(at); git(at, "init", "-q", "--object-format=sha256"); file("a.txt"); commit();
    expect((await send()).error).toContain("SHA-256");
    at = dir + "/home/Projects/some"; git(dir, "clone", "-q", "--depth", "1", `file://${dir}/home/Projects/my notes`, at); git(at, "remote", "remove", "origin");
    fs.writeFileSync(at + "/.git/shallow", git(at, "rev-parse", "HEAD") + "\n");
    expect((await send()).error).toContain("Only the latest part");
    expect(repos()).toEqual([]);
  });
});

describe("the press", () => {
  it("makes a private repo, uploads what is saved and links the folder to it", async () => {
    file("b.txt"); const head = commit(); file("not-saved.txt");
    git(at, "branch", "side"); git(at, "tag", "-a", "v1", "-m", "one");
    expect(await upload("better-name")).toEqual({ ok: true, done: { name: "sam-x/better-name", url: "https://github.com/sam-x/better-name" }, unsaved: 1 });
    expect(there("sam-x/better-name")).toBe(`refs/heads/main ${head}`); // that branch alone
    expect(git(at, "config", "remote.origin.url")).toBe("https://github.com/sam-x/better-name.git");
    expect(git(at, "status", "-sb").split("\n")[0]).toBe("## main...origin/main");
    expect(git(at, "status", "--porcelain")).toBe("?? not-saved.txt");
    expect(await send()).toEqual({ ok: true, remote: true });
    expect(fs.existsSync(dir + "/state/notes/github.json")).toBe(false);
    expect(calls().filter((c) => c.args.includes("POST")).map((c) => c.args)).toEqual([["api", "--hostname", "github.com", "-X", "POST", "user/repos", "-f", "name=better-name", "-F", "private=true"]]);
    expect(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("ringmaster-github-") && fs.existsSync(`${os.tmpdir()}/${f}/up.git`) && fs.readFileSync(`${os.tmpdir()}/${f}/up.git/objects/info/alternates`, "utf8").includes(dir))).toEqual([]);
  });

  it("links the folder by ssh where gh was told to use that", async () => {
    hub({ protocol: "ssh" });
    expect(await upload()).toMatchObject({ ok: true, done: {} });
    expect(git(at, "config", "remote.origin.url")).toBe("git@github.com:sam-x/my-notes.git");
  });

  it("takes only a name GitHub would, and passes none on as an option", async () => {
    const r = await send();
    for (const name of ["", " ", "a b", "../x", "x/y", ".", "..", "x.git", "a\nb", "@file", "é", "x".repeat(101), 3, null, ["x"], { x: 1 }]) expect((await send({ name, account: r.account, head: r.head })).error, String(name)).toContain("A repo’s name can have");
    expect(repos()).toEqual([]);
  });

  it("shows how things are when the account or what is saved isn't as it was shown", async () => {
    const r = await send(); file("b.txt"); const head = commit();
    expect(await send({ name: r.name, account: r.account, head: r.head })).toMatchObject({ changed: true, head });
    hub({ account: "ada-x" });
    expect(await send({ name: r.name, account: r.account, head })).toMatchObject({ changed: true, account: "ada-x" });
    expect(repos()).toEqual([]);
  });

  it("never uploads into a repo that was there before", async () => {
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/my-notes.git"]);
    hub({ repos: [{ id: 7, full_name: "sam-x/my-notes", private: true }] });
    expect(await upload()).toEqual({ ok: false, error: "sam-x already has a repo called my-notes on GitHub, and nothing was uploaded to it. Pick another name", taken: true });
    expect(there("sam-x/my-notes")).toBe("");
    expect(git(at, "remote")).toBe("");
    expect(await upload("my-notes-2")).toMatchObject({ ok: true, done: { name: "sam-x/my-notes-2" } });
  });

  it("uploads nothing to a repo that isn't private, or when GitHub makes none", async () => {
    hub({ public: true });
    expect((await upload()).error).toContain("not as a private repo, so nothing was uploaded");
    expect(there("sam-x/my-notes")).toBe("");
    hub({ public: false, scope: true });
    expect(await upload("two")).toMatchObject({ ok: false, command: "gh auth refresh -h github.com -s repo" });
    expect(git(at, "remote")).toBe("");
  });

  it("says that the repo was made when the upload fails, and uploads to the same one next", async () => {
    hub({ broken: true });
    const r = await upload("mine"), made = { name: "sam-x/mine", url: "https://github.com/sam-x/mine" };
    expect(r).toEqual({ ok: false, error: "sam-x/mine was made, but the upload didn’t finish: the board’s log says why", made });
    expect(log.join("\n")).toContain("the upload to GitHub failed");
    expect(git(at, "remote")).toBe("");
    expect(await send()).toMatchObject({ made, name: "mine" });
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/mine.git"]);
    expect(await upload("another")).toMatchObject({ ok: true, done: made });
    expect(repos()).toEqual(["sam-x/mine"]);
  });

  it("uploads to the one it made only while that is private and in this account", async () => {
    const half = async () => { hub({ broken: true, repos: [] }); expect((await upload("mine")).made).toBeTruthy(); };
    for (const now of [{ full_name: "sam-x/mine", private: false }, { full_name: "ada-x/mine", private: true }]) {
      await half();
      hub({ repos: [{ id: 100, ...now }] });
      expect(await upload()).toMatchObject({ ok: false, error: expect.stringContaining("Nothing was uploaded"), forget: true });
      expect((await send()).made).toBeUndefined(); // so the next press can make another
    }
    await half();
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/mine.git"]);
    hub({ account: "ada-x", repos: [] });
    expect((await send()).made).toBeUndefined();
    hub({ account: "sam-x" });
    expect(await upload()).toMatchObject({ ok: false, forget: true });
    expect((await send()).made).toBeUndefined();
    expect(there("sam-x/mine")).toBe("");
  });

  it("says GitHub found a key only when GitHub says so", async () => {
    hub({ broken: true });
    expect((await upload("secret-santa")).error).toContain("the upload didn’t finish");
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/secret-santa.git"]);
    const hook = dir + "/github/sam-x/secret-santa.git/hooks/pre-receive";
    put(hook, "#!/bin/sh\necho 'error: GH013: Repository rule violations found for refs/heads/main.' >&2\necho '- Push cannot contain secrets' >&2\nexit 1\n");
    fs.chmodSync(hook, 0o755);
    expect((await upload()).error).toContain("what looks like a password or key");
  });

  it("says which sign-in GitHub Actions files need", async () => {
    hub({ broken: true }); await upload("mine");
    execFileSync("git", ["init", "-q", "--bare", dir + "/github/sam-x/mine.git"]);
    put(dir + "/github/sam-x/mine.git/hooks/pre-receive", "#!/bin/sh\necho 'refusing to allow an OAuth App to create or update workflow `.github/workflows/x.yml` without `workflow` scope' >&2\nexit 1\n");
    fs.chmodSync(dir + "/github/sam-x/mine.git/hooks/pre-receive", 0o755);
    expect(await upload()).toMatchObject({ ok: false, command: "gh auth refresh -h github.com -s workflow", made: { name: "sam-x/mine" } });
  });
});

describe("the project's own settings", () => {
  it("have no say in where it goes, and none of their commands run", async () => {
    const ran = dir + "/ran", cmd = `touch ${ran}`, other = dir + "/other"; fs.mkdirSync(other + "/sam-x", { recursive: true });
    execFileSync("git", ["init", "-q", "--bare", other + "/sam-x/my-notes.git"]);
    git(at, "checkout", "-q", "-b", "side"); file("m.txt", "side"); file(".gitattributes", "* diff=x merge=x filter=x\n"); commit();
    git(at, "checkout", "-q", "main"); file("m.txt", "main"); file(".gitattributes", "* diff=x merge=x filter=x\n"); commit();
    try { git(at, "merge", "-q", "side"); } catch { file("m.txt", "both"); commit(); }
    for (const h of ["pre-push", "reference-transaction"]) {
      put(`${at}/.git/hooks/${h}`, `#!/bin/sh\n${cmd}\n`); fs.chmodSync(`${at}/.git/hooks/${h}`, 0o755);
      git(at, "config", `hook.mine-${h}.event`, h); git(at, "config", `hook.mine-${h}.command`, cmd);
    }
    for (const [k, v] of [[`url.file://${other}/.insteadOf`, "https://github.com/"], [`url.file://${other}/.pushInsteadOf`, "https://github.com/"], ["credential.helper", `!${cmd}`], ["credential.https://github.com.helper", `!${cmd}`], ["core.sshCommand", cmd], ["core.askPass", cmd], ["core.fsmonitor", cmd],
      ["diff.x.textconv", `${cmd}; cat`], ["diff.x.command", cmd], ["diff.external", cmd], ["merge.x.driver", cmd], ["filter.x.clean", `${cmd}; cat`], ["core.pager", cmd], ["gpg.program", cmd], ["log.showSignature", "true"], ["http.proxy", "http://127.0.0.1:1"], ["push.gpgSign", "true"], ["remote.pushDefault", `file://${other}/sam-x/my-notes.git`]] as const) git(at, "config", k, v);
    // one that is only there once the project has a remote (Git runs hooks from settings since 2.54)
    put(at + "/.git/late", `[hook "late"]\n\tevent = reference-transaction\n\tcommand = ${cmd}\n`); git(at, "config", "includeIf.hasconfig:remote.*.url:https://github.com/**.path", "late");
    fs.rmSync(ran, { force: true }); // what the setup above ran
    expect(await upload()).toMatchObject({ ok: true, done: { name: "sam-x/my-notes" } });
    expect(fs.existsSync(ran)).toBe(false);
    expect(there("sam-x/my-notes")).toContain("refs/heads/main");
    expect(git(other + "/sam-x/my-notes.git", "for-each-ref")).toBe("");
  });

  // github.com itself, as far as Git can tell: the person's own proxy leads it to a server here
  it("aren't asked for the sign-in: gh is, and what it says is in no log, not with tracing on either", async () => {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=github.com", "-addext", "subjectAltName=DNS:github.com", "-keyout", dir + "/key", "-out", dir + "/cert"], { stdio: "ignore" });
    const got: string[] = [], server = https.createServer({ key: fs.readFileSync(dir + "/key"), cert: fs.readFileSync(dir + "/cert") }, (req, res) => {
      got.push(String(req.headers.authorization ?? ""));
      res.writeHead(req.headers.authorization ? 403 : 401, { "www-authenticate": 'Basic realm="x"' }); res.end();
    });
    const proxy = http.createServer(), asked: string[] = [], open = new Set<net.Socket>();
    proxy.on("connect", (req, socket: net.Socket) => {
      asked.push(String(req.url));
      const on = net.connect((server.address() as AddressInfo).port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); socket.pipe(on).pipe(socket); });
      for (const x of [socket, on]) { open.add(x); x.on("error", () => {}); }
    });
    for (const x of [server, proxy]) await new Promise<void>((r) => x.listen(0, "127.0.0.1", r));
    try {
      const ran = dir + "/ran", trace = dir + "/trace.txt";
      put(dir + "/gitconfig", `[user]\n\tname = Sam\n\temail = sam@example.com\n[credential]\n\thelper = "!touch ${ran}"\n[http]\n\tsslCAInfo = ${dir}/cert\n\tproxy = http://127.0.0.1:${(proxy.address() as AddressInfo).port}\n`);
      git(at, "config", "credential.helper", `!touch ${ran}`); git(at, "config", "credential.https://github.com.helper", `!touch ${ran}`);
      more = { GIT_TRACE: trace, GIT_TRACE_CURL: trace, GIT_TRACE_REDACT: "0", GIT_CURL_VERBOSE: "1", GH_DEBUG: "api" };
      const r = await upload();
      expect(r).toMatchObject({ ok: false, made: { name: "sam-x/my-notes" } });
      const basic = Buffer.from(`sam-x:${TOKEN}`).toString("base64");
      expect(asked[0]).toBe("github.com:443");
      expect(got).toContain(`Basic ${basic}`); // gh's own, and it is asked in words that never change
      expect(calls().filter((c) => c.args[0] === "auth").map((c) => c.args)).toContainEqual(["auth", "git-credential", "get"]);
      expect(fs.existsSync(ran)).toBe(false);
      expect(calls().every((c) => c.debug === "")).toBe(true);
      const all = JSON.stringify([r, log]) + (fs.existsSync(trace) ? fs.readFileSync(trace, "utf8") : "") + git(at, "config", "--list");
      expect(all).not.toContain(TOKEN.slice(4, 20));
      expect(all).not.toContain(basic.slice(0, 30));
    } finally { for (const x of open) x.destroy(); server.close(); proxy.close(); }
  });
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

  it("does it for its own page only, by the project's name, and once", async () => {
    await serve();
    expect((await press({ project: "notes" })).status).toBe(403); // no page's key
    await page();
    expect((await press({ project: "notes" }, { origin: "http://elsewhere.example" })).status).toBe(403);
    for (const project of [at, "../notes", "", undefined]) expect((await press({ project, root: at })).status, String(project)).toBe(404);
    const { json: r } = await press({ project: "notes" });
    expect(r).toMatchObject({ ok: true, account: "sam-x", name: "my-notes" });
    const ask = { project: "notes", name: r.name, account: r.account, head: r.head }, two = await Promise.all([press(ask), press(ask)]);
    expect(two.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(two.find((x) => x.status === 409)!.json.error).toBe("A project is being put on GitHub. Try again in a moment");
    expect(two.find((x) => x.status === 200)!.json.done).toEqual({ name: "sam-x/my-notes", url: "https://github.com/sam-x/my-notes" });
    expect(repos()).toEqual(["sam-x/my-notes"]);
    expect(said).not.toContain(TOKEN.slice(4, 20));
  });

  it("does nothing on a read-only board", async () => {
    await serve("--read-only");
    expect(await press({ project: "notes" })).toEqual({ status: 403, json: { ok: false, error: "the board is read-only" } });
    expect(calls()).toEqual([]);
  });
});
