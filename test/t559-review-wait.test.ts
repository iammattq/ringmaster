// T559 (T574's review, defect 2): a member building nothing still shows its question, permission prompt or block,
// on one of its In review cards (its latest taken), never on two; a member with a Building card keeps T574's rule.
import { describe, expect, it } from "vitest";
import { holdersFor, holderWords } from "../core/board/holder.mjs";

const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const plain = (t?: string) => t?.replace(/ /g, " ");
const words = (hs: Record<string, any>) => Object.fromEntries(Object.entries(hs).map(([c, h]) => [c, plain(holderWords(h, T0)!.text)]));

const asks = { kind: "question", to: "you", at: ago(30), text: "which name?" };
const prompt = { kind: "you", text: "A permission prompt in its window" };

describe("a member building nothing: its wait on its one In review card (T559)", () => {
  const only = (wait: object) => holdersFor({
    progress: { stages: { T4: { stage: "review", who: "eng2" } }, facts: { T4: { doneAt: ago(8) } }, started: [{ id: "T4", at: ago(60) }] },
    waiting: { eng2: wait },
  });
  it("a question to the designer", () => {
    expect(words(only(asks))).toEqual({ T4: "Waiting on you · question · 30 min" });
  });
  it("a permission prompt", () => {
    expect(words(only(prompt))).toEqual({ T4: "Waiting on you · permission" });
  });
  it("a question to the PM, and a block (red)", () => {
    expect(words(only({ kind: "question", to: "the PM", at: ago(4) }))).toEqual({ T4: "eng2 waiting on PM · 4 min" });
    const b = only({ kind: "blocked", at: ago(2), text: "no PC" });
    expect(words(b)).toEqual({ T4: "eng2 blocked · no PC · 2 min" });
    expect(b.T4.red).toBe(true);
  });
  it("a hold is not a question: the In review card stays the PM's", () => {
    expect(words(only({ kind: "parked", text: "waits for the pick", at: ago(5) }))).toEqual({ T4: "PM · review not started · 8 min" });
  });
  it("two cards in review: the wait shows on one, its latest taken, never both", () => {
    const hs = holdersFor({
      progress: {
        stages: { T3: { stage: "checks", who: "eng2", checks: { state: "passed" } }, T4: { stage: "review", who: "eng2" } },
        facts: { T3: { doneAt: ago(40) }, T4: { doneAt: ago(8) } }, started: [{ id: "T3", at: ago(300) }, { id: "T4", at: ago(60) }],
      },
      waiting: { eng2: asks },
    });
    expect(words(hs)).toEqual({ T3: "PM · review not started · 40 min", T4: "Waiting on you · question · 30 min" });
  });
  it("a newer card waiting on a look: the wait goes to the card in review, never lost", () => {
    const hs = holdersFor({
      progress: {
        stages: { T3: { stage: "review", who: "eng2" }, T4: { stage: "you", who: "eng2", kind: "look" } },
        facts: { T3: { doneAt: ago(40) } }, started: [{ id: "T3", at: ago(300) }, { id: "T4", at: ago(60) }],
      },
      waiting: { eng2: { kind: "question", to: "the PM", at: ago(4) } },
    });
    expect(words(hs).T3).toBe("eng2 waiting on PM · 4 min");
    expect(words(hs).T4).not.toMatch(/waiting on PM/);
  });
  it("its only card waiting on the designer's look: the question on that card's holder line (T594)", () => {
    const youOnly = (wait: object) => holdersFor({
      progress: { stages: { T4: { stage: "you", who: "eng2" } }, facts: { T4: { item: { kind: "look", at: ago(10) } } }, started: [{ id: "T4", at: ago(60) }] },
      waiting: { eng2: wait },
    });
    expect(words(youOnly(asks))).toEqual({ T4: "Waiting on you · question · 30 min" });
    expect(words(youOnly({ kind: "question", to: "the PM", at: ago(4) }))).toEqual({ T4: "eng2 waiting on PM · 4 min" });
    // a hold, or no wait: the look's line, as before
    expect(words(youOnly({ kind: "parked", text: "waits for the pick", at: ago(5) }))).toEqual({ T4: "Waiting on you · look · 10 min" });
    expect(words(holdersFor({ progress: { stages: { T4: { stage: "you", who: "eng2" } }, facts: { T4: { item: { kind: "look", at: ago(10) } } } } }))).toEqual({ T4: "Waiting on you · look · 10 min" });
  });
  it("T574 still holds: with a Building card, the wait is the Building card's alone", () => {
    const hs = holdersFor({
      progress: { stages: { T4: { stage: "review", who: "eng2" }, T5: { stage: "building", who: "eng2" } }, facts: { T4: { doneAt: ago(8) } }, started: [{ id: "T4", at: ago(60) }, { id: "T5", at: ago(20) }] },
      waiting: { eng2: asks },
    });
    expect(words(hs)).toEqual({ T4: "PM · review not started · 8 min", T5: "Waiting on you · question · 30 min" });
  });
  it("another member's wait never reaches this member's card", () => {
    const hs = holdersFor({
      progress: { stages: { T4: { stage: "review", who: "eng2" } }, facts: { T4: { doneAt: ago(8) } } },
      waiting: { eng3: asks },
    });
    expect(words(hs)).toEqual({ T4: "PM · review not started · 8 min" });
  });
});
