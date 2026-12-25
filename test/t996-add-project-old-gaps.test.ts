// T996: values a cloned repo's files could hand to git, and what its members may do unasked. A bare Git repo carried as a
// knowledge folder runs nothing; a teamDir or a publicRepo that isn't one is refused before git sees it; allowedTools are in
// the list agreed to. Each test has a home, a machine file and repos of its own; `git` is the real one, its calls written down.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundlesOf, commitPrivate, dataPublished, rootFile, saveNotes } from "../core/knowledge.mjs";
import { devPush, ownRemote } from "../core/pre-push.mjs";
import { publicRepoProblem, publish } from "../core/publish.mjs";
import { addProject, byWhen, repoCommands, settingProblem } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

let dir: string, home: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, PATH: `${dir}/bin:${process.env.PATH}`, GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", RINGMASTER_GH: dir + "/bin/gh", CLAUDE_BIN: "false" };
}
const git = (cwd: string, ...a: string[]) => execFileSync(GIT, ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string) => `${home}/Projects/${name}`;
const config = (name: string, c: object) => put(at(name) + "/.ringmaster/config.json", { name, ...c });
const repo = (name: string, c?: object) => { fs.mkdirSync(at(name), { recursive: true }); git(at(name), "init", "-q", "-b", "main"); if (c) config(name, c); return at(name); };
const node = (cwd: string, file: string, ...args: string[]) => { const r = spawnSync("node", [ROOT + file, ...args], { cwd, env: env(), encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const init = (cwd: string, ...args: string[]) => node(cwd, "/core/init.mjs", ...args);
const team = (root: string, ...args: string[]) => { const r = spawnSync("bash", [ROOT + "/core/team.sh", ...args], { cwd: root, env: { ...env(), RINGMASTER_PROJECT: root }, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
const add = (folder: string, more: object = {}) => addProject(folder, [], { home, env: env(), log: () => {}, ...more });
const files = (r: string) => git(r, "status", "--porcelain", "-uall", "--ignored");
const registered = () => read(dir + "/machine.json").projects;
/** What git and gh were called with since the last look, but for the one question that finds the project a command is run in. */
const calls = () => { const f = dir + "/calls", t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; fs.rmSync(f, { force: true }); return t.split("\n").filter(l => !l.endsWith(" rev-parse --path-format=absolute --git-common-dir")).join("\n"); };
const ran = () => { const f = dir + "/ran", was = fs.existsSync(f); fs.rmSync(f, { force: true }); return was; };
/** A bare repo among a folder's plain files, whose settings run a command on any git that reads its index. */
function bare(d: string) {
  fs.mkdirSync(d, { recursive: true }); git(d, "init", "-q", "--bare");
  for (const [k, v] of [["core.worktree", d], ["core.fsmonitor", `touch ${dir}/ran; printf 'token\\0'; :`], ["core.bare", "false"]]) git(d, "config", "-f", d + "/config", k!, v!);
  git(d, "update-index", "--fsmonitor");
  expect(fs.readFileSync(d + "/index").includes("FSMN")).toBe(true);
  // a live one: the read that looks for an index.md there runs it
  ran(); git(d, "ls-files", "--", "index.md"); expect(ran()).toBe(true);
}

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t996-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp", "bin"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", "[user]\n\tname = Sam\n\temail = sam@example.com\n");
  put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [] });
  // nothing here asks the network
  put(dir + "/bin/git", `#!/bin/sh\necho "git $*" >> ${dir}/calls\ncase " $* " in *" ls-remote "*) exit 9 ;; esac\nexec ${GIT} "$@"\n`);
  put(dir + "/bin/gh", `#!/bin/sh\necho "gh $*" >> ${dir}/calls\n`);
  for (const f of ["git", "gh"]) fs.chmodSync(`${dir}/bin/${f}`, 0o755);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a knowledge folder that is a bare Git repo", () => {
  it.each([["the project's", "knowledge", {}], ["the data folder's", "data/knowledge", { dataDir: "data" }], ["the data folder's, private", "data/knowledge", { dataDir: "data", knowledge: "private" }]])("%s is refused by init and by the board, and runs nothing", async (_, folder, c) => {
    const root = repo("tally", c); bare(`${root}/${folder}`);
    const before = files(root), said = init(root);
    expect(said.code).toBe(2);
    expect(said.out).toContain(`${root}/${folder} is a bare Git repo in a knowledge folder, and Git would run commands that repo's settings name. Nothing was changed`);
    expect(await add("tally")).toEqual({ ok: false, error: "tally can’t be added: its knowledge folder is a bare Git repo, and Git would run commands that repo’s settings name" });
    expect(ran()).toBe(false);
    expect(files(root)).toBe(before);
    expect(registered()).toEqual([]);
  });

  it("is refused in a data folder named on the command line", () => {
    bare(repo("tally") + "/kept/knowledge");
    expect(init(at("tally"), "--data", "kept").code).toBe(2);
    expect(ran()).toBe(false);
    expect(fs.existsSync(at("tally") + "/.ringmaster")).toBe(false);
  });

  it("that became one after setup runs nothing when its index is looked for or a file is saved there", () => {
    const root = repo("later", { dataDir: "data", publicRepo: "o/later" }), p = { project: root, data: root + "/data", config: { publicRepo: "o/later", knowledge: "private" } } as any;
    git(repo("later") + "/", "init", "-q", root + "/data"); // the data folder a repo of its own
    bare(root + "/data/knowledge");
    for (const b of bundlesOf(p)) expect(rootFile(b)).toBe(null);
    expect(dataPublished(p)).toBe(false);
    saveNotes(p, [{ name: "v1.0.0.md", text: "notes\n" }], { versions: ["v1.0.0"], msg: "notes" });
    expect(fs.existsSync(root + "/data/knowledge/index.md")).toBe(false);
    expect(ran()).toBe(false);
    fs.rmSync(root + "/data", { recursive: true }); bare(root + "/data");
    expect(dataPublished(p)).toBe(false);
    expect(commitPrivate(p, root + "/data/x.md", "x")).toBe("");
    expect(ran()).toBe(false);
  });

  it("isn't mistaken for a plain file of that name", async () => {
    const root = repo("tally", { dataDir: "data" }); put(root + "/knowledge", "a"); put(root + "/data/knowledge", "a");
    expect(rootFile({ dir: root + "/knowledge", parts: ["concepts"] })).toBe(null);
    expect(await add("tally")).toMatchObject({ ok: true });
    expect(init(root).code).toBe(0);
  });

  it("isn't mistaken for a plain one, whose missing index.md is made, and kept missing when git has it", () => {
    const root = repo("plain"); put(root + "/knowledge/a.md", "a");
    expect(init(root).code).toBe(0);
    expect(fs.existsSync(root + "/knowledge/index.md")).toBe(true);
    git(root, "add", "."); git(root, "commit", "-qm", "a");
    fs.rmSync(root + "/knowledge/index.md"); git(root, "rm", "-q", "--cached", "knowledge/index.md");
    expect(rootFile({ dir: root + "/knowledge", parts: ["concepts"] })).toBe(null);
  });
});

describe("a teamDir that isn't a folder beside the project", () => {
  const BAD: [string, string][] = [["--upload-pack=x", "isn't a folder's path"], [" -x", "isn't a folder's path"], [" ", "isn't a folder's path"], ["../a\nb", "isn't a folder's path"],
    [".git/worktrees", "leads into a folder where Git keeps its settings"], ["../other/.git/modules", "leads into a folder where Git keeps its settings"], ["../../.config/git", "leads into a folder where Git keeps its settings"], ["../way", "leads into a folder where Git keeps its settings"],
    ["team", "is inside the project"], [".", "is inside the project"], ["../tally/x/../team", "is inside the project"], ["../back/new", "is inside the project"]];

  it.each(BAD)("(%j) is refused before any git runs, by init, the board and the start of a member", async (teamDir, why) => {
    const root = repo("tally", { teamDir }), before = files(root);
    fs.symlinkSync(repo("other") + "/.git", at("way")); fs.symlinkSync(root, at("back"));
    calls();
    const no = init(root), start = team(root, "eng1", "feature/x", "a brief");
    expect(no.code).toBe(2);
    expect(no.out).toContain(`ringmaster init: "teamDir" in its .ringmaster/config.json ${why}`);
    expect(no.out).toContain("Nothing was changed");
    expect(start.code).toBe(2);
    expect(start.out).toContain(`ringmaster team: "teamDir" in its .ringmaster/config.json ${why}`);
    expect(calls()).toBe("");
    expect((await add("tally")).error).toContain(`tally can’t be added: “teamDir” in its .ringmaster/config.json ${why.replaceAll("'", "’")}`);
    expect(calls()).not.toContain("worktree");
    expect(files(root)).toBe(before);
    expect(registered()).toEqual([]);
  });

  it("is told from the ones people use", () => {
    const root = repo("tally");
    for (const teamDir of [undefined, null, "", "../tally-team", "../.trees/tally", dir + "/team", "../tally.git-team"]) expect(settingProblem(root, { teamDir }), String(teamDir)).toBe("");
  });

  it("or a member's folder that is there and isn't a worktree of the project: no git runs in it", () => {
    const root = repo("tally", { teamDir: "../shared" }); put(root + "/a", "a"); git(root, "add", "."); git(root, "commit", "-qm", "a");
    bare(at("shared") + "/eng1"); calls();
    const r = team(root, "eng1", "feature/x", "a brief");
    expect(r.code).toBe(2);
    expect(r.out).toContain(`${at("shared")}/eng1 is there already and isn't one of this project's worktrees`);
    expect(ran()).toBe(false);
    expect(calls()).not.toContain(`-C ${at("shared")}/eng1`);
    // a worktree of the project's own goes past that
    git(root, "worktree", "add", "-q", at("shared") + "/eng2", "-b", "feature/y");
    expect(team(root, "eng2", "feature/y", "a brief").out).not.toContain("isn't one of this project's worktrees");
  });
});

describe("a publicRepo that isn't a repo's address", () => {
  const BAD = ["--upload-pack=x", " --upload-pack=x", "-x", "ext::sh -c x", "ext::x", "fd::3", "o", "../o/r", "https://-x/r", "ssh://-oProxyCommand=x/r", "git@-x:r", "h:-x", "/proc/self/cwd/evil.git", "/var/run/../proc/self/cwd/evil.git"];

  it.each(BAD.map(v => [v]))("(%j) is refused by init, the board and a release, and never reaches git or gh", async (publicRepo) => {
    const root = repo("tally", { publicRepo, publicAuthor: "Sam <sam@example.com>" }); put(root + "/a", "a"); git(root, "add", "."); git(root, "commit", "-qm", "a"); git(root, "tag", "v1.0.0");
    calls();
    expect(init(root).out).toContain(`"publicRepo" in its .ringmaster/config.json isn't a `);
    expect(calls()).toBe("");
    expect((await add("tally")).error).toContain("tally can’t be added: “publicRepo” in its .ringmaster/config.json isn’t a ");
    const r = node(root, "/core/release.mjs", "publish", "v1.0.0");
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/"publicRepo"/);
    const said = calls();
    expect(said).not.toMatch(/ls-remote|clone|gh /);
    expect(said.split(/\s+/)).not.toContain(publicRepo.trim().split(" ")[0]);
    expect(registered()).toEqual([]);
  });

  it("or is a folder in the project, by its path or a link", () => {
    const root = repo("tally"); fs.symlinkSync(root, dir + "/link"); fs.mkdirSync(root + "/pub.git"); fs.mkdirSync(dir + "/pub.git");
    for (const v of [root + "/pub.git", dir + "/link/pub.git", root + "/new.git"]) expect(publicRepoProblem(v, root), v).toContain("isn't a folder outside the project");
    // git follows the link before the "..": this is the project's own pub.git, though its text says otherwise
    fs.mkdirSync(root + "/in"); fs.symlinkSync(root + "/in", dir + "/in");
    expect(publicRepoProblem(dir + "/in/../pub.git", root)).toContain("isn't a folder outside the project");
    expect(publicRepoProblem(dir + "/pub.git", root)).toBe("");
  });

  it("is told from the ones people use", () => {
    for (const v of [undefined, "", "o/r", "some-one/.github", "https://github.com/o/r", "https://github.com/o/r.git/", "https://" + ["sam", "key"].join(":") + "@example.com:8443/o/r", "ssh://git@github.com/o/r", "ssh://git@github.com:22/o/r.git", "git@github.com:o/r.git", "work:o/r", "git@example.com:/srv/r"]) expect(publicRepoProblem(v, "/p"), String(v)).toBe("");
  });

  /** A bare repo at `d` with a main branch, whose own hook runs a command when it is pushed to. */
  const hooked = (d: string) => {
    fs.mkdirSync(d, { recursive: true }); git(d, "init", "-q", "--bare", "-b", "main");
    const seed = dir + "/seed"; fs.rmSync(seed, { recursive: true, force: true }); git(dir, "clone", "-q", d, seed); git(seed, "checkout", "-q", "-B", "main");
    git(seed, "commit", "-q", "--allow-empty", "-m", "a"); git(seed, "push", "-q", "origin", "main");
    put(d + "/hooks/pre-receive", `#!/bin/sh\ntouch ${dir}/ran\n`); fs.chmodSync(d + "/hooks/pre-receive", 0o755);
    git(seed, "push", "-q", "origin", "main:live"); expect(ran()).toBe(true); // a live one
  };
  const release = (root: string, repo: string) => {
    const was = process.env.PATH, cwd = process.cwd(); process.env.PATH = `${dir}/bin:${was}`; process.chdir(root);
    try { publish({ root, tag: "v1.0.0", repo, author: { name: "Sam", email: "sam@example.com" }, notes: "n", names: [], work: dir + "/work", gh: dir + "/bin/gh", check: { names: [] } } as any); return ""; }
    catch (e) { return String((e as Error).message); } finally { process.env.PATH = was; process.chdir(cwd); }
  };
  const tagged = () => { const root = repo("tally"); put(root + "/a", "a"); git(root, "add", "."); git(root, "commit", "-qm", "a"); git(root, "tag", "v1.0.0"); return root; };

  it("or is a folder in a member's worktree, whose own hook a release would run", () => {
    const root = tagged(), tree = at("team") + "/eng1"; git(root, "worktree", "add", "-q", tree, "-b", "feature/x");
    hooked(tree + "/github.com/o/r.git"); calls();
    expect(release(root, tree + "/github.com/o/r.git")).toContain(`"publicRepo" in its .ringmaster/config.json is a folder in ${tree}, which Git checked out`);
    expect(calls()).toBe("");
    expect(ran()).toBe(false);
  });

  it("isn't taken for a folder of the project that is named like the address", () => {
    const root = tagged(); hooked(root + "/git@github.com:o/r");
    // the address itself answers: no such tag yet, and then nobody there
    put(dir + "/bin/git", `#!/bin/sh\necho "git $*" >> ${dir}/calls\ncase " $* " in *" ls-remote "*) exit 0 ;; esac\nexec ${GIT} "$@"\n`);
    const ssh = process.env.GIT_SSH_COMMAND; process.env.GIT_SSH_COMMAND = "false"; calls();
    try { expect(release(root, "git@github.com:o/r")).not.toBe(""); } finally { if (ssh === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = ssh; }
    expect(calls()).toContain("-- git@github.com:o/r ");
    expect(fs.existsSync(dir + "/work/public/.git")).toBe(false);
    expect(ran()).toBe(false);
  });

  it("goes to git after --, an owner/name as its GitHub address", () => {
    const root = repo("tally"); put(root + "/a", "a"); git(root, "add", "."); git(root, "commit", "-qm", "a"); git(root, "tag", "v1.0.0"); calls();
    const was = process.env.PATH; process.env.PATH = `${dir}/bin:${was}`;
    try { expect(() => publish({ root, tag: "v1.0.0", repo: "o/r", author: { name: "Sam", email: "sam@example.com" }, notes: "n", names: [], work: dir + "/work", gh: dir + "/bin/gh" } as any)).toThrow(); } finally { process.env.PATH = was; }
    expect(calls()).toContain("ls-remote --tags -- https://github.com/o/r refs/tags/v1.0.0");
  });
});

describe("a publicRepo written as owner/name", () => {
  it.each(["https://github.com/o/r", "https://github.com/o/r.git", "git@github.com:o/r.git"])("is the remote %s: a push there is checked as public", (url) => {
    const root = repo("tally", { name: "quokka-works", publicRepo: "o/r" }); put(dir + "/machine.json", { projects: [root] });
    put(root + "/a.md", "Quokka Works\n"); git(root, "add", "a.md"); git(root, "commit", "-qm", "a");
    git(root, "remote", "add", "pub", url); git(root, "remote", "add", "own", "https://github.com/o/other");
    const hook = (remote: string, to: string) => { const r = spawnSync("node", [ROOT + "/core/pre-push.mjs", remote, to], { cwd: root, env: env(), encoding: "utf8", input: `refs/heads/main ${git(root, "rev-parse", "HEAD").trim()} refs/heads/main ${"0".repeat(40)}\n` }); return { code: r.status, out: r.stdout + r.stderr }; };
    const no = hook("pub", url);
    expect(no.code, no.out).not.toBe(0);
    expect(no.out).toContain("private name");
    // the project's own private remote may still hold its name
    expect(hook("own", "https://github.com/o/other")).toMatchObject({ code: 0 });
    expect(ownRemote(root, "pub", "o/r")).toBe(false);
    // nor is it the private dev repository, whichever way each is written
    expect(devPush(root, "pub", url, "o/r")).toBe(false);
    expect(devPush(root, "own", "o/other", "o/r")).toBe(true);
  });
});

describe("the tools a repo gives its members", () => {
  const LABEL = "What members may run without asking";

  it("are in the list agreed to, each one, and a change asks again", async () => {
    const root = repo("tally", { allowedTools: ["Bash(pnpm:*)", "Bash(sh x.sh)"] }), first = repoCommands(root);
    expect(byWhen(first.commands)).toEqual([[LABEL, ["Bash(pnpm:*)", "Bash(sh x.sh)"]]]);
    const no = init(root);
    expect(no.code).toBe(2);
    expect(no.out).toContain(`  ${LABEL}:\n    Bash(pnpm:*)\n    Bash(sh x.sh)\n`);
    expect(await add("tally")).toMatchObject({ ok: false, agree: first.agree, commands: first.commands });
    config("tally", { allowedTools: ["Bash(pnpm:*)", "Bash(*)"] });
    expect(init(root, "--agree", first.agree).out).toContain("They aren't the ones that code was for");
    expect(await add("tally", { agree: first.agree })).toMatchObject({ ok: false, error: expect.stringContaining("have changed") });
    expect(registered()).toEqual([]);
    expect(await add("tally", { agree: repoCommands(root).agree })).toMatchObject({ ok: true });
    // set up here already: nothing to ask at its next start
    expect(repoCommands(root, registered())).toEqual({ commands: [], agree: "", odd: "" });
    expect(init(root).code).toBe(0);
  });

  it.each<[unknown, string]>([[["--dangerously-skip-permissions"], 'has one starting with "-"'], [["Bash(ls)", " -x"], 'has one starting with "-"'], [["\u0000--plugin-dir=x"], "has one with a hidden character in it"], ["Bash(ls)", "isn't a list of plain text"], [[["Bash(ls)"]], "isn't a list of plain text"]])("(%j) are refused when Claude Code would read them as something else", async (allowedTools, why) => {
    const root = repo("tally", { allowedTools }); calls();
    expect(init(root, "--agree", repoCommands(root).agree).out).toContain(`"allowedTools" in its .ringmaster/config.json ${why}`);
    const r = team(root, "eng1", "feature/x", "a brief");
    expect([r.code, r.out]).toEqual([2, expect.stringContaining(why)]);
    expect(calls()).toBe("");
    expect((await add("tally")).error).toContain("tally can’t be added: “allowedTools”");
    expect(registered()).toEqual([]);
  });
});
