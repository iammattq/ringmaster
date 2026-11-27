// A look and the decide it's `for`, pinned as one slot in Your work and answered in one batch (T36, board/src/pairs.ts).
import { describe, expect, it } from "vitest";
import { NEEDS_WORDS, needsWords, pairAnswers, pairCanSend, pairIds, pairStack, pairStart, pairUp, withNotes } from "../board/src/pairs";

const decide = (id: string) => ({ kind: "decide" as const, id, d: { id, q: "?" } });
const look = (id: string, f?: string) => ({ kind: "look" as const, id, l: { id, what: "w", ...(f ? { for: f } : {}) } });
const run = (id: string) => ({ kind: "run" as const, id });

describe("pairUp", () => {
  it("puts a look with its decide, in the decide's place; everything else stays as it was", () => {
    const slots = pairUp([decide("D1"), decide("D2"), look("L1"), look("L2", "D2"), run("R1")]);
    expect(slots.map(s => s.kind === "pair" ? `${s.look.id}+${s.decide.id}` : s.id)).toEqual(["D1", "L2+D2", "L1", "R1"]);
    expect(slots[1]).toMatchObject({ kind: "pair", id: "L2" });
  });
  it("leaves a look alone when its decide isn't shown (answered or cleared), and pairs only the first look for a decide", () => {
    expect(pairUp([look("L1", "D9")]).map(s => s.id)).toEqual(["L1"]);
    expect(pairUp([decide("D1"), look("L1", "D1"), look("L2", "D1")]).map(s => s.id)).toEqual(["L1", "L2"]);
  });
});

describe("pairAnswers", () => {
  it("sends the look's verdict with its own notes and the decide's option with its own", () => {
    expect(pairAnswers({ look: "L1", decide: "D1" }, { verdict: "Needs work", notes: " the gap is off " }, { option: "Merge", notes: "  after the switcher " }))
      .toEqual([{ id: "L1", text: "Needs work: the gap is off" }, { id: "D1", text: "Merge: after the switcher" }]);
    expect(pairAnswers({ look: "L1", decide: "D1" }, { verdict: "Good", notes: "" }, { option: "Wait", notes: " " })).toEqual([{ id: "L1", text: "Good" }, { id: "D1", text: "Wait" }]);
  });
  it("with own words and no option, the decide's answer is the words; the look's verdict goes as before (T78)", () => {
    expect(pairAnswers({ look: "L1", decide: "D1" }, { verdict: "Needs work", notes: " the gap is off " }, { option: null, notes: "  neither: keep it as it is " }))
      .toEqual([{ id: "L1", text: "Needs work: the gap is off" }, { id: "D1", text: "neither: keep it as it is" }]);
  });
  it("Send is on with an option or own words, off with neither (T78)", () => {
    expect(pairCanSend("Merge", "")).toBe(true);
    expect(pairCanSend(null, " my words ")).toBe(true);
    expect(pairCanSend(null, "  ")).toBe(false);
  });
  it("withNotes puts trimmed notes after the word, or leaves the word alone", () => {
    expect(withNotes("Done", " ok ")).toBe("Done: ok");
    expect(withNotes("Done", "")).toBe("Done");
  });
});

describe("Needs work needs words (T113)", () => {
  it("a look's Needs work, or a decide option that reads so, can't go with empty or whitespace notes", () => {
    expect(needsWords("Needs work", "")).toBe(true);
    expect(needsWords("Needs work", "  \n ")).toBe(true);
    expect(needsWords(" needs Work ", "")).toBe(true);
    expect(NEEDS_WORDS).toBe("Say what needs work");
  });
  it("goes with words; Good and other options go bare; no option asks nothing", () => {
    expect(needsWords("Needs work", " the gap is off ")).toBe(false);
    expect(needsWords("Good", "")).toBe(false);
    expect(needsWords("Merge", " ")).toBe(false);
    expect(needsWords(null, "")).toBe(false);
  });
  it("the lone look sends Needs work with its words, Good bare (withNotes)", () => {
    expect(withNotes("Needs work", " the gap is off ")).toBe("Needs work: the gap is off");
    expect(withNotes("Good", "")).toBe("Good");
  });
  it("the pair's decide step: an option Needs work sends only with words; own words alone still send (D-pairwords)", () => {
    expect(pairCanSend("Needs work", "")).toBe(false);
    expect(pairCanSend("Needs work", "   ")).toBe(false);
    expect(pairCanSend("Needs work", "the copy")).toBe(true);
    expect(pairCanSend("Merge", "")).toBe(true);
    expect(pairCanSend(null, "my words")).toBe(true);
  });
});

describe("pairStart", () => {
  it("opens at the look with no verdict held, and at the decide once a verdict is held from step 1", () => {
    expect(pairStart("")).toBe(0);
    expect(pairStart("Good")).toBe(1);
  });
});

describe("the pair on levain's dialog stack (T54)", () => {
  const steps = ["look", "decide"];
  it("opens as a stack of 2, the look in front; the verdict step drops the look; Back restores it", () => {
    expect(pairStack(steps, pairStart(""), true)).toEqual(["look", "decide"]);
    expect(pairStack(steps, 1, true)).toEqual(["decide"]);
    expect(pairStack(steps, 0, true)).toEqual(["look", "decide"]);
  });
  it("reopened with a verdict held, it shows the decide alone; closed, nothing (the whole pair)", () => {
    expect(pairStack(steps, pairStart("Good"), true)).toEqual(["decide"]);
    expect(pairStack(steps, 0, false)).toEqual([]);
    expect(pairStack(steps, 1, false)).toEqual([]);
  });
  it("gives each dialog a key of its own, neither the pair card's id (the card is the stack's cardId)", () => {
    expect(pairIds("L8")).toEqual({ look: "L8/look", decide: "L8/decide" });
  });
});
