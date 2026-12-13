// T666: `ringmaster commit` from a main checkout that is on main leaves the committed paths' index entries at the new
// commit (nothing shows as staged), keeps any other staged change, and keeps a staged change of the designer's own on
// a committed path. A checkout on another branch keeps its HEAD and index as they were.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../core/pm-commit.sh");
const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

describe("ringmaster commit and the main checkout's index (T666)", () => {
  let dir: string, repo: string;
  const env = () => ({ ...process.env, ...GIT_ENV, RINGMASTER_PROJECT: repo, TMPDIR: dir });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, env: env(), encoding: "utf8" }).trim();
  const commit = (msg: string, ...files: string[]) =>
    execFileSync("bash", [SCRIPT, msg, ...files], { cwd: repo, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (f: string, body: string) => fs.writeFileSync(path.join(repo, f), body);
  const staged = () => git("diff", "--cached", "--name-only").split("\n").filter(Boolean);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t666-"));
    repo = path.join(dir, "project");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", path.join(dir, "origin.git")], { env: env() });
    execFileSync("git", ["init", "-q", "-b", "main", repo], { env: env() });
    fs.mkdirSync(path.join(repo, ".ringmaster"));
    fs.writeFileSync(path.join(repo, ".ringmaster/config.json"), "{}\n");
    write("a.txt", "a1\n"); write("b.txt", "b1\n"); write("c.txt", "c1\n");
    git("add", "-A"); git("commit", "-qm", "base");
    git("remote", "add", "origin", path.join(dir, "origin.git"));
    git("push", "-q", "origin", "main");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("on main: the committed file shows nothing staged after, and an unrelated staged file stays staged", () => {
    write("b.txt", "b2\n"); git("add", "b.txt");
    write("a.txt", "a2\n");
    commit("change a", "a.txt");
    expect(git("rev-parse", "HEAD")).toBe(git("rev-parse", "origin/main"));
    expect(git("show", "HEAD:a.txt")).toBe("a2");
    expect(staged()).toEqual(["b.txt"]);
    expect(git("show", ":b.txt")).toBe("b2");
    expect(git("status", "--porcelain", "--", "a.txt")).toBe("");
  });

  it("on main: a new file is committed and tracked, with nothing staged", () => {
    write("new.txt", "n\n");
    commit("add new", "new.txt");
    expect(staged()).toEqual([]);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("on main: a committed path whose index held a change of the designer's own keeps it, with a warning", () => {
    write("a.txt", "a-staged\n"); git("add", "a.txt");
    write("a.txt", "a-work\n");
    const r = execFileSync("bash", ["-c", `bash "${SCRIPT}" "change a" a.txt 2>&1`], { cwd: repo, env: env(), encoding: "utf8" });
    expect(r).toMatch(/a\.txt has a staged change of its own/);
    expect(git("show", "HEAD:a.txt")).toBe("a-work");
    expect(git("show", ":a.txt")).toBe("a-staged");
  });

  it("on main: an absolute path whose index held a change of the designer's own keeps it, with a warning", () => {
    write("a.txt", "a-staged\n"); git("add", "a.txt");
    write("a.txt", "a-work\n");
    const abs = path.join(repo, "a.txt");
    const r = execFileSync("bash", ["-c", `bash "${SCRIPT}" "change a" "${abs}" 2>&1`], { cwd: repo, env: env(), encoding: "utf8" });
    expect(r).toContain(`${abs} has a staged change of its own`);
    expect(git("show", "HEAD:a.txt")).toBe("a-work");
    expect(git("show", ":a.txt")).toBe("a-staged");
  });

  it("on main: an absolute path and a path with spaces in a subfolder show nothing staged after", () => {
    fs.mkdirSync(path.join(repo, "sub dir"));
    write("sub dir/f g.txt", "s\n");
    write("c.txt", "c2\n");
    commit("two", "sub dir/f g.txt", path.join(repo, "c.txt"));
    expect(git("show", "HEAD:sub dir/f g.txt")).toBe("s");
    expect(git("show", "HEAD:c.txt")).toBe("c2");
    expect(staged()).toEqual([]);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("on another branch: HEAD and the index are as they were", () => {
    git("checkout", "-q", "-b", "card");
    write("b.txt", "b2\n"); git("add", "b.txt");
    write("a.txt", "a2\n");
    const head = git("rev-parse", "HEAD");
    const index = git("ls-files", "-s");
    commit("change a", "a.txt");
    expect(git("show", "origin/main:a.txt")).toBe("a2");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("ls-files", "-s")).toBe(index);
    expect(git("show", "main:a.txt")).toBe("a2");
  });
});
