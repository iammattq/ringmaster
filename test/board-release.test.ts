// The release the running harness includes (T108): the newest v* tag behind sync.json's commit in the machine's source
// checkout, on the board's state as `release`; null when no tag is behind it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState, releaseOf } = await import("../core/board/state.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const src = dir + "/source";
fs.mkdirSync(src);
const git = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
const commit = (m: string) => { git("commit", "-q", "--allow-empty", "-m", m); return git("rev-parse", "--short=10", "HEAD"); };
const first = commit("one");
const tagged = commit("two");
git("tag", "v0.2.0");
git("tag", "not-a-release");
const after = commit("three");

describe("the harness's release (T108)", () => {
  it("is the newest v* tag behind the commit, none before the first tag", () => {
    expect(releaseOf(tagged, src)).toBe("v0.2.0");
    expect(releaseOf(after, src)).toBe("v0.2.0");
    expect(releaseOf(first, src)).toBeNull();
  });

  it("is null without a commit or a checkout, or for a commit the checkout doesn't have", () => {
    expect(releaseOf(undefined, src)).toBeNull();
    expect(releaseOf(after, "")).toBeNull();
    expect(releaseOf(after, dir + "/nowhere")).toBeNull();
    expect(releaseOf("0123456789", src)).toBeNull();
    expect(releaseOf("--help", src)).toBeNull();
  });

  it("a tag cut on a commit already asked about shows within a minute", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect(releaseOf(after, src)).toBe("v0.2.0");
      git("tag", "v0.3.0", after);
      expect(releaseOf(after, src)).toBe("v0.2.0"); // cached for up to a minute
      vi.setSystemTime(Date.now() + 61_000);
      expect(releaseOf(after, src)).toBe("v0.3.0");
      const next = commit("four");
      expect(releaseOf(next, src)).toBe("v0.3.0");
    } finally { vi.useRealTimers(); }
  });

  it("a git that times out keeps the last answer; git's own no-tag answer is null", () => {
    const bin = dir + "/slow-bin", PATH = process.env.PATH;
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(bin + "/git", "#!/bin/sh\nexec sleep 3\n", { mode: 0o755 });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect(releaseOf(tagged, src)).toBe("v0.2.0");
      vi.setSystemTime(Date.now() + 61_000);
      process.env.PATH = bin + ":" + PATH; // git now hangs past the 1 s timeout
      expect(releaseOf(tagged, src)).toBe("v0.2.0");
      expect(releaseOf(first, src)).toBeNull(); // nothing to keep
      process.env.PATH = PATH;
      vi.setSystemTime(Date.now() + 61_000);
      expect(releaseOf(first, src)).toBeNull(); // git answers: no tag behind it
    } finally { process.env.PATH = PATH; vi.useRealTimers(); }
  }, 10_000);

  it("is on the board's state beside sync, from sync.json's commit and the machine's source", () => {
    const repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(dir + "/machine.json", { projects: [repo], source: src });
    put(dir + "/h/sync.json", { hash: "abcdef1234", commit: tagged, ok: true });
    const s = readState(repo);
    expect(s.sync).toMatchObject({ hash: "abcdef1234", commit: tagged });
    expect(s.release).toBe("v0.2.0");
    put(dir + "/h/sync.json", { hash: "abcdef1234", commit: first, ok: true });
    expect(readState(repo).release).toBeNull();
  });
});
