// T488 (D-T488wait): the main suite after merges waits for merges to go quiet (core/suite.mjs QUIET_MS) and tests only
// main's newest head. A newer merge's run replaces one still waiting (it ends without asking for a machine; unrun
// "replaced by a newer merge", never red). A run already going is never stopped: it finishes, its result stands for the
// commit it tested, and one more run follows on main's newest head after the quiet wait, however many merges landed
// meanwhile. A red main stays red until a green run. Run against a scratch project and its git repo, startSuite called
// as core/merge.mjs calls it, the suite on the laptop through ringmaster heavy; the quiet wait shortened to 1.5 s
// (SUITE_QUIET_MS).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { REPLACED, STOPPED, suiteState } from "../core/suite.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const QUIET = 1500;
const LAST_QUIET = 5000;
let dir: string, repo: string, state: string, runs: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", HEAVY_LOCK_DIR: dir + "/locks", RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_SUITE_ON: "laptop", SUITE_QUIET_MS: String(QUIET), ...extra };
}
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
/** A merge's worth of main: one new commit, its short sha (as ringmaster merge names it). */
function merge(name: string) {
  write(path.join(repo, `${name}.txt`), `${name}\n`);
  git("add", `${name}.txt`);
  git("commit", "-qm", name);
  return git("rev-parse", "--short=10", "HEAD");
}
/** The suite: appends the commit it was asked to test to runs.txt; `slowOn` takes 3 s on that commit (and fails, `fail`). */
function config(slowOn = "", fail = false) {
  const suite = `echo $HEAVY_COMMIT >> ${runs}${slowOn ? `; if [ "$HEAVY_COMMIT" = ${slowOn} ]; then sleep 3; ${fail ? "exit 1" : "true"}; fi` : ""}`;
  write(path.join(repo, ".ringmaster/config.json"), { name: "proj", dataDir: ".ringmaster", suite });
}
/** startSuite as ringmaster merge calls it (`quiet` left to its default unless given). */
function start(commit: string, after: string, quiet?: number) {
  const code = `const m = await import(${JSON.stringify(CORE + "/suite.mjs")}); console.log(JSON.stringify(m.startSuite(JSON.parse(process.env.T488_START))));`;
  const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env({ T488_START: JSON.stringify({ commit, after, ...(quiet === undefined ? {} : { quiet }) }) }), encoding: "utf8", cwd: repo });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.trim());
}
const suiteFile = () => state + "/main-suite.json";
const lastRun = () => (fs.existsSync(suiteFile()) ? read(suiteFile()) : null);
const tested = () => (fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").split("\n").filter(Boolean) : []);
const logOf = (r: { log: string }) => (fs.existsSync(r.log) ? fs.readFileSync(r.log, "utf8") : "");
const watchRed = () => { const f = path.join(repo, ".ringmaster/watch.json"); return fs.existsSync(f) && (read(f).runs ?? []).some((x: { id: string }) => x.id === "W-main-red"); };
async function until(ok: () => unknown, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (ok()) return true; await new Promise(r => setTimeout(r, 100)); }
  return false;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t488-"));
  repo = dir + "/proj";
  state = dir + "/state";
  runs = dir + "/runs.txt";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  merge("start");
  config();
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("quiet wait (T488)", { timeout: 30_000 }, () => {
  it("two merges a moment apart give one run, after the second's quiet wait, on the second's commit", async () => {
    const c1 = merge("t1");
    const a = start(c1, "feature/t1");
    expect(a.quietUntil).toBeTruthy();
    await new Promise(r => setTimeout(r, 400));
    const c2 = merge("t2");
    const t2 = Date.now();
    const b = start(c2, "feature/t2");
    expect(b.replaced).toEqual({ id: a.id, commit: c1, after: "feature/t1", state: "unrun", why: REPLACED });
    // the first ends at its next look, without asking for a machine
    expect(await until(() => logOf(a).includes(`unrun, ${REPLACED}`))).toBe(true);
    expect(tested()).toEqual([]);
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
    expect(Date.now() - t2).toBeGreaterThanOrEqual(QUIET);
    expect(tested()).toEqual([c2]);
    expect(lastRun()).toMatchObject({ id: b.id, commit: c2, state: "green", replaced: { id: a.id, state: "unrun" } });
  });

  it("main moving during the wait (no run of its own) moves the run to the newer commit", async () => {
    const c1 = merge("t1");
    const a = start(c1, "feature/t1");
    const c2 = merge("t2");
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
    expect(tested()).toEqual([c2]);
    expect(lastRun()).toMatchObject({ id: a.id, commit: c2, state: "green" });
    expect(logOf(a)).toContain(`main moved during the quiet wait: testing ${c2}, not ${c1}`);
  });

  it("the designer's rerun starts at once", async () => {
    const r = spawnSync("node", [`${CORE}/suite.mjs`, "run"], { env: env({ SUITE_QUIET_MS: "60000" }), encoding: "utf8", cwd: repo });
    expect(r.status, r.stderr).toBe(0);
    expect(await until(() => lastRun()?.state === "green", 10_000)).toBe(true);
  });
});

describe("a run already going finishes; one more run follows on the newest (D-T488wait)", { timeout: 40_000 }, () => {
  for (const fail of [false, true]) {
    it(`two merges while it runs: it is not stopped, its ${fail ? "red" : "green"} stands for its commit, then one run on the newest`, async () => {
      const c1 = merge("t1");
      config(c1, fail);
      const a = start(c1, "feature/t1", 0);
      expect(await until(() => tested().includes(c1) && lastRun()?.started)).toBe(true);
      merge("t2");
      const n2 = start(git("rev-parse", "--short=10", "HEAD"), "feature/t2");
      expect(n2).toMatchObject({ id: a.id, state: "next" });
      const c3 = merge("t3");
      const t3 = Date.now();
      // a longer wait on the last merge than the 3 s run, so the run after it waits out the rest
      start(c3, "feature/t3", LAST_QUIET);
      // still the one run, going, with the last merge noted on it
      expect(lastRun()).toMatchObject({ id: a.id, commit: c1, state: "running", next: { commit: c3, after: "feature/t3" } });
      // it ends on its own commit, recorded for it
      expect(await until(() => logOf(a).includes(`at ${c1}: ${fail ? "red" : "green"}`), 15_000)).toBe(true);
      expect(logOf(a)).not.toContain(REPLACED);
      if (fail) {
        expect(lastRun()).toMatchObject({ id: a.id, commit: c1, state: "red" });
        expect(watchRed()).toBe(true);
      }
      // one more run, on the newest, after the quiet wait from the last merge; red stays until it is green
      // the run after it (beside the red, or the record): its quiet wait ends LAST_QUIET after the last merge
      const follow = () => { const r = lastRun(); return r?.pending ?? (r?.id !== a.id && r?.state === "running" ? r : null); };
      expect(await until(follow, 15_000)).toBe(true);
      expect(follow().id).not.toBe(a.id);
      expect(Date.parse(follow().quietUntil)).toBeGreaterThanOrEqual(t3 + LAST_QUIET);
      expect(await until(() => tested().length === 2 && lastRun()?.state === "green", 15_000)).toBe(true);
      expect(Date.now() - t3).toBeGreaterThanOrEqual(LAST_QUIET);
      expect(tested()).toEqual([c1, c3]);
      expect(lastRun()).toMatchObject({ commit: c3, state: "green", after: "feature/t3" });
      expect(lastRun().id).not.toBe(a.id);
      expect(watchRed()).toBe(false);
    });
  }

  it("no merge while it runs: no run follows", async () => {
    const c1 = merge("t1");
    start(c1, "feature/t1", 0);
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
    await new Promise(r => setTimeout(r, QUIET + 500));
    expect(tested()).toEqual([c1]);
    expect(lastRun()).toMatchObject({ commit: c1, state: "green" });
  });

  it("suiteState is as before: a stop (143) is red, the PC not taking it is unrun", () => {
    expect(suiteState(143, "ringmaster heavy: stopped (SIGTERM); stopping the job")).toEqual({ state: "red" });
    expect(suiteState(75, "ringmaster heavy: asked for the pc, but it isn't answering")).toEqual({ state: "unrun" });
    expect(suiteState(0, "")).toEqual({ state: "green" });
  });
});

describe("a run whose runner is gone is replaced (T488 round 3)", { timeout: 30_000 }, () => {
  const dead = spawnSync("true").pid!;
  for (const [what, runner] of [["a dead pid", dead], ["a pid now another process's", process.pid]] as const) {
    it(`a started run with ${what} as its runner doesn't hold the next merge's run`, async () => {
      const c0 = git("rev-parse", "--short=10", "HEAD");
      const at = new Date(Date.now() - 60_000).toISOString();
      write(suiteFile(), { id: "d1", label: "main suite after fix/a", commit: c0, after: "fix/a", state: "running", at, quietUntil: at, started: at, runner, log: dir + "/d1.log" });
      const c1 = merge("t1");
      const b = start(c1, "feature/t1", 0);
      expect(b.state).toBe("running");
      expect(b.id).not.toBe("d1");
      expect(b.replaced).toEqual({ id: "d1", commit: c0, after: "fix/a", state: "unrun", why: STOPPED });
      expect(await until(() => lastRun()?.state === "green")).toBe(true);
      expect(lastRun()).toMatchObject({ id: b.id, commit: c1, state: "green" });
      expect(lastRun().next).toBeUndefined();
      expect(tested()).toEqual([c1]);
    });
  }

  it("a live runner keeps its run: the merge is noted as next", async () => {
    const c1 = merge("t1");
    config(c1);
    const a = start(c1, "feature/t1", 0);
    expect(await until(() => lastRun()?.started)).toBeTruthy();
    expect(lastRun().runner).toBeGreaterThan(0);
    const c2 = merge("t2");
    expect(start(c2, "feature/t2")).toMatchObject({ id: a.id, state: "next" });
    expect(await until(() => tested().length === 2 && lastRun()?.state === "green", 15_000)).toBe(true);
  });

  it("a lock left by a dead writer is taken over", () => {
    fs.mkdirSync(state, { recursive: true });
    const lock = suiteFile() + ".lock";
    fs.mkdirSync(lock);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lock, old, old);
    const c1 = merge("t1");
    expect(start(c1, "feature/t1", 60_000)).toMatchObject({ commit: c1, state: "running" });
    expect(fs.existsSync(lock)).toBe(false);
  });
});

describe("red stays red (T488)", { timeout: 30_000 }, () => {
  it("a red, then two merges: the red card stays until the newest run is green; the replaced one neither clears nor sets it", async () => {
    const c0 = git("rev-parse", "--short=10", "HEAD");
    write(suiteFile(), { id: "r1", label: "main suite after fix/a", commit: c0, after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
    const c1 = merge("t1");
    const a = start(c1, "feature/t1");
    expect(lastRun()).toMatchObject({ id: "r1", state: "red", pending: { id: a.id } });
    expect(watchRed()).toBe(true);
    await new Promise(r => setTimeout(r, 400));
    const c2 = merge("t2");
    const b = start(c2, "feature/t2");
    expect(lastRun()).toMatchObject({ id: "r1", state: "red", pending: { id: b.id, replaced: { id: a.id, state: "unrun", why: REPLACED } } });
    expect(await until(() => logOf(a).includes(`unrun, ${REPLACED}`))).toBe(true);
    // the replaced run left the red as it was, card and all
    expect(lastRun()).toMatchObject({ id: "r1", state: "red", pending: { id: b.id } });
    expect(watchRed()).toBe(true);
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
    expect(lastRun()).toMatchObject({ id: b.id, commit: c2, state: "green" });
    expect(watchRed()).toBe(false);
    expect(tested()).toEqual([c2]);
  });
});
