// T829: the board's text is one step down levain's type scale, mapped once at the root (board/src/styles.css); levain
// itself is unchanged. The computed sizes, spacing and clipping are checked in a browser on the PC (board/e2e/t829.mjs).
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const read = (f: string) => fs.readFileSync(new URL("../board/" + f, import.meta.url), "utf8");
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const styles = bare(read("src/styles.css"));
const levain = bare(read("node_modules/@levain/tokens/src/styles/shared.css"));
const px = (v: string) => Math.round(parseFloat(v) * (v.endsWith("rem") ? 16 : 1) * 100) / 100;
const sizes = (css: string, name: string) => [...css.matchAll(new RegExp(`--${name}-([\\w]+): ?([\\d.]+rem);`, "g"))].map(m => [m[1]!, px(m[2]!)] as const);

describe("the board's text, one step down (T829)", () => {
  it("gives each of levain's sizes the one below it; the smallest, 10 px, stays", () => {
    const scale = sizes(levain, "type-size"), mapped = Object.fromEntries(sizes(styles, "type-size"));
    expect(scale.length).toBeGreaterThan(10);
    expect(scale[0]).toEqual(["3xs", 10]);
    expect(mapped).toEqual(Object.fromEntries(scale.slice(1).map(([name], i) => [name, scale[i]![1]])));
    // after levain's own sheet, so it wins
    expect(styles.indexOf("--type-size-2xs")).toBeGreaterThan(styles.indexOf("@levain/tokens"));
  });
  it("steps Tailwind's own text sizes the same way", () => {
    expect(Object.fromEntries(sizes(styles, "text"))).toEqual({ xs: 10, sm: 12, base: 14, lg: 16 });
  });
  it("steps the board's own sizes, and keeps its icons a step over them", () => {
    const css = bare(read("src/ly1/board.css"));
    expect(Object.fromEntries(sizes(css, "rm"))).toMatchObject({ "2xs": 10, xs: 12, sm: 14 });
    expect(css).toMatch(/--rm-ic-step: 2px;/);
    expect(css).toMatch(/\.rmb \.ic \{[^}]*width: calc\(1em \+ var\(--rm-ic-step\)\); height: calc\(1em \+ var\(--rm-ic-step\)\);/);
  });
  it("sets every size by hand on the scale", () => {
    const files = ["src/ly1/board.css", "src/ly1/shape/kanban.css", "src/ly1/shape/shell.css", "src/ly1/shape/track.css", "src/metrics/month.css", "src/startup/startup.css"];
    const scale = new Set(sizes(levain, "type-size").map(([, v]) => v));
    const off = files.flatMap(f => [...bare(read(f)).matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, rule, body]) =>
      [...body!.matchAll(/font(?:-size)?:[^;]*?\b([\d.]+(?:px|rem))/g)].filter(m => !scale.has(px(m[1]!))).map(m => `${rule!.trim()} ${m[1]}`)));
    // the For you button's chevron, a glyph drawn as text: an icon, so it kept its size
    expect(off).toEqual([".fy-bar-up 15px"]);
  });
  it("steps the offline page too, which the service worker writes with no stylesheet of the board's", () => {
    const page = read("public/sw.js").match(/<style>([\s\S]*?)<\/style>/)![1]!;
    // the body, its title, its line and Retry: 16, 20, 14 and 14 before
    expect([...page.matchAll(/font(?:-size)?:(\d+px)/g)].map(m => m[1])).toEqual(["14px", "16px", "12px", "12px"]);
  });
});
