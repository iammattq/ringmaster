// T60: on touch screens the board's text boxes are 16 px, so iOS Safari never zooms into one; pinch-zoom stays on.
// The computed sizes are checked in a browser on the PC (board/e2e/t60-check.mjs); this guards the rule and the meta.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../board/index.html", import.meta.url), "utf8");

describe("board text boxes on touch screens (T60)", () => {
  const rule = css.match(/@media \(pointer: coarse\) \{\s*\.rmb :is\(([^{]+)\) \{([^}]*)\}/);
  it("raises textareas, selects and text inputs to 16 px under a coarse pointer", () => {
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/^textarea, select, input:not\(/);
    expect(rule![2]).toMatch(/font-size: 16px;/);
  });
  it("leaves the inputs that never zoom alone", () => {
    for (const t of ["range", "checkbox", "file"]) expect(rule![1]).toContain(`[type="${t}"]`);
  });
  it("keeps pinch-zoom: the viewport meta has no maximum-scale or user-scalable", () => {
    const meta = html.match(/<meta name="viewport" content="([^"]+)"/)?.[1];
    expect(meta).toBeDefined();
    expect(meta).not.toMatch(/maximum-scale|user-scalable/);
  });
});
