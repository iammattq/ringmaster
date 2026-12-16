// T511 (D-macfix2): a release reaches the designer only after a Mac passed it. `release ready <v>`, in a project with a
// public copy whose commit holds mac-install.yml, starts that workflow on the dev repo (workflow_dispatch, at the
// commit being released, pushed as release-prep/<v>); the check-in says when the run passes (T636: the board's release
// box reads the version ready, no Cut item in Your work), and on a fail names the run's link and failed step. A local bare repo stands in for the dev repo and the
// stub gh (test/helpers/gh-stub.mjs) for GitHub.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { macVerdict } from "../core/publish.mjs";
// @ts-ignore
import { macRuns, RINGS, settleMac } from "../core/checkin.mjs";
// @ts-ignore
import { macCheck, releaseWarning } from "../core/release.mjs";
// @ts-ignore
import { formatBellLine } from "../core/pm-interactive.mjs";
// @ts-ignore
import { releasingWords } from "../core/board/release-words.mjs";

const ROOT = path.resolve(__dirname, "..");
const DEV = "https://github.com/o/n-dev";
let dir: string, repo: string, bare: string, gh: string, state: string;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (f: string) => path.join(repo, ".ringmaster", f);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const ghLog = () => (fs.existsSync(dir + "/gh.log") ? fs.readFileSync(dir + "/gh.log", "utf8") : "");
const records = () => (fs.existsSync(state + "/mac-runs.json") ? read(state + "/mac-runs.json") : {});
const cuts = () => (read(data("decisions.json")).run ?? []).filter((r: { id: string }) => r.id.startsWith("R-cut-"));
const env = (more: Record<string, string> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude", RINGMASTER_GH: gh, ...more };
};
const release = (...a: string[]) => spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() });
// the board's action (core/board/actions.mjs apply), as its server runs it: "" or why not
const act = (a: object) => {
  const r = spawnSync("node", ["--input-type=module", "-e", `import { apply } from ${JSON.stringify(ROOT + "/core/board/actions.mjs")}; console.log(JSON.stringify(apply(${JSON.stringify(repo)}, ${JSON.stringify(a)})));`], { cwd: repo, encoding: "utf8", env: env() });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
};
// the cut as the board reads it (releasesFor's `cut`, T636): its tag command, once the version is ready
const cutNow = () => {
  const r = spawnSync("node", ["--input-type=module", "-e", `const r = await import(${JSON.stringify(ROOT + "/core/release.mjs")}); const { projectPaths } = await import(${JSON.stringify(ROOT + "/core/paths.mjs")}); console.log(JSON.stringify(r.releasesFor(projectPaths(${JSON.stringify(repo)})).cut));`], { cwd: repo, encoding: "utf8", env: env() });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
};
const bells = () => fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
const plan0 = () => read(data("releases.json"))[0];
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const onDev = (b: string) => spawnSync("git", ["-C", bare, "rev-parse", "-q", "--verify", `refs/heads/${b}`]).status === 0;
const runCount = () => ghLog().match(/workflow run/g)?.length ?? 0;
const checkin = () => spawnSync("node", [ROOT + "/core/checkin.mjs"], { cwd: repo, encoding: "utf8", env: env() });
const finish = (id: number, run: object) => put(`${dir}/runs/${id}.json`, run);
const MAC = "A new Mac user installs Ringmaster";
const PASSED = { status: "completed", conclusion: "success", jobs: [{ name: MAC, conclusion: "success", steps: [] }] };
const FAILED = { status: "completed", conclusion: "failure", jobs: [{ name: "A new Mac user installs Ringmaster", conclusion: "failure", steps: [
  { name: "Get this commit", conclusion: "success" }, { name: "The board answers with its page", conclusion: "failure" }, { name: "Keep the logs", conclusion: "success" }] }] };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t511-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  git("init", "-q", "-b", "main");
  // the dev remote by its GitHub address (devOf matches it), pushed to the bare repo
  git("remote", "add", "dev", DEV);
  git("config", `url.${bare}.insteadOf`, DEV);
  put(repo + "/.ringmaster/config.json", { name: "proj", publicRepo: "https://github.com/o/n", devRemote: DEV });
  put(repo + "/.github/workflows/mac-install.yml", "name: Mac install\n");
  git("add", "-A"); git("commit", "-q", "-m", "the release (T1)");
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("team-status.json"), { people: [], done: ["Fix: the tower stands (T1)"] });
  expect(release("plan").status).toBe(0);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("release ready waits on a dev Mac run (T511)", () => {
  it("starts mac-install.yml on the dev repo at the release's commit, posts no Cut, and records the run", () => {
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.0.1 ready: its Mac run on o/n-dev started (https://github.com/o/n-dev/actions/runs/9001)");
    expect(cuts()).toEqual([]);
    const head = git("rev-parse", "HEAD");
    expect(execFileSync("git", ["-C", bare, "rev-parse", "refs/heads/release-prep/v0.0.1"], { encoding: "utf8" }).trim()).toBe(head);
    expect(ghLog()).toContain("workflow run mac-install.yml --repo o/n-dev --ref release-prep/v0.0.1");
    const rec = records()["v0.0.1"];
    expect(rec).toMatchObject({ repo: "o/n-dev", branch: "release-prep/v0.0.1", sha: head, id: 9001 });
    expect(rec.cut.id).toBe("R-cut-v0.0.1");
    expect(read(data("releases.json"))[0].status).toBe("ready");
  });

  it("turning macCheck off ignores a previous run through check-in, ready and the board's tag command", () => {
    const config = read(data("config.json"));
    put(data("config.json"), { ...config, macCheck: true });
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(runCount()).toBe(1);
    finish(9001, FAILED);
    const before = ghLog();
    config.macCheck = false;
    put(data("config.json"), config);
    const r = checkin();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("Mac run");
    expect(cutNow().mac).toBeUndefined();
    expect(macCheck({ p: { project: repo, config }, v: plan0(), lines: [], state })).toEqual({ sha: null });
    const ready = release("ready", "v0.0.1");
    expect(ready.status, ready.stderr).toBe(0);
    expect(ready.stdout).toContain("the board's release box reads v0.0.1 ready");
    expect(plan0().mac).toBeUndefined();
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    expect(bells().at(-1).command).toContain("tag -a v0.0.1");
    expect(ghLog()).toBe(before);
  });

  it("a second ready while the run is going is refused, naming its link", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const r = release("ready", "v0.0.1");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("v0.0.1's Mac run is still going: https://github.com/o/n-dev/actions/runs/9001");
    expect(ghLog().match(/workflow run/g)?.length).toBe(1);
  });

  it("gh not signed in fails in plain words, with nothing written", () => {
    put(dir + "/auth", "1");
    const r = release("ready", "v0.0.1");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("gh isn't signed in");
    expect(r.stderr).toContain("gh auth login");
    expect(read(data("releases.json"))[0].status).toBe("planned");
    expect(records()).toEqual({});
    expect(cuts()).toEqual([]);
  });

  it("a dispatch GitHub refuses fails in plain words, with nothing written", () => {
    put(dir + "/dispatch-fails", "HTTP 403: Workflow does not have 'workflow_dispatch' trigger");
    const r = release("ready", "v0.0.1");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("gh workflow run mac-install.yml on o/n-dev failed: HTTP 403");
    expect(read(data("releases.json"))[0].status).toBe("planned");
  });

  it("a held-open version (T307) still readies, starting the run", () => {
    const plan = read(data("releases.json"));
    plan[0].held = "2026-12-06T00:00:00Z";
    put(data("releases.json"), plan);
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("releases.json"))[0].held).toBeUndefined();
    expect(records()["v0.0.1"]).toBeTruthy();
  });

  it("a version whose commit doesn't hold mac-install.yml is ready at once, asking GitHub nothing (no Cut item, T636)", () => {
    git("rm", "-q", ".github/workflows/mac-install.yml"); git("commit", "-q", "-m", "Fix: no workflow (T2)");
    put(data("team-status.json"), { people: [], done: ["Fix: no workflow (T2)", "Fix: the tower stands (T1)"] });
    put(data("releases.json"), []);
    expect(release("plan").status).toBe(0);
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("the board's release box reads v0.0.1 ready, and its Release… is the designer's go");
    expect(plan0().status).toBe("ready");
    expect(cuts()).toEqual([]);
    expect(ghLog()).toBe("");
  });

  it("a project with no public copy is ready at once (D-T505scope)", () => {
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(plan0().status).toBe("ready");
    expect(cuts()).toEqual([]);
    expect(ghLog()).toBe("");
  });

  it("the run's address comes from gh's own output when it prints one", () => {
    put(dir + "/workflow-prints-url", "");
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(records()["v0.0.1"].url).toBe("https://github.com/o/n-dev/actions/runs/9001");
    expect(ghLog()).not.toContain("run list");
  });

  it("new items planned into the ready version (T286) start a new run at the new commit, superseding the one going", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    put(repo + "/b.txt", "b\n"); git("add", "-A"); git("commit", "-q", "-m", "Fix: the dock (T2)");
    put(data("team-status.json"), { people: [], done: ["Fix: the dock (T2)", "Fix: the tower stands (T1)"] });
    const r = release("plan", "v0.0.1", "T2");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("its Mac run on o/n-dev started (https://github.com/o/n-dev/actions/runs/9002)");
    expect(records()["v0.0.1"]).toMatchObject({ id: 9002, sha: git("rev-parse", "HEAD") });
    expect(cuts()).toEqual([]);
  });

  it("release tagged drops the record", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    git("tag", "-a", "v0.0.1", "-m", "v0.0.1");
    expect(release("tagged", "v0.0.1").status).toBe(0);
    expect(fs.existsSync(state + "/mac-runs.json")).toBe(false);
  });
});

describe("the check-in settles the Mac run (T511)", () => {
  it("a pass rings a line saying the box reads it ready, and posts no Cut item (T636); the record goes", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(checkin().status).toBe(0); // first snapshot: the run going
    expect(macRuns(gh, state)["v0.0.1"]).toMatchObject({ state: "pending", id: 9001 });
    finish(9001, PASSED);
    const r = checkin();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("release v0.0.1: Mac run passed (https://github.com/o/n-dev/actions/runs/9001): the board's release box reads v0.0.1 ready; its Release… is the designer's go");
    expect(RINGS.test("release v0.0.1: Mac run passed (x): the board's release box reads v0.0.1 ready")).toBe(true);
    expect(cuts()).toEqual([]);
    expect(plan0().mac.state).toBe("passed");
    expect(records()).toEqual({});
    // and once only
    expect(checkin().stdout).not.toContain("Mac run");
  });

  it("a fail names the link and the failed step: no tag", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(checkin().status).toBe(0);
    finish(9001, FAILED);
    const r = checkin();
    expect(r.stdout).toContain("release v0.0.1: Mac run failed at A new Mac user installs Ringmaster: The board answers with its page (https://github.com/o/n-dev/actions/runs/9001): no tag; the fix is a card");
    expect(r.stdout).toContain("ringmaster release plan v0.0.1 <its card> moves the cut to it");
    expect(cuts()).toEqual([]);
    expect(records()).toEqual({});
    // ready again (after the fix) starts a new run
    const again = release("ready", "v0.0.1");
    expect(again.status, again.stderr).toBe(0);
    expect(records()["v0.0.1"].id).toBe(9002);
  });

  it("a pass for a version no longer ready (held, T307) posts nothing", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const plan = read(data("releases.json"));
    plan[0].status = "planned"; plan[0].held = "2026-12-06T00:00:00Z";
    put(data("releases.json"), plan);
    finish(9001, PASSED);
    const lines = settleMac(macRuns(gh, state), { state, plan: data("releases.json"), gh });
    expect(lines).toEqual(["release v0.0.1: Mac run passed (https://github.com/o/n-dev/actions/runs/9001), but v0.0.1 is no longer ready (held or renumbered): nothing to say ready"]);
    expect(cuts()).toEqual([]);
    expect(records()).toEqual({});
  });

  it("gh failing keeps the record and says nothing", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(macRuns(dir + "/no-such-gh", state)["v0.0.1"].state).toBe("unknown");
    expect(settleMac({ "v0.0.1": { state: "unknown" } }, { state, plan: data("releases.json"), gh })).toEqual([]);
    expect(records()["v0.0.1"]).toBeTruthy();
  });
});

describe("macVerdict", () => {
  it("reads gh's run", () => {
    expect(macVerdict({ status: "in_progress", url: "u" })).toEqual({ state: "pending", url: "u", failed: "" });
    expect(macVerdict({ ...PASSED, url: "u" }).state).toBe("pass");
    expect(macVerdict({ ...FAILED, url: "u" }).failed).toBe("A new Mac user installs Ringmaster: The board answers with its page");
    expect(macVerdict({ status: "completed", conclusion: "cancelled", url: "u", jobs: [] })).toEqual({ state: "fail", url: "u", failed: "the run cancelled" });
  });
  it("a pass needs the Mac job itself to succeed: a skipped job, or none, fails (r1)", () => {
    expect(macVerdict({ status: "completed", conclusion: "success", url: "u", jobs: [{ name: MAC, conclusion: "skipped", steps: [] }] }))
      .toEqual({ state: "fail", url: "u", failed: `${MAC}: skipped` });
    expect(macVerdict({ status: "completed", conclusion: "success", url: "u", jobs: [] })).toEqual({ state: "fail", url: "u", failed: `${MAC}: not in the run` });
    expect(macVerdict({ status: "completed", conclusion: "success", url: "u" }).state).toBe("fail");
  });
});

describe("mac-install.yml (T511)", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/mac-install.yml"), "utf8");
  it("runs on a private copy only when dispatched", () => {
    expect(yml).toContain("if: ${{ !github.event.repository.private || github.event_name == 'workflow_dispatch' }}");
    expect(yml).toMatch(/^\s+workflow_dispatch:/m);
  });
});

describe("review r1 (T511)", () => {
  it("the release box's cut tags the commit the Mac run tested, not main as it is later", () => {
    // no commit names T9: the tag goes on main's head as it was when the run started
    put(data("team-status.json"), { people: [], done: ["Fix: the bell (T9)"] });
    put(data("releases.json"), []);
    expect(release("plan").status).toBe(0);
    const tested = git("rev-parse", "HEAD");
    expect(release("ready", "v0.0.1").status).toBe(0);
    put(repo + "/later.txt", "x\n"); git("add", "-A"); git("commit", "-q", "-m", "later work");
    finish(9001, PASSED);
    const r = checkin();
    expect(r.stdout).toContain("the board's release box reads v0.0.1 ready");
    const cmd = cutNow().command;
    expect(cmd).toContain(`tag -a v0.0.1 ${tested.slice(0, 12)} `);
    expect(cmd).not.toContain(" main ");
    expect(plan0().mac).toMatchObject({ state: "passed", sha: tested });
  });

  it("the first check-in announces a run that settled, and the dev branch goes", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(onDev("release-prep/v0.0.1")).toBe(true);
    finish(9001, PASSED);
    const r = checkin();
    expect(r.stdout).toContain("release v0.0.1: Mac run passed (https://github.com/o/n-dev/actions/runs/9001): the board's release box reads v0.0.1 ready");
    expect(r.stdout).toContain("first check-in");
    expect(onDev("release-prep/v0.0.1")).toBe(false);
    expect(ghLog()).toContain("api -X DELETE repos/o/n-dev/git/refs/heads/release-prep/v0.0.1");
  });

  it("a record with no run found after 10 minutes rings lost or stalled and is dropped", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const recs = records();
    delete recs["v0.0.1"].id; delete recs["v0.0.1"].url;
    recs["v0.0.1"].at = ago(11);
    put(dir + "/runs.json", []);
    put(state + "/mac-runs.json", recs);
    const r = checkin();
    expect(r.stdout).toContain("release v0.0.1: Mac run lost or stalled (mac-install.yml on o/n-dev, branch release-prep/v0.0.1");
    expect(RINGS.test("release v0.0.1: Mac run lost or stalled (x)")).toBe(true);
    expect(records()).toEqual({});
    expect(cuts()).toEqual([]);
    expect(plan0().mac.state).toBe("lost");
    // and ready starts a new one
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(records()["v0.0.1"].id).toBeTruthy();
  });

  it("a run still going past 75 minutes is stalled: rung once, record dropped", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const recs = records();
    recs["v0.0.1"].at = ago(80);
    put(state + "/mac-runs.json", recs);
    expect(checkin().stdout).toContain("release v0.0.1: Mac run lost or stalled (https://github.com/o/n-dev/actions/runs/9001");
    expect(records()).toEqual({});
    expect(checkin().stdout).not.toContain("Mac run");
  });

  it("ready refuses only a run found going: a record with no run id yet is superseded", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const recs = records();
    delete recs["v0.0.1"].id; delete recs["v0.0.1"].url;
    put(state + "/mac-runs.json", recs);
    put(dir + "/runs.json", []);
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(runCount()).toBe(2);
    expect(records()["v0.0.1"].id).toBe(9001);
  });

  it("gh failing while ready reads the run says gh failed", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const r = spawnSync("node", [ROOT + "/core/release.mjs", "ready", "v0.0.1"], { cwd: repo, encoding: "utf8", env: env({ RINGMASTER_GH: dir + "/no-such-gh" }) });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("gh failed reading v0.0.1's Mac run");
    expect(records()["v0.0.1"].id).toBe(9001);
  });

  it("while the run goes, the board's release caution and Prep say it waits on its Mac check, not a Cut in Your work", () => {
    const st = { count: 12, latest: null, next: "v0.0.1", versions: [{ version: "v0.0.1", status: "ready", lines: [], pending: [], mac: { state: "running" } }] };
    const w = releaseWarning(st);
    expect(w.what).toContain("v0.0.1 is waiting on its Mac check");
    expect(w.what).not.toContain("in Your work tags it");
    expect(releaseWarning({ ...st, versions: [{ ...st.versions[0], go: "g" }] }).what).toContain("the PM tags it when that passes");
    // the board: Prep on the release box, with a version ready and its run going
    put(data("team-status.json"), { people: [], done: Array.from({ length: 12 }, (_, i) => `Fix: thing ${i + 1} (T${i + 1})`) });
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(plan0().mac.state).toBe("running");
    expect(act({ kind: "release-prep" })).toBe("v0.0.1 is waiting on its Mac check: Release… is your go once that passes");
  });

  it("Release on the board starts the Mac run and tells the PM to wait; its pass rings the tag command, never a Cut", () => {
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    const b = bells().at(-1);
    expect(b).toMatchObject({ kind: "release-go", version: "v0.0.1", command: "", mac: "https://github.com/o/n-dev/actions/runs/9001" });
    expect(formatBellLine(b)).toContain("Don't tag yet: its Mac run is going (https://github.com/o/n-dev/actions/runs/9001)");
    expect(plan0()).toMatchObject({ status: "ready", go: expect.any(String), mac: { state: "running" } });
    finish(9001, PASSED);
    const r = checkin();
    const head = git("rev-parse", "HEAD");
    expect(r.stdout).toContain("release v0.0.1: Mac run passed (https://github.com/o/n-dev/actions/runs/9001): the designer said go, so tag it now: git -C");
    expect(r.stdout).toContain(`tag -a v0.0.1 ${head.slice(0, 12)} `);
    expect(r.stdout).toContain("then ringmaster release tagged v0.0.1");
    expect(cuts()).toEqual([]);
  });

  it("Release over a run already going joins it; once one passed at the commit, it tags at once", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    expect(runCount()).toBe(1);
    expect(bells().at(-1).mac).toBe("https://github.com/o/n-dev/actions/runs/9001");
    // a fresh go on a version that passed: the tag command, at the tested commit
    finish(9001, PASSED);
    const plan = read(data("releases.json"));
    delete plan[0].go;
    put(data("releases.json"), plan);
    checkin();
    expect(plan0().mac.state).toBe("passed");
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    const b = bells().at(-1);
    expect(b.mac).toBeUndefined();
    expect(b.command).toContain(`tag -a v0.0.1 ${git("rev-parse", "HEAD").slice(0, 12)} `);
    expect(runCount()).toBe(1);
  });

  it("Release on the board when gh isn't signed in is refused, with nothing written", () => {
    put(dir + "/auth", "1");
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toContain("gh isn't signed in");
    expect(plan0().go).toBeUndefined();
  });
});

describe("review r2 (T511)", () => {
  const fixLands = () => {
    put(repo + "/b.txt", "b\n"); git("add", "-A"); git("commit", "-q", "-m", "Fix: the board answers (T2)");
    put(data("team-status.json"), { people: [], done: ["Fix: the board answers (T2)", "Fix: the tower stands (T1)"] });
    return git("rev-parse", "HEAD");
  };
  it("go, a failed run, the fix planned into the version: a new run at the fix, and its pass rings the tag at the fix's commit", () => {
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    finish(9001, FAILED);
    expect(checkin().stdout).toContain("ringmaster release plan v0.0.1 <its card>");
    expect(plan0().mac.state).toBe("failed");
    const fix = fixLands();
    const p = release("plan", "v0.0.1", "T2");
    expect(p.status, p.stderr).toBe(0);
    expect(records()["v0.0.1"]).toMatchObject({ id: 9002, sha: fix });
    expect(plan0()).toMatchObject({ go: expect.any(String), mac: { state: "running", sha: fix } });
    finish(9002, PASSED);
    const r = checkin();
    expect(r.stdout).toContain(`the designer said go, so tag it now: git -C`);
    expect(r.stdout).toContain(`tag -a v0.0.1 ${fix.slice(0, 12)} `);
    expect(cuts()).toEqual([]);
  });

  it.each([
    { state: "failed", macCheck: true },
    { state: "lost", macCheck: true },
    { state: "lost", macCheck: undefined },
  ])("a go with a $state Mac run refuses a fix while disabled and accepts it with macCheck=$macCheck", ({ state, macCheck }) => {
    const config = read(data("config.json"));
    const version = { ...plan0(), status: "ready", go: "2026-12-06T00:00:00Z", mac: { state } };
    put(data("releases.json"), [version]);
    fixLands();
    put(data("config.json"), { ...config, macCheck: false });
    const refused = release("plan", "v0.0.1", "T2");
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("releasing (the designer said go)");
    expect(plan0()).toEqual(version);

    put(data("config.json"), { ...config, macCheck });
    const accepted = release("plan", "v0.0.1", "T2");
    expect(accepted.status, accepted.stderr).toBe(0);
    expect(plan0().items).toContain("T2");
  });

  it("a go version still refuses new items while its run goes or passed", () => {
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    fixLands();
    const r = release("plan", "v0.0.1", "T2");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("releasing (the designer said go)");
  });

  it("ready on a go version that passed: the tag command, for the PM", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    finish(9001, PASSED);
    const plan = read(data("releases.json"));
    plan[0].go = "2026-12-06T00:00:00Z";
    put(data("releases.json"), plan);
    // the check-in hasn't settled it yet: ready finds the pass itself
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("the designer already said go: tag it now: git -C");
    expect(cuts()).toEqual([]);
  });

  it("release tagged deletes release-prep/<v> on dev", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    expect(onDev("release-prep/v0.0.1")).toBe(true);
    git("tag", "-a", "v0.0.1", "-m", "v0.0.1");
    expect(release("tagged", "v0.0.1").status).toBe(0);
    expect(onDev("release-prep/v0.0.1")).toBe(false);
  });

  it("a go before ready's run is found joins it, starting no second run", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const recs = records();
    delete recs["v0.0.1"].id; delete recs["v0.0.1"].url;
    put(state + "/mac-runs.json", recs);
    const runs = read(dir + "/runs.json");
    put(dir + "/runs.json", []);
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    expect(runCount()).toBe(1);
    expect(bells().at(-1)).toMatchObject({ command: "", mac: "mac-install.yml on o/n-dev, branch release-prep/v0.0.1" });
    put(dir + "/runs.json", runs);
  });

  it("the release dialog and Keep adding say a go waits on its Mac check, or that it failed", () => {
    expect(releasingWords({})).toBe("the PM is tagging it");
    expect(releasingWords({ mac: { state: "running" } })).toBe("it's waiting on its Mac check, then the PM tags it");
    expect(releasingWords({ mac: { state: "failed" } })).toBe("its Mac check failed: the PM fixes it before tagging");
    expect(releasingWords({ mac: { state: "lost" } })).toBe("its Mac check was lost: the PM fixes it before tagging");
    expect(releasingWords({ mac: { state: "passed" } })).toBe("the PM is tagging it");
    expect(act({ kind: "release-go", version: "v0.0.1", lines: ["Fix: the tower stands (T1)"] })).toBe("");
    expect(act({ kind: "release-hold", version: "v0.0.1" })).toBe("v0.0.1 is releasing (you said go): it's waiting on its Mac check, then the PM tags it");
  });
});

describe("CodeRabbit on #137 (T511)", () => {
  it("a verdict read from an older record never settles the newer one that replaced it", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    finish(9001, PASSED);
    const seen = macRuns(gh, state); // run A, passed
    expect(seen["v0.0.1"]).toMatchObject({ state: "pass", sha: git("rev-parse", "HEAD") });
    // meanwhile new items replace the record (T286): run B at a new commit
    put(repo + "/b.txt", "b\n"); git("add", "-A"); git("commit", "-q", "-m", "Fix: the dock (T2)");
    put(data("team-status.json"), { people: [], done: ["Fix: the dock (T2)", "Fix: the tower stands (T1)"] });
    expect(release("plan", "v0.0.1", "T2").status).toBe(0);
    const b = records()["v0.0.1"];
    expect(b.sha).toBe(git("rev-parse", "HEAD"));
    expect(settleMac(seen, { state, plan: data("releases.json"), gh })).toEqual([]);
    expect(records()["v0.0.1"]).toEqual(b);
    expect(cuts()).toEqual([]);
    expect(plan0().mac).toMatchObject({ state: "running", sha: b.sha });
  });

  it("a Mac run that can't start on the plan's own readying leaves the version planned, says so and exits 0 (a merge goes on)", () => {
    put(data("releases.json"), [{ version: "v0.0.1", items: ["T1"], status: "planned", waited: true }]);
    put(dir + "/auth", "1");
    const r = release("plan");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.0.1 could be ready, but stays planned: gh isn't signed in");
    expect(plan0().status).toBe("planned");
    expect(records()).toEqual({});
    // merge.mjs carries that line into its release line
    expect(fs.readFileSync(ROOT + "/core/merge.mjs", "utf8")).toContain("could be ready, but stays planned/.test(l)");
    // and once gh works, the next plan readies it, one run only
    fs.rmSync(dir + "/auth");
    const again = release("plan");
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("v0.0.1 ready: all its work has landed; its Mac run on o/n-dev started");
    expect(runCount()).toBe(1);
  });

  it("a run that tested another commit is a fail, naming both", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const sha = git("rev-parse", "HEAD");
    finish(9001, { ...PASSED, headSha: "b".repeat(40) });
    expect(macRuns(gh, state)["v0.0.1"]).toMatchObject({ state: "fail", failed: `the run ran at ${"b".repeat(12)}, not ${sha.slice(0, 12)}` });
    const r = checkin();
    expect(r.stdout).toContain(`release v0.0.1: Mac run failed at the run ran at ${"b".repeat(12)}, not ${sha.slice(0, 12)}`);
    expect(cuts()).toEqual([]);
  });

  it("a run gh can't read is lost once past 75 minutes, and ready supersedes it; before that, ready says gh failed", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    put(dir + "/runs.json", []); // the run deleted on GitHub: gh run view fails
    const early = release("ready", "v0.0.1");
    expect(early.status).toBe(2);
    expect(early.stderr).toContain("gh failed reading v0.0.1's Mac run");
    const recs = records();
    recs["v0.0.1"].at = ago(80);
    put(state + "/mac-runs.json", recs);
    expect(macRuns(gh, state)["v0.0.1"].state).toBe("lost");
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(runCount()).toBe(2);
    expect(Date.parse(records()["v0.0.1"].at)).toBeGreaterThan(Date.now() - 60000);
  });

  it("…and the check-in rings it lost and drops it", () => {
    expect(release("ready", "v0.0.1").status).toBe(0);
    const recs = records();
    recs["v0.0.1"].at = ago(80);
    put(state + "/mac-runs.json", recs);
    put(dir + "/runs.json", []);
    expect(checkin().stdout).toContain("release v0.0.1: Mac run lost or stalled");
    expect(records()).toEqual({});
  });

  it("the go bell's fail advice plans the fix in; a go version's ready says the check-in rings the tag command", () => {
    expect(formatBellLine({ kind: "release-go", version: "v0.0.1", mac: "u" })).toContain("A fail is a fix card, then ringmaster release plan v0.0.1 <its card> once it lands.");
    const plan = read(data("releases.json"));
    plan[0].go = "2026-12-06T00:00:00Z"; plan[0].status = "ready";
    put(data("releases.json"), plan);
    const r = release("ready", "v0.0.1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("the check-in rings the tag command when it passes");
  });

  it("the dev push never prompts and has a time limit", () => {
    const src = fs.readFileSync(ROOT + "/core/publish.mjs", "utf8");
    expect(src).toContain('GIT_TERMINAL_PROMPT: "0"');
    expect(src).toContain("pushMs = 120000");
  });
});
