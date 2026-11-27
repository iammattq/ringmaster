// T245 review 1: the push guard runs on every Bash call in every session, so a line with no "push" in it runs no git.
import { describe, expect, it, vi } from "vitest";

const calls: string[][] = [];
vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof import("node:child_process")>();
  return { ...real, execFileSync: (cmd: string, args: string[], ...rest: unknown[]) => { calls.push([cmd, ...(args ?? [])]); return (real.execFileSync as any)(cmd, args, ...rest); } };
});

describe("the push guard's cost", () => {
  it("runs no git for a line without push, and does for one with it", async () => {
    const { pushesOtherMain } = await import("../core/tool-guard.mjs");
    calls.length = 0;
    expect(pushesOtherMain("git -C ../x log --oneline -1 main && ls", "/tmp", "/tmp")).toBe("");
    expect(pushesOtherMain("pnpm test", "/tmp", "/tmp")).toBe("");
    expect(calls.filter(c => c[0] === "git")).toEqual([]);
    pushesOtherMain("git -C ../x push origin X:main", "/tmp", "/tmp");
    expect(calls.filter(c => c[0] === "git").length).toBeGreaterThan(0);
  });
});
