// T321: every merge goes through a checked PR on the project's private dev repository. `ringmaster pr open` pushes the
// branch's head there, opens its PR (or updates the open one) with a body from the briefs and reports, and runs the suite
// in the background, posting its result as the "Test suite" status. A local bare repo stands in for GitHub (reached
// through a url.insteadOf, so the remote's URL is the dev repo's) and a stub `gh` (test/helpers/gh-stub.mjs) for the CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { briefTitle, prText, reviewRefusal, section } from "../core/pr.mjs";
// @ts-ignore
import { suiteOnce } from "../core/paths.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const prWith = (extra: Record<string, string>, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/pr.mjs`, ...a], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const pr = (...a: string[]) => prWith({}, ...a);
const stubPrs = () => (fs.existsSync(dir + "/prs.json") ? read(dir + "/prs.json") : []);
const record = () => read(state + "/prs.json");
const statuses = (sha: string) => (fs.existsSync(`${dir}/statuses/${sha}.json`) ? read(`${dir}/statuses/${sha}.json`) : []);
const events = () => fs.readFileSync(repo + "/.ringmaster/metrics/events.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
/** Waits (up to 30s) for the background suite to end: its record and its status posted. */
async function suiteEnds(branch: string) {
  for (let i = 0; i < 300; i++) {
    // the record ends before the status is posted: the run's last line says it's all done
    const s = record()[branch]?.suite;
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at|moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return s;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error("the suite never ended");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t321-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  // the dev remote's URL is GitHub's; git sends it to the bare repo
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV });
  put(repo + "/.ringmaster/tasks/T50-dock.md", "# T50: the dock opens\n\nTarget: the dock opens on a tap.\n\n## Steps\n\n1. build it\n\nDone = the dock opens; tests green.\n");
  put(repo + "/.ringmaster/tasks/reports/T50.md", "# T50 report\n\nThe dock opens. 3 tests added, all green.\n");
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", "feature/t50-dock");
  commit("dock.txt", "dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
});
// a background suite's process can still be writing its log as its record ends: retried
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("pr open (T321)", () => {
  it("pushes the head to the dev repo, opens one PR with the brief and report, and posts the suite's result as 'Test suite'", async () => {
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    const r = pr("open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened (https://github.com/o/n/pull/1)");
    expect(at(bare, "rev-parse", "feature/t50-dock")).toBe(sha);
    const [p] = stubPrs();
    expect(p).toMatchObject({ number: 1, state: "OPEN", baseRefName: "main", headRefName: "feature/t50-dock", title: "T50: the dock opens" });
    expect(p.body).toContain("**T50**: the dock opens");
    expect(p.body).toContain("the dock opens on a tap.");
    expect(p.body).toContain("## Done =\n\nthe dock opens; tests green.");
    expect(p.body).toContain("The dock opens. 3 tests added, all green.");
    expect(p.body).toContain("- T50 step 1: the dock");
    expect(record()["feature/t50-dock"]).toMatchObject({ number: 1, head: sha, codes: ["T50"], state: "open", repo: "o/proj-dev" });
    const s = await suiteEnds("feature/t50-dock");
    expect(s).toMatchObject({ head: sha, state: "green" });
    expect(statuses(sha)).toEqual([expect.objectContaining({ context: "Test suite", state: "success" })]);
    expect(events().filter(e => e.kind === "pr")).toEqual([expect.objectContaining({ action: "opened", branch: "feature/t50-dock", number: 1, codes: ["T50"] })]);
  });

  it("a rerun at the same head keeps the passed suite; a new head updates the same PR and runs it again", async () => {
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    await suiteEnds("feature/t50-dock");
    const again = pr("open", "feature/t50-dock");
    expect(again.out).toContain("pr: #1 updated");
    expect(again.out).toContain("suite: passed at this head already");
    at(repo, "checkout", "-q", "feature/t50-dock");
    commit("dock.txt", "dock 2\n", "T50 review 1: the dock's rim");
    const sha2 = at(repo, "rev-parse", "HEAD");
    const r = pr("open", "feature/t50-dock");
    expect(r.out).toContain("pr: #1 updated");
    expect(r.out).toContain("suite: started");
    expect(stubPrs()).toHaveLength(1);
    expect(stubPrs()[0].body).toContain("- T50 review 1: the dock's rim");
    expect((await suiteEnds("feature/t50-dock")).head).toBe(sha2);
    expect(statuses(sha2)[0].state).toBe("success");
    expect(events().filter(e => e.kind === "pr")).toHaveLength(1);
  });

  it("a suite that ends as a newer head's pr open lands leaves that head's record alone", async () => {
    // while the suite posts its result, a pr open at a newer head takes the record (simulated in gh's status call):
    // the ended suite mustn't write its head and state over it
    const NEWER = "ab".repeat(20);
    put(dir + "/newer.cjs", `const fs = require("fs"), f = ${JSON.stringify(state + "/prs.json")}; const a = JSON.parse(fs.readFileSync(f, "utf8")); a["feature/t50-dock"].suite = { ...a["feature/t50-dock"].suite, head: "${NEWER}", state: "running" }; fs.writeFileSync(f, JSON.stringify(a));`);
    put(gh, `#!/bin/sh\ncase "$*" in *state=success*) node '${dir}/newer.cjs' ;; esac\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    const log = record()["feature/t50-dock"].suite.log;
    for (let i = 0; i < 300 && !(fs.existsSync(log) && /pr suite: feature\/t50-dock at /.test(fs.readFileSync(log, "utf8"))); i++) await new Promise(r => setTimeout(r, 100));
    expect(fs.readFileSync(log, "utf8")).toMatch(/pr suite: feature\/t50-dock at [0-9a-f]{10}: green/);
    expect(record()["feature/t50-dock"].suite).toMatchObject({ head: NEWER, state: "running" });
  });

  it("a failing suite posts failure", async () => {
    const c = read(repo + "/.ringmaster/config.json");
    put(repo + "/.ringmaster/config.json", { ...c, suite: "false" });
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    expect((await suiteEnds("feature/t50-dock")).state).toBe("red");
    expect(statuses(sha)[0].state).toBe("failure");
  });

  it("refuses a branch with nothing new, and a project without a dev remote, naming the fix", () => {
    at(repo, "branch", "feature/t51-empty", "main");
    expect(pr("open", "feature/t51-empty").err).toContain("has nothing main doesn't");
    at(repo, "remote", "remove", "dev");
    expect(pr("open", "feature/t50-dock").err).toContain(`git remote add dev ${DEV}`);
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster" });
    expect(pr("open", "feature/t50-dock").err).toContain(`set "devRemote"`);
    expect(stubPrs()).toEqual([]);
  });

  it("refuses a body holding a secret, pushing nothing", () => {
    put(repo + "/.ringmaster/tasks/reports/T50.md", "the key: ghp_" + "A".repeat(36) + "\n");
    const r = pr("open", "feature/t50-dock");
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing was pushed");
    expect(r.err).not.toContain("AAAAAAAA");
    expect(() => at(bare, "rev-parse", "-q", "--verify", "feature/t50-dock")).toThrow();
  });

  it("review posts a review comment; close closes it and logs the event", () => {
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    put(dir + "/review.md", "Reviewed: good.\n");
    expect(pr("review", "feature/t50-dock", dir + "/review.md").code).toBe(0);
    expect(fs.readFileSync(dir + "/comments/1", "utf8")).toContain("[review]\nReviewed: good.");
    expect(pr("close", "feature/t50-dock", "--why", "dropped").code).toBe(0);
    expect(stubPrs()[0].state).toBe("CLOSED");
    expect(record()["feature/t50-dock"].state).toBe("closed");
    expect(events().filter(e => e.kind === "pr").map(e => e.action)).toEqual(["opened", "closed"]);
  });
});

describe("pr open after review only, with suiteOncePerCard (T487)", () => {
  const on = () => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: true });
  const pass = (branch: string, head: string) => put(state + "/reviewed.json", { [branch]: { head, at: "t" } });
  const pushed = () => spawnSync("git", ["-C", bare, "rev-parse", "--verify", "-q", "feature/t50-dock"]).status === 0;

  it("refuses a branch with no review pass, pushing nothing and opening no PR", () => {
    on();
    const r = pr("open", "feature/t50-dock");
    expect(r.code).toBe(1);
    expect(r.err).toContain("feature/t50-dock has no review pass recorded: run the reviewer on it, then ringmaster reviewed feature/t50-dock <head>");
    expect(pushed()).toBe(false);
    expect(stubPrs()).toEqual([]);
  });

  it("accepts a pass at the head; refuses again once the branch moves past it", async () => {
    on();
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    pass("feature/t50-dock", sha);
    const r = pr("open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
    await suiteEnds("feature/t50-dock");
    at(repo, "checkout", "-q", "feature/t50-dock");
    commit("dock.txt", "dock 2\n", "T50 review 1: the dock's rim");
    const moved = pr("open", "feature/t50-dock");
    expect(moved.code).toBe(1);
    expect(moved.err).toContain(`but its review pass is at ${sha.slice(0, 10)}`);
    expect(at(bare, "rev-parse", "feature/t50-dock")).toBe(sha);
  });

  it("its suite is the harness's, never a member's: a slot in pr open's env doesn't get it refused (CodeRabbit on #122)", async () => {
    on();
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    pass("feature/t50-dock", sha);
    const r = prWith({ RINGMASTER_SLOT: "eng1", RINGMASTER_AGY_NAME: "agy1" }, "open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    const s = await suiteEnds("feature/t50-dock");
    expect(s).toMatchObject({ head: sha, state: "green" });
    expect(fs.readFileSync(s.log, "utf8")).not.toContain("a member doesn't run the whole suite");
  });

  it("without a devRemote the setting refuses nothing (suiteOnce)", () => {
    expect(suiteOnce({ suiteOncePerCard: true, devRemote: DEV })).toBe(true);
    expect(suiteOnce({ suiteOncePerCard: true })).toBe(false);
    expect(suiteOnce({ suiteOncePerCard: true, devRemote: " " })).toBe(false);
    expect(suiteOnce({ devRemote: DEV })).toBe(false);
  });

  it("with the setting off, a branch with no pass opens as before", () => {
    const r = pr("open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
  });

  it("reviewRefusal: off says nothing; a pass must be at the very head", () => {
    expect(reviewRefusal("b", "a".repeat(40), { on: false, review: undefined })).toBe("");
    expect(reviewRefusal("b", "a".repeat(40), { on: true, review: { head: "a".repeat(40) } })).toBe("");
    expect(reviewRefusal("b", "a".repeat(40), { on: true, review: { head: "b".repeat(40) } })).toContain("b is at aaaaaaaaaa, but its review pass is at bbbbbbbbbb");
    expect(reviewRefusal("b", "a".repeat(40), { on: true, review: undefined })).toContain("b has no review pass recorded");
  });
});

describe("the PR's text", () => {
  it("takes a brief's title, sections and a report", () => {
    expect(briefTitle("# T321: every merge through a PR\n")).toBe("every merge through a PR");
    expect(section("Target: one\ntwo\n\nDone = three\n", "Target")).toBe("one\ntwo");
    expect(section("## Done =\n\nall green\n\n## Next\n", "Done =")).toBe("all green");
    const t = prText({ codes: ["T1", "T2"], branch: "feature/t1-t2-x", sha: "abcdef1234567", commits: ["T1: a"], files: (c: string) => ({ brief: `# ${c}: thing ${c}\n\nDone = ${c} done\n`, report: "" }) });
    expect(t.title).toBe("T1, T2: thing T1");
    expect(t.body).toContain("### T2\n\nT2 done");
    expect(t.body).toContain("No report yet.");
  });
});

describe("the PR's checks on GitHub (.github/workflows/release-check.yml, T321)", () => {
  it("the private dev repo runs the scan only; the public repo's release PR runs the suite too", () => {
    const yml = fs.readFileSync(ROOT + "/.github/workflows/release-check.yml", "utf8");
    const job = (name: string) => { const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(yml); return m?.[1] ?? ""; };
    expect(job("suite")).toContain("name: Test suite");
    expect(job("suite")).toContain("if: ${{ !github.event.repository.private }}");
    // the scan is its own workflow, run from main's copy on every PR (T486, D-T486scan)
    // the scan here covers PRs before main holds private-data-scan.yml (T486 round 1); that file is the real one
    expect(job("scan")).toContain("name: Private-data scan");
    expect(job("scan")).not.toContain("if:");
    const scan = fs.readFileSync(ROOT + "/.github/workflows/private-data-scan.yml", "utf8");
    expect(scan).toContain("    name: Private-data scan\n");
    expect(scan).not.toMatch(/^\s+if:/m);
    expect(yml).toMatch(/on:\n  pull_request:\n    branches: \[main\]/);
  });
});

describe("the check-in on a merge PR (T321)", () => {
  it("rings once when its checks pass or fail, and not while they're pending or gh fails", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    put(state + "/prs.json", { "feature/t50-dock": { number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head: "abc", state: "open" } });
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    const checks = (l: object[] | string) => put(dir + "/checks/1.json", l);
    checkin();
    checks([{ name: "Test suite", bucket: "pending" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("");
    checks([{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("new: pr feature/t50-dock: PR #1's checks passed: it merges on the designer's answer\npr feature/t50-dock: PR #1's checks passed (https://github.com/o/n/pull/1): it merges on the designer's answer\nringmaster guide review");
    expect(record()["feature/t50-dock"].checks.state).toBe("pass");
    expect(checkin("--ring")).toBe("");
    checks("broken");
    expect(checkin("--ring")).toBe("");
    checks([{ name: "Test suite", bucket: "fail" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("new: pr feature/t50-dock: PR #1's checks failed: back to its member\npr feature/t50-dock: PR #1's checks failed (Test suite; https://github.com/o/n/pull/1): back to its member\nringmaster guide review");
    // a merged PR isn't asked about
    put(state + "/prs.json", { "feature/t50-dock": { ...record()["feature/t50-dock"], state: "merged" } });
    checks([{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("");
  });

  it("rings again when a new head's checks pass after an earlier head passed (T387: PR #42's review-3 head never rang)", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    const rec = (head: string) => put(state + "/prs.json", { "feature/t50-dock": { ...(fs.existsSync(state + "/prs.json") ? record()["feature/t50-dock"] : {}), number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head, state: "open" } });
    rec("abc");
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    const pass = () => put(dir + "/checks/1.json", [{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    const line = "pr feature/t50-dock: PR #1's checks passed (https://github.com/o/n/pull/1): it merges on the designer's answer";
    checkin();
    pass();
    expect(checkin("--ring")).toContain(line);
    // the member pushes review fixes: a new head, whose checks pass before any check-in sees them pending
    rec("def");
    expect(checkin("--ring")).toContain(line);
    expect(checkin("--ring")).toBe("");
  });

  it("a snapshot from before T387 (no head) doesn't ring an old pass again", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    put(state + "/prs.json", { "feature/t50-dock": { number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head: "abc", state: "open" } });
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    put(dir + "/checks/1.json", [{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    checkin();
    const snap = read(state + "/checkin.json");
    delete snap.pulls["feature/t50-dock"].head;
    put(state + "/checkin.json", snap);
    expect(checkin("--ring")).toBe("");
  });
});
