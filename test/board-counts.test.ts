// T88: the board's counts (column heads, Questions, the phone's Ideas head and tabs, In progress, the Releases tab's
// next release) are levain's CountBadge, with the board's look kept by className: the board's amber (` you`, D-amber),
// the filled badge at the board's 16 px (T66), a phone tab's colour inherited. No hand-drawn count is left.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { CountBadge } from "../board/node_modules/@levain/ui-react";
import { describe, expect, it } from "vitest";
import { progressCount } from "../board/src/counts";

const src = path.join(import.meta.dirname, "..", "board", "src");
// the board and its columns (T109 moved the column heads' and the phone pills' counts to columns.tsx)
const board = ["Board.tsx", "columns.tsx"].map(f => fs.readFileSync(path.join(src, "ly1", f), "utf8")).join("\n");
const css = fs.readFileSync(path.join(src, "ly1", "board.css"), "utf8");
const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(CountBadge, props as never));

describe("the board's counts are levain's CountBadge (T88)", () => {
  it("no count is a hand-drawn span any more, and the board's own badge style is gone", () => {
    expect(board).not.toMatch(/<span className=("count"|\{'count' \+)>?/);
    expect(css).not.toMatch(/\.next-release \.count\s*\{/);
    // Count (two), Questions, Releases; T109 retired the phone's own Ideas head
    expect(board.match(/<CountBadge /g)?.length).toBeGreaterThanOrEqual(4);
  });
  it("the Releases count is the filled badge at 16 px, its className winning over levain's 20 px", () => {
    const m = board.match(/<CountBadge count=\{releases\.count\} variant="filled" className="([^"]+)"/);
    expect(m).not.toBeNull();
    const out = html({ count: 2, variant: "filled", className: m![1] });
    const cls = out.match(/class="([^"]+)"/)![1].split(" ");
    expect(cls).toEqual(expect.arrayContaining(["count", "h-4", "min-w-4", "px-1", "leading-4"]));
    expect(cls).not.toEqual(expect.arrayContaining(["h-[1.25rem]"]));
    expect(cls.some(c => c.startsWith("min-w-[") || c.startsWith("px-[") || c === "leading-none")).toBe(false);
  });
  it("a plain count told to inherit drops levain's faint colour; one marked ` you` keeps the class board.css turns amber", () => {
    expect(html({ count: 3, className: "count text-inherit" })).not.toContain("text-faint");
    expect(html({ count: 3, className: "count you" })).toMatch(/class="[^"]*\bcount you\b/);
    expect(css).toMatch(/\.col-head \.count\.you \{[^}]*var\(--rm-amber\)/);
  });
});

describe("the In progress count (T58)", () => {
  it("reads N / X with the pool size, and says both in its name", () => {
    expect(progressCount(3, 4)).toEqual({ shown: "3", ofPool: " / 4", name: "3 workers working, pool of 4" });
  });
  it("has no + PM: the PM has its own strip, not a count (T137)", () => {
    const c = progressCount(3, 4);
    expect(c.shown + c.ofPool + c.name).not.toMatch(/PM/);
  });
  it("lets N pass the pool: named members outside it count when working", () => {
    const c = progressCount(5, 4);
    expect(c.shown + c.ofPool).toBe("5 / 4");
    expect(c.name).toBe("5 workers working, pool of 4");
  });
});
