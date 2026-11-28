// T62: the limiter and the journal text behind POST /api/client-error (core/board/client-error.mjs).
import { describe, expect, it } from "vitest";
import { clientOf, harmless, journalText, rateLimit, rateLimitBy } from "../core/board/client-error.mjs";

describe("rateLimit", () => {
  it("allows `most` in a window, then refuses until the oldest leaves it", () => {
    const ok = rateLimit({ most: 3, perMs: 1000 });
    expect([ok(0), ok(10), ok(20), ok(30)]).toEqual([true, true, true, false]);
    expect(ok(999)).toBe(false);
    expect(ok(1000)).toBe(true);
  });
});

describe("rateLimitBy", () => {
  it("limits each page on its own: one page at its most leaves the others room", () => {
    const ok = rateLimitBy({ most: 2, perMs: 1000, all: 100 });
    expect([ok("a", 0), ok("a", 1), ok("a", 2)]).toEqual([true, true, false]);
    expect([ok("b", 3), ok("b", 4)]).toEqual([true, true]);
    expect(ok("a", 1000)).toBe(true);
  });
  it("bounds every page together", () => {
    const ok = rateLimitBy({ most: 5, perMs: 1000, all: 3 });
    expect([ok("a", 0), ok("b", 0), ok("c", 0), ok("d", 0)]).toEqual([true, true, true, false]);
  });
  it("a refused report takes no room", () => {
    const ok = rateLimitBy({ most: 1, perMs: 1000, all: 2 });
    expect([ok("a", 0), ok("a", 1), ok("a", 2), ok("b", 3)]).toEqual([true, false, false, true]);
  });
  it("forgets the oldest page past its most", () => {
    const ok = rateLimitBy({ most: 1, perMs: 1000, all: 100, pages: 2 });
    ok("a", 0); ok("b", 0); ok("c", 0);
    // a was forgotten: room again, within its window
    expect(ok("a", 1)).toBe(true);
  });
});

describe("clientOf", () => {
  it("is the report's id, or one shared key", () => {
    expect(clientOf({ client: "k3j2-x" })).toBe("k3j2-x");
    for (const r of [{}, { client: 5 }, { client: "a b" }, { client: "x".repeat(65) }, null]) expect(clientOf(r)).toBe("no-id");
  });
});

describe("journalText", () => {
  it("is one head line and the stack indented", () => {
    expect(journalText({ kind: "rejection", message: "TypeError: Load failed", stack: "a\nb", version: "v1" }, "UA")).toBe("board: client rejection: TypeError: Load failed (page v1 · UA)\n  a\n  b");
  });
  it("names an unknown kind an error and marks a missing version and user agent", () => {
    expect(journalText({ kind: "weird", message: "m" }, "")).toBe("board: client error: m (page ? · no user agent)");
  });
  it("is null for anything that isn't a report", () => {
    for (const r of [null, "x", [], {}, { message: "" }, { message: "   " }]) expect(journalText(r, "UA")).toBeNull();
  });
  it("caps each field and the stack's lines", () => {
    const t = journalText({ message: "m".repeat(1000), stack: Array.from({ length: 40 }, (_, i) => "line " + i).join("\n") }, "UA")!;
    expect(t.split("\n")[0]!.length).toBeLessThan(400);
    expect(t.split("\n").length).toBe(13);
  });
});

describe("harmless", () => {
  it("is true for both ResizeObserver loop wordings", () => {
    expect(harmless({ message: "ResizeObserver loop completed with undelivered notifications." })).toBe(true);
    expect(harmless({ message: "ResizeObserver loop limit exceeded" })).toBe(true);
  });
  it("is false for a real error, a lookalike, and a non-report", () => {
    for (const r of [{ message: "TypeError: Load failed" }, { message: "ResizeObserver is not defined" }, { message: "x ResizeObserver loop limit exceeded" }, null, "x"]) expect(harmless(r)).toBe(false);
  });
});
