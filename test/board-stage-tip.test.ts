// The stage strip's tooltip (T52): its six rows, Building's step, what each stage means, and where it's placed.
import { describe, expect, it } from "vitest";
import { placeTip, sinceOf, STAGE_MEANS, STAGES, stepWords, tipRows } from "../board/src/ly1/stageTip";

describe("the tooltip's rows", () => {
  it("lists the six stages in order, the reached ones done, the current one now, the rest later", () => {
    const rows = tipRows({ stage: "review" });
    expect(rows.map(r => r.text)).toEqual(["Queued", "Briefed", "Building", "Review", "For you", "Merged"]);
    expect(rows.map(r => r.state)).toEqual(["done", "done", "done", "now", "later", "later"]);
  });
  it("gives Building its step, and only on the current row", () => {
    expect(tipRows({ stage: "building", step: 2, steps: 4 })[2]!.text).toBe("Building · step 2 of 4");
    expect(tipRows({ stage: "review", step: 2, steps: 4 })[2]!.text).toBe("Building");
  });
  it("says Building's step plainly whatever is known", () => {
    expect(stepWords({ stage: "building", step: 3 })).toBe("step 3");
    expect(stepWords({ stage: "building", steps: 2 })).toBe("none of 2 steps done yet");
    expect(stepWords({ stage: "building" })).toBe("");
    expect(stepWords({ stage: "you", step: 1, steps: 2 })).toBe("");
  });
  it("starts and ends at the first and last stage", () => {
    expect(tipRows({ stage: "queued" }).map(r => r.state)).toEqual(["now", "later", "later", "later", "later", "later"]);
    expect(tipRows({ stage: "merged" }).map(r => r.state)).toEqual(["done", "done", "done", "done", "done", "now"]);
  });
  it("has one plain line for every stage", () => {
    for (const s of STAGES) expect(STAGE_MEANS[s]).toMatch(/^\S.{8,}$/);
    expect(STAGE_MEANS.review).toBe("Done; the PM is reviewing it");
    expect(STAGE_MEANS.you).toBe("Waiting on you: a look or a merge");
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
