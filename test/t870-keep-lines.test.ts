// @vitest-environment jsdom
// T870: pick up where you left off, and keep lines. An idea you return to opens on its summary with the older messages
// folded (IdeaChat.tsx); words selected in the chat are kept, with a note if you like, and can be reached and removed by
// keyboard (Highlights.tsx); This idea lists the topics with their kept lines (IdeaSide.tsx); a card says the idea's name
// and where it stands (IdeasList.tsx). The server's own tests of keeping a line are in idea-extras.test.ts (T864).
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue, type Started } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { ThisIdea } from "../board/src/ly1/shape/IdeaSide";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
const calls: unknown[][] = [];
const BOX = { x: 40, y: 40, left: 40, top: 40, right: 140, bottom: 60, width: 100, height: 20, toJSON() {} } as DOMRect;
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0;
  // jsdom lays nothing out, so a Range has no boxes there
  Object.assign(Range.prototype, { getBoundingClientRect: () => BOX, getClientRects: () => [BOX] });
});
afterEach(async () => { getSelection()?.removeAllRanges(); await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const ideaOf = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
const value = (state: Any, id?: string, over: Partial<ShapeValue> = {}) => ({ state, m, idea: id ? ideaOf(state, id) : undefined, fresh: false, newIdea: () => {}, newAsked: 0,
  about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, ...over }) as unknown as ShapeValue;
const Host = ({ v, of }: { v: ShapeValue; of: Any[] }) => {
  const [started, setStarted] = useState<Started | null>(null);
  return createElement(ShapeContext.Provider, { value: { ...v, started, setStarted } }, ...of.map((C, i) => createElement(C, { key: i })));
};
const draw = (v: ShapeValue, ...of: Any[]) => act(async () => root.render(createElement(Host, { v, of: of.length ? of : [IdeaChat] })));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const click = (el: HTMLElement | undefined | null) => act(async () => { el!.click(); });
const button = (words: string, within = document.body) => [...within.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(b => b.textContent!.trim() === words);
const rows = () => $$("[data-pane=chat] article").map(e => e.closest<HTMLElement>("[data-message-id]")!.dataset.messageId);

const Q = chat.questions.find(q => q.id === "Q925") as Any, TURN = Q.thread[0].id as string;
const ALL = ["Q925", "Q925-answer", TURN, `${TURN}-answer`];
/** the fixture with `more` on idea Q925 */
const withIdea = (more: object) => { const s = structuredClone(chat) as Any; Object.assign(ideaOf(s, "Q925"), more); return s; };
const SUMMARY = { at: "2026-12-07T14:30:00.000Z", upTo: Q.answer.at, text: "The fade rule holds up to six tiles.", decisions: [], topics: [{ on: "Q925", title: "The fade rule" }, { on: TURN, title: "Longer routes" }] };
const WORDS = Q.text.slice(0, 11) as string;
const KEPT = [{ id: "K1", at: "2026-12-07T14:40:00.000Z", on: "Q925", by: "you", text: WORDS, note: "start here" }];

/** the first words of message `id`, selected */
const select = (id: string) => {
  const p = $(`[data-message-id="${id}"] .type-prose, [data-message-id="${id}"] .prose, [data-message-id="${id}"] article > :last-child`)!;
  const text = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
  const r = document.createRange();
  r.setStart(text, 0); r.setEnd(text, WORDS.length);
  getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
  return p;
};
const selectByMouse = (id: string) => act(async () => {
  const p = select(id);
  for (const kind of ["pointerdown", "pointerup"]) p.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0 }));
  await new Promise(done => setTimeout(done)); // the selection is read just after the button comes up
});

describe("T870: an idea you return to", () => {
  it("opens on its summary: what it covers is folded, what came after is in sight; one tap shows the whole chat", async () => {
    await draw(value(withIdea({ summary: SUMMARY }), "Q925"));
    expect($("[data-chat-fold]")!.textContent).toContain(SUMMARY.text);
    expect(rows()).toEqual(ALL.slice(2));
    await click(button("Show the whole chat"));
    expect(rows()).toEqual(ALL);
    expect(button("Show the whole chat")).toBeUndefined();
  });
  it("without a summary it opens whole", async () => {
    await draw(value(chat, "Q925"));
    expect($("[data-chat-fold]")).toBeNull();
    expect(rows()).toEqual(ALL);
  });
  it("a summary that comes while the chat is open folds nothing under the reader", async () => {
    await draw(value(chat, "Q925"));
    await draw(value(withIdea({ summary: SUMMARY }), "Q925"));
    expect(rows()).toEqual(ALL);
  });
  it("an answer you haven't read is never folded, though the summary covers it", async () => {
    const all = { ...SUMMARY, upTo: "2026-12-07T15:00:00.000Z" }, unread = withIdea({ summary: all, unread: true });
    delete unread.questions.find((q: Any) => q.id === "Q925").read;
    await draw(value(unread, "Q925"));
    expect(rows()).toEqual(ALL.slice(2));
  });
});

describe("T870: a kept line", () => {
  const byTouch = () => { vi.stubGlobal("matchMedia", (q: string) => ({ matches: !/min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} })); vi.useFakeTimers(); };
  const type = (words: string) => act(async () => { const box = $("[data-keep-note] input") as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, words); box.dispatchEvent(new Event("input", { bubbles: true })); });
  const settled = () => act(async () => { document.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(400); });
  const noteBox = () => $("[data-keep-note] input") as HTMLInputElement | null;
  it("by touch, a note half written outlives a tap on the chat and a selection that comes back", async () => {
    byTouch();
    await draw(value(chat, "Q925"));
    select("Q925"); await settled();
    await click(button("Add a note", $("[data-selection-bar]")!));
    await type("half a note");
    await settled();
    getSelection()!.removeAllRanges();
    await click($('[data-message-id="Q925-answer"] article > :last-child'));
    expect(noteBox()?.value).toBe("half a note");
    await click(button("Cancel", $("[data-keep-note]")!));
    expect(noteBox()).toBeNull();
    expect(document.activeElement).toBe($('[data-message-id="Q925"] article'));
  });
  it("refused: the board's words are shown, and the note comes back to be kept again", async () => {
    byTouch();
    const refusing = new Proxy({}, { get: (_, name) => () => Promise.resolve(name === "keepLine" ? { ok: false, error: "No room for another line" } : true) });
    await draw(value(chat, "Q925", { m: refusing as Any }));
    select("Q925"); await settled();
    await click(button("Add a note", $("[data-selection-bar]")!));
    await type("start here");
    await click(button("Keep", $("[data-keep-note]")!));
    expect($("[data-keep-refused]")!.textContent).toBe("No room for another line");
    expect(noteBox()?.value).toBe("start here");
  });
  it("by keyboard: Shift and the arrows open the menu; Shift alone, over words already selected, doesn't", async () => {
    await draw(value(chat, "Q925"));
    const press = (k: string) => act(async () => { for (const [kind, key] of [["keydown", k], ["keyup", k], ["keyup", "Shift"]]) document.body.dispatchEvent(new KeyboardEvent(kind, { key, shiftKey: key !== "Shift", bubbles: true })); });
    select("Q925");
    await press("Tab");
    expect($("[role=menu]")).toBeNull();
    await press("ArrowRight");
    expect($("[role=menu]")).not.toBeNull();
  });
  it("a selection that starts at one message's very end is the next one's", async () => {
    await draw(value(chat, "Q925"));
    await act(async () => {
      const p = select("Q925-answer"), first = $('[data-message-id="Q925"] article > :last-child')!, r = getSelection()!.getRangeAt(0).cloneRange();
      r.setStart(first, first.childNodes.length); getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
      for (const kind of ["pointerdown", "pointerup"]) p.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0 }));
      await new Promise(done => setTimeout(done));
    });
    await click(button("Keep this line"));
    expect(calls.at(-1)).toMatchObject(["keepLine", "Q925", { on: "Q925", by: "answer" }]);
  });
  it("selected words open a menu, and Keep keeps them on their message", async () => {
    await draw(value(chat, "Q925"));
    await selectByMouse("Q925");
    await click(button("Keep this line"));
    expect(calls.at(-1)).toEqual(["keepLine", "Q925", { on: "Q925", by: "you", text: WORDS }]);
  });
  it("with a note", async () => {
    await draw(value(chat, "Q925"));
    await selectByMouse("Q925");
    await click(button("Keep with a note"));
    const box = $("[data-keep-note] input") as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "start here"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Keep", $("[data-keep-note]")!));
    expect(calls.at(-1)).toEqual(["keepLine", "Q925", { on: "Q925", by: "you", text: WORDS, note: "start here" }]);
  });
  it("by touch: a bar in the reply box's place, the box kept behind it", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: !/min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
    vi.useFakeTimers();
    await draw(value(chat, "Q925"));
    await act(async () => { select("Q925"); document.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(400); });
    expect($("[role=menu]")).toBeNull();
    expect($("[data-chat-composer] textarea")!.closest("[hidden]")).not.toBeNull();
    await click(button("Keep", $("[data-selection-bar]")!));
    expect(calls.at(-1)).toEqual(["keepLine", "Q925", { on: "Q925", by: "you", text: WORDS }]);
  });
  it("is there after a reload, once, and gone when removed", async () => {
    const act1 = apply(structuredClone(chat) as Any, { kind: "idea-keep", id: "Q925", on: "Q925", by: "you", text: WORDS, note: "start here" } as Any) as Any;
    const s = JSON.parse(JSON.stringify(act1.state ?? act1));
    const [line] = ideaOf(s, "Q925").kept;
    expect(line).toMatchObject({ on: "Q925", by: "you", text: WORDS, note: "start here" });
    await draw(value(s, "Q925"));
    expect($$("[data-kept]").map(e => e.dataset.kept)).toEqual([line.id]);
    const out = apply(s, { kind: "idea-unkeep", id: "Q925", line: line.id } as Any) as Any;
    expect(ideaOf(out.state ?? out, "Q925").kept ?? []).toEqual([]);
  });
  it("is reached and removed by keyboard: a button in its message, its words and note said, Remove in its menu", async () => {
    await draw(value(withIdea({ kept: KEPT }), "Q925"));
    const line = $('[data-message-id="Q925"] [data-kept=K1]')!;
    expect(line.tagName).toBe("BUTTON");
    expect(line.tabIndex).toBe(0);
    expect(line.textContent).toContain(WORDS);
    expect(line.textContent).toContain("start here");
    line.getBoundingClientRect = () => new DOMRect(10, 10, 200, 20); // (jsdom lays nothing out, and a menu needs a place)
    await click(line);
    expect($("[role=menu]")!.contains(document.activeElement)).toBe(true);
    await click(button("Remove"));
    expect(calls.at(-1)).toEqual(["unkeepLine", "Q925", "K1"]);
  });
});

describe("T870: Use as conclusion", () => {
  it("is gone from the chat", async () => {
    const s = structuredClone(chat) as Any;
    delete s.questions.find((q: Any) => q.id === "Q925").conclusion;
    await draw(value(s, "Q925"));
    expect(document.body.textContent).not.toMatch(/Use as conclusion|The conclusion/);
    expect($("[data-pick-mark], .chat-mark")).toBeNull();
  });
});

describe("T870: This idea's topics", () => {
  const about = { about: true };
  it("the topics in order, a kept line under the one it was said in; without topics, the kept lines alone; with neither, no part", async () => {
    await draw(value(withIdea({ summary: SUMMARY, kept: KEPT }), "Q925", about), ThisIdea);
    const part = $("[data-idea-part=topics]")!;
    const items = [...part.querySelectorAll<HTMLElement>("[data-outline] li")].filter(li => li.querySelector(":scope > button[class]"));
    expect(items.map(li => li.querySelector("button")!.textContent)).toEqual(["The fade rule", "Longer routes"]);
    expect(items[0].textContent).toContain(WORDS);
    expect(items[1].textContent).not.toContain(WORDS);
    await draw(value(withIdea({ kept: KEPT }), "Q925", about), ThisIdea);
    expect($("[data-idea-part=topics]")).toBeNull();
    expect($("[data-idea-part=kept]")!.textContent).toContain(WORDS);
    await draw(value(chat, "Q925", about), ThisIdea);
    expect($("[data-idea-part=topics], [data-idea-part=kept]")).toBeNull();
  });
  it("a topic takes you to its message, unfolding the chat; a kept line there is removed with its own button", async () => {
    await draw(value(withIdea({ summary: SUMMARY, kept: KEPT }), "Q925", about), IdeaChat, ThisIdea);
    expect(rows()).toEqual(ALL.slice(2));
    await click(button("The fade rule", $("[data-idea-part=topics]")!));
    expect(rows()).toEqual(ALL);
    expect(document.activeElement).toBe($('[data-message-id="Q925"] article'));
    await click($("[data-idea-part=topics] [data-kept-remove=K1]"));
    expect(calls.at(-1)).toEqual(["unkeepLine", "Q925", "K1"]);
  });
});

describe("T870: an idea's card", () => {
  it("says its name and where it stands; its title until it has a name; the search finds all three", async () => {
    await draw(value(withIdea({ name: "Fade rule", stand: "Waiting on a longer route" }), undefined, { fresh: true }), IdeasList);
    const card = () => $("[data-ideas] [data-id=Q925]");
    expect(card()!.textContent).toContain("Fade rule");
    expect(card()!.textContent).toContain("Waiting on a longer route");
    expect(card()!.textContent).not.toContain(Q.text);
    expect($("[data-ideas] [data-id=Q930]")!.textContent).toContain(ideaOf(chat, "Q930").title);
    const search = $("[data-ideas-search] input") as HTMLInputElement;
    for (const words of ["fade rule", "longer route", "sound"]) {
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, words); search.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(card(), words).not.toBeNull();
    }
  });
});
