// Origins (T73): a decide or look finds the designer's card it answers from the codes it already carries.
import { describe, expect, it } from "vitest";
import { branchCodes, itemCodes, originsOf } from "../core/board/origins.mjs";

const at = "2026-11-23T06:00:00.000Z";
const taken = [
  { id: "T57", text: "started cards fold into one row", at, images: ["attachments/fold.png"] },
  { id: "T56", text: "the fold's label", at },
  { id: "T50", text: "restart the PM from the board", at },
  { id: "T63", text: "restart keeps the window", at },
];
const of = (queue: { decide?: object[]; look?: object[] }, more: object = {}) => originsOf({ queue, taken, next: [], done: [], ledger: [], ...more });

describe("item codes", () => {
  it("reads a branch's code segments", () => {
    expect(branchCodes("feature/t57-started-fold")).toEqual(["T57"]);
    expect(branchCodes("feature/t50-t63-restart")).toEqual(["T50", "T63"]);
    expect(branchCodes("feature/co1a-carve")).toEqual(["CO1a"]);
    expect(branchCodes("feature/d340-x")).toEqual([]);
    expect(branchCodes(undefined)).toEqual([]);
    // only the leading run: a code-like word ("e2e") or a later code (levain's T80) isn't the branch's
    expect(branchCodes("feature/t80-e2e-fix")).toEqual(["T80"]);
    expect(branchCodes("feature/t90-levain-t80")).toEqual(["T90"]);
    expect(branchCodes("feat/b5-search-speed")).toEqual(["B5"]);
  });
  it("reads id, title lead and final parenthetical, not passing mentions", () => {
    expect(itemCodes({ id: "D-T57", title: "Merge: fold (T57 + T56)" })).toEqual(["T57", "T56"]);
    expect(itemCodes({ id: "D9", title: "T76: is this what you mean?" })).toEqual(["T76"]);
    expect(itemCodes({ id: "D9", title: "Merge after T50 lands?", q: "T63 too?" })).toEqual([]);
  });
});

describe("origins", () => {
  it("an item with branch feature/t57-x finds T57's card, with its words, date and screenshots", () => {
    expect(of({ look: [{ id: "L1", what: "w", branch: "feature/t57-x" }] })).toEqual({
      L1: [{ code: "T57", text: "started cards fold into one row", at, images: ["attachments/fold.png"], from: "card" }],
    });
  });
  it("a title '(T50 + T63)' finds both cards", () => {
    const o = of({ decide: [{ id: "D-merge", q: "Merge?", title: "Merge: restart (T50 + T63)" }] });
    expect(o["D-merge"]!.map(x => [x.code, x.from])).toEqual([["T50", "card"], ["T63", "card"]]);
  });
  it("an item with no code shows nothing", () => {
    expect(of({ decide: [{ id: "D12", q: "Which colour?", title: "Which colour?" }], look: [{ id: "L2", what: "the header" }] })).toEqual({});
  });
  it("a look for a decide takes the decide's codes", () => {
    const o = of({ decide: [{ id: "D-T56", q: "Merge?", title: "Merge: label (T56)" }], look: [{ id: "L3", what: "w", for: "D-T56" }] });
    expect(o.L3!.map(x => x.code)).toEqual(["T56"]);
  });
  it("a queued card resolves too", () => {
    const o = of({ decide: [{ id: "D1", q: "?", title: "T80: this?" }] }, { next: [{ id: "T80", text: "queued idea", at }] });
    expect(o.D1).toEqual([{ code: "T80", text: "queued idea", at, from: "card" }]);
  });
  it("an archived card (not in taken.json) resolves from a done line naming it last, else the ledger, else nothing", () => {
    const q = { decide: [{ id: "D-T44", q: "?", title: "Merge: releases (T44)" }, { id: "D-T45", q: "?", title: "Merge: x (T45)" }, { id: "D-T46", q: "?", title: "Merge: y (T46)" }] };
    const o = of(q, {
      done: ["Something that mentions T45 in passing (T30)", "Release planning: versions ahead (T44, eng30)"],
      ledger: [{ entries: [
        { id: "D290", date: "2026-11-19", title: "The switcher, after T45 and T46?", answer: "a" },
        { id: "D300", date: "2026-11-20", title: "T45: what the switcher shows", answer: "a" },
      ] }],
    });
    expect(o["D-T44"]).toEqual([{ code: "T44", text: "Release planning: versions ahead (T44, eng30)", from: "done" }]);
    expect(o["D-T45"]).toEqual([{ code: "T45", text: "T45: what the switcher shows", at: "2026-11-20", from: "ledger" }]);
    expect(o["D-T46"]).toBeUndefined(); // D290 names T46 only in passing
  });
  it("a ledger line's id carrying the code counts (D-T47); the ledger is read only when a code misses the rest", () => {
    let reads = 0;
    const ledger = () => { reads++; return [{ entries: [{ id: "D-T47", date: "2026-11-21", title: "Merge: the bell", answer: "Merge" }] }]; };
    expect(of({ decide: [{ id: "D1", q: "?", title: "Merge: x (T57)" }] }, { ledger })).toMatchObject({ D1: [{ code: "T57" }] });
    expect(reads).toBe(0);
    const o = of({ decide: [{ id: "D2", q: "?", title: "Merge: y (T47)" }, { id: "D3", q: "?", title: "Merge: z (T48)" }] }, { ledger });
    expect(o.D2).toEqual([{ code: "T47", text: "Merge: the bell", at: "2026-11-21", from: "ledger" }]);
    expect(reads).toBe(1);
  });
});

describe("the board's words for them", () => {
  it("the closed card's one line names the card, or each card of a bundle; nothing for none", async () => {
    const { originLine, originHead } = await import("../board/src/origins");
    expect(originLine([{ code: "T57", text: "a", from: "card" }])).toBe("From your card T57");
    expect(originLine([{ code: "T50", text: "a", from: "card" }, { code: "T63", text: "b", from: "card" }])).toBe("From your cards T50, T63");
    expect(originLine([])).toBe("");
    expect(originLine(undefined)).toBe("");
    // a done or ledger fallback isn't the designer's card: the closed line leaves it out
    expect(originLine([{ code: "T50", text: "a", from: "card" }, { code: "T44", text: "x", from: "done" }])).toBe("From your card T50");
    expect(originLine([{ code: "T44", text: "x", from: "ledger" }])).toBe("");
    expect(originHead({ code: "T44", text: "x", from: "done" })).toBe("Done line for T44");
    expect(originHead({ code: "T45", text: "x", from: "ledger" })).toBe("Decided about T45");
  });
});

it("the preview's ?origin sample holds the origins the server would find for it (board/e2e/fixture/origin.json)", async () => {
  const f = (await import("../board/e2e/fixture/origin.json")).default;
  expect(f.origins).toEqual(originsOf({ queue: { decide: f.decide, look: f.look }, taken: f.taken, next: [], done: [], ledger: [] }));
  expect(Object.keys(f.origins)).toEqual(["D15", "D16", "L9"]);
});
