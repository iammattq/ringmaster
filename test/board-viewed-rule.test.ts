// T252: when a Your work card counts as viewed (board/src/viewed.ts, CardStack's rowFaceUp and pileFaceUp): face up a
// second, in the desktop row (the right pile only by its top card) or on top of the phone's pile, or open in its
// dialog; a card buried in a pile never counts, nor one shown for less than a second, nor, spread out, one never
// scrolled into the window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pileFaceUp, rowFaceUp, spreadFaceUp } from "../board/src/stack/CardStack";
import { slotIds, viewWatch, VIEW_MS } from "../board/src/viewed";

const keys = ["a", "b", "c", "d", "e", "f"];

describe("which cards are face up (T252)", () => {
  it("the row at rest: the cards in the open, the right pile's top the last of them; the cards under it aren't", () => {
    // three cards share the row: a, b in the open, c the right pile's top; d, e, f buried under it
    expect(rowFaceUp(keys, 0, 100, 3)).toEqual(["a", "b", "c"]);
  });
  it("the row scrolled two cards: the two passed are in the left pile, not face up", () => {
    expect(rowFaceUp(keys, 200, 100, 3)).toEqual(["c", "d", "e"]);
  });
  it("the row scrolled to its end: the last card is face up", () => {
    expect(rowFaceUp(keys, 300, 100, 3)).toEqual(["d", "e", "f"]);
  });
  it("mid-scroll, the nearest whole card counts", () => {
    expect(rowFaceUp(keys, 140, 100, 3)).toEqual(["b", "c", "d"]);
  });
  it("the pile: its top card only; a top that's gone, none", () => {
    expect(pileFaceUp(keys, "c")).toEqual(["c"]);
    expect(pileFaceUp(keys, "z")).toEqual([]);
  });
  it("spread out: only the cards at least half in the window; one below the fold, never scrolled to, isn't", () => {
    const ratios = new Map([["a", 1], ["b", 1], ["c", 0.6], ["d", 0.2]]); // e, f below the fold: never reported
    expect(spreadFaceUp(keys, ratios)).toEqual(["a", "b", "c"]);
    ratios.set("a", 0); ratios.set("e", 1); // scrolled down: a out of the window, e in
    expect(spreadFaceUp(keys, ratios)).toEqual(["b", "c", "e"]);
  });
});

describe("viewed: a second face up, or open (T252)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("a card face up a second is reported, once", () => {
    const seen: string[] = [], w = viewWatch(k => seen.push(k));
    w.show(["a"]);
    vi.advanceTimersByTime(VIEW_MS - 1);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["a"]);
    w.show([]); w.show(["a"]);
    vi.advanceTimersByTime(VIEW_MS * 3);
    expect(seen).toEqual(["a"]);
  });
  it("a card that leaves before the second (swiped past, buried) isn't; back again, its second starts over", () => {
    const seen: string[] = [], w = viewWatch(k => seen.push(k));
    w.show(["a"]);
    vi.advanceTimersByTime(600);
    w.show(["b"]);
    vi.advanceTimersByTime(600);
    expect(seen).toEqual([]);
    w.show(["b", "a"]);
    vi.advanceTimersByTime(400);
    expect(seen).toEqual(["b"]);
    vi.advanceTimersByTime(600);
    expect(seen).toEqual(["b", "a"]);
  });
  it("a card opened in its dialog counts as shown (the board adds the open card to the set)", () => {
    const seen: string[] = [], w = viewWatch(k => seen.push(k));
    w.show(["a", "d"]); // d buried in the pile, opened from a notification
    vi.advanceTimersByTime(VIEW_MS);
    expect(seen.sort()).toEqual(["a", "d"]);
  });
  it("stop clears what's pending", () => {
    const seen: string[] = [], w = viewWatch(k => seen.push(k));
    w.show(["a"]); w.stop();
    vi.advanceTimersByTime(VIEW_MS * 2);
    expect(seen).toEqual([]);
  });
  it("a pair stands for its look and its decide", () => {
    expect(slotIds({ kind: "pair", id: "L1", decide: { id: "D1" } })).toEqual(["L1", "D1"]);
    expect(slotIds({ kind: "decide", id: "D2" })).toEqual(["D2"]);
  });
});
