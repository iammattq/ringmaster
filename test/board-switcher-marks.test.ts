// T95 (D-T95): a project that waits on the designer shows T76's blue burst in its switcher menu row, the glyph the mark
// beside the switcher draws; blocked keeps the red mark. Board/src/ly1/Switcher.tsx RowMarks, as markup; the colour
// and the burst's motion in a real browser: board/e2e/t95-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { RowMarks } from "../board/src/ly1/Switcher";

const html = (x: { waiting?: number; blocked?: number } = {}) => renderToStaticMarkup(createElement(RowMarks, { p: { name: "levain", root: "/levain", ...x } as any }));
const slot = (h: string, kind: string) => h.match(new RegExp(`data-slot="${kind}">(.*?)</span>`))?.[1] ?? "";

describe("a switcher menu row's marks (T95)", () => {
  it("waiting on you: the mark's blue burst (dot and 8 rays) in the you slot, no amber mark", () => {
    const h = html({ waiting: 1 });
    expect(slot(h, "you")).toContain('class="ic others-glyph"');
    expect(slot(h, "you")).toContain('data-state="waiting"');
    expect(slot(h, "you").match(/class="ray"/g)).toHaveLength(8);
    expect(h).not.toContain('data-status="you"');
    expect(h).toContain('aria-label="1 waiting on you"');
  });
  it("blocked keeps the red mark, in its own slot", () => {
    const h = html({ blocked: 2 });
    expect(slot(h, "you")).toBe("");
    expect(slot(h, "blocked")).toContain('data-status="blocked"');
    expect(h).toContain('aria-label="2 blocked"');
  });
  it("both: the burst, then the red mark", () => {
    const h = html({ waiting: 1, blocked: 1 });
    expect(slot(h, "you")).toContain("others-glyph");
    expect(slot(h, "blocked")).toContain('data-status="blocked"');
  });
  it("nothing: both slots empty, hidden from assistive technology", () => {
    const h = html();
    expect(h).toContain('aria-hidden="true"');
    expect(h).not.toContain("<svg");
  });
});
