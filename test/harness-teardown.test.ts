// T220: the shared harness setup (test/helpers/harness.ts) removes each test's scratch project, also when the test fails.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { dir, made } from "./helpers/harness";

describe("harness teardown", () => {
  const seen: string[] = [];
  it("a passing test's folder", () => { seen.push(dir); fs.writeFileSync(dir + "/f", "x"); });
  it.fails("a failing test's folder", () => { seen.push(dir); throw new Error("this test fails on purpose"); });
  it("both are gone by the next test; only this one's is left", () => {
    expect(seen.map(d => fs.existsSync(d))).toEqual([false, false]);
    expect(made.slice(-3)).toEqual([...seen, dir]);
    expect(fs.existsSync(dir)).toBe(true);
  });
});
