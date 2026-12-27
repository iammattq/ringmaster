// T88: the board's counts (Ideas' column heads, its phone pills) are levain's CountBadge, with the board's look
// kept by className: the board's amber (` you`, D-amber), a phone tab's colour inherited. (T541: the Releases tab's
// filled 16 px badge went with the tab.) No hand-drawn count is left.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { CountBadge } from "../board/node_modules/@levain/ui-react";
import { describe, expect, it } from "vitest";

// reads: board/src
const src = path.join(import.meta.dirname, "..", "board", "src");
// the board and Ideas' columns (T109 moved the column heads' and the phone pills' counts to columns.tsx)
const board = ["Board.tsx", "columns.tsx"].map(f => fs.readFileSync(path.join(src, "ly1", f), "utf8")).join("\n");
const css = fs.readFileSync(path.join(src, "ly1", "board.css"), "utf8");
const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(CountBadge, props as never));

describe("the board's counts are levain's CountBadge (T88)", () => {
  it("no count is a hand-drawn span any more, and the board's own badge style is gone", () => {
    expect(board).not.toMatch(/<span className=("count"|\{'count' \+)>?/);
    expect(css).not.toMatch(/\.next-release \.count\s*\{/);
    expect(board.match(/<CountBadge /g)).toHaveLength(1); // Count's
  });
  it("a plain count told to inherit drops levain's faint colour; one marked ` you` keeps the class board.css turns amber", () => {
    expect(html({ count: 3, className: "count text-inherit" })).not.toContain("text-faint");
    expect(html({ count: 3, className: "count you" })).toMatch(/class="[^"]*\bcount you\b/);
    expect(css).toMatch(/\[data-column-head\] \.count\.you \{[^}]*var\(--rm-amber\)/);
  });
});

