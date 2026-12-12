// T621: the + (the board's fab) hides while a project switch has no board under it: the wipe-out, the loader, and a
// wipe-in turned back (retreat); it shows at idle, as the new board wipes in, and as a refused switch wipes back.
// (220: levain's duration.contentIn; the root can't import @levain/tokens, board/ holds it.)
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { fabShown, fabStyle, WIPE_MS, type Phase } from "../board/src/ly1/ProjectWipe";

const src = (f: string) => fs.readFileSync(new URL(`../board/src/${f}`, import.meta.url), "utf8");
const ALL: Phase[] = ["idle", "out", "back", "loader", "in", "retreat"];

describe("the + through a switch (T621)", () => {
  it("shows only over a board: idle, in, back", () => {
    expect(ALL.filter(fabShown)).toEqual(["idle", "back", "in"]);
    expect(ALL.filter(p => !fabShown(p))).toEqual(["out", "loader", "retreat"]);
  });

  it("hidden: transparent, not pressable, fading out with levain's contentOut", () => {
    for (const p of ["out", "loader", "retreat"] as const) {
      const s = fabStyle(p, false);
      expect(s).toMatchObject({ opacity: 0, pointerEvents: "none", transition: "opacity var(--duration-content-out) var(--ease-out)" });
    }
  });

  it("shown: fades in with contentIn; on a wipe-in, held so it lands as the edge reaches its corner", () => {
    expect(fabStyle("in", false)).toMatchObject({ opacity: 1, transition: `opacity var(--duration-content-in) var(--ease-out) ${WIPE_MS - 220}ms` });
    expect(fabStyle("back", false)).toMatchObject({ opacity: 1, transition: "opacity var(--duration-content-in) var(--ease-out)" });
    for (const p of ["idle", "in", "back"] as const) expect(fabStyle(p, false).pointerEvents).toBeUndefined();
  });

  it("mid switch it's lifted over the wiped area (z 1); at idle it adds no stacking of its own", () => {
    for (const p of ALL.filter(p => p !== "idle")) expect(fabStyle(p, false)).toMatchObject({ position: "relative", zIndex: 40 });
    expect(fabStyle("idle", false).position).toBeUndefined();
    expect(fabStyle("idle", false).zIndex).toBeUndefined();
  });

  it("Reduce Motion: hides and shows at once", () => {
    for (const p of ALL) expect(fabStyle(p, true).transition).toBe("none");
    expect(fabStyle("loader", true).opacity).toBe(0);
    expect(fabStyle("in", true).opacity).toBe(1);
  });

  it("the board wraps the + in it, from the project wipe's phase, inert while hidden", () => {
    const b = src("ly1/Board.tsx");
    expect(b).toMatch(/data-fab-wrap=\{fabShown\(wipe\.phase\)[^}]*\} style=\{fabStyle\(wipe\.phase, !!reduce\)\} inert=\{!fabShown\(wipe\.phase\) \|\| undefined\}/);
    const wrap = b.indexOf("data-fab-wrap"), menu = b.indexOf("<AddMenu ");
    expect(wrap).toBeGreaterThan(0);
    expect(menu).toBeGreaterThan(wrap);
  });
});
