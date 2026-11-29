// T321: with a dev repository (config devRemote), `ringmaster merge` merges only a branch whose PR there is open at the
// commit being merged with both required checks passed; then it comments the approval on the PR and pushes main to the
// dev repo, which marks the PR merged. An S merge (D-T104) is gated the same way. A local bare repo stands in for GitHub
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
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at|moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error("the suite never ended");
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
  put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", BRANCH);
  commit("dock.txt", "dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
});
// a background suite's process can still be writing its log as its record ends: retried
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("merge's PR gate (T321)", () => {
  it("refuses a branch with no PR, merging nothing", () => {
    good();
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`guard: ${BRANCH} has no open PR: ringmaster pr open ${BRANCH}`);
    expect(head("main")).toBe(main);
  });

  it("refuses while a check is pending or after one failed, naming it", async () => {
    await opened();
    good();
    const main = head("main");
    scan("pending");
    let r = run("merge", [BRANCH, "L-T50"]);
    expect(r.err).toContain("has checks still to pass: Private-data scan");
    fs.rmSync(`${dir}/checks/1.json`);
    r = run("merge", [BRANCH, "L-T50"]);
    expect(r.err).toContain("has checks still to pass: Private-data scan");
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
