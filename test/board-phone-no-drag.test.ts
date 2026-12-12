// T118: on the phone nothing drags. Its columns are plain lists (no levain SortableGroup/SortableList, so no grip and
// no long-press lift), and the held-card paging (the edge cue, dwell and repeat) is gone; the desktop keeps its drag.
// The behaviour is checked in a browser on the PC (board/e2e/t118-check.mjs); this guards where it's wired.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
// T541: the phone is the shape's (Shape.tsx, its narrow branch)
const shape = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
const phone = shape.slice(shape.indexOf("{narrow ? ("));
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
    // Queued's three lists go through it (T541: Later's went with the old shape): New, Briefed, Waiting
    for (const id of ["queued", "briefed", "waiting"]) expect(board).toContain(`cards('${id}'`);
    expect(board.match(/<SortableList /g)).toHaveLength(1);
  });
  it("the plain list keeps the roles the checks find cards by, and nothing that lifts", () => {
    expect(plain).toContain('role="list" aria-label={label}');
    expect(plain).toContain('role="listitem"');
    expect(plain).not.toMatch(/onPointerDown|onTouchStart|data-sortable-handle|draggable/);
  });
  it("the desktop keeps its SortableGroup and moves: Queued's, the one thing that drags (T541)", () => {
    expect(board).toContain("queued: narrow ? queuedBody : <SortableGroup onMove={m.onMove}>{queuedBody}</SortableGroup>,");
    expect(board.match(/<SortableGroup /g)).toHaveLength(1);
  });
});
