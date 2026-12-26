// @vitest-environment jsdom
// T653: a Product tab (T871; Board before) beside Knowledge and Metrics in the desktop bar (lit on its own views, back to
// the last of them), no switch on Knowledge or Metrics (desktop and phone), and the phone menu's Product row (Shape.tsx BarTabs,
// useLastBoardView; PhoneMenu.tsx MenuRows).
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BarTabs, useLastBoardView } from "../board/src/ly1/shape/Shape";
import type { ShapeView } from "../board/src/ly1/shape/context";
import { MenuRows } from "../board/src/ly1/PhoneMenu";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

// the bar as Shape draws it: its view, the last board view, and a stand-in for the switch under the header
let go: (v: ShapeView) => void = () => {};
function Bar({ start }: { start: ShapeView }) {
  const [view, setView] = useState<ShapeView>(start);
  const last = useLastBoardView(view);
  go = setView;
  return createElement("div", { "data-view": view }, createElement(BarTabs, { view, last, setView }));
}
const draw = (start: ShapeView) => act(async () => root.render(createElement(Bar, { start })));
const tab = (name: "board" | "knowledge" | "metrics") => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[["board", "knowledge", "metrics"].indexOf(name)];
const lit = (b: HTMLButtonElement) => b.getAttribute("aria-selected") === "true";
const view = () => host.querySelector("[data-view]")!.getAttribute("data-view");
const press = (b: HTMLButtonElement) => act(async () => b.click());

describe("the desktop bar", () => {
  it("Product, Knowledge, Metrics, side by side; Product lit on its own views, the others on theirs", async () => {
    await draw("project");
    expect([...host.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Product", "Knowledge", "Metrics"]);
    expect(lit(tab("board"))).toBe(true);
    expect(lit(tab("metrics"))).toBe(false);
    await act(async () => go("idea"));
    expect(lit(tab("board"))).toBe(true);
    await press(tab("metrics"));
    expect(view()).toBe("metrics");
    expect(lit(tab("metrics"))).toBe(true);
    expect(lit(tab("board"))).toBe(false);
    await press(tab("knowledge"));
    expect(view()).toBe("knowledge");
    expect([lit(tab("board")), lit(tab("knowledge")), lit(tab("metrics"))]).toEqual([false, true, false]);
  });
  it("in levain's quiet tabs: no bar or fill, the lit one in the default text over its line, the others muted", async () => {
    await draw("metrics");
    expect(host.querySelector('[role="tablist"]')!.getAttribute("aria-label")).toBe("Views");
    expect(host.innerHTML).not.toContain("bg-[");
    expect(tab("metrics").className).toContain("border-b-[var(--color-text-default)]");
    for (const name of ["board", "knowledge"] as const) expect(tab(name).className).toContain("text-[var(--color-text-muted)]");
  });
  it("Product from Metrics, or from Knowledge after it, goes back to Ideas when Ideas was last", async () => {
    await draw("idea");
    await press(tab("metrics"));
    await press(tab("knowledge"));
    await press(tab("board"));
    expect(view()).toBe("idea");
  });
  it("Product from Metrics goes back to Build and Deploy when that was last", async () => {
    await draw("idea");
    await act(async () => go("project"));
    await press(tab("metrics"));
    await press(tab("board"));
    expect(view()).toBe("project");
  });
  it("opened on Metrics or Knowledge (?tab=), Product goes to Build and Deploy, the board's first view", async () => {
    for (const whole of ["metrics", "knowledge"] as const) {
      await act(async () => root.unmount());
      root = createRoot(host);
      await draw(whole);
      await press(tab("board"));
      expect(view()).toBe("project");
    }
  });
  it("Product while on it stays where it is", async () => {
    await draw("idea");
    await press(tab("board"));
    expect(view()).toBe("idea");
  });
  it("Shape draws BarTabs in the bar, with the last board view", () => {
    const bar = shape.slice(shape.lastIndexOf("<header ref={bar}"), shape.indexOf("</header>", shape.lastIndexOf("<header ref={bar}")));
    expect(bar).toContain("<BarTabs view={view} last={last} setView={setView} />");
    expect(shape).toContain("const last = useLastBoardView(view);");
  });
});

describe("no switch on Knowledge or Metrics", () => {
  it("each is the page alone, desktop and phone; the switch is drawn only on Product's views", () => {
    const from = (t: string, end: string) => { const at = shape.indexOf(t); return shape.slice(at, shape.indexOf(end, at)); };
    const metrics = from("{shown === 'metrics' ? (", ") : shown === 'knowledge' ? (");
    expect(metrics).toMatch(/^\{shown === 'metrics' \? \(\s*<main [^\n]*\{metrics\}<\/div><\/main>\s*$/);
    const knowledge = from(") : shown === 'knowledge' ? (", ") : (");
    expect(knowledge).toContain("<main ");
    for (const branch of [metrics, knowledge]) expect(branch).not.toContain("viewSwitch");
    // on them it stays where it was: under the header on the desktop, above the pills on the phone
    expect(shape).toMatch(/<div ref=\{hiding\}>\{hidden\}<\/div>\s*\{!narrow && viewSwitch\}/);
    expect(shape).toMatch(/\{narrow \? \(\s*<>\s*\{viewSwitch\}/);
    expect(shape.match(/\{viewSwitch\}|\{!narrow && viewSwitch\}/g)).toHaveLength(2);
  });
});

describe("the phone menu's Product row", () => {
  const props = (over = {}) => ({ release: "v0.8.0", themeButton: null, onBoard: () => {}, onKnowledge: () => {}, onMetrics: () => {}, projects: [], current: "ringmaster",
    usage: null, bell: null, view: "main" as const, onView: () => {}, onPick: () => {}, ...over });
  const elements = (node: any): any[] => node == null || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
  it("sits above Knowledge and Metrics, a row like them, named Product", () => {
    const html = renderToStaticMarkup(createElement(MenuRows, props()));
    const rows = [...html.matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1]);
    expect(rows.slice(rows.indexOf("board"), rows.indexOf("metrics") + 1)).toEqual(["board", "knowledge", "metrics"]);
    const board = html.match(/<button [^>]*data-menu-row="board"[^>]*>([\s\S]*?)<\/button>/)!;
    const metrics = html.match(/<button [^>]*data-menu-row="metrics"[^>]*>([\s\S]*?)<\/button>/)!;
    expect(board[1]).toBe("<span>Product</span>");
    expect(board[0].match(/class="([^"]*)"/)![1]).toBe(metrics[0].match(/class="([^"]*)"/)![1]);
  });
  it("pressing it calls onBoard, not onMetrics", () => {
    const got: string[] = [];
    const tree = MenuRows(props({ onBoard: () => got.push("board"), onMetrics: () => got.push("metrics") }));
    elements(tree).find(e => e.props?.["data-menu-row"] === "board").props.onClick();
    expect(got).toEqual(["board"]);
  });
  it("Shape: the row goes back to the last board view and closes the menu", () => {
    expect(shape).toMatch(/onBoard=\{\(\) => \{ setView\(last\); setMenu\(false\); \}\}/);
  });
});
