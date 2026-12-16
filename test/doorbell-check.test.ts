// T146: what "behind" means for the PM's doorbell. On the live folder (HARNESS/doorbell-live, which each sync refreshes and
// Claude Code reloads) it is behind only when the folder couldn't be brought up to date; from a release folder (a PM
// started before T146) as before, when the current release's doorbell differs from its own. The prune keeps only the
// release folders a doorbell runs from: a live one names none.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, dir, env, repo, state, write } from "./helpers/harness";
import { codexPmRelease, doorbellStatus, updateLive } from "../core/doorbell-check.mjs";

const H = () => dir + "/h";
function release(hash: string, register: string) {
  write(`${H()}/releases/${hash}/doorbell/hooks/hooks.json`, { modules: ["./register.tsx"] });
  fs.writeFileSync(`${H()}/releases/${hash}/doorbell/hooks/register.tsx`, register);
}
const current = (hash: string) => { fs.rmSync(H() + "/current", { force: true }); fs.symlinkSync(`releases/${hash}`, H() + "/current"); };

describe("doorbellStatus", () => {
  it("on the live folder: not behind while the folder holds the current release's doorbell, whatever version it last loaded", () => {
    release("a1a1a1a1a1", "v1");
    current("a1a1a1a1a1");
    updateLive(H(), "a1a1a1a1a1");
    write(state + "/doorbell.json", { version: "a1a1a1a1a1", live: true, at: "x" });
    expect(doorbellStatus(state, H())).toMatchObject({ live: true, behind: false });
    // a new release with a new doorbell, synced into the folder: not behind, even before the reload rewrites the version
    release("b2b2b2b2b2", "v2");
    current("b2b2b2b2b2");
    updateLive(H(), "b2b2b2b2b2");
    expect(doorbellStatus(state, H())).toMatchObject({ version: "a1a1a1a1a1", current: "b2b2b2b2b2", behind: false });
  });

  it("on the live folder: behind when the sync couldn't bring the folder up to date, or the folder is gone", () => {
    release("a1a1a1a1a1", "v1");
    updateLive(H(), "a1a1a1a1a1");
    release("b2b2b2b2b2", "v2");
    current("b2b2b2b2b2");
    write(state + "/doorbell.json", { version: "a1a1a1a1a1", live: true, at: "x" });
    expect(doorbellStatus(state, H()).behind).toBe(true);
    fs.rmSync(H() + "/doorbell-live", { recursive: true });
    expect(doorbellStatus(state, H()).behind).toBe(true);
  });

  it("from a release folder: behind only when the current release's doorbell files differ from its own", () => {
    release("a1a1a1a1a1", "v1");
    release("b2b2b2b2b2", "v1");
    current("b2b2b2b2b2");
    write(state + "/doorbell.json", { version: "a1a1a1a1a1", at: "x" });
    expect(doorbellStatus(state, H())).toEqual({ version: "a1a1a1a1a1", current: "b2b2b2b2b2", behind: false });
    release("c3c3c3c3c3", "v3");
    current("c3c3c3c3c3");
    expect(doorbellStatus(state, H()).behind).toBe(true);
    // a checkout's doorbell (no version) is never behind
    write(state + "/doorbell.json", { version: null, at: "x" });
    expect(doorbellStatus(state, H()).behind).toBe(false);
  });
});

describe("codexPmRelease", () => {
  it("requires the same live launcher and installed script on Linux and macOS", () => {
    const harness = dir + "/installed harness";
    fs.mkdirSync(harness);
    const script = fs.realpathSync(harness) + "/releases/abc123/core/pm-codex.mjs";
    const pm = { harness: "codex", pid: 42, start: "123" };
    const live = { start: pm.start, state: "S", args: `/usr/bin/node ${script} run model` };
    const release = (p: object | null) => codexPmRelease(pm, () => p, harness);
    expect(release(live)).toBe("abc123");
    expect(release({ ...live, argv: ["node", script, "run"] })).toBe("abc123");
    expect(release({ ...live, start: "456" })).toBeNull();
    expect(release({ ...live, state: "Z" })).toBeNull();
    expect(release(null)).toBeNull();
    expect(release({ ...live, argv: ["node", script, "hook"] })).toBeNull();
    expect(release({ ...live, args: "echo " + live.args })).toBeNull();
    expect(release({ ...live, args: live.args.replace("installed harness", "other") })).toBeNull();
    expect(codexPmRelease({ ...pm, start: null }, () => live, harness)).toBeNull();
    expect(codexPmRelease({ ...pm, harness: "agy" }, () => live, harness)).toBeNull();
  });
});

describe("doorbellsInUse", () => {
  it("names no release for a PM on the live folder", () => {
    write(dir + "/machine.json", { projects: [repo] });
    write(state + "/doorbell.json", { version: "a1a1a1a1a1", live: true, at: "x" });
    const r = spawnSync("node", ["--input-type=module", "-e", "const m = await import(process.argv[1]); for (const v of m.doorbellsInUse()) console.log(v)", CORE + "/doorbell-check.mjs"], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("");
  });
});
