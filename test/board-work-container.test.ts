// T792 replaces the inline stack. Column heads still align with their cards (T135).
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { Column } from "../board/src/ly1/columns";

const root = path.join(import.meta.dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const css = read("board/src/ly1/board.css");
const board = read("board/src/ly1/Board.tsx");
// T541: the board is the shape (Shape.tsx); its empty lines are the kanban's (Kanban.tsx)
const shape = read("board/src/ly1/shape/Shape.tsx");
const kanban = read("board/src/ly1/shape/Kanban.tsx");
const classes = (h: string, re: RegExp) => h.match(re)![1]!.split(/\s+/);
const column = renderToStaticMarkup(createElement(Column, { title: "Ideas", glyph: "todo", count: 1 } as never, createElement("p", null, "a card")));
const head = classes(column, /<header data-column-head="" class="([^"]*)"/);
const body = classes(column, /<div data-column-body="" class="([^"]*)"/);

it("For you floats outside both view wipes on desktop and phone, with the PM notice inline", () => {
  expect(shape).toMatch(/<\/ProjectWipe>\s*<WentToIdea\.Provider value=\{went\}>\{showsForYou\(shown\) && stack\}<\/WentToIdea\.Provider>\s*\{overlays\}/);
  expect(board).toContain('variant="floating"');
  expect(board).toContain("stack={g('For you', stack)} hidden={hidden}");
  expect(shape).not.toContain("WorkReveal");
});

describe("heads on the cards' edges (T135, over D-T67margin's heads)", () => {
  it("a column's head sits in the body's margin with no padding of its own, so its glyph and action meet the cards' edges", () => {
    // levain: the head is mx-xs, the body px-xs (the cards' edges); its own px-md is taken off in board.css
    expect(head).toContain("mx-xs");
    expect(body).toContain("px-xs");
    expect(head).toContain("px-md");
    expect(css).toContain(".rmb [data-column-head] { padding-inline: 0; }");
  });
  it("the empty lines and the hidden line carry no inset of their own (T541: the Questions head went with the rail)", () => {
    expect(kanban).toMatch(/const Empty = [^\n]*<p data-empty-line="" className="(?![^"]*\bpx-)[^"]*"/);
    for (const line of ["Nothing queued.", "Nobody's on anything."]) expect(kanban).toContain(line);
    const at = board.indexOf("Hidden until");
    expect(at).toBeGreaterThan(0);
    expect(board.slice(board.lastIndexOf("<p ", at), at)).not.toMatch(/\bpx-/);
  });
  it("the archive link's text sits on the edge too, its hover's room pulled out into the padding", () => {
    expect(css).toMatch(/\.rmb \.archive-link \{ padding: 0\.125rem var\(--spacing-2xs\); margin-inline: calc\(-1 \* var\(--spacing-2xs\)\);/);
  });
});
