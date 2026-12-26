// @vitest-environment jsdom
// T634, the desktop: Project is the kanban alone (no Features list beside it); the Features | Project switch is the
// phone's, in a row under the header (Metrics stays in the bar); the Features list's width is the designer's: its right
// edge dragged or keyed, held between 220 px and 30% of the window (it opens at 300, T644) (never over 420), kept in this browser.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { IDEAS_MAX, IDEAS_MIN, IDEAS_W, IDEAS_W_KEY, IdeasEdge, clampIdeas, ideasKey, ideasMax, ideasTrack, storeIdeasW, storedIdeasW } from "../board/src/ly1/shape/ideaColumns";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
const desk = shape.slice(shape.indexOf("<main ref={grid} hidden"), shape.indexOf("</main>", shape.indexOf("<main ref={grid} hidden")));
const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/shell.css"), "utf8");

let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("Project on the desktop", () => {
  it("is the kanban at the full width: the Features list is in Features view's grid alone", () => {
    const project = desk.slice(desk.indexOf("{shown === 'project' ? ("), desk.indexOf(") : (", desk.indexOf("{shown === 'project' ? (")));
    expect(project).toContain("{kanban.map(column)}");
    expect(project).toContain("gridTemplateColumns: 'repeat(4, minmax(0, 1fr))'");
    expect(project).not.toMatch(/ideas/i);
    expect(desk.match(/data-pane="ideas"/g)).toHaveLength(1);
    // the list wipes with the panes (it isn't in both views any more): the one wipe holds the whole grid
    expect(desk.indexOf("<ProjectWipe")).toBeLessThan(desk.indexOf('data-pane="ideas"'));
  });
});

describe("the switch under the header", () => {
  it("the desktop draws the phone's switch in a row after the header; Metrics has none (T653)", () => {
    expect(shape).toMatch(/<div ref=\{hiding\}>\{hidden\}<\/div>\s*\{!narrow && viewSwitch\}/);
    expect(shape).toMatch(/shown === 'metrics' \? \(\s*<main /);
    // T838: levain's compact Tabs on both; the phone's row is 44 px (52 before), and so is each tab's hit area
    expect(shape.match(/<Tabs label="View" size="compact"/g)).toHaveLength(1);
    expect(shape).not.toContain("SegmentedControl");
    expect(css).toMatch(/--rm-switch: 44px;/);
    expect(css).toMatch(/\.rm-switch \[role='tab'\]::after \{[^}]*inset: -10px 0;/);
  });
  it("the bar has no Ideas or Build and Deploy tab: Product, Knowledge and Metrics (T871, t653-board-tab.test.ts)", () => {
    expect(shape).not.toMatch(/role="tablist"|role="tab"/);
    const bar = shape.slice(shape.lastIndexOf("<header ref={bar}"), shape.indexOf("</header>", shape.lastIndexOf("<header ref={bar}")));
    expect(bar).toContain("<BarTabs view={view} last={last} setView={setView} />");
  });
});

describe("the Features list's width", () => {
  it("is held between 220 px and 30% of the window, never over 420", () => {
    expect(IDEAS_MIN).toBe(220);
    expect(ideasMax(1440)).toBe(420);
    expect(ideasMax(1280)).toBe(384); // Chat keeps about 380 (376 at the most, read in t634-capture)
    expect(ideasMax(800)).toBe(240);
    expect(ideasMax(600)).toBe(IDEAS_MIN);
    expect(clampIdeas(100, 1440)).toBe(220);
    expect(clampIdeas(300.4, 1440)).toBe(300);
    expect(clampIdeas(900, 1440)).toBe(420);
    expect(clampIdeas(900, 1280)).toBe(384);
    // the grid's track: the same clamp in CSS, so a window made narrower clamps without a render
    expect(ideasTrack(360)).toBe(`clamp(220px, 360px, min(${IDEAS_MAX}px, 30vw))`);
  });
  it("is kept in this browser; the default isn't written; a bad or missing value is the default", () => {
    expect(storedIdeasW()).toBe(IDEAS_W);
    storeIdeasW(320);
    expect(localStorage.getItem(IDEAS_W_KEY)).toBe("320");
    expect(storedIdeasW()).toBe(320);
    storeIdeasW(IDEAS_W);
    expect(localStorage.getItem(IDEAS_W_KEY)).toBeNull();
    for (const v of ["wide", "-5", "100"]) { localStorage.setItem(IDEAS_W_KEY, v); expect(storedIdeasW()).toBe(IDEAS_W); }
    localStorage.setItem(IDEAS_W_KEY, "9000");
    expect(storedIdeasW()).toBe(IDEAS_MAX);
  });
  it("storage out of reach: the default, and nothing thrown", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(storedIdeasW()).toBe(IDEAS_W);
    expect(() => storeIdeasW(320)).not.toThrow();
  });
  it("the keys: arrows by 16, Home the least, End the most; others aren't taken", () => {
    expect(ideasKey("ArrowRight", 220, 1440)).toBe(236);
    expect(ideasKey("ArrowLeft", 300, 1440)).toBe(284);
    expect(ideasKey("ArrowLeft", 220, 1440)).toBe(220);
    expect(ideasKey("ArrowRight", 380, 1280)).toBe(384);
    expect(ideasKey("Home", 400, 1440)).toBe(220);
    expect(ideasKey("End", 220, 1440)).toBe(420);
    expect(ideasKey("Enter", 300, 1440)).toBeUndefined();
  });
});

describe("the edge", () => {
  const draw = async (width: number, onWidth: (w: number, keep?: boolean) => void) => {
    await act(async () => root.render(createElement(IdeasEdge, { width, onWidth })));
    return host.querySelector("[data-ideas-edge]") as HTMLElement;
  };
  it("a focusable vertical separator, named, with its value and range", async () => {
    window.innerWidth = 1440;
    const e = await draw(300, () => {});
    expect(e.getAttribute("role")).toBe("separator");
    expect(e.getAttribute("aria-orientation")).toBe("vertical");
    expect(e.getAttribute("aria-label")).toBe("Ideas width");
    expect(e.tabIndex).toBe(0);
    expect([e.getAttribute("aria-valuenow"), e.getAttribute("aria-valuemin"), e.getAttribute("aria-valuemax")]).toEqual(["300", "220", "420"]);
  });
  it("an arrow key moves it and keeps the width", async () => {
    window.innerWidth = 1440;
    const got: [number, boolean | undefined][] = [];
    const e = await draw(300, (w, keep) => got.push([w, keep]));
    await act(async () => { e.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    await act(async () => { e.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    expect(got).toEqual([[316, true]]);
  });
  it("a drag follows the pointer, clamped, and keeps the width at its end", async () => {
    window.innerWidth = 1440;
    const got: [number, boolean | undefined][] = [];
    const e = await draw(300, (w, keep) => got.push([w, keep]));
    e.setPointerCapture = () => {};
    const ptr = (type: string, x: number) => { const ev = new MouseEvent(type, { clientX: x, button: 0, bubbles: true }); Object.defineProperty(ev, "pointerId", { value: 1 }); e.dispatchEvent(ev); };
    await act(async () => ptr("pointerdown", 500));
    expect(e.hasAttribute("data-dragging")).toBe(true);
    await act(async () => ptr("pointermove", 560));
    await act(async () => ptr("pointermove", 900));
    await act(async () => ptr("pointerup", 540));
    expect(got).toEqual([[360, undefined], [420, undefined], [340, true]]);
    expect(e.hasAttribute("data-dragging")).toBe(false);
    // a move with no press does nothing
    await act(async () => ptr("pointermove", 700));
    expect(got).toHaveLength(3);
  });
  it("a press focuses the edge, so the arrow keys work right after a click", async () => {
    window.innerWidth = 1440;
    const e = await draw(300, () => {});
    e.setPointerCapture = () => {};
    const ev = new MouseEvent("pointerdown", { clientX: 500, button: 0, bubbles: true });
    Object.defineProperty(ev, "pointerId", { value: 1 });
    await act(async () => { e.dispatchEvent(ev); });
    expect(document.activeElement).toBe(e);
  });
  it("capture lost mid-drag ends it at its last width; later moves do nothing", async () => {
    window.innerWidth = 1440;
    const got: [number, boolean | undefined][] = [];
    const e = await draw(300, (w, keep) => got.push([w, keep]));
    e.setPointerCapture = () => {};
    const ptr = (type: string, x: number) => { const ev = new MouseEvent(type, { clientX: x, button: 0, bubbles: true }); Object.defineProperty(ev, "pointerId", { value: 1 }); e.dispatchEvent(ev); };
    await act(async () => ptr("pointerdown", 500));
    await act(async () => ptr("pointermove", 540));
    await act(async () => ptr("lostpointercapture", 0));
    await act(async () => ptr("pointermove", 700));
    expect(got).toEqual([[340, undefined], [340, true]]);
    expect(e.hasAttribute("data-dragging")).toBe(false);
  });
  it("its strip sits in the grid's gap, the resize cursor, its line on hover, focus and drag", () => {
    expect(css).toMatch(/\.rmb \.rm-ideas-edge \{[^}]*right: calc\(-0\.5 \* var\(--spacing-sm\) - 6px\);[^}]*cursor: col-resize;[^}]*touch-action: none;/);
    expect(css).toMatch(/\.rmb \.rm-ideas-edge:focus-visible::after \{ background: var\(--color-border-focus\); \}/);
    expect(css).toMatch(/\.rmb \.rm-ideas-edge\[data-dragging\]::after/);
  });
});
