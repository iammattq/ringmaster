import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, expect, it } from "vitest";

const release = path.resolve(__dirname, "../core/release.mjs");
let dir: string, repo: string;
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
const put = (file: string, body: string) => fs.writeFileSync(path.join(repo, file), body);
const env = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_"))),
  RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json",
  RINGMASTER_STATE_ROOT: dir + "/state-root", RINGMASTER_TMP: dir + "/tmp",
});
const deploy = (...nodeArgs: string[]) => {
  const r = spawnSync("node", [...nodeArgs, release, "deploy", "v1.0.0"], { cwd: repo, encoding: "utf8", env: env() });
  expect(r.status, r.stderr).toBe(0);
  expect(r.stdout).toContain("v1.0.0 deployed");
  return r.stderr;
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t732-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
  fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [repo] }));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.org");
  git("config", "user.name", "test");
  put("RELEASED", "old\n");
  put("other", "original\n");
  put("staged", "original\n");
  git("add", "RELEASED", "other", "staged");
  git("commit", "-qm", "release");
  git("tag", "v1.0.0");
  put(".ringmaster/releases.json", JSON.stringify([{ version: "v1.0.0", items: ["T1"], status: "tagged" }]));
  put(".ringmaster/config.json", JSON.stringify({ name: "proj", deploy: "echo new > RELEASED", deployCopyBack: ["RELEASED"] }));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("leaves the next landing's tracked-file check clean", () => {
  deploy();
  expect(git("status", "--porcelain", "--untracked-files=no")).toBe("");
  expect(git("log", "-1", "--format=%s")).toBe("v1.0.0 deployed: RELEASED");
  expect(git("show", "main:RELEASED")).toBe("new");
});

const configure = (deploy: string, deployCopyBack?: string[], devRemote?: string) =>
  put(".ringmaster/config.json", JSON.stringify({ name: "proj", deploy, deployCopyBack, devRemote }));
const remote = () => {
  const bare = dir + "/dev.git";
  git("init", "--bare", "-q", bare);
  git("remote", "add", "landing", bare);
  configure("echo new > RELEASED", ["RELEASED"], bare);
  return bare;
};
const notice = () => {
  const lines = fs.readFileSync(repo + "/.ringmaster/bell.jsonl", "utf8").trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(repo + "/.ringmaster/releases.json", "utf8"))[0].deployedAt).toBeTruthy();
  return JSON.parse(lines[0]).text;
};

it("pushes only tracked copies and deletions, preserving other staged and unstaged edits", () => {
  const bare = remote();
  configure("echo new > RELEASED; rm other; echo fresh > fresh", ["RELEASED", "other", "fresh"], bare);
  put("staged", "pending\n");
  git("add", "staged");
  put("dirty", "original\n");
  git("add", "dirty");
  git("commit", "--only", "-qm", "advance main", "--", "dirty");
  put("dirty", "local\n");
  put("RELEASED", "local\n");
  git("add", "RELEASED");
  deploy();
  expect(git("-C", bare, "rev-parse", "main")).toBe(git("rev-parse", "main"));
  expect(git("log", "-1", "--format=%s")).toBe("v1.0.0 deployed: RELEASED, other");
  expect(git("diff", "--name-status", "HEAD^", "HEAD")).toBe("M\tRELEASED\nD\tother");
  expect(git("show", "HEAD:RELEASED")).toBe("new");
  expect(git("diff", "--cached", "--name-only")).toBe("staged");
  expect(git("show", ":staged")).toBe("pending");
  expect(git("diff", "--name-only")).toBe("dirty");
  expect(fs.readFileSync(repo + "/dirty", "utf8")).toBe("local\n");
  expect(git("status", "--porcelain", "--", "fresh")).toBe("?? fresh");
});

it("makes no empty commit when main already has the deployed contents", () => {
  put("RELEASED", "new\n");
  git("commit", "-qam", "already there");
  deploy();
  expect(git("log", "-1", "--format=%s")).toBe("already there");
});

it("does nothing to main without deployCopyBack", () => {
  configure("echo new > RELEASED");
  deploy();
  expect(git("rev-parse", "main")).toBe(git("rev-parse", "v1.0.0"));
  expect(git("diff", "HEAD")).toBe("");
});

it("keeps a failed commit recoverable with one path-limited command and one bell", () => {
  remote();
  put(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
  fs.chmodSync(repo + "/.git/hooks/pre-commit", 0o755);
  const output = deploy();
  const text = notice();
  expect(output).toContain(text);
  expect(text).toContain("uncommitted: RELEASED");
  expect(text).toContain(`git -C ${repo} --literal-pathspecs commit --only -m 'v1.0.0 deployed: RELEASED' -- RELEASED && git -C ${repo} push landing main`);
  expect(git("diff", "--name-only")).toBe("RELEASED");
});

it("keeps the commit and rings once with a push retry when the remote rejects main", () => {
  const bare = remote();
  fs.writeFileSync(bare + "/hooks/pre-receive", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const output = deploy();
  const text = notice();
  expect(output).toContain(text);
  expect(text).toContain("committed locally but not pushed: RELEASED");
  expect(text).toContain(`git -C ${repo} push landing main`);
  expect(git("show", "main:RELEASED")).toBe("new");
  expect(git("diff", "HEAD")).toBe("");
});

it.each(["before deploy", "after merge.lock"])("waits for a runner starting %s before copying", async (start) => {
  fs.mkdirSync(dir + "/state");
  const runner = spawn(process.execPath, ["-e", "process.stdin.resume()", "suite.mjs", "_land"]);
  const publish = () => fs.writeFileSync(dir + "/state/landing.lock", JSON.stringify({ pid: runner.pid }));
  const held = dir + "/state/held.lock", merge = dir + "/state/merge.lock";
  if (start === "before deploy") publish();
  else fs.writeFileSync(held, ""); // kickLanding has the start lock but hasn't published its runner yet
  const child = spawn("node", [release, "deploy", "v1.0.0"], { cwd: repo, env: env() });
  const done = once(child, "close");
  try {
    if (start === "after merge.lock") {
      const locked = () => fs.existsSync(merge) && spawnSync("flock", ["-n", merge, "true"]).status === 1;
      for (let i = 0; i < 300 && !locked(); i++) await delay(10);
      expect(locked()).toBe(true);
      publish();
      fs.unlinkSync(held);
    }
    let log = "";
    for await (const chunk of child.stderr) {
      log += chunk;
      if (log.includes("waiting for landing") && runner.stdin.writable) {
        expect(JSON.parse(fs.readFileSync(repo + "/.ringmaster/releases.json", "utf8"))[0].deployedAt).toBeTruthy();
        expect(JSON.parse(fs.readFileSync(repo + "/.ringmaster/pm-log.json", "utf8"))[0].text).toBe("Deployed v1.0.0");
        expect(git("status", "--porcelain", "--untracked-files=no")).toBe("");
        git("commit", "--allow-empty", "-qm", "landed");
        runner.stdin.end();
      }
    }
    expect((await done)[0], log).toBe(0);
    expect(git("log", "-2", "--format=%s")).toBe("v1.0.0 deployed: RELEASED\nlanded");
  } finally {
    runner.kill();
    child.kill();
  }
});

it("explains how to restore a missing landing remote and retry the push", () => {
  configure("echo new > RELEASED", ["RELEASED"], dir + "/missing.git");
  deploy();
  const text = notice();
  expect(text).toContain("git remote add dev " + dir + "/missing.git");
  expect(text).toContain(`git -C ${repo} push dev main`);
});

const expectRecovery = () => {
  const text = notice();
  expect(text).toContain("uncommitted: RELEASED");
  expect(text).toContain("switch to main");
  expect(text).toContain(`git -C ${repo} --literal-pathspecs commit --only -m 'v1.0.0 deployed: RELEASED' -- RELEASED`);
  expect(fs.readFileSync(repo + "/RELEASED", "utf8")).toBe("new\n");
  expect(git("diff", "--name-only")).toBe("RELEASED");
  expect(git("rev-parse", "HEAD")).toBe(git("rev-parse", "v1.0.0"));
  expect(git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
};

it.each([["-qb", "elsewhere"], ["--detach", "HEAD"]])("keeps copies on checkout %s %s", (flag, ref) => {
  git("checkout", flag, ref);
  expect(deploy()).toContain("the checkout is not on main");
  expectRecovery();
});

it("keeps copies and a recovery command if flock fails", () => {
  fs.mkdirSync(dir + "/bin");
  fs.writeFileSync(dir + "/bin/flock", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  put("fail-lock.mjs", `process.env.PATH = "${dir}/bin:" + process.env.PATH`);
  expect(deploy("--import", "./fail-lock.mjs")).toContain("could not lock main");
  expectRecovery();
});

it("reports each minute and copies without committing after eight minutes of landing", () => {
  fs.mkdirSync(dir + "/state");
  const runner = spawn(process.execPath, ["-e", "process.stdin.resume()", "suite.mjs", "_land"]);
  try {
    fs.writeFileSync(dir + "/state/landing.lock", JSON.stringify({ pid: runner.pid }));
    // Advance the child clock only on the deploy's half-second polling sleeps.
    put("clock.mjs", `
      const now = Date.now, wait = Atomics.wait;
      let elapsed = 0;
      Date.now = () => now() + elapsed;
      Atomics.wait = (...args) => {
        if (args[3] !== 500) return wait(...args);
        elapsed += 60000;
        return "timed-out";
      };
    `);
    const output = deploy("--import", "./clock.mjs");
    expect(output.match(/waiting for landing \(/g)).toHaveLength(8);
    expect(output).toContain("timed out waiting for landing after 8 minutes");
    expect(notice()).toContain("current landing round will be refused on changed tracked copies until they are committed");
    expectRecovery();
  } finally {
    runner.kill();
  }
});

it.each(["failed", "empty"])("rings for possibly uncommitted copies when the fallback diff is %s", (result) => {
  fs.mkdirSync(dir + "/bin");
  fs.writeFileSync(dir + "/bin/flock", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  if (result === "failed") {
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(dir + "/bin/git", `#!/bin/sh
if [ "$4" = diff ]; then echo "diff failed" >&2; exit 1; fi
exec "${realGit}" "$@"
`, { mode: 0o755 });
  } else {
    put("RELEASED", "new\n");
    git("commit", "-qam", "already there");
  }
  put("fail-lock.mjs", `process.env.PATH = "${dir}/bin:" + process.env.PATH`);
  deploy("--import", "./fail-lock.mjs");
  const text = notice();
  expect(text).toContain("possibly uncommitted: RELEASED");
  expect(text).toContain("status --short -- RELEASED");
  if (result === "failed") expect(text).toContain("diff failed");
});
