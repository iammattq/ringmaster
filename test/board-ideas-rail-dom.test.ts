// @vitest-environment jsdom
// T285: the closed Ideas strip's Questions button, in a DOM, driven by React itself (react-dom/client and act): it opens
// the rail as the expand button does, then, once the tracks have shifted (levain's shift, 260 ms), brings Questions' head
// into view (scrolled to the top of the window, under the bar) with focus on its chevron; the expand button still lands
// on the fold button, with no scroll. Under reduced motion, nothing to wait for and no smooth scroll.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdeasRail, showQuestions } from "../board/src/ly1/columns";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const columnsSrc = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/columns.tsx"), "utf8");

let host: HTMLDivElement, root: Root;
const scrolled: ScrollIntoViewOptions[] = [];

// the open column's body stands in for Ideas' own: a Questions head with its chevron, as Board draws it
// and Brainstorms' under it (T339)
const body = createElement("div", null,
  createElement("section", { "aria-label": "Questions" },
    createElement("header", { "data-questions-head": "" }, createElement("h2", null, "Questions"), createElement("button", { type: "button", "aria-label": "Collapse Questions" }))),
  createElement("section", { "aria-label": "Brainstorms" },
    createElement("header", { "data-brainstorms-head": "" }, createElement("h2", null, "Brainstorms"), createElement("button", { type: "button", "aria-label": "Collapse Brainstorms" }))),
  createElement("section", { "aria-label": "Studies" },
    createElement("header", { "data-studies-head": "" }, createElement("h2", null, "Studies"), createElement("button", { type: "button", "aria-label": "Collapse Studies" }))));
let brainstorms = 2, studies = 3;
function Rail() {
  const [open, setOpen] = useState(false);
  return createElement(IdeasRail, { spec: { title: "Ideas", glyph: "todo", count: 2 }, body, open, onToggle: () => setOpen(o => !o), questions: { count: 1, late: 1 }, brainstorms, studies });
}

beforeEach(async () => {
  scrolled.length = 0;
  brainstorms = 2; studies = 3;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  Element.prototype.scrollIntoView = function (o?: boolean | ScrollIntoViewOptions) { scrolled.push(o as ScrollIntoViewOptions); };
  vi.useFakeTimers();
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(Rail)); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

const press = async (sel: string) => { await act(async () => { host.querySelector<HTMLButtonElement>(sel)!.click(); }); };
const later = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };
const rail = () => host.querySelector<HTMLElement>("#ideas-rail")!.dataset.ideasRail;

describe("the closed strip's Questions button (T285)", () => {
  it("opens the rail, then brings Questions' head into view once the tracks have shifted, focus on its chevron", async () => {
    expect(rail()).toBe("closed");
    await press("[data-rail-questions]");
    expect(rail()).toBe("open");
    await later(200);
    expect(scrolled).toEqual([]);
    await later(100);
    expect(scrolled).toEqual([{ block: "start", behavior: "smooth" }]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Collapse Questions");
  });
  it("the expand button opens it as before: focus on the fold button, nothing scrolled", async () => {
    await press('[aria-label^="Open Ideas"]');
    expect(rail()).toBe("open");
    await later(1000);
    expect(scrolled).toEqual([]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Fold Ideas");
  });
  it("folded again from there, focus returns to the expand button", async () => {
    await press("[data-rail-questions]");
    await later(300);
    await press('[aria-label="Fold Ideas"]');
    expect(rail()).toBe("closed");
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Open Ideas/);
  });
});

describe("the closed strip's Brainstorms button (T339)", () => {
  it("under Questions', with the count; it opens the rail and brings Brainstorms' head into view, focus on its chevron", async () => {
    const b = host.querySelector<HTMLElement>("[data-rail-brainstorms]")!;
    expect(b.getAttribute("aria-label")).toBe("Open Brainstorms, 2 brainstorms");
    expect(b.previousElementSibling?.hasAttribute("data-rail-questions")).toBe(true);
    await press("[data-rail-brainstorms]");
    expect(rail()).toBe("open");
    await later(300);
    expect(scrolled).toEqual([{ block: "start", behavior: "smooth" }]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Collapse Brainstorms");
  });
  it("no button while there are no brainstorms", async () => {
    brainstorms = 0;
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(createElement(Rail)); });
    expect(host.querySelector("[data-rail-brainstorms]")).toBeNull();
    expect(host.querySelector("[data-rail-questions]")).not.toBeNull();
  });
});

describe("the closed strip's Studies button (T399)", () => {
  it("under Brainstorms', with the count; it opens the rail and brings Studies' head into view, focus on its chevron", async () => {
    const b = host.querySelector<HTMLElement>("[data-rail-studies]")!;
    expect(b.getAttribute("aria-label")).toBe("Open Studies, 3 studies");
    expect(b.previousElementSibling?.hasAttribute("data-rail-brainstorms")).toBe(true);
    await press("[data-rail-studies]");
    expect(rail()).toBe("open");
    await later(300);
    expect(scrolled).toEqual([{ block: "start", behavior: "smooth" }]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Collapse Studies");
  });
  it("no button while there are no studies; one says study", async () => {
    studies = 0;
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(createElement(Rail)); });
    expect(host.querySelector("[data-rail-studies]")).toBeNull();
    studies = 1;
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(createElement(Rail)); });
    expect(host.querySelector("[data-rail-studies]")!.getAttribute("aria-label")).toBe("Open Studies, 1 study");
  });
});

// framer-motion reads reduced motion once per load, so its path is held here through showQuestions itself: the rail
// calls it with smooth off and no wait (its source, below)
describe("showQuestions", () => {
  it("under reduced motion, scrolls without the smooth scroll; with no Questions head, does nothing", () => {
    const page = document.createElement("div");
    page.innerHTML = '<header data-questions-head><button aria-label="Collapse Questions"></button></header>';
    showQuestions(page, false);
    expect(scrolled).toEqual([{ block: "start", behavior: "auto" }]);
    showQuestions(document.createElement("div"), true);
    expect(scrolled).toHaveLength(1);
  });
  it("the rail waits for the shift only with motion on", () => {
    expect(columnsSrc).toContain("setTimeout(() => showQuestions(document, !reduce, from), reduce ? 0 : motionFor('shift', false).duration * 1000)");
  });
});
