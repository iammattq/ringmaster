// T135: Your work sits in the columns' container (D245: levain's Column's surface, corners and inner padding), its head,
// cards and empty box inside it; every head's glyph and action sit on its cards' edges (its padding is the cards'
// container's: none of its own inside the container's), and the empty lines and the archive link move with them. The
// look before and after: board/e2e/t135-capture.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { CardStack } from "../board/node_modules/@levain/ui-react";
import { Column, COLUMN_BOX, COLUMN_PAD, WorkBox } from "../board/src/ly1/columns";

const root = path.join(import.meta.dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const css = read("board/src/ly1/board.css");
const board = read("board/src/ly1/Board.tsx");
// T541: the board is the shape (Shape.tsx); its empty lines are the kanban's (Kanban.tsx)
const shape = read("board/src/ly1/shape/Shape.tsx");
const kanban = read("board/src/ly1/shape/Kanban.tsx");
const classes = (h: string, re: RegExp) => h.match(re)![1]!.split(/\s+/);
const column = renderToStaticMarkup(createElement(Column, { title: "Ideas", glyph: "todo", count: 1 } as never, createElement("p", null, "a card")));
const section = classes(column, /^<section [^>]*class="([^"]*)"/);
const head = classes(column, /<header data-column-head="" class="([^"]*)"/);
const body = classes(column, /<div data-column-body="" class="([^"]*)"/);
const stack = (items: string[]) => createElement(CardStack<string>, { items, getKey: s => s, renderItem: s => createElement("div", { className: "card" }, s), variant: "row", label: "Your work", empty: createElement("div", { "data-empty-stack": "" }) });
const box = (items: string[]) => renderToStaticMarkup(createElement(WorkBox, null, stack(items)));

describe("Your work in the columns' container (T135)", () => {
  it("the container is the column's: levain's section surface, corners and top room, and its body's inner padding", () => {
    for (const c of COLUMN_BOX.split(" ")) expect(section).toContain(c);
    for (const c of COLUMN_PAD.split(" ")) expect(body).toContain(c);
    const h = box(["a"]);
    expect(classes(h, /^<div data-work-box="" class="([^"]*)"/)).toEqual(expect.arrayContaining(COLUMN_BOX.split(" ")));
    expect(classes(h, /^<div data-work-box=""[^>]*><div class="([^"]*)"/)).toEqual(expect.arrayContaining(COLUMN_PAD.split(" ")));
  });
  it("holds the stack's head, its cards and, with none, its empty box", () => {
    const h = box(["a", "b"]);
    expect(h).toMatch(/^<div data-work-box=""[^>]*><div [^>]*><section aria-label="Your work" data-stack="row"/);
    expect(h).toMatch(/<h2[^>]*>Your work/);
    expect(h).toContain("Show all 2");
    expect(box([])).toMatch(/^<div data-work-box=""[^>]*><div [^>]*><section [^>]*>.*data-empty-stack/);
  });
  it("the board puts the stack in it on desktop and the phone", () => {
    // one section for both, its padding the phone's or the desktop's
    // T647: in the reveal that folds it away when it is empty
    expect(shape).toMatch(/<WorkReveal open=\{workOpen\} boxRef=\{work\}><section aria-label="Your work"[^>]*><WorkBox>\{stack\}<\/WorkBox><\/section><\/WorkReveal>/);
    expect(board).toContain("stack={g('Your work', <>{stack}{hidden}</>)}");
  });
});

describe("heads on the cards' edges (T135, over D-T67margin's heads)", () => {
  it("a column's head sits in the body's margin with no padding of its own, so its glyph and action meet the cards' edges", () => {
    // levain: the head is mx-xs, the body px-xs (the cards' edges); its own px-md is taken off in board.css
    expect(head).toContain("mx-xs");
    expect(body).toContain("px-xs");
    expect(head).toContain("px-md");
    expect(css).toMatch(/\.rmb \[data-column-head\], \.rmb \[data-work-box\] \[data-stack\] > div:first-child \{ padding-inline: 0; \}/);
  });
  it("Your work's head (CardStack's) loses its own inset the same way, inside the container's padding", () => {
    expect(renderToStaticMarkup(stack(["a"]))).toMatch(/^<section [^>]*data-stack="row"[^>]*><div class="[^"]*\bpx-3xs\b/);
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
