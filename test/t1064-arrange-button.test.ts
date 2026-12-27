// @vitest-environment jsdom
// T1064: Arrange is an icon at the right end of the row with Build and Deploy's tabs, not a word in the map's corner. Drawn
// here on the whole board, from the ideas sample. Dragging, refusals and Reset themselves are t846's.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

type S = Record<string, any>;
const noop = () => {};
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q);
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

let close = async () => {};
afterEach(async () => { await close(); close = async () => {}; vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, "", "/"); });

async function board({ phone = false, tab = "project", change = noop as (s: S) => void } = {}) {
  (globalThis as S).IS_REACT_ACT_ENVIRONMENT = true;
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  vi.stubGlobal("ResizeObserver", Observer); vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") || (phone && q.includes("max-width")), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  window.scrollTo = noop as never;
  Element.prototype.scrollIntoView = noop;
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, d: 1, e: 0, f: 0 }) });
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  localStorage.clear();
  history.replaceState(null, "", "/?tab=" + tab);
  const { Ly1Board } = await import("../board/src/ly1/Board") as unknown as { Ly1Board: (p: object) => never };
  const state: S = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
  change(state);
  const api = new Proxy({ switching: null } as S, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(Ly1Board, { board: api, state, live: null, dark: false, onTheme: noop, updated: false })));
}
const button = () => $<HTMLButtonElement>('button[aria-label="Arrange"]');
const on = () => [button()!.getAttribute("aria-pressed"), !!$(".flow-map[data-arranging]"), !!$(".flow-arrange")];

describe("the Arrange button", () => {
  it("is an icon with a name, at the end of the tabs' row; the map's corner has nothing until it's on", async () => {
    await board();
    const row = $("[data-view-switch]")!, b = button()!;
    expect(document.querySelectorAll('[aria-label="Arrange"]').length).toBe(1);
    expect([b.textContent, !!b.querySelector("svg"), row.lastElementChild!.contains(b)]).toEqual(["", true, true]);
    expect(row.querySelector('[role="tablist"]')!.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(on()).toEqual(["false", false, false]);
  });

  it("a press closes open details and starts arranging, with the hint and Reset over the map; another press ends it", async () => {
    await board();
    await click($('[data-station="1"]')!);
    expect($(".flow-panel")).not.toBeNull();
    await click(button()!);
    expect($(".flow-panel")).toBeNull();
    expect(on()).toEqual(["true", true, true]);
    expect($(".flow-map .flow-arrange [role=status]")!.textContent).toBe("Drag a station to move it");
    expect($(".flow-map .flow-arrange button")!.textContent).toBe("Reset");
    await click(button()!);
    expect(on()).toEqual(["false", false, false]);
  });

  it("says its name when the keyboard comes to it, and one Escape from there ends arranging", async () => {
    await board();
    const matches = Element.prototype.matches; // jsdom has no :focus-visible of its own
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, q: string) { return q === ":focus-visible" ? this === document.activeElement : matches.call(this, q); });
    await act(async () => button()!.focus());
    expect($('[role="tooltip"]')!.textContent).toBe("Arrange");
    await click(button()!); // Enter
    expect(on()).toEqual(["true", true, true]);
    await press("Escape");
    expect(on()).toEqual(["false", false, false]);
    expect(document.activeElement).toBe(button());
  });

  it.each([
    ["the phone", { phone: true }],
    ["Ideas", { tab: "idea" }],
    ["a project with no task, so no map", { change: (s: S) => Object.assign(s, { next: [], inReview: [], doneGroups: [], completed: { ...s.completed, lines: [], releases: [] }, progress: { started: [], members: {}, stages: {} } }) }],
  ])("isn't there on %s", async (_, how) => {
    await board(how);
    await wait(50);
    expect($("[data-view-switch]")).not.toBeNull();
    expect(button()).toBeNull();
  });
});
