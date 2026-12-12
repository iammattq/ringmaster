// T231: each phone column keeps its own scroll position, and paging never moves the page (board/src/ly1/columnScroll.ts).
// The no-jump itself, frame by frame in a browser: board/e2e/t231-capture.mjs, on the PC.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { Positions, floorFor, landing, maxOffset, offsetOf, restingPage, settleTo } from "../board/src/ly1/columnScroll";

// a page whose pills pin once it's scrolled 400 px, 800 px of room under them
const S0 = 400, VIEW = 800;

describe("saved positions per column (T231)", () => {
  it("the offset into a column counts from where the pills pin, never below 0", () => {
    expect(offsetOf(1000, S0)).toBe(600);
    expect(offsetOf(120, S0)).toBe(0);
  });

  it("each column comes back where it was left", () => {
    const p = new Positions();
    p.save("Queued", 900);
    p.save("Ideas", 150);
    expect(p.land("Queued", 500, S0, 3000, VIEW)).toBe(S0 + 900);
    expect(p.land("Ideas", 1300, S0, 3000, VIEW)).toBe(S0 + 150);
  });

  it("a column never visited shows from its top, just under the pills", () => {
    expect(new Positions().land("In progress", 1300, S0, 3000, VIEW)).toBe(S0);
  });

  it("a saved position is clamped to the column's height (it shrank since)", () => {
    const p = new Positions();
    p.save("Queued", 2000);
    expect(p.land("Queued", 900, S0, 1000, VIEW)).toBe(S0 + 200);
    expect(maxOffset(1000, VIEW)).toBe(200);
    // shorter than the room under the pills: its top
    expect(p.land("Queued", 900, S0, 500, VIEW)).toBe(S0);
    expect(maxOffset(500, VIEW)).toBe(0);
  });

  it("at the page's top part (the pills not pinned) paging leaves the page where it is", () => {
    const p = new Positions();
    p.save("Queued", 900);
    expect(p.land("Queued", 0, S0, 3000, VIEW)).toBe(0);
    expect(p.land("Queued", 250, S0, 3000, VIEW)).toBe(250);
  });

  it("with the pills just pinned (a fresh column's place, give or take a pixel's rounding) a column comes back where it was", () => {
    expect(landing(S0, S0, 900, 2000)).toBe(S0 + 900);
    expect(landing(S0 - 0.5, S0, 900, 2000)).toBe(S0 + 900);
    expect(landing(S0 - 2, S0, 900, 2000)).toBe(S0 - 2);
  });

  it("a saved position is never negative", () => {
    const p = new Positions();
    p.save("Ideas", -40);
    expect(p.get("Ideas")).toBe(0);
  });

  it("a column's floor is the height that lets the page scroll to a place with the screen filled", () => {
    // the strip's top at 450 in the page, an 874 px screen, the page at 1200: the column must reach 1200 + 874 - 450
    expect(floorFor(1200, 450, 874)).toBe(1624);
    expect(floorFor(0, 900, 874)).toBe(0);
  });
});

describe("settling without levain's clip (T231 review)", () => {
  const keys = ["Ideas", "Queued", "In progress"];
  it("the strip rests on a whole page (within 1 px), else on none", () => {
    expect(restingPage(402, 402, keys)).toBe("Queued");
    expect(restingPage(803.4, 402, keys)).toBe("In progress");
    expect(restingPage(0, 402, keys)).toBe("Ideas");
    expect(restingPage(300, 402, keys)).toBeNull();
    expect(restingPage(0, 0, keys)).toBeNull();
  });
  it("quiet on another page than the settled one, the strip settles there; on the same page, nothing to do", () => {
    expect(settleTo("Ideas", restingPage(402, 402, keys))).toBe("Queued");
    expect(settleTo("Queued", restingPage(402, 402, keys))).toBeNull();
    expect(settleTo("Queued", restingPage(250, 402, keys))).toBeNull();
  });
});

describe("the phone strip wires it around levain's ColumnStrip (T231)", () => {
  const shape = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
  it("each column's body carries the shift and floor, around the positioned page", () => {
    expect(shape).toContain('<div ref={keep(c.title)}><div className="fab-room relative px-sm pt-sm pb-lg">{column({ body, ...c })}</div></div>');
  });
});

// T537: the new shape's strips (one per view). Chat lands at its end the first time; a strip keeps its place across a
// switch of view and back.
describe("a column that lands at its end (T537)", () => {
  const S0 = 300;
  it("never seen, with the pills pinned: its deepest offset, so its last line is at the screen's bottom", () => {
    expect(landing(S0 + 200, S0, undefined, 900, true)).toBe(S0 + 900);
    expect(landing(S0, S0, undefined, 0, true)).toBe(S0); // shorter than the screen: its top
  });
  it("once seen, its saved place wins, clamped to its height", () => {
    expect(landing(S0 + 200, S0, 120, 900, true)).toBe(S0 + 120);
    expect(landing(S0 + 200, S0, 5000, 900, true)).toBe(S0 + 900);
    expect(landing(S0 + 200, S0, 0, 900, true)).toBe(S0); // scrolled back to its top and left there
  });
  it("above the pills' pin point the page stays, as for any column", () => {
    expect(landing(100, S0, undefined, 900, true)).toBe(100);
  });
  it("the others land as before", () => {
    expect(landing(S0 + 200, S0, undefined, 900)).toBe(S0);
    expect(landing(S0 + 200, S0, undefined, 900, false)).toBe(S0);
  });
  it("Positions: an end column lands at its end until it has a place; forgotten (another idea's chat), at its end again", () => {
    const p = new Positions();
    expect(p.land("Chat", S0 + 50, S0, 1500, 600, true)).toBe(S0 + 900);
    p.save("Chat", 40);
    expect(p.land("Chat", S0 + 50, S0, 1500, 600, true)).toBe(S0 + 40);
    p.forget("Chat");
    expect(p.land("Chat", S0 + 50, S0, 1500, 600, true)).toBe(S0 + 900);
    expect(p.land("Ideas", S0 + 50, S0, 1500, 600)).toBe(S0);
  });
  it("the hook: one per view, Chat at its end", () => {
    const src = (f: string) => fs.readFileSync(new URL(`../board/src/ly1/${f}`, import.meta.url), "utf8");
    const shape = src("shape/Shape.tsx");
    expect(shape).toContain("useColumnScroll(ideaAt, narrow && shown === 'idea', { end: [CHAT] })");
    expect(shape).toContain("useColumnScroll(projectAt, narrow && shown === 'project', {})");
    expect(src("Board.tsx")).not.toContain("useColumnScroll(");
  });
});
