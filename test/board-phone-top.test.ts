// T83: the phone's top: the bar's row, the pinned pills and the strip over the clock start at --rm-top, and nothing of
// ours blurs the header (T232: --rm-top is the safe area alone, test/board-top-inset.test.ts). (T83's Ideas head of its own is now every column's desktop head, T109.) Both are checked in a browser on the PC
// (board/e2e/t83-check.mjs); this guards the rule and where it's used.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
const phone = board.slice(board.indexOf("function Phone("));

describe("the phone's top in the installed app (T83)", () => {
  it("the strip over the clock, the header's padding and the pinned pills all use it", () => {
    expect(phone).toContain("fixed inset-x-0 top-0 z-30 h-[var(--rm-top)]");
    expect(phone).toContain('<header ref={header} className="sticky top-0 z-30 shrink-0 bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]">'); // T248: pinned
    expect(phone).toContain("sticky top-[calc(var(--rm-top)+var(--rm-bar))]"); // T248: the pills under the pinned bar
    expect(phone).not.toContain("env(safe-area-inset-top)");
  });
  it("the phone's header carries no blur, filter, opacity or transform of its own", () => {
    const header = phone.slice(phone.indexOf("<header"), phone.indexOf("</header>"));
    expect(header).not.toMatch(/backdrop-|blur|filter|opacity-|translate-|scale-|bg-[^\s"]*\/\d/);
  });
});

describe("the phone's column heads (T109, folding in T83's Ideas head)", () => {
  it("every phone column is desktop's Column, its head included (icon, name, count, its chevron or pool gear)", () => {
    expect(phone).toContain("<Column {...c}>{body}</Column>");
    // desktop: Ideas is its rail (T268), open into the same Column; the others as they were
    expect(board).toContain("{columns.slice(1).map(({ body, ...c }) => <Column key={c.title} {...c}>{body}</Column>)}");
    // T406 step 3: the left column's head is LEFT_TITLE ('Ideas'), no chevron (its sections have their own)
    expect(board).toContain("export const LEFT_TITLE = 'Ideas';");
    expect(board).toMatch(/\{ title: LEFT_TITLE, glyph: glyphs\[0\]!, count: counts\[0\]!, body: /);
    expect(board).toMatch(/\{ title: 'In progress', [^}]*action: poolButton,/);
  });
  it("T83's Ideas-only head is gone; New idea isn't in the column at all (T259: the add menu)", () => {
    expect(board).not.toMatch(/data-ideas-head|ideasHead|addFrom|addButton\(|const addNote/);
    expect(board).not.toMatch(/morphId\('add-todo'\)/);
  });
});
