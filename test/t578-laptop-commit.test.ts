// T578: a laptop heavy run with HEAVY_COMMIT runs that commit, not the checkout's files (a PR check or a landing round
// starts from the main checkout with HEAVY_COMMIT set to the card's head or the batch's scratch commit): in a worktree
// of its own, the checkout's node_modules linked when the lockfile matches, installed when it doesn't, and removed at
// every ending (a stop included; a killed heavy's leftover by the next run).
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { installedIs, pointEnv, runHeavy, skippedHere, verdictOf } from "../core/heavy.mjs";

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

  it("the checkout's node_modules linked entry by entry: the run's caches (.vite and the like) and RINGMASTER_PROJECT are the worktree's (T582)", () => {
    installed(".", LOCK);
    fs.mkdirSync(laptop + "/node_modules/.vite");
    fs.writeFileSync(laptop + "/node_modules/.vite/old", "main's cache\n");
    const sha = branchCommit([
      "cat node_modules/mark",
      '[ -e node_modules/.vite/old ] && echo "saw the checkout\'s cache"',
      "mkdir -p node_modules/.vite node_modules/.cache && echo new > node_modules/.vite/x && echo new > node_modules/.cache/y",
      'echo "project=$RINGMASTER_PROJECT pwd=$PWD"',
    ].join("\n") + "\n");
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("checkout's");
    expect(r.out).not.toContain("saw the checkout's cache");
    expect(r.out).toMatch(new RegExp(`project=${dir}/locks/heavy-wt-[^ ]+ pwd=${dir}/locks/heavy-wt-`));
    // the checkout's node_modules: its cache as it was, nothing written into it, its packages still there
    expect(fs.readdirSync(laptop + "/node_modules/.vite")).toEqual(["old"]);
    expect(fs.existsSync(laptop + "/node_modules/.cache")).toBe(false);
    expect(fs.readFileSync(laptop + "/node_modules/mark", "utf8")).toBe("checkout's\n");
    expect(trees()).toEqual([]);
  });

  it("pointEnv: each path at or under the checkout names the worktree where the worktree has it; others stay (T582)", () => {
    const top = fs.mkdtempSync(path.join(os.tmpdir(), "t582-top-")), wt = fs.mkdtempSync(path.join(os.tmpdir(), "t582-wt-"));
    try {
      fs.mkdirSync(wt + "/node_modules/.bin", { recursive: true });
      const e = pointEnv({ RINGMASTER_PROJECT: top, PATH: `${top}/node_modules/.bin:/usr/bin`, RINGMASTER_DATA: `${top}/private`, OTHER: `${top}-other`, N: undefined as unknown as string }, top, wt);
      expect(e).toEqual({ RINGMASTER_PROJECT: wt, PATH: `${wt}/node_modules/.bin:/usr/bin`, RINGMASTER_DATA: `${top}/private`, OTHER: `${top}-other`, N: undefined });
    } finally { fs.rmSync(top, { recursive: true, force: true }); fs.rmSync(wt, { recursive: true, force: true }); }
  });

  it("a workspace with no lockfile and no install in the config: not run (75), saying why, never red (T582)", () => {
    fs.mkdirSync(laptop + "/packages/a", { recursive: true });
    fs.writeFileSync(laptop + "/packages/a/package.json", JSON.stringify({ name: "a" }));
    fs.writeFileSync(laptop + "/pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
    git("rm", "-q", "pnpm-lock.yaml"); git("add", "-A"); git("commit", "-qm", "workspace, no lockfile");
    const sha = branchCommit("exit 1\n");
    const f = dir + "/result.json";
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha, HEAVY_RESULT: f });
    expect(r.code).toBe(75);
    expect(verdictOf(f)).toMatchObject({ state: "unrun", why: expect.stringContaining("is a workspace with no lockfile (pnpm-lock.yaml, package-lock.json) and the config has no heavy.install") });
    expect(trees()).toEqual([]);
  });

  it("installedIs with npm: the hidden lockfile against the commit's, package by package: version, integrity, resolved and link; an optional or devOptional package npm skips here is fine; one this machine should have is not (T582, T591)", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "t582-npm-"));
    try {
      const pkg = (v: string, more: object = {}) => ({ version: v, resolved: `https://r/x-${v}.tgz`, integrity: `sha512-${v}`, ...more });
      const other = process.platform === "darwin" ? "linux" : "darwin";
      const want: Record<string, object> = { "": { name: "p" }, "node_modules/x": pkg("1.0.0"), [`node_modules/@esbuild/${other}-x`]: pkg("0.1.0", { optional: true, os: [other] }), "node_modules/fsevents": pkg("2.3.3", { dev: true, devOptional: true, os: [other] }), "node_modules/w": { resolved: "packages/w", link: true } };
      fs.writeFileSync(d + "/package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: want }));
      fs.mkdirSync(d + "/node_modules");
      const have = (packages: object) => fs.writeFileSync(d + "/node_modules/.package-lock.json", JSON.stringify({ lockfileVersion: 3, packages }));
      const is = () => installedIs(d + "/node_modules", "package-lock.json", d + "/package-lock.json");
      have({ "node_modules/x": { ...pkg("1.0.0"), dev: true }, "node_modules/w": { resolved: "packages/w", link: true } });
      expect(is()).toBe(true); // the optional esbuild and the devOptional fsevents are for another OS, so npm skipped them; a dev flag doesn't change the files
      // npm's shape for a dev dependency that is also an optional peer (typescript): devOptional, no os/cpu, installed
      // in every dev install: missing means node_modules is stale
      want["node_modules/typescript"] = pkg("5.6.3", { dev: true, devOptional: true, peer: true });
      fs.writeFileSync(d + "/package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: want }));
      expect(is()).toBe(false);
      delete want["node_modules/typescript"];
      // an optional package built for this very machine is installed by npm: missing means stale
      want[`node_modules/@esbuild/${process.platform}-${process.arch}`] = pkg("0.1.0", { optional: true, os: [process.platform], cpu: [process.arch] });
      fs.writeFileSync(d + "/package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: want }));
      expect(is()).toBe(false);
      delete want[`node_modules/@esbuild/${process.platform}-${process.arch}`];
      fs.writeFileSync(d + "/package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: want }));
      have({ "node_modules/x": pkg("1.0.0", { resolved: "git+ssh://git@h/x.git#other" }), "node_modules/w": { resolved: "packages/w", link: true } });
      expect(is()).toBe(false); // same version and integrity, another source
      have({ "node_modules/x": pkg("1.0.1"), "node_modules/w": { resolved: "packages/w", link: true } });
      expect(is()).toBe(false);
      have({ "node_modules/w": { resolved: "packages/w", link: true } });
      expect(is()).toBe(false); // a package the lockfile needs is missing
      have({ "node_modules/x": pkg("1.0.0"), "node_modules/w": { resolved: "packages/w", link: true }, "node_modules/extra": pkg("2.0.0") });
      expect(is()).toBe(false); // one it doesn't name
      fs.rmSync(d + "/node_modules/.package-lock.json");
      expect(is()).toBe(false); // no record
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  it("skippedHere: npm's os/cpu/libc rules, negations included; optional or devOptional only (T591)", () => {
    const at = { platform: "linux", arch: "x64", libc: "glibc" };
    expect(skippedHere({ optional: true, os: ["darwin"] }, at)).toBe(true);
    expect(skippedHere({ devOptional: true, cpu: ["arm64"] }, at)).toBe(true);
    expect(skippedHere({ optional: true, os: ["!linux"] }, at)).toBe(true);
    expect(skippedHere({ optional: true, os: ["linux"], cpu: ["x64"], libc: ["musl"] }, at)).toBe(true); // rollup's -musl build on glibc
    expect(skippedHere({ optional: true, os: ["linux"], cpu: ["x64"], libc: ["glibc"] }, at)).toBe(false);
    expect(skippedHere({ optional: true, os: ["!win32"] }, at)).toBe(false);
    expect(skippedHere({ optional: true }, at)).toBe(false);
    expect(skippedHere({ optional: true, os: ["any"], cpu: ["any"] }, at)).toBe(false); // npm: ["any"] fits every machine
    expect(skippedHere({ dev: true, devOptional: true, peer: true }, at)).toBe(false); // typescript as dev dep + optional peer
    expect(skippedHere({ os: ["darwin"] }, at)).toBe(false); // not optional: npm would refuse, not skip
    expect(skippedHere({ optional: true, libc: ["musl"] }, { ...at, platform: "darwin" })).toBe(false); // libc counts on Linux only
  });

  it("a killed heavy's leftover worktree of another project is removed from that project too, its entry pruned; a live one stays (T582)", () => {
    const sha = branchCommit("true\n");
    const other = dir + "/other";
    const og = (...a: string[]) => execFileSync("git", ["-C", other, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
    fs.mkdirSync(other); og("init", "-q", "-b", "main"); og("commit", "-q", "--allow-empty", "-m", "x");
    fs.mkdirSync(dir + "/locks", { recursive: true });
    const dead = dir + "/locks/heavy-wt-999999999-other", live = `${dir}/locks/heavy-wt-${process.pid}-other`;
    og("worktree", "add", "-q", "--detach", dead); og("worktree", "add", "-q", "--detach", live);
    const otherTrees = () => og("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).slice(1).map((l) => l.slice(9));
    expect(otherTrees()).toHaveLength(2);
    h.heavy(["t", "--on", "laptop", "bash", "check.sh"], { HEAVY_COMMIT: sha });
    expect(fs.existsSync(dead)).toBe(false);
    expect(otherTrees()).toEqual([fs.realpathSync(live)]);
    expect(fs.readdirSync(other + "/.git/worktrees")).toEqual([path.basename(live)]);
  });

  it("with no HEAVY_COMMIT: the working tree, as before", () => {
    fs.writeFileSync(laptop + "/check.sh", 'echo "v-dirty in $(basename "$PWD")"\n');
    const r = h.heavy(["t", "--on", "laptop", "bash", "check.sh"]);
    expect(r.out).toContain("v-dirty in laptop");
    expect(leftovers()).toEqual([]);
  });
});
