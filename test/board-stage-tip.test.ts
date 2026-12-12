// A card's stages in words (stageTip.ts): Checks in plain words (T494), where a tooltip is placed, a member's time on its
// work. The old card's stage strip and its seven-row tooltip went with the old shape (T541): the track (T539) has the stages.
import { describe, expect, it } from "vitest";
import { checksWords, placeTip, sinceOf } from "../board/src/ly1/stageTip";

describe("Checks in plain words (T494)", () => {
  const running = { stage: "checks" as const, checks: { state: "running" as const, failed: [], pending: ["Test suite", "Private-data scan"], pr: 7 } };
  const passed = { stage: "checks" as const, checks: { state: "passed" as const, failed: [], pending: [] } };
  const failed = { stage: "checks" as const, checks: { state: "failed" as const, failed: ["Test suite"], pending: ["Private-data scan"] } };
  it("says running (and which), passed, or failed (and which)", () => {
    expect(checksWords(running)).toBe("Checks running: test suite, private-data scan");
    expect(checksWords(passed)).toBe("Checks passed");
    expect(checksWords(failed)).toBe("Checks failed: test suite");
    expect(checksWords({ stage: "checks", checks: { state: "running", failed: [], pending: ["CodeRabbit"] } })).toBe("Checks running: CodeRabbit");
    expect(checksWords({ stage: "review" })).toBe("");
  });
});

describe("placing the tooltip", () => {
  const view = { width: 402, height: 874 }, tip = { width: 200, height: 150 };
  const strip = (left: number, top: number) => ({ left, top, right: left + 120, bottom: top + 22 });
  it("goes under its strip, lined up with its left edge", () => {
    expect(placeTip(strip(40, 100), tip, view)).toEqual({ left: 40, top: 128, side: "below" });
  });
  it("stays inside the window's sides", () => {
    expect(placeTip(strip(300, 100), tip, view).left).toBe(402 - 8 - 200);
    expect(placeTip(strip(2, 100), tip, view).left).toBe(8);
  });
  it("goes above it near the window's foot", () => {
    expect(placeTip(strip(40, 800), tip, view)).toEqual({ left: 40, top: 800 - 6 - 150, side: "above" });
  });
  it("stays under it when neither side has room and under has more", () => {
    expect(placeTip(strip(40, 60), { width: 200, height: 900 }, view).side).toBe("below");
  });
});

describe("a member card's time on its work (T72)", () => {
  it("is its now's since, or the send-back's when that's later", () => {
    const now = "2026-11-23T17:00:00-05:00", back = "2026-11-23T22:07:03.048Z", early = "2026-11-23T21:00:00.000Z";
    expect(sinceOf(now, [{ stage: "review" }])).toBe(now);
    expect(sinceOf(now, [{ stage: "building", since: back }])).toBe(back);
    expect(sinceOf(now, [{ stage: "building", since: early }])).toBe(now);
    expect(sinceOf(undefined, [{ stage: "building", since: back }])).toBe(back);
    expect(sinceOf(undefined, [])).toBeUndefined();
  });
});
