// T617 (A): on the phone the pill row sits as far under the view switch as its own foot (--spacing-sm, 16 px). The
// switch row (--rm-switch, 44 px, T838) centres a 32 px control (levain's compact Tabs), so 6 px of it is already gap: the
// pills' 10 px makes up the rest, beside pb-sm below. Measured by board/e2e/t838.mjs (above 16, below 16).
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const shape = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");

describe("the phone's pill row under the view switch (T617)", () => {
  it("pads 10 px on top (with the switch row's 6 px slack, sm) and sm below", () => {
    const pills = shape.match(/pillsClassName="([^"]*)"/)?.[1] ?? "";
    expect(pills.split(" ")).toEqual(expect.arrayContaining(["pt-[10px]", "pb-sm"]));
    expect(pills).not.toMatch(/\bpt-1\b/);
  });
});
