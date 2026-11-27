// The preview's snapshot read as if taken just now (TH1, board/src/shift.ts).
import { describe, expect, it } from "vitest";
import { shiftToNow } from "../board/src/shift";

describe("preview snapshot times", () => {
  const now = Date.parse("2026-11-22T22:00:00.000Z");
  it("moves every ISO time by the time since the snapshot was recorded, deep in the state", () => {
    const s = { recordedAt: "2026-01-15T15:00:00.000Z", work: { updated: "2026-01-15T14:30:00.000Z", people: [{ since: "2026-01-15T12:00:00Z" }] }, name: "x", n: 3 };
    const out = shiftToNow(s, now);
    expect(out.recordedAt).toBe("2026-11-22T22:00:00.000Z");
    expect(out.work.updated).toBe("2026-11-22T21:30:00.000Z");
    expect(out.work.people[0].since).toBe("2026-11-22T19:00:00.000Z");
    expect(out.name).toBe("x"); expect(out.n).toBe(3);
  });
  it("uses a live snapshot's `at` when there's no recordedAt, and leaves a state with neither as it is", () => {
    expect(shiftToNow({ at: "2026-11-22T21:00:00.000Z", t: "2026-11-22T20:00:00.000Z" }, now).t).toBe("2026-11-22T21:00:00.000Z");
    const plain = { t: "2026-11-22T20:00:00.000Z" };
    expect(shiftToNow(plain, now)).toBe(plain);
  });
});
