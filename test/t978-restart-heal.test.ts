// T978: what T967 left around a PM restart. The watchdog's heal waits for a PM window that is still coming up
// (<state>/pm-start.json) instead of opening a second one; a restart whose window came up though its opener failed says to
// look at that window; and sync refuses a harness copy without the scripts a restart opens its window with.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WINDOW_WAIT_MIN, healPlan } from "../core/doorbell-check.mjs";
import { WINDOW_UP, forceRestart, healRestart, readRestart, realWorld } from "../core/pm-restart.mjs";
import { proc } from "../core/proc.mjs";
import { BIN, CORE, ROOT, config, data, dir, env, read, repo, state, write } from "./helpers/harness";

const MIN = 60_000;
const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };

let procs: ChildProcess[] = [];
/** A process of this test's own, standing for a PM window still syncing. */
const sleeper = () => { const c = spawn("sleep", ["60"], { stdio: "ignore" }); procs.push(c); return c; };
/** Ends one, waiting until it is gone (reaped, so its pid is nobody's). */
const end = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise<void>(r => { c.once("exit", () => r()); c.kill("SIGKILL"); });
beforeEach(() => config());
afterEach(async () => { await Promise.all(procs.map(end)); procs = []; });

const stub = () => state + "/heal-stub.json";
const windowIs = (pid: number) => write(state + "/pm-start.json", { pid, start: proc.start(pid) });

describe("the watchdog's heal, with a PM window coming up", () => {
  const tick = () => {
    const r = spawnSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: state + "/locks", RINGMASTER_HEAL_STUB: stub() }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    return { ids: (read(data("watch.json")).runs as { id: string }[]).map(x => x.id), log: r.stderr };
  };
  /** An answer unrung 8 minutes, a PM that is gone, and Restart anyway given up at 90 s. */
  const scene = () => {
    write(dir + "/machine.json", { terminal: "ghostty" });
    write(data("decisions.json"), { decide: [{ id: "D1" }], look: [], run: [] });
    write(data("decisions-answers.json"), { D1: "Good" });
    fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ v: 1, at: ago(8), kind: "answer", id: "D1", text: "Good" }) + "\n");
    write(state + "/pm.json", { pid: 999_999_999, start: "1", at: ago(60) });
    write(state + "/pm-restart.json", { at: ago(4), updated: ago(2), step: "stopped", forced: true, why: "The window opened but no fresh PM started within 90 s: look at its window" });
  };

  it("opens no second PM while a restart's window is alive and syncing, and says so once; once it has died, opens one", async () => {
    scene();
    const w = sleeper();
    windowIs(w.pid!);
    const first = tick();
    expect(fs.existsSync(stub())).toBe(false);
    // the designer still sees the answer is unrung
    expect(first.ids).toContain("W-unrung");
    expect(first.log.match(/a PM window is still coming up/g)).toHaveLength(1);
    // nothing was tried, so nothing counts against the caps
    expect(read(state + "/unrung-heal.json")).toMatchObject({ tried: {}, restarts: [], last: null });
    const second = tick();
    expect(fs.existsSync(stub())).toBe(false);
    expect(second.log).not.toContain("still coming up");
    await end(w);
    tick();
    expect(read(stub())).toMatchObject({ gone: true, terminal: "ghostty" });
  });

  // pid 1 stands for a window open longer than the wait: a test can't make its own process that old
  it.runIf(proc.ageS(1) >= (WINDOW_WAIT_MIN + 1) * 60)(`open past ${WINDOW_WAIT_MIN} min with no PM in it: the alarm, and still no second window`, () => {
    scene();
    windowIs(1);
    const t = tick();
    expect(t.ids).toEqual(expect.arrayContaining(["W-unrung", "W-unrung-heal"]));
    expect(t.log).not.toContain("still coming up");
    expect(fs.existsSync(stub())).toBe(false);
  });

  it("its own restart's window still up, though the restart stopped: the alarm says to look at it, not to start another", () => {
    scene();
    const at = Date.now() - 4 * MIN;
    write(state + "/unrung-heal.json", { tried: { D1: at }, restarts: [at], last: { at, ids: ["D1"], why: "gone" } });
    write(state + "/pm-restart.json", { at: new Date(at).toISOString(), updated: ago(3), step: "stopped", forced: true, by: "watchdog", why: WINDOW_UP });
    windowIs(sleeper().pid!);
    const said = () => { tick(); return (read(data("watch.json")).runs as { id: string; what: string }[]).find(r => r.id === "W-unrung-heal")!.what; };
    const what = said();
    expect(what).toContain(WINDOW_UP);
    expect(what).toContain("close it and press Start the PM on the board");
    expect(what).not.toContain("ringmaster pm");
    // with no window there, as before
    fs.rmSync(state + "/pm-start.json");
    expect(said()).toContain("or start it with ringmaster pm --continue");
  });
});

describe("healPlan: how long a PM window is waited for", () => {
  const gone = { can: false, gone: true, why: "the PM's process (pid 10) is gone" };
  const now = Date.parse("2026-12-24T12:00:00Z");
  const plan = (o: object = {}) => healPlan({
    left: [{ id: "D1", text: "Good", at: now - 8 * MIN }], onQueue: new Set(["D1"]), heal: { tried: {}, restarts: [], last: null },
    restart: null, rings: gone, terminal: "ghostty", window: { pid: 20, start: "7", ageS: 60 }, now, ...o,
  } as never);
  const open = (ageS: number) => ({ window: { pid: 20, start: "7", ageS } });

  it(`under ${WINDOW_WAIT_MIN} min: nothing done but a log line, once for each window`, () => {
    const p = plan(open(WINDOW_WAIT_MIN * 60 - 1));
    expect(p).toMatchObject({ launch: null, alarm: null, left: [{ id: "D1" }], log: expect.stringContaining("pid 20") });
    expect(plan({ heal: p.heal })).toMatchObject({ launch: null, alarm: null, log: "" });
    // another window is another wait
    expect(plan({ heal: p.heal, window: { pid: 21, start: "9", ageS: 5 } }).log).toContain("pid 21");
  });
  it(`from ${WINDOW_WAIT_MIN} min: the alarm, no window opened and nothing counted as a restart; closed, the next look opens one`, () => {
    const waited = plan().heal;
    const p = plan({ heal: waited, ...open(WINDOW_WAIT_MIN * 60) });
    expect(p).toMatchObject({ launch: null, alarm: { id: "W-unrung-heal" }, heal: { tried: {}, restarts: [] } });
    expect(p.alarm!.what).toContain(`a PM window has been open ${WINDOW_WAIT_MIN} min with no PM in it`);
    expect(p.alarm!.what).toContain("or close it: the watchdog opens a fresh one at its next check");
    expect(p.alarm!.what).not.toContain("ringmaster pm");
    expect(plan({ heal: p.heal, window: null })).toMatchObject({ launch: { ids: ["D1"], gone: true }, alarm: null });
  });
  it("past the wait with no restart left to give: the alarm doesn't promise a fresh window", () => {
    for (const o of [{ heal: { tried: { D1: now - MIN }, restarts: [], last: null } }, { heal: { tried: {}, restarts: [now - MIN, now - 2 * MIN], last: null } }, { terminal: "" }]) {
      const p = plan({ ...o, ...open(600) });
      expect(p.launch).toBeNull();
      expect(p.alarm!.what).toContain("close it and press Start the PM on the board");
    }
  });
  it("a window whose PM is up but can't ring isn't coming up: that PM is restarted, as before", () => {
    expect(plan({ rings: { can: false, gone: false, why: "its doorbell's last beat was 3 min ago" } }).launch).toMatchObject({ ids: ["D1"], gone: false });
  });
});

describe("a restart whose opener failed", () => {
  const go = () => ({ state, project: repo, name: "proj", pid: 1, start: "1", path: process.env.PATH!, terminal: "ghostty", ringmaster: dir + "/ringmaster", fresh: () => false });
  /** The PM being restarted ends at its SIGTERM (pid 1 is never signalled); `opens`: what the opener does before it fails. */
  const world = (opens: (cmd: string[]) => Promise<void>) => {
    let now = Date.now(), ended = false;
    return {
      ...realWorld, now: () => now, sleep: async (ms: number) => { now += ms; }, kill: () => { ended = true; }, alive: () => !ended,
      run: async (args: string[]) => { await opens(args.slice(args.indexOf("--") + 1)); return { status: -1, error: "no answer in 5 s", handle: "" }; },
      mtime: () => 0, paste: async () => false,
    } as never;
  };
  /** The window itself: the real core/pm-window.sh, recording a PM that never finishes its sync. */
  const comesUp = async ([cmd, ...args]: string[]) => {
    procs.push(spawn(cmd, args, { stdio: "ignore" }));
    await until(() => fs.existsSync(dir + "/ran"));
  };
  const SHUT = "The fresh PM's window didn't open (no answer in 5 s): start it with ringmaster pm";
  beforeEach(() => {
    write(dir + "/ringmaster", `#!/bin/sh\necho up > ${dir}/ran\nexec sleep 60\n`);
    fs.chmodSync(dir + "/ringmaster", 0o755);
  });

  it.each([
    ["Restart anyway", (w: never) => forceRestart(go(), w)],
    ["the watchdog's restart", (w: never) => healRestart({ ...go(), gone: true, tmux: null, handoff: repo + "/PM-HANDOFF.md" }, w)],
  ])("%s, its window up: look at that window, as Start the PM says", async (_, restart) => {
    await restart(world(comesUp));
    expect(readRestart(state)).toMatchObject({ step: "stopped", why: WINDOW_UP });
  });
  it("no window, or one that has closed: start it with ringmaster pm, as before", async () => {
    await forceRestart(go(), world(async () => {}));
    expect(readRestart(state)!.why).toBe(SHUT);
    await forceRestart(go(), world(async cmd => { await comesUp(cmd); await end(procs.at(-1)!); }));
    expect(readRestart(state)!.why).toBe(SHUT);
  });
  it("an earlier window still there isn't this restart's", async () => {
    windowIs(sleeper().pid!);
    await forceRestart(go(), world(async () => {}));
    expect(readRestart(state)!.why).toBe(SHUT);
  });
});

describe("ringmaster sync", () => {
  it("refuses a copy missing the scripts a restart opens its window with", { timeout: 60_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    g("rm", "-q", "core/pm-window.sh", "core/open-window");
    g("commit", "-qm", "gone");
    const r = spawnSync(BIN, ["sync"], { env: env({ RINGMASTER_SOURCE: src }), encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("core/pm-window.sh missing");
    expect(r.stderr).toContain("core/open-window missing");
    expect(fs.existsSync(dir + "/h/current")).toBe(false);
  });
});
