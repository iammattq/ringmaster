// @vitest-environment jsdom
// T648: the Features list is an accordion (IdeasList.tsx Section, useOpenSection; shell.css): Active open as the page
// loads whatever was kept before, one section open at a time, an empty one never opens, and on the desktop the open
// one fills the list's height (the panes' --rm-pane-h) with its rows scrolling in its body.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const idea = (o: Record<string, unknown>) => ({ from: "brainstorm", state: "active", at: "2026-12-06T10:00:00.000Z", cards: [], messages: 2, track: {}, events: [], badge: "Talking", ...o });
const all = [
  idea({ id: "Q1", title: "One" }), idea({ id: "Q2", title: "Two" }),
  idea({ id: "Q3", title: "Three", state: "parked", reason: "later" }),
  idea({ id: "Q4", title: "Four", state: "done", release: "v0.1.0" }),
];
const value = (ideas = all) => ({ state: { ideas, questions: [] }, m: { pickUpIdea: () => Promise.resolve(true) }, idea: undefined, view: "idea", setView: () => {},
  pickIdea: () => {}, open: () => {}, fresh: false, newIdea: () => {} }) as unknown as ShapeValue;
const draw = (ideas = all) => act(async () => root.render(createElement(ShapeContext.Provider, { value: value(ideas) }, createElement(IdeasList))));
const click = (label: string) => act(async () => (host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click());
const section = (id: string) => host.querySelector(`[data-ideas="${id}"]`) as HTMLElement;
const isOpen = (id: string) => section(id).hasAttribute("data-open");
const rows = (id: string) => section(id).querySelectorAll("[data-id]").length;
/** the Collapse's exit runs on framer's clock: wait for a closing section's rows to go */
const gone = async (id: string) => { for (let i = 0; i < 40 && rows(id) > 0; i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const openOnes = () => ["active", "parked", "done"].filter(isOpen);

describe("the Features accordion", () => {
  it("Active is open on load, even when this browser kept it closed and Parked open", async () => {
    localStorage.setItem("ringmaster:collapsed:ideas-active", "1");
    localStorage.setItem("ringmaster:collapsed:ideas-parked", "0");
    localStorage.setItem("ringmaster:collapsed:ideas-done", "0");
    await draw();
    expect(openOnes()).toEqual(["active"]);
    expect(rows("active")).toBe(2);
    expect(rows("parked")).toBe(0);
    expect(rows("done")).toBe(0);
    expect(host.querySelector('button[aria-label="Collapse Active"]')?.getAttribute("aria-expanded")).toBe("true");
  });
  it("opening Parked closes Active", async () => {
    await draw();
    await click("Expand Parked");
    expect(openOnes()).toEqual(["parked"]);
    expect(rows("parked")).toBe(1);
    await gone("active");
    expect(rows("active")).toBe(0);
    expect(host.querySelector('button[aria-label="Expand Active"]')?.getAttribute("aria-expanded")).toBe("false");
  });
  it("opening Active closes Done", async () => {
    await draw();
    await click("Expand Done");
    expect(openOnes()).toEqual(["done"]);
    await click("Expand Active");
    expect(openOnes()).toEqual(["active"]);
    await gone("done");
    expect(rows("done")).toBe(0);
    expect(rows("active")).toBe(2);
  });
  it("the open one's chevron closes it: nothing open, never two", async () => {
    await draw();
    await click("Collapse Active");
    expect(openOnes()).toEqual([]);
  });
  it("an empty section (· 0) has no chevron and never opens", async () => {
    await draw([all[0], all[3]]);
    expect(section("parked").querySelector("h3")?.textContent).toBe("Parked · 0");
    expect(section("parked").querySelector(".rm-ideas-head button")).toBeNull();
    expect(isOpen("parked")).toBe(false);
    expect(openOnes()).toEqual(["active"]);
  });
  it("the open one emptied (its last Parked idea picked up): Active opens, with the picked idea in it", async () => {
    await draw();
    await click("Expand Parked");
    expect(openOnes()).toEqual(["parked"]);
    const picked = all.map(i => i.id === "Q3" ? { ...i, state: "active" } : i);
    await draw(picked);
    expect(section("parked").querySelector("h3")?.textContent).toBe("Parked · 0");
    expect(openOnes()).toEqual(["active"]);
    expect(section("active").querySelector('[data-id="Q3"]')).not.toBeNull();
    // Parked's rows coming back later don't reopen it
    await draw();
    expect(openOnes()).toEqual(["active"]);
  });
  it("Active emptied while open: the first section with rows opens (Parked), and on load too", async () => {
    await draw();
    await draw([all[2], all[3]]);
    expect(openOnes()).toEqual(["parked"]);
    expect(rows("parked")).toBe(1);
    await act(async () => root.unmount()); root = createRoot(host);
    await draw([all[3]]); // a fresh page with only Done: Done opens
    expect(openOnes()).toEqual(["done"]);
  });
  it("closed by its chevron, it stays closed as the counts change", async () => {
    await draw();
    await click("Collapse Active");
    await draw([...all, idea({ id: "Q5", title: "Five" })]);
    expect(openOnes()).toEqual([]);
  });
  it("the chevron by keyboard: a native button in the tab order, aria-expanded following each press", async () => {
    // jsdom doesn't turn Enter or Space into a click; the browser does for a native <button>, and t648-capture.mjs
    // presses both for real (Playwright, 1440)
    await draw();
    const chev = (name: string) => section(name).querySelector(".rm-ideas-head button") as HTMLButtonElement;
    for (const id of ["active", "parked", "done"]) {
      expect(chev(id).tagName).toBe("BUTTON");
      expect(chev(id).type).toBe("button");
      expect(chev(id).tabIndex).toBe(0);
      expect(chev(id).getAttribute("aria-controls")).toBe("ideas-" + id);
    }
    chev("parked").focus();
    expect(document.activeElement).toBe(chev("parked"));
    expect(chev("parked").getAttribute("aria-expanded")).toBe("false");
    await act(async () => chev("parked").click());
    expect(chev("parked").getAttribute("aria-expanded")).toBe("true");
    expect(chev("active").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(chev("parked")); // focus stays on the pressed chevron
    await act(async () => chev("parked").click());
    expect(chev("parked").getAttribute("aria-expanded")).toBe("false");
  });
  it("the open section's rows are in its scroll container", async () => {
    await draw();
    const body = section("active").querySelector(".rm-ideas-body") as HTMLElement;
    expect(body.getAttribute("data-ideas-scroll")).toBe("active");
    expect(body.querySelectorAll("[data-id]").length).toBe(2);
    expect(body.querySelector("#ideas-active ul.rm-ideas-rows")).not.toBeNull();
  });
});

describe("the desktop's fill (shell.css)", () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/shell.css"), "utf8");
  const rule = (sel: string) => css.match(new RegExp(sel.replace(/[.*[\]()'>:-]/g, m => "\\" + m) + " \\{([^}]*)\\}"))?.[1] ?? "";
  it("the list keeps the panes' height; the open section fills it and its body scrolls", () => {
    expect(rule(".rmb .rm-shell .rm-pane[data-pane='ideas'] > .column")).toMatch(/height: var\(--rm-pane-h\)/);
    expect(rule(".rmb .rm-shell .rm-ideas-section")).toMatch(/flex-basis: 0;.*min-height: var\(--rm-ideas-head\)/);
    expect(rule(".rmb .rm-shell .rm-ideas-body")).toMatch(/flex: 1 1 0; min-height: 0; overflow-y: auto/);
  });
  it("one rhythm and one edge, in the board's tokens: xs between heads, the head's label at the rows' xs", () => {
    expect(rule(".rmb .rm-ideas")).toMatch(/gap: var\(--spacing-xs\)/);
    expect(rule(".rmb .rm-ideas-head")).toMatch(/min-height: var\(--rm-ideas-head\); padding-left: var\(--spacing-xs\)/);
    expect(rule(".rmb .rm-idea")).toMatch(/padding: var\(--spacing-xs\)/);
  });
  it("the phone keeps the page's scroll: every fill rule is the desktop shell's", () => {
    for (const m of css.matchAll(/^([^{\n]*rm-ideas-(?:section|body)[^{]*)\{[^}]*(?:overflow-y|flex-basis)/gm)) expect(m[1]).toMatch(/\.rm-shell /);
  });
});
