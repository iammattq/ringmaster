// T62's cause: what blanked the board on the phone. A reply that isn't a board ({ ok: false, error }) was stored as the
// state, and the moves between Ideas and Queued put an undefined in a list when their item was already gone; either
// made the next render throw, and without a boundary React left an empty page.
import { describe, expect, it } from "vitest";
import type { BoardState } from "../core/types";
import { isState } from "../board/src/api";
import { moves } from "../board/src/model";

const board = (): BoardState => ({
  project: { name: "proj" }, queue: { decide: [], look: [] }, todo: [{ id: "T1", at: "t", text: "one" }, { id: "T2", at: "t", text: "two" }],
  next: [{ id: "T3", at: "t", text: "three", hold: "waiting on T1" }, { id: "T4", at: "t", text: "four" }], work: { people: [] },
} as unknown as BoardState);

describe("isState", () => {
  it("takes a board", () => expect(isState(board())).toBe(true));
  it("refuses an error reply, nothing, and a board missing its lists", () => {
    for (const v of [{ ok: false, error: "no such project" }, null, undefined, "x", { ...board(), queue: undefined }, { ...board(), todo: null }, { ...board(), work: {} }, { ...board(), project: {} }])
      expect(isState(v)).toBe(false);
  });
});

describe("the moves on an item already gone", () => {
  it("leave the board as it is", () => {
    const s = board();
    expect(moves.queue(s, "T9", null)).toBe(s);
    expect(moves.unqueue(s, "T9")).toBe(s);
    expect(moves.nudge(s, "T9")).toBe(s);
    expect(moves.move(s, "T9", null)).toBe(s);
  });
  it("a second tap moves nothing twice", () => {
    const once = moves.unqueue(board(), "T4"), twice = moves.unqueue(once, "T4");
    expect(twice).toBe(once);
    expect(twice.todo.every(Boolean)).toBe(true);
  });
});

describe("the moves", () => {
  it("queue an idea before a card, or last", () => {
    expect(moves.queue(board(), "T1", "T4").next.map(x => x.id)).toEqual(["T3", "T1", "T4"]);
    expect(moves.queue(board(), "T2", null).next.map(x => x.id)).toEqual(["T3", "T4", "T2"]);
  });
  it("nudge a card to the top, its hold cleared", () => {
    const n = moves.nudge(board(), "T3").next;
    expect(n.map(x => x.id)).toEqual(["T3", "T4"]);
    expect(n[0]!.hold).toBeUndefined();
  });
  it("move an idea in the order shown (newest first)", () => {
    // shown: T2, T1; T1 before T2
    expect(moves.move(board(), "T1", "T2").todo.map(x => x.id)).toEqual(["T2", "T1"]);
  });
});
