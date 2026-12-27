// @vitest-environment jsdom
// T1030: a build guide on the page: its card in the answer it is a part of and its row in the list at the top, with Queue,
// Refine and Discard, its cards once queued, and what each press shows at once. How a press is recorded is the server's
// (test/t1030-idea-discussion.test.ts).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { Jumps } from "../board/src/ly1/QuestionThread";
import { guideOf } from "../core/board/guide.mjs";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root, answer: Any = { ok: true };
const calls: unknown[][] = [];
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; answer = { ok: true }; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(answer); } });
const did = (name: string) => calls.filter(c => c[0] === name);
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
const typeIn = (el: HTMLElement | null, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el!.dispatchEvent(new Event("input", { bubbles: true }));
});

const ID = "Q925", NOW = "2026-12-08T12:00:00.000Z";
/** The answer of a turn with a guide, as the board gets it. */
const guided = (title: string, more: Any = {}, digest = "a".repeat(16)) => {
  const g = guideOf(`Here it is.\n\nBuild guide: ${title}\n\n**Goal**: a rail that folds.\n\nOptions:\na. Keep it\nb. Not now`);
  return { at: "2026-12-08T10:00:00.000Z", text: g.text, guide: { ...g.guide, digest, ...more } };
};
/** The sample's idea with `turns` as its chat's responses, and `idea` on the idea. */
const board = (turns: Any[], idea: Any = {}): Any => ({ ...chat,
  ideas: (chat as Any).ideas.map((i: Any) => (i.id === ID ? { ...i, ...idea } : i)),
  questions: (chat as Any).questions.map((q: Any) => (q.id === ID ? { ...q, thread: turns.map((a, n) => ({ id: `Q95${n}`, at: `2026-12-08T09:0${n}:00.000Z`, text: "Write it up", followUp: ID, answer: a })) } : q)) });
const draw = (state: Any) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m, idea: state.ideas.find((i: Any) => i.id === ID), fresh: false, view: "idea", setView: () => {}, about: false, setAbout: () => {}, pickIdea: () => {}, newIdea: () => {}, newTask: () => {}, open: (t: unknown) => calls.push(["open", t]) } as unknown as ShapeValue }, createElement(IdeaChat))));
const card = (on = "Q950") => $(`.chat-transcript [data-build-guide=${on}]`)!;
const buttons = (el: HTMLElement) => [...el.querySelectorAll(".study-acts button")].map(b => b.textContent);

describe("a build guide in its answer", () => {
  it("is a card of its own between the agent's words and its options, with Queue, Refine and Discard", async () => {
    await draw(board([guided("The folding rail")]));
    expect(card().textContent).toContain("a rail that folds");
    expect(card().textContent).not.toMatch(/Here it is|Keep it/);
    expect(card().closest("[data-message]")!.textContent).toMatch(/Here it is\..*The folding rail.*Keep it/s);
    expect(buttons(card())).toEqual(["Queue", "Refine", "Discard"]);
  });
  it("Queue and Discard go in one press, naming the words shown", async () => {
    await draw(board([guided("The folding rail")]));
    await press(card().querySelector("[data-guide-queue]"));
    await press(card().querySelector("[data-guide-discard]"));
    expect(did("queueGuide")).toEqual([["queueGuide", ID, "Q950", "a".repeat(16)]]);
    expect(did("discardGuide")).toEqual([["discardGuide", ID, "Q950", "a".repeat(16)]]);
  });
  it("one the board refuses says why and that nothing changed", async () => {
    answer = { ok: false, error: "This build guide was discarded" };
    await draw(board([guided("The folding rail")]));
    await press(card().querySelector("[data-guide-queue]"));
    expect(card().querySelector("[data-guide-refused]")!.textContent).toBe("This build guide was discarded. Nothing changed.");
  });
  it("Refine asks for words, then sends them as a message in the chat", async () => {
    answer = true;
    await draw(board([guided("The folding rail")]));
    await press(card().querySelector("[data-guide-refine]"));
    expect(card().querySelector<HTMLButtonElement>("[data-refine-send]")!.disabled).toBe(true);
    await typeIn(card().querySelector("[data-refine] textarea"), "Make it slide");
    await press(card().querySelector("[data-refine-send]"));
    expect(did("respond")).toEqual([["respond", ID, "On the build guide “The folding rail”: Make it slide"]]);
    expect(card().querySelector("[data-refine]")).toBeNull();
  });
  it("only the newest has Queue; the one before it says so, and can still be discarded", async () => {
    await draw(board([guided("The folding rail"), guided("The sliding rail", {}, "b".repeat(16))]));
    expect([buttons(card("Q950")), card("Q950").querySelector("[data-guide-stands]")!.textContent]).toEqual([["Discard"], "Replaced by a newer guide"]);
    expect(buttons(card("Q951"))).toEqual(["Queue", "Refine", "Discard"]);
  });
  it("once queued: no Queue and no Discard, and its cards as they go; one written after says it changed", async () => {
    const track = { Cards: [{ text: "T7 The fold", open: { kind: "card", id: "T7" } }], Build: [{ text: "T7 The fold", line: "building", open: { kind: "card", id: "T7" } }] };
    const idea = { guideBuild: { landed: 0, total: 1, cards: ["T7"] }, cards: ["T7"], track };
    await draw(board([guided("The folding rail", { queued: NOW })], idea));
    expect(buttons(card())).toEqual(["Refine"]);
    expect(card().querySelector("[data-guide-stands]")!.textContent).toBe("QueuedBuilding 0 of 1");
    expect($$(".chat-transcript [data-guide-cards] [data-idea-item]").map(e => e.textContent)).toEqual(["T7 The foldbuilding"]);
    await press($(".chat-transcript [data-guide-cards] button"));
    expect(did("open")).toEqual([["open", { kind: "card", id: "T7" }]]);
    await draw(board([guided("The folding rail", { queued: NOW }), guided("The sliding rail", {}, "b".repeat(16))], idea));
    expect(card("Q951").querySelector("[data-guide-stands]")!.textContent).toBe("Changed since it was queued");
    expect(buttons(card("Q951"))).toEqual(["Queue", "Refine", "Discard"]);
    // the queued one keeps its cards as they go, and the list's one row, the changed guide's, has them too
    expect(card("Q950").querySelector("[data-guide-stands]")!.textContent).toBe("QueuedBuilding 0 of 1");
    expect($$(".chat-transcript [data-guide-cards]")).toHaveLength(1);
    await press($("[data-answer-toggle]"));
    const row = $("[data-answer-list] [data-build-guide]")!;
    expect(row.querySelector("[data-guide-stands]")!.textContent).toBe("Changed since it was queuedThe one queued: Building 0 of 1");
    expect(row.querySelector("[data-guide-cards]")!.textContent).toContain("T7 The fold");
    expect(buttons(row)).toEqual(["Read", "Queue", "Refine", "Discard"]);
  });
  it("its cards are in number order, so none changes place as it starts", async () => {
    const items = ["T12 The hinge", "T7 The fold", "T9 The rail"].map(text => ({ text, open: { kind: "card", id: text.split(" ")[0] } }));
    await draw(board([guided("The folding rail", { queued: NOW })], { guideBuild: { landed: 0, total: 3, cards: ["T12", "T7", "T9"] }, cards: ["T12", "T7", "T9"], track: { Cards: items, Build: [{ ...items[2], line: "building" }] } }));
    expect($$(".chat-transcript [data-guide-cards] [data-idea-item]").map(e => e.textContent!.slice(0, 3).trim())).toEqual(["T7", "T9", "T12"]);
  });
  it("one discarded is a line, and the words round it stay", async () => {
    const state = (apply as Any)(board([guided("The folding rail")]), { kind: "guide-discard", id: ID, on: "Q950", digest: "a".repeat(16) }, NOW).state;
    await draw(state);
    expect($(".chat-transcript [data-guide-discarded]")!.textContent).toBe("The build guide “The folding rail” was discarded.");
    expect($("[data-message-id=Q950-answer]")!.textContent).toMatch(/Here it is\..*Keep it/s);
    expect($("[data-message-id=Q950-answer]")!.textContent).not.toContain("rail that folds");
  });
});

describe("an answer's options in an idea's chat (target 4)", () => {
  it("a Task: one makes nothing: it is one of the replies; a Study: one still makes its study", async () => {
    await draw(board([{ at: NOW, text: "Two ways.\n\nOptions:\na. Task: Fold the rail\nb. Study: Compare two rails" }]));
    const row = (l: string) => $(`.chat-transcript [data-message-id=Q950-answer] [data-option-row=${l}]`)!;
    expect(row("a").closest("ol")!.getAttribute("aria-label")).toBe("Reply with");
    await press(row("a").querySelector("button"));
    expect([did("makeTask"), did("respond").map(c => c.slice(1, 3))]).toEqual([[], [[ID, "a. Task: Fold the rail"]]]);
    await press(row("b").querySelector("button"));
    expect(did("makeStudy")).toHaveLength(1);
  });
});

describe("its row in the list at the top", () => {
  it("counts as one to answer until it is queued, and has the same buttons with Read", async () => {
    await draw(board([guided("The folding rail")]));
    expect($("[data-answer-toggle]")!.textContent).toContain("1 build guide");
    expect($("[data-answer-toggle]")!.textContent).toContain("1 to answer");
    await press($("[data-answer-toggle]"));
    const row = $("[data-answer-list] [data-build-guide]")!;
    expect(row.textContent).toContain("The folding rail");
    expect(row.textContent).not.toContain("rail that folds");
    expect(buttons(row)).toEqual(["Read", "Queue", "Refine", "Discard"]);
    await press(row.querySelector("[data-guide-queue]"));
    expect(did("queueGuide")).toHaveLength(1);
  });
});

describe("what a press shows at once (apply.mjs)", () => {
  const queue = (s: Any, on = "Q950", digest = "a".repeat(16)) => (apply as Any)(s, { kind: "guide-queue", id: ID, on, digest }, NOW);
  const guide = (s: Any, n = 0) => s.questions.find((q: Any) => q.id === ID).thread[n].answer.guide;
  it("Queue marks it queued, once, and the idea says its tasks are being written", () => {
    const { state } = queue(board([guided("The folding rail")], { build: undefined, you: undefined }));
    expect(guide(state).queued).toBe(NOW);
    expect(state.ideas.find((i: Any) => i.id === ID)).toMatchObject({ state: "active", badge: "Tasks being written", guideBuild: { total: 0 } });
    const again = queue(state).state;
    expect(again.ideas.find((i: Any) => i.id === ID).events.filter((e: Any) => /guide queued/.test(e.text))).toHaveLength(1);
  });
  it("refuses what the server refuses: changed words, an older guide, one queued already for Discard", () => {
    const two = board([guided("The folding rail"), guided("The sliding rail", {}, "b".repeat(16))]);
    expect(queue(two).error).toMatch(/newer build guide/);
    expect(queue(two, "Q951").error).toMatch(/has changed since/);
    const { state } = queue(two, "Q951", "b".repeat(16));
    expect((apply as Any)(state, { kind: "guide-discard", id: ID, on: "Q951", digest: "b".repeat(16) }, NOW).error).toMatch(/is queued/);
  });
});

it("the thread's arrows are gone while one of an answer's buttons is under them, and back once it isn't", async () => {
  let top = 100; // the button's; the arrows are at 90 to 110
  const own = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) { const y = this.matches("[data-chat-jumps]") ? 90 : top; return { left: 0, right: 80, top: y, bottom: y + 20 } as DOMRect; };
  try {
    await act(async () => root.render(createElement("div", null,
      createElement("div", { "data-chat-scroll": "" }, createElement("div", { className: "study-acts" }, createElement("button", null, "Approve"))),
      createElement(Jumps, { behind: true, above: true, toEnd: () => {}, toReply: () => {} }))));
    const over = () => $("[data-chat-jumps]")!.hasAttribute("data-over"), scroll = (to: number) => act(async () => { top = to; $("[data-chat-scroll]")!.dispatchEvent(new Event("scroll")); });
    expect(over()).toBe(true);
    await scroll(200); expect(over()).toBe(false);
    await scroll(75); expect(over()).toBe(true);
  } finally { Element.prototype.getBoundingClientRect = own; }
});
