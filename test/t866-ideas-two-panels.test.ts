// @vitest-environment jsdom
// T866: Ideas in two panels, the list and the chat (board/src/ly1/shape). The whole board is drawn on a computer and on a
// phone: Ideas opens on "What's on your mind?" even with an idea waiting; a pick or an address shows an idea's
// chat; New goes back; the chat is kept across Build and Deploy; a half-written first message is kept; "This idea" opens
// and closes from the chat's head. Then the list alone: Active and Parked, the one waiting first, Done folded, and the
// search over all of it. The swipe, the sizes and the motion: board/e2e/t866.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ShapeValue } from "../board/src/ly1/shape/context";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
let phone = false, root: Root | undefined;
let Board: (p: object) => never;
let list: typeof import("../board/src/ly1/shape/IdeasList");
let ctx: typeof import("../board/src/ly1/shape/context");
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
  // a phone answers the width queries, and everyone asks for reduced motion: the views change with no wipe to wait for
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q) || (phone && /max-width/.test(q)), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  // the phone's strip pages by scrolling, which jsdom doesn't do: a 390 px strip that lands at once
  const scrollTo = function (this: HTMLElement, to?: { left?: number }) { if (this.matches("[data-strip]") && to?.left !== undefined) { this.scrollLeft = to.left; this.dispatchEvent(new Event("scroll")); } };
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo, getAnimations: () => [] });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.matches("[data-strip]") ? 390 : 0; } });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
  list = await import("../board/src/ly1/shape/IdeasList");
  ctx = await import("../board/src/ly1/shape/context");
});
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
beforeEach(() => localStorage.clear());
afterEach(async () => { await close(); phone = false; history.replaceState(null, "", "/"); });

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const settle = async (until: () => boolean) => { for (let i = 0; i < 60 && !until(); i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
const render = (state: Any) => act(async () => root!.render(createElement(Board, { board: api, state, live: null, dark: true, onTheme: () => {}, updated: false })));
async function load(search: string, state: Any = structuredClone(fixture)) {
  await close();
  history.replaceState(null, "", "/" + search);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await render(state);
}
/** The chat on the page: "new", or the idea it shows. */
const chat = () => { const p = $("section[data-pane=chat]"); return p?.dataset.chat === "new" ? "new" : p?.dataset.idea; };
const box = () => $<HTMLTextAreaElement>("[data-chat-composer] textarea")!;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const pick = (id: string) => act(async () => $(`[data-ideas] [data-id="${id}"] [data-opens]`)!.click());
const press = (sel: string) => act(async () => $(sel)!.click());
const go = async (name: string, view: string) => {
  await act(async () => [...document.querySelectorAll<HTMLElement>('[data-view-switch] [role="tab"]')].find(t => t.textContent === name)!.click());
  await settle(() => $("[data-shape]")!.dataset.view === view);
};
/** The phone's column in view. */
const pillOn = () => $('[data-pills] [aria-selected="true"], [data-pills] [aria-current="true"], [data-pills] [aria-pressed="true"]')?.textContent;
const waiting = fixture.ideas.find((i: Any) => i.state === "active" && i.you).id as string;
const other = fixture.ideas.find((i: Any) => i.state === "active" && i.id !== waiting).id as string;

for (const narrow of [false, true]) describe(narrow ? "on a phone" : "on a computer", () => {
  beforeEach(() => { phone = narrow; });

  it("Ideas opens on What's on your mind? and a box, with an idea waiting on the designer", async () => {
    await load("?tab=idea");
    expect(chat()).toBe("new");
    expect(box().placeholder).toBe("What’s on your mind?");
    expect(document.querySelector("[data-ideas] [aria-current]")).toBeNull();
    // nobody pressed New: the box doesn't take the focus (a phone would raise its keyboard)
    expect(document.activeElement === box()).toBe(false);
  });
  it("a pick shows its chat; New brings the box back, focused", async () => {
    await load("?tab=idea");
    await pick(waiting);
    expect(chat()).toBe(waiting);
    expect($(`[data-ideas] [data-id="${waiting}"]`)!.getAttribute("aria-current")).toBe("true");
    await press("[data-new-idea]");
    expect(chat()).toBe("new");
    expect(document.activeElement === box()).toBe(true);
  });
  it("New pressed with the box already there focuses it", async () => {
    await load("?tab=idea");
    await press("[data-new-idea]");
    expect(document.activeElement === box()).toBe(true);
  });
  it("an address goes straight to the idea's chat; one the board doesn't have says so, and names no tab", async () => {
    await load(`?tab=idea&idea=${other}`);
    expect(chat()).toBe(other);
    await load("?tab=idea&idea=Q99999");
    expect($("[data-chat-empty]")!.textContent).toBe("This feature isn’t on the board. Pick another from the list, or press New.");
  });
  // For you opens an item where you are (T1045): Ideas keeps the chat it had, and has For you too
  it("a decide opened from For you on Build and Deploy leaves Ideas' chat as it was", async () => {
    await load("?tab=idea");
    expect(chat()).toBe("new");
    expect($(".fy-bar")).toBeTruthy();
    await go("Build and Deploy", "project");
    const card = () => $('[data-stack-card="D-Q715colour"]')!.closest<HTMLElement>(".fy-deck-card")!;
    await press(".fy-bar");
    for (let i = 0; i < 9 && card().dataset.depth !== "0"; i++) await act(async () => card().click()); // one behind comes forward first
    await act(async () => card().click());
    await settle(() => !!$("[role=dialog]"));
    await go("Ideas", "idea");
    expect(chat()).toBe("new");
    expect($(".fy-bar")).toBeTruthy();
  });
  it("Build and Deploy and back keeps the chat", async () => {
    await load("?tab=idea");
    await pick(other);
    await go("Build and Deploy", "project");
    expect(chat()).toBeUndefined();
    await go("Ideas", "idea");
    expect(chat()).toBe(other);
  });
  it("a half-written first message is there after another idea, and after Build and Deploy", async () => {
    await load("?tab=idea");
    await type(box(), "Mirrors could split");
    await pick(waiting);
    await press("[data-new-idea]");
    expect(box().value).toBe("Mirrors could split");
    await go("Build and Deploy", "project");
    await go("Ideas", "idea");
    expect([chat(), box().value]).toEqual(["new", "Mirrors could split"]);
  });
  it("a first message sent just before leaving is still there on the way back, and becomes its idea's chat", async () => {
    await load("?tab=idea");
    await type(box(), "Mirrors could split a beam");
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await go("Build and Deploy", "project");
    await go("Ideas", "idea");
    expect($("[data-message=you]")!.textContent).toContain("Mirrors could split a beam");
    const made = structuredClone(fixture);
    made.ideas.unshift({ ...made.ideas.find((i: Any) => i.id === other), id: "Q9001", title: "Mirrors", from: "brainstorm" });
    made.questions.push({ id: "Q9001", at: "2026-12-23T10:00:00.000Z", text: "Mirrors could split a beam", brainstorm: true });
    await render(made);
    expect(chat()).toBe("Q9001");
  });
  it("one the network lost while Ideas was away has its words back in the box", async () => {
    let done = (_: boolean) => {}; // the board says whether it went; it never throws
    const act0 = (api as Any).act;
    (api as Any).act = () => new Promise<boolean>(r => { done = r; });
    try {
      await load("?tab=idea");
      await type(box(), "Mirrors could split a beam");
      await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(box().value).toBe("");
      await go("Build and Deploy", "project");
      await act(async () => { done(false); });
      await go("Ideas", "idea");
      expect([chat(), box().value, box().disabled]).toEqual(["new", "Mirrors could split a beam", false]);
      expect($("[data-message]")).toBeNull();
    } finally { (api as Any).act = act0; }
  });
  it("New pressed once doesn't hold the focus: Build and Deploy and back opens the box without it", async () => {
    await load("?tab=idea");
    await press("[data-new-idea]");
    await go("Build and Deploy", "project");
    await go("Ideas", "idea");
    expect(chat()).toBe("new");
    expect(document.activeElement === box()).toBe(false);
  });
  it("another project's board starts on its own box, not on the last one's idea", async () => {
    await load("?tab=idea");
    await pick(waiting);
    await render({ ...structuredClone(fixture), project: { ...fixture.project, name: "another" } });
    await settle(() => chat() === "new");
    expect(chat()).toBe("new");
  });
  it("a search stays with its project: another one's list opens whole", async () => {
    await load("?tab=idea");
    const input = () => $<HTMLInputElement>("[data-ideas-search] input")!;
    await type(input(), "zebra");
    await settle(() => !!$("[data-ideas-nomatch]")); // once the cards have been asked too (T1031)
    expect($("[data-ideas-nomatch]")!.textContent).toBe("Nothing matches “zebra”.");
    await render({ ...structuredClone(fixture), project: { ...fixture.project, name: "another" } });
    await settle(() => input()?.value === "");
    expect([input().value, $("[data-ideas-nomatch]")]).toEqual(["", null]);
  });
  it("This idea opens and closes from the chat's head with what Where it is showed, and Escape closes it", async () => {
    await load(`?tab=idea&idea=${waiting}`);
    const button = () => $<HTMLButtonElement>("[data-this-idea]")!;
    expect([button().tagName, button().textContent, button().getAttribute("aria-expanded")]).toEqual(["BUTTON", "This idea", "false"]);
    expect($("[data-idea-part]")).toBeNull();
    button().focus();
    await act(async () => button().click());
    const panel = () => $("[data-side-panel]");
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(panel()!.dataset.sidePanel).toBe(narrow ? "dialog" : "aside");
    expect(panel()!.querySelector("h2")!.textContent).toBe("This idea");
    expect([...panel()!.querySelectorAll<HTMLElement>("[data-idea-part]")].map(s => s.dataset.ideaPart)).toEqual(["started", "concept", "reviews", "cards"]);
    expect(panel()!.querySelector("[data-badge]")!.textContent).toBe(fixture.ideas.find((i: Any) => i.id === waiting).badge);
    const x = panel()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    x.focus();
    await act(async () => { x.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle(() => !panel());
    expect(panel()).toBeNull();
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
  });
  it("This chat in it closes it; What's on your mind? has no such button, and a new chat doesn't open with it", async () => {
    await load(`?tab=idea&idea=${waiting}`);
    await press("[data-this-idea]");
    await press('[data-track-item="chat"]');
    await settle(() => !$("[data-side-panel]"));
    expect($("[data-side-panel]")).toBeNull();
    expect(chat()).toBe(waiting);
    await press("[data-this-idea]");
    await press("[data-new-idea]");
    await settle(() => !$("[data-side-panel]"));
    expect([$("[data-side-panel]"), $("[data-this-idea]")]).toEqual([null, null]);
    await pick(other);
    expect($("[data-side-panel]")).toBeNull();
  });
});

describe("the two panels", () => {
  it("a computer shows the list and the chat, and no third column", async () => {
    await load("?tab=idea");
    expect([...document.querySelectorAll<HTMLElement>("main .rm-pane")].map(p => p.dataset.pane)).toEqual(["ideas", "chat"]);
    expect(document.body.textContent).not.toContain("Where it is");
  });
  it("This idea kept open over another pick follows it, and closing gives that chat's own button the focus", async () => {
    await load(`?tab=idea&idea=${waiting}`);
    await press("[data-this-idea]");
    await pick(other);
    const panel = () => $("[data-side-panel]");
    expect(panel()!.querySelector("[data-badge]")!.textContent).toBe(fixture.ideas.find((i: Any) => i.id === other).badge);
    const x = panel()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    x.focus();
    await act(async () => x.click());
    await settle(() => !panel());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe($("[data-this-idea]"));
  });
  it("a phone has the two by name at the top, the list first, and starts on the chat; a tap on the list's name goes there, and a pick comes back", async () => {
    phone = true;
    await load("?tab=idea");
    const pills = [...$("[data-pills]")!.querySelectorAll<HTMLElement>("button")];
    expect(pills.map(p => p.textContent!.replace(/[\d\s]+$/, ""))).toEqual(["Ideas", "Chat"]);
    expect(pills[1]!.textContent).toBe("Chat"); // a new idea's has nothing to count
    expect(document.querySelectorAll("[data-strip] .count")).toHaveLength(0); // nor do the two columns' heads: the list's groups count
    for (const p of pills) expect(p.querySelector(".sr-only")).toBeNull();
    expect(pillOn()).toMatch(/^Chat/);
    await act(async () => pills[0]!.click());
    expect(pillOn()).toMatch(/^Ideas/);
    expect(chat()).toBe("new");
    await pick(other);
    expect([pillOn()!.slice(0, 4), chat()]).toEqual(["Chat", other]);
  });
});

describe("the list", () => {
  const idea = (o: Record<string, unknown>) => ({ from: "brainstorm", state: "active", at: "2026-12-06T10:00:00.000Z", badge: "Talking", cards: [], messages: 2, track: {}, events: [], ...o });
  const ideas = [
    idea({ id: "Q1", title: "Bridges" }), idea({ id: "Q2", title: "Pools", you: true, badge: "Look needs you" }),
    idea({ id: "Q3", title: "Co-op mode", state: "parked", reason: "waits for netcode" }),
    idea({ id: "Q4", title: "Day and night", state: "done", dropped: { at: "x" }, reason: "Too slow to read" }),
    idea({ id: "Q5", title: "Pools store light", state: "done", release: "v0.35.0" }),
  ];
  const draw = async (of: unknown[] = ideas, over: Partial<ShapeValue> = {}) => {
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    const value = { state: { ideas: of, questions: [] }, m: {}, idea: undefined, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, fresh: true, newIdea: () => {}, ...over } as unknown as ShapeValue;
    await act(async () => root!.render(createElement(ctx.ShapeContext.Provider, { value }, createElement(list.IdeasList))));
  };
  const groups = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-ideas]")].map(s => [s.querySelector("h3")!.textContent, [...s.querySelectorAll<HTMLElement>("[data-id]")].map(r => r.dataset.id)]));
  const search = (text: string) => type($<HTMLInputElement>("[data-ideas-search] input")!, text);

  it("Active and Parked, both open, the one waiting on the designer first; Done folded under them, its count on it (T1027)", async () => {
    await draw();
    expect(groups()).toEqual({ "Active · 2": ["Q2", "Q1"], "Parked · 1": ["Q3"], "Done · 2": [] });
    expect(document.body.textContent).not.toMatch(/Day and night|Pools store light/);
  });
  it("a word of a dropped idea's title or reason finds it, with its reason; in any case, all the words", async () => {
    await draw();
    for (const words of ["night", "SLOW", " slow  day "]) {
      await search(words);
      expect(groups()).toEqual({ "Done · 1": ["Q4"] });
      expect($('[data-id="Q4"]')!.textContent).toContain("dropped: Too slow to read");
    }
  });
  it("a released one found by its conclusion shows the conclusion beside its release; its cards being done adds nothing", async () => {
    await draw([idea({ id: "Q6", title: "Rails", state: "done", release: "v0.36.0", reason: "Go with the rail" }), idea({ id: "Q7", title: "Rail yards", state: "done", release: "v0.36.0", reason: "its cards are done", cardsDone: true })]);
    await search("rail");
    expect([...document.querySelectorAll(".rm-idea-quiet")].map(e => e.textContent)).toEqual(["shipped v0.36.0 · Go with the rail", "shipped v0.36.0"]);
  });
  it("it narrows Active and Parked too, says when nothing matches, and Escape clears it", async () => {
    await draw();
    await search("pools");
    expect(groups()).toEqual({ "Active · 1": ["Q2"], "Done · 1": ["Q5"] });
    await search("zebra");
    expect(groups()).toEqual({});
    await settle(() => !!$("[data-ideas-nomatch]")); // once the cards have been asked too (T1031)
    expect($("[data-ideas-nomatch]")!.textContent).toBe("Nothing matches “zebra”.");
    const input = $<HTMLInputElement>("[data-ideas-search] input")!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(input.value).toBe("");
    expect(Object.keys(groups())).toEqual(["Active · 2", "Parked · 1", "Done · 2"]);
  });
  it("only done ones left: the list says so over the folded Done, and the search still finds them", async () => {
    await draw(ideas.slice(3));
    expect(groups()).toEqual({ "Done · 2": [] });
    expect($("[data-ideas-quiet]")!.textContent).toBe("Nothing active or parked.");
    await search("pools");
    expect(groups()).toEqual({ "Done · 1": ["Q5"] });
  });
  it("many found: the first ones, then Show all", async () => {
    await draw(Array.from({ length: 45 }, (_, n) => idea({ id: `Q${100 + n}`, title: `Old ${n}`, state: "done", release: "v0.1.0" })));
    await search("old");
    expect(document.querySelectorAll("[data-id]")).toHaveLength(list.DONE_SHOWN);
    await act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === "Show all · 45")!.click());
    expect(document.querySelectorAll("[data-id]")).toHaveLength(45);
  });
});
