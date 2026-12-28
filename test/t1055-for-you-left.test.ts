// @vitest-environment jsdom
// T1055: on a computer For you on Ideas is Build and Deploy's bar in its place, and the approvals button is beside the +:
// the chat says nothing about its place on a computer, and nothing in the styles moves either there. The phone's chat keeps
// its circle (t1045-for-you-stays.test.ts). Where they stand on a real page, to the pixel, is checked in a browser, on the PC.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const fixture = JSON.parse(readFileSync(import.meta.dirname + "/../board/e2e/fixture/state.json", "utf8"));
const AT = "2026-12-24T10:00:00.000Z";
let root: Root;
let Board: typeof import("../board/src/ly1/Board").Ly1Board;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map measures by them
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

const idea = (id: string) => ({ id, title: `Idea ${id}`, state: "active", from: "brainstorm", at: AT, cards: [], messages: 0, track: {}, events: [] });
const draw = async (search: string, narrow = false) => {
  localStorage.clear();
  window.matchMedia = ((q: string) => ({ matches: narrow && /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  history.replaceState(null, "", "/" + search);
  const state = { ...structuredClone(fixture), ideas: [idea("Q1")], questions: [], queue: { updated: AT, run: [], look: [], decide: [{ id: "D-T7", at: AT, q: "Which wire goes first?", options: ["Red", "Blue"], rec: "Red" }] } };
  const board: Record<string, unknown> = { switching: null, connected: true, view: vi.fn(), act: vi.fn(async () => true), tell: vi.fn(async () => ({ ok: true })), fresh: vi.fn(async () => null), dismissLost: vi.fn() };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  /** The same page, with more said by the connection. */
  const again = (more: object = {}, hidden?: Record<string, string>) => act(async () => root.render(createElement(Board, { state: { ...state, queue: { ...state.queue, hidden } }, board: { ...board, ...more } as never, live: null, dark: false, onTheme: () => {}, updated: false })));
  await again();
  return again;
};
/** What the page's root says of the chat: its marks and its lengths. */
const said = () => [...[...document.documentElement.attributes].map(a => a.name).filter(n => n.startsWith("data-chat")),
  ...Array.from(document.documentElement.style as ArrayLike<string>).filter(n => n.startsWith("--rm-chat"))];
const bars = () => document.querySelectorAll(".fy-bar").length;

describe("For you on a computer's Ideas", () => {
  it.each([["a picked idea's chat", "?tab=idea&idea=Q1"], ["a new chat", "?tab=idea"]])("beside %s it's the one bar, and the chat says nothing of its place", async (_, at) => {
    await draw(at);
    expect(document.querySelector("[data-chat-foot]")).toBeTruthy();
    expect(bars()).toBe(1);
    expect(said()).toEqual([]);
  });
  it("is the same button from Build and Deploy to Ideas and back, never drawn anew", async () => {
    await draw("?tab=project");
    const bar = document.querySelector(".fy-bar"), go = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>("[data-view-switch] [role=tab], [data-view-switch] button")].find(b => b.textContent === name)!.click(); });
    for (const [name, view] of [["Ideas", "idea"], ["Build and Deploy", "project"]]) {
      await go(name);
      await vi.waitFor(() => expect(document.querySelector<HTMLElement>("[data-shape]")!.dataset.view).toBe(view));
      expect(document.querySelector(".fy-bar")).toBe(bar);
      expect(said()).toEqual([]);
    }
  });
  // jsdom lays nothing out: the panes' top is set by hand, and the observer fires for what holds the line as a browser's does
  it.each<[string, string, object, Record<string, string>?]>([
    ["the network's lost line", "[data-lost]", { lost: "Your response didn't go through" }],
    ["the line of what the PM has hidden", "p.mx-lg.mt-sm", {}, { "L-T7": "its preview doesn't open" }],
  ])("the panes end where they did when %s comes over them, wraps, and goes", async (_, sel, more, hidden) => {
    const was = globalThis.ResizeObserver, watched = new Map<Element, () => void>();
    globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe(el: Element) { watched.set(el, this.cb); } unobserve() {} disconnect() {} } as never;
    try {
      const again = await draw("?tab=idea&idea=Q1"), main = document.querySelector<HTMLElement>("main[data-shell=idea]")!;
      const high = async (top: number, fire?: () => void) => {
        main.getBoundingClientRect = () => ({ top }) as DOMRect;
        await act(async () => fire!());
        return parseFloat(main.style.getPropertyValue("--rm-pane-h"));
      };
      await again(more, hidden);
      const line = document.querySelector(sel)!, fire = [...watched].find(([el]) => el.contains(line))?.[1];
      expect(fire, "what holds the line is watched").toBeTruthy();
      const under = await high(160, fire);
      expect(await high(180, fire)).toBe(under - 20);
      await again();
      expect(document.querySelector(sel)).toBeNull();
      expect(await high(100, fire)).toBe(under + 60);
    } finally { globalThis.ResizeObserver = was; }
  });
  it("a phone's chat still says how high its box is, for the circle over it", async () => {
    await draw("?tab=idea&idea=Q1", true);
    expect(bars()).toBe(1);
    expect(said()).toContain("--rm-chat-height");
  });
});

describe("its styles", () => {
  const css = readFileSync("board/src/ly1/board.css", "utf8"), chat = readFileSync("board/src/ly1/shape/chat.css", "utf8");
  const rules = (css + chat).replace(/\/\*[\s\S]*?\*\//g, "");
  it("move For you and the approvals for a phone's chat alone", () => {
    const marks = new Set([...rules.matchAll(/data-chat-[a-z-]+/g)].map(m => m[0]).filter(m => /^data-chat-(in-view|moving|beside|tight)$/.test(m)));
    expect([...marks].sort()).toEqual(["data-chat-in-view", "data-chat-moving"]);
    expect(rules).not.toContain("--rm-chat-right");
  });
  it("keep no room in a computer's thread for a circle", () => {
    const stack = chat.split("\n").filter(l => l.includes("--rm-stack") && l.includes("{"));
    expect(stack.length).toBeGreaterThan(0);
    for (const line of stack) expect(line).toContain(".chat-pane[data-phone]");
  });
});
