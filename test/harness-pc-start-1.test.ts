// ringmaster pm never waits on the PC (HF9), part 1 of 4 (T126 spread its tests over four files, a worker each):
// a scratch harness source and a stub PC from test/helpers/pm-pc.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { dir } from "./helpers/harness";
import { pmPcSetup, pc, holdPc, page, builds, shown, sj, failed, pm, sync, until } from "./helpers/pm-pc";

describe("ringmaster pm never waits on the PC (HF9)", () => {
  pmPcSetup();

  it("with every PC slot held, pm launches claude in under 5 s; the page waits for the PC (no laptop build) and a later sync lands it there", { timeout: 120_000 }, async () => {
    const on = pc(), release = await holdPc();
    try {
      page("page two");
      const r = pm({ ...on, RINGMASTER_BUILD_WAIT: "3" });
      expect(r.status, r.stderr).toBe(0);
      expect(r.launchedMs).toBeLessThan(5000);
      // the new copy is current at once, with the last good page
      expect(fs.readlinkSync(dir + "/h/current")).toBe("releases/" + sj().hash);
      expect(sj()).toMatchObject({ ok: true, page: "building" });
      expect(shown()).toBe("page one");
      // heavy gives up in line: still building, nothing built on the laptop, not counted as a failure
      await until(() => (sj().error ?? "").includes("board page waits for the PC"));
      expect(sj().page).toBe("building");
      expect(fs.readFileSync(dir + "/h/current/board-build.log", "utf8")).toMatch(/waiting for the pc: eng1 suite/);
      expect(builds()).toEqual([]);
      expect(failed()).toBeNull();
      expect(shown()).toBe("page one");
    } finally { release(); }
    // the PC is free: the next sync builds it there
    const s = sync(on);
    expect(s.status, s.stderr).toBe(0);
    expect(shown()).toBe("page two");
    expect(builds()).toEqual(["pc"]);
    expect(sj()).toMatchObject({ page: "built" });
    expect(sj().error).toBeUndefined();
  });

  it("the watchdog timer's sync, every PC slot held, returns in seconds and leaves the page to the background", { timeout: 120_000 }, async () => {
    const on = pc(), release = await holdPc();
    try {
      page("page two");
      const t0 = Date.now();
      const s = sync({ ...on, RINGMASTER_SYNC_TIMER: "1", RINGMASTER_BUILD_WAIT: "3" });
      expect(s.status, s.stderr).toBe(0);
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(s.stdout).toContain("the board page builds in the background");
      expect(sj().page).toBe("building");
      // a second timer sync while the first build waits: no stacking, and it returns at once too
      const t1 = Date.now();
      expect(sync({ ...on, RINGMASTER_SYNC_TIMER: "1" }).status).toBe(0);
      expect(Date.now() - t1).toBeLessThan(5000);
      await until(() => (sj().error ?? "").includes("board page waits for the PC"));
      expect(builds()).toEqual([]);
      expect(shown()).toBe("page one");
    } finally { release(); }
  });

  it("a page that fails on the PC is marked failed, with no laptop rerun", { timeout: 120_000 }, async () => {
    const on = pc();
    page("fail");
    expect(pm(on).status).toBe(0);
    await until(() => sj().page === "failed");
    expect(builds()).toEqual(["pc"]);
    expect(failed()).toMatchObject({ count: 1 });
    expect(shown()).toBe("page one");
  });
});
