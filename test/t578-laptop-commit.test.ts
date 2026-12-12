// T578: a laptop heavy run with HEAVY_COMMIT runs that commit, not the checkout's files (a PR check or a landing round
// starts from the main checkout with HEAVY_COMMIT set to the card's head or the batch's scratch commit): in a worktree
// of its own, the checkout's node_modules linked when the lockfile matches, installed when it doesn't, and removed at
// every ending (a stop included; a killed heavy's leftover by the next run).
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";
import { runHeavy, verdictOf } from "../core/heavy.mjs";

describe("a laptop run of HEAVY_COMMIT (T578)", () => {
  const h = heavyE2E();
  let dir: string, laptop: string;
  const git = (...a: string[]) => h.sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a).trim();
  beforeEach(() => {
    ({ dir, laptop } = h.paths());
    fs.writeFileSync(laptop + "/.gitignore", "node_modules\n");
    git("add", ".gitignore"); git("commit", "-qm", "ignore");
  });
  /** The worktrees the laptop repo lists, besides its own. */
  const trees = () => git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).slice(1);
  const leftovers = () => (fs.existsSync(dir + "/locks") ? fs.readdirSync(dir + "/locks").filter((n) => n.startsWith("heavy-wt-")) : []);
  /** A commit with `body` as check.sh, then main moved on to v-main, so the checkout's files differ from it. */
  const branchCommit = (body: string, more: Record<string, string> = {}) => {
    git("checkout", "-q", "-b", "card");
    fs.writeFileSync(laptop + "/check.sh", body);
    for (const [f, b] of Object.entries(more)) { fs.mkdirSync(path.dirname(path.join(laptop, f)), { recursive: true }); fs.writeFileSync(path.join(laptop, f), b); }
    git("add", "-A"); git("commit", "-qm", "card");
    const sha = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    fs.writeFileSync(laptop + "/check.sh", 'echo "v-main"\n');
    git("add", "-A"); git("commit", "-qm", "main moves");
    return sha;
  };

  it("runs the commit's files, from the same folder in it, and leaves no worktree", () => {
    const sha = branchCommit('echo "v-card in $(basename "$PWD")"; exit 4\n');
    fs.writeFileSync(laptop + "/check.sh", 'echo "v-dirty"\n'); // uncommitted in the checkout too
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(r.out).toContain("v-card in heavy-wt-");
    expect(r.out).not.toMatch(/v-main|v-dirty/);
    expect(r.code).toBe(4);
    expect(trees()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it("from a subfolder: runs in that subfolder of the commit", () => {
    const sha = branchCommit("true\n", { "sub/x.txt": "card x\n" });
    fs.mkdirSync(laptop + "/sub", { recursive: true });
    fs.writeFileSync(laptop + "/sub/x.txt", "main x\n");
    const f = dir + "/result.json";
    const r = runHeavy("t", "cat x.txt", { commit: sha, on: "laptop", cwd: laptop + "/sub", env: h.env({ HEAVY_RESULT: f }) as NodeJS.ProcessEnv });
    expect(r.stdout).toContain("card x");
    expect(r.state).toBe("green");
  });

  it("the way a PR check or a landing round runs it (runHeavy from the main checkout): the card's head, green where main is red", () => {
    const sha = branchCommit("exit 0\n");
    fs.writeFileSync(laptop + "/check.sh", "exit 1\n"); git("commit", "-qam", "main red");
    const r = runHeavy("landing T1", "bash check.sh", { commit: sha, on: "laptop", cwd: laptop, env: h.env() as NodeJS.ProcessEnv });
    expect(r).toMatchObject({ state: "green", code: 0 });
    const m = runHeavy("landing main", "bash check.sh", { commit: "main", on: "laptop", cwd: laptop, env: h.env() as NodeJS.ProcessEnv });
    expect(m).toMatchObject({ state: "red", code: 1 });
    expect(trees()).toEqual([]);
  });

  /** The checkout's node_modules as pnpm leaves it: a mark, and its record of the lockfile it installed (`lock`). */
  const installed = (d: string, lock: string) => {
    fs.mkdirSync(`${laptop}/${d}/node_modules/.pnpm`, { recursive: true });
    fs.writeFileSync(`${laptop}/${d}/node_modules/mark`, "checkout's\n");
    fs.writeFileSync(`${laptop}/${d}/node_modules/.pnpm/lock.yaml`, lock);
  };
  const LOCK = "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n";

  it("links the checkout's node_modules when what it installed is the commit's lockfile, and installs when it differs", () => {
    installed(".", LOCK);
    const same = branchCommit("cat node_modules/mark\n");
    let r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: same });
    expect(r.out).toContain("checkout's");
    expect(fs.readFileSync(laptop + "/node_modules/mark", "utf8")).toBe("checkout's\n"); // still there after the worktree went
    // a lockfile of its own: the config's install runs in the worktree, and the checkout's packages aren't used
    git("checkout", "-q", "-b", "newlock", "main");
    fs.writeFileSync(laptop + "/pnpm-lock.yaml", "lockfileVersion: '9.0'\n# changed\n");
    fs.writeFileSync(laptop + "/check.sh", "cat node_modules/mark\n");
    git("commit", "-qam", "new lock");
    const other = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "mkdir node_modules && echo installed > node_modules/mark" } }));
    r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: other });
    expect(r.out).toContain("installed");
    expect(r.err).toContain("installing (what the checkout installed isn't");
    expect(r.err).toMatch(/installed in \.\/ in [\d.]+ s/);
    expect(trees()).toEqual([]);
  });

  it("the checkout's lockfile moved on (a landing) but its packages weren't reinstalled: installs, never links the stale ones (review 1)", () => {
    installed(".", LOCK);
    // main's lockfile changes with no install after it; the card is at that same main
    fs.writeFileSync(laptop + "/pnpm-lock.yaml", LOCK + "# a dependency landed\n");
    fs.writeFileSync(laptop + "/check.sh", "cat node_modules/mark\n");
    git("add", "-A"); git("commit", "-qm", "a dependency card landed");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "mkdir node_modules && echo installed > node_modules/mark" } }));
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: git("rev-parse", "HEAD") });
    expect(r.out).toContain("installed");
    expect(r.out).not.toContain("checkout's");
    // no install record at all: installs too
    fs.rmSync(laptop + "/node_modules/.pnpm", { recursive: true });
    fs.writeFileSync(laptop + "/pnpm-lock.yaml", LOCK); git("commit", "-qam", "back");
    expect(h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: git("rev-parse", "HEAD") }).out).toContain("installed");
  });

  it("a workspace installs whole in the worktree, never linking the checkout's (review 1)", () => {
    installed(".", LOCK);
    fs.mkdirSync(laptop + "/packages/a/node_modules", { recursive: true }); // the checkout's, two folders down
    fs.writeFileSync(laptop + "/packages/a/package.json", JSON.stringify({ name: "a" }));
    fs.writeFileSync(laptop + "/pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
    git("add", "-A"); git("commit", "-qm", "workspace");
    const sha = branchCommit("cat node_modules/mark; cat packages/a/node_modules/mark\n");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "mkdir -p node_modules packages/a/node_modules && echo installed > node_modules/mark && echo pkg-installed > packages/a/node_modules/mark" } }));
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(r.err).toContain("a workspace");
    expect(r.out).toContain("installed\npkg-installed");
    expect(r.code).toBe(0);
    expect(fs.readFileSync(laptop + "/node_modules/mark", "utf8")).toBe("checkout's\n");
    // a failed workspace install: not run (75), never red
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "exit 4" } }));
    const f = dir + "/result.json";
    expect(h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha, HEAVY_RESULT: f }).code).toBe(75);
    expect(verdictOf(f)).toMatchObject({ state: "unrun" });
    expect(trees()).toEqual([]);
  });

  it("the config's install with a changed lockfile one folder down: installs once at the root, and links nothing", () => {
    installed(".", LOCK);
    fs.mkdirSync(laptop + "/board/node_modules", { recursive: true });
    fs.writeFileSync(laptop + "/board/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    git("add", "-A"); git("commit", "-qm", "board lock");
    const sha = branchCommit("cat node_modules/mark; ls board\n", { "board/pnpm-lock.yaml": "lockfileVersion: '9.0'\n# board changed\n" });
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "mkdir node_modules && echo installed > node_modules/mark" } }));
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(r.out).toContain("installed");
    expect(r.err).toContain("board/pnpm-lock.yaml");
    expect(fs.readFileSync(laptop + "/node_modules/mark", "utf8")).toBe("checkout's\n"); // the checkout's packages untouched
  });

  it("started from a folder the commit doesn't have: runs from its root", () => {
    const sha = branchCommit('echo "at $(basename "$PWD")"\n');
    fs.mkdirSync(laptop + "/newdir");
    const r = runHeavy("t", "bash check.sh", { commit: sha, on: "laptop", cwd: laptop + "/newdir", env: h.env() as NodeJS.ProcessEnv });
    expect(r.stdout).toContain("at heavy-wt-");
    expect(r.state).toBe("green");
  });

  it("a failed install: not run, with why, and no worktree left", () => {
    fs.mkdirSync(laptop + "/node_modules");
    const sha = branchCommit("true\n", { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n# other\n" });
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "exit 9" } }));
    const f = dir + "/result.json";
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha, HEAVY_RESULT: f });
    expect(r.code).toBe(75);
    expect(verdictOf(f)).toMatchObject({ state: "unrun", why: expect.stringContaining("the install in ./ failed") });
    expect(trees()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it("stopped while it runs: the worktree goes too", () => {
    const sha = branchCommit("kill -TERM $PPID; sleep 1\n");
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(r.code).toBe(143);
    expect(trees()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it("a killed heavy's leftover worktree is removed by the next laptop run of a commit", () => {
    const sha = branchCommit("true\n");
    fs.mkdirSync(dir + "/locks", { recursive: true });
    const old = dir + "/locks/heavy-wt-999999999-abc";
    git("worktree", "add", "-q", "--detach", old, sha);
    expect(trees()).toHaveLength(1);
    h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(trees()).toEqual([]);
    expect(fs.existsSync(old)).toBe(false);
  });

  it("with no HEAVY_COMMIT: the working tree, as before", () => {
    fs.writeFileSync(laptop + "/check.sh", 'echo "v-dirty in $(basename "$PWD")"\n');
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"]);
    expect(r.out).toContain("v-dirty in laptop");
    expect(leftovers()).toEqual([]);
  });
});
