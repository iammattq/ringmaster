// ringmaster pm never waits on the PC (HF9), part 4 of 4 (T126 spread its tests over four files, a worker each):
// a scratch harness source and a stub PC from test/helpers/pm-pc.ts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { dir, write } from "./helpers/harness";
import { pmPcSetup, page, builds, shown, sj, pm, sync, until } from "./helpers/pm-pc";

describe("ringmaster pm never waits on the PC (HF9)", () => {
  pmPcSetup();

  it("the harness's packages get a time limit: past it, pm says so and starts anyway", { timeout: 90_000 }, () => {
    const real = execFileSync("sh", ["-c", "command -v pnpm"], { encoding: "utf8" }).trim();
    write(dir + "/bin/pnpm", `#!/bin/sh\ncase " $* " in *" --prod "*) exec sleep 30;; esac\nexec ${real} "$@"\n`);
    fs.chmodSync(dir + "/bin/pnpm", 0o755);
    page("page two");
    const r = pm({ RINGMASTER_INSTALL_TIMEOUT: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.launchedMs).toBeLessThan(8000);
    expect(r.stderr).toContain("the harness's packages didn't install within 1 s");
    expect(sj().error).toContain("didn't install within 1 s");
  });

  it("a new version triggers one build, however many starts and syncs come while it runs", { timeout: 90_000 }, async () => {
    page("page two", 3000);
    expect(pm().status).toBe(0);
    expect(pm().status).toBe(0);
    expect(sync().status).toBe(0);
    await until(() => sj().page === "built");
    expect(shown()).toBe("page two");
    expect(builds()).toHaveLength(1);
  });

  it("a build that never finished (stopped mid-way) is started again by the next sync", { timeout: 90_000 }, async () => {
    expect(builds()).toEqual([]);
    // as if the laptop restarted while the first build ran: no done mark
    fs.rmSync(dir + "/h/current/.page.done");
    expect(pm().status).toBe(0);
    await until(() => sj().page === "built");
    expect(builds()).toHaveLength(1);
    expect(fs.existsSync(dir + "/h/current/.page.done")).toBe(true);
  });
});
