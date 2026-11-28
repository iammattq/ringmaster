// core/timeout.mjs (T269): timeout(1) in node, so the scripts need no coreutils on a Mac. Exit codes as timeout(1)'s:
// the command's own, 124 at the limit, 137 when it took KILL, 128+n for another signal; the whole group is stopped.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const T = path.resolve(__dirname, "../core/timeout.mjs");
const run = (...a: string[]) => spawnSync("node", [T, ...a], { encoding: "utf8", timeout: 15_000 });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("core/timeout.mjs", () => {
  it("passes the command's exit code, stdout and stderr through", () => {
    const r = run("5", "sh", "-c", "echo out; echo err >&2; exit 7");
    expect([r.status, r.stdout, r.stderr]).toEqual([7, "out\n", "err\n"]);
  });

  it("exits 124 when the command runs past the limit, stopped by TERM", () => {
    const t0 = Date.now();
    const r = run("0.3", "sleep", "5");
    expect(r.status).toBe(124);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("exits 124 when the command catches TERM and exits on it", () => {
    expect(run("0.3", "sh", "-c", 'trap "exit 3" TERM; sleep 5 & wait').status).toBe(124);
  });

  it("with -k, KILLs a command that ignores TERM and exits 137", () => {
    const t0 = Date.now();
    const r = run("-k", "0.3", "0.3", "sh", "-c", 'trap "" TERM; sleep 5 & wait; sleep 5');
    expect(r.status).toBe(137);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("stops the command's whole group: a shell's children too", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "timeout-")), "pid");
    const r = run("0.3", "sh", "-c", `sleep 30 & echo $! > ${f}; wait`);
    expect(r.status).toBe(124);
    const pid = Number(fs.readFileSync(f, "utf8"));
    for (let i = 0; i < 50 && alive(pid); i++) spawnSync("sleep", ["0.02"]);
    expect(alive(pid)).toBe(false);
  });

  it("exits 128+n when another signal ends the command", () => {
    expect(run("5", "sh", "-c", "kill -USR1 $$").status).toBe(128 + os.constants.signals.SIGUSR1);
  });

  it("takes timeout(1)'s durations and refuses a bad one (125), a missing command 127", () => {
    expect(run("1s", "true").status).toBe(0);
    expect(run("--kill-after=1m", "0.1m", "true").status).toBe(0);
    expect(run("soon", "true").status).toBe(125);
    expect(run("5").status).toBe(125);
    expect(run("5", "no-such-command-t269").status).toBe(127);
  });
});
