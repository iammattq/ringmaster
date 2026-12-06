// T514 (D-pcload2): the PC's waits. Units: a few-file suite run books its PC slot as kind `files` (its own cap, never a
// full-suite place); at most 3 full suites by default; a red PR suite's failed files rerun once (which files, each one's
// result, the command); the rerun log feeds the flaky-tests item (core/flaky.mjs rerunTrees).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { DEFAULT_LIMITS, pcLimits, pcShare, placeKind, remoteScript, testFiles } from "../core/heavy.mjs";
// @ts-ignore
import { RERUN_MAX, passedFiles, rerunCmd, rerunFiles, rerunResults } from "../core/pr.mjs";
// @ts-ignore
import { itemText, plan, rerunTrees, scan } from "../core/flaky.mjs";

describe("a few-file suite run's place on the PC", () => {
  it("is `files` when a --kind suite run names test files; the whole suite, a folder or a shard stays a suite", () => {
    expect(placeKind("suite", ["pnpm", "exec", "vitest", "run", "test/a.test.ts", "test/b.test.ts"], [])).toBe("files");
    expect(placeKind("suite", ["sh", "-c", "pnpm exec vitest run test/x.spec.tsx | tail -30"], [])).toBe("files");
    expect(placeKind("suite", ["sh", "-c", "pnpm test"], [])).toBe("suite");
    expect(placeKind("suite", ["pnpm", "exec", "vitest", "run", "test/"], [])).toBe("suite");
    expect(placeKind("suite", ["pnpm", "exec", "vitest", "run", "--shard=1/4"], [])).toBe("suite");
    // a flag naming a file isn't a file run
    expect(placeKind("suite", ["pnpm", "exec", "vitest", "run", "--exclude=test/slow.test.ts"], [])).toBe("suite");
    // a script that runs everything whatever its arguments (wholeSuite.scripts, T513) stays a suite
    expect(placeKind("suite", ["pnpm", "test:changed", "test/a.test.ts"], ["test:changed"])).toBe("suite");
  });

  it("only a suite becomes `files`; other kinds are themselves, no kind is `job`", () => {
    expect(placeKind("repeat", ["sh", "-c", "vitest run test/a.test.ts"], [])).toBe("repeat");
    expect(placeKind("capture", ["node", "e2e/x.test.mjs"], [])).toBe("capture");
    expect(placeKind(null, ["x"], [])).toBe("job");
    expect(testFiles(["sh", "-c", "vitest run 'test/a.test.ts' \"test/b.spec.tsx\" test/c.test.mjs"])).toEqual(["test/a.test.ts", "test/b.spec.tsx", "test/c.test.mjs"]);
  });

  it("3 full suites and 2 few-file runs by default, each overridable; a few-file run gets a suite's workers", () => {
    expect(DEFAULT_LIMITS).toMatchObject({ suite: 3, files: 2 });
    expect(pcLimits({ pcLimits: { suite: 4, files: 3 } })).toMatchObject({ suite: 4, files: 3 });
    const limits = pcLimits({});
    expect(pcShare({ kind: "files", slots: 10, project: "p", limits })).toEqual({ locks: { kind: "files", slots: 10, cap: 2, project: "p" }, shareThreads: 3 });
    // its slot is marked `files`, so a suite's count of its kind passes it by
    const s = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, r: "p", ...pcShare({ kind: "files", slots: 10, project: "p", limits }) });
    expect(s).toContain("echo files > \"$d/$slot.kind\"");
    expect(s).toContain("2 files jobs already run on the pc (its cap)");
  });
});

describe("rerunning a red PR suite's failed files", () => {
  const OUT = (...f: string[]) => f.map((x) => ` \x1b[31mFAIL\x1b[39m  ${x} > a group > a test`).join("\n");
  it("reruns 1 to 10 named files on a test failure; none when none are named, over 10, or the run went wrong", () => {
    expect(rerunFiles(OUT("test/a.test.ts", "test/b.test.ts", "test/a.test.ts"), 1)).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(rerunFiles("Error: something broke\n", 1)).toEqual([]);
    const eleven = Array.from({ length: RERUN_MAX + 1 }, (_, i) => `test/f${i}.test.ts`);
    expect(rerunFiles(OUT(...eleven), 1)).toEqual([]);
    expect(rerunFiles(OUT(...eleven.slice(0, 10)), 1)).toHaveLength(10);
    for (const code of [0, 76, 124, 127, 130, null]) expect(rerunFiles(OUT("test/a.test.ts"), code)).toEqual([]);
  });

  it("none when it failed some other way too: unhandled errors, a coverage threshold, a summary counting other files", () => {
    const one = OUT("test/a.test.ts");
    expect(rerunFiles(`${one}\n\x1b[31m⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯\x1b[39m\nError: teardown`, 1)).toEqual([]);
    expect(rerunFiles(`${one}\nERROR: Coverage for lines (80%) does not meet global threshold (90%)`, 1)).toEqual([]);
    // a global teardown or --bail: the summary counts files the output doesn't name
    expect(rerunFiles(`${one}\n Test Files  2 failed | 40 passed (42)`, 1)).toEqual([]);
    expect(rerunFiles(`${one}\nTest Suites: 3 failed, 10 passed, 13 total`, 1)).toEqual([]);
    // the summary agreeing is a plain test failure
    expect(rerunFiles(`${one}\n \x1b[2mTest Files \x1b[22m \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m | 41 passed (42)`, 1)).toEqual(["test/a.test.ts"]);
  });

  it("each file passes only when the output shows it passed; a file it never ran fails, even on exit 0", () => {
    const f = ["test/a.test.ts", "test/b.test.ts"];
    const PASS = " \x1b[32m✓\x1b[39m test/a.test.ts \x1b[2m(9 tests)\x1b[22m\n PASS  test/b.test.ts\n";
    expect(passedFiles(PASS)).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(rerunResults(f, PASS, 0)).toEqual({ "test/a.test.ts": "pass", "test/b.test.ts": "pass" });
    // the files taken as some other argument, or passWithNoTests: exit 0, nothing shown for them
    expect(rerunResults(f, " ✓ test/other.test.ts (3 tests)", 0)).toEqual({ "test/a.test.ts": "fail", "test/b.test.ts": "fail" });
    expect(rerunResults(f, "", 0)).toEqual({ "test/a.test.ts": "fail", "test/b.test.ts": "fail" });
    expect(rerunResults(f, ` ✓ test/a.test.ts (2 tests)\n${OUT("test/b.test.ts")}`, 1)).toEqual({ "test/a.test.ts": "pass", "test/b.test.ts": "fail" });
    expect(rerunResults(f, "Error: no tests ran", 1)).toEqual({ "test/a.test.ts": "fail", "test/b.test.ts": "fail" });
    expect(rerunResults(f, OUT("test/b.test.ts"), 76)).toEqual({ "test/a.test.ts": "fail", "test/b.test.ts": "fail" });
  });

  it("runs the files with the suite's runner: the package script's body when it's plain, else the suite", () => {
    expect(rerunCmd(["pnpm test", "sh -c pnpm test", "vitest run", "npx vitest run", "pnpm exec vitest run"], ["test/a.test.ts"])).toBe("pnpm exec vitest run test/a.test.ts");
    expect(rerunCmd(["sh suite.sh", "sh -c sh suite.sh"], ["test/a.test.ts", "test/b c.test.ts"])).toBe("sh suite.sh test/a.test.ts 'test/b c.test.ts'");
  });
});

describe("the rerun log feeds the flaky-tests item (core/flaky.mjs)", () => {
  const DAY = 24 * 3600 * 1000, NOW = Date.parse("2026-12-06T12:00:00Z");
  const iso = (ms: number) => new Date(ms).toISOString();
  let state: string;
  beforeEach(() => { state = fs.mkdtempSync(path.join(os.tmpdir(), "t514-flaky-")); });
  afterEach(() => fs.rmSync(state, { recursive: true, force: true }));
  const log = (...xs: object[]) => fs.writeFileSync(state + "/pr-reruns.jsonl", xs.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const rerun = (o: object) => ({ at: iso(NOW - DAY), branch: "t9-x", sha: "abcdef1234567", files: [], results: {}, code: 1, green: false, ...o });

  it("a file that passed only on its rerun is a flaky fail of that commit; failed or old reruns aren't", () => {
    log(
      rerun({ files: ["test/a.test.ts", "test/b.test.ts"], results: { "test/a.test.ts": "pass", "test/b.test.ts": "fail" } }),
      rerun({ sha: "bbbb", results: { "test/c.test.ts": "fail" } }),
      rerun({ sha: "cccc", at: iso(NOW - 8 * DAY), results: { "test/d.test.ts": "pass" } }),
      "not json" as unknown as object,
    );
    const t = rerunTrees(state, NOW - 7 * DAY);
    expect(t).toEqual([{ tree: "abcdef1234567", passes: [], rerun: true, fails: [{ run: { label: "pr suite t9-x", at: iso(NOW - DAY), commit: "abcdef1234567" }, files: ["test/a.test.ts"] }] }]);
  });

  it("scan counts it with the suite's own flaky trees, and the item names it under its branch", () => {
    log(rerun({ results: { "test/a.test.ts": "pass" } }), rerun({ at: iso(NOW - 2 * DAY), results: { "test/a.test.ts": "pass" } }));
    const got = scan({ runs: [], cmds: ["pnpm test"], state, now: NOW });
    expect(got.files["test/a.test.ts"]).toMatchObject({ flips: 2, trees: ["abcdef1234567"] });
    const p = plan(null, got.files, NOW);
    expect(p.raise).toEqual(["test/a.test.ts"]);
    const { text } = itemText(p.raise, got.files, got.trees, got.loaded);
    expect(text).toContain("abcdef12 (t9-x): a ×2");
    expect(text).toContain("passing when it reran them");
  });

  it("with no log, scan is as before", () => {
    expect(rerunTrees(state, 0)).toEqual([]);
    expect(scan({ runs: [], cmds: ["pnpm test"], state, now: NOW }).files).toEqual({});
  });
});
