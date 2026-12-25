// T248: the board's top bar stays at the top as the page scrolls, on desktop and the phone; the page still scrolls as
// one (D242). Checked in a browser on the PC (board/e2e/t248-capture.mjs); this guards the classes and the layers.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

// T541: the bar is the shape's (Shape.tsx): the phone's in its narrow branch, the desktop's after it
const board = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const phone = board.slice(board.indexOf("{narrow ? ("));
const desktop = board.slice(board.indexOf(") : (\n          <header"));
const tag = (src: string) => src.slice(src.indexOf("<header"), src.indexOf(">", src.indexOf("<header")) + 1);

describe("the pinned bar (T248)", () => {
  it("the bar's height is one variable, 52 px", () => {
    expect(css).toMatch(/\.rmb \{ --rm-bar: 52px; \}/);
  });
  it("desktop: sticky at the top, opaque, its hairline kept, over the cards and under dialogs (z-50) and the menu (z-40)", () => {
    const h = tag(desktop);
    // under the first-feature guide's bar while it's up (T960), else at the top
    expect(h).toContain("sticky top-[var(--rm-guide,0px)] z-30");
    expect(h).toContain("bg-[var(--color-surface-canvas)]");
    expect(h).toContain("border-b border-[var(--color-border-subtle)]");
    expect(h).toContain("h-[var(--rm-bar)]");
  });
  it("phone: sticky under the status bar's strip, opaque; the notices are outside it, so they scroll away", () => {
    const h = tag(phone);
    expect(h).toContain("sticky top-0 z-30");
    expect(h).toContain("bg-[var(--color-surface-canvas)] pt-[var(--rm-top)]");
    const inside = phone.slice(phone.indexOf("<header"), phone.indexOf("</header>"));
    expect(inside).not.toContain("{notices}");
    expect(phone.indexOf("{notices}")).toBeGreaterThan(phone.indexOf("</header>"));
    expect(phone).toContain('<div className="flex h-[var(--rm-bar)] items-center');
  });
  it("phone: the view switch pins right under the bar, the pills under it (T537), both below its layer", () => {
    expect(board).toContain('rm-switch sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-[26]');
    expect(phone).toContain('pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar)+var(--rm-switch))] z-20');
  });
  it("D242 stands: nothing scrolls inside the page", () => {
    expect(board).toContain("<div className={'flex min-h-[100dvh] flex-col' + (narrow ? ' select-none' : '')}");
    expect(board).not.toMatch(/overflow-(y-)?auto|overflow-(y-)?scroll/);
  });
});
