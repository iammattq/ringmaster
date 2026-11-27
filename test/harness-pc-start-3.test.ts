// ringmaster pm never waits on the PC (HF9), part 3 of 4 (T126 spread its tests over four files, a worker each):
// a scratch harness source and a stub PC from test/helpers/pm-pc.ts.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BIN, dir } from "./helpers/harness";
import { pmPcSetup, page, builds, shown, sj, failed, base, pm, sync, until } from "./helpers/pm-pc";

describe("ringmaster pm never waits on the PC (HF9)", () => {
  pmPcSetup();

  it("a hung build is stopped at the page time limit; a sync waits for another's build only that long", { timeout: 120_000 }, async () => {
    page("page two", 20_000);
    const t0 = Date.now();
    const s = sync({ RINGMASTER_PAGE_TIMEOUT: "2" });
    expect(Date.now() - t0).toBeLessThan(15_000);
    expect(s.stdout).toContain("board page build failed");
    expect(failed()).toMatchObject({ count: 1 });
    // a build another start runs (6 s): a sync with a 1 s bound doesn't wait it out
    page("page three", 6000);
    expect(pm().status).toBe(0);
    await new Promise(r => setTimeout(r, 500));
    const t1 = Date.now();
    const w = sync({ RINGMASTER_PAGE_TIMEOUT: "1" });
    expect(Date.now() - t1).toBeLessThan(5000);
    expect(w.stdout).toContain("the board page isn't built yet");
    await until(() => sj().page === "built");
    expect(shown()).toBe("page three");
  });

  it("two pm starts at once: they overlap, and there's one export and one build", { timeout: 90_000 }, async () => {
    page("page two", 1500);
    const start = () => new Promise<{ code: number | null; err: string }>((resolve) => {
      const c = spawn(BIN, ["pm"], { env: base({ RINGMASTER_WAIT_TICKS: "1" }), stdio: ["ignore", "ignore", "pipe"] });
      let err = ""; c.stderr.on("data", (d) => (err += d));
      c.on("exit", (code) => resolve({ code, err }));
    });
    const both = await Promise.all([start(), start()]);
    expect(both.map((b) => b.code)).toEqual([0, 0]);
    // one waited on the other's sync
    expect(both.some((b) => b.err.includes("waiting for another sync of the harness copy to finish"))).toBe(true);
    await until(() => sj().page === "built");
    expect(shown()).toBe("page two");
    expect(builds()).toHaveLength(1);
    expect(fs.readdirSync(dir + "/h/releases").filter((f) => f.startsWith(".new."))).toEqual([]);
  });
});
