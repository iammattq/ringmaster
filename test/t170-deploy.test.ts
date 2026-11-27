// Deploy on a released version (T170, D-T170deploy): `ringmaster release deployed` / `deploy-failed` stamp the version in
// releases.json; the board's deploy-go action refuses what it can't deploy and rings the PM with the filled-in command;
// releases' `deploy` says what the board shows.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// the machine config (which projects ring) is read once, at paths.mjs's import: set before any import
const MACHINE = vi.hoisted(() => {
  const d = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "t170-machine-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: d + "/machine.json", RINGMASTER_STATE_ROOT: d + "/state", RINGMASTER_HARNESS: d + "/h" });
  return d + "/machine.json";
});
import { deployOf, fillDeploy } from "../core/release.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string;
const data = (f: string) => path.join(repo, ".ringmaster", f);
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
const bells = () => { try { return fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const env = () => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json" };
};
const run = (...a: string[]) => spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() });
const DEPLOY = "git checkout {tag} && vercel deploy --prod # {version}";
const CMD1 = "ringmaster release deploy v0.1.0";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t170-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj", deploy: DEPLOY });
  put(dir + "/machine.json", { projects: [repo] });
  put(MACHINE, { projects: [repo] });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("team-status.json"), { people: [], done: ["v0.1.0 released: 1 feature or fix", "Oldest (T1)"] });
  put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-11-20T10:00:00Z" }]);
  git("tag", "v0.1.0");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster release deployed / deploy-failed", () => {
  it("deployed stamps deployedAt and clears a deploying press and a failure", () => {
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", deploying: "2026-11-25T09:00:00Z", deployFailed: { at: "x", why: "y" } }]);
    const r = run("deployed", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    const v = read(data("releases.json"))[0];
    expect(v.deployedAt).toEqual(expect.any(String));
    expect(v).not.toHaveProperty("deploying");
    expect(v).not.toHaveProperty("deployFailed");
  });
  it("deploy-failed stamps { at, why } and clears the press; it wants a reason", () => {
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", deploying: "2026-11-25T09:00:00Z", deployedAt: "2026-11-24T09:00:00Z" }]);
    expect(run("deploy-failed", "v0.1.0").status).toBe(2);
    const r = run("deploy-failed", "0.1.0", "vercel: not logged in");
    expect(r.status, r.stderr).toBe(0);
    const v = read(data("releases.json"))[0];
    expect(v.deployFailed).toEqual({ at: expect.any(String), why: "vercel: not logged in" });
    expect(v).not.toHaveProperty("deploying");
    // an earlier deploy stays on record
    expect(v.deployedAt).toBe("2026-11-24T09:00:00Z");
  });
  it("both refuse an untagged or unknown version", () => {
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged" }, { version: "v0.2.0", items: ["T2"], status: "ready" }]);
    for (const cmd of [["deployed", "v0.2.0"], ["deploy-failed", "v0.2.0", "x"], ["deployed", "v9.9.9"], ["deployed"]]) {
      const r = run(...cmd);
      expect(r.status, cmd.join(" ")).toBe(2);
      expect(r.stderr).toMatch(/no tag|isn't tagged|usage/);
    }
    expect(read(data("releases.json"))[1]).not.toHaveProperty("deployedAt");
  });
  it("a tag the plan never held (tagged by hand) is added to it as tagged", () => {
    git("tag", "v0.0.9", "HEAD");
    expect(run("deployed", "v0.0.9").status).toBe(0);
    expect(read(data("releases.json")).find((v: any) => v.version === "v0.0.9")).toMatchObject({ status: "tagged", items: [], deployedAt: expect.any(String) });
  });
});

describe("what the board shows (Releases.deploy)", () => {
  it("fills {tag} and {version}", () => {
    expect(fillDeploy(DEPLOY, "v0.11.0")).toBe("git checkout v0.11.0 && vercel deploy --prod # 0.11.0");
  });
  it("null with no deploy command; else the newest tag's deploy and each tagged version's state", () => {
    const tags = [{ tag: "v0.1.0" }, { tag: "v0.2.0" }];
    const plan = [
      { version: "v0.1.0", items: [], status: "tagged", deployedAt: "2026-11-20T10:00:00Z" },
      { version: "v0.2.0", items: [], status: "tagged", deploying: "2026-11-25T10:00:00Z" },
      { version: "v0.3.0", items: [], status: "planned" },
    ];
    expect(deployOf(undefined, tags, plan)).toBeNull();
    expect(deployOf("  ", tags, plan)).toBeNull();
    expect(deployOf(DEPLOY, tags, plan)).toEqual({
      next: { version: "v0.2.0", command: "ringmaster release deploy v0.2.0" },
      versions: { "v0.1.0": { deployedAt: "2026-11-20T10:00:00Z" }, "v0.2.0": { deploying: "2026-11-25T10:00:00Z" } },
    });
    expect(deployOf(DEPLOY, [], [])).toEqual({ next: null, versions: {} });
  });
});

describe("the deploy-go action", () => {
  let apply: (root: string, a: object) => string;
  beforeEach(async () => {
    ({ apply } = await import("../core/board/actions.mjs") as any);
  });
  it("marks the newest tag deploying and rings the PM with the filled-in command", () => {
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toBe("");
    const v = read(data("releases.json"))[0];
    expect(v.deploying).toEqual(expect.any(String));
    expect(bells()).toEqual([expect.objectContaining({ kind: "deploy-go", version: "v0.1.0", text: "Deploy v0.1.0", command: "ringmaster release deploy v0.1.0" })]);
  });
  it("a press clears an earlier failure", () => {
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", deployFailed: { at: "x", why: "y" } }]);
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toBe("");
    expect(read(data("releases.json"))[0]).not.toHaveProperty("deployFailed");
  });
  it("refuses a project with no deploy command", () => {
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toMatch(/no deploy command/);
    expect(bells()).toEqual([]);
  });
  it("refuses an untagged version, and an older one than the newest tag", () => {
    expect(apply(repo, { kind: "deploy-go", version: "v0.2.0", command: "x" })).toMatch(/no tag v0\.2\.0/);
    git("commit", "-q", "--allow-empty", "-m", "more");
    git("tag", "v0.2.0");
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toMatch(/newest release is v0\.2\.0/);
    expect(bells()).toEqual([]);
  });
  it("refuses a command other than the one the confirm showed (the config changed), or none: no ring", () => {
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0" })).toMatch(/didn't say which command/);
    // a page from before T216 showed the raw command
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: "git checkout v0.1.0 && vercel deploy --prod # 0.1.0" })).toMatch(/deploy command changed since you opened it \(it's now: ringmaster release deploy v0\.1\.0\)/);
    expect(read(data("releases.json"))[0]).not.toHaveProperty("deploying");
    expect(bells()).toEqual([]);
  });
  it("refuses one already deploying", () => {
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toBe("");
    expect(apply(repo, { kind: "deploy-go", version: "v0.1.0", command: CMD1 })).toMatch(/already deploying/);
    expect(bells()).toHaveLength(1);
  });
});
