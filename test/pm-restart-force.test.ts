// Restart anyway (T172): core/pm-restart.mjs. When a PM counts as stuck (stuckOf), how the board knows a pid is the PM's
// Claude (pmProcess, against a scratch /proc), and the forced restart's steps (forceRestart) against an injected world:
// signals, liveness, systemd-run and a clock, so nothing real is ended or opened.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FRESH_MS, PICKUP_MS, PROMPT_MS, TERM_MS, forceRestart, forceStopped, pmProcess, readRestart, realWorld, restartRunning, stuckOf, unitName } from "../core/pm-restart.mjs";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t172-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const NOW = Date.parse("2026-11-25T15:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

describe("stuckOf: when Restart anyway is offered", () => {
  const prompt = (ago: number, o = {}) => ({ since: NOW - ago, what: 'a question: "Deploy?"', dialog: true, ...o });
  it("at a prompt or dialog 5 minutes, not before", () => {
    expect(stuckOf(prompt(PROMPT_MS - 1000), null, NOW)).toBeNull();
    expect(stuckOf(prompt(PROMPT_MS), null, NOW)).toEqual({ why: "prompt", since: NOW - PROMPT_MS, what: 'a question: "Deploy?"', dialog: true });
    expect(stuckOf(null, null, NOW)).toBeNull();
  });
  it("an `asked` no doorbell picked up within a minute; a fresh one is still the doorbell's", () => {
    expect(stuckOf(null, { at: iso(NOW - 10_000), updated: iso(NOW - 10_000), step: "asked" }, NOW)).toBeNull();
    expect(stuckOf(null, { at: iso(NOW - PICKUP_MS), updated: iso(NOW - PICKUP_MS), step: "asked" }, NOW)).toMatchObject({ why: "unpicked", since: NOW - PICKUP_MS });
    // a doorbell that saw it late wrote stopped: not stuck by that
    expect(stuckOf(null, { at: iso(NOW - 2 * PICKUP_MS), updated: iso(NOW - PICKUP_MS), step: "stopped" }, NOW)).toBeNull();
  });
  it("never while a forced restart runs, nor while T50's is mid-handoff or mid-/clear; T50's waiting doesn't stop it", () => {
    const at = iso(NOW - 1000);
    expect(stuckOf(prompt(PROMPT_MS), { at, updated: at, step: "ending", forced: true }, NOW)).toBeNull();
    expect(stuckOf(prompt(PROMPT_MS), { at, updated: at, step: "handoff" }, NOW)).toBeNull();
    expect(stuckOf(prompt(PROMPT_MS), { at, updated: at, step: "restarting" }, NOW)).toBeNull();
    expect(stuckOf(prompt(PROMPT_MS), { at, updated: at, step: "waiting" }, NOW)).toMatchObject({ why: "prompt" });
    // a forced one gone stale (the board server died mid-way) no longer holds it off
    const old = iso(NOW - PICKUP_MS - 1);
    expect(stuckOf(prompt(PROMPT_MS), { at: old, updated: old, step: "opening", forced: true }, NOW)).toMatchObject({ why: "prompt" });
  });
  it("the forced steps count as a restart running (T50's Restart PM is refused meanwhile)", () => {
    const at = iso(NOW - 1000);
    expect(restartRunning({ at, updated: at, step: "ending" }, NOW)).toBe(true);
    expect(restartRunning({ at, updated: at, step: "opening" }, NOW)).toBe(true);
  });
});

describe("pmProcess: only the PM's own Claude", () => {
  const proc = () => dir + "/proc";
  const fake = (pid: number, o: { comm?: string; cwd?: string; argv?: string[]; env?: string[] } = {}) => {
    const d = `${proc()}/${pid}`;
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(d + "/comm", (o.comm ?? "claude") + "\n");
    fs.writeFileSync(d + "/cmdline", (o.argv ?? ["claude", "--name", "pm-proj", "--permission-mode", "auto"]).join("\0") + "\0");
    fs.writeFileSync(d + "/environ", (o.env ?? ["HOME=/h", "PATH=/a/bin:/usr/bin"]).join("\0") + "\0");
    fs.symlinkSync(o.cwd ?? dir + "/proj", d + "/cwd");
  };
  beforeEach(() => fs.mkdirSync(dir + "/proj"));
  it("claude, in the project, named the PM: its PATH", () => {
    fake(10);
    expect(pmProcess(10, dir + "/proj", "pm-proj", proc())).toEqual({ path: "/a/bin:/usr/bin" });
    fake(11, { argv: ["claude", "--name=pm-proj"], env: ["HOME=/h"] });
    expect(pmProcess(11, dir + "/proj/", "pm-proj", proc())).toEqual({ path: "" });
  });
  it("anything else is refused, saying why", () => {
    fake(20, { comm: "node" });
    fake(21, { cwd: dir });
    fake(22, { argv: ["claude", "--name", "eng1"] });
    for (const pid of [20, 21, 22]) expect(pmProcess(pid, dir + "/proj", "pm-proj", proc())).toBe(`pid ${pid} doesn't look like the PM's Claude (claude --name pm-proj in ${dir}/proj), so the board won't end it: end it in its window`);
    expect(pmProcess(23, dir + "/proj", "pm-proj", proc())).toBe("The PM's Claude (pid 23) is gone");
  });
});

describe("forceRestart: the steps", () => {
  const state = () => dir + "/state";
  /** A world where time passes only by sleeping; the PM dies `dies` ms after the signal named, if any. */
  function world(o: { dies?: { on: string; after: number } | null; run?: { status: number; error: string }; freshAfter?: number | null } = {}) {
    let now = NOW, diedAt = Infinity, freshAt = Infinity;
    const log: string[] = [], steps: string[] = [];
    const w = {
      now: () => now,
      sleep: async (ms: number) => { now += ms; const r = readRestart(state()); if (r && steps.at(-1) !== r.step) steps.push(r.step); },
      kill: (pid: number, sig: string) => { log.push(`kill ${pid} ${sig}`); if (o.dies !== null && sig === (o.dies?.on ?? "SIGTERM")) diedAt = Math.min(diedAt, now + (o.dies?.after ?? 0)); },
      alive: (pid: number, start?: string) => { log.push(`alive ${pid} ${start}`); return now < diedAt; },
      run: (args: string[]) => { log.push("systemd-run " + args.join(" ")); if (o.freshAfter !== null) freshAt = now + (o.freshAfter ?? 3000); return o.run ?? { status: 0, error: "" }; },
    };
    return { w, log, steps, fresh: () => now >= freshAt, at: () => now };
  }
  const opts = (fresh: () => boolean) => ({ state: state(), project: "/p/proj", name: "proj", pid: 42, start: "999", path: "/a/bin:/usr/bin", terminal: "ghostty", ringmaster: "/h/rm/current/bin/ringmaster", fresh });

  it("SIGTERM, the window through systemd-run outside the board, then done once a fresh PM is live", async () => {
    const t = world({ dies: { on: "SIGTERM", after: 1500 } });
    await forceRestart(opts(t.fresh), t.w);
    const kills = t.log.filter(l => l.startsWith("kill"));
    expect(kills).toEqual(["kill 42 SIGTERM"]);
    expect(t.log.find(l => l.startsWith("alive"))).toBe("alive 42 999");
    expect(t.log.filter(l => l.startsWith("systemd-run"))).toEqual([
      `systemd-run --user --collect --quiet --unit=proj-pm-${Math.floor((NOW + 2000) / 1000)} --working-directory=/p/proj --setenv=PATH=/a/bin:/usr/bin ghostty -e /h/rm/current/bin/ringmaster pm`,
    ]);
    expect(t.steps).toEqual(["ending", "opening"]);
    const r = readRestart(state());
    expect(r).toMatchObject({ step: "done", forced: true, at: iso(NOW), unit: `proj-pm-${Math.floor((NOW + 2000) / 1000)}` });
    expect(r.why).toBeUndefined();
  });
  it("SIGKILL after 10 s when SIGTERM doesn't end it", async () => {
    const t = world({ dies: { on: "SIGKILL", after: 0 } });
    await forceRestart(opts(t.fresh), t.w);
    expect(t.log.filter(l => l.startsWith("kill"))).toEqual(["kill 42 SIGTERM", "kill 42 SIGKILL"]);
    expect(t.log.find(l => l.startsWith("systemd-run"))).toContain(`--unit=proj-pm-${Math.floor((NOW + TERM_MS) / 1000)}`);
    expect(readRestart(state())?.step).toBe("done");
  });
  it("stopped, saying why: it won't die; the window won't open (nothing opened twice); no fresh PM in 90 s", async () => {
    let t = world({ dies: null });
    await forceRestart(opts(t.fresh), t.w);
    expect(readRestart(state())).toMatchObject({ step: "stopped", why: "The PM's Claude (pid 42) didn't end, even after SIGKILL: end it in its window" });
    expect(t.log.some(l => l.startsWith("systemd-run"))).toBe(false);

    t = world({ run: { status: 1, error: "Failed to start transient service unit: Unit proj-pm-1 already exists." } });
    await forceRestart(opts(t.fresh), t.w);
    expect(readRestart(state())).toMatchObject({ step: "stopped", why: "The fresh PM's window didn't open (systemd-run: Failed to start transient service unit: Unit proj-pm-1 already exists.): start it with ringmaster pm" });
    expect(t.log.filter(l => l.startsWith("systemd-run"))).toHaveLength(1);

    t = world({ freshAfter: null });
    await forceRestart(opts(t.fresh), t.w);
    const r = readRestart(state());
    expect(r).toMatchObject({ step: "stopped" });
    expect(r.why).toMatch(/^The window opened but no fresh PM started within 90 s: look at its window \(proj-pm-\d+\)$/);
    expect(t.at() - NOW).toBeGreaterThanOrEqual(FRESH_MS);
  });
  it("a PM already gone (ESRCH) goes straight on; another signal error stops it", async () => {
    let t = world();
    t.w.kill = () => { throw Object.assign(new Error("no such process"), { code: "ESRCH" }); };
    t.w.alive = () => false;
    await forceRestart(opts(t.fresh), t.w);
    expect(readRestart(state())?.step).toBe("done");
    t = world();
    t.w.kill = () => { throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); };
    await forceRestart(opts(t.fresh), t.w);
    expect(readRestart(state())).toMatchObject({ step: "stopped", why: "The board couldn't end the PM's Claude (pid 42): operation not permitted" });
  });
  it("writes `updated` as it goes, so the board sees it alive (a step not written for a minute is nobody's)", async () => {
    const t = world({ dies: { on: "SIGKILL", after: 0 }, freshAfter: 60_000 });
    let worst = 0, last = NOW;
    const sleep = t.w.sleep;
    t.w.sleep = async (ms: number) => { await sleep(ms); const r = readRestart(state()); if (r) { const u = Date.parse(r.updated); worst = Math.max(worst, u - last); last = u; } };
    await forceRestart(opts(t.fresh), t.w);
    expect(worst).toBeLessThanOrEqual(1000);
  });
});

describe("T172 review: what can go wrong after the PM is ended", () => {
  const state = () => dir + "/state";
  const go = (o = {}) => ({ state: state(), project: "/p/proj", name: "proj", pid: 42, start: "999", path: "", terminal: "ghostty", ringmaster: "rm", fresh: () => true, ...o });
  const quick = (o: Partial<typeof realWorld> = {}) => ({ now: () => NOW, sleep: async () => {}, kill: () => {}, alive: () => false, run: async () => ({ status: 0, error: "" }), ...o });
  it("the unit's name keeps only what systemd takes, so systemd-run can't refuse it once the PM is gone", async () => {
    expect(unitName("my app/ünï", NOW)).toBe(`my_app__n_-pm-${NOW / 1000}`);
    expect(unitName(".hidden", NOW)).toBe(`_hidden-pm-${NOW / 1000}`);
    const seen: string[][] = [];
    await forceRestart(go({ name: "sample game" }), quick({ run: async (a: string[]) => { seen.push(a); return { status: 0, error: "" }; } }));
    expect(seen[0]).toContain(`--unit=sample_game-pm-${NOW / 1000}`);
    expect(readRestart(state())).toMatchObject({ step: "done", unit: `sample_game-pm-${NOW / 1000}` });
  });
  it("a throw on the way ends the record stopped, saying why (the board never waits on it)", async () => {
    await forceRestart(go(), quick({ run: async () => { throw new Error("spawn systemd-run ENOENT"); } }));
    expect(readRestart(state())).toMatchObject({ step: "stopped", forced: true, why: "The restart failed: spawn systemd-run ENOENT" });
    fs.rmSync(state(), { recursive: true, force: true });
    forceStopped(state(), new Error("disk full"), NOW);
    expect(readRestart(state())).toMatchObject({ step: "stopped", forced: true, why: "The restart failed: disk full" });
  });
  it("systemd-run runs without blocking the server: its exit and first stderr line come back", async () => {
    const fake = dir + "/systemd-run";
    fs.writeFileSync(fake, "#!/bin/sh\necho \"Failed to start transient service unit: bad\" >&2\nexit 1\n", { mode: 0o755 });
    const was = process.env.RINGMASTER_SYSTEMD_RUN;
    process.env.RINGMASTER_SYSTEMD_RUN = fake;
    try {
      const p = realWorld.run(["--user"]);
      expect(p).toBeInstanceOf(Promise);
      expect(await p).toEqual({ status: 1, error: "Failed to start transient service unit: bad" });
      fs.writeFileSync(fake, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      expect(await realWorld.run([])).toEqual({ status: 0, error: "" });
    } finally { if (was === undefined) delete process.env.RINGMASTER_SYSTEMD_RUN; else process.env.RINGMASTER_SYSTEMD_RUN = was; }
  });
});
