// T478: a PC job waits before its command starts while the PC's 1-minute load is over its thread count, says so once,
// starts when the load falls, or at the ceiling saying so. Run in bash with the load file, threads, poll and ceiling stubbed.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadWaitLines, remoteScript } from "../core/heavy.mjs";

const script = (kind?: string) => [...loadWaitLines(kind), 'echo STARTED'].join("\n");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "load-wait-"));
const env = (f: string, extra: Record<string, string> = {}) => ({ ...process.env, HEAVY_LOADAVG: f, HEAVY_THREADS: "8", HEAVY_LOAD_POLL: "0.1", ...extra });

describe("the PC waits for a quiet PC before the command (T478)", () => {
  it("load at or under the threads: no wait, no line", () => {
    const f = path.join(tmp(), "loadavg");
    fs.writeFileSync(f, "8.00 9.00 9.00 1/100 1\n");
    const r = spawnSync("bash", ["-c", script()], { encoding: "utf8", env: env(f) });
    expect(r.stdout).toBe("STARTED\n");
    expect(r.stderr).toBe("");
  });

  it("load over the threads: waits, says so once, starts when the load falls", async () => {
    const f = path.join(tmp(), "loadavg");
    fs.writeFileSync(f, "146.20 100.00 50.00 1/100 1\n");
    const p = spawn("bash", ["-c", script()], { env: env(f) });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    await new Promise((r) => setTimeout(r, 700));
    expect(out).toBe("");
    expect(err.match(/waiting: the PC is busy/g)?.length).toBe(1);
    expect(err).toContain("ringmaster heavy: waiting: the PC is busy (load 146.20 on 8 threads)");
    fs.writeFileSync(f, "3.00 50.00 50.00 1/100 1\n");
    await new Promise((r) => p.on("close", r));
    expect(out).toBe("STARTED\n");
    expect(err.match(/waiting: the PC is busy/g)?.length).toBe(1);
    expect(err).toContain("the PC is quiet again (load 3.00 on 8 threads); starting");
  }, 10_000);

  it("still busy at the ceiling: starts anyway and says so", () => {
    const f = path.join(tmp(), "loadavg");
    fs.writeFileSync(f, "90.00 90.00 90.00 1/100 1\n");
    const r = spawnSync("bash", ["-c", script()], { encoding: "utf8", env: env(f, { HEAVY_LOAD_CEIL: "1" }), timeout: 10_000 });
    expect(r.stdout).toBe("STARTED\n");
    expect(r.stderr).toContain("waiting: the PC is busy (load 90.00 on 8 threads)");
    expect(r.stderr).toContain("still busy after 0 min (load 90.00 on 8 threads); starting anyway");
    expect(r.stderr).not.toContain("quiet again");
  });

  it("an empty thread count or a missing load file never waits or aborts the job", () => {
    const f = path.join(tmp(), "loadavg");
    fs.writeFileSync(f, "90.00 90.00 90.00 1/100 1\n");
    const empty = spawnSync("bash", ["-c", `set -e; getconf() { return 1; }; grep() { return 1; }; ${script()}`], { encoding: "utf8", env: { ...env(f), HEAVY_THREADS: "" }, timeout: 10_000 });
    expect(empty.stdout).toBe("STARTED\n");
    expect(empty.stderr).toBe("");
    const missing = spawnSync("bash", ["-c", `set -e; ${script()}`], { encoding: "utf8", env: env(path.join(tmp(), "none")), timeout: 10_000 });
    expect(missing.stdout).toBe("STARTED\n");
    expect(missing.stderr).toBe("");
  });

  it("at the ceiling, a load that drops right then prints only 'starting anyway'", () => {
    const f = path.join(tmp(), "loadavg");
    fs.writeFileSync(f, "90.00 90.00 90.00 1/100 1\n");
    // the ceiling check reads the load once more for its line, then the load falls before the quiet-line check
    const s = script().replace('capped=1; break; fi', `capped=1; echo "3.00 1 1" > "${f}"; break; fi`);
    const r = spawnSync("bash", ["-c", s], { encoding: "utf8", env: env(f, { HEAVY_LOAD_CEIL: "1" }), timeout: 10_000 });
    expect(r.stderr).toContain("starting anyway");
    expect(r.stderr).not.toContain("quiet again");
  });

  it("a bench skips it; the script puts it after the install and before the limit's timer", () => {
    expect(loadWaitLines("bench")).toEqual([]);
    const s = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, r: "p", locks: { kind: "suite", slots: 2 }, limit: 600 });
    expect(s.indexOf("busy_pc()")).toBeGreaterThan(s.indexOf("installing (the lockfile changed)"));
    expect(s.indexOf("busy_pc()")).toBeLessThan(s.indexOf("sleep 600"));
    expect(remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, r: "p", locks: { kind: "bench", slots: 2 } })).not.toContain("busy_pc");
  });
});
