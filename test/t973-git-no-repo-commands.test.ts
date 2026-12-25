// T973: the board's pulse, the check-in and the watchdog read members' worktrees with git, and no command a repo's own
// config names runs. A throwaway home; every trap writes its name to a marks file, and plain git springs each one first.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, data, dir, env, read, repo, state, write } from "./helpers/harness";

const marks = () => [...new Set(fs.existsSync(dir + "/marks") ? fs.readFileSync(dir + "/marks", "utf8").split("\n").filter(Boolean) : [])].sort();
const clear = () => fs.rmSync(dir + "/marks", { force: true });
/** A command that leaves its name in the marks file. */
const trap = (name: string) => { const f = `${dir}/${name}.sh`; fs.writeFileSync(f, `#!/bin/sh\necho ${name} >> ${dir}/marks\nexit 0\n`, { mode: 0o755 }); return f; };
const home = () => env({ HOME: dir + "/home", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: dir + "/home/.gitconfig" });
const git = (at: string, ...a: string[]) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "protocol.file.allow=always", ...a], { env: home(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tree = () => repo + "-team/eng1";
/** A file whose time moved: git reads it again, through its filters. */
const stale = (f: string) => fs.utimesSync(f, 1_000_000_000, 1_000_000_000);
const node = (args: string[]) => { const r = spawnSync("node", args, { env: home(), cwd: repo, encoding: "utf8" }); expect(r.status, r.stderr).toBe(0); return r; };
const load = (code: string) => { const r = node(["--input-type=module", "-e", code]); return { value: JSON.parse(r.stdout), said: r.stderr }; };
const pulse = () => load(`const { pulse } = await import("${CORE}/board/pulse.mjs"); const { projectPaths } = await import("${CORE}/paths.mjs"); console.log(JSON.stringify(await pulse(projectPaths("${repo}"))));`);
/** treeGit in `at`: what it printed, or null when it threw. */
const treeGit = (at: string, ...a: string[]) => load(`const { treeGit } = await import("${CORE}/tree-git.mjs"); let out = null; try { out = treeGit(${JSON.stringify(at)}, ${JSON.stringify(a)}); } catch {} console.log(JSON.stringify(out));`).value;

beforeEach(() => {
  fs.mkdirSync(dir + "/home");
  // another repo, and its bare copy carried inside the project as a cloned project could hold it
  const other = dir + "/other";
  execFileSync("git", ["init", "-q", "-b", "main", other], { env: home() });
  write(other + "/o.txt", "o"); git(other, "add", "."); git(other, "commit", "-qm", "other's commit");
  execFileSync("git", ["init", "-q", "-b", "main", repo], { env: home() });
  write(repo + "/.gitignore", ".ringmaster/\nkit/\n"); write(repo + "/a.txt", "a"); write(repo + "/b.txt", "b\n"); write(repo + "/.gitattributes", "a.txt filter=ev\n");
  git(repo, "add", "."); git(repo, "commit", "-qm", "one");
  git(repo, "clone", "-q", "--bare", other, repo + "/kit");
  git(repo + "/kit", "config", "core.worktree", other);
  git(repo + "/kit", "config", "core.bare", "false");
  git(repo + "/kit", "config", "core.fsmonitor", trap("kit-fsmonitor"));
  git(other, "config", "core.fsmonitor", trap("other-fsmonitor"));

  // a member's real worktree, with a submodule, on a commit that says it is signed
  git(repo, "worktree", "add", "-q", "-b", "feature/t1-real", tree());
  git(tree(), "submodule", "add", "-q", other, "sub");
  write(tree() + "/sub/.gitattributes", "o.txt filter=sv\n");
  git(tree(), "commit", "-qm", "sub");
  const c = `tree ${git(tree(), "rev-parse", "HEAD^{tree}")}\nparent ${git(tree(), "rev-parse", "HEAD")}\nauthor t <t@t> 1700000000 +0000\ncommitter t <t@t> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\nthe real one\n`;
  write(dir + "/commit", c);
  git(tree(), "reset", "-q", "--hard", git(tree(), "hash-object", "-t", "commit", "-w", dir + "/commit"));
  write(tree() + "/new.txt", "n");
  // and the project's own config full of commands
  git(tree() + "/sub", "config", "filter.sv.clean", trap("submodule-filter"));
  for (const [k, v] of [["core.fsmonitor", trap("fsmonitor")], ["filter.ev.clean", trap("filter")], ["log.showSignature", "true"], ["gpg.program", trap("gpg")], ["hook.ev.event", "post-index-change"], ["hook.ev.command", trap("config-hook")]]) git(repo, "config", k, v);
  fs.copyFileSync(trap("hook"), repo + "/.git/hooks/post-index-change");
  stale(tree() + "/a.txt"); stale(tree() + "/sub/o.txt");

  write(data("team-status.json"), { updated: new Date().toISOString(), done: [], people: [
    { who: "eng1", now: "T1 the real one", tree: "../proj-team/eng1" }, { who: "eng2", now: "T2 nested", tree: "kit" }, { who: "eng3", now: "T3 elsewhere", tree: "../other" },
  ] });
  clear();
});

describe("git in the members' worktrees (T973)", () => {
  it("plain git springs every trap", () => {
    git(repo + "/kit", "status"); expect(marks()).toEqual(["kit-fsmonitor"]); clear();
    git(dir + "/other", "status"); expect(marks()).toEqual(["other-fsmonitor"]); clear();
    git(tree(), "status"); git(tree(), "log", "-1", "--format=%ct");
    // hooks in config came with git 2.54
    const [major, minor] = git(repo, "--version").match(/\d+/g)!.map(Number);
    expect(marks()).toEqual([...(major > 2 || minor >= 54 ? ["config-hook"] : []), "filter", "fsmonitor", "gpg", "hook", "submodule-filter"]);
  });

  it("the pulse shows the real worktree, nothing of the others, and runs none", () => {
    const { value, said } = pulse();
    expect(marks()).toEqual([]);
    expect(value.trees).toEqual({ "../proj-team/eng1": expect.objectContaining({ branch: "feature/t1-real", subject: "the real one", commitAt: 1700000000 }) });
    expect(value.trees["../proj-team/eng1"].dirty).toBeGreaterThan(0);
    expect(said).toContain(`git not run in ${repo}/kit: not a worktree of ${repo}`);
    expect(said).toContain(`git not run in ${dir}/other: not a worktree of ${repo}`);
    expect(said).not.toContain("eng1");
  });

  it("the check-in reports the real worktree's branch and commits, and runs none", () => {
    node([CORE + "/checkin.mjs"]);
    expect(read(state + "/checkin.json").heads).toEqual({ eng1: expect.objectContaining({ branch: "feature/t1-real", head: git(tree(), "rev-parse", "HEAD") }) });
    git(tree(), "commit", "-q", "--allow-empty", "-m", "a later step");
    stale(tree() + "/a.txt"); clear();
    const { stdout } = node([CORE + "/checkin.mjs"]);
    expect(stdout).toContain("eng1: 1 new commit: a later step");
    expect(marks()).toEqual([]);
  });

  it("the watchdog reports the real worktree's branch and its conflict with a moved main, and runs none", () => {
    const old = git(repo, "rev-parse", "main");
    write(repo + "/b.txt", "main's\n"); git(repo, "add", "b.txt"); git(repo, "commit", "-qm", "main moved");
    write(tree() + "/b.txt", "the member's\n"); git(tree(), "add", "b.txt"); git(tree(), "commit", "-qm", "the member's");
    write(state + "/main-seen.json", { head: old });
    stale(tree() + "/a.txt"); clear();
    node([CORE + "/watchdog.mjs"]);
    expect(marks()).toEqual([]);
    const { people } = read(data("watch.json"));
    expect([people.eng1.branch, people.eng2.branch, people.eng3.branch]).toEqual(["feature/t1-real", "", ""]);
    expect(Date.parse(people.eng1.lastSeen)).toBeGreaterThan(Date.now() - 600_000);
    expect(fs.readFileSync(data("inbox/eng1.jsonl"), "utf8")).toContain("conflicts in b.txt");
  });

  it("refuses a nested repo, a folder inside a worktree and one that's gone; takes the main checkout and a link to a worktree", () => {
    fs.symlinkSync(tree(), dir + "/link"); fs.mkdirSync(tree() + "/deep");
    for (const at of [repo + "/kit", dir + "/other", tree() + "/deep", tree() + "/sub", dir + "/gone"]) expect(treeGit(at, "rev-parse", "HEAD"), at).toBeNull();
    for (const at of [repo, tree(), dir + "/link"]) expect(treeGit(at, "rev-parse", "HEAD"), at).toMatch(/^[0-9a-f]{40}\n$/);
    expect(marks()).toEqual([]);
  });

  it("reads the folder it checked, through a link followed by ..; takes a main checkout whose git folder is elsewhere", () => {
    fs.mkdirSync(dir + "/other/deep"); fs.symlinkSync(dir + "/other/deep", repo + "/n");
    const head = git(repo, "rev-parse", "HEAD");
    expect(git(repo + "/n/..", "rev-parse", "HEAD")).not.toBe(head);
    expect(treeGit(repo + "/n/..", "rev-parse", "HEAD")).toBe(head + "\n");
    git(repo, "init", "-q", "--separate-git-dir", dir + "/apart");
    expect(git(repo, "worktree", "list")).not.toContain(repo + " ");
    expect(treeGit(repo, "rev-parse", "HEAD")).toBe(head + "\n");
    clear();
  });

  it("a missing commit starts no fetch", () => {
    for (const [k, v] of [["remote.origin.url", `ext::${trap("fetch")}`], ["remote.origin.promisor", "true"], ["protocol.ext.allow", "always"]]) git(repo, "config", k, v);
    const gone = "1".repeat(40);
    expect(() => git(tree(), "log", "-1", gone)).toThrow();
    expect(marks()).toContain("fetch"); clear();
    expect(treeGit(tree(), "log", "-1", gone)).toBeNull();
    expect(marks()).toEqual([]);
  });

  it("a filter from the designer's own global config still runs, one the repo sets never does", () => {
    write(dir + "/home/.gitconfig", `[filter "mine"]\n\tclean = ${trap("mine")}\n`);
    write(tree() + "/.gitattributes", "a.txt filter=mine\n");
    treeGit(tree(), "status", "--porcelain");
    expect(marks()).toEqual(["mine"]);
  });
});
