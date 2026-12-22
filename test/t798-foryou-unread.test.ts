// T798: For you's bar nudges while it holds unread items. Read keys are kept per project in localStorage; an item
// opened or shown as the open stack's front card is read; an item gone leaves the list, so one coming back is unread.
import { describe, expect, it } from "vitest";
import { afterGone, heldOrder, nextRead, parseRead, unreadFirst, unreadKey, unreadOf } from "../board/src/stack/unread";

describe("T798 For you unread", () => {
  it("reads a stored list, and anything broken as nothing read", () => {
    expect(parseRead('["D1","L2"]')).toEqual(["D1", "L2"]);
    expect(parseRead(null)).toEqual([]);
    expect(parseRead("{oops")).toEqual([]);
    expect(parseRead('{"D1":true}')).toEqual([]);
    expect(parseRead('["D1",3,null]')).toEqual(["D1"]);
  });

  it("keys the list by project", () => {
    expect(unreadKey("ringmaster")).not.toBe(unreadKey("other-project"));
  });

  it("counts the items not read, in the stack's order", () => {
    expect(unreadOf(["D1", "L2", "D3"], ["L2"])).toEqual(["D1", "D3"]);
    expect(unreadOf(["D1"], ["D1"])).toEqual([]);
    expect(unreadOf([], [])).toEqual([]);
  });

  it("adds the items being read, only ones in the stack", () => {
    expect(nextRead([], ["D1", "L2"], ["D1"])).toEqual(["D1"]);
    expect(nextRead(["D1"], ["D1", "L2"], ["L2", "D1"])).toEqual(["D1", "L2"]);
    expect(nextRead([], ["D1"], ["X9"])).toEqual([]);
  });

  it("drops an item answered or gone, so it counts afresh if it comes back", () => {
    const read = nextRead(["D1", "L2"], ["L2", "D3"]);
    expect(read).toEqual(["L2"]);
    expect(unreadOf(["D1", "L2", "D3"], read)).toEqual(["D1", "D3"]);
  });

  it("forgets nothing while the stack is empty (not yet filled)", () => {
    const read = ["D1", "L2"];
    expect(nextRead(read, [])).toBe(read);
  });

  it("hands back the same list when nothing changed (no write)", () => {
    const read = ["D1"];
    expect(nextRead(read, ["D1", "L2"])).toBe(read);
    expect(nextRead(read, ["D1", "L2"], ["D1"])).toBe(read);
  });
});

describe("T805 unread first, held while open", () => {
  it("puts the unread items first, each group in the stack's order", () => {
    expect(unreadFirst(["D1", "L2", "D3", "D4"], ["D3", "L2"])).toEqual(["L2", "D3", "D1", "D4"]);
    expect(unreadFirst(["D1", "L2"], [])).toEqual(["D1", "L2"]);
  });

  it("keeps the order the stack opened with: gone items leave, new ones join at the end", () => {
    expect(heldOrder(["D3", "D1", "L2"], ["D1", "L2", "D3"])).toEqual(["D3", "D1", "L2"]);
    expect(heldOrder(["D3", "D1", "L2"], ["D1", "D5", "D3"])).toEqual(["D3", "D1", "D5"]);
    expect(heldOrder([], ["D1", "L2"])).toEqual(["D1", "L2"]);
  });
});

describe("T804 the next card when the front one goes", () => {
  it("shows the card after the one answered, wrapping round", () => {
    expect(afterGone(["D1", "D2", "D3"], "D2", ["D1", "D3"])).toBe("D3");
    expect(afterGone(["D1", "D2", "D3"], "D3", ["D1", "D2"])).toBe("D1");
    expect(afterGone(["D1", "D2", "D3"], "D2", ["D1", "D5"])).toBe("D1");
  });
  it("has none when the card was never there or nothing is left", () => {
    expect(afterGone(["D1"], "D9", ["D1"])).toBeUndefined();
    expect(afterGone(["D1"], "D1", [])).toBeUndefined();
  });
});
