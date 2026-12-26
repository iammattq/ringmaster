// @vitest-environment jsdom
// T900: an idea's chat has a model picker under its reply box (Opus, Sonnet, Fable) and New chat in its head; For you
// isn't on the Ideas section. That a pick is kept and used is t900-idea-model.test.ts's; the send button's size and the
// phone's layout are board/e2e/t900.mjs's, in a real browser.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBoard } from "../board/src/api";
import { useBoardModel } from "../board/src/model";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import * as Shape from "../board/src/ly1/shape/Shape";
import { QuestionThread } from "../board/src/ly1/QuestionThread";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
const calls: unknown[][] = [];
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const AT = "2026-12-23T10:00:00.000Z";
const idea = (chat as Any).ideas.find((i: Any) => i.from === "brainstorm" && i.state === "active");
const turn = (id: string, more: object = {}) => ({ id, at: AT, text: "And then?", followUp: idea.id, answer: { at: AT, text: "It could." }, ...more });
const asked = (more: object = {}) => ({ id: idea.id, at: AT, text: "Should each wire hum?", brainstorm: true, answer: { at: AT, text: "It could." }, thread: [turn("Q9001")], ...more });
const draw = (q: object, over: Partial<ShapeValue> = {}) => act(async () => {
  const state = { ...(chat as Any), questions: [...(chat as Any).questions.filter((x: Any) => x.id !== idea.id), q] };
  const value = { state, m, idea, fresh: false, newIdea: (...a: unknown[]) => calls.push(["newIdea", ...a]), newAsked: 0, about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, started: null, setStarted: () => {}, ...over };
  root.render(createElement(ShapeContext.Provider, { value: value as unknown as ShapeValue }, createElement(IdeaChat)));
});
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const click = (el?: HTMLElement | null) => act(async () => { el!.click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];

describe("the model picker", () => {
  it("names Opus until one is picked, and offers Opus, Sonnet and Fable, each with a line", async () => {
    await draw(asked());
    const b = $("[data-chat-composer] [data-model-picker]");
    expect(b?.textContent).toBe("Opus");
    expect(b?.getAttribute("aria-label")).toBe("Model: Opus");
    await click(b);
    expect(rows().map(r => r.querySelector("[data-model-name]")?.textContent)).toEqual(["Opus", "Sonnet", "Fable"]);
    for (const r of rows()) expect(r.querySelector("[data-model-line]")?.textContent).toMatch(/\w/);
    expect(rows().map(r => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });
  it("sends the pick for this idea, and shows the idea's own", async () => {
    await draw(asked());
    await click($("[data-model-picker]"));
    await click(rows()[1]);
    expect(calls).toContainEqual(["setIdeaModel", idea.id, "sonnet"]);
    await draw(asked({ chatModel: "sonnet" }));
    expect($("[data-model-picker]")?.textContent).toBe("Sonnet");
  });
  it("sends Opus too when nothing was picked: an older idea's session may be on another model", async () => {
    await draw(asked());
    await click($("[data-model-picker]"));
    await click(rows()[0]);
    expect(calls).toContainEqual(["setIdeaModel", idea.id, "opus"]);
  });
  it("can be set while a reply is on its way, for the next one", async () => {
    await draw(asked({ thread: [turn("Q9001", { answer: undefined })] }));
    expect(($("[data-model-picker]") as HTMLButtonElement).disabled).toBe(false);
  });
  it("shows the model a Feature was started with", async () => {
    await draw(asked({ featurePick: { agent: "claude", model: "fable" } }));
    expect($("[data-model-picker]")?.textContent).toBe("Fable");
  });
  it("isn't on an idea Codex answers, on a new idea, or on a question's thread", async () => {
    await draw(asked({ featurePick: { agent: "codex", model: "gpt-6.3-astra" } }));
    expect($("[data-reply-box]")).toBeTruthy();
    expect($("[data-model-picker]")).toBeNull();
    await draw(asked(), { fresh: true });
    expect($("[data-chat-composer=new]")).toBeTruthy();
    expect($("[data-model-picker]")).toBeNull();
    await act(async () => root.render(createElement(QuestionThread, { q: asked({ brainstorm: undefined }) as Any })));
    expect($("[data-model-picker]")).toBeNull();
  });
});

describe("a pick on its way (the board's own model, over a fetch each test answers)", () => {
  const OPTIONS = "Two ways.\n\nOptions:\na. Hum\nb. Stay quiet";
  let posts: { body: Any; reply: (body: object) => Promise<void>; lose: () => Promise<void> }[] = [];
  const stateOf = (more: object = {}) => ({ ...(chat as Any), questions: [...(chat as Any).questions.filter((x: Any) => x.id !== idea.id), asked({ thread: [turn("Q9001", { answer: { at: AT, text: OPTIONS } })], ...more })] });
  const Page = () => {
    const board = useBoard();
    return board.state ? createElement(Chat, { board }) : null;
  };
  const Chat = ({ board }: { board: ReturnType<typeof useBoard> }) => {
    const real = useBoardModel(board, board.state!, null);
    const value = { state: board.state, m: real, idea, fresh: false, newIdea: () => {}, newAsked: 0, about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, started: null, setStarted: () => {} };
    return createElement(ShapeContext.Provider, { value: value as unknown as ShapeValue }, createElement(IdeaChat));
  };
  beforeEach(async () => {
    posts = [];
    vi.stubGlobal("WebSocket", class { readyState = 0; close() {} send() {} });
    vi.stubGlobal("fetch", (url: string, init?: { body: string }) => {
      if (!String(url).includes("/api/action")) return Promise.resolve(new Response(JSON.stringify(stateOf())));
      return new Promise<Response>((ok, no) => posts.push({ body: JSON.parse(init!.body),
        reply: b => act(async () => { ok(new Response(JSON.stringify(b))); await new Promise(r => setTimeout(r)); }),
        lose: () => act(async () => { no(Object.assign(new Error("no answer"), { name: "TimeoutError" })); await new Promise(r => setTimeout(r)); }) }));
    });
    await act(async () => { root.render(createElement(Page)); await new Promise(r => setTimeout(r)); });
    await act(async () => { await new Promise(r => setTimeout(r)); });
  });
  afterEach(() => vi.unstubAllGlobals());
  const pick = async (i: number) => { await click($("[data-model-picker]")); await click(rows()[i]); };
  const picker = () => $("[data-model-picker]")?.textContent;
  const box = () => $("textarea[data-reply-box]") as HTMLTextAreaElement;
  const type = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text); box().dispatchEvent(new Event("input", { bubbles: true })); });
  const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const sendButton = () => $("[data-chat-composer] button[aria-label=Send]") as HTMLButtonElement;
  const picks = () => posts.filter(x => x.body.kind === "idea-model"), replies = () => posts.filter(x => x.body.followUp);

  it("goes back to the last model the board took when the board refuses it or never answers", async () => {
    await pick(2);
    expect(picker()).toBe("Fable");
    await picks()[0].reply({ ok: false, error: "The board is updating." });
    expect(picker()).toBe("Opus");
    expect(document.body.textContent).not.toContain("Your answer didn't go");
    await pick(1);
    await picks()[1].reply({ ok: true, state: stateOf({ chatModel: "sonnet" }) });
    await pick(2);
    await picks()[2].lose();
    expect(picker()).toBe("Sonnet");
  });
  it("with two on their way and both lost, goes back to the model from before them; a later one isn't undone by an earlier one's loss", async () => {
    await pick(1);
    await pick(2);
    expect(picks().map(x => x.body.model)).toEqual(["sonnet", "fable"]);
    await picks()[0].lose();
    expect(picker()).toBe("Fable");
    await picks()[1].lose();
    expect(picker()).toBe("Opus");
  });
  it.each([["taken", { ok: true, state: stateOf({ chatModel: "fable" }) }, "Fable"], ["refused", { ok: false, error: "no" }, "Opus"]])("holds Send, Enter and the answer's options until it is %s, and typing goes on", async (_, answer, model) => {
    await pick(2);
    expect(box().disabled).toBe(false);
    await type("Make it hum");
    expect(box().value).toBe("Make it hum");
    expect(sendButton().disabled || sendButton().getAttribute("aria-disabled") === "true").toBe(true);
    await click(sendButton());
    await enter();
    expect($("[data-reply-options]")?.closest("[inert]")).toBeTruthy();
    expect(replies()).toEqual([]);
    await picks()[0].reply(answer);
    expect(picker()).toBe(model);
    expect($("[data-reply-options]")).toBeTruthy();
    expect($("[data-reply-options]")?.closest("[inert]")).toBeNull();
    expect(box().value).toBe("Make it hum");
    await click(sendButton());
    expect(replies().map(x => x.body.text)).toEqual(["Make it hum"]);
  });
  it("still holds Send when both of two picks aren't in yet", async () => {
    await pick(1);
    await pick(2);
    await type("Go");
    await picks()[0].reply({ ok: false, error: "no" });
    await enter();
    expect(replies()).toEqual([]);
    await picks()[1].reply({ ok: true, state: stateOf({ chatModel: "fable" }) });
    await enter();
    expect(replies()).toHaveLength(1);
  });
});

describe("who answered", () => {
  it("names each answer by the model it was asked of, not by the pick now", async () => {
    await draw(asked({ chatModel: "fable", thread: [turn("Q9001"), turn("Q9002", { model: "sonnet" }), turn("Q9003", { model: "fable", answer: undefined })] }));
    const label = (id: string) => $(`[data-message-id="${id}"]`)?.textContent ?? "";
    expect(label(`${idea.id}-answer`)).toContain("Opus");
    expect(label("Q9001-answer")).toContain("Opus");
    expect(label("Q9002-answer")).toContain("Sonnet");
    expect($("[data-reply-box]")?.getAttribute("placeholder")).toBe("Waiting for Fable…");
  });
  it("the line of a turn still waiting names the model it was asked of, as the reply box does (T899's line)", async () => {
    const line = () => $("[data-waiting-line]")?.textContent;
    await draw(asked({ chatModel: "sonnet", thread: [turn("Q9001"), turn("Q9002", { model: "sonnet", answer: undefined })] }));
    expect(line()).toBe("Waiting for Sonnet…");
    expect($("[data-reply-box]")?.getAttribute("placeholder")).toBe("Waiting for Sonnet…");
    // a pick made while it waits is for the next one
    await draw(asked({ chatModel: "fable", thread: [turn("Q9001"), turn("Q9002", { model: "sonnet", answer: undefined })] }));
    expect(line()).toBe("Waiting for Sonnet…");
    expect($("[data-reply-box]")?.getAttribute("placeholder")).toBe("Waiting for Sonnet…");
    await draw(asked({ chatModel: "sonnet", thread: [turn("Q9001"), turn("Q9002", { model: "sonnet", answer: undefined, activity: "reading a.md" })] }));
    expect(line()).toBe("Sonnet is reading a.md");
  });
});

describe("New chat", () => {
  it("is in the chat's head beside This idea, and opens the form Ideas' New does", async () => {
    await draw(asked());
    const b = $("[data-chat-head] .chat-head-acts [data-new-chat]");
    expect(b?.textContent).toBe("New chat");
    expect(b?.closest(".chat-head-acts")?.querySelector("[data-this-idea]")).toBeTruthy();
    await click(b);
    expect(calls).toEqual([["newIdea"]]);
  });
});

describe("For you", () => {
  // over a phone's idea chat it's a circle clear of the box (t1045-for-you-stays.test.ts); a computer has the bar (t1055-for-you-left.test.ts)
  it("is on every section but Metrics", () => {
    const { showsForYou } = Shape as Any;
    expect(showsForYou("idea")).toBe(true);
    expect(showsForYou("project")).toBe(true);
    expect(showsForYou("market")).toBe(true);
    expect(showsForYou("metrics")).toBe(false);
    const src = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
    expect(src).toMatch(/\{showsForYou\(shown\) && stack\}/);
  });
});
