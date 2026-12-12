// T516 (D-T516): a bench never closes the PC on its own. It waits for an empty PC with the gate free, however long, so
// other jobs keep starting; once empty it takes every slot at once and runs alone. A PC side that still finds a job from
// elsewhere lets go (BENCH_BUSY) and the laptop waits again. Only --close-pc (a member's needs its brief's
// `Bench: close-pc`) holds the gate at once. And (T514) a few-file run never waits for a full-suite place. The PC's slot
// locks run in bash under a fake home (test/helpers/heavy-slots.ts); the laptop's side (acquire) in this process.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { acquire, BENCH_BUSY, BENCH_BUSY_MARK, closePcRefusal, holders, mainBrief, parseArgs, trySlot } from "../core/heavy.mjs";
// @ts-ignore
import { briefFile } from "../core/self-review.mjs";
import { slotLocks } from "./helpers/heavy-slots";

describe("the PC's side: a bench waits for an empty PC (slotLockLines)", () => {
  const s = slotLocks();
  const { job, started, stop, until, wait, held } = s;

  it("jobs keep starting while the bench waits; it takes the PC whole once empty, and runs alone", { timeout: 20_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 2 });
    await until(() => started().includes("s1"));
    const b = job("b", { kind: "bench", slots: 2, tryFor: 60 });
    await until(() => b.err.includes("this bench is waiting for the pc to be empty"));
    // the gate is free: a suite arriving now starts on the free slot
    const s2 = job("s2", { kind: "suite", slots: 2 });
    await until(() => started().includes("s2"));
    stop("s1"); await s1.done;
    await wait(1500);
    expect(started()).toEqual(["s1", "s2"]); // s2 still runs: not empty yet
    stop("s2"); await s2.done;
    await until(() => started().includes("b"));
    expect(b.err).toContain("the pc is empty; this bench has it whole");
    expect([held(0), held(1)]).toEqual([true, true]);
    // alone: a suite now waits for it
    const s3 = job("s3", { kind: "suite", slots: 2 });
    await wait(2600);
    expect(started()).toEqual(["s1", "s2", "b"]);
    stop("b"); await b.done;
    await until(() => started().includes("s3"));
    stop("s3"); await s3.done;
  });

  it("still busy after its try, it never takes the gate: it says so, exits BENCH_BUSY holding nothing, and jobs go on starting", { timeout: 20_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 2 });
    await until(() => started().includes("s1"));
    const b = job("b", { kind: "bench", slots: 2, tryFor: 2 });
    const code = await b.done;
    expect(code).toBe(BENCH_BUSY);
    expect(b.err).toContain(BENCH_BUSY_MARK);
    expect(started()).toEqual(["s1"]); // its command never ran
    expect(held(1)).toBe(false);
    const s2 = job("s2", { kind: "suite", slots: 2 });
    await until(() => started().includes("s2"));
    for (const n of ["s1", "s2"]) stop(n);
    await Promise.all([s1.done, s2.done]);
  });

  it("--close-pc holds the gate at once: nothing new starts, and it runs when the running jobs end", { timeout: 20_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 2 });
    await until(() => started().includes("s1"));
    const b = job("b", { kind: "bench", slots: 2, closePc: true });
    await until(() => b.err.includes("this bench has the pc next; waiting for its jobs to end"));
    const s2 = job("s2", { kind: "suite", slots: 2 });
    await wait(2600);
    expect(started()).toEqual(["s1"]);
    expect(s2.err).toContain("waiting for the pc: a bench is next: ringmaster heavy b (bench) since");
    stop("s1"); await s1.done;
    await until(() => started().includes("b"));
    await wait(1200);
    expect(started()).toEqual(["s1", "b"]);
    stop("b"); await b.done;
    await until(() => started().includes("s2"));
    stop("s2"); await s2.done;
  });

  it("a waiting bench steps aside for a --close-pc bench waiting for the gate (next.lock)", { timeout: 20_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 2 });
    await until(() => started().includes("s1"));
    const c = job("C", { kind: "bench", slots: 2, closePc: true });
    await until(() => c.err.includes("this bench has the pc next"));
    const b = job("B", { kind: "bench", slots: 2, tryFor: 60 });
    await until(() => b.err.includes("waiting for the pc to be empty"));
    stop("s1"); await s1.done;
    await until(() => started().includes("C"));
    await wait(1500);
    expect(started()).toEqual(["s1", "C"]);
    stop("C"); await c.done;
    await until(() => started().includes("B"));
    stop("B"); await b.done;
  });

  it("a few-file run takes a free slot while every full-suite place is held", { timeout: 15_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 3, cap: 1 });
    await until(() => started().includes("s1"));
    const s2 = job("s2", { kind: "suite", slots: 3, cap: 1 });
    const f1 = job("f1", { kind: "files", slots: 3, cap: 2 });
    await until(() => started().includes("f1"));
    await wait(1200);
    expect(started()).toEqual(["s1", "f1"]);
    expect(s2.err).toContain("1 suite jobs already run on the pc (its cap)");
    for (const n of ["s1", "s2", "f1"]) stop(n);
    await Promise.all([s1.done, s2.done, f1.done]);
  });
});

describe("the laptop's side: a bench waits for an empty machine (acquire)", () => {
  let dir: string;
  const keep: Record<string, string | undefined> = {};
  const ENV = ["HEAVY_LOCK_DIR", "HEAVY_POLL_MS", "HEAVY_WAIT"];
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t516-laptop-"));
    for (const k of ENV) keep[k] = process.env[k];
    Object.assign(process.env, { HEAVY_LOCK_DIR: dir, HEAVY_POLL_MS: "50" });
    delete process.env.HEAVY_WAIT;
  });
  afterEach(() => {
    for (const k of ENV) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const slots = () => 2;

  it("other jobs take slots while it waits, past HEAVY_WAIT; it gets every slot once they're all free", { timeout: 15_000 }, async () => {
    process.env.HEAVY_WAIT = "1"; // caps other jobs' waits, never a bench's wait for an empty machine
    const s1 = trySlot("pc", 2, "s1");
    expect(s1).not.toBeNull();
    let got: any = null;
    const bench = acquire(["pc"], slots, "perf", true).then((g: any) => (got = g));
    await sleep(300);
    // the gate is free: another job gets the other slot
    const s2 = trySlot("pc", 2, "s2");
    expect(s2).not.toBeNull();
    s1.release(); await sleep(1500);
    expect(got).toBeNull();
    // still free for others, a second and a half past HEAVY_WAIT
    const s3 = trySlot("pc", 2, "s3");
    expect(s3).not.toBeNull();
    s2.release(); await sleep(200);
    expect(got).toBeNull();
    s3.release();
    await bench;
    expect(got.machine).toBe("pc");
    expect(holders("pc", 2)).toContain("next: perf, a bench, for the whole machine");
    expect(trySlot("pc", 2, "s4")).toBeNull();
    got.release();
    const s4 = trySlot("pc", 2, "s4");
    expect(s4).not.toBeNull();
    s4.release();
  });

  it("--close-pc holds the gate at once, so nothing new starts, and waits for the running job", { timeout: 15_000 }, async () => {
    // its wait holding the gate blocks this process (a flock -w), so the slot's holder and the job that tries the gate
    // meanwhile are processes of their own: slot 0 held for 2 s; at 0.8 s, a try at the gate for 0.5 s
    fs.writeFileSync(dir + "/heavy-pc.who", "s1 (pid 1, since 10:00:00)\n");
    const holder = spawn("flock", [dir + "/heavy-pc.lock", "sleep", "2"], { stdio: "ignore" });
    await sleep(200);
    const probe = spawn("sh", ["-c", `sleep 0.8; flock -w 0.5 '${dir}/heavy-pc.gate' true; echo $? > '${dir}/probe'`], { stdio: "ignore" });
    const probed = new Promise((r) => probe.on("exit", r));
    const t0 = Date.now();
    const got: any = await acquire(["pc"], slots, "perf", true, { closePc: true });
    expect(Date.now() - t0).toBeGreaterThan(1500);
    await probed;
    expect(fs.readFileSync(dir + "/probe", "utf8").trim()).toBe("1"); // the gate was held
    got.release(); holder.kill();
  });
});

describe("--later, --close-pc and --card (parseArgs)", () => {
  it("are switches and a flag before the command, on a bench only", () => {
    expect(parseArgs(["b", "--kind", "bench", "--on", "pc", "--later", "--card", "T318", "node", "bench.mjs"])).toMatchObject({ kind: "bench", on: "pc", later: true, card: "T318", cmd: ["node", "bench.mjs"] });
    expect(parseArgs(["b", "--kind", "bench", "--close-pc", "node", "x"])).toMatchObject({ closePc: true, cmd: ["node", "x"] });
    // after the command starts they're the command's
    expect(parseArgs(["b", "--kind", "bench", "node", "--later"]).cmd).toEqual(["node", "--later"]);
    expect(() => parseArgs(["b", "--kind", "suite", "--later", "x"])).toThrow("--later is for a bench");
    expect(() => parseArgs(["b", "--close-pc", "x"])).toThrow("--close-pc is for a bench");
    expect(() => parseArgs(["b", "--kind", "bench", "--later", "--close-pc", "x"])).toThrow("don't go together");
    expect(() => parseArgs(["b", "--kind", "bench", "--later", "--on", "laptop", "x"])).toThrow("runs on the PC");
    expect(() => parseArgs(["b", "--kind", "bench", "--card", "T1", "x"])).toThrow("--card goes with --later");
  });
});

describe("closePcRefusal: a member's --close-pc needs its brief's Bench: close-pc line", () => {
  const briefs: Record<string, string> = { T318: "# T318\n\nBench: close-pc\n", T9: "# T9\n\nNo bench line.\n" };
  const briefOf = (id: string) => briefs[id] ?? "";
  it("refuses a member whose card's brief has no line, and says to use --later", async () => {
    const no = await closePcRefusal({ closePc: true }, { branch: "t9-speed", member: true, briefOf });
    expect(no).toContain('"Bench: close-pc"');
    expect(no).toContain("T9: none");
    expect(no).toContain("--later");
    expect(await closePcRefusal({ closePc: true }, { branch: "scratch", member: true, briefOf })).toContain("this branch names no card");
  });
  it("refuses a member's bench with neither --later nor --close-pc (it would hold its Bash call for hours); a later bench's own run goes through", async () => {
    const no = await closePcRefusal({ kind: "bench" }, { branch: "t9-speed", member: true, briefOf });
    expect(no).toContain("a member's bench goes --later");
    expect(await closePcRefusal({ kind: "bench" }, { branch: "t9-speed", member: true, briefOf, later: "T9" })).toBe("");
    expect(await closePcRefusal({ kind: "bench", later: true }, { branch: "t9-speed", member: true, briefOf })).toBe("");
    expect(await closePcRefusal({ kind: "bench" }, { branch: "t9-speed", member: false, briefOf })).toBe("");
  });
  it("lets through a member whose brief has it, the PM, and a run without --close-pc", async () => {
    expect(await closePcRefusal({ closePc: true }, { branch: "t318-fps", member: true, briefOf, later: "" })).toBe("");
    expect(await closePcRefusal({ closePc: true }, { branch: "t9-speed", member: false, briefOf })).toBe("");
    expect(await closePcRefusal({}, { branch: "t9-speed", member: true, briefOf })).toBe("");
  });
  it("reads the brief from the main checkout's tasks folder only: the line, no line, no brief (T518)", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "t518-brief-"));
    const tasks = path.join(root, "private", "tasks"), tree = path.join(root, "team", "eng1", "private", "tasks");
    fs.mkdirSync(tasks, { recursive: true }); fs.mkdirSync(tree, { recursive: true });
    fs.writeFileSync(path.join(tasks, "T318-fps.md"), "# T318\n\nBench: close-pc\n");
    fs.writeFileSync(path.join(tasks, "T9-speed.md"), "# T9\n\nNo bench line.\n");
    // a worktree's copy with the line is never read
    fs.writeFileSync(path.join(tree, "T9-speed.md"), "# T9\n\nBench: close-pc\n");
    try {
      expect(mainBrief("T318", briefFile, tasks)).toContain("Bench: close-pc");
      expect(mainBrief("T7", briefFile, tasks)).toBe("");
      expect(mainBrief("T318", briefFile, "")).toBe("");
      expect(await closePcRefusal({ closePc: true }, { branch: "t318-fps", member: true, tasks })).toBe("");
      expect(await closePcRefusal({ closePc: true }, { branch: "t9-speed", member: true, tasks })).toContain("T9: none");
      expect(await closePcRefusal({ closePc: true }, { branch: "t7-gone", member: true, tasks })).toContain("T7: none");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
