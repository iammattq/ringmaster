import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { formatSpan } from "../board/node_modules/@levain/ui-react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { secondsSince } from "../board/src/time";
import { AnswerFace } from "../board/src/ly1/faces";

// The board's one age format (LY2 r2 fix): "45s", "12m", "2h", "3h 20m", "2d"; never "2h 0m". Since T88 (levain v0.4.0)
// it's levain's: RelativeTime where a time is drawn, formatSpan(secondsSince(…)) where it's words in a string.
const now = Date.parse("2026-11-22T12:00:00Z");
const before = (s: number) => new Date(now - s * 1000).toISOString();
const ago = (iso: string | null) => formatSpan(secondsSince(iso));
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

describe("the board's age format, on levain's formatSpan", () => {
  it("says seconds, then minutes", () => {
    expect(ago(before(45))).toBe("45s");
    expect(ago(before(12 * 60))).toBe("12m");
    expect(ago(before(89 * 60))).toBe("89m");
  });
  it("drops a zero minute part on whole hours", () => {
    expect(ago(before(2 * 3600))).toBe("2h");
    expect(ago(before(2 * 3600 + 20))).toBe("2h");
  });
  it("keeps the minutes otherwise, and carries a rounded 60m into the hour", () => {
    expect(ago(before(3 * 3600 + 20 * 60))).toBe("3h 20m");
    expect(ago(before(3 * 3600 + 59 * 60 + 50))).toBe("4h");
  });
  it("says days past 48 hours, and nothing for no time", () => {
    expect(ago(before(3 * 86_400))).toBe("3d");
    expect(ago(null)).toBe("");
    expect(ago("not a date")).toBe("");
  });
});

describe("a card's time is levain's RelativeTime (T88)", () => {
  it("an answer's card draws its age as a <time> in the board's format (T541: the kanban's cards show no age, T540; Later's note card went with the old shape)", () => {
    // levain's shared clock reads the real time: this one runs on it
    vi.useRealTimers();
    const at = new Date(Date.now() - 12 * 60_000).toISOString();
    const html = renderToStaticMarkup(createElement(AnswerFace, { q: { id: "Q5", text: "A question", at, answer: { text: "yes", at } } as never }));
    expect(html).toMatch(new RegExp(`<time datetime="${at}"[^>]*>12m</time>`, "i"));
  });
  it("the board's own ago() is gone: no board source calls it", () => {
    // reads: board/src
    const src = path.join(import.meta.dirname, "..", "board", "src");
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
    const hits = files(src).filter(f => /\bago\(|\bagoAt\(|\bspan\(/.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
