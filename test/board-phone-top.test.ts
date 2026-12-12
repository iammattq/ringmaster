// T83: the phone's top: the bar's row, the pinned pills and the strip over the clock start at --rm-top, and nothing of
// ours blurs the header (T232: --rm-top is the safe area alone, test/board-top-inset.test.ts). (T83's Ideas head of its own is now every column's desktop head, T109.) Both are checked in a browser on the PC
// (board/e2e/t83-check.mjs); this guards the rule and where it's used.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
// T541: the phone is the shape's (Shape.tsx, its narrow branch)
const shape = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
const phone = shape.slice(shape.indexOf("{narrow ? ("));

describe("the phone's top in the installed app (T83)", () => {
  it("the strip over the clock, the header's padding and the pinned pills all use it", () => {
    expect(phone).toContain("fixed inset-x-0 top-0 z-30 h-[var(--rm-top)]");
    expect(phone).toContain('<header ref={bar} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">'); // T248: pinned
    expect(shape).toContain("sticky top-[calc(var(--rm-top)+var(--rm-bar))]"); // T248, T537: the switch under the pinned bar
    expect(phone).toContain("sticky top-[calc(var(--rm-top)+var(--rm-bar)+var(--rm-switch))]"); // the pills under it
    expect(phone).not.toContain("env(safe-area-inset-top)");
  });
  it("the phone's header carries no blur, filter, opacity or transform of its own", () => {
    const header = phone.slice(phone.indexOf("<header"), phone.indexOf("</header>"));
    expect(header).not.toMatch(/backdrop-|blur|filter|opacity-|translate-|scale-|bg-[^\s"]*\/\d/);
  });
});

describe("the phone's column heads (T109, folding in T83's Ideas head)", () => {
  it("every phone column is desktop's Column, its head included (icon, name, count, its chevron or pool gear)", () => {
    // the shape's columns (T541): every pane on both, the board's Column with its head, its body under the Guard
    expect(shape).toContain("const column = ({ body, ...c }: ColumnSpec & { body: ReactNode }) => <Column key={c.title} {...c}><Guard where={c.title} reset={state}>{body}</Guard></Column>;");
    expect(phone).toContain("{column({ body, ...c })}");
    expect(board).not.toContain("LEFT_TITLE");
    const kanban = fs.readFileSync(new URL("../board/src/ly1/shape/Kanban.tsx", import.meta.url), "utf8");
    expect(kanban).toMatch(/\{ title: 'In progress', [^}]*action: <Pool \/>,/);
  });
  it("T83's Ideas-only head is gone; New idea isn't in the column at all (T259: the add menu)", () => {
    expect(board).not.toMatch(/data-ideas-head|ideasHead|addFrom|addButton\(|const addNote/);
    expect(board).not.toMatch(/morphId\('add-todo'\)/);
  });
});
