// A member's question or blocker for the designer (HF4): the PM's for 15 minutes, then the designer's.
import { describe, expect, it } from "vitest";
import { askOf, FRESH_MIN } from "../core/board/asks.mjs";

const now = Date.parse("2026-11-23T12:00:00Z");
const at = (m: number) => new Date(now - m * 60000).toISOString();

describe("askOf", () => {
  it("a question is the PM's under 15 minutes, the designer's from 15 on; blocked at once; an answer closes it", () => {
    expect(FRESH_MIN).toBe(15);
    expect(askOf({ kind: "question", at: at(0) }, now)).toBe("asked");
    expect(askOf({ kind: "question", at: at(14.9) }, now)).toBe("asked");
    expect(askOf({ kind: "question", at: at(15) }, now)).toBe("waiting");
    expect(askOf({ kind: "question", at: "garbled" }, now)).toBe("waiting");
    expect(askOf({ kind: "blocked", at: at(0) }, now)).toBe("blocked");
    for (const kind of ["answer", "progress", "done"]) expect(askOf({ kind, at: at(30) }, now)).toBe(null);
    expect(askOf(null, now)).toBe(null);
    expect(askOf(undefined)).toBe(null);
  });
});
