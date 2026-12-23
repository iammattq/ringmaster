// T109: the phone's strip is levain's ColumnStrip (v0.5.0+): its pills and swipe paging replace the board's own snap
// strip, scroll listener and height-follows-the-column code. Paging in a browser: board/e2e/t109-check.mjs, on the PC.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
// T541: the phone is the shape's (Shape.tsx, its narrow branch)
const shape = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
const pkg = JSON.parse(fs.readFileSync(new URL("../board/package.json", import.meta.url), "utf8"));
const phone = shape.slice(shape.indexOf("{narrow ? ("));

describe("the phone's strip is levain's ColumnStrip (T109)", () => {
  it("levain is pinned at v0.19.0 db64811 (T863; v0.17.0 06342f2 before, T742; v0.16.1 2d4064b before, T326; main 0cd33c7 before, v0.15.0 with Modal size='6xl', T299; levain-ds c890b58 before, T259 round 4; 2496473 before that; 1ec381b at T259, 82296fe at T201, 16d72b0 at T175), which has ColumnStrip", () => {
    for (const p of ["@levain/tokens", "@levain/ui-react"]) expect(pkg.dependencies[p]).toContain("#db648114fb8e6800df4d551d7d963105e54a05b6&");
  });
  it("the Phone pages through ColumnStrip, controlled by the column in view, with no strip of its own", () => {
    expect(phone).toMatch(/<ColumnStrip key=\{shown\} label="Columns" (className="[^"]*" )?current=\{at\} onCurrentChange=\{setAt\}/);
    expect(phone).not.toMatch(/snap-x|snap-mandatory|scrollLeft|scrollTo\(|ResizeObserver|addEventListener\('scroll'/);
  });
  it("no held-card paging is wired (T118: nothing drags on the phone)", () => {
    for (const src of [board, shape]) expect(src).not.toMatch(/useColumnStrip|drag=\{|pageable=/);
  });
  it("each pill is its column's icon and count (columns.tsx pill), and the strip has no + of its own", () => {
    expect(phone).toContain("key: c.title, ...pill(c),");
    expect(phone).not.toMatch(/pillsEnd|addNote/);
  });
  it("each page is positioned, so its absolute boxes (sr-only words, the pool menu) can't widen the page", () => {
    expect(phone).toContain('<div className="fab-room relative px-sm pt-sm pb-lg">{column({ body, ...c })}</div>');
  });
  it("the pills pin under the phone's top (T83's --rm-top), the pinned bar (T248's --rm-bar) and the view switch (T537)", () => {
    expect(phone).toMatch(/pillsClassName="sticky top-\[calc\(var\(--rm-top\)\+var\(--rm-bar\)\+var\(--rm-switch\)\)\] z-20 /);
  });
});

// T157: a swipe anywhere below the pills pages, even under a short or empty column. levain v0.10.0's strip grows into
// the height its root is given (grow); the board makes the root a flex column that fills the rest of the Phone's
// min-h-[100dvh] column, so the strip reaches the screen's bottom and the page gains no scroll. In a browser:
// board/e2e/t157-capture.mjs, on the PC.
describe("the strip fills the space under a short column (T157)", () => {
  const strip = fs.readFileSync(new URL("../board/node_modules/@levain/ui-react/src/patterns/ColumnStrip.tsx", import.meta.url), "utf8");
  it("levain's strip grows into the height it's given", () => {
    expect(strip).toMatch(/data-strip=""[\s\S]{0,200}className="[^"]*\bgrow\b/);
  });
  it("the ColumnStrip is a flex column filling the rest of the Phone", () => {
    expect(phone).toMatch(/<ColumnStrip key=\{shown\} label="Columns" className="flex flex-1 flex-col" current=\{at\}/);
  });
  it("the Phone is a flex column a screen tall at least, no taller", () => {
    expect(shape).toContain("<div className={'flex min-h-[100dvh] flex-col' + (narrow ? ' select-none' : '')}");
    expect(phone).not.toMatch(/[^-]h-\[100dvh\]|\bh-screen\b/);
  });
});
