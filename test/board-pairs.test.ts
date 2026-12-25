// A look and the decide it's `for`, pinned as one slot in Your work and answered in one batch (T36, board/src/pairs.ts).
import { describe, expect, it } from "vitest";
import { NEEDS_WORDS, holdRev, lookOnly, lookEnds, needsWords, pairAnswers, pairCanSend, pairEnded, pairIds, pairStack, pairStart, pairUp, withNotes, withRev } from "../board/src/pairs";
import { endsPair, pairEnd } from "../core/board/actions.mjs";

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
  it("a Needs work held from before (T315: it sends from step 1, it's never held) opens at the look", () => {
    expect(pairStart("Needs work")).toBe(0);
  });
});

describe("Needs work on a paired look sends from step 1 (T315)", () => {
  it("Needs work ends the pair at the look; Good goes on to the decide; no verdict, neither", () => {
    expect(lookEnds("Needs work")).toBe(true);
    expect(lookEnds(" needs Work ")).toBe(true);
    expect(lookEnds("Good")).toBe(false);
    expect(lookEnds(null)).toBe(false);
  });
  it("step 1's Send writes the look's answer only, verdict and notes; the decide gets none", () => {
    expect(lookOnly("L1", "Needs work", " the gap is off ")).toEqual([{ id: "L1", text: "Needs work: the gap is off" }]);
  });
  it("Good's path is unchanged: step 2's Send writes both", () => {
    expect(pairAnswers({ look: "L1", decide: "D1" }, { verdict: "Good", notes: "" }, { option: "Merge", notes: "" }))
      .toEqual([{ id: "L1", text: "Good" }, { id: "D1", text: "Merge" }]);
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

describe("Needs work on a paired look ends the pair (T325)", () => {
  const q = () => ({ decide: [{ id: "D1", q: "?" }, { id: "D2", q: "?" }], look: [{ id: "L1", what: "w", for: "D1" }, { id: "L2", what: "w" }], run: [] });
  it("the server's rule: Needs work, alone or with its words; nothing else", () => {
    expect([endsPair("Needs work"), endsPair(" needs work: the gap "), endsPair("Good"), endsPair("Needs workable"), endsPair("")]).toEqual([true, true, false, false, false]);
  });
  it("pairEnd withdraws the look's decide, names the look; Good, an unpaired look, a decide answered or in the batch, none", () => {
    const end = pairEnd(q(), {}, [{ id: "L1", text: "Needs work: x" }]);
    expect(end).toMatchObject({ id: "D1", look: "L1", why: "the look L1 needs work" });
    expect(end!.queue.decide.map((d: { id: string }) => d.id)).toEqual(["D2"]);
    expect(end!.queue.look).toEqual(q().look);
    expect(pairEnd(q(), {}, [{ id: "L1", text: "Good" }])).toBeNull();
    expect(pairEnd(q(), {}, [{ id: "L2", text: "Needs work: x" }])).toBeNull();
    expect(pairEnd(q(), { D1: "Merge" }, [{ id: "L1", text: "Needs work: x" }])).toBeNull();
    expect(pairEnd(q(), {}, [{ id: "L1", text: "Needs work: x" }, { id: "D1", text: "Merge" }])).toBeNull();
    expect(pairEnd({ ...q(), decide: [] }, {}, [{ id: "L1", text: "Needs work: x" }])).toBeNull();
  });
  it("pairEnded: the decides this Send ends, by the server's rule; an old answer, Good, an unpaired look, none", () => {
    expect(pairEnded(q(), {}, [{ id: "L1", text: "Needs work: x" }])).toEqual(["D1"]);
    expect(pairEnded(q(), { L1: "Needs work: old" }, [{ id: "D2", text: "Yes" }])).toEqual([]);
    expect(pairEnded(q(), {}, [{ id: "L1", text: "Good" }])).toEqual([]);
    expect(pairEnded(q(), {}, [{ id: "L2", text: "Needs work: x" }])).toEqual([]);
    expect(pairEnded(q(), { D1: "Merge" }, [{ id: "L1", text: "Needs work: x" }])).toEqual([]);
    expect(pairEnded(q(), {}, [{ id: "L1", text: "Needs work: x" }, { id: "D1", text: "Merge" }])).toEqual([]);
  });
});

describe("the revision an answer says was read (T782, T803)", () => {
  it("is the one its item opened with, for both of a pair, and the page's now for one not open", () => {
    const held = holdRev(null, ["L1", "D1"], { L1: "a", D1: "b" }), now = { L1: "a2", D1: "b2", D2: "c2" };
    expect(holdRev(held, ["L1", "D1"], now)).toBe(held);
    for (const [id, rev] of [["L1", "a"], ["D1", "b"], ["D2", "c2"]] as const) expect(withRev({ id }, held, now)).toEqual({ id, rev });
    // a look that joins the open decide: the decide keeps its own
    expect(holdRev(holdRev(null, ["D1"], { D1: "b" }), ["L1", "D1"], now)).toEqual({ L1: "a2", D1: "b" });
    expect(holdRev(held, null, now)).toBeNull();
    // opened with none: never the newer one
    expect(withRev({ id: "P1" }, holdRev(null, ["P1"], {}), { P1: "d" })).toEqual({ id: "P1" });
  });
});
