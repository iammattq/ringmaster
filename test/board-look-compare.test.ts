// T217: a look's Before and After (T242: or Reference and After) open in levain's slider only when the two overlap (the same aspect ratio within
// 2%); otherwise side by side (stacked on the phone), each labelled above it. The slider's labels sit below the image,
// never on it (board.css). The viewers themselves run in a real browser: board/e2e/t217-capture.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { overlaps, PairApart, pairView, RATIO_TOLERANCE } from "../board/src/ImageViewer";

// L-T208: main's whole board on the phone against a wide strip of the wipe's frames
const BOARD = { w: 1206, h: 2622 }, STRIP = { w: 2082, h: 918 };

describe("which pairs overlap (T217)", () => {
  it("the same size, or the same ratio at another scale, overlaps: the slider", () => {
    expect(pairView({ w: 1206, h: 2622 }, { w: 1206, h: 2622 })).toBe("slider");
    expect(pairView({ w: 1440, h: 900 }, { w: 2880, h: 1800 })).toBe("slider");
  });
  it("L-T208's pair (a board against a strip of frames) doesn't: side by side", () => {
    expect(overlaps(BOARD, STRIP)).toBe(false);
    expect(pairView(BOARD, STRIP)).toBe("apart");
  });
  it("ratios within 2% overlap; past it they don't", () => {
    expect(RATIO_TOLERANCE).toBe(0.02);
    expect(overlaps({ w: 1000, h: 1000 }, { w: 1000, h: 1019 })).toBe(true); // 1.9%
    expect(overlaps({ w: 1000, h: 1000 }, { w: 1000, h: 1025 })).toBe(false); // 2.4%
    expect(overlaps({ w: 1000, h: 1025 }, { w: 1000, h: 1000 })).toBe(false); // either way round
    // a phone board a little taller than its target (another status bar): 1206×2622 against 1206×2700, 2.9%
    expect(overlaps(BOARD, { w: 1206, h: 2700 })).toBe(false);
  });
  it("a size not known yet, or an image that didn't load, never slides", () => {
    expect(pairView(null, BOARD)).toBe("apart");
    expect(pairView(BOARD, undefined)).toBe("apart");
    expect(pairView({ w: 0, h: 0 }, { w: 0, h: 0 })).toBe("apart");
  });
});

describe("side by side (T217)", () => {
  const pair = [{ label: "Before", src: "/t.png" }, { label: "After", src: "/b.png" }] as [{ label: string; src: string }, { label: string; src: string }];
  const h = renderToStaticMarkup(createElement(PairApart, { pair, onOpen: () => {} }));
  it("two columns from the phone width (768) up, one stacked column below it", () => {
    expect(h).toMatch(/data-pair-apart="" class="grid w-full grid-cols-1 [^"]*md:grid-cols-2/);
  });
  it("each label is a caption above its image, not on it", () => {
    const figs = h.split("<figure").slice(1);
    expect(figs).toHaveLength(2);
    figs.forEach((f, i) => {
      expect(f.indexOf("<figcaption")).toBeGreaterThan(-1);
      expect(f.indexOf("<figcaption")).toBeLessThan(f.indexOf("<img"));
      expect(f).toContain(`>${pair[i].label}</span></figcaption>`);
      expect(f).not.toMatch(/absolute/);
    });
  });
  it("each label is a chip like the slider's (inverted), readable on the near-black scrim in both themes", () => {
    const caps = h.match(/<figcaption[\s\S]*?<\/figcaption>/g)!;
    expect(caps).toHaveLength(2);
    caps.forEach(c => {
      expect(c).toMatch(/<figcaption class="[^"]*bg-\[var\(--color-surface-inverted\)\]/);
      expect(c).toMatch(/<span class="text-\[var\(--color-text-inverted\)\]">/);
      expect(c).not.toMatch(/text-muted/);
    });
  });
  it("each image is a button that opens it alone, full size", () => {
    expect(h).toContain('aria-label="View Before alone"');
    expect(h).toContain('aria-label="View After alone"');
  });
});

describe("the slider's labels sit below the image (T217)", () => {
  const css = readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
  const rule = (sel: string) => css.slice(css.indexOf(sel)).split("}")[0];
  const zoomed = ".rmb [data-image-viewer] [data-image-compare-slider][data-zoomed]";
  it("each label's top is just under the visible image's bottom edge (levain's --edge-b), not over the image", () => {
    const r = rule(`${zoomed} [data-image-compare-label] {`);
    expect(r).toMatch(/top: calc\(100% - var\(--edge-b, 0px\) \+ var\(--spacing-xs\)\) !important/);
    expect(r).toMatch(/bottom: auto !important/);
  });
  it("the fit leaves a strip above and below the image for them, the same on both sides (the zoom's centre holds)", () => {
    expect(rule(`${zoomed} > div:first-child {`)).toMatch(/padding-block: calc\(max\(var\(--safe-top\), var\(--safe-bottom\), 1rem\) \+ 2\.75rem\) !important/);
  });
});
