// T357: sharing the PC between projects. A suite's workers (TEST_WORKERS: vitest.config.mjs reads it; heavy sets it
// from the PC's threads over the suite cap) and each project's share of the suite places (core/heavy.mjs's
// slotLockLines, run in bash under a fake home).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { remoteScript } from "../core/heavy.mjs";
import { slotLocks } from "./helpers/heavy-slots";

const ROOT = path.resolve(__dirname, "..");

describe("a suite's workers (T357)", () => {
  /** vitest.config.mjs's maxWorkers, loaded in a node of its own with TEST_WORKERS as given (unset when undefined). */
  const maxWorkers = (w?: string) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.TEST_WORKERS;
    if (w !== undefined) env.TEST_WORKERS = w;
    const r = spawnSync("node", ["--input-type=module", "-e", `const c = (await import(${JSON.stringify(ROOT + "/vitest.config.mjs")})).default; console.log(JSON.stringify(c.test.maxWorkers ?? null))`], { env, encoding: "utf8" });
    expect(r.stderr).toBe("");
    return JSON.parse(r.stdout);
  };

  it("vitest.config.mjs takes TEST_WORKERS as maxWorkers, and leaves vitest's default when it's unset or not a number", () => {
    expect(maxWorkers("10")).toBe(10);
    expect(maxWorkers("1")).toBe(1);
    expect(maxWorkers()).toBe(null);
    expect(maxWorkers("")).toBe(null);
    expect(maxWorkers("0")).toBe(null);
    expect(maxWorkers("many")).toBe(null);
  });

  it("the PC script scales TEST_WORKERS by active suites (solo 3/4, 2 half, cap nproc/cap), at least 1, after the job's env", () => {
    const s = remoteScript({ cwdRel: "", cmd: ["pnpm", "test"], env: { HEAVY_MACHINE: "pc" }, out: null, r: "p", shareThreads: 3 });
    const lines = s.split("\n");
    const at = lines.findIndex(l => l.includes("export TEST_WORKERS="));
    expect(at).toBeGreaterThan(lines.indexOf("export HEAVY_MACHINE=pc"));
    // without active_suites set, falls back to shareThreads (3)
    for (const [threads, want] of [[32, "10"], [8, "2"], [2, "1"]] as const) {
      const r = spawnSync("bash", ["-e", "-c", `nproc() { echo ${threads}; }; ${lines[at]}; echo $TEST_WORKERS`], { encoding: "utf8" });
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe(want);
    }
    // dynamic scaling with active_suites: solo gets 3/4, 2 gets 1/2, 3+ gets 1/3
    for (const [active, threads, want] of [[1, 32, "24"], [2, 32, "16"], [3, 32, "10"], [5, 32, "10"], [1, 2, "1"]] as const) {
      const r = spawnSync("bash", ["-e", "-c", `nproc() { echo ${threads}; }; active_suites=${active}; ${lines[at]}; echo $TEST_WORKERS`], { encoding: "utf8" });
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe(want);
    }
    // no share asked (a caller's TEST_WORKERS, or not a suite): no such line
    expect(remoteScript({ cwdRel: "", cmd: ["x"], env: { TEST_WORKERS: "4" }, out: null, r: "p" })).not.toContain("nproc");
  });
});

describe("each project's share of the PC's suite places (T357), run in bash under a fake home", () => {
  const s = slotLocks();
  let d: string;
  beforeEach(() => ({ d } = s.paths()));
  const { job, started, stop, until } = s;
  const suite = (project: string) => ({ kind: "suite", slots: 6, cap: 3, project });

  it("a project holding every place lets another project's waiting suite in before its own next one", { timeout: 20_000 }, async () => {
    // alone on the PC, project a may take every suite place
    const a = ["a1", "a2", "a3"].map((n) => job(n, suite("proj-a")));
    await until(() => started().length === 3);
    expect(fs.readFileSync(`${d}/0.proj`, "utf8")).toBe("proj-a\n");
    const b1 = job("b1", suite("proj-b"));
    await until(() => b1.err.includes("3 suite jobs already run on the pc (its cap)"));
    const a4 = job("a4", suite("proj-a"));
    await until(() => a4.err.includes("3 suite jobs already run on the pc (its cap)"));
    expect(fs.readFileSync(`${d}/suitewait-${b1.c.pid}`, "utf8")).toBe("proj-b\n");
    stop("a1");
    // one place frees; whichever takes it, the cap is full again after, so the first to start is the only one
    await until(() => started().includes("b1") || started().includes("a4"), 4000);
    expect(started().slice(3)).toEqual(["b1"]);
    // b's suite is running, nothing else waits: a's next takes the next free place
    stop("a2");
    await until(() => started().includes("a4"), 4000);
    expect(fs.existsSync(`${d}/suitewait-${b1.c.pid}`)).toBe(false);
    for (const n of ["a3", "a4", "b1"]) stop(n);
    await Promise.all([...a, b1, a4].map((j) => j.done));
  });

  it("says why it waits: its project's places and the other project's waiting suite; it starts once that one stops waiting", { timeout: 15_000 }, async () => {
    const a = ["a1", "a2"].map((n) => job(n, suite("proj-a")));
    await until(() => started().length === 2);
    // proj-b's suite waiting (at the gate, say): its live mark, flocked
    const b = s.bash(`exec {w}>"${d}/suitewait-b"; echo proj-b >&$w; flock $w; exec sleep 60`);
    await until(() => spawnSync("flock", ["-n", `${d}/suitewait-b`, "true"]).status === 1);
    const a3 = job("a3", suite("proj-a"));
    await until(() => a3.err.includes("waiting for the pc"), 4000);
    expect(a3.err).toContain("proj-a has 2 of the pc's 3 suite places and proj-b's suite is waiting, so it goes first");
    expect(started()).toHaveLength(2);
    b.c.kill("SIGKILL");
    await until(() => started().includes("a3"), 4000);
    for (const n of ["a1", "a2", "a3"]) stop(n);
    await Promise.all([...a, a3].map((j) => j.done));
  });

  it("a mark left by a waiting suite that was killed doesn't hold a project back", { timeout: 15_000 }, async () => {
    const a = ["a1", "a2"].map((n) => job(n, suite("proj-a")));
    await until(() => started().length === 2);
    // proj-b's suite waited and was killed: its mark is there, its lock gone with it
    fs.writeFileSync(`${d}/suitewait-999999`, "proj-b\n");
    const a3 = job("a3", suite("proj-a"));
    await until(() => started().includes("a3"), 4000);
    for (const n of ["a1", "a2", "a3"]) stop(n);
    await Promise.all([...a, a3].map((j) => j.done));
  });

  it("with a cap of 1 there is no share to keep, so two projects' waiting suites still run in turn", { timeout: 15_000 }, async () => {
    const one = (project: string) => ({ kind: "suite", slots: 2, cap: 1, project });
    const a1 = job("a1", one("proj-a"));
    await until(() => started().includes("a1"));
    const b1 = job("b1", one("proj-b")), a2 = job("a2", one("proj-a"));
    await until(() => b1.err.includes("waiting for the pc") && a2.err.includes("waiting for the pc"));
    expect(fs.readdirSync(d).filter((f) => f.startsWith("suitewait-"))).toEqual([]); // no share, no marks
    stop("a1");
    await until(() => started().length === 2, 4000);
    const next = started()[1];
    stop(next);
    await until(() => started().length === 3, 4000);
    for (const n of ["b1", "a2"]) stop(n);
    await Promise.all([a1, b1, a2].map((j) => j.done));
  });
});
