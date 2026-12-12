// The checks watcher (core/pr.mjs watchChecks): after the PR's own check ends, its background run reads the PR's checks
// until they pass or fail, then asks for the PM's check-in now (STATE/checkin-kick.json) instead of leaving the news to
// the 10-minute timer. End to end: `_suite` on the laptop with a stand-in gh. T546: the watch's own clock (its
// 10-minute limit, the interval's floor) and the interactive PM's side of the ask run in this process, on a fake clock.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// the interactive PM's doorbell (core/pm-interactive.mjs) runs the check-in and tmux through spawnSync: those two are
// stood in for and counted here; every other call (git, gh, `_suite`) is the real one
const calls = vi.hoisted(() => ({ checkin: 0, sent: [] as string[] }));
vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof import("node:child_process")>();
  const spawnSync = (cmd: string, args: string[] = [], opts: any = {}) => {
    if (cmd === "node" && String(args[0]).endsWith("/checkin.mjs")) { calls.checkin++; return { status: 0, stdout: `check-in ${calls.checkin}\n`, stderr: "" }; }
    if (cmd === "tmux" || cmd.endsWith("/no-tmux")) { if (args.includes("load-buffer")) calls.sent.push(String(opts.input)); return { status: 0, stdout: "", stderr: "" }; }
    return (real.spawnSync as any)(cmd, args, opts);
  };
  return { ...real, spawnSync, default: { ...real, spawnSync } };
});

const CORE = path.resolve(__dirname, "../core");
const BRANCH = "feature/t9-x";
let dir: string, repo: string, state: string, sha: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: dir + "/gh", RINGMASTER_PR_WATCH_EVERY_MS: "50", RINGMASTER_PM_TMUX_BIN: dir + "/no-tmux", HEAVY_LOCK_DIR: dir + "/locks", ...extra };
}
/** The stand-in gh: `pr checks` answers with the next line of the `checks` file (its last line again once they run
 *  out), counting its reads in `reads`; anything else (the status post) succeeds. A `prs-at-<n>` file becomes the PRs
 *  record during read n (the PR moving or closing while it's watched). */
const GH = (d: string) => `#!/bin/sh
if [ "$1 $2" = "pr checks" ]; then
  echo x >> ${d}/reads
  n=$(wc -l < ${d}/reads); t=$(wc -l < ${d}/checks)
  [ -f ${d}/prs-at-$n ] && cp ${d}/prs-at-$n ${d}/state/prs.json
  [ "$n" -gt "$t" ] && n=$t
  sed -n "\${n}p" ${d}/checks
fi
exit 0
`;
const checks = (suite: string, scan: string) => JSON.stringify([{ name: "Test suite", bucket: suite, link: "" }, { name: "Private-data scan", bucket: scan, link: "" }]);
function suite(extra: Record<string, string> = {}) {
  const r = spawnSync("node", [`${CORE}/pr.mjs`, "_suite", BRANCH, sha], { cwd: repo, env: env(extra), encoding: "utf8", timeout: 60_000 });
  const read = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null);
  return { out: r.stdout + r.stderr, rec: read(state + "/prs.json")[BRANCH], kick: read(state + "/checkin-kick.json"), reads: reads() };
}
const reads = () => (fs.existsSync(dir + "/reads") ? fs.readFileSync(dir + "/reads", "utf8").trim().split("\n").length : 0);
const open = (more: Record<string, unknown> = {}) => ({ [BRANCH]: { number: 7, repo: "o/proj-dev", head: sha, state: "open", suite: { head: sha, state: "running", log: state + "/pr-suite-x.log" }, ...more } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-watch-"));
  repo = dir + "/proj"; state = dir + "/state";
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  put(repo + "/suite.sh", "exit 0\n");
  git("add", "."); git("commit", "-qm", "start");
  git("checkout", "-qb", BRANCH);
  put(repo + "/test/a.test.ts", "a\n");
  git("add", "."); git("commit", "-qm", "T9: a test");
  sha = git("rev-parse", "HEAD");
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "sh suite.sh", touchedTests: "sh suite.sh" });
  put(dir + "/machine.json", {});
  put(dir + "/gh", GH(dir)); fs.chmodSync(dir + "/gh", 0o755);
  put(state + "/prs.json", open());
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the checks watcher asks for the check-in when a PR's checks end", () => {
  it("waits while GitHub's check still runs, then asks on the pass", () => {
    put(dir + "/checks", [checks("pass", "pending"), checks("pass", "pending"), checks("pass", "pass")].join("\n") + "\n");
    const r = suite();
    expect(r.reads).toBe(3);
    expect(r.rec.checks).toMatchObject({ state: "pass", head: sha });
    expect(r.kick).toMatchObject({ why: `${BRANCH}: PR #7's checks passed` });
    expect(Date.parse(r.kick.at)).toBeGreaterThan(0);
    expect(r.out).toContain(`pr suite: ${BRANCH}'s checks passed: the PM's check-in is asked for now`);
  });

  it("asks at once on a fail", () => {
    put(repo + "/suite.sh", "exit 3\n");
    put(dir + "/checks", checks("fail", "pass") + "\n");
    const r = suite();
    expect(r.reads).toBe(1);
    expect(r.rec.checks).toMatchObject({ state: "fail" });
    expect(r.kick).toMatchObject({ why: `${BRANCH}: PR #7's checks failed` });
  });

  it("leaves a PR that moved to another head alone: no read, no ask", () => {
    put(dir + "/checks", checks("pass", "pass") + "\n");
    put(state + "/prs.json", { [BRANCH]: { number: 7, repo: "o/proj-dev", head: "f".repeat(40), state: "open", suite: { head: "f".repeat(40), state: "running" } } });
    const r = suite();
    expect(r.reads).toBe(0);
    expect(r.kick).toBeNull();
  });

  it("switched off (RINGMASTER_PR_NO_WATCH), reads the checks once for the board and asks nobody, passed or not (T545)", () => {
    put(dir + "/checks", checks("pass", "pass") + "\n");
    const passed = suite({ RINGMASTER_PR_NO_WATCH: "1" });
    expect(passed.reads).toBe(1);
    expect(passed.rec.checks).toMatchObject({ state: "pass", head: sha });
    expect(passed.kick).toBeNull();
    expect(passed.out).not.toContain("check-in is asked for");
    fs.rmSync(dir + "/reads");
    put(dir + "/checks", [checks("pass", "pending"), checks("pass", "pass")].join("\n") + "\n");
    const pending = suite({ RINGMASTER_PR_NO_WATCH: "1" });
    expect(pending.reads).toBe(1);
    expect(pending.rec.checks).toMatchObject({ state: "pending" });
    expect(pending.kick).toBeNull();
  });

  it("gh failing ends the watch quietly: the timer's check-in is the backstop", () => {
    put(dir + "/checks", "not json\n");
    const r = suite();
    expect(r.reads).toBe(1);
    expect(r.kick).toBeNull();
    expect(r.rec.suite.state).toBe("green");
  });

  it("stops when the PR's head moves while it's watched: the newer push's run owns the record, nobody is asked (T546)", () => {
    put(dir + "/checks", [checks("pass", "pending"), checks("pass", "pass")].join("\n") + "\n");
    put(dir + "/prs-at-1", open({ head: "f".repeat(40), suite: { head: "f".repeat(40), state: "running" } }));
    const r = suite();
    expect(r.reads).toBe(1);
    expect(r.kick).toBeNull();
    expect(r.rec.head).toBe("f".repeat(40));
    expect(r.rec.checks).toBeUndefined();
    expect(r.out).not.toContain("check-in is asked for");
  });

  it("stops when the PR is closed while it's watched, with no ask (T546)", () => {
    put(dir + "/checks", [checks("pass", "pending"), checks("pass", "pass")].join("\n") + "\n");
    put(dir + "/prs-at-1", open({ state: "closed" }));
    const r = suite();
    expect(r.reads).toBe(1);
    expect(r.kick).toBeNull();
    expect(r.rec.state).toBe("closed");
    expect(r.out).not.toContain("check-in is asked for");
  });

  it("a suite that didn't run is read once, not watched: its check stays pending until a rerun (T546)", () => {
    // the laptop's one slot is taken and heavy gives up its wait: the suite is not run (T530)
    fs.mkdirSync(dir + "/locks", { recursive: true });
    const holder = spawn("flock", [`${dir}/locks/heavy.lock`, "sleep", "60"], { stdio: "ignore", detached: true });
    try {
      put(dir + "/checks", [checks("pending", "pass"), checks("pass", "pass")].join("\n") + "\n");
      const r = suite({ HEAVY_WAIT: "1" });
      expect(r.rec.suite.state, r.out).toBe("unrun");
      expect(r.reads).toBe(1);
      expect(r.rec.checks).toMatchObject({ state: "pending", head: sha });
      expect(r.kick).toBeNull();
    } finally { try { process.kill(-holder.pid!); } catch {} }
  });
});

describe("the watcher starts the landing queue on a pass only (kickLanding, T546)", () => {
  // a queued card that waits on its member (sent back at its head): the runner starts, finds nothing ready and ends
  const queue = () => put(state + "/held-merges.json", [{ branch: BRANCH, args: [BRANCH], on: "landing", back: { head: sha, why: "x" } }]);
  const runnerEnded = async () => {
    for (let i = 0; i < 100 && fs.existsSync(state + "/landing.lock"); i++) await sleep(100);
    expect(fs.existsSync(state + "/landing.lock"), "the landing runner never ended").toBe(false);
  };

  it("checks passed: the runner is started", async () => {
    queue();
    put(dir + "/checks", checks("pass", "pass") + "\n");
    const r = suite();
    expect(r.kick).toMatchObject({ why: `${BRANCH}: PR #7's checks passed` });
    // kickLanding opens the runner's log as it starts one
    expect(fs.existsSync(state + "/landing.log"), r.out).toBe(true);
    expect(r.out).not.toContain("runner wasn't started");
    await runnerEnded();
  });

  it("checks failed: the check-in is asked for, no runner", async () => {
    queue();
    put(dir + "/checks", checks("pass", "fail") + "\n");
    const r = suite();
    expect(r.kick).toMatchObject({ why: `${BRANCH}: PR #7's checks failed` });
    await sleep(300);
    expect(fs.existsSync(state + "/landing.log")).toBe(false);
    expect(fs.existsSync(state + "/landing.lock")).toBe(false);
  });
});

describe("the watch's clock, in this process on a fake clock (T546)", () => {
  /** core/pr.mjs loaded fresh with the test's folders and `every` as RINGMASTER_PR_WATCH_EVERY_MS. */
  async function watcher(every: string) {
    for (const [k, v] of Object.entries(env({ RINGMASTER_PR_WATCH_EVERY_MS: every }))) if (/^(RINGMASTER|HEAVY)_/.test(k)) vi.stubEnv(k, v);
    vi.resetModules();
    const pr = await import("../core/pr.mjs");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    return pr;
  }
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("gives up at its 10-minute limit, the checks still running: nobody asked, the timer's check-in is the backstop", async () => {
    put(dir + "/checks", checks("pass", "pending") + "\n");
    const pr = await watcher("60000");
    let ended: unknown = "watching";
    pr.watchChecks(BRANCH, sha).then((x: unknown) => { ended = x; });
    // a read a minute: at 0, 1, … 9 minutes it still watches
    await vi.advanceTimersByTimeAsync(9 * 60_000 + 59_999);
    expect(reads()).toBe(10);
    expect(ended).toBe("watching");
    // the read at 10 minutes is its last
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toBe(11);
    expect(ended).toBeNull();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(reads()).toBe(11);
    expect(fs.existsSync(state + "/checkin-kick.json")).toBe(false);
    expect(JSON.parse(fs.readFileSync(state + "/prs.json", "utf8"))[BRANCH].checks).toMatchObject({ state: "pending", head: sha });
  });

  it("never reads more often than once a second, whatever RINGMASTER_PR_WATCH_EVERY_MS says (the clamp)", async () => {
    put(dir + "/checks", [checks("pass", "pending"), checks("fail", "pass")].join("\n") + "\n");
    const pr = await watcher("50");
    let ended: unknown = "watching";
    pr.watchChecks(BRANCH, sha).then((x: unknown) => { ended = x; });
    await vi.advanceTimersByTimeAsync(999);
    expect(reads()).toBe(1);
    expect(ended).toBe("watching");
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toBe(2);
    expect(ended).toBe("fail");
  });
});

describe("the watch's default interval (T554)", () => {
  async function watcher(every: string | undefined) {
    for (const [k, v] of Object.entries(env())) if (/^(RINGMASTER|HEAVY)_/.test(k)) vi.stubEnv(k, k === "RINGMASTER_PR_WATCH_EVERY_MS" ? every : v);
    vi.resetModules();
    const pr = await import("../core/pr.mjs");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    return pr;
  }
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it.each([["unset", undefined], ["invalid", "soon"]])("reads every 10 seconds when RINGMASTER_PR_WATCH_EVERY_MS is %s", async (_n, every) => {
    put(dir + "/checks", [checks("pass", "pending"), checks("fail", "pass")].join("\n") + "\n");
    const pr = await watcher(every);
    let ended: unknown = "watching";
    pr.watchChecks(BRANCH, sha).then((x: unknown) => { ended = x; });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reads()).toBe(1);
    expect(ended).toBe("watching");
    await vi.advanceTimersByTimeAsync(1);
    expect(reads()).toBe(2);
    expect(ended).toBe("fail");
  });
});

describe("the interactive PM's doorbell runs the asked-for check-in once (core/pm-interactive.mjs, T546)", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("a new ask runs one check-in on the PM's next idle second, and rings its words once; the same ask never runs it again", async () => {
    for (const [k, v] of Object.entries(env())) if (/^(RINGMASTER|HEAVY)_/.test(k)) vi.stubEnv(k, v);
    vi.resetModules();
    const { startDoorbell } = await import("../core/pm-interactive.mjs");
    const pm = (s: string) => put(state + "/pm.json", { state: s, since: 0 });
    const ask = (at: string) => put(state + "/checkin-kick.json", { at, why: `${BRANCH}: PR #7's checks passed` });
    calls.checkin = 0; calls.sent = [];
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    pm("working");
    const stop = startDoorbell({ state, bell: dir + "/bell.jsonl", queue: dir + "/queue.json", handoff: dir + "/PM-HANDOFF.md", tmux: { server: "s", session: "pm" } });
    try {
      // no ask: nothing runs (the 10-minute check-in is far off)
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls.checkin).toBe(0);
      // asked while the PM works: it waits
      ask("2026-12-06T10:00:00.000Z");
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls.checkin).toBe(0);
      // idle: one check-in, its words sent to the PM once
      pm("idle");
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls.checkin).toBe(1);
      expect(calls.sent).toEqual(["check-in 1"]);
      // idle again with the same ask: nothing more
      pm("idle");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(calls.checkin).toBe(1);
      expect(calls.sent).toEqual(["check-in 1"]);
      // another PR's checks end: one more
      ask("2026-12-06T10:05:00.000Z");
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls.checkin).toBe(2);
      expect(calls.sent).toEqual(["check-in 1", "check-in 2"]);
    } finally { stop(); }
  });
});
