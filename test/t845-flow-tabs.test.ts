// @vitest-environment jsdom
// T845: Build and Deploy's Kanban | Flow, two compact icon tabs at the right end of the switch's row (Shape.tsx FlowTabs):
// which is selected, their names, the click, the keys, the tooltip. Sizes, 320 px and touch: board/e2e/t845.mjs, on the PC.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { FlowTabs } from "../board/src/ly1/shape/Shape";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
let host: HTMLDivElement, root: Root, toggles = 0;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); toggles = 0; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

function Pair() {
  const [flow, setFlow] = useState(false);
  return createElement(FlowTabs, { flow, onToggle: () => { toggles++; setFlow(!flow); } });
}
const draw = () => act(async () => root.render(createElement(Pair)));
const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const selected = () => tabs().filter(t => t.getAttribute("aria-selected") === "true").map(t => t.textContent);
const press = (name: string) => act(async () => tabs().find(t => t.textContent === name)!.click());

describe("Kanban | Flow", () => {
  it("two tabs, icons alone, each named; Kanban selected first", async () => {
    await draw();
    expect(host.querySelector('[role="tablist"]')!.getAttribute("aria-label")).toBe("Build and Deploy view");
    expect(tabs().map(t => t.textContent)).toEqual(["Kanban", "Flow"]);
    for (const t of tabs()) {
      expect(t.querySelector(".sr-only")!.textContent).toBe(t.textContent);
      expect(t.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    }
    expect(selected()).toEqual(["Kanban"]);
  });
  it("a click selects the other; a click on the selected one changes nothing", async () => {
    await draw();
    await press("Kanban");
    expect([selected(), toggles]).toEqual([["Kanban"], 0]);
    await press("Flow");
    expect([selected(), toggles]).toEqual([["Flow"], 1]);
    await press("Flow");
    expect([selected(), toggles]).toEqual([["Flow"], 1]);
    await press("Kanban");
    expect([selected(), toggles]).toEqual([["Kanban"], 2]);
  });
  it("the arrow keys switch and carry the focus; only the selected tab is in the Tab order", async () => {
    await draw();
    const key = (k: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    tabs()[0]!.focus();
    await key("ArrowRight");
    expect(selected()).toEqual(["Flow"]);
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs().map(t => t.tabIndex)).toEqual([-1, 0]);
    await key("ArrowLeft");
    expect(selected()).toEqual(["Kanban"]);
    expect(document.activeElement).toBe(tabs()[0]);
  });
  it("a mouse resting on a tab shows its name", async () => {
    vi.useFakeTimers();
    await draw();
    const over = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(over, "pointerType", { value: "mouse" });
    await act(async () => { tabs()[1]!.querySelector(".rm-flow-tab")!.dispatchEvent(over); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(350); });
    expect(document.querySelector('[role="tooltip"]')!.textContent).toBe("Flow");
  });
  it("Shape draws it on Build and Deploy alone, after the views' switch", () => {
    expect(shape).toMatch(/<Tabs label="View"[\s\S]{0,300}?\{shown === 'project' && tasks && <FlowTabs flow=\{mapping\} onToggle=\{toggleFlow\} \/>\}/);
  });
});
