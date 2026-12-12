// T614: the unrung-answer alarm heals itself. Past UNRUNG_MIN the watchdog clears an answer whose item left the queue,
// leaves a slow PM alone, and restarts a PM that can't ring (gone, or its doorbell not loaded or silent) through
// pm-restart.json, capped one restart per answer and two an hour; W-unrung-heal says when healing fails. The world is
// faked throughout: no process is ended, no window opened.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEAT_MS, BEAT_STALE_MS, HEAL_WAIT_MIN, HOUR_CAP, healFile, healPlan, pmRings, queueIds, readHeal } from "../core/doorbell-check.mjs";
import { FRESH_MS, HEAL_HANDOFF_MS, PICKUP_MS, TERM_MS, healRestart, healStarted, readRestart, restartRunning } from "../core/pm-restart.mjs";
import { CORE, data, env, read, state as hstate, write } from "./helpers/harness";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t614-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const NOW = Date.parse("2026-12-12T12:00:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v) + "\n"); };
const st = () => dir + "/state";
// pid 10 is alive, every other pid gone
const procs = { alive: (pid: number) => pid === 10 };
const pmAt = NOW - 60 * MIN;
const livePm = () => put(st() + "/pm.json", { pid: 10, start: "5000", at: iso(pmAt) });
const ans = (id: string, minsAgo = 6) => ({ id, text: "Good", at: NOW - minsAgo * MIN });
const empty = { tried: {}, restarts: [], last: null };
const can = { can: true };
const gone = { can: false, gone: true, why: "the PM's process (pid 10) is gone" };
const hookless = { can: false, gone: false, why: "its doorbell's last beat was 3 min ago" };
const plan = (o: Partial<Parameters<typeof healPlan>[0]> = {}) => healPlan({
  left: [ans("D1")], onQueue: new Set(["D1", "D2", "D3"]), heal: empty, restart: null, rings: gone, terminal: "ghostty", now: NOW, ...o,
});

describe("pmRings: whether the PM can ring (T614 step 1)", () => {
  it("gone: no record of its process, or the process has ended", () => {
    expect(pmRings(st(), procs, NOW, dir + "/h")).toMatchObject({ can: false, gone: true, why: expect.stringContaining("no record") });
    put(st() + "/pm.json", { pid: 11, start: "5000", at: iso(pmAt) });
    expect(pmRings(st(), procs, NOW, dir + "/h")).toMatchObject({ can: false, gone: true, why: "the PM's process (pid 11) is gone" });
  });
  it("alive with its doorbell beating: can ring (a slow PM is never restarted)", () => {
    livePm();
    put(st() + "/doorbell.json", { version: "v1", live: true, at: iso(pmAt + MIN), beat: iso(NOW - BEAT_MS) });
    expect(pmRings(st(), procs, NOW, dir + "/h")).toEqual({ can: true });
  });
  it("a stale beat beside a live process: hooks not loaded", () => {
    livePm();
    put(st() + "/doorbell.json", { version: "v1", live: true, at: iso(pmAt + MIN), beat: iso(NOW - BEAT_STALE_MS) });
    expect(pmRings(st(), procs, NOW, dir + "/h")).toMatchObject({ can: false, gone: false, why: "its doorbell's last beat was 2 min ago" });
  });
  it("no doorbell version: hooks not loaded", () => {
    livePm();
    expect(pmRings(st(), procs, NOW, dir + "/h")).toMatchObject({ can: false, gone: false, why: expect.stringContaining("no version") });
  });
  it("a doorbell behind the harness: hooks not loaded", () => {
    livePm();
    const h = dir + "/h";
    put(`${h}/releases/aaa/doorbell/hooks/a.ts`, "old");
    put(`${h}/releases/bbb/doorbell/hooks/a.ts`, "new");
    fs.symlinkSync(`${h}/releases/bbb`, `${h}/current`);
    // a doorbell from before the beat, behind: can't ring
    put(st() + "/doorbell.json", { version: "aaa", at: iso(pmAt + MIN) });
    expect(pmRings(st(), procs, NOW, h)).toMatchObject({ can: false, gone: false, why: "its doorbell is older than the harness" });
  });
  it("review 1: a fresh beat can ring, behind or not (a release-folder doorbell after this merge beats on until the PM restarts)", () => {
    livePm();
    const h = dir + "/h";
    put(`${h}/releases/aaa/doorbell/hooks/a.ts`, "old");
    put(`${h}/releases/bbb/doorbell/hooks/a.ts`, "new");
    fs.symlinkSync(`${h}/releases/bbb`, `${h}/current`);
    put(st() + "/doorbell.json", { version: "aaa", at: iso(pmAt + MIN), beat: iso(NOW - BEAT_MS) });
    expect(pmRings(st(), procs, NOW, h)).toEqual({ can: true });
  });
  it("review 1: a doorbell.json read mid-write (empty, half a line) is unknown: no restart of a live PM", () => {
    livePm();
    for (const torn of ["", '{"version":"v1","li', "null x"]) {
      fs.writeFileSync(st() + "/doorbell.json", torn);
      expect(pmRings(st(), procs, NOW, dir + "/h")).toEqual({ can: true, unknown: true });
      expect(plan({ rings: pmRings(st(), procs, NOW, dir + "/h") }).launch).toBeNull();
    }
  });
  it("no beat field (a doorbell from before the beat): loaded when doorbell.json was written after the PM started, so an upgrade restarts nobody", () => {
    livePm();
    put(st() + "/doorbell.json", { version: "v1", at: iso(pmAt + MIN) });
    expect(pmRings(st(), procs, NOW, dir + "/h")).toEqual({ can: true });
    // written before this PM process started: never loaded in it
    put(st() + "/doorbell.json", { version: "v1", at: iso(pmAt - MIN) });
    expect(pmRings(st(), procs, NOW, dir + "/h")).toMatchObject({ can: false, gone: false, why: "its doorbell hasn't loaded since the PM started" });
  });
});

describe("healPlan: the decision at 5 min unrung (Done 1)", () => {
  it("question gone: the answer's item left the queue, so its mark clears, no restart, no alarm", () => {
    const p = plan({ left: [ans("D9")] });
    expect(p).toMatchObject({ left: [], alarm: null, launch: null });
    // beside one still on the queue, only that one stays marked
    expect(plan({ left: [ans("D9"), ans("D1")] }).left.map(a => a.id)).toEqual(["D1"]);
    put(dir + "/q.json", { decide: [{ id: "D1" }], look: [{ id: "L2" }], run: [{ id: "W-x" }] });
    expect([...queueIds(dir + "/q.json")]).toEqual(["D1", "L2", "W-x"]);
  });
  it("a PM that can ring: no restart, W-unrung stays as today", () => {
    expect(plan({ rings: can })).toMatchObject({ left: [ans("D1")], alarm: null, launch: null, heal: empty });
  });
  it("a PM gone, or with its hooks not loaded: restart, recorded against the caps", () => {
    expect(plan().launch).toEqual({ ids: ["D1"], why: gone.why, gone: true });
    const p = plan({ rings: hookless });
    expect(p.launch).toEqual({ ids: ["D1"], why: hookless.why, gone: false });
    expect(p.alarm).toBeNull();
    expect(p.heal).toEqual({ tried: { D1: NOW }, restarts: [NOW], last: { at: NOW, ids: ["D1"], why: hookless.why } });
  });
  it("never while any restart runs, manual or its own (Done 2)", () => {
    const running = { at: iso(NOW - 1000), updated: iso(NOW - 1000), step: "asked" };
    expect(plan({ restart: running })).toMatchObject({ launch: null, alarm: null });
    expect(plan({ restart: { ...running, step: "handoff", forced: true, by: "watchdog" } })).toMatchObject({ launch: null, alarm: null });
    // a stale one (nobody's for a minute) holds nothing
    const old = iso(NOW - PICKUP_MS - 1);
    expect(plan({ restart: { at: old, updated: old, step: "asked" } }).launch).not.toBeNull();
  });
});

describe("caps (Done 3)", () => {
  it("one restart per answer id: a second is refused, with the alarm", () => {
    const first = plan();
    const after = { ...first.heal, last: null };
    const p = plan({ heal: after, now: NOW + 10 * MIN });
    expect(p.launch).toBeNull();
    expect(p.alarm).toMatchObject({ id: "W-unrung-heal", what: expect.stringContaining("has had its one restart") });
  });
  it("two an hour across answers: a third answer's restart is refused until the hour rolls on", () => {
    let h = plan({ left: [ans("D1")] }).heal;
    h = plan({ left: [ans("D2")], heal: { ...h, last: null }, now: NOW + 10 * MIN }).heal;
    expect(h.restarts).toHaveLength(HOUR_CAP);
    const p = plan({ left: [ans("D3")], heal: { ...h, last: null }, now: NOW + 20 * MIN });
    expect(p.launch).toBeNull();
    expect(p.alarm?.what).toContain("2 times in the last hour");
    // an hour after the first, one more may go
    expect(plan({ left: [ans("D3")], heal: { ...h, last: null }, now: NOW + 61 * MIN }).launch).toMatchObject({ ids: ["D3"] });
  });
  it("kept in the state folder, so a restart (or a new watchdog) doesn't reset them", () => {
    const p = plan();
    put(healFile(st()), p.heal);
    expect(readHeal(st())).toEqual(p.heal);
    expect(plan({ heal: { ...readHeal(st()), last: null }, now: NOW + MIN }).launch).toBeNull();
    expect(readHeal(dir + "/none")).toEqual(empty);
  });
  it("no terminal in the machine config: refused, with the alarm", () => {
    expect(plan({ terminal: "" })).toMatchObject({ launch: null, alarm: { what: expect.stringContaining("no terminal") } });
  });
});

describe("the failure alarm, W-unrung-heal (Done 5)", () => {
  const healed = plan().heal;
  const rec = (o: object) => ({ at: iso(NOW), updated: iso(NOW + 2 * MIN), forced: true, by: "watchdog", handoff: "skipped, the PM was gone", ...o });
  const later = (o: Partial<Parameters<typeof healPlan>[0]>) => plan({ heal: healed, now: NOW + 3 * MIN, ...o });
  it("the restart stopped: says what was tried and why", () => {
    const a = later({ restart: rec({ step: "stopped", why: "The fresh PM's window didn't open (no display)" }) }).alarm;
    expect(a).toMatchObject({ id: "W-unrung-heal", auto: "watchdog", title: "The PM couldn't be restarted to ring D1" });
    expect(a!.what).toContain("restarted the PM at");
    expect(a!.what).toContain("because the PM's process (pid 10) is gone");
    expect(a!.what).toContain("the restart stopped: The fresh PM's window didn't open (no display)");
  });
  it("the restart timed out: went silent mid-step", () => {
    const old = iso(NOW + 3 * MIN - PICKUP_MS - 1);
    expect(later({ restart: rec({ step: "opening", updated: old }) }).alarm!.what).toContain("went silent at its opening step");
  });
  it("the fresh PM never came up: the record's reason (no fresh PM within its time)", () => {
    const why = `The window opened but no fresh PM started within ${FRESH_MS / 1000} s: look at its window`;
    expect(later({ restart: rec({ step: "stopped", why }) }).alarm!.what).toContain(why);
  });
  it("the fresh PM came up logged out, or its process ended (a usage limit): the reason given", () => {
    expect(later({ restart: rec({ step: "done" }), rings: can, login: { id: "W-pm-login" } }).alarm!.what).toContain("logged out");
    expect(later({ restart: rec({ step: "done" }), rings: gone }).alarm!.what).toContain("its process ended");
  });
  it(`still unrung ${HEAL_WAIT_MIN} min after a done restart; quiet before`, () => {
    const done = rec({ step: "done", updated: iso(NOW + MIN) });
    expect(later({ restart: done, rings: can, now: NOW + MIN + (HEAL_WAIT_MIN - 1) * MIN })).toMatchObject({ alarm: null, launch: null });
    expect(later({ restart: done, rings: can, now: NOW + MIN + HEAL_WAIT_MIN * MIN }).alarm!.what).toContain(`D1 still unrung ${HEAL_WAIT_MIN} min after the restart finished`);
  });
  it("a cap blocking a restart raises it (above); it clears once the answer rings or is answered", () => {
    const stopped = rec({ step: "stopped", why: "x" });
    expect(later({ restart: stopped }).alarm).not.toBeNull();
    expect(later({ restart: stopped, left: [] }).alarm).toBeNull();
  });
});

describe("healRestart: the handoff with a timeout, then the forced restart (Done 2, 4)", () => {
  // a fake world: a clock that sleep moves on, a PM process ended by SIGTERM, a window that opens, a fresh PM
  const world = (o: { written?: number | null; paste?: boolean } = {}) => {
    let now = NOW, ended = false, opened = false, mtime = 1000;
    const calls: string[] = [];
    const w = {
      now: () => now,
      sleep: async (ms: number) => { now += ms; if (o.written != null && now - NOW >= o.written) mtime = now; },
      kill: (pid: number, sig: string) => { calls.push(`kill ${pid} ${sig}`); ended = true; },
      alive: () => !ended,
      run: async (args: string[]) => { calls.push(`open ${args.at(-1)}`); opened = true; return { status: 0, error: "", handle: "unit proj-pm-1" }; },
      mtime: () => mtime,
      paste: async (_t: object, text: string) => { calls.push(`paste ${text.slice(0, 20)}`); return o.paste ?? true; },
    };
    return { w, calls, fresh: () => opened, at: () => now };
  };
  const o = (x: object) => ({ state: st(), project: dir, name: "proj", pid: 10, start: "5000", path: "/bin", terminal: "ghostty", ringmaster: "/rm", handoff: dir + "/PM-HANDOFF.md", gone: false, tmux: { server: "rm", session: "pm" }, ...x });

  it("the watchdog's first write is a running restart, so Restart PM is refused and no second one starts", () => {
    healStarted(st(), true, NOW);
    const r = readRestart(st());
    expect(r).toMatchObject({ step: "handoff", forced: true, by: "watchdog" });
    expect(restartRunning(r, NOW + 1000)).toBe(true);
    expect(plan({ restart: r, now: NOW + 1000 }).launch).toBeNull();
  });
  it("a live PM in tmux is asked for its handoff; once written, the restart goes on", async () => {
    const f = world({ written: 20_000 });
    const seen: (string | undefined)[] = [];
    const sleep = f.w.sleep;
    f.w.sleep = async (ms: number) => { seen.push(readRestart(st())?.step); await sleep(ms); };
    await healRestart({ ...o({}), fresh: f.fresh }, f.w as never);
    expect(f.calls[0]).toMatch(/^paste Your doorbell/);
    expect(seen[0]).toBe("handoff");
    expect(f.calls).toContain("kill 10 SIGTERM");
    expect(readRestart(st())).toMatchObject({ step: "done", forced: true, by: "watchdog", handoff: "written" });
    // it went on at the write, not at the timeout
    expect(f.at() - NOW).toBeLessThan(HEAL_HANDOFF_MS);
  });
  it(`no handoff within ${HEAL_HANDOFF_MS / 60_000} min: the restart goes on without it`, async () => {
    const f = world({ written: null });
    await healRestart({ ...o({}), fresh: f.fresh }, f.w as never);
    expect(readRestart(st())).toMatchObject({ step: "done", handoff: expect.stringContaining("not written within 3 min") });
    expect(f.calls).toContain("kill 10 SIGTERM");
    expect(f.at() - NOW).toBeGreaterThanOrEqual(HEAL_HANDOFF_MS);
  });
  it("a gone PM: no handoff and no signal (its pid may be another process's now), just the fresh window", async () => {
    const f = world();
    await healRestart({ ...o({ gone: true }), fresh: f.fresh }, f.w as never);
    expect(f.calls).toEqual(["open pm"]);
    expect(readRestart(st())).toMatchObject({ step: "done", handoff: "skipped, the PM was gone" });
  });
  it("review 1: a PM whose process ends during the handoff gets no signal (its pid may be reused): only the window", async () => {
    const f = world({ written: null });
    const sleep = f.w.sleep;
    let ended = false;
    f.w.sleep = async (ms: number) => { await sleep(ms); ended = true; };
    const alive = f.w.alive;
    f.w.alive = () => !ended && alive();
    await healRestart({ ...o({}), fresh: f.fresh }, f.w as never);
    expect(f.calls.filter(c => c.startsWith("kill"))).toEqual([]);
    expect(f.calls).toContain("open pm");
    expect(readRestart(st())).toMatchObject({ step: "done" });
  });
  it("no tmux, or a paste refused: no handoff, the restart goes on", async () => {
    let f = world();
    await healRestart({ ...o({ tmux: null }), fresh: f.fresh }, f.w as never);
    expect(readRestart(st())).toMatchObject({ step: "done", handoff: expect.stringContaining("no tmux") });
    f = world({ paste: false });
    await healRestart({ ...o({}), fresh: f.fresh }, f.w as never);
    expect(readRestart(st())).toMatchObject({ step: "done", handoff: expect.stringContaining("couldn't be sent") });
  });
  it("a fresh PM that never comes up: stopped, with why (for the alarm)", async () => {
    const f = world();
    await healRestart({ ...o({ gone: true }), fresh: () => false }, f.w as never);
    expect(readRestart(st())).toMatchObject({ step: "stopped", by: "watchdog", why: expect.stringContaining("no fresh PM started") });
    expect(TERM_MS).toBeGreaterThan(0);
  });
});

describe("the watchdog (Done 1, 2, 5 end to end, the restart stubbed)", () => {
  const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();
  const stub = () => hstate + "/heal-stub.json";
  const tick = (extra: Record<string, string> = {}) => {
    const r = spawnSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: hstate + "/locks", RINGMASTER_HEAL_STUB: stub(), ...extra }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    return read(data("watch.json")).runs as { id: string; what: string }[];
  };
  const unrung = (id: string) => {
    write(data("decisions-answers.json"), { [id]: "Good" });
    fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ v: 1, at: ago(8), kind: "answer", id, text: "Good" }) + "\n");
  };
  const pmGone = () => write(hstate + "/pm.json", { pid: 999_999_999, start: "1", at: ago(60) });

  it("question gone: no alarm, no restart", () => {
    unrung("D-T365-merge");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    pmGone();
    const runs = tick();
    expect(runs.filter(r => r.id.startsWith("W-unrung"))).toEqual([]);
    expect(fs.existsSync(stub())).toBe(false);
  });
  it("a gone PM: restarted once (the record running, the caps kept); the next tick starts none", () => {
    unrung("D-T365-merge");
    write(data("decisions.json"), { decide: [{ id: "D-T365-merge" }], look: [], run: [] });
    pmGone();
    const machine = env().RINGMASTER_CONFIG;
    write(machine, { terminal: "ghostty" });
    let runs = tick();
    // W-unrung stays up while it heals
    expect(runs.map(r => r.id)).toContain("W-unrung");
    expect(runs.map(r => r.id)).not.toContain("W-unrung-heal");
    expect(read(stub())).toMatchObject({ gone: true, tmux: null, pid: 999_999_999, terminal: "ghostty" });
    expect(readRestart(hstate)).toMatchObject({ step: "ending", forced: true, by: "watchdog" });
    expect(read(healFile(hstate)).tried).toHaveProperty("D-T365-merge");
    fs.rmSync(stub());
    runs = tick();
    expect(fs.existsSync(stub())).toBe(false);
    expect(runs.map(r => r.id)).not.toContain("W-unrung-heal");
    // the restart stops: the alarm, naming why
    write(hstate + "/pm-restart.json", { ...readRestart(hstate), step: "stopped", why: "The fresh PM's window didn't open (no display)" });
    runs = tick();
    expect(runs.find(r => r.id === "W-unrung-heal")?.what).toContain("no display");
    expect(fs.existsSync(stub())).toBe(false);
  });
});

describe("the agy/codex PM's poller beats too (core/pm-interactive.mjs)", () => {
  it("doorbell.json's beat every 30 s", async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const { startDoorbell } = await import("../core/pm-interactive.mjs");
      fs.mkdirSync(st(), { recursive: true });
      const stop = startDoorbell({ harness: "agy", state: st(), bell: dir + "/bell.jsonl", queue: dir + "/q.json", handoff: dir + "/h.md", tmux: null });
      const db = () => JSON.parse(fs.readFileSync(st() + "/doorbell.json", "utf8"));
      expect(db().beat).toBe(iso(NOW));
      vi.advanceTimersByTime(BEAT_MS);
      expect(db().beat).toBe(iso(NOW + BEAT_MS));
      expect(db().at).toBe(iso(NOW));
      stop();
    } finally { vi.useRealTimers(); }
  });
});
