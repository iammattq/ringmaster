// T376: heavy-times lines carry the card, commit and tree, and seconds waited apart from running; a green run on the
// same content and command right after a red one is a rerun-pass.
import { describe, expect, it } from "vitest";
import { PC_SLOT_MARK, remoteScript, timesFields } from "../core/heavy.mjs";
import { checksOf, isRed, markRerunPasses } from "../core/metrics.mjs";

describe("a times line's fields", () => {
  const snap = { commit: "snapc", head: "h1", tree: "t1", dirty: true };
  it("reads the card from the branch and keeps HEAD, the tree and whether the tree was dirty", () => {
    const f = timesFields({ branch: "feature/t376-missing-metrics", snap, asked: 0, t0: 0, end: 1000 });
    expect(f).toMatchObject({ card: "T376", branch: "feature/t376-missing-metrics", commit: "h1", dirty: true, tree: "t1" });
    expect(timesFields({ branch: "main", snap: null, asked: 0, t0: 0, end: 0 })).toMatchObject({ card: null, commit: null, tree: null, dirty: null });
    expect(timesFields({ branch: "", asked: 0, t0: 0, end: 0 })).toMatchObject({ card: null, branch: null });
  });
  it("splits the laptop slot's wait and the PC slot's wait (until the mark) from the running", () => {
    // asked at 0, the laptop slot at 2 s, the PC slot at 10 s, done at 70 s
    expect(timesFields({ asked: 0, t0: 2000, slotAt: 10_000, end: 70_000 })).toMatchObject({ waitSecs: 10, runSecs: 60 });
    // review 1: the snapshot, push and ssh setup (t0..linkAt) are running, not waiting
    expect(timesFields({ asked: 0, t0: 2000, linkAt: 5000, slotAt: 10_000, end: 70_000 })).toMatchObject({ waitSecs: 7, runSecs: 63 });
    // no mark seen (a laptop run, or an old PC script): all of t0..end is running
    expect(timesFields({ asked: 0, t0: 2000, slotAt: null, end: 70_000 })).toMatchObject({ waitSecs: 2, runSecs: 68 });
    // a mark outside the run is ignored
    expect(timesFields({ asked: 0, t0: 2000, slotAt: 1000, end: 70_000 })).toMatchObject({ waitSecs: 2, runSecs: 68 });
  });
  it("the PC script says when it has its slot, after taking it and before the checkout", () => {
    const s = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, slot: 0, locks: { kind: "suite", slots: 4, cap: 2 }, label: "l", r: "p" });
    const lines = s.split("\n"), mark = lines.findIndex(l => l.includes(PC_SLOT_MARK));
    expect(mark).toBeGreaterThan(lines.findIndex(l => l.includes('> "$d/$slot.kind"')));
    expect(mark).toBeLessThan(lines.findIndex(l => l.includes("git clone")));
    expect(lines[mark]).toMatch(/>&2$/);
  });
});

describe("red runs and rerun-passes", () => {
  const run = (at: string, code: number, over: Record<string, unknown> = {}) => ({ at: `2026-11-30T${at}:00.000Z`, machine: "pc", kind: "suite", cmd: "pnpm exec vitest run", secs: 60, code, card: "T1", tree: "a", runSecs: 50, waitSecs: 10, ...over });
  it("red is a run that ran and failed: not lost, unrun, stopped or at its limit", () => {
    expect([0, 1, 2, 75, 76, 124, 126, 127, 130, 143].map(isRed)).toEqual([false, true, true, false, false, false, false, false, false, false]);
  });
  it("counts a green on the same tree and command right after a red, once", () => {
    const runs = [
      run("10:00", 1), run("10:05", 0), // red then green on tree a: a rerun-pass
      run("10:10", 0), // green again: not after a red
      run("10:15", 1, { tree: "b" }), run("10:20", 0, { tree: "c" }), // a new tree: a fix, not a rerun
      run("10:25", 1, { cmd: "pnpm exec vitest run test/x.test.ts" }), run("10:30", 0), // another command's red
      run("10:35", 1, { tree: "d" }), run("10:40", 76, { tree: "d" }), run("10:45", 0, { tree: "d" }), // a lost run in between
    ];
    expect(markRerunPasses(runs).filter((r: { rerunPass?: boolean }) => r.rerunPass).map((r: { at: string }) => r.at.slice(11, 16))).toEqual(["10:05", "10:45"]);
    // sorted by time first, and an old line with no tree is never one
    expect(markRerunPasses([run("10:05", 0), run("10:00", 1)]).map((r: { rerunPass?: boolean }) => !!r.rerunPass)).toEqual([false, true]);
    expect(markRerunPasses([run("10:00", 1, { tree: undefined }), run("10:05", 0, { tree: undefined })]).some((r: { rerunPass?: boolean }) => r.rerunPass)).toBe(false);
  });
  it("sums a window's merged cards' checks: runs, red, rerun-passes, minutes running and waiting", () => {
    const w = { version: "v1", from: null, to: "2026-11-30T12:00:00.000Z", items: [] };
    const runs = [run("10:00", 1), run("10:05", 0), run("10:10", 0, { card: "T2" }), run("13:00", 1), run("09:00", 0, { card: undefined })];
    expect(checksOf(w, runs, new Set(["T1"]))).toEqual({ runs: 2, red: 1, rerunPasses: 1, runMin: 1.7, waitMin: 0.3 });
  });
});
