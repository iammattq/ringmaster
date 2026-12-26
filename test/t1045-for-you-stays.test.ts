// @vitest-environment jsdom
// T1045: a For you item opens where you are. The whole board, its real stack: from Build and Deploy (or Ideas), an item
// that belongs to an idea opens over the section, and the section, the idea picked and the address stay as they were, open
// and closed. A prototype's look opens in its dialog too, and only its "Go to its card" goes to Ideas. The sizes and the
// circle's place on a real page are board/e2e/t1045.mjs's.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture = JSON.parse(readFileSync(import.meta.dirname + "/../board/e2e/fixture/state.json", "utf8"));
const AT = "2026-12-24T10:00:00.000Z";
let root: Root;
let Board: typeof import("../board/src/ly1/Board").Ly1Board;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: () => ({ matches: false, addEventListener: noop,
    removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map measures by them
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

const idea = (id: string, more: object = {}) => ({ id, title: `Idea ${id}`, state: "active", from: "brainstorm", at: AT, cards: [], messages: 0, track: {}, events: [], ...more });
/** The idea picked is Q1, and every item is of another: a decide, a look, a prototype's look, an answer. */
const items = () => {
  const state = structuredClone(fixture);
  state.cardIdea = { T7: "Q2" };
  state.ideas = [idea("Q1"), idea("Q2", { prototype: { study: "wires", title: "Wire colours", url: "https://preview.example/wires", look: "L-P7" } })];
  state.ideas.push(idea("Q3", { from: "asked" }));
  state.questions = [{ id: "Q3", at: AT, text: "Which wires hum?", answer: { at: AT, text: "The long ones." } }];
  state.watch = { ...state.watch, runs: [] };
  state.queue = { updated: AT, run: [], decide: [{ id: "D-T7", at: AT, q: "Which wire goes first?", options: ["Red", "Blue"], rec: "Red" }],
    look: [{ id: "L-T7", at: AT, title: "The wire", what: "The wire on the bench" }, { id: "L-P7", at: AT, title: "Wire colours", what: "Three palettes", study: true }] };
  return state;
};
const draw = async (search: string, state: Any = items(), narrow = false) => {
  localStorage.clear();
  localStorage.setItem("ringmaster:rail:ideas", "1");
  window.matchMedia = ((q: string) => ({ matches: narrow && /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  history.replaceState(null, "", "/" + search);
  const board = { switching: null, connected: true, view: vi.fn(), act: vi.fn(async () => true), tell: vi.fn(async () => ({ ok: true })), fresh: vi.fn(async () => null), dismissLost: vi.fn() };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  /** The same page with a newer state, or with more said by the connection. */
  const again = (next: Any = state, more: object = {}) => act(async () => root.render(createElement(Board, { state: next, board: { ...board, ...more } as never, live: null, dark: false, onTheme: () => {}, updated: false })));
  await again();
  return { board, state, again };
};
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find(b => b.textContent!.trim() === label);
// (the + window is a dialog as well, and it stays drawn; the stack is one while it's open)
const dialog = () => $("[role=dialog]:not(.fy-floating, [data-fab-menu], [data-fab-menu] *)");
const place = () => ({ view: $("[data-shape]")!.dataset.view, want: $("[data-shape]")!.dataset.want, address: location.pathname + location.search });
const picked = () => $("[data-id][aria-current=true]")?.dataset.id;
const toIdeas = () => click([...document.querySelectorAll("[data-view-switch] [role=tab], [data-view-switch] button")].find(b => b.textContent === "Ideas"));
/** The stack open with `key`'s card in front; the card. */
const front = async (key: string) => {
  if ($(".fy-floating")!.dataset.open !== "true") await click($(".fy-bar"));
  const card = $(`[data-stack-card="${key}"]`)!.closest<HTMLElement>("[data-depth]")!;
  if (card.dataset.depth !== "0") await click(card);
  expect(card.dataset.depth).toBe("0");
  return card;
};
// closed: the stack is back in use (jsdom never ends the dialog's fold back into its card, so its shell stays drawn)
const escape = async () => {
  expect($(".fy-floating")!.hasAttribute("inert")).toBe(true);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await vi.waitFor(() => expect($(".fy-floating")!.hasAttribute("inert")).toBe(false));
};
const words: Record<string, string> = { "D-T7": "Which wire goes first?", "L-T7": "The wire on the bench", "L-P7": "Three palettes", "answer-Q3": "The long ones." };

describe("a For you item opens over the section you are in", () => {
  for (const tab of ["project", "knowledge", "idea"]) for (const key of Object.keys(words)) {
    it(`${key} from ${tab}: the section, the idea picked and the address stay, open and closed`, async () => {
      await draw(`?tab=${tab}&idea=Q1`);
      const was = place();
      expect(was.want).toBe(tab);
      await click(await front(key));
      expect(dialog()?.textContent).toContain(words[key]);
      expect(place()).toEqual(was);
      await escape();
      expect(place()).toEqual(was);
      // the idea picked before is still the one Ideas opens on
      if (tab !== "project") return;
      await toIdeas();
      await vi.waitFor(() => expect(picked()).toBe("Q1"));
    });
  }
  it("so does a button on the card that needs the full card: a look's Needs work", async () => {
    await draw("?tab=project&idea=Q1");
    const was = place();
    await click(button("Needs work", await front("L-T7")));
    expect(dialog()?.textContent).toContain("The wire on the bench");
    expect(place()).toEqual(was);
  });
  it("a prototype's look keeps Go to its card, the one press that goes to Ideas, at its idea, with the stack out of the way", async () => {
    await draw("?tab=project&idea=Q1");
    await click(await front("L-P7"));
    expect([...dialog()!.querySelector("[data-dialog-actions]")!.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Go to its card"]);
    await click(button("Go to its card", dialog()!));
    expect(place().want).toBe("idea");
    await vi.waitFor(() => expect($("[data-prototype-card=wires] [data-verdict=proceed]")).toBeTruthy());
    expect(picked()).toBe("Q2");
    expect($(".fy-floating[data-open=true]")).toBeNull();
  });
  // an answer's Drop asks first in its idea's chat (T1028): the way there leaves nothing over the question
  // (an idea of its own each time: the page keeps the last one asked for 600 ms, over from one test into the next)
  for (const [id, tab, from] of [["Q31", "project", "its card"], ["Q32", "project", "its dialog"], ["Q33", "idea", "its card"], ["Q34", "idea", "its dialog"]] as const) {
    it(`an answer's Drop pressed on ${from} from ${tab} asks in its idea's chat, with the stack out of the way`, async () => {
      const state = items();
      state.ideas.push(idea(id, { from: "asked" }));
      state.questions = [{ id, at: AT, text: "Which wires hum?", answer: { at: AT, text: "The long ones.\n\nOptions:\na. Drop: nobody needs it\nb. Keep talking" } }];
      await draw(`?tab=${tab}&idea=Q1`, state);
      const card = await front("answer-" + id);
      if (from === "its dialog") await click(card);
      if (from === "its card") await click(card.querySelector("[data-letter-makes=drop]"));
      else await click([...dialog()!.querySelectorAll("button")].find(b => b.textContent!.includes("Drop")));
      await vi.waitFor(() => expect(!!$(`[data-drop-ask=${id}]`)).toBe(true), 4000);
      expect(picked()).toBe(id);
      expect($(".fy-floating")!.dataset.open).toBe("false");
    });
  }
});

describe("the open stack closes only for a press that goes to Ideas", () => {
  const type = (el: HTMLTextAreaElement, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = (el: HTMLElement) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  it("an idea just sent, picked by itself as the board receives it, leaves the stack open and a press inside its Undo unsent", async () => {
    const { board, state, again } = await draw("?tab=idea");
    const box = $<HTMLTextAreaElement>("[data-chat-foot] textarea")!, said = "Wires that hum when they are lit";
    await type(box, said); await enter(box);
    expect(board.act.mock.calls.length + board.tell.mock.calls.length).toBeGreaterThan(0);
    const card = await front("D-T7");
    await click(card.querySelector("button.fy-more-opt[data-letter=b]") ?? button("Blue", card));
    expect(button("Undo", card)).toBeTruthy();
    const sent = () => JSON.stringify([board.act.mock.calls, board.tell.mock.calls]);
    const was = sent();
    await again({ ...state, ideas: [idea("Q40"), ...state.ideas], questions: [{ id: "Q40", at: AT, brainstorm: true, text: said }, ...state.questions] });
    expect(picked()).toBe("Q40");
    expect($(".fy-floating")!.dataset.open).toBe("true");
    expect(button("Undo", $('[data-stack-card="D-T7"]')!.closest("[data-depth]")!)).toBeTruthy();
    expect(sent()).toBe(was);
  });
  it("an idea's chip pressed in an item's own dialog closes it", async () => {
    await draw("?tab=project&idea=Q1");
    await click(await front("L-T7"));
    const chip = dialog()!.querySelector("[data-idea=Q2]");
    expect(chip).toBeTruthy();
    await click(chip);
    expect($(".fy-floating")!.dataset.open).toBe("false");
    await vi.waitFor(() => expect(picked()).toBe("Q2"));
  });
});

describe("the round buttons and For you's bar are 44px", () => {
  const css = readFileSync("board/src/ly1/board.css", "utf8");
  it("by one length, which everything measured from them follows", () => {
    expect(css).toContain(":root { --rm-round: 44px; }");
    expect(css.match(/--fy-barh: [^;]+;/g)).toEqual(["--fy-barh: var(--rm-round);"]);
    expect(css).toMatch(/\.tray-fab \{[^}]*width: var\(--rm-round\); height: var\(--rm-round\)/);
    for (const [line] of css.matchAll(/^.*(?:fab|fy-|tray|pm-panel).*$/gm)) expect(line).not.toMatch(/\b(?:56|64|76)px/);
  });
  it("the closed + by levain's own lengths, its open window left as it is", () => {
    const rules = [...css.matchAll(/^(\.rmb \[data-fab-menu\][^{]*)\{([^}]*)\}/gm)].filter(m => /--fab-[whr]:|width/.test(m[2]));
    expect(rules.length).toBe(2);
    for (const [, on] of rules) expect(on).toContain('[data-fab-menu]:not([data-open="true"])');
    expect(rules[0][2]).toMatch(/--fab-w: var\(--rm-round\) !important; --fab-h: var\(--rm-round\) !important; --fab-r: calc\(var\(--rm-round\) \/ 2\) !important;/);
  });
});

describe("For you on Ideas", () => {
  const root = () => document.documentElement, bar = () => $<HTMLButtonElement>(".fy-bar");
  it.each([["a picked idea's chat", "?tab=idea&idea=Q1"], ["a new chat", "?tab=idea"]])("a computer has it over %s, and Build and Deploy has the bar back", async (_, at) => {
    await draw(at);
    expect(bar()?.getAttribute("aria-label")).toMatch(/^For you, \d+ items/);
    expect(root().hasAttribute("data-chat-beside")).toBe(true);
    expect(root().style.getPropertyValue("--rm-chat-height")).toMatch(/px$/);
    await click([...document.querySelectorAll("[data-view-switch] [role=tab], [data-view-switch] button")].find(b => b.textContent === "Build and Deploy"));
    await vi.waitFor(() => expect(root().hasAttribute("data-chat-beside")).toBe(false));
    expect(root().style.getPropertyValue("--rm-chat-height")).toBe("");
    expect(bar()).toBeTruthy();
  });
  // jsdom lays nothing out: the box's place is set by hand, as a line above the panes moves it without changing its size
  it("a computer measures again when the network's lost line comes over the panes, and when it goes", async () => {
    const { state, again } = await draw("?tab=idea&idea=Q1");
    let top = innerHeight - 120;
    $("[data-chat-foot]")!.getBoundingClientRect = () => ({ top }) as DOMRect;
    const height = () => root().style.getPropertyValue("--rm-chat-height");
    top += 60; await again(state, { lost: "Your response didn't go through" }); await act(async () => {});
    expect(height()).toBe("60px");
    top -= 60; await again(state); await act(async () => {});
    expect(height()).toBe("120px");
    // no room over the box for the two: a low window scrolled down to it
    top = 110; await act(async () => { window.dispatchEvent(new Event("scroll")); });
    expect(root().hasAttribute("data-chat-tight")).toBe(true);
    top = 120; await act(async () => { window.dispatchEvent(new Event("scroll")); });
    expect(root().hasAttribute("data-chat-tight")).toBe(false);
  });
  it("a phone has it on the list and the chat, which alone say which is in view", async () => {
    await draw("?tab=idea&idea=Q1", items(), true);
    expect(bar()).toBeTruthy();
    expect(root().hasAttribute("data-chat-beside")).toBe(false);
  });
  // jsdom lays nothing out: the pane's end, the screen and the column's place are set by hand, and its observer fires as a
  // browser's does: for the room under the last message only when the pane is watched with its padding
  it.each([["with the chat in view", false], ["with the phone's list in view", true]])("a chat left at its end is at its end again when the approvals come %s; one read up stays", async (_, away) => {
    const was = globalThis.ResizeObserver, watched: { cb: () => void; el: Element; padding: boolean }[] = [], went: number[] = [];
    globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe(el: Element, o?: ResizeObserverOptions) { watched.push({ cb: this.cb, el, padding: o?.box === "border-box" }); } unobserve() {} disconnect() {} } as never;
    let end = innerHeight + 200, left = 0, most = Infinity; // (`most`: as far as the page goes until the strip has grown too)
    const go = vi.spyOn(window, "scrollTo").mockImplementation(((o: ScrollToOptions) => { went.push(o.top!); Object.assign(window, { scrollY: Math.min(o.top!, most) }); }) as never);
    try {
      await draw("?tab=idea&idea=Q1", items(), true);
      const pane = $(".chat-pane[data-phone]")!, strip = pane.closest<HTMLElement>("[data-strip]")!;
      const page = [...strip.querySelector("[data-rail]")!.children].find(c => c.contains(pane))!;
      pane.getBoundingClientRect = () => ({ left: 0, top: 0, width: 402, bottom: end - scrollY }) as DOMRect;
      page.getBoundingClientRect = () => ({ left, top: 0, width: 402 }) as DOMRect;
      const scrolled = (el: EventTarget) => act(async () => { el.dispatchEvent(new Event("scroll")); });
      const grown = () => act(async () => { for (const w of [...watched]) if (w.el === pane && w.padding) w.cb(); });
      const more = async () => {
        if (away) { left = 402; await scrolled(strip); await scrolled(window); }
        end += 56;
        await grown();
        if (away) { left = 0; await scrolled(strip); }
      };
      await act(async () => { window.dispatchEvent(new Event("wheel")); });
      Object.assign(window, { scrollY: 200 }); await scrolled(window);
      went.length = 0;
      await more();
      expect(went.at(-1)).toBe(256);
      // the strip grows after the pane: the page stops short, says it scrolled, and goes the rest of the way once it can
      most = 268;
      await more(); await scrolled(window);
      expect(scrollY).toBe(268);
      most = Infinity;
      await grown();
      expect(scrollY).toBe(312);
      Object.assign(window, { scrollY: 100 }); await scrolled(window);
      went.length = 0;
      await more();
      expect(went).toEqual([]);
    } finally { globalThis.ResizeObserver = was; go.mockRestore(); Object.assign(window, { scrollY: 0 }); }
  });
  it("nothing waiting: it isn't there", async () => {
    const state = items();
    state.queue.decide = []; state.queue.look = []; state.questions = [];
    await draw("?tab=idea&idea=Q1", state);
    expect($(".fy-floating[data-gone]")).toBeTruthy();
  });
  it("Go to its card, pressed on Ideas itself, puts the stack away too", async () => {
    await draw("?tab=idea");
    await click(await front("L-P7"));
    await click(button("Go to its card", dialog()!));
    await vi.waitFor(() => expect(picked()).toBe("Q2"));
    expect($(".fy-floating[data-open=true]")).toBeNull();
  });
  describe("its look", () => {
    const css = readFileSync("board/src/ly1/board.css", "utf8"), chat = readFileSync("board/src/ly1/shape/chat.css", "utf8");
    it("is the lower of one column with the approvals, over the box however high it reaches, and the keyboard", () => {
      expect(css).toContain("--rm-over: calc(var(--rm-chat-height, 7.5rem) + 12px + var(--rm-keyboard, 0px)); }");
      expect(css).toContain("& .fy-bar { right: var(--rm-by); bottom: var(--rm-over); min-width: var(--rm-round); padding: 0 12px; }");
      expect(css).toContain("--tray-fab-bottom: calc(var(--rm-over) + var(--rm-step)); --tray-up: var(--rm-step); }");
      // the room is on the root in view or not: taken away halfway through a swipe it moved the list coming in
      expect(css).toContain(":root {\n  --rm-step: calc(var(--rm-round) + 12px);\n  &:has(.tray-fab)");
    });
    it("stands clear of the + where a computer's box starts under the window's end", () => {
      expect(css).toContain("--rm-over: max(var(--rm-chat-height, 7.5rem) + 12px, 1.5rem + var(--safe-bottom, 0px) + var(--rm-round) + 12px); }");
    });
    it("is the circle's alone: open, the bar is the one Build and Deploy has, and its word is clipped only as it folds", () => {
      const shut = css.slice(css.indexOf('& .fy-floating[data-open="false"] {'));
      const circle = shut.slice(0, shut.indexOf("\n  }"));
      for (const part of ["padding: 0 12px", "width: 20px; height: 20px"]) expect(circle).toContain(part);
      expect(css).toContain("& .fy-bar-word { max-width: 6em; overflow-x: clip;");
    });
    it("is a circle that only a note unfolds", () => {
      expect(css).toContain("& .fy-bar:not(:has([data-stack-note])) .fy-bar-more { grid-template-columns: 0fr; opacity: 0; }");
    });
    it("has room under the last message on a phone and a computer", () => {
      expect(chat).toContain(".chat-pane[data-phone] { padding-bottom: calc(var(--chat-foot-h, 7.5rem) + var(--rm-stack, 0px)); }");
      expect(chat).toContain(".chat-pane:not([data-phone]) .chat-scroll { padding-bottom: calc(var(--spacing-sm) + var(--rm-stack, 0px)); }");
      // and a prototype's card, last in the thread, keeps it too
      expect(chat).toContain(".chat-pane:not([data-phone]) .chat-scroll:has(> [data-prototype-card] [data-verdict]) { padding-bottom: max(3.5rem, var(--spacing-sm) + var(--rm-stack, 0px)); }");
    });
  });
});
