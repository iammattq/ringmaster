// T115: the board's columns are levain's Column (D-levainColumn, no look change): its section, head and body, with the
// board's glyph, title, Count, marks and action in its slots; board.css keeps only what levain doesn't draw (the
// counts' faint and amber). The look before and after: board/e2e/t115-check.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { Column } from "../board/src/ly1/columns";

const css = fs.readFileSync(path.join(import.meta.dirname, "..", "board", "src", "ly1", "board.css"), "utf8");
const render = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(Column, props as never, createElement("p", null, "a card")));
const head = (h: string) => h.match(/<header data-column-head=""[^>]*>(.*?)<\/header>/)![1]!;

describe("the board's columns are levain's Column (T115)", () => {
  it("renders levain's section, head and body, the section keeping the board's `column` hook", () => {
    const h = render({ title: "Queued", glyph: "queued", count: 7 });
    expect(h).toMatch(/^<section aria-label="Queued" data-column="" class="[^"]*\bcolumn\b/);
    expect(h).toContain("<header data-column-head=");
    expect(h).toMatch(/<div data-column-body=""[^>]*><p>a card<\/p><\/div><\/section>$/);
    expect(h).not.toContain("col-head");
  });
  it("puts the board's glyph, title and Count in the head, in that order", () => {
    const hd = head(render({ title: "Queued", glyph: "queued", count: 7 }));
    expect(hd).toMatch(/^<svg [^>]*data-status="queued"[^>]*aria-hidden="true"/);
    expect(hd).toMatch(/<h2 [^>]*>Queued<\/h2><span data-count-badge="" class="[^"]*\bcount\b[^"]*">7<\/span>$/);
  });
  it("Knowledge and Ideas' head draws lucide's lightbulb, as the phone's pill does (T145); the other heads keep their status glyph", () => {
    const ideas = head(render({ title: "Knowledge and Ideas", glyph: "todo", count: 2 }));
    expect(ideas).toMatch(/^<svg [^>]*class="[^"]*\blucide-lightbulb\b[^"]*"/);
    expect(ideas).not.toContain("rm-ring");
    expect(head(render({ title: "Queued", glyph: "queued", count: 1 }))).not.toContain("lucide-lightbulb");
  });
  it("marks a count waiting on you `you` (amber in board.css), and only when there is something in it", () => {
    expect(head(render({ title: "Knowledge and Ideas", glyph: "todo", count: 2, you: true }))).toMatch(/class="[^"]*\bcount you\b/);
    expect(head(render({ title: "Knowledge and Ideas", glyph: "todo", count: 0, you: true }))).not.toMatch(/\bcount you\b/);
    expect(css).toMatch(/\[data-column-head\] \.count\.you[^{]*\{[^}]*var\(--rm-amber\)/);
    expect(css).toMatch(/\[data-column-head\] \.count \{[^}]*font-weight: 400; color: var\(--color-text-faint\)/);
  });
  it("In progress keeps N / X, then its marks, then its action at the right end", () => {
    const marks = createElement("span", { className: "marks" }, "1 waiting");
    const action = createElement("button", { "aria-label": "Workers" });
    const hd = head(render({ title: "In progress", glyph: "idle", count: 3, pool: 8, marks, action }));
    expect(hd).toMatch(/<span class="count "><span aria-hidden="true"><span data-count-badge=""[^>]*>3<\/span><span class="of"> \/ 8<\/span><\/span><span class="sr-only">[^<]+<\/span><\/span><span class="marks">1 waiting<\/span><span class="ml-auto[^"]*"><button aria-label="Workers"><\/button><\/span>$/);
  });
  it("board.css no longer draws the column's surface or corners (levain's Column does)", () => {
    expect(css).not.toMatch(/\.rmb \.column \{/);
    expect(css).not.toMatch(/\.rmb \.column \{[^}]*background/);
    expect(css).not.toMatch(/html:not\(\.dark\) \.rmb \.column \{/);
  });
});
