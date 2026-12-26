// @vitest-environment jsdom
// T1063: on a computer's Ideas and Knowledge the panes run down to the page's own small margin, and For you, the approvals
// and the + float over them. The room for the three is the panes' own: at the end of each scroll, and beside the chat's foot.
// Here: which parts of a drawn page float.css reaches, and that it reaches nothing of a phone's or of Build and Deploy's.
// Where they stand on a real page, to the pixel, is board/e2e/t1063.mjs's.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const read = (f: string) => readFileSync(import.meta.dirname + "/../board/" + f, "utf8");
const fixture = JSON.parse(read("e2e/fixture/state.json"));
const css = read("src/ly1/shape/float.css").replace(/\/\*[\s\S]*?\*\//g, "");
/** Each rule: what it reaches, and what it says. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), says: m[2].trim() }));
const AT = "2026-12-24T10:00:00.000Z";
let root: Root;
let Board: typeof import("../board/src/ly1/Board").Ly1Board;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async (url: string) => (String(url).includes("knowledge-docs")
      ? new Response(JSON.stringify({ ok: true, documents: [{ slug: "sound", subject: "Sound", intro: "How it sounds.", rules: [{ name: "one-hum", text: "A lit wire hums.", from: [], in: [], section: "Wires" }], sections: [], open: [], sources: [] }] }), { status: 200 })
      : new Response("{}", { status: 500 })) });
  Object.assign(window, { scrollTo: noop });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map measures by them
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

const idea = (id: string) => ({ id, title: `Idea ${id}`, state: "active", from: "brainstorm", at: AT, cards: [], messages: 0, track: {}, events: [] });
const draw = async (search: string, narrow = false) => {
  localStorage.clear();
  document.body.className = "rmb"; // as index.html has it
  window.matchMedia = ((q: string) => ({ matches: narrow && /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  history.replaceState(null, "", "/" + search);
  const state = { ...structuredClone(fixture), ideas: [idea("Q1")], questions: [], feedback: { held: 0, new: 0 }, queue: { updated: AT, run: [], look: [], decide: [{ id: "D-T7", at: AT, q: "Which wire goes first?", options: ["Red", "Blue"], rec: "Red" }] } };
  const board = { switching: null, connected: true, view: vi.fn(), act: vi.fn(async () => true), tell: vi.fn(async () => ({ ok: true })), fresh: vi.fn(async () => null), dismissLost: vi.fn() };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Board, { state, board: board as never, live: null, dark: false, onTheme: () => {}, updated: false })));
};
/** What float.css reaches on the page as it's drawn. */
const reached = () => rules.filter(r => document.querySelector(r.sel)).map(r => r.sel);
const reaches = (sel: string, says: RegExp) => rules.some(r => says.test(r.says) && [...document.querySelectorAll(r.sel)].some(e => e.matches(sel)));

describe("the buttons float over a computer's panes", () => {
  it("Ideas: the page keeps its margin alone, the list room at its end, the chat's foot room at its side", async () => {
    await draw("?tab=idea&idea=Q1");
    expect(reaches("main[data-shell=idea]", /(^|;)\s*padding-bottom:/)).toBe(true);
    expect(reaches(".rm-ideas-groups", /padding-bottom:/)).toBe(true);
    expect(reaches("[data-chat-foot]", /padding-right:/)).toBe(true);
    // the foot's room isn't asked of whether an approval waits: it is there always, so the box never changes width
    expect(css).not.toContain(".tray-fab");
  });
  it("Ideas with This idea open: its own scroll has the room", async () => {
    await draw("?tab=idea&idea=Q1");
    await act(async () => document.querySelector<HTMLElement>("[data-this-idea]")!.click());
    expect(reaches("[data-side-panel-body]", /padding-bottom:/)).toBe(true);
  });
  it("Knowledge: the page keeps its margin alone, the list room at its end", async () => {
    await draw("?tab=knowledge");
    await vi.waitFor(() => expect(document.querySelector(".rm-docs")).toBeTruthy());
    expect(reaches("main[data-shell=knowledge]", /(^|;)\s*padding-bottom:/)).toBe(true);
    expect(reaches(".rm-docs-list", /padding-bottom:/)).toBe(true);
  });
  it("Metrics, with no +: the approvals' place beside one, and the page scrolls clear", async () => {
    await draw("?tab=metrics");
    expect(reaches("body", /--tray-fab-right: calc\(1\.5rem \+ var\(--rm-round\) \+ 12px/)).toBe(true);
    expect(reaches("main", /padding-bottom:/)).toBe(true);
    expect(reached()).toHaveLength(2);
  });
  it.each([["Build and Deploy", "?tab=project", false], ["In-market", "?tab=market", false],
    ["a phone's Metrics", "?tab=metrics", true], ["a phone's Ideas", "?tab=idea&idea=Q1", true], ["a phone's Knowledge", "?tab=knowledge", true], ["a phone's Build and Deploy", "?tab=project", true]])("%s is as it was", async (_, at, narrow) => {
    await draw(at, narrow);
    expect(document.querySelector("[data-shape]")).toBeTruthy();
    expect(reached()).toEqual([]);
  });
  it("moves none of the three itself", () => {
    expect(css).not.toMatch(/\.fy-|\[data-fab|\.tray-fab/);
  });
});
