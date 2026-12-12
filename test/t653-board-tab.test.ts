// @vitest-environment jsdom
// T653: a Board tab beside Metrics in the desktop bar (lit outside Metrics, back to the last of Features and Project),
// no Features | Project switch on Metrics (desktop and phone), and the phone menu's Board row (Shape.tsx BarTabs,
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

// the bar as Shape draws it: its view, the last board view, and a stand-in for the switch under Your work
let go: (v: ShapeView) => void = () => {};
function Bar({ start }: { start: ShapeView }) {
  const [view, setView] = useState<ShapeView>(start);
  const last = useLastBoardView(view);
  go = setView;
  return createElement("div", { "data-view": view }, createElement(BarTabs, { view, last, setView }));
}
const draw = (start: ShapeView) => act(async () => root.render(createElement(Bar, { start })));
const tab = (name: "board" | "metrics") => host.querySelector(`[data-${name}-tab]`) as HTMLButtonElement;
const lit = (b: HTMLButtonElement) => b.getAttribute("aria-current") === "page" && !!b.querySelector("span.absolute");
const view = () => host.querySelector("[data-view]")!.getAttribute("data-view");
const press = (b: HTMLButtonElement) => act(async () => b.click());

describe("the desktop bar", () => {
  it("Board then Metrics, side by side; Board lit outside Metrics, Metrics on it", async () => {
    await draw("project");
    expect([...host.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Board", "Metrics"]);
    expect(lit(tab("board"))).toBe(true);
    expect(lit(tab("metrics"))).toBe(false);
    await act(async () => go("idea"));
    expect(lit(tab("board"))).toBe(true);
    await press(tab("metrics"));
    expect(view()).toBe("metrics");
    expect(lit(tab("metrics"))).toBe(true);
    expect(lit(tab("board"))).toBe(false);
    expect(tab("board").getAttribute("aria-current")).toBeNull();
  });
  it("in today's tab look: the unlit one faint, the lit one the default text", async () => {
    await draw("metrics");
    expect(tab("board").className).toContain("text-[var(--color-text-faint)]");
    expect(tab("metrics").className).toContain("text-[var(--color-text-default)]");
    const base = (b: HTMLButtonElement) => b.className.replace(/text-\[var[^ ]*\]|hover:\S+/g, "").trim().split(/\s+/);
    expect(base(tab("board"))).toEqual(base(tab("metrics")));
  });
  it("Board from Metrics goes back to Features when Features was last", async () => {
    await draw("idea");
    await press(tab("metrics"));
    await press(tab("board"));
    expect(view()).toBe("idea");
  });
  it("Board from Metrics goes back to Project when Project was last", async () => {
    await draw("idea");
    await act(async () => go("project"));
    await press(tab("metrics"));
    await press(tab("board"));
    expect(view()).toBe("project");
  });
  it("opened on Metrics (?tab=metrics), Board goes to Project, the board's first view", async () => {
    await draw("metrics");
    await press(tab("board"));
    expect(view()).toBe("project");
  });
  it("Board while on the board stays where it is", async () => {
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

describe("no switch on Metrics", () => {
  it("the Metrics page is the page alone, desktop and phone; the switch is drawn only outside Metrics", () => {
    const branch = shape.slice(shape.indexOf("{shown === 'metrics' ? ("), shape.indexOf(") : (", shape.indexOf("{shown === 'metrics' ? (")));
    expect(branch).toMatch(/^\{shown === 'metrics' \? \(\s*<main [^\n]*\{metrics\}<\/div><\/main>\s*$/);
    expect(branch).not.toContain("viewSwitch");
    // outside Metrics it stays where it was: under Your work on the desktop, above the pills on the phone
    expect(shape).toMatch(/<\/WorkReveal>\s*\{!narrow && viewSwitch\}/);
    expect(shape).toMatch(/\{narrow \? \(\s*<>\s*\{viewSwitch\}/);
    expect(shape.match(/\{viewSwitch\}|\{!narrow && viewSwitch\}/g)).toHaveLength(2);
  });
});

describe("the phone menu's Board row", () => {
  const props = (over = {}) => ({ release: "v0.8.0", themeButton: null, onBoard: () => {}, onMetrics: () => {}, projects: [], current: "ringmaster",
    usage: null, bell: null, view: "main" as const, onView: () => {}, onPick: () => {}, ...over });
  const elements = (node: any): any[] => node == null || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
  it("sits right above Metrics, a row like it, named Board", () => {
    const html = renderToStaticMarkup(createElement(MenuRows, props()));
    const rows = [...html.matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1]);
    expect(rows.indexOf("board")).toBe(rows.indexOf("metrics") - 1);
    const board = html.match(/<button [^>]*data-menu-row="board"[^>]*>([\s\S]*?)<\/button>/)!;
    const metrics = html.match(/<button [^>]*data-menu-row="metrics"[^>]*>([\s\S]*?)<\/button>/)!;
    expect(board[1]).toBe("<span>Board</span>");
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
