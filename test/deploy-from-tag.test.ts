// Deploy from the tag (T216, D-lgnotes, D-T216how): `ringmaster release deploy <v>` runs the config's deploy in a
// worktree at the tag (even when main has moved on), copies deployCopyIn in and, on success, deployCopyBack back,
// removes the worktree either way, and stamps deployed / deploy-failed.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deployCommand, deployOf } from "../core/release.mjs";
import { pathList } from "../core/deploy.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, tmp: string;
const data = (f: string) => path.join(repo, ".ringmaster", f);
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
const env = () => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_STATE_ROOT: dir + "/state-root", RINGMASTER_TMP: tmp };
};
const run = (...a: string[]) => spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() });
const config = (c: object) => put(data("config.json"), { name: "proj", ...c });
const plan = () => read(data("releases.json"))[0];
const scratch = () => path.join(tmp, "ringmaster", "proj");
const leftovers = () => (fs.existsSync(scratch()) ? fs.readdirSync(scratch()).filter(f => f.startsWith("deploy-")) : []);
const worktrees = () => git("worktree", "list", "--porcelain").split("\n").filter(l => l.startsWith("worktree ")).length;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t216-"));
  repo = dir + "/proj";
  tmp = dir + "/tmp";
  fs.mkdirSync(repo);
  put(dir + "/machine.json", { projects: [repo] });
  git("init", "-q", "-b", "main");
  put(repo + "/.gitignore", ".ringmaster/\n.vercel/\nout.txt\nRELEASED\n");
  put(repo + "/app.txt", "released\n");
  for (const f of ["kept.txt", "gone.txt", "same.txt"]) put(repo + "/" + f, "at the tag\n");
  git("add", "-A");
  git("commit", "-q", "-m", "release");
  git("tag", "v0.1.0");
  // main moves on past the tag
  put(repo + "/app.txt", "unreleased\n");
  git("commit", "-q", "-am", "more work");
  put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", deploying: "2026-11-25T09:00:00Z" }]);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster release deploy", () => {
  it("runs the deploy in a worktree at the tag's commit even when main has moved on, and stamps deployed", () => {
    const tagged = git("rev-parse", "v0.1.0^{commit}");
    config({ deploy: `git rev-parse HEAD > "${dir}/head" && cat app.txt > "${dir}/app" && pwd > "${dir}/cwd" && echo {tag} {version} > "${dir}/args"` });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(fs.readFileSync(dir + "/head", "utf8").trim()).toBe(tagged);
    expect(git("rev-parse", "HEAD")).not.toBe(tagged);
    expect(fs.readFileSync(dir + "/app", "utf8")).toBe("released\n");
    expect(fs.readFileSync(dir + "/cwd", "utf8").trim().startsWith(scratch() + "/deploy-v0.1.0-")).toBe(true);
    expect(fs.readFileSync(dir + "/args", "utf8").trim()).toBe("v0.1.0 0.1.0");
    expect(plan().deployedAt).toEqual(expect.any(String));
    expect(plan()).not.toHaveProperty("deploying");
    expect(r.stdout).toMatch(/v0\.1\.0 deployed/);
    // the main checkout is untouched
    expect(fs.readFileSync(repo + "/app.txt", "utf8")).toBe("unreleased\n");
  });

  it("a deploy that already checks out {tag} still works", () => {
    config({ deploy: `git checkout -q {tag} && cat app.txt > "${dir}/app"` });
    expect(run("deploy", "v0.1.0").status).toBe(0);
    expect(fs.readFileSync(dir + "/app", "utf8")).toBe("released\n");
    expect(git("rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
  });

  it("removes the worktree on success", () => {
    config({ deploy: "true" });
    expect(run("deploy", "v0.1.0").status).toBe(0);
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("on failure: removes the worktree, stamps deploy-failed with why, exits 1, copies nothing back", () => {
    put(repo + "/RELEASED", "old\n");
    config({ deploy: "echo new > RELEASED; exit 3", deployCopyBack: ["RELEASED"] });
    const r = run("deploy", "v0.1.0");
    expect(r.status).toBe(1);
    expect(plan().deployFailed).toEqual({ at: expect.any(String), why: "the deploy command failed (exit 3): echo new > RELEASED; exit 3" });
    expect(plan()).not.toHaveProperty("deploying");
    expect(plan()).not.toHaveProperty("deployedAt");
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
    expect(fs.readFileSync(repo + "/RELEASED", "utf8")).toBe("old\n");
    expect(r.stderr).toMatch(/nothing was copied back \(RELEASED\)/);
  });

  it("copies deployCopyIn in before the deploy (files and folders git doesn't hold) and says so", () => {
    put(repo + "/.vercel/project.json", { projectName: "p" });
    config({ deploy: `cat .vercel/project.json > "${dir}/seen"`, deployCopyIn: [".vercel"] });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(dir + "/seen")).toEqual({ projectName: "p" });
    expect(r.stderr).toMatch(/copied in from the main checkout: \.vercel/);
  });

  it("a missing deployCopyIn path fails the deploy before it runs", () => {
    config({ deploy: `touch "${dir}/ran"`, deployCopyIn: [".vercel"] });
    expect(run("deploy", "v0.1.0").status).toBe(1);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(plan().deployFailed.why).toMatch(/\.vercel isn't in the main checkout/);
    expect(leftovers()).toEqual([]);
  });

  it("copies back on success only what the deploy created or changed, removes what it removed, and says so", () => {
    // tracked at the tag: kept.txt (main edited it since), gone.txt (the deploy removes it), same.txt (left alone)
    put(repo + "/kept.txt", "main's edit\n");
    put(repo + "/gone.txt", "main's copy\n");
    put(repo + "/RELEASED", "v0.0.9\n");
    config({
      deploy: "echo v0.1.0 > RELEASED; mkdir -p docs/releases; echo '[]' > docs/releases/not-shipped.json; rm gone.txt; cat same.txt >/dev/null",
      deployCopyBack: ["RELEASED", "docs/releases/not-shipped.json", "gone.txt", "kept.txt", "absent.txt"],
    });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.readFileSync(repo + "/RELEASED", "utf8")).toBe("v0.1.0\n");
    expect(read(repo + "/docs/releases/not-shipped.json")).toEqual([]);
    expect(fs.existsSync(repo + "/gone.txt")).toBe(false);
    // a tracked file main edited since the tag, which the deploy didn't touch, survives
    expect(fs.readFileSync(repo + "/kept.txt", "utf8")).toBe("main's edit\n");
    expect(fs.existsSync(repo + "/absent.txt")).toBe(false);
    expect(r.stderr).toMatch(/back in the main checkout: copied RELEASED, docs\/releases\/not-shipped\.json; removed gone\.txt/);
  });

  it("a copy-back error after a good deploy still stamps deployed, says what didn't come back, and removes the worktree", () => {
    // a named pipe can't be copied (fs.cp refuses it)
    config({ deploy: "mkfifo RELEASED; echo ok > out.txt", deployCopyBack: ["RELEASED", "out.txt"] });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(plan().deployedAt).toEqual(expect.any(String));
    expect(r.stdout).toMatch(/v0\.1\.0 deployed; not brought back to the main checkout: RELEASED \(/);
    expect(r.stderr).toMatch(/NOT brought back: RELEASED/);
    expect(fs.readFileSync(repo + "/out.txt", "utf8")).toBe("ok\n");
    expect(fs.existsSync(repo + "/RELEASED")).toBe(false);
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("a copy-back that fails leaves main's copy as it was, with nothing left beside it", () => {
    put(repo + "/RELEASED", "main's copy\n");
    config({ deploy: "rm RELEASED 2>/dev/null; mkfifo RELEASED", deployCopyBack: ["RELEASED"] });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/not brought back to the main checkout: RELEASED/);
    expect(fs.readFileSync(repo + "/RELEASED", "utf8")).toBe("main's copy\n");
    expect(fs.readdirSync(repo).filter(f => f.includes(".ringmaster-"))).toEqual([]);
  });

  it("copy replaces a folder whole, and removes nothing beside it", async () => {
    const { copy } = await import("../core/deploy.mjs");
    put(dir + "/src/a.txt", "new");
    put(repo + "/dest/a.txt", "old");
    put(repo + "/dest/stale.txt", "old");
    copy(dir + "/src", repo + "/dest");
    expect(fs.readdirSync(repo + "/dest")).toEqual(["a.txt"]);
    expect(fs.readFileSync(repo + "/dest/a.txt", "utf8")).toBe("new");
    expect(fs.readdirSync(repo).filter(f => f.includes(".ringmaster-"))).toEqual([]);
  });

  it("a copy-in error fails the deploy before it runs, stamped, and removes the worktree", () => {
    // a named pipe can't be copied (fs.cp refuses it)
    execFileSync("mkfifo", [repo + "/.pipe"]);
    config({ deploy: `touch "${dir}/ran"`, deployCopyIn: [".pipe"] });
    const r = run("deploy", "v0.1.0");
    expect(r.status, r.stderr).toBe(1);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(plan().deployFailed.why).toMatch(/couldn't copy \.pipe in/);
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("a failed install fails the deploy before it runs, stamped, and removes the worktree", () => {
    config({ deploy: `touch "${dir}/ran"`, install: "exit 7", deployInstall: true });
    const r = run("deploy", "v0.1.0");
    expect(r.status).toBe(1);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(plan().deployFailed.why).toBe("the install failed (exit 7): exit 7");
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("a copy path that leads outside the repo through a link is refused", () => {
    fs.mkdirSync(dir + "/outside");
    put(dir + "/outside/secret", "x");
    fs.symlinkSync(dir + "/outside", repo + "/linked");
    config({ deploy: `touch "${dir}/ran"`, deployCopyIn: ["linked/secret"] });
    expect(run("deploy", "v0.1.0").status).toBe(1);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(plan().deployFailed.why).toMatch(/leads outside the repo/);
    expect(leftovers()).toEqual([]);
  });

  it("runs the config's install first when deployInstall is on", () => {
    config({ deploy: `cat installed > "${dir}/seen"`, install: "echo yes > installed", deployInstall: true });
    expect(run("deploy", "v0.1.0").status).toBe(0);
    expect(fs.readFileSync(dir + "/seen", "utf8")).toBe("yes\n");
  });

  it("refuses an untagged version, a project with no deploy, and a bad path list", () => {
    config({ deploy: "true" });
    expect(run("deploy", "v0.2.0").stderr).toMatch(/no tag v0\.2\.0/);
    config({});
    expect(run("deploy", "v0.1.0").stderr).toMatch(/no deploy command/);
    config({ deploy: "true", deployCopyBack: ["../x"] });
    expect(run("deploy", "v0.1.0").stderr).toMatch(/inside the repo/);
    expect(plan()).not.toHaveProperty("deployedAt");
  });
});

describe("what the board and the deploy-go line carry", () => {
  it("the newest tag's command is release deploy, whatever the config's deploy is", () => {
    expect(deployCommand("0.2.0")).toBe("ringmaster release deploy v0.2.0");
    expect(deployOf("vercel deploy --prod", [{ tag: "v0.1.0" }, { tag: "v0.2.0" }], [])?.next).toEqual({ version: "v0.2.0", command: "ringmaster release deploy v0.2.0" });
  });
  it("pathList keeps relative paths and refuses others", () => {
    expect(pathList(undefined, "k")).toEqual([]);
    expect(pathList([".vercel/", "docs/./x"], "k")).toEqual([".vercel", "docs/x"]);
    expect(() => pathList(["/etc"], "k")).toThrow(/inside the repo/);
    for (const p of [".", "./", "a/..", ".//"]) expect(() => pathList([p], "k"), p).toThrow(/not the repo itself/);
    for (const p of [".git", ".git/config", "./.git/hooks"]) expect(() => pathList([p], "k"), p).toThrow(/in \.git/);
    expect(pathList([".github/x", ".gitignore"], "k")).toEqual([".github/x", ".gitignore"]);
    expect(() => pathList("x", "k")).toThrow(/list of paths/);
  });
});
