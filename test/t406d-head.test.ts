// T406 step 4 (D-T406count): a head with hideCount draws no number; its phone pill keeps it. The new shape's Ideas pane
// and Where it is use it (Shape.tsx, ideaColumns.tsx). (T541: the old left column's head, drawn whole, went with it.)
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { Column, pill } from "../board/src/ly1/columns";

describe("hideCount", () => {
  it("a head with hideCount draws no count; its pill keeps it", () => {
    const spec = { title: "Ideas", glyph: "todo" as const, count: 3, hideCount: true };
    expect(renderToStaticMarkup(createElement(Column, spec, null))).not.toContain("data-count-badge");
    expect(renderToStaticMarkup(createElement("div", null, pill(spec).count))).toContain(">3<");
  });
});
