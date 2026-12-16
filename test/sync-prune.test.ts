// T124: ringmaster sync keeps the five newest releases and every release a PM's doorbell runs (its doorbell.json).
// Removing that folder unloaded the doorbell mid-session ("hooks.json changed — names no hooks module now", 11:05:44).
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BIN, CORE, dir, env, repo, state, write } from "./helpers/harness";
import { proc } from "../core/proc.mjs";

/** Six releases older than any sync, oldest first: a0 is the oldest. */
const OLD = ["a0a0a0a0a0", "a1a1a1a1a1", "a2a2a2a2a2", "a3a3a3a3a3", "a4a4a4a4a4", "a5a5a5a5a5"];
function oldReleases() {
  const t = Date.now() / 1000 - 3600;
  OLD.forEach((h, i) => {
    write(`${dir}/h/releases/${h}/doorbell/hooks/hooks.json`, { modules: ["./register.tsx"] });
    fs.utimesSync(`${dir}/h/releases/${h}`, t + i, t + i);
  });
}
const releases = () => fs.readdirSync(dir + "/h/releases").filter(f => !f.startsWith("."));

describe("doorbellsInUse", () => {
  it("names each registered project's doorbell version, and this process's own, once each", () => {
    const other = dir + "/other";
    write(other + "/.ringmaster/config.json", { name: "other" });
    write(dir + "/machine.json", { projects: [repo, other] });
    write(state + "/doorbell.json", { version: "a1a1a1a1a1", at: "x" });
    write(dir + "/states/other/doorbell.json", { version: "a3a3a3a3a3", at: "x" });
    const inUse = () => spawnSync("node", ["--input-type=module", "-e", "const m = await import(process.argv[1]); for (const v of m.doorbellsInUse()) console.log(v)", CORE + "/doorbell-check.mjs"], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), encoding: "utf8" });
    const r = inUse();
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split("\n").sort()).toEqual(["a1a1a1a1a1", "a3a3a3a3a3"]);
    // a doorbell from a checkout (version null) names none
    write(state + "/doorbell.json", { version: null, at: "x" });
    const r2 = inUse();
    expect(r2.stdout.trim()).toBe("a3a3a3a3a3");
  });
});

describe("ringmaster sync: the prune", () => {
  // sync runs it after the swap, inside its lock; `ringmaster __prune` runs it alone, so this test needs no whole sync
  const prune = () => spawnSync(BIN, ["__prune"], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), encoding: "utf8" });

  it("keeps the absolute Codex hook until the last PM using it exits", async () => {
    const other = dir + "/other", second = dir + "/states/other";
    write(other + "/.ringmaster/config.json", { name: "other" });
    write(dir + "/machine.json", { projects: [repo, other] });
    // bin/ringmaster resolves current before exec, including any symlinks in the temp path.
    const hook = `${fs.realpathSync(dir)}/h/releases/${OLD[0]}/core/pm-codex.mjs`;
    const source = 'if (process.argv[2] === "run") setTimeout(() => {}, 60000);\n';
    write(hook, source);
    oldReleases(); // set the directory times after creating core/
    fs.symlinkSync("releases/" + OLD[5], dir + "/h/current");
    const launch = (cwd: string) => spawn("node", [hook, "run"], { cwd, env: env(), stdio: "ignore" });
    const first = launch(repo), idle = launch(other);
    const stop = async (child: typeof first) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill();
      await exited;
    };
    try {
      await Promise.all([once(first, "spawn"), once(idle, "spawn")]);
      const record = (pid: number, state: string) => ({ pid, start: proc.start(pid), harness: "codex", state });
      write(state + "/pm.json", record(first.pid!, "working"));
      write(state + "/doorbell.json", { live: true, version: OLD[0] });
      const check = () => {
        const r = prune();
        expect(r.status, r.stderr).toBe(0);
        expect(fs.readFileSync(hook, "utf8")).toBe(source);
      };
      check();
      write(second + "/pm.json", record(idle.pid!, "idle"));
      // current moved after the launcher resolved its path, before the external doorbell stamped it.
      write(second + "/doorbell.json", { live: true, version: OLD[5] });
      check();
      await stop(first);
      check();
      await stop(idle);
      expect(prune().status).toBe(0);
      expect(releases().sort()).toEqual(OLD.slice(1));
    } finally {
      await Promise.all([stop(first), stop(idle)]);
    }
  });

  it("keeps a release a doorbell.json names, however old, and removes one nothing names", () => {
    oldReleases();
    // the new release a sync just made current, the newest
    write(`${dir}/h/releases/b0b0b0b0b0/doorbell/hooks/hooks.json`, { modules: ["./register.tsx"] });
    fs.symlinkSync("releases/b0b0b0b0b0", dir + "/h/current");
    write(dir + "/machine.json", { projects: [repo] });
    // the PM's doorbell runs the oldest release (the 11:05 morning: 05d82955df, sixth newest after T88's sync)
    write(state + "/doorbell.json", { version: "a0a0a0a0a0", at: "x" });
    const r = prune();
    expect(r.status, r.stderr).toBe(0);
    // the five newest (b0 and a2–a5), plus a0 for the doorbell; a1, named by nothing, goes
    expect(releases().sort()).toEqual([...OLD.filter(h => h !== "a1a1a1a1a1"), "b0b0b0b0b0"].sort());
    expect(fs.existsSync(`${dir}/h/releases/a0a0a0a0a0/doorbell/hooks/hooks.json`)).toBe(true);
  });

  it("removes nothing when there are five or fewer, or when the doorbells' list can't be read", () => {
    oldReleases();
    for (const h of OLD.slice(0, 1)) fs.rmSync(`${dir}/h/releases/${h}`, { recursive: true });
    expect(prune().status).toBe(0);
    expect(releases()).toHaveLength(5);
    write(`${dir}/h/releases/b0b0b0b0b0/x`, "");
    // a broken state file is read as no doorbell; a broken module is what "can't be read" means: the bin's own core
    // is this checkout's, so stand in for it with a PATH whose node fails
    write(dir + "/nonode/node", "#!/bin/sh\nexit 1\n");
    fs.chmodSync(dir + "/nonode/node", 0o755);
    const r = spawnSync(BIN, ["__prune"], { env: env({ PATH: `${dir}/nonode:${process.env.PATH}` }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(releases()).toHaveLength(6);
    // and sync's log says why
    expect(r.stderr).toContain("couldn't read which releases the doorbells run");
  });

  it("a garbled doorbell.json is read as no doorbell: the others still count", () => {
    oldReleases();
    write(`${dir}/h/releases/b0b0b0b0b0/x`, "");
    const other = dir + "/other";
    write(other + "/.ringmaster/config.json", { name: "other" });
    write(dir + "/machine.json", { projects: [repo, other] });
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/doorbell.json", "{ \"version\": \"a0a0a0a0a0\", trunc");
    write(dir + "/states/other/doorbell.json", { version: "a1a1a1a1a1", at: "x" });
    const r = spawnSync(BIN, ["__prune"], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(releases().sort()).toEqual([...OLD.filter(h => h !== "a0a0a0a0a0"), "b0b0b0b0b0"].sort());
  });

  it("keeps current's release even when its folder is older than the five newest", () => {
    oldReleases();
    for (const h of ["b0b0b0b0b0", "b1b1b1b1b1"]) write(`${dir}/h/releases/${h}/x`, "");
    // a re-sync to an old release (a revert) points current at a0 without touching its folder's time
    fs.symlinkSync("releases/a0a0a0a0a0", dir + "/h/current");
    const r = prune();
    expect(r.status, r.stderr).toBe(0);
    expect(releases().sort()).toEqual(["a0a0a0a0a0", "a3a3a3a3a3", "a4a4a4a4a4", "a5a5a5a5a5", "b0b0b0b0b0", "b1b1b1b1b1"]);
  });
});
