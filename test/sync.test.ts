// T146: the PM runs the doorbell from one real folder, HARNESS/doorbell-live, that each `ringmaster sync` brings to the
// current release's doorbell/ file by file; Claude Code watches the folder and reloads the doorbell with no PM restart. A
// file that's the same stays byte for byte (a merge that doesn't touch the doorbell reloads nothing), a changed one is
// written beside the folder and renamed in, and a file the release dropped goes.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BIN, ROOT, config, dir, env, read } from "./helpers/harness";
import { doorbellHash, updateLive } from "../core/doorbell-check.mjs";

const H = () => dir + "/h", LIVE = () => H() + "/doorbell-live";
function release(hash: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    const f = `${H()}/releases/${hash}/doorbell/${rel}`;
    fs.mkdirSync(f.replace(/\/[^/]+$/, ""), { recursive: true });
    fs.writeFileSync(f, text);
  }
}
const live = (rel: string) => fs.readFileSync(`${LIVE()}/${rel}`, "utf8");
const BASE = { "hooks/hooks.json": '{"modules":["./register.tsx"]}', "hooks/register.tsx": "v1", "hooks/bell.ts": "bell", ".claude-plugin/plugin.json": "{}" };

describe("updateLive: the live doorbell folder", () => {
  it("copies a release's doorbell/ in, with the release noted, and its hash matches the release's", () => {
    release("a1a1a1a1a1", BASE);
    const r = updateLive(H(), "a1a1a1a1a1");
    expect(r.written.sort()).toEqual(Object.keys(BASE).sort())
    expect(live(".release")).toBe("a1a1a1a1a1\n");
    expect(live("hooks/register.tsx")).toBe("v1");
    expect(doorbellHash(LIVE())).toBe(doorbellHash(`${H()}/releases/a1a1a1a1a1/doorbell`));
    expect(fs.existsSync(H() + "/.doorbell-live.tmp")).toBe(false);
  });

  it("leaves a file that's the same alone (same inode, same mtime), renames a changed one in, removes a dropped one", () => {
    release("a1a1a1a1a1", { ...BASE, "hooks/old.ts": "gone soon", "extra/deep/x.ts": "x" });
    updateLive(H(), "a1a1a1a1a1");
    const before = fs.statSync(`${LIVE()}/hooks/bell.ts`);
    const changedBefore = fs.statSync(`${LIVE()}/hooks/register.tsx`);
    release("b2b2b2b2b2", { ...BASE, "hooks/register.tsx": "v2" });
    const r = updateLive(H(), "b2b2b2b2b2");
    expect(r).toEqual({ written: ["hooks/register.tsx"], removed: ["extra/deep/x.ts", "hooks/old.ts"] });
    const after = fs.statSync(`${LIVE()}/hooks/bell.ts`);
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    // renamed in: a new file, never the old one rewritten in place
    expect(fs.statSync(`${LIVE()}/hooks/register.tsx`).ino).not.toBe(changedBefore.ino);
    expect(live("hooks/register.tsx")).toBe("v2");
    expect(live(".release")).toBe("b2b2b2b2b2\n");
    expect(fs.existsSync(`${LIVE()}/hooks/old.ts`)).toBe(false);
    expect(fs.existsSync(`${LIVE()}/extra`)).toBe(false);
  });

  it("keeps what Claude Code writes into a folder it loads (.claude-plugin/types) and node_modules", () => {
    release("a1a1a1a1a1", BASE);
    updateLive(H(), "a1a1a1a1a1");
    fs.mkdirSync(`${LIVE()}/.claude-plugin/types/claude-code`, { recursive: true });
    fs.writeFileSync(`${LIVE()}/.claude-plugin/types/claude-code/index.d.ts`, "types");
    release("b2b2b2b2b2", BASE);
    expect(updateLive(H(), "b2b2b2b2b2")).toEqual({ written: [], removed: [] });
    expect(live(".claude-plugin/types/claude-code/index.d.ts")).toBe("types");
    // and the hash ignores them, and the release note: same code, same hash
    expect(doorbellHash(LIVE())).toBe(doorbellHash(`${H()}/releases/b2b2b2b2b2/doorbell`));
  });

  it("refuses a release with no doorbell, changing nothing", () => {
    release("a1a1a1a1a1", BASE);
    updateLive(H(), "a1a1a1a1a1");
    fs.mkdirSync(`${H()}/releases/c3c3c3c3c3`, { recursive: true });
    expect(() => updateLive(H(), "c3c3c3c3c3")).toThrow(/no doorbell/);
    expect(live(".release")).toBe("a1a1a1a1a1\n");
  });
});

describe("ringmaster sync's live step (ringmaster __live)", () => {
  const run = (hash: string) => spawnSync(BIN, ["__live", hash], { env: env(), encoding: "utf8" });

  it("brings the folder to the release and records it; a second run for the same release starts no node", () => {
    release("a1a1a1a1a1", BASE);
    const r = run("a1a1a1a1a1");
    expect(r.status, r.stderr).toBe(0);
    expect(live("hooks/register.tsx")).toBe("v1");
    expect(read(H() + "/doorbell-live.json")).toMatchObject({ release: "a1a1a1a1a1" });
    // recorded as done: a changed release folder under the same hash isn't copied again
    fs.writeFileSync(`${H()}/releases/a1a1a1a1a1/doorbell/hooks/register.tsx`, "changed");
    expect(run("a1a1a1a1a1").status).toBe(0);
    expect(live("hooks/register.tsx")).toBe("v1");
  });

  it("a copy that fails says so and records nothing, so the next sync tries again", () => {
    release("a1a1a1a1a1", BASE);
    run("a1a1a1a1a1");
    release("b2b2b2b2b2", { ...BASE, "hooks/register.tsx": "v2" });
    // the live folder's hooks/ can't be written
    fs.chmodSync(`${LIVE()}/hooks`, 0o500);
    try {
      const r = run("b2b2b2b2b2");
      expect(r.status).toBe(0);
      expect(r.stderr).toContain("couldn't bring the PM's doorbell folder");
      expect(read(H() + "/doorbell-live.json")).toMatchObject({ release: "a1a1a1a1a1" });
      // the file written beside the folder for the rename doesn't stay behind
      expect(fs.existsSync(H() + "/.doorbell-live.tmp")).toBe(false);
    } finally { fs.chmodSync(`${LIVE()}/hooks`, 0o700); }
    expect(run("b2b2b2b2b2").status).toBe(0);
    expect(live("hooks/register.tsx")).toBe("v2");
  });

  it("does nothing for a release with no doorbell", () => {
    fs.mkdirSync(`${H()}/releases/c3c3c3c3c3`, { recursive: true });
    expect(run("c3c3c3c3c3").status).toBe(0);
    expect(fs.existsSync(LIVE())).toBe(false);
  });
});

describe("ringmaster pm: the doorbell's folder", () => {
  // a stand-in claude that prints its arguments; the harness copy is this checkout (current links to it)
  function pm() {
    fs.mkdirSync(dir + "/bin", { recursive: true });
    fs.writeFileSync(dir + "/bin/claude", '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    fs.mkdirSync(H(), { recursive: true });
    fs.symlinkSync(ROOT, H() + "/current");
    config();
    const r = spawnSync(BIN, ["pm"], { env: env({ PATH: `${dir}/bin:${process.env.PATH}` }), encoding: "utf8", timeout: 30_000 });
    expect(r.status, r.stderr).toBe(0);
    const args = r.stdout.split("\n");
    return args[args.indexOf("--plugin-dir") + 1];
  }

  it("passes the live folder once a sync has made it", () => {
    release("a1a1a1a1a1", BASE);
    updateLive(H(), "a1a1a1a1a1");
    expect(pm()).toBe(H() + "/doorbell-live");
  });

  it("passes the release's own doorbell until then", () => {
    expect(pm()).toBe(ROOT + "/doorbell");
  });
});
