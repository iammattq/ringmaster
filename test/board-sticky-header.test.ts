// T248: the board's top bar stays at the top as the page scrolls, on desktop and the phone; the page still scrolls as
// one (D242). Checked in a browser on the PC (board/e2e/t248-capture.mjs); this guards the classes and the layers.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const phoneAt = board.indexOf("function Phone(");
const desktop = board.slice(board.indexOf("if (narrow) return ("), phoneAt);
const phone = board.slice(phoneAt);
const tag = (src: string) => src.slice(src.indexOf("<header"), src.indexOf(">", src.indexOf("<header")) + 1);

describe("the pinned bar (T248)", () => {
  it("the bar's height is one variable, 52 px", () => {
    expect(css).toMatch(/\.rmb \{ --rm-bar: 52px; \}/);
  });
  it("desktop: sticky at the top, opaque, its hairline kept, over the cards and under dialogs (z-50) and the menu (z-40)", () => {
    const h = tag(desktop);
    expect(h).toContain("sticky top-0 z-30");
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
  it("phone: the pills pin right under the bar, below its layer", () => {
    expect(phone).toContain('pillsClassName="sticky top-[calc(var(--rm-top)+var(--rm-bar))] z-20');
  });
  it("D242 stands: nothing scrolls inside the page", () => {
    expect(desktop).toContain('<div className="flex min-h-[100dvh] flex-col">');
    expect(phone).toContain('<div className="flex min-h-[100dvh] select-none flex-col"');
  });
});
