// A pool member's slot (core/slot.sh, core/slots.mjs, T103): one loop per member that takes an assignment, runs its
// Claude in place, shows free when that exits, and takes the next in the same process. Claude is a stub on PATH that
// records how it was run and waits for the test to let it exit; every path points into a scratch folder.
// T335 split the file in three: slot.test.ts (the loop), slot-team.test.ts (ringmaster team and send-backs),
// slot-done.test.ts (a member exits at done); the setup is test/helpers/slot.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, dir, put, json, slots_, until, loop, loopFrom, runs, repo, slots } from "./helpers/slot";

describe("a slot runs one task after another in the same process (T103 target)", () => {
  it("runs task A, reads free when it exits, then runs task B in the same loop", async () => {
    const p = loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    const loopPid = json(`${slots}/eng1.state.json`).loop;
    expect(loopPid).toBe(p.pid);
    expect(slots_("open", "eng1").status).toBe(0);
    expect(slots_("claude", "eng1").status).toBe(1);

    // task A
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "tasks/A.md", "sid-a", "", "--", "claude", "--session-id", "sid-a", "--", "do A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start A");
    const a = runs()[0];
    expect(a).toMatchObject({ cwd: dir + "/wt/eng1", args: "--session-id sid-a -- do A", slot: "eng1", claudeEnv: "", fd9: "closed" });
    expect(json(`${slots}/eng1.state.json`)).toMatchObject({ loop: loopPid, state: "running" });
    await until(() => slots_("claude", "eng1").stdout.trim() === String(a.pid), "the slot to know A's pid");
    expect(fs.existsSync(`${slots}/eng1.json`)).toBe(false); // claimed

    // A exits: the slot is free, the same loop
    put(`${dir}/release-${a.pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free after A");
    expect(slots_("claude", "eng1").status).toBe(1);
    expect(fs.readFileSync(`${dir}/eng1.out`, "utf8")).toMatch(/\[claude exited with 7\][\s\S]*proj-eng1 · free/);

    // task B, in the same process
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "tasks/B.md", "sid-b", "", "--", "claude", "--session-id", "sid-b", "--", "do B").status).toBe(0);
    await until(() => runs().length === 2, "the stub to start B");
    expect(runs()[1].args).toBe("--session-id sid-b -- do B");
    expect(json(`${slots}/eng1.state.json`).loop).toBe(loopPid);
    expect(p.exitCode).toBe(null);
    const log = fs.readFileSync(`${slots}/eng1.log`, "utf8");
    expect(log).toMatch(/start sid-a\n.* exit 7\n.* start sid-b\n/);
    put(`${dir}/release-${runs()[1].pid}`, "");
  });

  it("an assignment written before the window opens runs when it starts; a second loop for the same slot stops at once", async () => {
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "x").status).toBe(0);
    loop("eng1");
    await until(() => runs().length === 1, "the stub to start");
    const second = loop("eng1");
    await until(() => second.exitCode !== null, "the second loop to stop");
    expect(fs.readFileSync(`${dir}/eng1.out`, "utf8")).toContain("another window already runs this slot");
    expect(runs()).toHaveLength(1);
  });

  it("a pool slot closes its loop while free once the pool is lowered below it; a slot outside the pool keeps going", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 1 });
    const p = loop("eng2", "--pool");
    const kept = loop("eng9");
    await until(() => p.exitCode !== null, "the eng2 loop to close");
    expect(fs.readFileSync(`${dir}/eng2.out`, "utf8")).toContain("the pool was lowered below eng2");
    expect(slots_("open", "eng2").status).toBe(1);
    await new Promise(r => setTimeout(r, 1500));
    expect([kept.exitCode, slots_("open", "eng9").status]).toEqual([null, 0]);
  });

  it("a waiting assignment is never replaced: a second one is refused", () => {
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    const second = slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "-", "sid-b", "", "--", "claude", "B");
    expect([second.status, second.stderr]).toEqual([3, expect.stringContaining("eng1 already has an assignment waiting")]);
    expect(json(`${slots}/eng1.json`)).toMatchObject({ branch: "feature/a", sid: "sid-a" });
    expect(fs.readdirSync(slots).filter(f => f.endsWith(".tmp"))).toEqual([]);
  });

  it("the loop calls the harness through its current release: a sync that swaps the release mid-loop changes nothing", async () => {
    // a harness root as bin/ringmaster keeps it: releases/<hash>/core, and current pointing at one
    const h = dir + "/hroot";
    const release = (n: string) => { fs.mkdirSync(`${h}/releases/${n}`, { recursive: true }); fs.cpSync(CORE, `${h}/releases/${n}/core`, { recursive: true }); fs.rmSync(`${h}/current`, { force: true }); fs.symlinkSync(`${h}/releases/${n}`, `${h}/current`); };
    release("r1");
    // started as team.sh starts it: from the release folder it was resolved to
    const p = loopFrom(`${h}/releases/r1/core`, { RINGMASTER_HARNESS: h }, "eng1", "--pool");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // a sync: a new release, the old folder removed
    release("r2");
    fs.rmSync(`${h}/releases/r1`, { recursive: true });
    await new Promise(r => setTimeout(r, 2500)); // past a pool check (SLOT_CHECK_S=1)
    expect(p.exitCode).toBe(null);
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start A");
    put(`${dir}/release-${runs()[0].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free after A");

    // no harness to be found at all: the assignment stays, with an error line, and runs once the harness is back
    fs.rmSync(`${h}/current`);
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "-", "sid-b", "", "--", "claude", "B").status).toBe(0);
    await until(() => /error the assignment could not be read/.test(fs.readFileSync(`${slots}/eng1.log`, "utf8")), "the error line");
    expect(fs.existsSync(`${slots}/eng1.json`)).toBe(true);
    expect(p.exitCode).toBe(null);
    expect(runs()).toHaveLength(1);
    fs.symlinkSync(`${h}/releases/r2`, `${h}/current`);
    await until(() => runs().length === 2, "B to start once the harness is back");
    expect(runs()[1].args).toBe("B");
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);
});
