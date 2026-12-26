// T998: what a project brings is agreed to when it's added, and again once it has changed: no member starts on commands,
// tools or a team folder that came with a pull. And a teamDir is in the list agreed to. Each test has a home, a machine file
// and repos of its own; `git` is the real one, its calls written down.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firstProject } from "../core/setup/flow.mjs";
import { plainPages } from "../core/setup/plain.mjs";
import { addProject, agreement, byWhen, repoCommands } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

let dir: string, home: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, PATH: `${dir}/bin:${process.env.PATH}`, GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", CLAUDE_BIN: "false" };
}
const git = (cwd: string, ...a: string[]) => execFileSync(GIT, ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string) => `${home}/Projects/${name}`;
const config = (name: string, c: object) => put(at(name) + "/.ringmaster/config.json", { name, ...c });
const repo = (name: string, c?: object) => { fs.mkdirSync(at(name), { recursive: true }); git(at(name), "init", "-q", "-b", "main"); if (c) config(name, c); return at(name); };
const init = (cwd: string, ...args: string[]) => { const r = spawnSync("node", [ROOT + "/core/init.mjs", ...args], { cwd, env: env(), encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
/** Starts a member: one that isn't refused goes on to this repo having no first save, and stops there. */
const team = (root: string, ...args: string[]) => { const r = spawnSync("bash", [ROOT + "/core/team.sh", ...(args.length ? args : ["eng1", "feature/x", "a brief"])], { cwd: root, env: { ...env(), RINGMASTER_PROJECT: root }, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const STARTS = { code: 1, out: expect.stringContaining("no first save on main yet") };
const refused = (what: string, root: string) => ({ code: 2, out: `ringmaster team: this project's ${what} changed since the last yes to what it brings, so no member was started: to see what it brings now and agree, run in ${root}: ringmaster init\n` });
const machine = () => JSON.parse(fs.readFileSync(dir + "/machine.json", "utf8"));
const computer = (more: object = {}) => put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [], ...more });
/** What git was called with since the last look, but for the one question that finds the project a command is run in. */
const calls = () => { const f = dir + "/calls", t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; fs.rmSync(f, { force: true }); return t.split("\n").filter(l => !l.endsWith(" rev-parse --path-format=absolute --git-common-dir")).join("\n"); };
/** A project added here with a yes to what its config `c` brings. */
const added = (name: string, c: object) => { const root = repo(name, c), code = repoCommands(root).agree; expect(init(root, ...(code ? ["--agree", code] : [])).code).toBe(0); return root; };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t998-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp", "bin"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", "[user]\n\tname = Sam\n\temail = sam@example.com\n");
  put(dir + "/bin/git", `#!/bin/sh\necho "git $*" >> ${dir}/calls\nexec ${GIT} "$@"\n`);
  fs.chmodSync(dir + "/bin/git", 0o755);
  computer();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a change to what a project brings, after it was added", () => {
  it("refuses the next member's start before any git, until init has a yes to the list as it is now", () => {
    const root = added("tally", { allowedTools: ["Bash(pnpm:*)"], install: "pnpm i" }), old = repoCommands(root).agree;
    expect(team(root)).toEqual(STARTS);
    config("tally", { allowedTools: ["Bash(*)"], install: "pnpm i" });
    const before = machine(); calls();
    expect(team(root)).toEqual(refused('"allowedTools"', root));
    expect(team(root, "auto", "feature/x", "a brief")).toEqual(refused('"allowedTools"', root));
    expect(calls()).toBe("");
    const code = repoCommands(root).agree;
    for (const args of [[], ["--agree", old]]) {
      const no = init(root, ...args);
      expect(no.code).toBe(2);
      expect(no.out).toContain(`this project's "allowedTools" changed since the last yes to what it brings`);
      expect(no.out).toContain("    Bash(*)\n");
      expect(no.out).toContain(`ringmaster init --agree ${code}`);
    }
    expect(machine()).toEqual(before);
    expect(team(root).code).toBe(2);
    const yes = init(root, "--agree", code);
    expect([yes.code, yes.out]).toEqual([0, expect.stringContaining('agreed to again: "allowedTools"')]);
    expect(team(root)).toEqual(STARTS);
    expect(init(root)).toEqual({ code: 0, out: expect.not.stringContaining("agreed to again") });
  });

  it.each<[string, object, object, string]>([
    ["a new one", {}, { install: "sh x.sh" }, '"install"'],
    ["a teamDir", { teamDir: "../a" }, { teamDir: "../b" }, '"teamDir"'],
    ["the PC's", { heavy: { install: "a" } }, { heavy: { install: "b" } }, '"heavy.install"'],
    ["a watch, and a server", { memberMcp: true, extraWatch: ["a"] }, { memberMcp: true, extraWatch: ["a", "b"] }, '"extraWatch" and .mcp.json'],
    ["one written so it can't be shown", {}, { suite: ["sh x.sh"] }, '"suite"'],
  ])("is named: %s", (_, was, now, what) => {
    const root = added("tally", was); config("tally", now);
    if (what.includes(".mcp.json")) put(root + "/.mcp.json", { mcpServers: { s: { command: "x" } } });
    expect(team(root)).toEqual(refused(what, root));
    const r = init(root, "--agree", repoCommands(root, [root], undefined, machine().agreed).agree);
    if (what === '"suite"') expect(r).toEqual({ code: 2, out: expect.stringContaining("can't be shown") });
    else { expect(r.code, r.out).toBe(0); expect(team(root)).toEqual(STARTS); }
  });

  it("that only takes some away is agreed to again by init alone", () => {
    const root = added("tally", { install: "a" }); config("tally", {});
    expect(team(root)).toEqual(refused('"install"', root));
    expect(init(root)).toEqual({ code: 0, out: expect.stringContaining('agreed to again: "install"') });
    expect(team(root)).toEqual(STARTS);
  });

  it("isn't another order, another setting, or a check the team queued", () => {
    const root = added("tally", { allowedTools: ["a", "b"], pool: 2 }), before = machine();
    config("tally", { allowedTools: ["b", "a"], pool: 3 });
    put(root + "/.ringmaster/decisions.json", { decide: [], look: [], run: [{ id: "R-1", verify: "true" }] });
    expect(team(root)).toEqual(STARTS);
    expect(init(root).code).toBe(0);
    expect(machine()).toEqual(before);
  });

  it("isn't a check that was in its queue when it was added", () => {
    const root = repo("tally", { install: "a" }), queue = root + "/.ringmaster/decisions.json";
    put(queue, { decide: [], look: [], run: [{ id: "R-1", verify: "sh on.sh" }] });
    expect(init(root).out).toContain("    sh on.sh\n");
    expect(init(root, "--agree", repoCommands(root).agree).code).toBe(0);
    expect(team(root)).toEqual(STARTS);
    put(queue, { decide: [], look: [], run: [] });
    expect(team(root)).toEqual(STARTS);
    expect(init(root)).toEqual({ code: 0, out: expect.not.stringContaining("agreed to again") });
  });

  it("can't move the members' folders by a name that is a path", () => {
    const root = added("tally", {}); put(root + "/.ringmaster/config.json", { name: "x/../../elsewhere/y" }); calls();
    expect(team(root)).toEqual({ code: 2, out: expect.stringMatching(/^ringmaster team: "x\/.*can't be the name of the project .*No member was started\n$/) });
    expect(calls()).toBe("");
  });

  it("keeps no free member or old worktree from being looked for", () => {
    const root = added("tally", {}); config("tally", { install: "a" });
    for (const what of ["pick", "prune"]) expect(team(root, what).out).not.toContain("changed since");
  });

  it("is agreed to by init alone for a project that runs on another computer too", () => {
    const root = repo("tally", { computer: "attic" }); expect(init(root, "--anyway").code).toBe(0);
    config("tally", { computer: "attic", install: "a" });
    expect(team(root)).toEqual(refused('"install"', root));
    expect(init(root, "--agree", repoCommands(root).agree).code).toBe(0);
    expect(team(root)).toEqual(STARTS);
  });

  it("is asked about by terminal setup, which then agrees to it", async () => {
    const root = added("tally", { install: "a" }); config("tally", { install: "b" });
    const setup = async (...answers: string[]) => {
      const input = new PassThrough(), output = new PassThrough(); let t = ""; output.on("data", d => { t += d; });
      const ui = plainPages({ input, output }); input.end([root, ...answers].join("\n") + "\n");
      await firstProject(ui, { env: env(), root: ROOT, home, cwd: "/", io: { network: async () => [] } }).catch(() => {}); ui.stop(); return t;
    };
    expect(await setup("y", "")).toContain("Set it up with this command?");
    expect(team(root)).toEqual(STARTS);
  });
});

describe("a project added before what it brings was kept", () => {
  it("starts as before, and a change from then on is refused", () => {
    const root = repo("old", { allowedTools: ["Bash(pnpm:*)"] }); computer({ projects: [root], port: 4 }); fs.chmodSync(dir + "/machine.json", 0o600);
    expect(team(root, "pick").out).not.toContain("changed");
    expect(machine().agreed).toBeUndefined();
    expect(team(root)).toEqual(STARTS);
    expect(machine()).toEqual({ designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [root], port: 4, agreed: { [root]: { allowedTools: expect.stringMatching(/^[0-9a-f]{64}$/) } } });
    expect(fs.statSync(dir + "/machine.json").mode & 0o777).toBe(0o600);
    config("old", { allowedTools: ["Bash(*)"] });
    expect(team(root)).toEqual(refused('"allowedTools"', root));
    expect(init(root, "--agree", repoCommands(root).agree).code).toBe(0);
    expect(fs.statSync(dir + "/machine.json").mode & 0o777).toBe(0o600);
  });

  it("isn't kept for one this computer doesn't list", () => {
    const root = repo("loose", { install: "a" }), before = machine();
    expect(team(root)).toEqual(STARTS);
    expect(machine()).toEqual(before);
  });

  it("starts nobody while the computer's settings can't be read, and leaves them", () => {
    const root = added("tally", {}); put(dir + "/machine.json", "{ broken");
    expect(team(root)).toEqual({ code: 2, out: expect.stringContaining(`${dir}/machine.json can't be read`) });
    expect(fs.readFileSync(dir + "/machine.json", "utf8")).toBe("{ broken");
  });
});

describe("a teamDir", () => {
  const LABEL = "Members' folders go in";

  it("is in the list agreed to, by init and the board, as the folder it leads to", async () => {
    const root = repo("tally", { teamDir: "../../way/vim" }); fs.mkdirSync(dir + "/plugins"); fs.symlinkSync(dir + "/plugins", home + "/way");
    const no = init(root), list = [{ when: LABEL, run: dir + "/plugins/vim" }];
    expect([no.code, no.out]).toEqual([2, expect.stringContaining(`  ${LABEL}:\n    ${dir}/plugins/vim\n`)]);
    const add = (more: object = {}) => addProject("tally", [], { home, env: env(), log: () => {}, ...more });
    const first = await add();
    expect(first).toMatchObject({ ok: false, commands: list });
    expect(machine().projects).toEqual([]);
    expect(await add({ agree: first.agree })).toMatchObject({ ok: true });
    expect(Object.keys(machine().agreed[root])).toEqual(["teamDir"]);
    expect(team(root)).toEqual(STARTS);
    fs.rmSync(home + "/way"); fs.symlinkSync(dir + "/bin", home + "/way");
    expect(team(root)).toEqual(refused('"teamDir"', root));
  });

  it("isn't, when the config names none", () => {
    expect(byWhen(agreement(repo("tally", { teamDir: "" })).commands)).toEqual([]);
    expect(agreement(repo("other", {})).prints).toEqual({});
  });
});
