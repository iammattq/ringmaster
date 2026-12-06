// T321: with a dev repository (config devRemote), `ringmaster merge` merges only a branch whose PR there is open at the
// commit being merged with both required checks passed; then it comments the approval on the PR and pushes main to the
// dev repo, which marks the PR merged. An S merge (D-T104) is gated the same way. These run with the landing queue off
// (T517: the go merges at once); the queue's own describe, at the end, turns it on: the go queues, the runner lands. A local bare repo stands in for GitHub
// (through a url.insteadOf) and a stub `gh` (test/helpers/gh-stub.mjs) for the CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
const BRANCH = "feature/t50-dock";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const head = (ref = BRANCH) => at(repo, "rev-parse", ref);
const scan = (bucket: string) => put(`${dir}/checks/1.json`, [{ name: "Private-data scan", bucket, link: "https://x/scan" }]);
const comments = () => (fs.existsSync(dir + "/comments/1") ? fs.readFileSync(dir + "/comments/1", "utf8") : "");
/** `pr open` on the branch, its background suite waited for. */
async function opened(branch = BRANCH) {
  const r = run("pr", ["open", branch]);
  expect(r.code, r.err).toBe(0);
  for (let i = 0; i < 300; i++) {
    // the record ends before the status is posted: the run's last line says it's all done
    const s = read(state + "/prs.json")[branch]?.suite;
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at [0-9a-f]{10}: |moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error("the suite never ended");
}
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Waits for the landing queue's runner the go started in the background (suite.mjs _land) to end. */
async function runnerDone() {
  for (let i = 0; i < 600; i++) {
    const l = fs.existsSync(state + "/landing.lock") ? read(state + "/landing.lock") : null;
    if (!l?.pid || !alive(l.pid)) return;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error("the landing runner never ended");
}
/** One run of the landing queue's runner, as the check-in starts it (T517). */
const landNow = () => { const r = run("suite", ["_land"]); expect(r.code, r.err).toBe(0); return r; };
const config = (more: object = {}) => put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: false, landing: false, fingerprintIgnore: [], ...more });
async function mainHas(text: string) {
  for (let i = 0; i < 300; i++) { if (at(repo, "log", "--format=%s", "main").includes(text)) return true; await new Promise(res => setTimeout(res, 100)); }
  return false;
}
/** A look for the branch at its head, answered Good. */
function good() {
  put(data("decisions.json"), { decide: [], look: [{ id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: head().slice(0, 10) }], run: [] });
  put(data("decisions-answers.json"), { "L-T50": "Good" });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t321m-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  config();
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", BRANCH);
  commit("dock.txt", "dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
  // the reviewer's pass at the branch's head (T515 round 2: a decide or look merges only a reviewed head)
  put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
});
// a background suite's process can still be writing its log as its record ends: retried
afterEach(async () => { await runnerDone(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }, 70_000);

describe("merge's PR gate (T321)", () => {
  it("refuses a branch with no PR, merging nothing", () => {
    good();
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`guard: ${BRANCH} has no open PR: ringmaster pr open ${BRANCH}`);
    expect(head("main")).toBe(main);
  });

  it("refuses an approved merge while a check is pending, or after one failed, naming it (landing off: nothing waits)", async () => {
    await opened();
    good();
    const main = head("main");
    scan("pending");
    let r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("has checks still to pass: Private-data scan");
    expect(held()).toEqual([]);
    scan("fail");
    r = run("merge", [BRANCH, "L-T50"]);
    expect(r.err).toContain("failed Private-data scan");
    expect(head("main")).toBe(main);
    expect(comments()).toBe("");
  });

  it("refuses a PR at another head than the one being merged", async () => {
    await opened();
    scan("pass");
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock 2\n", "T50 review 1: the rim");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    good();
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.err).toMatch(/PR #1 is at [0-9a-f]{10}, not the [0-9a-f]{10} being merged: ringmaster pr open/);
  });

  it("refuses when GitHub's PR head moved past the one recorded here (a push there this record never saw)", async () => {
    await opened();
    scan("pass");
    good();
    const w = dir + "/other";
    execFileSync("git", ["clone", "-q", "--branch", BRANCH, bare, w], { stdio: "ignore" });
    put(w + "/y.txt", "y\n"); at(w, "add", "y.txt"); at(w, "commit", "-qm", "elsewhere"); at(w, "push", "-q", "origin", BRANCH);
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/PR #1 is at [0-9a-f]{10} on GitHub, not the [0-9a-f]{10} being merged/);
    expect(head("main")).toBe(main);
  });

  it("on green merges, comments the approval, pushes main to the dev repo and records the PR merged", async () => {
    await opened();
    scan("pass");
    good();
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: feature/t50-dock merged into main at");
    expect(r.out).toContain("pr: main pushed to dev: #1 merged");
    expect(comments()).toContain(`[comment]\nApproved by the designer on the board (L-T50: "Good")`);
    expect(at(bare, "rev-parse", "main")).toBe(head("main"));
    expect(at(repo, "merge-base", "--is-ancestor", head(), "main")).toBe("");
    expect(read(state + "/prs.json")[BRANCH]).toMatchObject({ state: "merged", checks: { state: "pass" } });
    const ev = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "pr");
    expect(ev.map(e => e.action)).toEqual(["opened", "merged"]);
  });

  it("an S merge (on the PM's review) is gated the same, and comments the review as its approval", async () => {
    put(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S" }]);
    at(repo, "checkout", "-qb", "fix/t80");
    commit("a.txt", "a\n", "T80: columns snap");
    at(repo, "checkout", "-q", "main");
    expect(run("reviewed", ["fix/t80", head("fix/t80").slice(0, 10)], { RINGMASTER_PM: "1" }).code).toBe(0);
    let r = run("merge", ["fix/t80", "--fix", "--area", "harness"]);
    expect(r.err).toContain("guard: fix/t80 has no open PR");
    await opened("fix/t80");
    scan("pass");
    r = run("merge", ["fix/t80", "--fix", "--area", "harness"]);
    expect(r.code, r.err).toBe(0);
    expect(comments()).toContain("[comment]\nMerged on the PM's review (D-T104");
    expect(at(bare, "rev-parse", "main")).toBe(head("main"));
  });

  it("a main the dev repo refuses is said, and the merge stands", async () => {
    await opened();
    scan("pass");
    good();
    // the dev repo's main moved on by itself: a plain push of main is refused
    const w = dir + "/other";
    execFileSync("git", ["clone", "-q", bare, w], { stdio: "ignore" });
    put(w + "/x.txt", "x\n"); at(w, "add", "x.txt"); at(w, "commit", "-qm", "elsewhere"); at(w, "push", "-q", "origin", "main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/pr: main not pushed to dev: .*push it by hand \(git push dev main\) to close #1/);
    expect(at(repo, "merge-base", "--is-ancestor", head(), "main")).toBe("");
  });
});

describe("a decide or look merges only the reviewed head (T515 round 2)", () => {
  it("a look answered Good with no reviewer pass at the head is refused, merging nothing", async () => {
    await opened();
    scan("pass");
    good();
    fs.rmSync(state + "/reviewed.json");
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${BRANCH} has no reviewer pass at its head`);
    expect(head("main")).toBe(main);
    // a review recorded at an older commit doesn't stand for the head either
    put(state + "/reviewed.json", { [BRANCH]: { head: head("main"), at: new Date().toISOString() } });
    expect(run("merge", [BRANCH, "L-T50"]).err).toContain("the review recorded is at");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
  });
});

describe("the landing queue: the go queues, the runner lands (T517)", () => {
  beforeEach(() => config({ landing: true }));

  it("Good queues the card, merging nothing now; the runner tests it with main and lands it: the PR shows merged", { timeout: 60_000 }, async () => {
    await opened();
    scan("pass");
    good();
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`${BRANCH} joins the landing queue (1 waiting)`);
    expect(r.out).not.toContain("merged into main");
    await runnerDone();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(head("main")).not.toBe(main);
    // main holds the PR's head itself (merged, never rebased), and the dev repo has main: GitHub shows the PR merged
    expect(at(repo, "merge-base", "--is-ancestor", head(), "main")).toBe("");
    expect(at(repo, "rev-parse", "main^2")).toBe(head());
    expect(at(bare, "rev-parse", "main")).toBe(head("main"));
    expect(read(state + "/prs.json")[BRANCH]).toMatchObject({ state: "merged" });
    expect(comments()).toContain(`Approved by the designer on the board (L-T50: "Good")`);
    expect(held()).toEqual([]);
    expect(read(state + "/landing.json").last).toMatchObject({ landed: ["T50"] });
  });

  it("a card whose PR's checks still run waits in the queue; it lands once they pass", { timeout: 60_000 }, async () => {
    await opened();
    good();
    scan("pending");
    const main = head("main");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: BRANCH, id: "L-T50" }]);
    expect(head("main")).toBe(main);
    scan("pass");
    landNow();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(held()).toEqual([]);
  });

  it("a failed check sends the card back once, the go standing; the fix, reviewed, lands on the same Good", { timeout: 60_000 }, async () => {
    await opened();
    good();
    scan("pending");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    scan("fail");
    landNow();
    expect(held()[0].back).toMatchObject({ why: expect.stringContaining("failed Private-data scan"), head: head() });
    const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : ""); // no machine's projects: the state's bell
    expect(bell()).toContain("stands, but T50 (L-T50) didn't land");
    // nothing moves while the branch hasn't: not rung again
    const rung = bell().split("didn't land").length;
    landNow();
    expect(bell().split("didn't land").length).toBe(rung);
    const main = head("main");
    // the fix (built on the approved head), its PR's checks passing before the reviewer's pass: still waiting
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock fixed\n", "T50 review 1: the scan");
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    landNow();
    expect(head("main")).toBe(main);
    expect(held()).toMatchObject([{ branch: BRANCH, id: "L-T50" }]);
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    const r = landNow();
    expect(await mainHas("Merge t50-dock"), `${r.out}\n${r.err}`).toBe(true);
    expect(at(repo, "log", "--format=%s", "main")).toContain("T50 review 1: the scan");
    expect(held()).toEqual([]);
  });

  it("a fix that rewrote the approved head (not built on it) leaves the queue and rings: new code, a new ask", { timeout: 60_000 }, async () => {
    await opened();
    good();
    scan("pending");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    scan("fail");
    landNow();
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "commit", "-q", "--amend", "-m", "T50: rewritten");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    await opened();
    scan("pass");
    const main = head("main");
    const r = landNow();
    expect(r.out).toContain("left the queue");
    expect(r.out).toContain("has moved since its head was recorded");
    expect(held()).toEqual([]);
    expect(head("main")).toBe(main);
  });

  it("ringmaster land --direct is the designer's: refused from the PM's session; from the designer's it merges at once", { timeout: 60_000 }, async () => {
    await opened();
    scan("pending");
    good();
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    const pm = run("merge", ["_direct", "T50", "--direct"], { RINGMASTER_PM: "1" });
    expect(pm.code).not.toBe(0);
    expect(pm.err).toMatch(/designer/);
    scan("pass");
    const r = run("merge", ["_direct", "T50", "--direct"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: feature/t50-dock merged into main at");
    expect(held()).toEqual([]);
  });

  it("the runner's own steps can't land untested code: _ff and --landed refused from the PM, an untested fingerprint, a sha not merging the approved commit (T517 r1)", { timeout: 60_000 }, async () => {
    await opened();
    scan("pending");
    good();
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    scan("pass");
    const main = head("main");
    // _ff: never the PM's; an untested fingerprint is refused from anyone
    const pmFf = run("merge", ["_ff", "f".repeat(64), BRANCH], { RINGMASTER_PM: "1" });
    expect(pmFf.code).not.toBe(0);
    expect(pmFf.err).toMatch(/_ff is the landing queue's runner's alone .* the PM's session/);
    const ff = run("merge", ["_ff", "f".repeat(64), BRANCH]);
    expect(ff.code).not.toBe(0);
    expect(ff.err).toMatch(/hasn't passed the whole suite/);
    // --landed: never the PM's; a sha not on main, or on main but not merging the approved commit, finishes nothing
    const pmLanded = run("merge", [BRANCH, "L-T50", "--landed", main.slice(0, 10)], { RINGMASTER_PM: "1" });
    expect(pmLanded.code).not.toBe(0);
    expect(pmLanded.err).toMatch(/--landed is the landing queue's runner's alone/);
    const offMain = run("merge", [BRANCH, "L-T50", "--landed", head().slice(0, 10)]);
    expect(offMain.code).not.toBe(0);
    expect(offMain.err).toMatch(/isn't on main/);
    const notIt = run("merge", [BRANCH, "L-T50", "--landed", main.slice(0, 10)]);
    expect(notIt.code).not.toBe(0);
    expect(notIt.err).toMatch(/doesn't merge feature\/t50-dock's approved commit/);
    expect(head("main")).toBe(main);
    expect(held()).toMatchObject([{ branch: BRANCH, id: "L-T50" }]);
    expect(read(state + "/prs.json")[BRANCH].state).not.toBe("merged");
    expect(comments()).not.toContain("Approved by the designer");
    // the runner itself still lands it
    landNow();
    expect(await mainHas("Merge t50-dock")).toBe(true);
  });
});

describe("approved work is never rewritten: a merge of main keeps the Good and the review (T519)", () => {
  /** The branch also changes app.txt, reviewed and approved at that head; then main changes app.txt too. */
  function conflicting() {
    at(repo, "checkout", "-q", BRANCH);
    commit("app.txt", "dock's app\n", "T50 step 2: the app");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    good();
    commit("app.txt", "main's app\n", "T51: lands first");
    at(repo, "push", "-q", "dev", "main");
  }
  /** The member merges main in, fixing the conflict in app.txt; `extra` files are changed inside the merge too. */
  function mergeMainIn(extra: Record<string, string> = {}) {
    at(repo, "checkout", "-q", BRANCH);
    try { at(repo, "merge", "-q", "main"); } catch { /* the conflict */ }
    put(path.join(repo, "app.txt"), "dock's app and main's\n");
    for (const [f, v] of Object.entries(extra)) put(path.join(repo, f), v);
    at(repo, "add", "app.txt", ...Object.keys(extra));
    at(repo, "commit", "-q", "--no-edit");
    at(repo, "checkout", "-q", "main");
  }

  it("a card only behind main merges on its old Good, nothing new asked", async () => {
    await opened();
    good();
    commit("other.txt", "another card\n", "T51: lands first");
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("is at its recorded head");
  });

  it("a conflict fixed by merging main in: the Good and the reviewer's pass stand, the fix named for the reviewer", async () => {
    conflicting();
    const approved = head();
    mergeMainIn();
    const merged = head();
    expect(at(repo, "merge-base", "--is-ancestor", approved, merged)).toBe("");
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`guard: ${BRANCH} merged main in on its recorded head ${approved.slice(0, 10)} (${merged.slice(0, 10)}), its fix touching only files that conflicted (app.txt): the answer stands; the reviewer reads the fix only (git show --remerge-diff ${merged.slice(0, 10)})`);
    expect(r.out).toContain("is at its recorded head with main merged in,");
    expect(at(repo, "show", "main:app.txt")).toBe("dock's app and main's");
  });

  it("a merge of main that changes a file beyond the conflict is new work: refused, saying why", async () => {
    conflicting();
    mergeMainIn({ "dock.txt": "slipped in\n" });
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("has moved since its head was recorded");
    expect(r.err).toMatch(/not only by merging main in \([0-9a-f]{10}'s fix changes dock\.txt, which didn't conflict\)/);
  });

  it("queued while its checks run, then main merged in: reviewed at the merge head and pushed, it lands by itself on the same Good (T517)", { timeout: 60_000 }, async () => {
    config({ landing: true });
    conflicting();
    await opened();
    scan("pending");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: BRANCH, id: "L-T50" }]);
    mergeMainIn();
    // the PM reads the fix (remerge-diff), records the merge head and pushes it
    const rec = run("reviewed", [BRANCH, head().slice(0, 10)], { RINGMASTER_PM: "1" });
    expect(rec.code, rec.err).toBe(0);
    expect(read(state + "/reviewed.json")[BRANCH].head).toBe(head());
    await opened();
    scan("pass");
    const r = landNow();
    expect(await mainHas("Merge t50-dock"), `${r.out}\n${r.err}`).toBe(true);
    expect(at(repo, "show", "main:app.txt")).toBe("dock's app and main's");
  });

  it("a conflict fixed by a rebase (the approved commits rewritten) is refused: new code, a new ask", async () => {
    conflicting();
    at(repo, "checkout", "-q", BRANCH);
    try { at(repo, "rebase", "-q", "main"); } catch { /* the conflict */ }
    put(path.join(repo, "app.txt"), "dock's app and main's\n");
    at(repo, "add", "app.txt");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.editor=true", "rebase", "--continue"], { stdio: "pipe" });
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("has moved since its head was recorded");
    expect(r.err).toContain("rewritten: a rebase or an amend");
  });

  /** A `git` first on PATH that runs the real one, except: "fast" fails `git show --remerge-diff`; "slow" makes
   *  `merge-tree --write-tree` exit 129 (git before 2.38), forcing the throwaway-worktree redo, and fails that worktree's
   *  add. Either way git can't redo the merge. */
  function gitStub(mode: "fast" | "slow") {
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const bin = `${dir}/gitstub-${mode}`;
    put(`${bin}/git`, mode === "fast"
      ? `#!/bin/sh\nfor a in "$@"; do [ "$a" = --remerge-diff ] && { echo "stub: no remerge-diff" >&2; exit 128; }; done\nexec '${real}' "$@"\n`
      : `#!/bin/sh\ncase " $* " in *" merge-tree --write-tree "*) exit 129;; *" worktree add "*ringmaster-remerge-*) echo "stub: no worktree" >&2; exit 128;; esac\nexec '${real}' "$@"\n`);
    fs.chmodSync(`${bin}/git`, 0o755);
    return { PATH: `${bin}:${process.env.PATH}` };
  }
  // git 2.38+ redoes the merge in place (merge-tree --write-tree, show --remerge-diff); the PC's 2.34 takes the slow path
  const fastPath = spawnSync("git", ["-C", ROOT, "merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", "HEAD"]).status === 0;

  it.skipIf(!fastPath)("a merge of main git can't redo is refused, never taken as no hand-made change: the fast path, show --remerge-diff failing", async () => {
    conflicting();
    mergeMainIn();
    await opened();
    scan("pass");
    const merged = head();
    const r = run("merge", [BRANCH, "L-T50"], gitStub("fast"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("has moved since its head was recorded");
    expect(r.err).toContain(`not only by merging main in (git couldn't redo ${merged.slice(0, 10)})`);
    expect(at(repo, "show", "main:app.txt")).toBe("main's app");
  });

  it("a merge of main git can't redo is refused: the slow path (git before 2.38), its worktree failing", async () => {
    conflicting();
    mergeMainIn();
    await opened();
    scan("pass");
    const merged = head();
    const r = run("merge", [BRANCH, "L-T50"], gitStub("slow"));
    expect(r.code).toBe(1);
    expect(r.err).toContain(`not only by merging main in (git couldn't redo ${merged.slice(0, 10)})`);
  });

  /** main moves (no clash) and a side branch grows off main's old head: neither is under the approved head, nor main
   *  under the side branch (so a merge of both stays an octopus). */
  function sideBranch() {
    good();
    at(repo, "checkout", "-qb", "feature/t52-side");
    commit("side.txt", "side\n", "T52: a side card");
    at(repo, "checkout", "-q", "main");
    commit("other.txt", "another card\n", "T51: lands first");
    at(repo, "push", "-q", "dev", "main");
  }

  it("merging another card's branch in (not main) is new work: refused, naming the commit that isn't in main", async () => {
    sideBranch();
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "merge", "-q", "--no-edit", "feature/t52-side");
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("has moved since its head was recorded");
    expect(r.err).toContain(`merges ${head("feature/t52-side").slice(0, 10)}, which isn't in main`);
    expect(at(repo, "log", "--format=%s", "main")).not.toContain("T50");
  });

  it("an octopus merge (main and another branch at once) is new work: refused", async () => {
    sideBranch();
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "merge", "-q", "--no-edit", "main", "feature/t52-side");
    const octopus = head();
    expect(at(repo, "rev-list", "--parents", "-n1", octopus).split(" ")).toHaveLength(4);
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${octopus.slice(0, 10)} (`);
    expect(r.err).toContain("isn't a merge of main");
  });

  it("an S branch that merged main in: refused as moved since its review, until ringmaster reviewed records the merge head", async () => {
    put(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S" }]);
    at(repo, "checkout", "-qb", "fix/t80");
    commit("app.txt", "t80's app\n", "T80: columns snap");
    at(repo, "checkout", "-q", "main");
    expect(run("reviewed", ["fix/t80", head("fix/t80").slice(0, 10)], { RINGMASTER_PM: "1" }).code).toBe(0);
    const approved = head("fix/t80");
    commit("app.txt", "main's app\n", "T51: lands first");
    at(repo, "push", "-q", "dev", "main");
    at(repo, "checkout", "-q", "fix/t80");
    try { at(repo, "merge", "-q", "main"); } catch { /* the conflict */ }
    put(path.join(repo, "app.txt"), "t80's app and main's\n");
    at(repo, "add", "app.txt");
    at(repo, "commit", "-q", "--no-edit");
    at(repo, "checkout", "-q", "main");
    const merged = head("fix/t80");
    await opened("fix/t80");
    scan("pass");
    let r = run("merge", ["fix/t80", "--fix", "--area", "harness"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`guard: fix/t80 has moved since its review (${approved.slice(0, 10)} → ${merged.slice(0, 10)}`);
    const rec = run("reviewed", ["fix/t80", merged.slice(0, 10)], { RINGMASTER_PM: "1" });
    expect(rec.code, rec.err).toBe(0);
    r = run("merge", ["fix/t80", "--fix", "--area", "harness"]);
    expect(r.code, r.err).toBe(0);
    expect(at(repo, "show", "main:app.txt")).toBe("t80's app and main's");
  });

  it("a commit after the merge of main is new work: refused", async () => {
    conflicting();
    mergeMainIn();
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock 2\n", "T50: more");
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("(T50: more) isn't a merge of main");
  });
});
