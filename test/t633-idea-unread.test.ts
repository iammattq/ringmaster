// @vitest-environment jsdom
// T633: an idea's chat with an unread answer. The Ideas row shows Your work's unread dot (ideas.mjs `unread`, tested in
// board-ideas.test.ts); the chat on screen marks its answer read (questionRead, which reads a brainstorm since T633),
// and the dot goes at once.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeasList, unreadOf } from "../board/src/ly1/shape/IdeasList";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { firstIdea, isPicked } from "../board/src/ly1/shape/Shape";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const AT = "2026-12-06T10:00:00.000Z";
const idea = (o: Record<string, unknown>) => ({ from: "brainstorm", state: "active", at: AT, badge: "Talking", cards: [], messages: 2, track: {}, events: [], ...o });
const question = (id: string, o: Record<string, unknown> = {}) => ({ id, at: AT, text: `Idea ${id}`, brainstorm: true, answer: { at: AT, text: "an answer" }, ...o });
const stateOf = (read?: string) => ({
  ideas: [idea({ id: "Q1", title: "Idea Q1", ...(read ? {} : { unread: true }) }), idea({ id: "Q2", title: "Idea Q2" }), idea({ id: "Q3", title: "Idea Q3", state: "parked", reason: "later" })],
  questions: [question("Q1", read ? { read } : {}), question("Q2", { read: AT }), question("Q3", { read: AT })],
  cardIdea: {}, next: [], progress: { stages: {} }, project: { name: "t633" },
});
const calls: unknown[][] = [];
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const value = (state: Any, over: Partial<ShapeValue> = {}) => ({ state, m, idea: state.ideas[0], fresh: false, newIdea: () => {}, view: "idea", setView: () => {},
  pickIdea: () => {}, open: () => {}, chatSeen: true, picked: true, ...over }) as unknown as ShapeValue;
const draw = (v: ShapeValue, el: unknown) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el as never)));
const dots = () => [...host.querySelectorAll("[data-unread] .rm-idea-unread")].map(d => d.closest("[data-id]")!.getAttribute("data-id"));

describe("the Ideas row's dot", () => {
  it("only the unread idea's row has it, leading its title, named for assistive technology", async () => {
    await draw(value(stateOf(), { chatSeen: false }), createElement(IdeasList));
    expect(dots()).toEqual(["Q1"]);
    const top = host.querySelector('[data-id="Q1"] .rm-idea-top')!;
    expect(top.firstElementChild!.className).toBe("rm-idea-unread");
    expect(top.firstElementChild!.nextElementSibling!.className).toBe("rm-idea-title");
    expect(top.querySelector('[data-status="stack"]')!.getAttribute("aria-label")).toBe("Unread answer");
    // not beside the badge
    expect(host.querySelector('[data-id="Q1"] .meta .rm-idea-unread')).toBeNull();
  });
  it("goes once the page has read it, ahead of the board's next state", () => {
    const s = stateOf();
    expect(unreadOf(s.ideas[0] as Any, s.questions)).toBe(true);
    expect(unreadOf(s.ideas[0] as Any, [{ id: "Q1", read: AT }])).toBe(false);
    expect(unreadOf(s.ideas[1] as Any, s.questions)).toBe(false);
  });
});

describe("opening the chat reads it", () => {
  it("the chat on screen marks an unread answer read", async () => {
    calls.length = 0;
    await draw(value(stateOf()), createElement(IdeaChat));
    expect(calls.filter(c => c[0] === "markRead")).toEqual([["markRead", "Q1"]]);
  });
  it("not while it's off screen (Project view, or the phone on another column), and not one already read", async () => {
    calls.length = 0;
    await draw(value(stateOf(), { chatSeen: false }), createElement(IdeaChat));
    await draw(value(stateOf(AT)), createElement(IdeaChat));
    expect(calls.filter(c => c[0] === "markRead")).toEqual([]);
  });
  it("not one still waiting on its answer", async () => {
    calls.length = 0;
    const s = stateOf();
    s.questions[0] = question("Q1", { thread: [{ id: "Q4", at: AT, text: "and?", followUp: "Q1" }] }) as Any;
    await draw(value(s), createElement(IdeaChat));
    expect(calls.filter(c => c[0] === "markRead")).toEqual([]);
  });
  it("off screen first, then shown: read as it comes on screen", async () => {
    calls.length = 0;
    const s = stateOf();
    await draw(value(s, { chatSeen: false }), createElement(IdeaChat));
    expect(calls.filter(c => c[0] === "markRead")).toEqual([]);
    await draw(value(s), createElement(IdeaChat));
    expect(calls.filter(c => c[0] === "markRead")).toEqual([["markRead", "Q1"]]);
  });
  it("a page behind another tab doesn't read it until it comes back in front", async () => {
    calls.length = 0;
    let vis = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
    try {
      await draw(value(stateOf()), createElement(IdeaChat));
      expect(calls.filter(c => c[0] === "markRead")).toEqual([]);
      vis = "visible";
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(calls.filter(c => c[0] === "markRead")).toEqual([["markRead", "Q1"]]);
    } finally {
      delete (document as Any).visibilityState;
    }
  });
});

// T633 review 1: on the desktop the page opens on firstIdea by itself; that isn't the designer opening its chat
describe("the idea the page opened on by itself", () => {
  const both = (s: Any, over: Partial<ShapeValue>) => draw(value(s, over), createElement("div", null, createElement(IdeasList), createElement(IdeaChat)));
  const reads = () => calls.filter(c => c[0] === "markRead");
  it("firstIdea with no pick isn't picked; a pick or the address's ?idea is", () => {
    const s = stateOf(), first = firstIdea(s as Any);
    expect(first?.id).toBe("Q1");
    expect(isPicked(null, first)).toBe(false);
    expect(isPicked("Q1", first)).toBe(true);
    expect(isPicked("Q2", first)).toBe(false);
    expect(isPicked("Q1", undefined)).toBe(false);
  });
  it("loaded with an unread first idea, its chat on screen: the dot stays; picking its row reads it, and the dot goes", async () => {
    calls.length = 0;
    const s = stateOf();
    await both(s, { picked: false });
    expect(reads()).toEqual([]);
    expect(dots()).toEqual(["Q1"]);
    await both(s, { picked: true });
    expect(reads()).toEqual([["markRead", "Q1"]]);
    // the page's read (model.markRead sets it at once)
    await both(stateOf(AT), { picked: true });
    expect(dots()).toEqual([]);
  });
  it("a press or a key in its chat reads it too", async () => {
    for (const kind of ["pointerdown", "keydown"]) {
      calls.length = 0;
      await both(stateOf(), { picked: false });
      // a press elsewhere on the page doesn't
      await act(async () => { host.querySelector('[data-pane="ideas"]')!.dispatchEvent(new Event(kind, { bubbles: true })); });
      expect(reads()).toEqual([]);
      await act(async () => { host.querySelector('[data-pane="chat"]')!.dispatchEvent(new Event(kind, { bubbles: true })); });
      expect(reads()).toEqual([["markRead", "Q1"]]);
      await act(async () => root.unmount());
      root = createRoot(host);
    }
  });
});
