// T543: a PR check that ends "not run" (the PC down, its rerun not starting: T530's unrun) rings the PM once per head
// with the why and the command, and the check-in runs it again once per head when the PC answers (pr.mjs retryUnrun).
// T592: with a PC set up the ring waits for that retry, and comes only if it didn't run either; with no retry possible
// (no PC set up, the check run on the laptop) it rings at once, with just the command. `pr open` takes its "running at
// this head already" check under prs.json's lock, and a "running" record whose process is gone doesn't stop it.
// End to end: `pr open` and the check-in with a stub gh (test/helpers/gh-stub.mjs) and a local bare repo for GitHub,
// as test/pr.test.ts has them; "the PC" is RINGMASTER_PC (set up) and STATE/pc-down.json (down), no ssh.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { delta, rings } from "../core/checkin.mjs";
// @ts-ignore
import { GH_TIMEOUT_MS, STALE_NO_PID_MS, notePid, suiteLive } from "../core/pr.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
const BR = "feature/t50-dock";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh, HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
// the check on the PC with no PC set up: heavy refuses it (exit 75), so it ends unrun
const NO_PC = { RINGMASTER_SUITE_ON: "pc" };
// a PC set up; up or down by STATE/pc-down.json. The check runs on it, and with ssh stubbed to fail heavy finds no PC
// there, so every run of it ends unrun
const PC = { RINGMASTER_PC: "pc.invalid", HEAVY_SSH: "false" };
const pcDown = (down: boolean) => (down ? put(state + "/pc-down.json", { since: "2026-12-11T09:00:00" }) : fs.rmSync(state + "/pc-down.json", { force: true }));
const pr = (extra: Record<string, string>, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/pr.mjs`, ...a], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const checkin = (extra: Record<string, string>, ...a: string[]) => spawnSync("node", [`${CORE}/checkin.mjs`, ...a], { cwd: repo, encoding: "utf8", env: env(extra) }).stdout.trim();
const suiteRec = () => read(state + "/prs.json")[BR].suite;
const statuses = (sha: string) => (fs.existsSync(`${dir}/statuses/${sha}.json`) ? read(`${dir}/statuses/${sha}.json`) : []);
/** The watcher writes prs.json after the result log line. Wait for that write too
 *  so it can't overwrite a running record installed by the test. */
async function suiteEnds() {
  for (let i = 0; i < 300; i++) {
    const { suite: s, checks } = read(state + "/prs.json")[BR];
    if (s?.ended && checks?.head === s.head && checks.at >= s.ended &&
        /^pr suite: \S+ (at [0-9a-f]{10}: |moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return s;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error("the check never ended");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t543-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("suite.sh", "exit 0\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "sh suite.sh", touchedTests: "sh suite.sh", devRemote: DEV, suiteOncePerCard: false });
  put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(repo + "/.ringmaster/decisions-answers.json", {});
  put(repo + "/.ringmaster/tasks/T50-dock.md", "# T50: the dock opens\n\nTarget: the dock opens on a tap.\n\nDone = the dock opens.\n");
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", BR);
  // a touched test, so the check has something to run
  commit("test/a.test.ts", "a\n", "T50 step 1: a test");
  at(repo, "checkout", "-q", "main");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("a not-run PR check in the check-in's lines (T543)", () => {
  const snap = (pulls: object) => ({ heads: {}, inbox: {}, people: {}, runs: [], answers: {}, asks: [], canStart: [], stalls: [], publishing: {}, pc: { last: [], down: false }, stale: false, pulls });
  const pull = (unrun?: { head: string; why: string; retried?: boolean }, head = "abc1234567890") => ({ pr: 5, url: "u", head, state: "pending", failed: [], ...(unrun ? { unrun } : {}) });
  const lines = (was: object | undefined, now: object) => delta(snap(was ? { "t9-x": was } : {}), snap({ "t9-x": now })).filter((l: string) => /didn't run/.test(l));
  const why = "the PC didn't take it: asked for the pc, but pc off";

  it("one line, which rings, naming the head, the why and the command; once per head", () => {
    const l = lines(pull(), pull({ head: "abc1234567890", why }));
    // no retry possible (T592): just the command, no promise of a rerun
    expect(l).toEqual([`pr t9-x: PR #5's check didn't run at abc1234567: ${why}; run it again: ringmaster pr open t9-x`]);
    expect(rings(l)).toBe(true);
    // after the check-in's retry didn't run either (T592)
    const r = lines(pull(), pull({ head: "abc1234567890", why, retried: true }));
    expect(r).toEqual([`pr t9-x: PR #5's check didn't run at abc1234567, nor on the check-in's retry: ${why}; run it again: ringmaster pr open t9-x`]);
    expect(rings(r)).toBe(true);
    // the same head again (a later check-in, or the head's retry running or done): nothing
    expect(lines(pull({ head: "abc1234567890", why }), pull({ head: "abc1234567890", why: "another" }))).toEqual([]);
    // a new head that didn't run either: its own line
    expect(lines(pull({ head: "abc1234567890", why }), pull({ head: "def1234567890", why }, "def1234567890"))).toHaveLength(1);
    // a PR first seen not run
    expect(lines(undefined, pull({ head: "abc1234567890", why }))).toHaveLength(1);
  });
});

describe("a not-run PR check is retried once when the PC answers, and rings only if the retry didn't run either (T543, T592)", () => {
  it("no ring at the first not-run; retried once the PC answers; rung once when the retry didn't run; once per head", { timeout: 90_000 }, async () => {
    checkin(PC);
    const sha = at(repo, "rev-parse", BR);
    const o = pr(PC, "open", BR);
    expect(o.code, o.err).toBe(0);
    let s = await suiteEnds();
    expect(s.state).toBe("unrun");
    expect(s.firstUnrun).toMatch(/no pc set up/);
    // a retry is possible: not rung yet (T592)
    expect(s.ring).toBeUndefined();
    // (heavy, its ssh failing, found no PC set up and cleared pc-down.json; the PC was up when it ended, so the next
    // check-in retries it)
    expect(statuses(sha).at(-1)).toMatchObject({ state: "pending", description: expect.stringMatching(/^not run: .*; it reruns by itself at the next check-in, or ringmaster pr open$/) });
    pcDown(true);

    // the PC down: nothing rings, nothing retried
    expect(checkin(PC, "--ring")).toBe("");
    expect(suiteRec()).toMatchObject({ state: "unrun" });
    expect(suiteRec().retried).toBeUndefined();

    // the PC answers: the check runs again, and nothing rings for it yet
    pcDown(false);
    expect(checkin(PC, "--ring")).toBe("");
    expect(suiteRec().retried).toBeTruthy();
    s = await suiteEnds();
    // the retry didn't run either: rung once, with the why and the command
    expect(s).toMatchObject({ state: "unrun", ring: { retried: true, why: expect.stringMatching(/no pc set up/) } });
    expect(statuses(sha).at(-1).description).toMatch(/; rerun ringmaster pr open$/);
    const rung = checkin(PC, "--ring");
    expect(rung).toContain(`pr ${BR}: PR #1's check didn't run at ${sha.slice(0, 10)}, nor on the check-in's retry: the PC didn't take it: asked for the pc, but no pc set up; run it again: ringmaster pr open ${BR}`);
    expect(rung.split("\n")[0]).toMatch(/^new: pr feature\/t50-dock: PR #1's check didn't run/);
    expect(checkin(PC, "--ring")).toBe("");

    // not run again at the same head (started by hand): no second retry, no second ring
    expect(pr(PC, "open", BR).code).toBe(0);
    s = await suiteEnds();
    expect(s.state).toBe("unrun");
    expect(checkin(PC, "--ring")).toBe("");
    expect(suiteRec().state).toBe("unrun");

    // a new head that doesn't run: no ring until its own retry didn't run
    at(repo, "checkout", "-q", BR);
    commit("test/a.test.ts", "b\n", "T50 step 2: more");
    at(repo, "checkout", "-q", "main");
    const sha2 = at(repo, "rev-parse", BR);
    expect(pr(PC, "open", BR).code).toBe(0);
    s = await suiteEnds();
    expect(s).toMatchObject({ head: sha2, state: "unrun" });
    expect(s.retried).toBeUndefined();
    expect(checkin(PC, "--ring")).toBe("");
    s = await suiteEnds();
    expect(s.retried).toBeTruthy();
    expect(checkin(PC, "--ring")).toContain(`PR #1's check didn't run at ${sha2.slice(0, 10)}, nor on the check-in's retry`);
  });
});

describe("a retry that can't start (T592 self-review)", () => {
  it("gh failing on its status: the record goes back to not run and the PM is rung, never a running with no run", () => {
    const sha = at(repo, "rev-parse", BR);
    put(state + "/prs.json", { [BR]: { number: 1, url: "u", repo: "o/proj-dev", head: sha, state: "open", suite: { head: sha, state: "unrun", at: new Date().toISOString(), why: "x", firstUnrun: "x" } } });
    // gh as the stub, except a commit status, which fails
    const bad = dir + "/bin/gh-bad";
    put(bad, `#!/bin/sh\ncase "$*" in *statuses*) echo "gh: down" >&2; exit 1;; esac\nexec '${gh}' "$@"\n`);
    fs.chmodSync(bad, 0o755);
    checkin({ ...PC, RINGMASTER_GH: bad }, "--ring");
    const s = suiteRec();
    expect(s).toMatchObject({ state: "unrun", retried: expect.any(String), ring: { retried: true, why: expect.stringMatching(/^its retry couldn't start/) } });
    // said once (T595): not "nor on the check-in's retry: its retry couldn't start"
    const rung = checkin(PC, "--ring");
    expect(rung).toContain(`PR #1's check didn't run at ${sha.slice(0, 10)}, and its retry couldn't start`);
    expect(rung).not.toContain("nor on the check-in's retry");
  });
});

describe("no retry possible: a not-run PR check rings at once, with just the command (T592)", () => {
  it("no PC set up: rung at the first not-run, never retried", { timeout: 60_000 }, async () => {
    checkin(NO_PC);
    const sha = at(repo, "rev-parse", BR);
    expect(pr(NO_PC, "open", BR).code).toBe(0);
    const s = await suiteEnds();
    expect(s).toMatchObject({ state: "unrun", ring: { retried: false } });
    expect(statuses(sha).at(-1).description).toMatch(/^not run: .*; rerun ringmaster pr open$/);
    const rung = checkin(NO_PC, "--ring");
    expect(rung).toContain(`pr ${BR}: PR #1's check didn't run at ${sha.slice(0, 10)}: the PC didn't take it: asked for the pc, but no pc set up; run it again: ringmaster pr open ${BR}`);
    expect(rung).not.toMatch(/retry|when the PC answers/);
    expect(checkin(NO_PC, "--ring")).toBe("");
    expect(suiteRec().retried).toBeUndefined();
  });

  it("retries(): only with a PC set up and the check not on the laptop", () => {
    const ask = (extra: Record<string, string>) => spawnSync("node", ["--input-type=module", "-e", `import { retries } from "${CORE}/pr.mjs"; console.log(retries())`], { cwd: repo, env: env(extra), encoding: "utf8" }).stdout.trim();
    expect(ask({})).toBe("false");
    expect(ask({ RINGMASTER_PC: "pc.invalid" })).toBe("true");
    expect(ask({ RINGMASTER_PC: "pc.invalid", RINGMASTER_SUITE_ON: "pc" })).toBe("true");
    expect(ask({ RINGMASTER_PC: "pc.invalid", RINGMASTER_SUITE_ON: "laptop" })).toBe("false");
    put(dir + "/machine.json", { pc: "pc.invalid" });
    expect(ask({})).toBe("true");
  });

  it("the check on the laptop: a not-run record isn't retried even with the PC up", () => {
    const sha = at(repo, "rev-parse", BR);
    put(state + "/prs.json", { [BR]: { number: 1, url: "u", repo: "o/proj-dev", head: sha, state: "open", suite: { head: sha, state: "unrun", at: new Date().toISOString(), why: "x", firstUnrun: "x" } } });
    const laptop = { RINGMASTER_PC: "pc.invalid", RINGMASTER_SUITE_ON: "laptop" };
    checkin(laptop, "--ring");
    expect(suiteRec().retried).toBeUndefined();
    expect(suiteRec().state).toBe("unrun");
  });

  it("the run expected a retry (its env had a PC) but the check-in has none: the check-in marks it to ring, once (T595)", () => {
    const sha = at(repo, "rev-parse", BR);
    // the record as runSuite left it with retries() true: unrun, no ring
    put(state + "/prs.json", { [BR]: { number: 1, url: "u", repo: "o/proj-dev", head: sha, state: "open", suite: { head: sha, state: "unrun", at: new Date().toISOString(), why: "the PC didn't take it", firstUnrun: "the PC didn't take it" } } });
    checkin(NO_PC, "--ring");
    expect(suiteRec()).toMatchObject({ state: "unrun", ring: { why: "the PC didn't take it", retried: false } });
    expect(suiteRec().retried).toBeUndefined();
    expect(checkin(NO_PC, "--ring")).toContain(`pr ${BR}: PR #1's check didn't run at ${sha.slice(0, 10)}: the PC didn't take it; run it again: ringmaster pr open ${BR}`);
    expect(checkin(NO_PC, "--ring")).toBe("");
  });
});

describe("pr open's running check: under the lock, and a dead run doesn't hold it (T592)", () => {
  // the check on the laptop, slow (2 s), so the runs overlap
  const SLOW = { RINGMASTER_SUITE_ON: "laptop" };
  const slowBranch = () => { at(repo, "checkout", "-q", BR); commit("suite.sh", "sleep 2\n", "T50 step 2: slow"); at(repo, "checkout", "-q", "main"); return at(repo, "rev-parse", BR); };
  const started = (out: string) => (out.match(/the touched tests started on the PC/g) ?? []).length;

  it("four pr opens at once at one head start one run", { timeout: 90_000 }, async () => {
    slowBranch();
    expect(pr(NO_PC, "open", BR).code).toBe(0);
    await suiteEnds();
    const runs = await Promise.all([0, 1, 2, 3].map(() => new Promise<string>((resolve) => {
      const c = spawn("node", [`${CORE}/pr.mjs`, "open", BR], { env: env(SLOW), cwd: repo });
      let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
      c.on("close", () => resolve(out));
    })));
    const all = runs.join("\n");
    expect(started(all), all).toBe(1);
    expect((all.match(/(running|passed) at this head already/g) ?? []).length, all).toBe(3);
    expect((await suiteEnds()).state).toBe("green");
  });

  it("a running record: a live process holds it; a dead one, or none after a minute, doesn't", { timeout: 60_000 }, async () => {
    const sha = at(repo, "rev-parse", BR);
    expect(pr(NO_PC, "open", BR).code).toBe(0);
    await suiteEnds();
    const dead = spawnSync("true").pid;
    const running = (x: object) => { const all = read(state + "/prs.json"); all[BR].suite = { head: sha, state: "running", log: "old.log", ...x }; put(state + "/prs.json", all); };
    const now = new Date().toISOString(), old = new Date(Date.now() - 5 * 60_000).toISOString();
    for (const [x, held] of [[{ at: now, pid: process.pid }, true], [{ at: now }, true], [{ at: now, pid: dead }, false], [{ at: old }, false]] as const) {
      running(x);
      const o = pr(NO_PC, "open", BR);
      expect(o.code, o.err).toBe(0);
      if (held) { expect(o.out).toContain("running at this head already (old.log)"); expect(suiteRec().log).toBe("old.log"); }
      else { expect(started(o.out), JSON.stringify(x)).toBe(1); await suiteEnds(); }
    }
    expect(STALE_NO_PID_MS).toBeLessThan(5 * 60_000);
    expect(STALE_NO_PID_MS).toBeGreaterThan(GH_TIMEOUT_MS);
    expect(suiteLive({ state: "running", at: now, pid: process.pid })).toBe(true);
    expect(suiteLive({ state: "running", at: old })).toBe(false);
    expect(suiteLive({ state: "unrun", at: now, pid: process.pid })).toBe(false);
  });
});

describe("a live run always holds pr open off (T592 review)", () => {
  it("no pid yet while the pending status's gh call hangs up to its timeout: still live", () => {
    const at = new Date().toISOString();
    // a gh hang just short of its timeout, between the mark and the spawn
    expect(suiteLive({ state: "running", at }, Date.now() + GH_TIMEOUT_MS - 1000)).toBe(true);
    expect(suiteLive({ state: "running", at }, Date.now() + 90_000)).toBe(true);
  });

  it("the pid write: prs.json locked is tried again, then logged, never thrown", () => {
    const rec: Record<string, any> = { suite: { head: "h", state: "running", log: "l.log", at: "x" } };
    let calls = 0;
    const flaky = (_b: string, f: (x: any) => any) => { if (++calls === 1) throw new Error("prs.json is locked (x); try again"); const p = f(rec); if (p) Object.assign(rec, p); return p; };
    expect(notePid("b", "l.log", 42, { set: flaky, log: () => {} })).toBe(true);
    expect(rec.suite.pid).toBe(42);
    const said: string[] = [];
    const locked = () => { throw new Error("prs.json is locked (x); try again"); };
    expect(notePid("b", "l.log", 43, { set: locked, log: (l: string) => said.push(l) })).toBe(false);
    expect(said).toEqual([expect.stringContaining("pid 43")]);
    // another run's record (a newer log) is left alone
    expect(notePid("b", "other.log", 44, { set: flaky, log: () => {} })).toBe(true);
    expect(rec.suite.pid).toBe(42);
  });

  it("the run records its own pid as it starts, so a pid write that failed after the spawn doesn't leave it stale", { timeout: 60_000 }, async () => {
    const sha = at(repo, "rev-parse", BR);
    expect(pr(NO_PC, "open", BR).code).toBe(0);
    await suiteEnds();
    // a running record with no pid (startSuite's write failed), its run started by hand: the run writes its pid
    const all = read(state + "/prs.json");
    all[BR].suite = { head: sha, state: "running", at: new Date().toISOString(), log: dir + "/by-hand.log" };
    put(state + "/prs.json", all);
    fs.writeFileSync(dir + "/by-hand.log", "");
    // the run's check waits on a gate file, so it's still running when its record is read here; no fixed sleep (T595)
    const gate = dir + "/gate";
    at(repo, "checkout", "-q", BR); commit("suite.sh", `while [ ! -f '${gate}' ]; do sleep 0.05; done\n`, "T50 step 2: gated"); at(repo, "checkout", "-q", "main");
    const sha2 = at(repo, "rev-parse", BR);
    all[BR].head = sha2; all[BR].suite.head = sha2; put(state + "/prs.json", all);
    const c = spawn("node", [`${CORE}/pr.mjs`, "_suite", BR, sha2], { cwd: repo, env: env({ RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PR_NO_WATCH: "1" }), stdio: "ignore" });
    const exited = new Promise((r) => c.on("exit", r));
    try {
      // wait on the record itself: its pid written while it runs (the test's own timeout bounds it)
      while (!suiteRec().pid) await new Promise((r) => setTimeout(r, 50));
      expect(suiteRec()).toMatchObject({ state: "running", pid: c.pid });
    } finally {
      // the gate opened and the run ended whatever happened above, so a pid never written can't leave it spinning
      fs.writeFileSync(gate, "");
      if (c.exitCode === null) setTimeout(() => c.kill(), 5_000).unref();
    }
    await exited;
    expect(suiteRec().state).toBe("green");
  });
});
