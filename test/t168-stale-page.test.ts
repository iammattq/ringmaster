// T168: a merge left a stale page (v0.11.0 review, finding 2). T158b's sync after its merge (04:02Z) gave up waiting
// for a PC busy with a whole-machine bench (cec293f5a6/board-build.log: "gave up waiting", 04:12:05Z); the timer's next
// sync (04:16:42Z) started the retry in the background, but inside the watchdog's oneshot service, whose end (two
// seconds later, "Found left-over process … in control group") killed it: KillMode=control-group. Nothing built that
// release's page. The timer's background build now runs in its own systemd scope, and each sync keeps a line of what it
// decided in <harness>/sync-runs.log (the last 20 runs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BIN, dir, write } from "./helpers/harness";
import { pmPcSetup, pc, holdPc, page, builds, shown, sj, base, sync, until } from "./helpers/pm-pc";

/** A systemd-run stand-in: logs its arguments, then runs the command after its options, as `--scope` does. */
const systemdRun = () => {
  write(dir + "/bin/systemd-run", `#!/usr/bin/env bash
echo "$*" >> "${dir}/systemd-run.log"
while [ $# -gt 0 ]; do case "$1" in --*) shift;; *) break;; esac; done
exec "$@"
`);
  fs.chmodSync(dir + "/bin/systemd-run", 0o755);
};
/** A systemd-run with no user bus: fails before running anything, as it does without one. */
const systemdRunNoBus = () => {
  write(dir + "/bin/systemd-run", `#!/usr/bin/env bash
echo "$*" >> "${dir}/systemd-run.log"
echo "Failed to connect to bus: No medium found" >&2; exit 1
`);
  fs.chmodSync(dir + "/bin/systemd-run", 0o755);
};
const runs = () => fs.readFileSync(dir + "/h/sync-runs.log", "utf8");

describe("a sync after a merge leaves no stale page (T168)", () => {
  pmPcSetup();

  it("a page that gave up waiting for a busy PC is built by the timer's next sync, in a scope of its own", { timeout: 120_000 }, async () => {
    const on = pc(), release = await holdPc();
    systemdRun();
    try {
      page("page two");
      // the merge's sync (by hand, waits): every slot busy past the wait, so the page waits for the PC
      const s = sync({ ...on, RINGMASTER_BUILD_WAIT: "2" });
      expect(s.stdout).toContain("the board page isn't built yet");
      expect(sj().page).toBe("building");
      expect(shown()).toBe("page one");
    } finally { release(); }
    // the timer's sync, run under systemd: the build leaves the service's control group, so it outlives the service
    const t = sync({ ...on, RINGMASTER_SYNC_TIMER: "1", INVOCATION_ID: "x" });
    expect(t.status, t.stderr).toBe(0);
    // the build is detached: its line can come after the sync's end, behind the one that tried whether a scope works
    const scoped = () => fs.readFileSync(dir + "/systemd-run.log", "utf8");
    await until(() => scoped().includes("__page"));
    expect(scoped()).toMatch(/--user --scope .*__page/);
    await until(() => sj().page === "built");
    expect(shown()).toBe("page two");
    expect(builds()).toEqual(["pc"]);
    // the page carries what it was built from (`ringmaster page`, the board's foot)
    expect(JSON.parse(fs.readFileSync(dir + "/h/current/board/dist/page.json", "utf8"))).toMatchObject({ commit: sj().commit, subject: "page two", builtAt: expect.any(String) });
  });

  it("outside systemd, the timer's sync detaches the build as before (no systemd-run)", { timeout: 90_000 }, async () => {
    systemdRun();
    page("page two");
    expect(sync({ RINGMASTER_SYNC_TIMER: "1" }).status).toBe(0);
    await until(() => sj().page === "built");
    expect(fs.existsSync(dir + "/systemd-run.log")).toBe(false);
  });

  it("with no user bus for a scope, the timer's sync still starts the build, and the log says it has no scope", { timeout: 90_000 }, async () => {
    systemdRunNoBus();
    page("page two");
    const t = sync({ RINGMASTER_SYNC_TIMER: "1", INVOCATION_ID: "x" });
    expect(t.status, t.stderr).toBe(0);
    await until(() => sj().page === "built");
    expect(shown()).toBe("page two");
    expect(fs.readFileSync(dir + "/systemd-run.log", "utf8")).not.toContain("__page");
    expect(runs()).toMatch(/page: no scope of its own \(systemd-run: Failed to connect to bus: No medium found\); the build may die with the timer's service/);
    expect(runs()).toMatch(/page: build started in the background$/m);
    expect(runs()).not.toContain("in a scope of its own");
  });

  it("the timer logs a run whose release has no page yet, even when it isn't due a build; not once the page has landed", { timeout: 90_000 }, async () => {
    page("page two");
    expect(sync().status).toBe(0);
    const rel = fs.realpathSync(dir + "/h/current");
    // a timer run with the page in place: nothing to log
    write(dir + "/h/sync-runs.log", "");
    expect(sync({ RINGMASTER_SYNC_TIMER: "1" }).status).toBe(0);
    expect(runs()).toBe("");
    // the page failed three times, the last just now: page_due's back-off, and the timer's run says so
    fs.rmSync(rel + "/.page.done");
    write(rel + "/.page.failed", { count: 3, at: new Date().toISOString() });
    expect(sync({ RINGMASTER_SYNC_TIMER: "1" }).status).toBe(0);
    expect(runs()).toMatch(/^== .* \(main [0-9a-f]{10}, release [0-9a-f]{10}\)\n  page: not due: failed /m);
  });

  it("each sync logs what it decided, the page's result too; the log keeps the last 20 runs", { timeout: 90_000 }, async () => {
    page("page two");
    // a sync the merge starts says so in RINGMASTER_SYNC_AFTER_MERGE (T269: no /proc/$$/fd/1 to read on a Mac)
    const out = fs.openSync(dir + "/sync-after-merge.log", "w");
    expect(spawnSync(BIN, ["sync"], { env: { ...base(), RINGMASTER_SYNC_AFTER_MERGE: "1" }, stdio: ["ignore", out, out] }).status).toBe(0);
    const log = runs();
    expect(log).toMatch(/^== .* sync after a merge \(main [0-9a-f]{10}, release [0-9a-f]{10}\)$/m);
    expect(log).toMatch(/page: build: a new release/);
    expect(log).toMatch(/page [0-9a-f]{10}: built/);
    // past runs stay, trimmed to 20
    write(dir + "/h/sync-runs.log", Array.from({ length: 25 }, (_, i) => `== old run ${i}\n  page: nothing to build\n`).join(""));
    expect(sync().status).toBe(0);
    const kept = runs().split("\n").filter(l => l.startsWith("== "));
    expect(kept).toHaveLength(20);
    expect(kept[0]).toBe("== old run 6");
    expect(kept[19]).toMatch(/sync by hand/);
    expect(runs()).toMatch(/page: nothing to build \(the live page is this release's\)/);
  });
});
