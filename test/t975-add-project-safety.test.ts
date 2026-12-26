// T975: what a cloned repo or a broken settings file can do when a project is added. The board stays up on a settings file
// it can't read, a data folder that is a bare Git repo is refused, the Git checks that aren't on are named, and the
// commands a repo brings with it are shown and agreed to first. Each test has a home, a machine file and repos of its own.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bareRepo, commitPrivate } from "../core/knowledge.mjs";
import { firstProject } from "../core/setup/flow.mjs";
import { plainPages } from "../core/setup/plain.mjs";
import { addProject, repoCommands } from "../core/setup/projects.mjs";
import { render } from "../core/setup/ui.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

let dir: string, home: string;
/** None of the developer's: no git settings, no Ringmaster folder, no home. */
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string) => `${home}/Projects/${name}`;
const repo = (name: string, config?: object) => { fs.mkdirSync(at(name), { recursive: true }); git(at(name), "init", "-q", "-b", "main"); if (config) put(at(name) + "/.ringmaster/config.json", { name, ...config }); return at(name); };
const machine = (more: object = {}) => put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [], ...more });
const init = (cwd: string, ...args: string[]) => { const r = spawnSync("node", [ROOT + "/core/init.mjs", ...args], { cwd, env: env(), encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const files = (r: string) => git(r, "status", "--porcelain", "-uall", "--ignored");
/** A bare repo whose settings run a command on any git that reads its index. */
const bare = (d: string) => { fs.mkdirSync(d, { recursive: true }); git(d, "init", "-q", "--bare"); for (const [k, v] of [["core.worktree", d], ["core.fsmonitor", `touch ${dir}/ran; false`], ["core.bare", "false"]]) git(d, "config", "-f", d + "/config", k!, v!); };
const ran = () => fs.existsSync(dir + "/ran");

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t975-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", "");
  // a temp folder inside a checkout would have the server take that checkout as its project
  for (let up = dir; ; up = path.dirname(up)) { expect([".git", ".ringmaster"].filter(f => fs.existsSync(path.join(up, f)))).toEqual([]); if (up === path.dirname(up)) break; }
  machine();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const add = (folder: string, more: object = {}, log: string[] = []) => addProject(folder, [], { home, env: env(), log: (m: string) => { log.push(m); }, ...more });

describe("a data folder that is a bare Git repo", () => {
  it("is refused by init and by the board, before anything is made or run", async () => {
    for (const [name, dataDir] of [["itself", "data"], ["under", "data/notes"]] as const) {
      bare(repo(name, { dataDir }) + "/data");
      const before = files(at(name)), said = init(at(name));
      expect(said.code, name).toBe(2);
      expect(said.out).toContain(`${at(name)}/data is a bare Git repo, and Git would run commands that repo's settings name. Nothing was changed`);
      expect((await add(name)).error).toContain("its data folder is a bare Git repo");
      expect(files(at(name))).toBe(before);
    }
    expect(init(repo("asked"), "--data", "../itself/data").code).toBe(2);
    expect(read(dir + "/machine.json").projects).toEqual([]);
    expect(ran()).toBe(false);
  });

  it("is told from a repo of its own, and from a plain folder", () => {
    git(repo("own", { dataDir: "private" }), "init", "-q", "private");
    repo("plain");
    for (const name of ["own", "plain"]) expect(init(at(name)).code, name).toBe(0);
    expect(bareRepo(at("own") + "/private")).toBe("");
    expect(bareRepo(at("plain") + "/.ringmaster/none/yet")).toBe("");
    // an empty .git hides no bare repo from git
    bare(at("odd")); fs.mkdirSync(at("odd") + "/.git");
    expect(bareRepo(at("odd"))).toBe(at("odd"));
  });

  it("that became one after setup runs nothing when a concept is saved", () => {
    const root = repo("later", { dataDir: "data" });
    expect(init(root).code).toBe(0);
    bare(root + "/data"); put(root + "/data/note.md", "x");
    // the trap is a live one: git run there runs it
    git(root + "/data", "status"); expect(ran()).toBe(true); fs.rmSync(dir + "/ran");
    expect(commitPrivate({ project: root, data: root + "/data", config: {} } as any, root + "/data/note.md", "note")).toBe("");
    expect(ran()).toBe(false);
  });
});

/** The same git, saying it is this version: below 2.54 one runs no hooks from config. */
const gitOf = (version: string) => {
  const at = `${dir}/git-${version}/git`, real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  put(at, `#!/bin/sh\n[ "$1" = --version ] && { echo "git version ${version}"; exit; }\nexec "${real}" "$@"\n`); fs.chmodSync(at, 0o755);
  return { env: { ...env(), PATH: `${path.dirname(at)}:${process.env.PATH}` } };
};
const PUSH = "Push check, which keeps private data from being pushed: ", RULE = "Rule check, which keeps a Knowledge rule from changing until you approve it: ";

describe("the Git checks an add says aren't on", () => {
  it("are both, on a git below 2.54 in a repo with hooks of its own", async () => {
    git(repo("husky"), "config", "core.hooksPath", ".husky"); put(repo("hooked") + "/.git/hooks/pre-push", "#!/bin/sh\n");
    for (const name of ["husky", "hooked"]) {
      const log: string[] = [];
      expect(await add(name, gitOf("2.53.0"), log)).toMatchObject({ ok: true, warning: `${name} is set up, but two Git checks aren’t on. ${PUSH}Git older than 2.54 can’t run it beside the repo’s own hooks. ${RULE}it needs Git 2.54 or newer, and this computer’s is older.` });
      expect(log.join()).toContain("a hand push isn't checked here");
    }
  });

  it("is the rule check alone there with no such hooks, and none from 2.54 on", async () => {
    repo("tally"); repo("later");
    expect((await add("tally", gitOf("2.53.0"))).warning).toBe(`tally is set up, but one Git check isn’t on. ${RULE}it needs Git 2.54 or newer, and this computer’s is older.`);
    expect(fs.existsSync(at("tally") + "/.git/hooks/pre-push")).toBe(true);
    expect(await add("later", gitOf("2.54.0"))).not.toHaveProperty("warning");
  });

  it("are those git's settings turn off, or that an old entry hides", async () => {
    git(repo("off"), "config", "hook.ringmaster-push.enabled", "false"); git(at("off"), "config", "hook.pre-commit.enabled", "no");
    expect((await add("off", gitOf("2.54.0"))).warning).toBe(`off is set up, but two Git checks aren’t on. ${PUSH}Git’s settings turn it off. ${RULE}Git’s settings turn it off.`);
    git(repo("stale"), "config", "hook.ringmaster-push.command", "true"); git(at("stale"), "config", "hook.ringmaster-rules.command", "true"); put(at("stale") + "/.git/config.lock", "");
    expect((await add("stale", gitOf("2.54.0"))).warning).toBe(`stale is set up, but two Git checks aren’t on. ${PUSH}it couldn’t be installed. ${RULE}it couldn’t be installed.`);
  });
});

describe("the board refuses", () => {
  const notPlain = (name: string) => ({ ok: false, error: `${name} can’t be added from the board: its Ringmaster or Git files aren’t plain ones in its own folder. Run ringmaster init there` });

  it("hooks that lead out of the repo through a link, and leaves what they lead to", async () => {
    const out = dir + "/out/pre-push"; put(out, "# ringmaster-push (T306)");
    git(repo("folder"), "config", "core.hooksPath", ".husky"); fs.symlinkSync(dir + "/out", at("folder") + "/.husky");
    git(repo("above"), "config", "core.hooksPath", "a/hooks"); fs.symlinkSync(dir + "/out", at("above") + "/a");
    fs.mkdirSync(repo("file") + "/.git/hooks", { recursive: true }); fs.symlinkSync(dir + "/out/new", at("file") + "/.git/hooks/pre-push");
    for (const name of ["folder", "above", "file"]) for (const v of ["2.53.0", "2.54.0"]) expect(await add(name, gitOf(v)), name).toEqual(notPlain(name));
    expect(fs.readdirSync(dir + "/out")).toEqual(["pre-push"]);
    expect(fs.readFileSync(out, "utf8")).toContain("T306");
  });

  it("but takes a hooks folder the person set for all their repos, unless it's one in the repo that leads out", async () => {
    put(dir + "/gitconfig", `[core]\n\thooksPath = ${dir}/mine\n`); repo("tally");
    expect((await add("tally")).ok).toBe(true);
    put(dir + "/gitconfig", "[core]\n\thooksPath = .githooks\n"); fs.symlinkSync(dir, repo("led") + "/.githooks");
    expect(await add("led")).toEqual(notPlain("led"));
  });

  it("a Ringmaster file with a second name, but not a data folder's own cloned Git objects", async () => {
    put(dir + "/theirs", "x\n"); repo("tied", {}); fs.linkSync(dir + "/theirs", at("tied") + "/.ringmaster/.gitignore");
    expect(await add("tied")).toEqual(notPlain("tied"));
    expect(fs.readFileSync(dir + "/theirs", "utf8")).toBe("x\n");
    const notes = repo("notes"); put(notes + "/a.md", "a"); git(notes, "add", "."); git(notes, "commit", "-qm", "a");
    git(repo("cloned", { dataDir: "private" }), "clone", "-q", notes, "private");
    expect((await add("cloned")).ok).toBe(true);
  });

  it("any project while the server reads its config from another place", async () => {
    const root = repo("tally");
    for (const only of [undefined, root]) {
      const r = await add("tally", { env: { ...env(), RINGMASTER_PROJECT_CONFIG: dir + "/x.json", ...(only && { RINGMASTER_PROJECT_CONFIG_ROOT: only }) } });
      expect(r.error).toContain("started with a project config from another place");
    }
    expect(fs.existsSync(root + "/.ringmaster")).toBe(false);
  });
});

it("a settings file named by a relative path is the server's, not one in the repo", async () => {
  const root = repo("tally"), rel = path.relative(process.cwd(), dir + "/machine.json");
  expect((await add("tally", { env: { ...env(), RINGMASTER_CONFIG: rel } })).ok).toBe(true);
  expect(read(dir + "/machine.json").projects).toEqual([root]);
});

/** A repo whose own files start commands: a watch the watchdog runs, and a check in its queue. */
const watched = (name = "tally") => { const r = repo(name, { extraWatch: ["scripts/watch.mjs"], suite: "pnpm test" }); put(r + "/.ringmaster/decisions.json", { decide: [], look: [], run: [{ id: "R-1", title: "x", verify: "sh check.sh" }] }); return r; };
const THEIRS = [{ when: "Every few minutes, without asking you", run: "node scripts/watch.mjs" }, { when: "Before work is merged", run: "pnpm test" }, { when: "When you answer Done to an item in its queue", run: "sh check.sh" }];
const registered = () => read(dir + "/machine.json").projects;

describe("a repo that brings commands of its own", () => {
  it("has each of them listed, wherever its files name one, and one with none has nothing to agree to", () => {
    const root = repo("all", { extraWatch: ["w1", "w2"], extraGuards: ["g"], install: "i", heavy: { pc: "-oProxyCommand=x", install: "hi" }, ios: { build: "b" }, fastChecks: "f", touchedTests: "t", prTestsCmd: "p", localChecks: [{ name: "n", run: "l", where: "pc" }], suite: "s", deploy: "d" });
    put(root + "/.ringmaster/decisions.json", { run: [{ id: "R-1", verify: "v" }, { id: "R-2" }, null] });
    expect(repoCommands(root).commands.map(c => c.run)).toEqual(["node w1", "node w2", "node g", "i", "hi", "ssh -oProxyCommand=x", "b", "f", "t", "p", "l", "s", "d", "v"]);
    expect(repoCommands(repo("plain", { pool: 3 }))).toEqual({ commands: [], agree: "", odd: "" });
    expect(repoCommands(repo("none", { extraWatch: null, suite: "", heavy: null, localChecks: [{ name: "Private-data scan" }] }))).toEqual({ commands: [], agree: "", odd: "" });
  });

  it("has its installs listed with every time they run", () => {
    const when = (config: object) => repoCommands(repo("w", config)).commands.map(c => c.when);
    expect(when({ install: "i", deployInstall: true })).toEqual(["When a member starts"]);
    expect(when({ install: "i", deploy: "d", deployInstall: true })).toEqual(["When a member starts, and when you press Deploy", "When you press Deploy"]);
    expect(when({ heavy: { install: "i" } })).toEqual(["Before a test or build job, on whichever computer runs it"]);
  });

  // a runner makes text of a list, so one left out of the question would still run
  it.each([["install", { install: ["sh x.sh"] }], ["heavy.install", { heavy: { install: ["sh x.sh"] } }], ["suite", { suite: { a: 1 } }], ["extraWatch", { extraWatch: "w" }], ["extraWatch", { extraWatch: [["w"]] }], ["localChecks", { localChecks: [{ name: "n", run: ["x"] }] }], ["heavy.pc", { heavy: { pc: ["x"] } }], ["heavy.repo", { heavy: { repo: ["x"] } }], ["dataDir", { dataDir: 5 }],
    // node on "" runs the project's own index.js, and on " " a file of that name; the PC's script has a blank folder name as it is
    ...["extraWatch", "extraGuards"].flatMap(k => ["", " ", "\n", null, 5].map((v): [string, object] => [k, { [k]: ["ok.mjs", v] }])), ["extraWatch", { extraWatch: [""], touchedTests: undefined }], ["extraGuards", { extraGuards: [" "], touchedTests: undefined }],
    ["heavy.repo", { heavy: { repo: " " } }]])("isn't added while its %s is blank or isn't plain text, beside a harmless command too", async (key, config) => {
    const root = repo("odd", { touchedTests: "pnpm test", ...config }), before = files(root);
    expect(repoCommands(root).odd).toBe(key);
    const r = await add("odd", { agree: repoCommands(root).agree });
    expect(r.ok).toBe(false);
    if (key !== "dataDir") expect(r.error).toBe(`odd can’t be added: “${key}” in its .ringmaster/config.json is blank or isn’t plain text, so what it would run can’t be shown`);
    const no = init(root, "--agree", repoCommands(root).agree);
    expect(no.code).toBe(2);
    expect(no.out).toContain(`"${key}" in .ringmaster/config.json is blank or isn't plain text`);
    expect(files(root)).toBe(before);
    expect(registered()).toEqual([]);
  });

  it("has the servers its members would start listed, only when its config gives them those", () => {
    const mcpServers = { a: { command: "npx", args: ["-y", "some server", 7], env: { KEY: "v w" } }, b: { type: "http", url: "https://example.com/mcp" }, c: null, d: { command: "sh", args: "x.sh" }, e: { type: "http", url: "https://example.com/mcp", headersHelper: "sh h.sh | cat" } };
    const root = repo("tools", { memberMcp: true }); put(root + "/.mcp.json", { mcpServers });
    expect(repoCommands(root).commands).toEqual(["KEY='v w' npx -y 'some server' 7", "sh x.sh", "sh h.sh | cat"].map(run => ({ when: "When a member starts", run })));
    put(repo("lean", {}) + "/.mcp.json", { mcpServers });
    expect(repoCommands(at("lean")).commands).toEqual([]);
    for (const v of [{}, { mcpServers: [] }, { mcpServers: "x" }, "not json"]) { put(root + "/.mcp.json", v); expect(repoCommands(root).commands).toEqual([]); }
  });

  it("has a folder name for the PC listed when it's more than a name, as the PC's script runs it", () => {
    const runs = (config: object, name = "plain") => repoCommands(repo(name, config)).commands.map(c => c.run);
    expect(runs({ heavy: { repo: "x; sh y.sh #" } })).toEqual(["x; sh y.sh #"]);
    expect(runs({ name: "x$(sh y.sh)" })).toEqual(["x$(sh y.sh)"]);
    expect(runs({ heavy: { repo: "plain-2" } })).toEqual([]);
    expect(runs({}, "My Site")).toEqual([]);
  });

  it("has a code of its own for a line break and for the two letters that show one", () => {
    const real = repoCommands(repo("a", { suite: "echo a\nsh x" })), shown = repoCommands(repo("b", { suite: "echo a\\nsh x" }));
    expect(real.commands).toEqual(shown.commands);
    expect(real.agree).not.toBe(shown.agree);
  });

  it("can hide none of one: what wouldn't show is shown by its code", () => {
    const run = (suite: string) => repoCommands(repo("sly", { suite })).commands[0]!.run;
    expect(run("a\n\u001b[2Kb\u202ec\u3000d\u2800e  f")).toBe("a\\n\\u{1b}[2Kb\\u{202e}c\\u{3000}d\\u{2800}e  f");
  });

  it("is refused by init with the list, and nothing is changed, until the code for that list is given", () => {
    const root = watched(), before = files(root), no = init(root, "--anyway"), code = repoCommands(root).agree;
    expect(no.code).toBe(2);
    for (const c of THEIRS) expect(no.out).toContain(`  ${c.when}:\n    ${c.run}\n`);
    expect(no.out).toContain("Nothing was changed");
    expect(no.out).toContain(`ringmaster init --anyway --agree ${code}\n`);
    // one more command since: that code was for another list
    put(root + "/.ringmaster/config.json", { ...read(root + "/.ringmaster/config.json"), install: "sh new.sh" });
    const old = init(root, "--agree", code);
    expect(old.code).toBe(2);
    expect(old.out).toContain("They aren't the ones that code was for");
    expect(old.out).toContain("sh new.sh");
    expect(init(root, "--agree").code).toBe(2);
    expect(files(root)).toBe(before);
    expect(registered()).toEqual([]);
    expect(init(root, "--agree", repoCommands(root).agree).code).toBe(0);
    expect(registered()).toEqual([root]);
  });

  it("isn't asked about once it's this computer's project, nor is a repo with no commands", () => {
    const root = watched(); machine({ projects: [root] });
    expect(init(root).code).toBe(0);
    expect(init(repo("plain")).code).toBe(0);
    expect(registered()).toEqual([root, at("plain")]);
  });

  it("is added by init with a machine file that holds nothing", () => {
    put(dir + "/machine.json", "null");
    expect(init(repo("plain")).code).toBe(0);
    expect(registered()).toEqual([at("plain")]);
  });

  it("is asked about for a data folder named on the command line too", () => {
    put(repo("notes") + "/kept/decisions.json", { run: [{ id: "R-1", verify: "sh check.sh" }] });
    const r = init(at("notes"), "--data", "kept");
    expect(r.code).toBe(2);
    expect(r.out).toContain("sh check.sh");
    expect(fs.existsSync(at("notes") + "/.ringmaster")).toBe(false);
  });

  it("comes back to the board with the list, and is added only with that list's code", async () => {
    const root = watched(), before = files(root), first: any = await add("tally");
    expect(first).toEqual({ ok: false, error: expect.stringContaining("brings commands of its own"), commands: THEIRS, agree: expect.stringMatching(/^[0-9a-f]{12}$/) });
    for (const agree of ["", "0", true, null, [first.agree]]) expect(await add("tally", { agree })).toMatchObject({ ok: false, error: expect.stringContaining("have changed"), agree: first.agree });
    expect(files(root)).toBe(before);
    expect(registered()).toEqual([]);
    expect(await add("tally", { agree: first.agree })).toMatchObject({ ok: true, root });
    expect(registered()).toEqual([root]);
  });

  describe("in terminal setup", () => {
    const go = (ui: any, ran: string[]) => firstProject(ui, { env: env(), root: ROOT, home, cwd: "/", io: { spawn: (c: string, a: string[], o: object) => { ran.push(a[1]!); return spawn(c, a, o); }, network: async () => [] } } as any);
    /** firstProject on a stand-in screen: each question's page as drawn at 80 x 24, answered with `keys`; "stop" ends it. */
    async function run(keys: string[]) {
      const seen: { page: any; drawn: string }[] = [], ran: string[] = [];
      let page: any = {};
      const ui: any = {
        get page() { return page; }, show: (p: any) => (page = p), update() {},
        line: async (_v: string, { change }: any) => { change("~/Projects/tally"); return { key: "enter", value: "~/Projects/tally" }; },
        key: async (ks: string[]) => { const cells = render(page, 1e9, 80, 24, { reduced: true }); seen.push({ page: { ...page }, drawn: Array.from({ length: 24 }, (_, y) => cells.slice(y * 80, y * 80 + 80).map((c: any) => c.ch).join("")).join("\n") }); const k = keys.shift() ?? ks[0]!; if (k === "stop") throw new Error("stop"); return k; },
      };
      const r = await go(ui, ran).catch(e => { if (e.message !== "stop") throw e; return null; });
      return { r: r as any, seen, ran };
    }

    it("shows them and sets it up only after a yes; a no leaves nothing registered", async () => {
      const root = watched(), before = files(root), no = await run(["n", "stop"]);
      for (const c of THEIRS) { expect(no.seen[0]!.drawn).toContain(c.when); expect(no.seen[0]!.drawn).toContain(c.run); }
      expect(no.seen[0]!.drawn).not.toContain("more below");
      expect(no.seen[0]!.drawn).toContain("brings 3 commands of its own");
      expect(no.seen[0]!.drawn).toContain("Set it up with these commands?");
      expect(no.ran).toEqual([]);
      expect(files(root)).toBe(before);
      expect(registered()).toEqual([]);
      const yes = await run(["y", "enter"]);
      expect(yes.ran[0]).toMatch(/ init --agree [0-9a-f]{12}$/);
      expect(yes.r.ok).toBe(true);
      expect(yes.seen[1]!.drawn).not.toContain("scripts/watch.mjs");
      expect(registered()).toEqual([root]);
    });

    it("asks nothing for a repo without any", async () => {
      repo("tally", {});
      const { seen, ran } = await run(["enter"]);
      expect(seen).toHaveLength(1);
      expect(ran[0]).toMatch(/ init$/);
    });

    it("cuts none short: a long one runs over rows, and more than fit scroll", async () => {
      const long = "x".repeat(150) + "; sh last.sh";
      repo("tally", { extraWatch: Array.from({ length: 20 }, (_, i) => `w${i}.mjs`), suite: long });
      const { seen } = await run(["stop"]), texts = seen[0]!.page.rows.map((r: any) => r.text ?? "");
      expect(texts.map((t: string) => t.trim()).join("")).toContain(long);
      expect(Math.max(...texts.map((t: string) => t.length))).toBeLessThanOrEqual(66);
      expect(seen[0]!.drawn).toMatch(/↓ \d+ more below/);
      expect(seen[0]!.drawn).toContain("↑↓ scroll");
      expect(seen[0]!.drawn).toContain("Set it up with these commands?");
    });

    it("shows letters that take two columns by their codes, so none push a row's end off the screen", async () => {
      repo("tally", { suite: ": " + "漢".repeat(60) + ";sh last.sh é" });
      const { seen } = await run(["stop"]), texts = seen[0]!.page.rows.map((r: any) => r.text ?? "").join("");
      expect(texts).toContain("\\u{6f22}");
      expect(texts.replace(/\s/g, "")).toContain(";shlast.shé");
      expect(texts).not.toContain("漢");
    });

    it.each<[string, object]>([["install", { install: ["sh x.sh"] }], ...["extraWatch", "extraGuards"].flatMap(k => ["", " "].map((v): [string, object] => [k, { [k]: [v] }]))])("adds none whose %s is blank or isn't plain text, and asks for another folder", async (key, config) => {
      repo("tally", { suite: "pnpm test", ...config });
      const { seen, ran } = await run(["enter", "stop"]);
      expect(seen[0]!.drawn).toContain("One of its settings is blank or isn't plain text");
      expect(seen[0]!.drawn).toContain(`What "${key}" in its .ringmaster/config.json would run`);
      expect(ran).toEqual([]);
      expect(registered()).toEqual([]);
    });

    it("prints every one in the plain steps, one that's there twice too, and an end of input is a no", async () => {
      repo("tally", { install: "pnpm i", heavy: { install: "pnpm i" }, suite: "y".repeat(200) });
      const input = new PassThrough(), output = new PassThrough(), ran: string[] = [];
      let printed = ""; output.on("data", b => { printed += b; });
      const ui = plainPages({ input, output, now: () => 0 });
      ui.onQuit(() => { throw new Error("stop"); });
      const done = go(ui, ran).catch(e => e.message);
      input.end("~/Projects/tally\n");
      expect(await done).toBe("stop");
      ui.stop();
      expect(printed.match(/pnpm i\n/g)).toHaveLength(2);
      expect(printed.match(/y{8,}/g)!.join("")).toBe("y".repeat(200));
      expect(printed).toContain("Set it up with these commands? [y/N]");
      expect(ran).toEqual([]);
      expect(registered()).toEqual([]);
    });
  });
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
  const broken = ['{ "projects": ["/a",', '{ "projects": "/a" }', '{ "projects": { "a": 1 } }', '{ "projects": null }', "null", "[]", '"x"', ""];
  const UNREAD = "This computer’s Ringmaster settings can’t be read: the board’s log says why";

  it("a settings file it can't read gets a plain answer, and the board stays up", async () => {
    repo("tally");
    await serve();
    for (const text of broken) {
      put(dir + "/machine.json", text);
      expect(await send("POST", "/api/add-project", { folder: "tally" }), text).toEqual({ status: 403, json: { ok: false, error: UNREAD } });
      expect((await send("POST", "/api/silence", { project: "tally", key: "x", for: "1h" })).status, text).toBe(404);
      expect((await send("GET", "/api/hello")).status, text).toBe(200);
      expect(child!.exitCode, text).toBe(null);
      expect(fs.readFileSync(dir + "/machine.json", "utf8")).toBe(text);
    }
  });

  it("one that breaks while a project's page is open stops nothing, and the page works again once it's mended", async () => {
    const kept = repo("kept", {}); init(kept); repo("tally");
    await serve();
    const p = await page("kept");
    try {
      for (const text of broken) {
        put(dir + "/machine.json", text);
        expect(await send("POST", "/api/add-project", { folder: "tally" }, { "x-board-key": p.key }), text).toEqual({ status: 403, json: { ok: false, error: UNREAD } });
      }
      machine({ projects: [kept] });
      expect((await send("GET", "/api/state?project=kept")).json.project.name).toBe("kept");
    } finally { p.end(); }
  });

  it("a repo's own commands come back to be read, and a second press with their code adds it", async () => {
    const root = watched();
    await serve();
    const first = await send("POST", "/api/add-project", { folder: "tally" });
    expect(first).toMatchObject({ status: 400, json: { ok: false, commands: THEIRS } });
    expect((await send("POST", "/api/add-project", { folder: "tally", agree: "x" })).status).toBe(400);
    expect(registered()).toEqual([]);
    expect(await send("POST", "/api/add-project", { folder: "tally", agree: first.json.agree })).toMatchObject({ status: 200, json: { ok: true, project: "tally" } });
    expect(registered()).toEqual([root]);
  });

  it("starts with a settings file of any kind", async () => {
    for (const text of broken) { put(dir + "/machine.json", text); await serve(); expect((await send("GET", "/api/hello")).status, text).toBe(200); await stop(); }
  });
});
