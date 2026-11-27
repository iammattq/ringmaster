// T212: sliding from a short or empty column to a long one never shows a blank column. levain's ColumnStrip mounts every
// column, but clips each one but the settled column to the settled column's height until a swipe rests; the board lifts
// that clip to the strip's own height (board.css). In a browser, frame by frame: board/e2e/t212-check.mjs, on the PC.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const strip = fs.readFileSync(new URL("../board/node_modules/@levain/ui-react/src/patterns/ColumnStrip.tsx", import.meta.url), "utf8");
const RULE = ".rmb [data-strip] > [data-rail] > section[data-column][style*='max-height'] { max-height: 100% !important; }";

describe("the phone's columns are drawn as they slide in (T212)", () => {
  it("levain mounts every column's content, whichever is in view (no lazy mount)", () => {
    expect(strip).toMatch(/columns\.map\(\(c, i\) => \(\s*<section[\s\S]{0,700}\{c\.content\}\s*<\/section>/);
    expect(strip).not.toMatch(/i === settled \? c\.content|i === at \? c\.content/);
  });
  it("levain clips the columns but the settled one to its height with an inline max-height: what the board's rule matches", () => {
    expect(strip).toContain("style={i === settled || height === undefined ? undefined : { maxHeight: height, overflow: 'hidden' }}");
    expect(strip).toMatch(/ref=\{strip\}\s+data-strip=""/);
    expect(strip).toMatch(/<motion\.div ref=\{rail\} data-rail=""/);
  });
  it("the board clips them to the strip's own height instead, and leaves the settled column (it sizes the strip) alone", () => {
    expect(css).toContain(RULE);
    expect(css).not.toMatch(/section\[data-column\](?!\[style\*='max-height'\])[^{]*\{[^}]*max-height/);
  });
});
