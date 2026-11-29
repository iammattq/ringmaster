// T209: a head popover (ring, bell) keeps its layer (z-index 40) until its surface is fully out, so the sticky pill bar
// never paints over the panel while it animates out. Source guards; the frames are checked on the PC.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { createRequire } from "node:module";
import { transparentShadow } from "../board/src/ly1/shadow";

const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const tsx = fs.readFileSync(new URL("../board/src/ly1/HeadPopover.tsx", import.meta.url), "utf8");

describe("head popover layer (T209)", () => {
  it("the layer rule includes the lifted state, not only open/grown", () => {
    expect(css).toMatch(/\.rmb \.pool:is\(\[data-open\], \[data-lifted\],/);
  });
  it("lifted is set on show and cleared only when the exit has finished", () => {
    expect(tsx).toMatch(/const show = \(\) => \{[^\n]*setLifted\(true\);/);
    expect(tsx).toMatch(/const settle = \(\) => \{ if \(!openNow\.current\) setLifted\(false\); \};/);
    // dropped when the fade (opacity and the glow) ends, not when the layout collapse does: the glow never fades out under the pill bar
    expect(tsx).toMatch(/if \(!shown\) settle\(\);/);
    expect(tsx).not.toMatch(/onLayoutAnimationComplete/);
    expect(tsx).not.toMatch(/close = [^\n]*\n[^]*?setLifted\(false\)[^]*?const shrink/);
  });
});

describe("head popover shadow (T209)", () => {
  it("the outer elevation shadow is animated by HeadPopover, not set in the stylesheet on the layout-animated surface", () => {
    expect(tsx).toMatch(/boxShadow: shown \? lift/);
    expect(css).not.toMatch(/\.rmb \.pool-menu \{[^}]*var\(--elevation-3\)/);
  });
});

describe("transparentShadow (T209)", () => {
  // the real values: every --elevation-3 in levain's built themes
  const req = createRequire(new URL("../board/package.json", import.meta.url));
  const themes = fs.readFileSync(req.resolve("@levain/tokens/generated/themes.css"), "utf8");
  const real = [...themes.matchAll(/--elevation-3:\s*([^;]+);/g)].map(m => m[1].trim());
  // both shapes: the light drop, and since levain v0.16.0 (T76, the board's T326) dark's three layers in every theme:
  // a 1 px light line inside the top edge and two black shadows
  const DARK = "inset 0 1px 0 0 rgba(255,255,255,0.08), 0 2px 4px 0 rgba(0,0,0,0.6), 0 16px 48px 0 rgba(0,0,0,0.5)";
  it("reads levain's elevation-3 values (both shapes: the dark layers and the light drop)", () => {
    expect(real.length).toBeGreaterThan(10);
    expect(real).toContain(DARK);
    expect(real).toContain("0px 10px 30px rgba(94, 94, 94, 0.120)");
  });
  it("zeroes only the alpha of every real value, in every layer", () => {
    const alphas = (v: string) => [...v.matchAll(/rgba\(([^)]*)\)/g)].map(m => m[1]!.split(",").pop()!.trim());
    const bare = (v: string) => v.replace(/rgba\(([^)]*),[^,)]*\)/g, (_, c: string) => `rgba(${c.split(",").map(p => p.trim()).join(", ")})`);
    for (const v of real) {
      const t = transparentShadow(v);
      expect(alphas(t).length).toBe(alphas(v).length);
      expect(alphas(t).every(a => a === "0")).toBe(true);
      expect(bare(t)).toBe(bare(v));
    }
    expect(transparentShadow(DARK)).toBe("inset 0 1px 0 0 rgba(255, 255, 255, 0), 0 2px 4px 0 rgba(0, 0, 0, 0), 0 16px 48px 0 rgba(0, 0, 0, 0)");
    expect(transparentShadow("0px 0px 36px rgba(94, 94, 94, 0.450)")).toBe("0px 0px 36px rgba(94, 94, 94, 0)");
  });
  it("handles space syntax, with and without a slash", () => {
    expect(transparentShadow("0 0 36px rgb(94 94 94 / 45%)")).toBe("0 0 36px rgb(94 94 94 / 0)");
    expect(transparentShadow("0 0 36px rgb(94 94 94)")).toBe("0 0 36px rgb(94 94 94 / 0)");
    expect(transparentShadow("0 0 8px oklch(60% 0.1 200 / 0.3)")).toBe("0 0 8px oklch(60% 0.1 200 / 0)");
  });
  it("handles hex colours of every length", () => {
    expect(transparentShadow("0 0 4px #abc")).toBe("0 0 4px #abc0");
    expect(transparentShadow("0 0 4px #abcd")).toBe("0 0 4px #abc0");
    expect(transparentShadow("0 0 4px #aabbcc")).toBe("0 0 4px #aabbcc00");
    expect(transparentShadow("0 0 4px #aabbccdd")).toBe("0 0 4px #aabbcc00");
  });
  it("handles several layers, inset and mixed syntaxes, keeping everything but alpha", () => {
    expect(transparentShadow("0px 10px 30px rgba(0, 0, 0, 0.1), inset 0 0 0 1px rgb(1 2 3 / 50%), 0 0 2px #fff"))
      .toBe("0px 10px 30px rgba(0, 0, 0, 0), inset 0 0 0 1px rgb(1 2 3 / 0), 0 0 2px #fff0");
  });
});
