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
  pickIdea: () => {}, open: () => {}, chatSeen: true, ...over }) as unknown as ShapeValue;
const draw = (v: ShapeValue, el: unknown) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el as never)));
const dots = () => [...host.querySelectorAll("[data-unread] .rm-idea-unread")].map(d => d.closest("[data-id]")!.getAttribute("data-id"));

describe("the Ideas row's dot", () => {
  it("only the unread idea's row has it, leading its title, named for assistive technology", async () => {
    await draw(value(stateOf(), { chatSeen: false }), createElement(IdeasList));
    expect(dots()).toEqual(["Q1"]);
    const title = host.querySelector('[data-id="Q1"] .rm-idea-title')!;
    expect(title.firstElementChild!.className).toBe("rm-idea-unread");
    expect(title.textContent).toContain("Idea Q1");
    expect(title.querySelector('[data-status="stack"]')!.getAttribute("aria-label")).toBe("Unread answer");
    // not beside the badge
    expect(host.querySelector('[data-id="Q1"] [data-badge] .rm-idea-unread')).toBeNull();
  });
  it("goes once the page has read it, ahead of the board's next state", () => {
    const s = stateOf();
    expect(unreadOf(s.ideas[0] as Any, s.questions)).toBe(true);
    expect(unreadOf(s.ideas[0] as Any, [question("Q1", { opened: AT })] as Any)).toBe(false);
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

// T866: Ideas opens on a new idea's box, so a chat is on screen only when the designer opened it: being there reads it
// (the "opened on by itself" rule, T633 review 1, went with the idea the page used to open on)
describe("a picked idea", () => {
  const both = (s: Any, over: Partial<ShapeValue> = {}) => draw(value(s, over), createElement("div", null, createElement(IdeasList), createElement(IdeaChat)));
  it("none picked: nothing is read and the dot stays; picking its row reads it, and the dot goes", async () => {
    calls.length = 0;
    const s = stateOf();
    await both(s, { idea: undefined, fresh: true });
    expect(calls.filter(c => c[0] === "markRead")).toEqual([]);
    expect(dots()).toEqual(["Q1"]);
    await both(s);
    expect(calls.filter(c => c[0] === "markRead")).toEqual([["markRead", "Q1"]]);
    // the page's read (model.markRead sets it at once)
    await both(stateOf(AT));
    expect(dots()).toEqual([]);
  });
});
