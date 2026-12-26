// D-amber: the board's amber is its own (--rm-amber, board/src/ly1/board.css) everywhere, not levain's caution, whose
// Cobalt Mono hue levain T21 changed. Nothing in the board's source may draw with levain's caution or warning colours,
// or hand levain a caution tone (a StatusCard marker would then draw levain's).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// reads: board/src
const src = path.join(import.meta.dirname, "..", "board", "src");
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? files(path.join(dir, e.name)) : /\.(tsx?|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);

describe("the board's amber (D-amber)", () => {
  it("no board source uses levain's caution or warning colour, or a caution tone", () => {
    const hits = files(src).flatMap(f => fs.readFileSync(f, "utf8").split("\n").flatMap((line, i) =>
      /--color-(caution|warning)|tone:\s*['"]caution['"]/.test(line) ? [`${path.relative(src, f)}:${i + 1}`] : []));
    expect(hits).toEqual([]);
  });
  it("the board defines its amber for dark and light", () => {
    const css = fs.readFileSync(path.join(src, "ly1", "board.css"), "utf8");
    expect(css.match(/--rm-amber:\s*#[0-9a-f]{6}/gi)).toHaveLength(2);
  });
});
