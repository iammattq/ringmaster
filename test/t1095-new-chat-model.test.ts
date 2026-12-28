// @vitest-environment jsdom
// T1095: a new idea's box has the model picker a started idea has, and its pick goes with the first message; and the box
// itself, in a new idea and in every box ResponseInput draws: pictures over the words, a + at the left of the row under
// them, the model and send at its right. The sizes and reaches are checked in a real browser, by the card's own script.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBoard } from "../board/src/api";
import { useBoardModel } from "../board/src/model";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { ResponseInput } from "../board/src/ly1/QuestionThread";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
let posts: { body: Any; reply: (body: object) => Promise<void>; lose: () => Promise<void> }[] = [];
let uploads = 0, error: string | null = null, leave = () => {};

/** Ideas with New pressed, over the board's own model: `started` is the page's, so it outlives the chat, as in Shape. */
const Page = ({ on = true }: { on?: boolean }) => {
  const board = useBoard();
  error = board.error;
  return board.state ? createElement(Chat, { board, on }) : null;
};
const Chat = ({ board, on }: { board: ReturnType<typeof useBoard>; on: boolean }) => {
  const m = useBoardModel(board, board.state!, null);
  const [started, setStarted] = useState<Any>(null);
  leave = () => setStarted(null); // another idea picked: Shape's pickIdea
  const value = { state: board.state, m, idea: undefined, fresh: true, newIdea: () => {}, newAsked: 0, about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, started, setStarted };
  return createElement(ShapeContext.Provider, { value: value as unknown as ShapeValue }, on ? createElement(IdeaChat) : null);
};
const tick = () => act(async () => { await new Promise(r => setTimeout(r)); });
const show = async (on = true) => { await act(async () => { root.render(createElement(Page, { on })); }); await tick(); await tick(); };

beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  localStorage.clear(); posts = []; uploads = 0; error = null;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
  vi.stubGlobal("WebSocket", class { readyState = 0; close() {} send() {} });
  vi.stubGlobal("fetch", (url: string, init?: { body: string }) => {
    if (String(url).includes("/api/upload")) return Promise.resolve(new Response(JSON.stringify({ ok: true, image: `attachments/u${++uploads}.png` })));
    if (!String(url).includes("/api/action")) return Promise.resolve(new Response(JSON.stringify(chat)));
    return new Promise<Response>((ok, no) => posts.push({ body: JSON.parse(init!.body),
      reply: b => act(async () => { ok(new Response(JSON.stringify(b))); await new Promise(r => setTimeout(r)); }),
      lose: () => act(async () => { no(Object.assign(new Error("no answer"), { name: "TimeoutError" })); await new Promise(r => setTimeout(r)); }) }));
  });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const click = (el?: HTMLElement | null) => act(async () => { el!.click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
const picker = () => $<HTMLButtonElement>("[data-chat-composer=new] [data-model-picker]");
const pick = async (i: number) => { await click(picker()); await click(rows()[i]); };
const box = () => $<HTMLTextAreaElement>("textarea")!;
const type = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text); box().dispatchEvent(new Event("input", { bubbles: true })); });
const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const png = () => new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
const paste = async (n = 1) => {
  const e = new Event("paste", { bubbles: true, cancelable: true }), files = Array.from({ length: n }, png);
  Object.defineProperty(e, "clipboardData", { value: { items: files.map(f => ({ kind: "file", getAsFile: () => f })), getData: () => "" } });
  await act(async () => { box().focus(); box().dispatchEvent(e); });
  await tick(); await tick();
};
const pictures = () => [...document.querySelectorAll("[data-chat-box] ul img")];
const add = () => $<HTMLButtonElement>('button[aria-label="Add image"]');
const questions = () => posts.filter(x => x.body.kind === "question");

describe("a new idea's model", () => {
  it("is Opus at first, from the menu a started idea has", async () => {
    await show();
    expect(picker()?.textContent).toBe("Opus");
    expect(picker()?.getAttribute("aria-label")).toBe("Model: Opus");
    await click(picker());
    expect(rows().map(r => r.querySelector("[data-model-name]")?.textContent)).toEqual(["Opus", "Sonnet", "Fable"]);
    expect(rows().map(r => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });
  it("left as it is, or picked again, sends what a new idea sent before", async () => {
    await show();
    await pick(0);
    await type("Should each wire hum?");
    await enter();
    const { featurePick, text, brainstorm, kind } = questions()[0].body;
    expect({ kind, text, brainstorm }).toEqual({ kind: "question", text: "Should each wire hum?", brainstorm: true });
    expect(featurePick).toBeUndefined();
    expect(box().placeholder).toBe("Waiting for Opus…");
  });
  it("goes with the first message, and the wait names it; the next new idea is on Opus again", async () => {
    await show();
    await pick(1);
    expect(picker()?.textContent).toBe("Sonnet");
    await type("Should each wire hum?");
    await enter();
    expect(questions().map(x => x.body.featurePick)).toEqual([{ agent: "claude", model: "sonnet" }]);
    expect(box().placeholder).toBe("Waiting for Sonnet…");
    expect($("[data-waiting-line]")?.textContent).toBe("Waiting for Sonnet…");
    expect(picker()?.textContent).toBe("Sonnet");
    expect(picker()?.disabled).toBe(true);
    expect(Object.keys(localStorage).filter(k => k.includes("idea-chat-new"))).toEqual([]);
  });
  it("is kept with the words through leaving the page and coming back", async () => {
    await show();
    await pick(2);
    await type("Half a thought");
    await show(false);
    await show();
    expect([box().value, picker()?.textContent]).toEqual(["Half a thought", "Fable"]);
  });
  it.each([["the network lost", (x: Any) => x.lose(), null], ["the server refused", (x: Any) => x.reply({ ok: false, error: "Only the PM answers here." }), "Only the PM answers here."]])("comes back with the words and the picture after a send %s", async (_, end, why) => {
    await show();
    await pick(1);
    await type("Should each wire hum?");
    await paste();
    await enter();
    expect(questions()[0].body).toMatchObject({ images: ["attachments/u1.png"], featurePick: { agent: "claude", model: "sonnet" } });
    expect([box().value, pictures().length]).toEqual(["", 0]);
    await end(questions()[0]);
    expect([box().value, pictures().length, picker()?.textContent, picker()?.disabled]).toEqual(["Should each wire hum?", 1, "Sonnet", false]);
    if (why) expect(error).toContain(why);
  });
  it("comes back too when the send failed while the page was elsewhere", async () => {
    await show();
    await pick(1);
    await type("Should each wire hum?");
    await enter();
    await show(false);
    await questions()[0].lose();
    await show();
    expect([box().value, picker()?.textContent]).toEqual(["Should each wire hum?", "Sonnet"]);
  });
  it("of a send that failed leaves the model picked since for other words", async () => {
    await show();
    await pick(2);
    await type("Should each wire hum?");
    await enter();
    await act(async () => leave());
    await pick(1);
    await type("Another thought");
    await questions()[0].lose();
    expect([box().value, picker()?.textContent]).toEqual(["Another thought", "Sonnet"]);
  });
});

describe("the box", () => {
  const Reply = ({ off = false, tools = false }: { off?: boolean; tools?: boolean }) => {
    const [text, setText] = useState("");
    return createElement(ResponseInput, { id: "r", text, setText, off, setSending: () => {}, placeholder: "Respond…", respond: async () => true, ...(tools ? { tools: createElement("button", { "data-tool": "" }, "Opus") } : {}) });
  };
  const draw = (which: string) => (which === "new" ? show() : act(async () => { root.render(createElement(Reply, { tools: which === "chat" })); }));

  it.each(["new", "chat", "thread"])("holds the pictures, the words, a + and send, with nothing under it (%s)", async which => {
    await draw(which);
    const b = $("[data-chat-box]")!;
    expect(b.contains(box())).toBe(true);
    expect(b.contains(add())).toBe(true);
    expect(b.contains($('button[aria-label="Send"]'))).toBe(true);
    expect(!!b.querySelector("[data-model-picker], [data-tool]")).toBe(which !== "thread");
    expect(b.nextElementSibling).toBeNull();
    expect(document.body.textContent).not.toContain("or paste one");
    await paste();
    expect(pictures()).toHaveLength(1);
    expect(pictures()[0].compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click($('button[aria-label="Remove image 1"]'));
    expect(pictures()).toHaveLength(0);
  });
  it("takes a drop anywhere on it", async () => {
    await draw("thread");
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [png()] } });
    await act(async () => { box().dispatchEvent(drop); });
    await tick();
    expect(pictures()).toHaveLength(1);
  });
  it("at four says so beside the +, and a fifth says why it isn't added", async () => {
    await draw("thread");
    await paste(4);
    expect(add()?.disabled).toBe(true);
    expect($("[data-chat-box]")?.textContent).toContain("4 images, the most");
    await paste();
    expect(pictures()).toHaveLength(4);
    expect($("[data-chat-box] [role=alert]")?.textContent).toBe("A response holds 4 images at most");
  });
  it.each(["new", "chat"])("over the limit says so, with send greyed until it fits (%s)", async which => {
    await draw(which);
    const send = () => $<HTMLButtonElement>('button[aria-label="Send"]');
    await type("a".repeat(2001));
    expect($("[data-chat-box]")?.textContent).toContain("the most is 2,000");
    expect(send()?.disabled).toBe(true);
    await type("a".repeat(2000));
    expect(send()?.disabled).toBe(false);
  });
  it("off, keeps the same field with no + and takes no picture", async () => {
    await draw("chat");
    const was = box();
    await act(async () => { root.render(createElement(Reply, { off: true, tools: true })); });
    expect(box()).toBe(was);
    expect(add()).toBeNull();
    expect($("[data-tool]")).toBeTruthy();
    await paste();
    expect(uploads).toBe(0);
  });
});
