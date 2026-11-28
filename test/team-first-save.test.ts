// T282: `ringmaster team` branches a member from main, so a project with no first save on main (a fresh `git init`, or
// one whose only branch is master) stops at once with the line that fixes it, before any worktree is touched. A project
// with commits on main goes on as before, and team never commits itself.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, team: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return {
    ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
    RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { env: env(), encoding: "utf8", stdio: "pipe" }).trim();
const teamSh = (...args: string[]) => spawnSync("bash", [CORE + "/team.sh", ...args], { env: env(), encoding: "utf8" });
/** Everything git knows about the repo: its refs, HEAD and worktrees. */
const snapshot = () => [git("for-each-ref"), git("symbolic-ref", "-q", "HEAD"), git("worktree", "list", "--porcelain")].join("\n");

function project(branch: string) {
  execFileSync("git", ["init", "-q", "-b", branch, repo]);
  fs.mkdirSync(path.join(repo, ".ringmaster"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".gitignore"), ".ringmaster/\n");
  fs.writeFileSync(path.join(repo, ".ringmaster/config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t282-"));
  repo = dir + "/proj";
  team = dir + "/proj-team";
  fs.writeFileSync(dir + "/machine.json", "{}");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster team in a project with no first save on main (T282)", () => {
  it("a fresh git init on main: says to make the first save, and stops before any worktree", () => {
    project("main");
    const before = snapshot();
    const r = teamSh("eng1", "feature/x", "tasks/T1.md");
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe(`ringmaster team: This project has no first save on main yet. Run, in ${repo}: git commit --allow-empty -m 'Start the project'`);
    expect(fs.existsSync(team)).toBe(false);
    expect(snapshot()).toBe(before);
  });

  it("a fresh git init on master: the rename comes first, and the line works as given", () => {
    project("master");
    const r = teamSh("eng1", "feature/x", "tasks/T1.md");
    expect(r.status).toBe(1);
    const fix = r.stderr.match(/Run, in .*?: (.*)$/m)![1];
    expect(fix).toBe("git branch -m main && git commit --allow-empty -m 'Start the project'");
    expect(fs.existsSync(team)).toBe(false);
    expect(spawnSync("bash", ["-c", fix], { cwd: repo, env: env() }).status).toBe(0);
    expect(git("log", "--format=%s", "main")).toBe("Start the project");
  });

  it("commits only on master: says to rename it to main", () => {
    project("master");
    git("commit", "-q", "--allow-empty", "-m", "start");
    const before = snapshot();
    const r = teamSh("eng1", "feature/x", "tasks/T1.md");
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe(`ringmaster team: This project has no main branch: its work is on master. Run, in ${repo}: git branch -m master main`);
    expect(fs.existsSync(team)).toBe(false);
    expect(snapshot()).toBe(before);
  });

  it("a project with commits on main goes on past the check, and team commits nothing", () => {
    project("main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    const head = git("rev-parse", "main");
    const r = teamSh("eng1", "feature/x", "tasks/T1.md");
    expect(r.stderr).not.toMatch(/first save|no main branch/);
    expect(r.stderr).toContain("no brief tasks/T1.md"); // the next check along: the brief
    expect(git("rev-parse", "main")).toBe(head);
    expect(git("log", "--all", "--format=%s")).toBe("start");
  });
});
