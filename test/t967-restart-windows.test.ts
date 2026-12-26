// T967: a restart's PM window (Restart anyway's, the watchdog's) is recorded as Start the PM's own is (T954,
// core/pm-window.sh), so Start the PM pressed while that window's PM is still syncing opens no second one. The windows
// here are real processes run by a stand-in terminal; only the restart's clock is faked, so its 90 s pass at once.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRESH_MS, forceRestart, healRestart, readRestart, realWorld, restartRunning } from "../core/pm-restart.mjs";
import { config, dir, env, read, repo, state, write } from "./helpers/harness";

const OPEN = "The PM's window is already open but the PM hasn't started: look at that window, it may be asking you something";
const record = () => state + "/pm-start.json";
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };
const gone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };
/** What a Start the PM press is told now: why not, or "" when it would open a window. Read as the board reads it, with
 *  this scratch project's settings. */
const startSays = async () => {
  const { startRefusal } = await import("../core/board/actions.mjs");
  const { projectPaths } = await import("../core/paths.mjs");
  return (startRefusal(projectPaths(repo)) as { why?: string }).why ?? "";
};

beforeEach(() => {
  config();
  write(dir + "/term", '#!/bin/sh\nshift\nexec "$@"\n');
  // the PM's startup: a sync that never ends
  write(dir + "/ringmaster", `#!/bin/sh\necho "$@" > ${dir}/ran\nexec sleep 60\n`);
  for (const f of ["/term", "/ringmaster"]) fs.chmodSync(dir + f, 0o755);
  write(dir + "/machine.json", { designer: "Sam", projects: [repo], terminal: dir + "/term" });
  for (const [k, v] of Object.entries(env({ RINGMASTER_PM_TMUX_BIN: "none", OPEN_WINDOW_SYSTEMD_RUN: "none" }))) vi.stubEnv(k, v);
  vi.resetModules();
});
afterEach(() => {
  try { process.kill(read(record()).pid, "SIGKILL"); } catch { /* it never came up, or has ended */ }
  vi.unstubAllEnvs();
});

/** The real opener on a clock that only sleeping moves on. The PM being restarted (pid 1 is never signalled here) ends at
 *  its SIGTERM; no fresh PM comes up. The opener's answer waits for the window to be recorded, or to have run. */
const world = () => {
  let now = Date.now(), ended = false;
  return {
    ...realWorld,
    now: () => now,
    sleep: async (ms: number) => { now += ms; },
    kill: () => { ended = true; },
    alive: () => !ended,
    run: async (args: string[]) => { const r = await realWorld.run(args); await until(() => fs.existsSync(dir + "/ran")); return r; },
    mtime: () => 0,
    paste: async () => false,
  };
};
const go = () => ({ state, project: repo, name: "proj", pid: 1, start: "1", path: process.env.PATH!, terminal: dir + "/term", ringmaster: dir + "/ringmaster", fresh: () => false });

describe.each([
  ["Restart anyway", () => forceRestart(go(), world() as never), {}],
  ["the watchdog's restart", () => healRestart({ ...go(), gone: false, tmux: null, handoff: repo + "/PM-HANDOFF.md" }, world() as never), { by: "watchdog" }],
  ["the watchdog's restart of a PM that is gone", () => healRestart({ ...go(), gone: true, tmux: null, handoff: repo + "/PM-HANDOFF.md" }, world() as never), { by: "watchdog" }],
] as const)("%s", (_, restart, more) => {
  it(`its window still syncing past ${FRESH_MS / 1000} s refuses Start the PM; once that window has died, it doesn't`, async () => {
    await restart();
    // the restart itself has given up, so its own record no longer holds a press off
    const r = readRestart(state)!;
    expect(r).toMatchObject({ step: "stopped", forced: true, ...more, why: expect.stringContaining(`no fresh PM started within ${FRESH_MS / 1000} s`) });
    expect(restartRunning(r, Date.now())).toBe(false);
    expect(fs.readFileSync(dir + "/ran", "utf8")).toBe("pm\n");
    const { pid } = read(record());
    // the recorded process is the window's own command, kept through its exec
    await until(() => spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim() === "sleep 60");
    expect(await startSays()).toBe(OPEN);
    process.kill(pid, "SIGKILL");
    await until(() => gone(pid));
    expect(await startSays()).toBe("");
  });
});
