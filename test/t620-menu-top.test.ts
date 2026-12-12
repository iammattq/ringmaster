// T620: the phone menu's top row (the X, its short divider, the logo with the word) stays put as the menu opens and
// closes: it's drawn above the panel at the menu button's spot and only fades, in on contentOut (90 ms, with the panel's
// own opacity, so it's whole as the panel's ground covers the header's picker) and out on contentOut while the panel
// slides up under it. The panel's drop and the Projects-to-Version cascade are unchanged; under Reduce Motion the row
// fades with the panel, as it did inside it.
import { duration, recipe } from "../board/node_modules/@levain/tokens";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { MenuTop, menuMotion, TOP_IN, TOP_OUT } from "../board/src/ly1/PhoneMenu";

const src = fs.readFileSync(new URL("../board/src/ly1/PhoneMenu.tsx", import.meta.url), "utf8");
const shape = src.slice(src.indexOf("export function PhoneMenu("), src.indexOf("export function followEdge("));
const top = shape.slice(shape.indexOf("<motion.div data-menu-top"), shape.indexOf("</motion.div>", shape.indexOf("<motion.div data-menu-top")));

describe("the menu's top row (T620)", () => {
  const m = menuMotion(false, 394), r = menuMotion(true, 394);
  it("fades in place on contentOut, 90 ms: opacity alone, no x or y", () => {
    expect(TOP_IN).toBe(recipe.contentOut);
    expect(duration.contentOut).toBe(90);
    expect(m.top).toEqual({ initial: { opacity: 0 }, animate: { opacity: 1, transition: recipe.contentOut }, exit: { opacity: 0, transition: recipe.contentOut } });
  });
  it("finishes with the panel's own opacity (the drop's opacity leg is the same contentOut)", () => {
    expect((m.drop.animate as any).transition.opacity).toBe(TOP_IN);
  });
  it("closing, it fades out quickly where it is (contentOut, no delay) and sets no start, so a close mid-open turns back", () => {
    expect(TOP_OUT).toBe(recipe.contentOut);
    expect(Object.keys(m.top.exit).sort()).toEqual(["opacity", "transition"]);
    expect((m.top.exit as any).transition.delay ?? 0).toBe(0);
  });
  it("Reduce Motion: it fades with the panel, as it did inside it; nothing moves", () => {
    expect(r.top).toEqual(r.drop);
    expect(r.top).toEqual({ initial: { opacity: 0 }, animate: { opacity: 1, transition: recipe.fadeIn }, exit: { opacity: 0, transition: recipe.contentOut } });
  });
  it("sits above the panel at the menu button's box, outside the drop: the drop and the swipe never move it", () => {
    expect(top).toMatch(/style=\{\{ left: x\.left, top: x\.top, height: x\.height \}\}/);
    expect(top).toMatch(/className="absolute z-10 /);
    expect(top).not.toMatch(/\by:|\bx:|drag=/);
    expect(shape.indexOf("<motion.div data-menu-top")).toBeGreaterThan(shape.lastIndexOf("data-menu-rows"));
  });
  it("a tap on it stays in the menu; a swipe from it (off the X) moves the panel, as from the rows", () => {
    expect(top).toMatch(/onClick=\{e => e\.stopPropagation\(\)\}/);
    expect(top).toMatch(/onPointerDown=\{e => \{ if \(!reduce && !\(e\.target as Element\)\.closest\?\.\(INTERACTIVE\)\) controls\.start\(e\); \}\}/);
  });
  it("holds the X, the short divider and the logo with the word, once", () => {
    const html = renderToStaticMarkup(createElement(MenuTop, { onClose: () => {} }));
    expect(html.match(/data-menu-close/g)).toHaveLength(1);
    expect(html).toMatch(/data-menu-close[\s\S]*?<span aria-hidden="true" class="mx-2xs h-5 w-px shrink-0[\s\S]*?class="[^"]*\blogo\b[\s\S]*?aria-label="Ringmaster"/);
  });
});
