// The stage strip's tooltip (T52): its seven rows, Building's step, what each stage means, and where it's placed.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { checksWords, placeTip, sinceOf, STAGE_MEANS, stageMeans, STAGES, stepWords, tipRows } from "../board/src/ly1/stageTip";
import { stageWord, Strip } from "../board/src/ly1/faces";

// the strip's tooltip is a portal to document.body, which the server renderer can't draw: nothing here (as board-one-card)
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

describe("the tooltip's rows", () => {
  it("lists the seven stages in order, the reached ones done, the current one now, the rest later", () => {
    const rows = tipRows({ stage: "review" });
    expect(rows.map(r => r.text)).toEqual(["Queued", "Briefed", "Building", "Review", "Checks", "For you", "Merged"]);
    expect(rows.map(r => r.state)).toEqual(["done", "done", "done", "now", "later", "later", "later"]);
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
    expect(tipRows({ stage: "queued" }).map(r => r.state)).toEqual(["now", "later", "later", "later", "later", "later", "later"]);
    expect(tipRows({ stage: "merged" }).map(r => r.state)).toEqual(["done", "done", "done", "done", "done", "done", "now"]);
  });
  it("has one plain line for every stage", () => {
    for (const s of STAGES) expect(STAGE_MEANS[s]).toMatch(/^\S.{8,}$/);
    expect(STAGE_MEANS.review).toBe("Done; the PM is reviewing it");
    expect(STAGE_MEANS.you).toBe("Waiting on you: a look or a merge");
  });
});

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
  it("its tooltip row carries the state; its line says it in full; Review keeps its own", () => {
    expect(tipRows(failed).map(r => r.text)).toEqual(["Queued", "Briefed", "Building", "Review", "Checks · failed", "For you", "Merged"]);
    expect(tipRows(failed).map(r => r.state)).toEqual(["done", "done", "done", "done", "now", "later", "later"]);
    expect(stageMeans(running)).toBe("Checks running: test suite, private-data scan");
    expect(stageMeans({ stage: "review" })).toBe(STAGE_MEANS.review);
  });
  it("the strip's word: Checks running, passed, failed; Review and For you unchanged", () => {
    expect([running, passed, failed].map(stageWord)).toEqual(["Checks running", "Checks passed", "Checks failed"]);
    expect(stageWord({ stage: "review" })).toBe("Review");
    expect(stageWord({ stage: "you" })).toBe("For you");
  });
  const render = (s: Parameters<typeof Strip>[0]["s"]) => {
    const g = globalThis as { document?: unknown };
    g.document = { body: {} };
    try { return renderToStaticMarkup(createElement(Strip, { s })); } finally { delete g.document; }
  };
  it("the strip's markup: seven pips, Checks' one current, its state on it, its words in the label", () => {
    const h = render(failed);
    expect(h).toContain('data-stage="checks" data-checks="failed" aria-label="stage: Checks failed: test suite (Queued, Briefed, Building, Review, Checks, For you, Merged)"');
    expect(h.match(/<i[ >]/g)).toHaveLength(7);
    expect(h).toMatch(/<span class="pips" aria-hidden="true">(<i data-on=""><\/i>){4}<i data-at=""><\/i><i><\/i><i><\/i><\/span>/);
    expect(h).toContain('<span class="word">Checks failed</span>');
    const r = render({ stage: "review" });
    expect(r).toContain('data-stage="review" aria-label="stage: Review (Queued, Briefed, Building, Review, Checks, For you, Merged)"');
    expect(r).not.toContain("data-checks");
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
