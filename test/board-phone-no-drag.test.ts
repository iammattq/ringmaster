// T118: on the phone nothing drags. Its columns are plain lists (no levain SortableGroup/SortableList, so no grip and
// no long-press lift), and the held-card paging (the edge cue, dwell and repeat) is gone; the desktop keeps its drag.
// The behaviour is checked in a browser on the PC (board/e2e/t118-check.mjs); this guards where it's wired.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
const phone = board.slice(board.indexOf("function Phone("));
const plain = board.slice(board.indexOf("function PlainList("), board.indexOf("function TapCard("));
const cards = board.slice(board.indexOf("const cards = ("), board.indexOf("// a Queued line opens in a plain dialog"));

describe("the phone has no drag (T118)", () => {
  it("the Phone layout wraps nothing in a SortableGroup and has no held-card paging", () => {
    expect(phone).not.toMatch(/SortableGroup|SortableList|onDragChange|onDragMove|onMove/);
    expect(phone).not.toMatch(/data-page-cue|DWELL|REPEAT|EDGE|railX/);
    expect(board).not.toMatch(/const (DWELL|EDGE|DROP)\b/);
  });
  it("each column's cards are a plain list on the phone and levain's SortableList on desktop", () => {
    expect(cards).toMatch(/narrow\s*\?\s*<PlainList /);
    expect(cards).toMatch(/:\s*<SortableList /);
    // the three lists go through it: Ideas, Queued, Waiting
    for (const id of ["todo", "queued", "waiting"]) expect(board).toContain(`cards('${id}'`);
    expect(board.match(/<SortableList /g)).toHaveLength(1);
  });
  it("the plain list keeps the roles the checks find cards by, and nothing that lifts", () => {
    expect(plain).toContain('role="list" aria-label={label}');
    expect(plain).toContain('role="listitem"');
    expect(plain).not.toMatch(/onPointerDown|onTouchStart|data-sortable-handle|draggable/);
  });
  it("the desktop keeps its SortableGroup and moves", () => {
    const desk = board.slice(board.indexOf("if (narrow) return ("), board.indexOf("function Count("));
    expect(desk).toContain("<SortableGroup onMove={m.onMove} onDragMove={dragAt} onDragChange={dragChange}>");
  });
});
