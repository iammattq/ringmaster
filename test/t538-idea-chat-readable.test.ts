// @vitest-environment jsdom
// T868: an idea's chat you can read (board/src/ly1/shape/IdeaChat.tsx): a plain transcript with one reply box, no tool
// buttons and no Park or Drop (they are asked for, T864), a "…" menu with the Fable review and Summarize to doc, a
// half-written reply and its images kept for each idea, and a screen reader told when a reply ends.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftKey } from "../core/board/reload.mjs";
import { ShapeContext, type ShapeValue, type Started } from "../board/src/ly1/shape/context";
import { draftId, IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const calls: unknown[][] = [];
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const value = (state: Any, id?: string, over: Partial<ShapeValue> = {}) => ({ state, m, idea: id ? state.ideas.find((i: Any) => i.id === id) : undefined, fresh: false, newIdea: () => {}, newAsked: 0,
  about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, ...over }) as unknown as ShapeValue;
const Host = ({ v }: { v: ShapeValue }) => {
  const [started, setStarted] = useState<Started | null>(null);
  return createElement(ShapeContext.Provider, { value: { ...v, started, setStarted } }, createElement(IdeaChat));
};
const draw = (v: ShapeValue) => act(async () => root.render(createElement(Host, { v })));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const click = (el: HTMLElement | undefined | null) => act(async () => { el!.click(); });
const box = () => $("[data-chat-composer] textarea") as HTMLTextAreaElement | null;
const type = (el: HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const words = () => $$("button").map(b => b.textContent!.trim());
const said = () => $("[data-chat-said]");
/** `state` with question `id`'s last turn changed */
const withLast = (state: Any, id: string, f: (turn: Any) => void) => {
  const s = structuredClone(state), q = s.questions.find((x: Any) => x.id === id);
  f(q.thread?.at(-1) ?? q);
  return s;
};

describe("T868: a plain transcript with one reply box", () => {
  it("the chat is one Transcript: each turn an article named by its speaker; one box", async () => {
    await draw(value(chat, "Q925"));
    const log = $("[data-pane=chat] [role=log]")!;
    expect(log).not.toBeNull();
    const turns = [...log.querySelectorAll("article")];
    expect(turns.length).toBeGreaterThanOrEqual(4);
    for (const t of turns) expect(document.getElementById(t.getAttribute("aria-labelledby")!)!.textContent).toBeTruthy();
    expect(turns[0].hasAttribute("data-own")).toBe(true);
    expect(turns[1].hasAttribute("data-own")).toBe(false);
    expect(new Set($$("[id]").map(e => e.id)).size).toBe($$("[id]").length);
    expect($$("[data-pane=chat] textarea, [data-chat-composer] textarea").length).toBe(1);
  });
  for (const [id, kind] of [["Q925", "active"], ["Q910", "parked"], ["Q909", "done"]] as const) {
    it(`no Park, Drop or tool button in an idea's chat (${kind})`, async () => {
      await draw(value(chat, id));
      expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe(kind);
      for (const gone of ["[data-park]", "[data-drop]", "[data-chat-tools]", "[data-start-job]", "[data-make-task]"]) expect($(gone), gone).toBeNull();
      for (const gone of ["Park", "Drop", "Start a job", "Make a task"]) expect(words(), gone).not.toContain(gone);
    });
  }
  it("a parked idea keeps Pick up, beside its open box", async () => {
    await draw(value(chat, "Q910"));
    expect(box()!.disabled).toBe(false);
    expect($("[data-chat-rest]")!.textContent).toBe("Parked: waits for netcodePick up");
    await click($("[data-pick-up]"));
    expect(calls.at(-1)).toEqual(["pickUpIdea", "Q910", ["T530"]]);
  });
});

describe("T868: the … menu", () => {
  const items = () => $$("[role=menuitem]");
  it("closed until pressed; the Fable review with its limit, then Summarize to doc; nothing else", async () => {
    await draw(value(chat, "Q925"));
    expect(items()).toEqual([]);
    const more = $("[data-chat-more]")!;
    expect(more.getAttribute("aria-label") ?? more.textContent).toBe("More");
    await click(more);
    expect(items().length).toBe(2);
    expect(items()[0].textContent).toMatch(/Fable review.*\$/);
    expect(items()[1].textContent).toContain("Summarize to doc");
    await click(items()[1]);
    expect(calls.at(-1)).toEqual(["summarize", "Q925"]);
    expect(more.getAttribute("aria-expanded")).toBe("false"); // (its exit fades: the items go after it)
  });
  it("the review starts from its item", async () => {
    await draw(value(chat, "Q925"));
    await click($("[data-chat-more]"));
    await click(items()[0]);
    expect(calls.some(c => /review/i.test(String(c[0])) && c[1] === "Q925")).toBe(true);
  });
  it("a parked idea has none: Pick up comes first", async () => {
    await draw(value(chat, "Q910"));
    expect($("[data-chat-more]")).toBeNull();
  });
});

describe("T868: a half-written reply is kept", () => {
  const images = (id: string) => draftKey("ideas-chat", draftId(id) + "#images");
  it("its words and its images, over another idea and a visit to the list", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    await draw(value(chat, "Q925"));
    await type(box()!, "half a thought");
    await act(async () => root.render(null));
    localStorage.setItem(images("Q925"), "attachments/a.png\nattachments/b.png");
    await draw(value(chat, "Q924"));
    expect(box()!.value).toBe("");
    expect($$("[data-response-input] img").length).toBe(0);
    await draw(value(chat, "Q925"));
    expect(box()!.value).toBe("half a thought");
    expect($$("[data-response-input] img").length).toBe(2);
    await act(async () => root.render(null)); // the list
    await draw(value(chat, "Q925"));
    expect(box()!.value).toBe("half a thought");
    expect($$("[data-response-input] img").length).toBe(2);
    await enter();
    expect(calls.at(-1)).toEqual(["respond", "Q925", "half a thought", ["attachments/a.png", "attachments/b.png"]]);
    expect(localStorage.getItem(images("Q925"))).toBeNull();
    expect($$("[data-response-input] img").length).toBe(0);
  });
  for (const since of ["a newer thought", ""]) {
    it(`a send that fails after its idea was left ${since ? "never replaces what was typed since" : "puts the words and images back"}`, async () => {
      vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
      const kept = () => localStorage.getItem(draftKey("ideas-chat", draftId("Q925")));
      localStorage.setItem(draftKey("ideas-chat", draftId("Q925")), "the first thought");
      localStorage.setItem(images("Q925"), "attachments/a.png");
      let end!: (went: boolean) => void;
      const slow = new Proxy({}, { get: (_, name) => () => (name === "respond" ? new Promise<boolean>(r => { end = r; }) : Promise.resolve(true)) });
      await draw(value(chat, "Q925", { m: slow } as Partial<ShapeValue>));
      await enter();
      expect(kept() ?? "").toBe("");
      await draw(value(chat, "Q924"));
      if (since) {
        localStorage.setItem(images("Q925"), "attachments/b.png");
        await draw(value(chat, "Q925"));
        await type(box()!, since);
      }
      await act(async () => { end(false); });
      expect(kept()).toBe(since || "the first thought");
      expect(localStorage.getItem(images("Q925"))).toBe(since ? "attachments/b.png" : "attachments/a.png");
    });
  }
});

describe("T868: a screen reader hears that a reply ended", () => {
  it("empty at first, says who replied when the answer lands, emptied by the next send; outside the transcript", async () => {
    const waiting = withLast(chat, "Q925", t => { delete t.answer; });
    await draw(value(waiting, "Q925"));
    expect(said()!.getAttribute("role")).toBe("status");
    expect(said()!.className).toContain("sr-only");
    expect(said()!.closest("[role=log]")).toBeNull();
    expect(said()!.textContent).toBe("");
    await draw(value(chat, "Q925"));
    expect(said()!.textContent).toMatch(/^\S.* has replied$/);
    await type(box()!, "and then?");
    await enter();
    expect(said()!.textContent).toBe("");
  });
  it("an answer already there says nothing, nor does picking another idea", async () => {
    await draw(value(chat, "Q925"));
    expect(said()!.textContent).toBe("");
    await draw(value(chat, "Q924"));
    expect(said()!.textContent).toBe("");
  });
});
