// `ringmaster heavy` (core/heavy.mjs): the PC's slot locks, run in bash under a fake home (split from heavy.test.ts,
// T335; the 5-round bench-order test is test/heavy-bench-order-<n>.test.ts, one round a file).
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { slotLocks } from "./helpers/heavy-slots";

describe("the PC's slot locks, run in bash under a fake home", () => {
  const s = slotLocks();
  let home: string, d: string;
  beforeEach(() => ({ home, d } = s.paths()));
  const { wait, job, lockFds, ci, started, stop, held, until } = s;

  it("takes any free slot at once, not the one the laptop named, when CI holds another", async () => {
    const c = ci(0); await until(() => held(0));
    const j = job("a", { kind: "suite", slots: 3 });
    await until(() => started().includes("a"), 1500);
    expect(held(1)).toBe(true);
    expect(fs.readFileSync(`${d}/1.kind`, "utf8")).toBe("suite\n");
    expect(fs.readFileSync(`${d}/1.who`, "utf8")).toMatch(/^ringmaster heavy a since/);
    stop("a"); await j.done; c.c.kill();
  });

  it("caps each kind, counting CI as a suite and ignoring a .kind older than its .who", { timeout: 15_000 }, async () => {
    // slot 0: a stale capture mark, then CI takes the slot and writes its .who: a suite
    fs.writeFileSync(`${d}/0.kind`, "capture\n"); await wait(20);
    const c = ci(0); await until(() => held(0));
    const s1 = job("s1", { kind: "suite", slots: 5, cap: 2 });
    await until(() => started().includes("s1"));
    const s2 = job("s2", { kind: "suite", slots: 5, cap: 2 });
    const k1 = job("k1", { kind: "capture", slots: 5, cap: 1 });
    await until(() => started().includes("k1"));
    const k2 = job("k2", { kind: "capture", slots: 5, cap: 1 });
    await wait(1500);
    expect(started()).toEqual(["s1", "k1"]);
    expect(s2.err).toContain("2 suite jobs already run on the pc (its cap)");
    expect(s2.err).toContain("CI since now");
    expect(k2.err).toContain("1 capture jobs already run");
    c.c.kill(); await until(() => started().includes("s2"), 3000);
    stop("k1"); await until(() => started().includes("k2"), 3000);
    for (const n of ["s1", "s2", "k2"]) stop(n);
    await Promise.all([s1.done, s2.done, k1.done, k2.done]);
  });

  it("a bench waits for the running jobs, nothing starts behind it, and with 10 slots its stdio stays whole", { timeout: 15_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 10, cap: 5 });
    const c = ci(9);
    await until(() => started().includes("s1") && held(9));
    // in the script's shell its locks are on fd 10 and up (0-2 untouched); in its command there are none
    const b = job("b", { kind: "bench", slots: 10, closePc: true }, lockFds("shell-lock"), `${lockFds("cmd-lock")}; echo bench-out; echo bench-err >&2`);
    await wait(1200);
    expect(b.err).toContain("this bench has the pc next; waiting for its jobs to end");
    expect(b.err).toMatch(/ringmaster heavy s1 since .*CI since now/);
    const later = job("later", { kind: "suite", slots: 10, cap: 5 });
    await wait(2600); // it tries the gate for 2 s before it says so
    expect(started()).toEqual(["s1"]);
    expect(later.err).toContain("waiting for the pc: a bench is next: ringmaster heavy b (bench) since");
    stop("s1"); c.c.kill();
    await until(() => started().includes("b"), 4000);
    expect([...Array(10).keys()].every(held)).toBe(true);
    await wait(1200);
    expect(started()).toEqual(["s1", "b"]);
    stop("b"); await b.done;
    const fds = b.out.split("\n").filter((l) => l.startsWith("shell-lock")).map((l) => Number(l.split(" ")[1]));
    expect(fds).toHaveLength(10); // the ten slots; the gate is let go once it has them
    expect(Math.min(...fds)).toBeGreaterThanOrEqual(10);
    expect(b.out).not.toContain("cmd-lock");
    expect(b.out).toContain("bench-out\n");
    expect(b.err).toContain("bench-err\n");
    await until(() => started().includes("later"), 4000);
    stop("later"); await later.done;
  });

  it("a cap holds when jobs of a kind arrive at once (each marks its slot before it lets the gate go)", { timeout: 15_000 }, async () => {
    const js = ["a", "b", "c", "d"].map((n) => job(n, { kind: "capture", slots: 4, cap: 1 }));
    await until(() => started().length > 0);
    await wait(1500);
    expect(started()).toHaveLength(1);
    for (const n of ["a", "b", "c", "d"]) stop(n);
    await Promise.all(js.map((j) => j.done));
  });

  it("a child the command leaves behind keeps neither its slot nor a bench's gate", { timeout: 15_000 }, async () => {
    const stray = `sleep 30 >/dev/null 2>&1 & echo $! > ${home}/stray-$1`;
    const a = job("a", { kind: "suite", slots: 2 }, "", stray.replace("$1", "a"));
    await until(() => fs.existsSync(home + "/stray-a"));
    stop("a"); await a.done;
    expect(held(0)).toBe(false);
    const b = job("b", { kind: "bench", slots: 2, closePc: true }, "", stray.replace("$1", "b"));
    await until(() => fs.existsSync(home + "/stray-b"));
    stop("b"); await b.done;
    expect([held(0), held(1)]).toEqual([false, false]);
    const s = job("s", { kind: "suite", slots: 2 });
    await until(() => started().includes("s"), 3000);
    stop("s"); await s.done;
    for (const n of ["a", "b"]) { try { process.kill(Number(fs.readFileSync(`${home}/stray-${n}`, "utf8"))); } catch {} }
  });
});
