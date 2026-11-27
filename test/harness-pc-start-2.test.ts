// ringmaster pm never waits on the PC (HF9), part 2 of 4 (T126 spread its tests over four files, a worker each):
// a scratch harness source and a stub PC from test/helpers/pm-pc.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { dir, write } from "./helpers/harness";
import { pmPcSetup, pc, page, builds, shown, sj, failed, pm, sync, until } from "./helpers/pm-pc";

describe("ringmaster pm never waits on the PC (HF9)", () => {
  pmPcSetup();

  it("with the PC down, the page builds on the laptop", { timeout: 120_000 }, async () => {
    const on = pc();
    page("page two");
    expect(pm({ ...on, STUB_PC: "off" }).status).toBe(0);
    await until(() => sj().page === "built");
    expect(builds()).toEqual(["laptop"]);
    expect(shown()).toBe("page two");
    expect(fs.readFileSync(dir + "/h/current/board-build.log", "utf8")).toContain("the pc is down or not set up");
  });

  it("a failed build keeps the last good page, in sync.json; a slow step says what pm waits for", { timeout: 90_000 }, async () => {
    page("fail");
    // every step counts as slow here (one tick, 0.1 s): pm names each one it waits on
    const r = pm({ RINGMASTER_WAIT_TICKS: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/^ringmaster pm: waiting for the (new harness copy|check of the new harness copy|harness's packages)/m);
    await until(() => sj().page === "failed");
    expect(shown()).toBe("page one");
    expect(sj()).toMatchObject({ ok: true, page: "failed", error: expect.stringContaining("board page build failed") });
    expect(fs.existsSync(dir + "/h/current/.page.done")).toBe(false);
    // the next start tries again (under 3 tries), and the note stays once
    pm();
    await until(() => failed()?.count === 2 && sj().page === "failed");
    expect(sj().error.match(/board page build failed/g)).toHaveLength(1);
    expect(builds()).toHaveLength(2);
    expect(shown()).toBe("page one");
  });

  it("a failing page gets 3 tries, then one an hour; a sync by hand always tries", { timeout: 120_000 }, async () => {
    page("fail");
    for (let n = 1; n <= 3; n++) {
      expect(pm().status).toBe(0);
      await until(() => failed()?.count === n && sj().page === "failed");
    }
    // the fourth start and the watchdog timer's sync skip it, even in a shell under systemd (INVOCATION_ID)
    pm();
    expect(sync({ RINGMASTER_SYNC_TIMER: "1", INVOCATION_ID: "x" }).status).toBe(0);
    await new Promise(r => setTimeout(r, 1500));
    expect(builds()).toHaveLength(3);
    expect(sj().page).toBe("failed");
    // an hour on, the next start tries again
    write(dir + "/h/current/.page.failed", { count: 3, at: new Date(Date.now() - 3601_000).toISOString() });
    pm();
    await until(() => failed()?.count === 4);
    // by hand: always, whatever the shell inherited from systemd
    const s = sync({ INVOCATION_ID: "x" });
    expect(s.stdout).toContain("board page build failed");
    expect(failed()?.count).toBe(5);
    expect(builds()).toHaveLength(5);
  });
});
