// T88: the board's counts (column heads, the phone's pills, In progress) are levain's CountBadge, with the board's look
// kept by className: the board's amber (` you`, D-amber), a phone tab's colour inherited. (T541: the Releases tab's
// filled 16 px badge went with the tab.) No hand-drawn count is left.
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
    // Count's two (T541: the Questions head and the Releases tab's pill went with the old shape)
    expect(board.match(/<CountBadge /g)?.length).toBeGreaterThanOrEqual(2);
  });
  it("a plain count told to inherit drops levain's faint colour; one marked ` you` keeps the class board.css turns amber", () => {
    expect(html({ count: 3, className: "count text-inherit" })).not.toContain("text-faint");
    expect(html({ count: 3, className: "count you" })).toMatch(/class="[^"]*\bcount you\b/);
    expect(css).toMatch(/\[data-column-head\] \.count\.you \{[^}]*var\(--rm-amber\)/);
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
