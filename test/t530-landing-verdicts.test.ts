// T530: a landing run or a PR check is red only when heavy says the command ran to its end and exited non-zero; every
// other ending is "not run": no send-back, no failed PR, no bell line, and the run happens again. The real
// core/suite.mjs (_land), core/merge.mjs, core/pr.mjs and core/heavy.mjs run in a throwaway repo (as test/pr-merge.test.ts's
// fixture); only the PC is faked: an ssh stand-in that runs the "remote" command locally under a fake home (as
// test/helpers/heavy-e2e.ts's), with faults switched on by files in the test's folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
const BRANCH = "feature/t50-dock";
let dir: string, repo: string, bare: string, gh: string, state: string, home: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE") && k !== "TEST_WORKERS") e[k] = v;
  return {
    ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1",
    // `pr open`'s background run doesn't watch the PR's checks here (T545): left on, it sees scan("pass") when the check
    // ends and starts the landing runner itself, so a test's own land() finds one going and returns before the card lands
    RINGMASTER_PR_NO_WATCH: "1",
    RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false",
    // the PC: the ssh stand-in, its fake home, a quiet load
    RINGMASTER_SUITE_ON: "pc", RINGMASTER_PC: "pc-host", HEAVY_SSH: dir + "/ssh", STUB_HOME: home, STUB_DIR: dir, HEAVY_LOCK_DIR: dir + "/locks", HEAVY_LOADAVG: dir + "/loadavg",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra,
  };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo, timeout: 120_000 }); return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const head = (ref = BRANCH) => at(repo, "rev-parse", ref);
const scan = (bucket: string) => put(`${dir}/checks/1.json`, [{ name: "Private-data scan", bucket, link: "https://x/scan" }]);
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");
const status = (sha: string) => (fs.existsSync(`${dir}/statuses/${sha}.json`) ? read(`${dir}/statuses/${sha}.json`) : []).find((s: { context: string }) => s.context === "Test suite");
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function runnerDone() {
  for (let i = 0; i < 600; i++) {
    const l = fs.existsSync(state + "/landing.lock") ? read(state + "/landing.lock") : null;
    if (!l?.pid || !alive(l.pid)) return;
    await wait(100);
  }
  throw new Error("the landing runner never ended");
}
/** The PR's background check at its head, waited for. */
async function suiteEnded(branch = BRANCH) {
  for (let i = 0; i < 600; i++) {
    const s = fs.existsSync(state + "/prs.json") ? read(state + "/prs.json")[branch]?.suite : null;
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at [0-9a-f]{10}: |moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return s;
    await wait(100);
  }
  throw new Error("the PR's check never ended");
}
const config = (more: object = {}) => put(data("config.json"), {
  name: "proj", dataDir: ".ringmaster", devRemote: DEV, suiteOncePerCard: false, landing: true, fingerprintIgnore: [],
  suite: `sh ${dir}/suite.sh`, touchedTests: `sh ${dir}/files.sh`, heavy: { repo: "proj", install: "true" }, ...more,
});
function good() {
  put(data("decisions.json"), { decide: [], look: [{ id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: head().slice(0, 10) }], run: [] });
  put(data("decisions-answers.json"), { "L-T50": "Good" });
}

// what the "PC" runs: the whole suite (suite.sh) and the files runner (files.sh, the PR's touched tests and the reruns)
const GREEN = 'echo " ✓ test/dock.test.ts (1 test)"; exit 0';
const RED = 'echo " FAIL  test/dock.test.ts > the dock"; echo " Test Files  1 failed | 3 passed"; exit 1';
const own = (n: number) => `echo "a command that exits ${n} itself"; exit ${n}`;
/** `body` at the card's commits only (T532: a red the card's own runs main alone first; main, without the card's test
 *  file, passes, so the card is the one sent back). */
const withCard = (body: string) => `if [ ! -e test/dock.test.ts ]; then echo " ✓ test/dock.test.ts (1 test)"; exit 0; fi; ${body}`;
const scripts = (body: string, { gate = false } = {}) => {
  // gate: the PR's check waits for the test's go, so the card is queued (checks pending) before its result
  const pre = `touch ${dir}/started; ${gate ? `while [ ! -e ${dir}/go ]; do sleep 0.1; done; ` : ""}`;
  put(`${dir}/suite.sh`, pre + body + "\n");
  put(`${dir}/files.sh`, pre + body + "\n");
};

/** The faults: what each does to the PC (files the stand-in reads, the config, a held slot), and the env heavy runs with. */
type Fault = { name: string; verdict: "unrun" | "red"; why?: RegExp; set?: () => void; body?: string; extra?: Record<string, string>; kill?: boolean };
let slotHolder: { kill: () => void } | null = null;
const holdPcSlot = () => {
  fs.mkdirSync(dir + "/locks", { recursive: true });
  const c = spawn("flock", [`${dir}/locks/heavy-pc.lock`, "sleep", "60"], { stdio: "ignore", detached: true });
  slotHolder = { kill: () => { try { process.kill(-c.pid!); } catch {} } };
};
/** The PC's install fails (a step before the command, under set -e): the slot's lockfile mark goes, so it installs. */
const failInstall = () => {
  config({ heavy: { repo: "proj", install: "exit 7" } });
  for (const d of ["proj", "proj-1"]) fs.rmSync(`${home}/${d}/.git/heavy-lockfile`, { force: true });
};
const FAULTS: Fault[] = [
  { name: "the link dropped (76)", verdict: "unrun", why: /the link to the PC dropped/, set: () => put(dir + "/pc-drop", "all") },
  { name: "the push to the PC failed (75)", verdict: "unrun", why: /couldn't push the commit to the PC/, set: () => put(dir + "/pc-nopush", "") },
  { name: "heavy gave up waiting (75)", verdict: "unrun", why: /gave up waiting/, set: holdPcSlot, extra: { HEAVY_WAIT: "1" } },
  // a limit of 3 s: the floor, never 3x a past run
  { name: "heavy's limit (124)", verdict: "unrun", why: /limit/, body: "sleep 8; exit 0", set: () => put(dir + "/machine.json", { pcJobLimit: { times: 0, defaultMin: 0.05, floorMin: 0.05 } }) },
  { name: "heavy killed by a signal", verdict: "unrun", why: /heavy left no result/, body: "sleep 30; exit 0", kill: true },
  { name: "a failing install on the PC (a step before the command)", verdict: "unrun", why: /PC side ended \(exit 7\) without the command's end/, set: failInstall },
  { name: "a real test failure", verdict: "red", body: withCard(RED) },
  { name: "the command's own exit 75", verdict: "red", body: withCard(own(75)) },
  { name: "the command's own exit 76", verdict: "red", body: withCard(own(76)) },
  { name: "the command's own exit 124", verdict: "red", body: withCard(own(124)) },
];

/** Kills the running heavy job whose label starts with `label` (SIGKILL: no result file), once its command started. */
async function killHeavy(label: string) {
  for (let i = 0; i < 600 && !fs.existsSync(dir + "/started"); i++) await wait(50);
  const cards = dir + "/locks/heavy-jobs";
  for (let i = 0; i < 100; i++) {
    for (const f of fs.existsSync(cards) ? fs.readdirSync(cards) : []) {
      const c = read(`${cards}/${f}`);
      if (String(c.label ?? "").startsWith(label) && alive(Number(f.replace(/\.json$/, "")))) { process.kill(Number(f.replace(/\.json$/, "")), "SIGKILL"); return; }
    }
    await wait(50);
  }
  throw new Error(`no heavy job ${label} to kill`);
}
/** One run of the landing runner, as the check-in starts it; `kill` SIGKILLs its heavy once the command starts. */
async function land(f?: Fault) {
  fs.rmSync(dir + "/started", { force: true });
  put(dir + "/pc-jobs", "0");
  const c = spawn("node", [`${CORE}/suite.mjs`, "_land"], { env: env(f?.extra), cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  c.stdout.on("data", d => (out += d)); c.stderr.on("data", d => (out += d));
  if (f?.kill) await killHeavy("landing");
  const code = await new Promise<number | null>(res => c.on("exit", res));
  expect(code, out).toBe(0);
  return out;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t530-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state"; home = dir + "/home";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  // the PC stand-in: `ssh -G` names a host; a job (bash -c <script>) runs in the fake home unless a fault says otherwise
  put(dir + "/ssh", `#!/usr/bin/env bash
E=/dev/stderr; G=
while [ $# -gt 0 ]; do case "$1" in -o|-p|-l) shift 2;; -E) E=$2; shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname 10.9.9.9"; exit 0; fi
D=$STUB_DIR
if [[ "$*" == *git-receive-pack* ]] && [ -e "$D/pc-nopush" ]; then echo "fatal: the pc refused the push" >&2; exit 1; fi
if [[ "$*" == "bash -c "* ]]; then
  n=$(( $(cat "$D/pc-jobs" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$D/pc-jobs"
  # pc-drop: "all", or the job's number this run (counted from pc-jobs): the link drops, as ssh says it
  if [ -e "$D/pc-drop" ] && { [ "$(cat "$D/pc-drop")" = all ] || [ "$(cat "$D/pc-drop")" = "$n" ]; }; then echo "Timeout, server pc-host not responding." >> "$E"; exit 255; fi
fi
cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*"
`);
  fs.chmodSync(dir + "/ssh", 0o755);
  put(dir + "/loadavg", "0.10 0.10 0.10 1/100 1\n");
  fs.mkdirSync(home);
  put(home + "/.ringmaster-pc.json", { gpu: "hardware", renderer: "Stub GPU", slots: 1 });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  config();
  scripts(GREEN);
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", BRANCH);
  // a touched test, so the PR's check runs on the PC
  commit("test/dock.test.ts", "// the dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
  put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
});
afterEach(async () => {
  slotHolder?.kill(); slotHolder = null;
  await runnerDone();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}, 70_000);

/** The card queued with its PR's check green at its head: what every landing fault starts from. */
async function queued() {
  expect(run("pr", ["open", BRANCH]).code).toBe(0);
  expect((await suiteEnded()).state).toBe("green");
  good();
  scan("pending");
  const r = run("merge", [BRANCH, "L-T50"]);
  expect(r.code, r.err).toBe(0);
  await runnerDone();
  expect(held()).toMatchObject([{ branch: BRANCH }]);
  scan("pass");
}

describe("a one-card landing (T530)", () => {
  it("green lands it", { timeout: 60_000 }, async () => {
    await queued();
    await land();
    expect(at(repo, "log", "--format=%s", "main")).toContain("Merge t50-dock");
    expect(held()).toEqual([]);
  });

  for (const f of FAULTS) {
    it(`${f.name}: ${f.verdict === "unrun" ? "not run: the card stays queued, nothing sent back, no bell line" : "red: the card is sent back and rung"}`, { timeout: 90_000 }, async () => {
      await queued();
      const main = head("main");
      f.set?.();
      if (f.body) scripts(f.body);
      const out = await land(f);
      expect(head("main")).toBe(main);
      expect(held()).toHaveLength(1);
      if (f.verdict === "unrun") {
        expect(held()[0].back, out).toBeUndefined();
        expect(bell()).toBe("");
        const last = read(state + "/landing.json").last;
        expect(last).toMatchObject({ landed: [], back: [], waiting: ["T50"] });
        expect(last.why).toMatch(f.why!);
      } else {
        expect(held()[0].back, out).toMatchObject({ head: head() });
        expect(bell()).toContain("didn't land");
      }
    });
  }

  it("a rerun that didn't run to its end ends the round unrun: no send-back without the flake check", { timeout: 90_000 }, async () => {
    await queued();
    scripts(RED);
    put(dir + "/pc-drop", "2"); // the second job of the round: the rerun of the failed file
    const out = await land();
    expect(out).toContain("landing: T50 not run (the rerun of the failed files)");
    expect(held()[0].back, out).toBeUndefined();
    expect(bell()).toBe("");
    expect(read(state + "/landing.json").last.why).toMatch(/^the rerun of the failed files didn't run: the link to the PC dropped/);
  });

  it("unrun twice in a row at the same head (a failing install) rings the PM once with the why", { timeout: 90_000 }, async () => {
    await queued();
    failInstall();
    await land();
    expect(bell()).toBe("");
    await land();
    expect(bell().match(/twice in a row/g)).toHaveLength(1);
    expect(bell()).toMatch(/the whole suite didn't run: the PC side ended \(exit 7\)/);
    await land();
    expect(bell().match(/twice in a row/g)).toHaveLength(1);
    expect(held()[0].back).toBeUndefined();
  });

  it("unrun where the PC never took the job (a wait given up, a push that failed) rings nothing, however often (T530 ruling)", { timeout: 90_000 }, async () => {
    await queued();
    holdPcSlot();
    const gaveUp: Fault = { name: "gave up", verdict: "unrun", extra: { HEAVY_WAIT: "1" } };
    await land(gaveUp);
    await land(gaveUp);
    slotHolder?.kill(); slotHolder = null;
    put(dir + "/pc-nopush", "");
    await land();
    await land();
    expect(bell()).toBe("");
    expect(held()[0].back).toBeUndefined();
    expect(held()[0].unrun).toBeUndefined();
  });

  it("a sent-back card whose fix fails its PR checks again is sent back again at the new head (a second ring)", { timeout: 90_000 }, async () => {
    await queued();
    scan("fail");
    await land();
    expect(held()[0].back).toMatchObject({ head: head() });
    expect(bell().split("didn't land").length - 1).toBe(1);
    // the fix, reviewed, its PR's check green, but the scan fails again at the new head
    at(repo, "checkout", "-q", BRANCH);
    commit("dock.txt", "dock fixed\n", "T50 review 1: the scan");
    at(repo, "checkout", "-q", "main");
    expect(run("pr", ["open", BRANCH]).code).toBe(0);
    expect((await suiteEnded()).state).toBe("green");
    put(state + "/reviewed.json", { [BRANCH]: { head: head(), at: new Date().toISOString() } });
    await land();
    expect(held()[0].back).toMatchObject({ head: head() });
    expect(bell().split("didn't land").length - 1).toBe(2);
    // nothing moves now: no third ring
    await land();
    expect(bell().split("didn't land").length - 1).toBe(2);
  });
});

describe("a PR's check (T530)", () => {
  /** The card queued while its PR's check runs (the check waits for the go), then the check ends with the fault, then a
   *  landing round reads the PR's checks. */
  async function check(f?: Fault) {
    fs.rmSync(dir + "/started", { force: true });
    put(dir + "/pc-jobs", "0");
    f?.set?.();
    scripts(f?.body ?? GREEN, { gate: true });
    expect(run("pr", ["open", BRANCH], f?.extra).code).toBe(0);
    good();
    scan("pass");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code, r.err).toBe(0);
    await runnerDone();
    expect(held()).toMatchObject([{ branch: BRANCH }]);
    if (f?.kill) await killHeavy("pr suite");
    put(dir + "/go", "");
    const s = await suiteEnded();
    // the fault off, so a landing run (if the checks let one start) would be green
    for (const x of ["pc-drop", "pc-nopush"]) fs.rmSync(`${dir}/${x}`, { force: true });
    slotHolder?.kill(); slotHolder = null;
    config(); scripts(GREEN); put(dir + "/machine.json", {});
    const out = await land();
    return { s, out };
  }

  it("green: posted passed, and the card lands", { timeout: 60_000 }, async () => {
    const { s } = await check();
    expect(s.state).toBe("green");
    expect(status(head())).toMatchObject({ state: "success" });
    expect(at(repo, "log", "--format=%s", "main")).toContain("Merge t50-dock");
  });

  for (const f of FAULTS) {
    it(`${f.name}: ${f.verdict === "unrun" ? "not run: the check stays pending, the card waits, no send-back, no bell line" : "failed: the card is sent back and rung"}`, { timeout: 90_000 }, async () => {
      const main = head("main");
      const { s, out } = await check(f);
      expect(head("main")).toBe(main);
      expect(held()).toHaveLength(1);
      if (f.verdict === "unrun") {
        expect(s.state, out).toBe("unrun");
        expect(s.why).toMatch(f.why!);
        expect(status(head())).toMatchObject({ state: "pending", description: expect.stringMatching(/^not run: /) });
        expect(held()[0].back, out).toBeUndefined();
        expect(bell()).toBe("");
      } else {
        expect(s.state, out).toBe("red");
        expect(status(head())).toMatchObject({ state: "failure" });
        expect(held()[0].back, out).toMatchObject({ head: head() });
        expect(bell()).toContain("didn't land");
      }
    });
  }
});
