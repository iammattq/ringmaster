// T340: the whole suite's average time on the PC per release window, from heavy's times (heavy-times.jsonl).
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { fillSuite, isWholeSuite, unwrapCmd, snapshot, suiteLine, suiteOf, windows, withSuite } from "../core/metrics.mjs";

const H = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 24, h, m)).toISOString();
/** v0.1.0 up to 10:00, v0.2.0 from 10:00 to 20:00. */
const rel = [
  { version: "v0.1.0", status: "tagged", at: H(10), items: ["T1"] },
  { version: "v0.2.0", status: "tagged", at: H(20), items: ["T3"] },
];
const [w1, w2] = windows(rel);
const run = (at: string, secs: number, o: Record<string, unknown> = {}) => ({ at, machine: "pc", kind: "suite", label: "x-suite", cmd: "pnpm test", secs, code: 0, ...o });

describe("which runs count", () => {
  const whole = (cmd: string) => isWholeSuite(cmd, "pnpm test", "vitest run");
  it("is the config's suite, or the package's test script run bare (as is, npx, pnpm exec, pnpm), however it's wrapped", () => {
    for (const c of ["pnpm test", "sh -c pnpm test", "vitest run", "npx vitest run", "pnpm exec vitest run", "pnpm vitest run",
      "-- npx vitest run", "sh -c npx vitest run", "bash -c pnpm test", "env CI=1 npx vitest run", "env A=1 B=2 pnpm exec vitest run",
      "CI=1 pnpm test", "-- env CI=1 sh -c pnpm vitest run"]) expect([c, whole(c)]).toEqual([c, true]);
    expect(unwrapCmd("-- env CI=1 sh -c pnpm vitest run")).toBe("pnpm vitest run");
  });
  it("isn't a run with file args or flags, '&&', ';' or a pipe; nor the script with no package script known", () => {
    for (const c of ["npx vitest run test/status.test.ts", "pnpm test test/status.test.ts", "npx vitest run --reporter=dot",
      "bash -c pnpm install --frozen-lockfile --silent && pnpm test", "sh -c cd board && pnpm install --frozen-lockfile --silent && cd .. && pnpm test",
      'sh -c pnpm test 2>&1 | grep -E "Test Files|Tests "', "sh -c pnpm install --frozen-lockfile --silent; npx vitest run",
      "pnpm test || true", "pnpm test:doorbell", "sh board/e2e/t87-pc.sh out"]) expect([c, whole(c)]).toEqual([c, false]);
    expect(isWholeSuite("npx vitest run", "pnpm test", null)).toBe(false);
    expect(isWholeSuite("pnpm test", "", null)).toBe(false);
  });
  it("averages the window's passing whole-suite runs on the PC: not targeted, failed, laptop, other kinds or other windows", () => {
    const runs = [
      run(H(11), 300), run(H(12), 420, { cmd: "sh -c pnpm test" }), run(H(12, 30), 360, { cmd: "-- npx vitest run" }),
      run(H(13), 20, { cmd: "npx vitest run test/metrics.test.ts" }), // targeted
      run(H(14), 999, { code: 1 }), // failed
      run(H(15), 999, { machine: "laptop" }),
      run(H(16), 999, { kind: "capture" }),
      run(H(9), 999), // v0.1.0's
      run(H(21), 999), // after the tag
      run(H(17), Number.NaN),
    ];
    expect(suiteOf(w2, runs, "pnpm test", "vitest run")).toEqual({ avgSecs: 360, runs: 3 });
    expect(suiteOf(w2, runs, "pnpm test")).toEqual({ avgSecs: 360, runs: 2 }); // no package script: only the config's suite
    expect(suiteOf(w1, runs, "pnpm test")).toEqual({ avgSecs: 999, runs: 1 });
  });
  it("rounds to one place; none in the window is null", () => {
    expect(suiteOf(w2, [run(H(11), 100.04), run(H(12), 100.1)], "pnpm test")).toEqual({ avgSecs: 100.1, runs: 2 });
    expect(suiteOf(w2, [], "pnpm test")).toEqual({ avgSecs: null, runs: 0 });
    expect(suiteOf(w2, undefined, "pnpm test")).toEqual({ avgSecs: null, runs: 0 });
  });
  it("goes in the snapshot, named partial when there's none", () => {
    const src = { releases: rel, lines: [], start: H(1), bellStart: H(2), bell: [], ledger: [], inbox: [], events: [], stats: {}, merges: [], pmCost: null, suite: "pnpm test", testScript: "vitest run" };
    const s = snapshot(w2, { ...src, runs: [run(H(11), 240), run(H(12), 260, { cmd: "pnpm exec vitest run" })] });
    expect(s.suite).toEqual({ avgSecs: 250, runs: 2 });
    expect(s.partial).not.toContain("suite.avgSecs");
    const none = snapshot(w1, { ...src, runs: [run(H(11), 240)] });
    expect(none.suite).toEqual({ avgSecs: null, runs: 0 });
    expect(none.partial).toContain("suite.avgSecs");
  });
});

describe("the backfill", () => {
  const old = {
    v: 1, version: "v0.2.0", from: H(10), to: H(20), partial: ["cards.firstPass", "you.minutes"],
    cards: { merged: 4, feature: 3, fix: 1, firstPass: null, sizeMedian: 120 }, you: { minutes: null }, perCard: { usd: 5 }, categories: { fix: { merged: 1 } },
  };
  it("fills only suite (and its partial entry) on a snapshot written before it", () => {
    const s = fillSuite(old, w2, { runs: [run(H(11), 300), run(H(12), 360, { cmd: "npx vitest run" })], suite: "pnpm test", testScript: "vitest run" });
    const { suite, ...rest } = s;
    expect(suite).toEqual({ avgSecs: 330, runs: 2 });
    expect(rest).toEqual(old);
    const none = fillSuite(old, w2, { runs: [], suite: "pnpm test" });
    expect({ ...none, partial: old.partial, suite: undefined }).toEqual({ ...old, suite: undefined });
    expect(none.partial).toEqual(["cards.firstPass", "you.minutes", "suite.avgSecs"]);
  });
  it("is idempotent, and a later fill clears a partial suite it can now fill", () => {
    const none = withSuite(old, { avgSecs: null, runs: 0 });
    expect(withSuite(none, { avgSecs: null, runs: 0 })).toEqual(none);
    const filled = withSuite(none, { avgSecs: 300, runs: 1 });
    expect(filled.partial).toEqual(old.partial);
  });
});

describe("the show line", () => {
  it("says the average in minutes to one place and the runs, or why there's none", () => {
    expect(suiteLine({ suite: { avgSecs: 252, runs: 12 } })).toBe("average test run: 4.2 min over 12 passing whole-suite runs on the PC");
    expect(suiteLine({ suite: { avgSecs: 60, runs: 1 } })).toBe("average test run: 1.0 min over 1 passing whole-suite run on the PC");
    expect(suiteLine({ suite: { avgSecs: null, runs: 0 } })).toMatch(/not recorded yet/);
    expect(suiteLine({})).toMatch(/backfill fills it/);
  });
});
