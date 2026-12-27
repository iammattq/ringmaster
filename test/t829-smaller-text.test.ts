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
  it("sets every size by hand on the scale", () => {
    const files = ["src/ly1/board.css", "src/ly1/shape/card-face.css", "src/ly1/shape/shell.css", "src/ly1/shape/track.css", "src/metrics/month.css", "src/startup/startup.css"];
    const scale = new Set(sizes(levain, "type-size").map(([, v]) => v));
    const off = files.flatMap(f => [...bare(read(f)).matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, rule, body]) =>
      [...body!.matchAll(/font(?:-size)?:[^;]*?\b([\d.]+(?:px|rem))/g)].filter(m => !scale.has(px(m[1]!))).map(m => `${rule!.trim()} ${m[1]}`)));
    // the For you button's chevron, a glyph drawn as text: an icon, so it kept its size
    expect(off).toEqual([".fy-bar-up 15px"]);
  });
  it("steps the Flow map: its corner lines and the details panel on the scale, the words drawn on the map to 7/8", () => {
    const css = bare(read("src/styles.css")) + bare(read("src/flow/flow.css")), scale = new Set(sizes(levain, "type-size").map(([, v]) => v));
    const rules = [...css.slice(css.indexOf(".rm-flow {")).matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, rule, body]) => [rule!.trim(), body!] as const);
    // what an svg draws: a station's words, a chip's, a card's time
    const drawn = (rule: string) => /\.(stop|ticket|member|station-label)\b/.test(rule);
    const off = rules.filter(([rule]) => !drawn(rule)).flatMap(([rule, body]) => [...body.matchAll(/font(?:-size)?:[^;]*?\b([\d.]+(?:px|rem))/g)].filter(m => !scale.has(px(m[1]!))).map(m => `${rule} ${m[1]}`));
    // Knowledge's reader (T871), further down the same sheet: a document's text and headings at the sizes in the look the
    // designer passed, 15 and 18 px, for long reading. The panel's ×: a glyph drawn as text, an icon, so it kept its size
    expect(off).toEqual([".rm-doc-text .type-body 0.9375rem", ".rm-doc h2, .rm-doc-section h3, .rm-docs-about 1.125rem", ".flow-close 22px"]);
    const units = rules.filter(([rule]) => drawn(rule)).flatMap(([, body]) => [...body.matchAll(/font-size:(?:calc\()?([\d.]+)px(?: \+ ([\d.]+)px)?/g)].map(m => +m[1]! + +(m[2] ?? 0)));
    // T878: the second 10 is "+3", the cards a short line has no lane for, the size of "+N more"
    const was = [20, 16, 15, 16, 7, 20, 15, 16, 7, 9, 16, 12, 13, 10, 10, 5.5, 6];
    expect(units.map((v, i) => Math.abs(v / was[i]! - 7 / 8) < .012)).toEqual(was.map(() => true));
  });
});
