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
// RINGMASTER_PR_NO_WATCH: `pr open`'s background run doesn't watch the PR's checks here (T545). Left on, it reads a
// scan("pass") written after opened() returned and starts the landing runner itself, so a test's own landNow() finds
// one going and says only that; the watcher has its own tests (test/pr-checks-watch.test.ts).
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_PR_NO_WATCH: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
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
const log = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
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

describe("local PR checks (T709)", () => {
  const name = "Private-data scan";
  const statuses = () => read(`${dir}/statuses/${head()}.json`);
  const posts = () => fs.readFileSync(dir + "/gh.log", "utf8").split("\n").filter(l => l.includes("context=" + name));
  function enableScan() {
    fs.mkdirSync(dir + "/h");
    fs.symlinkSync(ROOT, dir + "/h/current");
    config({ localChecks: [{ name }] });
    // The shared stub hides same-name runs. Expose the workflow alongside statuses,
    // and serve the combined commit status endpoint from the stub's actual posts.
    fs.renameSync(gh, gh + "-base");
    put(gh, `#!/bin/sh
case "$*" in
  "api --paginate --slurp repos/o/proj-dev/commits/"*"/status?per_page=100")
    sha=\${4%/status*}
    sha=\${sha##*/}
    printf '[{"statuses":'
    cat "${dir}/statuses/$sha.json" || exit 1
    echo '}]'
    exit 0 ;;
  "pr checks "*)
    if [ -f "${dir}/duplicate" ]; then
      "${gh}-base" "$@" | "${process.execPath}" -e 'const rows = JSON.parse(require("fs").readFileSync(0)); console.log(JSON.stringify([...rows, ...require("${dir}/checks/1.json")]))'
      exit 1
    fi ;;
esac
exec "${gh}-base" "$@"
`);
    fs.chmodSync(gh, 0o755);
  }

  it("leaves the scan to GitHub without localChecks", async () => {
    await opened();
    expect(statuses().map((s: any) => s.context)).toEqual(["Test suite"]);
    expect(posts()).toEqual([]);
  });

  it("warns about a failed workflow but accepts the installed scan and reuses its pass", async () => {
    enableScan();
    scan("fail");
    const r = run("pr", ["open", BRANCH]);
    expect(r.out).toContain('GitHub also failed "Private-data scan"');
    put(dir + "/duplicate", "yes");
    await opened();
    expect(posts()).toEqual([expect.stringContaining("state=pending"), expect.stringContaining("state=success")]);
    good();
    const m = run("merge", [BRANCH, "L-T50"]);
    expect(m.code, m.err).toBe(0);
    expect(head("main")).toBe(at(bare, "rev-parse", "main"));
  });

  it("ignores the branch scanner, masks a hit and retries a failed scan at the same head", async () => {
    enableScan();
    await opened(); // a first PR is scanned before it opens (T980), so the hit comes in a later push
    at(repo, "checkout", "-q", BRANCH);
    commit("core/release-scan.mjs", "process.exit(0)\n", "replace scanner");
    const value = ["k3y", "New9", "Value7"].join("");
    commit("new.env", "API_KEY=" + value + "\n", "bad config");
    at(repo, "checkout", "-q", "main");
    await opened();
    expect(statuses()).toContainEqual(expect.objectContaining({ context: name, state: "failure", description: expect.stringContaining("new.env:1") }));
    expect(posts().join(" ")).not.toContain(value);
    good();
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    expect(run("merge", [BRANCH, "L-T50"]).err).toContain("failed Private-data scan");
    await opened();
    expect(posts().filter(l => l.includes("state=failure"))).toHaveLength(2);
  });

  it("still fails when the installed scanner cannot run", async () => {
    enableScan();
    fs.unlinkSync(dir + "/h/current");
    await opened();
    expect(statuses()).toContainEqual(expect.objectContaining({ context: name, state: "failure", description: expect.stringContaining("could not run") }));
  });

  it("keeps an unrun PC check pending and posts the retry result at the PR commit", async () => {
    enableScan();
    await opened();
    const replay = { name: "Cross-browser replay", where: "pc", run: "pnpm vitest run test/browsers.test.ts" };
    config({ localChecks: [{ name }, replay] });
    good();
    expect(run("merge", [BRANCH, "L-T50"]).err).toContain("checks still to pass: Cross-browser replay");
    // Stand in for heavy's CLI, including its result file. All other Node calls run normally.
    put(dir + "/bin/node", `#!/bin/sh
if [ "$1" = "${CORE}/heavy.mjs" ]; then
  echo "$HEAVY_COMMIT $*" > "${dir}/heavy"
  mkdir -p "$(dirname "$HEAVY_RESULT")"
  if [ ! -f "${dir}/online" ]; then
    echo '{"ran":false,"why":"PC off"}' > "$HEAVY_RESULT"
    exit 75
  fi
  echo '{"ran":true,"code":0,"machine":"pc"}' > "$HEAVY_RESULT"
  exit 0
fi
exec "${process.execPath}" "$@"
`);
    fs.chmodSync(dir + "/bin/node", 0o755);
    const retry = () => run("pr", ["open", BRANCH], { PATH: dir + "/bin:" + process.env.PATH });
    expect(retry().code).toBe(0);
    await expect.poll(() => read(state + "/prs.json")[BRANCH].local[replay.name].state, { timeout: 10000 }).toBe("unrun");
    expect(statuses()).toContainEqual(expect.objectContaining({ context: replay.name, state: "pending", description: expect.stringContaining("rerun ringmaster pr open") }));
    expect(run("merge", [BRANCH, "L-T50"]).err).toContain("checks still to pass: Cross-browser replay");
    put(dir + "/online", "yes");
    const r = retry();
    expect(r.code, r.err).toBe(0);
    await expect.poll(() => read(state + "/prs.json")[BRANCH].local[replay.name].state, { timeout: 10000 }).toBe("green");
    const args = fs.readFileSync(dir + "/heavy", "utf8");
    expect(args).toContain(head() + " ");
    expect(args).toContain("--kind suite --on pc sh -c " + replay.run);
    expect(statuses()).toContainEqual(expect.objectContaining({ context: replay.name, state: "success" }));
  });
});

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
    expect(r.out).toContain(`queue: don't clear L-T50 with ringmaster answer: the landing clears it when ${BRANCH} lands`);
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
    // the queue's own log (T531): the round's line, its card from the go, the whole run timed and green
    const [round] = log().filter(l => l.kind === "round");
    expect(round).toMatchObject({ outcome: "landed", cards: [{ code: "T50", branch: BRANCH, queuedAt: expect.any(String) }], runs: [{ step: "whole suite", verdict: "green", secs: expect.any(Number) }] });
    expect(log().filter(l => l.kind === "wait").map(l => l.on)).toEqual(["laptop", "landed"]); // the queue's suite runs on the laptop here (T582)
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
    // what it waited on, from merge's own guard words (T531): its checks, its member, its reviewer, a round (on the laptop
    // here, T582); then landed
    expect(log().filter(l => l.kind === "wait").map(l => l.on)).toEqual(["checks", "member", "reviewer", "laptop", "landed"]);
    // a "nothing ready" round the same as the last (waiting on its member twice) is logged once (T595)
    expect(log().filter(l => l.kind === "round").map(l => l.outcome)).toEqual(["nothing ready", "nothing ready", "nothing ready", "landed"]);
    expect(log().filter(l => l.kind === "round" && l.outcome === "nothing ready").map(l => l.why)).toEqual(["T50 on checks", "T50 on member", "T50 on reviewer"]);
  });

  it("a runner that died mid-round is noticed by the next one: logged, an incident, and the queue lands (T531)", { timeout: 60_000 }, async () => {
    await opened();
    good();
    scan("pending");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    // a runner killed mid-run: landing.json still says running, its lock names a dead process
    put(state + "/landing.json", { state: "running", cards: ["T50"], at: new Date().toISOString(), step: "whole suite", cap: 8 });
    put(state + "/landing.lock", { pid: 999999 });
    scan("pass");
    landNow();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(log().filter(l => l.kind === "round").map(l => l.outcome)).toEqual(["nothing ready", "runner died", "landed"]);
    expect(fs.readFileSync(data("metrics/events.jsonl"), "utf8")).toContain("the landing runner died mid-round (whole suite on T50");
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

  it("green, but the main checkout has an uncommitted tracked file: the real fast-forward refuses it as a guard (exit 1, not 3), rung once; clean, it lands with no new run (T582)", { timeout: 60_000 }, async () => {
    await opened();
    scan("pending");
    good();
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    scan("pass");
    const main = head("main");
    put(repo + "/app.txt", "edited by hand\n"); // tracked, not in the card's diff
    const why = "guard: the main checkout has uncommitted changes to tracked files: app.txt";
    const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
    landNow();
    expect(head("main")).toBe(main);
    const rung = bell().filter(b => b.text.includes("tested green but didn't land"));
    expect(rung).toHaveLength(1);
    expect(rung[0].text).toContain(`guard: the main checkout (${repo}) has uncommitted changes to tracked files: app.txt. Clean or commit the files it names; `);
    expect(held()).toMatchObject([{ branch: BRANCH, waiting: { on: "checkout", rung: true } }]);
    // the exit code the runner read: _ff itself, on the fingerprint that passed, refuses with the guard's 1 (an Again is 3)
    const [fp] = read(state + "/landing-passed.json").at(-1).split(" ");
    const ff = run("merge", ["_ff", fp, BRANCH]);
    expect(ff.code).toBe(1);
    expect(ff.err).toContain(`ringmaster merge stopped at ${why}`);
    // the check-in retries: no second ring, no second round line, no new run
    landNow();
    expect(bell().filter(b => b.text.includes("tested green but didn't land"))).toHaveLength(1);
    expect(log().filter(l => l.kind === "round" && l.outcome === "tested green but not landed")).toHaveLength(1);
    at(repo, "checkout", "--", "app.txt");
    landNow();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    const rounds = log().filter(l => l.kind === "round");
    expect(rounds.at(-1)).toMatchObject({ outcome: "already passed", runs: [] });
    expect(rounds.flatMap(l => l.runs)).toHaveLength(1);
  });

  it("a member's session is refused the runner's own steps too: _ff and --landed, before anything is read or moved (T526)", () => {
    good();
    const main = head("main");
    for (const who of [{ RINGMASTER_SLOT: "eng1" }, { RINGMASTER_AGY_NAME: "agy1" }]) {
      const ff = run("merge", ["_ff", "f".repeat(64), BRANCH], who);
      expect(ff.code).not.toBe(0);
      expect(ff.err).toMatch(/_ff is the landing queue's runner's alone .* refused from a member's session; nothing landed/);
      const landedIt = run("merge", [BRANCH, "L-T50", "--landed", main.slice(0, 10)], who);
      expect(landedIt.code).not.toBe(0);
      expect(landedIt.err).toMatch(/--landed is the landing queue's runner's alone .* refused from a member's session\. Nothing was merged/);
    }
    expect(head("main")).toBe(main);
    // the designer's answer is still there to merge on: nothing was answered or cleared
    expect(read(data("decisions-answers.json"))).toEqual({ "L-T50": "Good" });
  });

  it("a queued card whose branch gets a commit after its reviewed head doesn't land unreviewed: it leaves the queue and rings (T526); once the reviewer passes it, the same Good queues it again (T548)", { timeout: 60_000 }, async () => {
    await opened();
    good();
    scan("pending");
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: BRANCH, id: "L-T50" }]);
    const main = head("main"), approved = head();
    // a commit the designer never saw, built on the approved head; its PR's checks pass at the new head
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock, and more\n", "T50: slipped in after the Good");
    at(repo, "checkout", "-q", "main");
    await opened();
    scan("pass");
    const r = landNow();
    expect(r.out).toContain("left the queue");
    expect(r.out).toContain(`has moved since its head was recorded (${approved.slice(0, 10)}`);
    expect(r.out).toContain("T50: slipped in after the Good");
    expect(held()).toEqual([]);
    expect(head("main")).toBe(main);
    expect(fs.readFileSync(state + "/bell.jsonl", "utf8")).toContain("left the landing queue: its merge's guard refuses it now");
    // the refusal asks for the reviewer's pass, not a new look (T548, D-T548what)
    expect(r.out).toContain(`ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
    expect(r.out).not.toContain("re-post the decide or look");
    // unreviewed, the go still queues nothing
    const unreviewed = run("merge", [BRANCH, "L-T50"]);
    expect(unreviewed.code).toBe(1);
    expect(held()).toEqual([]);
    expect(head("main")).toBe(main);
    // the reviewer's pass at the new head: the fix builds on the approved head, so the same Good queues it and it lands
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    const again = run("merge", [BRANCH, "L-T50"]);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("the answer stands (no new ask)");
    expect(again.out).toContain(`${BRANCH} joins the landing queue`);
    await runnerDone();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(at(repo, "log", "--format=%s", "main")).toContain("slipped in");
  });
});

describe("the version gate: a card planned after an untagged version waits for its release (T658)", () => {
  // v0.1.0 planned with another card, still untagged; T50 planned in v0.2.0
  const plan = () => put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "planned" }, { version: "v0.2.0", items: ["T50"], status: "planned" }]);

  it("Good queues it, saying what it waits for; the runner leaves it; release tagged starts the queue and it lands, no new answer", { timeout: 90_000 }, async () => {
    config({ landing: true });
    plan();
    await opened();
    scan("pass");
    good();
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`${BRANCH} joins the landing queue (1 waiting) and waits for v0.1.0 to be released: it lands by itself once ringmaster release tagged v0.1.0 has run`);
    await runnerDone();
    expect(head("main")).toBe(main);
    expect(held()).toMatchObject([{ branch: BRANCH, waiting: { on: "release", versions: ["v0.1.0"] } }]);
    const { landingLine } = await import("../core/landing-line.mjs");
    expect(landingLine(read(state + "/landing.json"), held())).toBe("Landing: T50 waits for v0.1.0 to be released");
    // the queue's round with nothing else: it waits, and the round says why
    expect(log().filter(l => l.kind === "round").at(-1)).toMatchObject({ outcome: "nothing ready", why: "T50 waits for v0.1.0 to be released" });
    // the tag (a stand-in for the designer's release), then release tagged: the queue goes again and T50 lands
    at(repo, "tag", "v0.1.0", "main");
    const t = run("release", ["tagged", "v0.1.0"]);
    expect(t.code, t.err).toBe(0);
    expect(t.out).toContain("landing: the queue starts again");
    await runnerDone();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(held()).toEqual([]);
  });

  it("with landing off, the merge is refused with what it waits for, nothing merged; the designer's --direct lands it", { timeout: 60_000 }, async () => {
    plan();
    await opened();
    scan("pass");
    good();
    const main = head("main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`guard: ${BRANCH} waits for v0.1.0 to be released: merge again after ringmaster release tagged v0.1.0. Nothing was merged`);
    expect(head("main")).toBe(main);
    expect(held()).toEqual([]);
    // landing off: no queue entry for `land` to find; the designer's --direct on the merge itself
    const d = run("merge", [BRANCH, "L-T50", "--direct"]);
    expect(d.code, d.err).toBe(0);
    expect(d.out).toContain("merge: feature/t50-dock merged into main at");
  });

  // T884: one project's T870, its Good on a look whose branch has no card number
  const LINK = "fix/extractor-link";
  async function linked(id: string) {
    at(repo, "checkout", "-qb", LINK, "main");
    commit("link.txt", "link\n", "the link stops at buildings");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [LINK]: { head: head(LINK), at: new Date().toISOString() } });
    await opened(LINK);
    scan("pass");
    put(data("decisions.json"), { decide: [], look: [{ id, title: "The link stops at buildings", what: "open it", kind: "feature", branch: LINK, verifiedAt: head(LINK).slice(0, 10) }], run: [] });
    put(data("decisions-answers.json"), { [id]: "Good" });
  }

  it("a branch with no card number is held by its look's (T884): queued with its code, waiting for v0.1.0; landing off, refused", { timeout: 90_000 }, async () => {
    plan();
    await linked("L-T50");
    const main = head("main");
    const off = run("merge", [LINK, "L-T50"]);
    expect(off.code).not.toBe(0);
    expect(off.err).toContain(`guard: ${LINK} waits for v0.1.0 to be released`);
    config({ landing: true });
    const r = run("merge", [LINK, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`${LINK} joins the landing queue (1 waiting) and waits for v0.1.0 to be released`);
    expect(r.out).not.toContain("no card number");
    await runnerDone();
    expect(head("main")).toBe(main);
    expect(held()).toMatchObject([{ branch: LINK, codes: ["T50"], waiting: { on: "release", versions: ["v0.1.0"] } }]);
  });

  it("a merge decide with no card number is held by its paired look's (T884)", { timeout: 60_000 }, async () => {
    plan();
    await linked("L-T50");
    const [look] = read(data("decisions.json")).look;
    put(data("decisions.json"), { decide: [{ id: "D-linkfix", title: "Merge the link fix?", q: "Merge it?", options: ["Merge"], rec: "Merge", kind: "feature", branch: LINK, verifiedAt: look.verifiedAt }], look: [{ ...look, for: "D-linkfix" }], run: [] });
    put(data("decisions-answers.json"), { "D-linkfix": "Merge", "L-T50": "Good" });
    const off = run("merge", [LINK, "D-linkfix"]);
    expect(off.code).not.toBe(0);
    expect(off.err).toContain(`guard: ${LINK} waits for v0.1.0 to be released`);
    // queued, its entry keeps the look's name for the later rounds
    config({ landing: true });
    const r = run("merge", [LINK, "D-linkfix"]);
    expect(r.code, r.err).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: LINK, codes: ["T50"], names: ["L-T50"], waiting: { on: "release", versions: ["v0.1.0"] } }]);
  });

  it("a merge with no card number at all says so, and still queues (T884)", { timeout: 60_000 }, async () => {
    config({ landing: true });
    plan();
    await linked("L-link");
    const r = run("merge", [LINK, "L-link"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`queue: warning: ${LINK} (L-link) has no card number`);
    expect(r.out).toContain(`${LINK} joins the landing queue (1 waiting)`);
    await runnerDone();
  });

  it("a number only in its look's id: the warning says to unplan it, the done line leaving it out (T884)", { timeout: 60_000 }, async () => {
    config({ landing: true });
    plan();
    await linked("L-T77");
    const r = run("merge", [LINK, "L-T77"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("run ringmaster release plan <that version> T77, then ringmaster release unplan <that version> T77 once it lands");
    await runnerDone();
  });

  it("a look with no title: its done line carries the number its words give, so nothing is left to unplan (T884)", { timeout: 60_000 }, async () => {
    plan();
    await linked("L-link");
    const q = read(data("decisions.json"));
    put(data("decisions.json"), { ...q, look: q.look.map(({ title, ...l }: { title: string }) => ({ ...l, what: "T77: the link stops at buildings" })) });
    const r = run("merge", [LINK, "L-link"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/merge: warning: T77 \(L-link\) .*run ringmaster release plan <that version> T77$/m);
    expect(r.out).toMatch(/^done: .*\(T77, L-link/m);
  });

  it("a look id with a letter keeps no bare number on the entry, and the card still waits for it (T884)", { timeout: 60_000 }, async () => {
    config({ landing: true });
    plan();
    await linked("L-T50b");
    const r = run("merge", [LINK, "L-T50b"]);
    expect(r.code, r.err).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: LINK, id: "L-T50b", waiting: { on: "release", versions: ["v0.1.0"] } }]);
    expect(held()[0].codes).toBeUndefined();
  });

  it("queued and waiting, the designer's ringmaster land --direct still lands it at once", { timeout: 60_000 }, async () => {
    config({ landing: true });
    plan();
    await opened();
    scan("pass");
    good();
    expect(run("merge", [BRANCH, "L-T50"]).code).toBe(0);
    await runnerDone();
    expect(held()).toHaveLength(1);
    // a card queued before it whose look gives the same code: T50 names neither, so nothing is merged (T884)
    const [mine] = held(), main = head("main");
    put(state + "/held-merges.json", [{ ...mine, branch: LINK, id: "D-T50-x", codes: undefined, args: [LINK, "D-T50-x"] }, mine]);
    const two = run("merge", ["_direct", "T50", "--direct"]);
    expect(two.code).not.toBe(0);
    expect(two.err).toContain(`guard: T50 is 2 queued cards: T50 (D-T50-x) on ${LINK}; T50 (L-T50) on ${BRANCH}. Name its branch`);
    // nor when the other's branch is itself called T50
    put(state + "/held-merges.json", [{ ...mine, branch: "T50", id: "D-dock", codes: undefined, args: ["T50", "D-dock"] }, mine]);
    expect(run("merge", ["_direct", "T50", "--direct"]).err).toContain("guard: T50 is 2 queued cards");
    expect(head("main")).toBe(main);
    put(state + "/held-merges.json", [mine]);
    const r = run("merge", ["_direct", "T50", "--direct"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: feature/t50-dock merged into main at");
    expect(held()).toEqual([]);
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

  /** A `git` first on PATH that runs the real one, except: "fast" fails `git show --remerge-diff`, and where the real
   *  git has no `merge-tree --write-tree` (before 2.38, as on the PC and the PR check: exit 129) answers it as a newer
   *  git would a clean merge (a tree id, exit 0), so merge takes the fast path on any git (T526); "slow" makes
   *  `merge-tree --write-tree` exit 129 (git before 2.38), forcing the throwaway-worktree redo, and fails that worktree's
   *  add. Either way git can't redo the merge. */
  function gitStub(mode: "fast" | "slow") {
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const bin = `${dir}/gitstub-${mode}`;
    put(`${bin}/git`, mode === "fast"
      ? `#!/bin/sh\nfor a in "$@"; do [ "$a" = --remerge-diff ] && { echo "stub: no remerge-diff" >&2; exit 128; }; done\ncase " $* " in *" merge-tree --write-tree "*) '${real}' "$@" 2>/dev/null; s=$?; [ "$s" = 129 ] || exit "$s"; echo 4b825dc642cb6eb9a060e54bf8d69288fbee4904; exit 0;; esac\nexec '${real}' "$@"\n`
      : `#!/bin/sh\ncase " $* " in *" merge-tree --write-tree "*) exit 129;; *" worktree add "*ringmaster-remerge-*) echo "stub: no worktree" >&2; exit 128;; esac\nexec '${real}' "$@"\n`);
    fs.chmodSync(`${bin}/git`, 0o755);
    return { PATH: `${bin}:${process.env.PATH}` };
  }
  // git 2.38+ redoes the merge in place (merge-tree --write-tree, show --remerge-diff); the PC's 2.34 takes the slow path,
  // so the stub answers merge-tree --write-tree there and the fast path's refusal runs on every git
  it("a merge of main git can't redo is refused, never taken as no hand-made change: the fast path, show --remerge-diff failing", async () => {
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

  it("a reviewed fix that then merged main in keeps the Good when the merge's fix touches only conflicted files; beyond them it waits for the reviewer (T548)", async () => {
    conflicting();
    const approved = head();
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock fixed\n", "T50 review 1: the rim");
    at(repo, "checkout", "-q", "main");
    const fix = head();
    put(state + "/reviewed.json", { [BRANCH]: { head: fix, at: new Date().toISOString() } });
    mergeMainIn({ "extra.txt": "slipped in\n" });
    await opened();
    scan("pass");
    const main = head("main");
    // the merge of main changed a file that didn't conflict: the pass at the fix doesn't reach the head
    let r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`the answer stands once the reviewer passes the fix (the review recorded is at ${fix.slice(0, 10)}): review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
    expect(head("main")).toBe(main);
    // the same merge with only the conflicted file fixed by hand: the pass at the fix stands across it (T519)
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "reset", "-q", "--hard", fix);
    at(repo, "checkout", "-q", "main");
    mergeMainIn();
    await opened();
    scan("pass");
    r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`guard: ${BRANCH} moved past its recorded head ${approved.slice(0, 10)} by a fix built on it; the reviewer passed ${fix.slice(0, 10)}: the answer stands (no new ask)`);
    expect(at(repo, "show", "main:dock.txt")).toBe("dock fixed");
    expect(at(repo, "show", "main:app.txt")).toBe("dock's app and main's");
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

describe("a reviewed fix keeps the designer's answer: no re-ask before the landing queue (T548, D-T548what)", () => {
  /** A merge decide for the branch at its head, answered Merge. */
  function mergeDecide() {
    put(data("decisions.json"), { decide: [{ id: "D-T50m", title: "Merge: the dock (T50)", q: "Merge T50?", rec: "Merge", kind: "feature", branch: BRANCH, head: head().slice(0, 10) }], look: [], run: [] });
    put(data("decisions-answers.json"), { "D-T50m": "Merge" });
  }
  /** A fix commit built on the approved head; `pass` records the reviewer's pass at it. */
  function fix(pass: boolean) {
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock fixed\n", "T50 review 1: the test fix");
    at(repo, "checkout", "-q", "main");
    if (pass) put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
  }

  for (const [what, ask, id, answer] of [["a decide's Merge", mergeDecide, "D-T50m", "Merge"], ["a look's Good", good, "L-T50", "Good"]] as const) {
    it(`${what}, then a fix commit the reviewer passed at the new head: merges on the same answer, nothing new asked`, async () => {
      ask();
      const approved = head();
      fix(true);
      await opened();
      scan("pass");
      const r = run("merge", [BRANCH, id]);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain(`guard: ${BRANCH} moved past its recorded head ${approved.slice(0, 10)} by a fix built on it; the reviewer passed ${head().slice(0, 10)}: the answer stands (no new ask)`);
      expect(r.out).toContain(`guard: ${BRANCH} is at the fix the reviewer passed on its approved head ${head().slice(0, 10)}; ${id} answered "${answer}"`);
      expect(at(repo, "show", "main:dock.txt")).toBe("dock fixed");
      expect(at(repo, "rev-parse", "main^2")).toBe(head());
      // the answer it merged on is recorded and cleared: the same one, no second ask on the queue
      expect(read(data("decisions-answers.json"))).toEqual({});
      const q = read(data("decisions.json"));
      expect([...q.decide, ...q.look]).toEqual([]);
      expect(comments()).toContain(`Approved by the designer on the board (${id}: "${answer}")`);
    });

    it(`${what}, then a fix commit with no reviewer pass at it: stops asking for the review, not a new ask; reviewed, it merges`, async () => {
      ask();
      const approved = head();
      fix(false);
      await opened();
      scan("pass");
      const main = head("main");
      const r = run("merge", [BRANCH, id]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`guard: ${BRANCH} has moved since its head was recorded (${approved.slice(0, 10)} → ${head().slice(0, 10)}: `);
      expect(r.err).toContain(`; it builds on the approved head, so the answer stands once the reviewer passes the fix (the review recorded is at ${approved.slice(0, 10)}): review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
      expect(r.err).not.toContain("re-post the decide or look");
      expect(head("main")).toBe(main);
      expect(read(data("decisions-answers.json"))).toEqual({ [id]: answer });
      expect(run("reviewed", [BRANCH, head().slice(0, 10)], { RINGMASTER_PM: "1" }).code).toBe(0);
      const again = run("merge", [BRANCH, id]);
      expect(again.code, again.err).toBe(0);
      expect(at(repo, "show", "main:dock.txt")).toBe("dock fixed");
    });

    it(`${what}, then a rewrite (the approved commit amended), reviewed at its head: stops asking for a new decide or look`, async () => {
      ask();
      at(repo, "checkout", "-q", BRANCH);
      at(repo, "commit", "-q", "--amend", "-m", "T50: rewritten");
      at(repo, "checkout", "-q", "main");
      put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
      await opened();
      scan("pass");
      const main = head("main");
      const r = run("merge", [BRANCH, id]);
      expect(r.code).toBe(1);
      expect(r.err).toContain("has moved since its head was recorded");
      expect(r.err).toContain("rewritten: a rebase or an amend");
      expect(r.err).toContain("; review, re-post the decide or look, and merge again");
      expect(r.err).not.toContain("no new ask");
      expect(head("main")).toBe(main);
    });
  }

  it("with the landing queue on: the reviewed fix queues on the same Merge and lands, the PR's checks at the new head still gating it", { timeout: 60_000 }, async () => {
    config({ landing: true });
    mergeDecide();
    fix(true);
    await opened();
    scan("pending");
    const main = head("main");
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("the answer stands (no new ask)");
    expect(r.out).toContain(`${BRANCH} joins the landing queue (1 waiting)`);
    await runnerDone();
    // its PR's checks at the fix's head still run: it waits, nothing landed
    expect(held()).toMatchObject([{ branch: BRANCH, id: "D-T50m" }]);
    expect(head("main")).toBe(main);
    scan("pass");
    landNow();
    expect(await mainHas("Merge t50-dock")).toBe(true);
    expect(at(repo, "show", "main:dock.txt")).toBe("dock fixed");
    expect(held()).toEqual([]);
  });

  it("with no dev repository: the same rule, on the pass recorded by ringmaster reviewed", () => {
    config({ devRemote: undefined });
    mergeDecide();
    fix(false);
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("and merge again (no new ask)");
    expect(run("reviewed", [BRANCH, head().slice(0, 10)], { RINGMASTER_PM: "1" }).code).toBe(0);
    const again = run("merge", [BRANCH, "D-T50m"]);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("the answer stands (no new ask)");
    expect(at(repo, "show", "main:dock.txt")).toBe("dock fixed");
  });

  it("a pass recorded at the fix, then a plain commit after it: stops and asks for the review at the new head (T553)", () => {
    mergeDecide();
    fix(true);
    const f1 = head();
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock fixed twice\n", "T50 review 2: one more");
    at(repo, "checkout", "-q", "main");
    const main = head("main");
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`it builds on the approved head, so the answer stands once the reviewer passes the fix (the review recorded is at ${f1.slice(0, 10)}): review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
    expect(head("main")).toBe(main);
    expect(read(data("decisions-answers.json"))).toEqual({ "D-T50m": "Merge" });
  });

  it("a pass that isn't on the approved head's line stops: one at a side commit, and one the approved head reaches only through main (T553)", () => {
    // no dev repository: nothing after the moved-head rule (the PR gate, the pass at the head) would stop it instead
    config({ devRemote: undefined });
    // 1. the pass is at a commit beside the approved head, the fix built on the approved head
    mergeDecide();
    const approved = head();
    at(repo, "checkout", "-qb", "side", "main");
    commit("side.txt", "side\n", "a side commit");
    at(repo, "checkout", "-q", "main");
    const side = head("side");
    fix(false);
    put(state + "/reviewed.json", { [BRANCH]: { head: side, at: new Date().toISOString() } });
    let main = head("main");
    let r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`has moved since its head was recorded (${approved.slice(0, 10)} → ${head().slice(0, 10)}`);
    expect(r.err).toContain(`(the review recorded is at ${side.slice(0, 10)}): review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}`);
    expect(head("main")).toBe(main);
    // 2. the approved head is a commit of main's; the branch is now an older line with main merged in, the pass at that
    // older line's tip: the head descends from the approved head and is the pass plus a clean merge of main, but the pass
    // itself was never built on what the designer approved
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "reset", "-q", "--hard", approved);
    at(repo, "checkout", "-q", "main");
    commit("other.txt", "another card\n", "T51: lands first");
    main = head("main");
    put(data("decisions.json"), { decide: [{ id: "D-T50m", title: "Merge: the dock (T50)", q: "Merge T50?", rec: "Merge", kind: "feature", branch: BRANCH, head: main.slice(0, 10) }], look: [], run: [] });
    put(state + "/reviewed.json", { [BRANCH]: { head: approved, at: new Date().toISOString() } });
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "merge", "-q", "--no-edit", "main");
    at(repo, "checkout", "-q", "main");
    expect(at(repo, "rev-parse", `${BRANCH}^1`)).toBe(approved);
    r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`has moved since its head was recorded (${main.slice(0, 10)} → ${head().slice(0, 10)}`);
    expect(r.err).not.toContain("the answer stands (no new ask)");
    expect(head("main")).toBe(main);
  });

  describe("the approved head is the answered item's own, not a later item's on the branch (T553)", () => {
    const L2 = (h: string) => ({ id: "L-T50b", title: "The dock, fixed (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: h.slice(0, 10) });
    const D2 = (h: string) => ({ id: "D-T50n", title: "Merge: the dock, fixed (T50)", q: "Merge the fix?", rec: "Merge", kind: "feature", branch: BRANCH, head: h.slice(0, 10) });

    it("Good on a look at R1, then an unanswered decide posted at R2: merging on the look approves R1, so R2 needs the reviewer's pass", async () => {
      good();
      const r1 = head();
      fix(false);
      const q = read(data("decisions.json"));
      put(data("decisions.json"), { ...q, decide: [D2(head())] });
      const main = head("main");
      const r = run("merge", [BRANCH, "L-T50"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`guard: ${BRANCH} has moved since its head was recorded (${r1.slice(0, 10)} → ${head().slice(0, 10)}: `);
      expect(r.err).toContain(`review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
      expect(head("main")).toBe(main);
      // reviewed at R2, the Good on the look at R1 stands for it
      expect(run("reviewed", [BRANCH, head().slice(0, 10)], { RINGMASTER_PM: "1" }).code).toBe(0);
      await opened();
      scan("pass");
      const again = run("merge", [BRANCH, "L-T50"]);
      expect(again.code, again.err).toBe(0);
      expect(again.out).toContain(`guard: ${BRANCH} moved past its recorded head ${r1.slice(0, 10)} by a fix built on it; the reviewer passed ${head().slice(0, 10)}: the answer stands (no new ask)`);
      expect(at(repo, "rev-parse", "main^2")).toBe(head());
    });

    it("Merge on a decide at R1, then an unanswered look at R2 (the branch's newest recorded head), no pass at R2: R2 doesn't merge as approved", () => {
      // no dev repository: before T553 the branch's newest head (R2, the look's) read as approved and merged unreviewed
      config({ devRemote: undefined });
      mergeDecide();
      const r1 = head();
      fix(false);
      const q = read(data("decisions.json"));
      put(data("decisions.json"), { ...q, look: [L2(head())] });
      const main = head("main");
      const r = run("merge", [BRANCH, "D-T50m"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`guard: ${BRANCH} has moved since its head was recorded (${r1.slice(0, 10)} → ${head().slice(0, 10)}: `);
      expect(r.err).toContain(`review it, ringmaster reviewed ${BRANCH} ${head().slice(0, 10)}, and merge again (no new ask)`);
      expect(head("main")).toBe(main);
    });

    it("Merge on a decide with a branch but no head, beside a later unanswered look with one: refused, nothing merged; with its own head it merges (T555)", () => {
      config({ devRemote: undefined });
      mergeDecide();
      const q = read(data("decisions.json"));
      const { head: own, ...bare } = q.decide[0];
      fix(true);
      // the look's head (R2, reviewed) is the branch's newest recorded one: before T555 the bare decide's Merge read as
      // approving it, and R2 merged at "its recorded head" on an answer given to no version
      put(data("decisions.json"), { ...q, decide: [bare], look: [L2(head())] });
      const main = head("main");
      const r = run("merge", [BRANCH, "D-T50m"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`guard: ${BRANCH} has no recorded head (D339) from D-T50m: the item carries no head of its own`);
      expect(r.err).toContain(`Re-post its merge decide with "branch" (or a look), so it records the head, then merge on that`);
      expect(head("main")).toBe(main);
      expect(read(data("decisions-answers.json"))).toEqual({ "D-T50m": "Merge" });
      expect(read(data("decisions.json")).decide).toEqual([bare]);
      // the same item with its own head (R1): merges as before, R2 as the reviewed fix built on the head it approved
      put(data("decisions.json"), { ...q, decide: [{ ...bare, head: own }], look: [L2(head())] });
      const again = run("merge", [BRANCH, "D-T50m"]);
      expect(again.code, again.err).toBe(0);
      expect(again.out).toContain(`guard: ${BRANCH} moved past its recorded head ${own} by a fix built on it; the reviewer passed ${head().slice(0, 10)}: the answer stands (no new ask)`);
      expect(at(repo, "rev-parse", "main^2")).toBe(head());
    });

    // T557: a decide that names no branch at all records no head either, alone or paired with a look that has none
    const NO_HEAD = `guard: ${BRANCH} has no recorded head (D339) from D-T50m: the item carries no head of its own`;
    const branchless = () => { const { branch: _b, head: _h, ...rest } = read(data("decisions.json")).decide[0]; return rest; };

    it("Merge on a decide with no branch and no paired look: refused with no recorded head, nothing merged (T557)", () => {
      config({ devRemote: undefined });
      mergeDecide();
      const bare = branchless();
      put(data("decisions.json"), { decide: [bare], look: [], run: [] });
      const main = head("main");
      const r = run("merge", [BRANCH, "D-T50m"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(NO_HEAD);
      expect(head("main")).toBe(main);
      expect(read(data("decisions-answers.json"))).toEqual({ "D-T50m": "Merge" });
      expect(read(data("decisions.json")).decide).toEqual([bare]);
    });

    it("Merge on a decide with no branch, paired with a study look (no verifiedAt): refused the same way, nothing merged (T557)", () => {
      config({ devRemote: undefined });
      mergeDecide();
      const bare = branchless();
      const study = { id: "L-T50s", for: "D-T50m", title: "The dock, studied (T50)", what: "open the page", kind: "study", branch: BRANCH };
      put(data("decisions.json"), { decide: [bare], look: [study], run: [] });
      put(data("decisions-answers.json"), { "D-T50m": "Merge", "L-T50s": "Good" });
      const main = head("main");
      const r = run("merge", [BRANCH, "D-T50m"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(NO_HEAD);
      expect(head("main")).toBe(main);
      expect(read(data("decisions-answers.json"))).toEqual({ "D-T50m": "Merge", "L-T50s": "Good" });
      expect(read(data("decisions.json"))).toMatchObject({ decide: [bare], look: [study] });
    });
  });
});

describe("a look whose page changed since it was checked doesn't merge (T980)", () => {
  let checked: string;
  /** Commits `files` on the branch, reviewed at its new head, as a fix after the Good is. */
  const after = (...files: string[]) => {
    at(repo, "checkout", "-q", BRANCH);
    for (const f of files) commit(f, `changed ${f}\n`, `T50 fix: ${f}`);
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
  };
  const decide = (id: string, sha: string) => ({ id, title: "Merge: the dock (T50)", q: "Merge T50?", options: ["Merge"], rec: "Merge", kind: "feature", branch: BRANCH, head: sha.slice(0, 10) });
  const look = (id: string, sha: string, more: object = {}) => ({ id, title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: sha.slice(0, 10), ...more });
  const queue = (d: object[], l: object[], answers: object) => { put(data("decisions.json"), { decide: d, look: l, run: [] }); put(data("decisions-answers.json"), answers); };
  const refusedOver = (id: string, was: string, file: string, ...args: string[]) => {
    const main = head("main"), r = run("merge", args);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`guard: ${id} was checked at ${was.slice(0, 10)}, and ${BRANCH} has since changed a file its page loads: ${file}. Re-take the look at ${head().slice(0, 10)}`);
    expect(head("main")).toBe(main);
    return r;
  };
  beforeEach(() => {
    config({ devRemote: undefined });
    // ringmaster's own tree: the board server marks it, and its imports are the page's files
    commit("core/board/server.mjs", 'import "../lines.mjs";\n', "the board");
    commit("core/lines.mjs", "export {};\n", "the board's lines");
    commit("board/src/app.tsx", "export {};\n", "the page");
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "merge", "-q", "--no-edit", "main");
    at(repo, "checkout", "-q", "main");
    checked = head();
    queue([decide("D-T50m", checked)], [look("L-T50", checked, { for: "D-T50m" })], { "D-T50m": "Merge", "L-T50": "Good" });
  });

  it("a paired look's Good still merges when only files off the page changed since", () => {
    after("notes.txt", "board/e2e/shot.mjs");
    const r = run("merge", [BRANCH, "D-T50m", "--expect", "Merge", "--look-expect", "Good"]);
    expect(r.code, r.err).toBe(0);
    expect(at(repo, "rev-parse", "main^2")).toBe(head());
  });
  it("a paired look is refused naming the page files changed since, with --look-expect and without; put back, it merges", () => {
    after("notes.txt", "core/lines.mjs");
    const r = refusedOver("L-T50", checked, "core/lines.mjs", BRANCH, "D-T50m", "--expect", "Merge", "--look-expect", "Good");
    expect(r.err).not.toContain("notes.txt");
    refusedOver("L-T50", checked, "core/lines.mjs", BRANCH, "D-T50m");
    // put back as the look showed it: nothing on the page differs
    at(repo, "checkout", "-q", BRANCH);
    commit("core/lines.mjs", "export {};\n", "T50 fix: the lines as they were");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    const ok = run("merge", [BRANCH, "D-T50m"]);
    expect(ok.code, ok.err).toBe(0);
  });
  it("a look merged on its own Good is held to the same, and a merge with no look is as before", () => {
    after("board/src/app.tsx");
    queue([], [look("L-T50", checked)], { "L-T50": "Good" });
    refusedOver("L-T50", checked, "board/src/app.tsx", BRANCH, "L-T50");
    queue([decide("D-T50m", checked)], [], { "D-T50m": "Merge" });
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code, r.err).toBe(0);
  });
  it("T954: a new decide at the new head doesn't carry the old look's Good past the page's change; the re-taken look's does", () => {
    after("board/src/app.tsx");
    const old = look("L-T50", checked, { for: "D-T50m" }), d = decide("D-T50m2", head());
    queue([d], [old], { "D-T50m2": "Merge", "L-T50": "Good" });
    refusedOver("L-T50", checked, "board/src/app.tsx", BRANCH, "D-T50m2");
    const again = look("L-T50b", head(), { relook: { of: "L-T50", base: checked.slice(0, 10) } });
    queue([d], [old, again], { "D-T50m2": "Merge", "L-T50": "Good" });
    expect(refusedOver("L-T50", checked, "board/src/app.tsx", BRANCH, "D-T50m2").err).toContain("not answered Good yet: L-T50b");
    queue([d], [old, again], { "D-T50m2": "Merge", "L-T50": "Good", "L-T50b": "Good" });
    const r = run("merge", [BRANCH, "D-T50m2"]);
    expect(r.code, r.err).toBe(0);
  });
  it("a new decide's own look lets the merge through only once it's answered Good", () => {
    after("board/src/app.tsx");
    const looks = [look("L-T50", checked, { for: "D-T50m" }), look("L-T50b", head(), { for: "D-T50m2" })];
    for (const answer of [undefined, "Good: a note"]) {
      queue([decide("D-T50m2", head())], looks, { "D-T50m2": "Merge", "L-T50": "Good", ...(answer ? { "L-T50b": answer } : {}) });
      expect(refusedOver("L-T50", checked, "board/src/app.tsx", BRANCH, "D-T50m2").err).toContain("not answered Good yet: L-T50b");
    }
    queue([decide("D-T50m2", head())], looks, { "D-T50m2": "Merge", "L-T50": "Good", "L-T50b": "Good" });
    const r = run("merge", [BRANCH, "D-T50m2"]);
    expect(r.code, r.err).toBe(0);
  });
  it("an old look whose commit is gone doesn't stop a current one; alone, it's refused", () => {
    const gone = look("L-T50", "0123456789"), d = decide("D-T50m", checked);
    queue([d], [gone], { "D-T50m": "Merge", "L-T50": "Good" });
    expect(run("merge", [BRANCH, "D-T50m"]).err).toContain("can't tell what changed on the page since 0123456789");
    queue([d], [gone, look("L-T50b", checked)], { "D-T50m": "Merge", "L-T50": "Good", "L-T50b": "Good" });
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code, r.err).toBe(0);
  });
  it("a page file whose name git quotes is seen, changed by a commit or in a conflict fix", () => {
    after("board/src/café.css");
    refusedOver("L-T50", checked, "board/src/café.css", BRANCH, "D-T50m");
    const now = head();
    commit("board/src/café.css", "main's\n", "T51: main's own");
    at(repo, "checkout", "-q", BRANCH);
    expect(() => at(repo, "merge", "-q", "--no-edit", "main")).toThrow();
    commit("board/src/café.css", "both\n", "Merge main in");
    at(repo, "checkout", "-q", "main");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    queue([decide("D-T50m", now)], [look("L-T50", now, { for: "D-T50m" })], { "D-T50m": "Merge", "L-T50": "Good" });
    refusedOver("L-T50", now, "board/src/café.css", BRANCH, "D-T50m");
  });
  it("main merged in with its own page change isn't the branch's change", () => {
    commit("board/src/app.tsx", "export const main = 1;\n", "T51: another card's page");
    at(repo, "checkout", "-q", BRANCH);
    at(repo, "merge", "-q", "--no-edit", "main");
    at(repo, "checkout", "-q", "main");
    const r = run("merge", [BRANCH, "D-T50m"]);
    expect(r.code, r.err).toBe(0);
    expect(at(repo, "rev-parse", "main^2")).toBe(head());
  });
});
