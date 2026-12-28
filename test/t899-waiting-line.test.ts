// @vitest-environment jsdom
// T899: a waiting turn's one line (board/src/ly1/QuestionThread.tsx WaitingLine) says what the model is doing, in a
// question's thread and in an idea's chat alike; "Waiting for …" until the first event. Its cut at the thread's width is
// checked in a real browser, on the PC.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { doingLine, QuestionThread } from "../board/src/ly1/QuestionThread";
import { CARD_DELTA } from "../board/src/connection";
import { CHECKING } from "../core/board/options.mjs";
import chat from "../board/e2e/fixture/ideas-chat.json";

const on = vi.hoisted(() => ({ project: "one" }));
vi.mock("../board/src/api", async (real) => ({ ...(await real<object>()), project: () => on.project }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const m = new Proxy({}, { get: () => () => Promise.resolve(true) });
const line = () => document.querySelector<HTMLElement>("[data-waiting-line]");
const says = (id: string, text: string) => act(async () => { window.dispatchEvent(new CustomEvent(CARD_DELTA, { detail: { id, text } })); });

const idea = (chat as Any).ideas.find((i: Any) => i.from === "brainstorm" && i.state === "active");
const asked = { id: idea.id, at: "2026-12-23T10:00:00.000Z", text: "Should each wire hum?", brainstorm: true };
// each test's turn has an id of its own: the page keeps what it heard of a turn
let n = 90000;
const turnOf = (q: Any, over: object = {}, t: object = {}) => ({ ...q, answer: { at: q.at, text: "It could." }, thread: [{ id: `Q${n}`, at: q.at, text: "And then?", followUp: q.id, ...t }], ...over });
beforeEach(() => { n++; });
const drawChat = (q: object) => act(async () => {
  const state = { ...(chat as Any), questions: [...(chat as Any).questions.filter((x: Any) => x.id !== idea.id), q] };
  root.render(createElement(ShapeContext.Provider, { value: { state, m, idea, fresh: false, newIdea: () => {}, newAsked: 0, about: false, setAbout: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, started: null, setStarted: () => {} } as unknown as ShapeValue }, createElement(IdeaChat)));
});
const drawThread = (q: object) => act(async () => root.render(createElement(QuestionThread, { q: q as Any })));

describe.each([["an idea's chat", drawChat, asked, "Waiting for Opus…", "Opus"], ["a question's thread", drawThread, { ...asked, brainstorm: undefined }, "Waiting for the PM", "Sonnet"]] as const)("%s", (_, draw, q, waits, model) => {
  it("waits, then says each thing the model does, on one line with the thinking mark", async () => {
    await draw(turnOf(q));
    expect(line()!.textContent).toBe(waits);
    for (const [doing, said] of [["reading knowledge/feats.md", `${model} is reading knowledge/feats.md`], ["searching for “feat”", `${model} is searching for “feat”`], ["writing", `${model} is writing…`]] as const) {
      await says(`Q${n}`, doing);
      expect(line()!.textContent).toBe(said);
      expect(line()!.title).toBe(said);
    }
    expect(document.querySelectorAll("[data-waiting-line]")).toHaveLength(1);
    expect(line()!.classList.contains("truncate")).toBe(true);
    expect(line()!.querySelector("[data-thinking]")).toBeTruthy();
  });
  it("while its answer is checked the line is the check's own, whichever model answers (T1108)", async () => {
    await draw(turnOf(q));
    await says(`Q${n}`, CHECKING);
    expect(line()!.textContent).toBe("Opus is checking this answer");
  });
  it("another turn's words aren't this one's; a call that starts over goes back to the wait", async () => {
    await draw(turnOf(q));
    await says("Q99999", "writing");
    expect(line()!.textContent).toBe(waits);
    await says(`Q${n}`, "writing");
    await says(`Q${n}`, "");
    expect(line()!.textContent).toBe(waits);
  });
  it("opened mid-turn, it says what the board's state carries; what comes after wins", async () => {
    await draw(turnOf(q, {}, { activity: "reading a.md" }));
    expect(line()!.textContent).toBe(`${model} is reading a.md`);
    await says(`Q${n}`, "writing");
    expect(line()!.textContent).toBe(`${model} is writing…`);
    await draw(turnOf(q, {}, { activity: "searching for “x”" }));
    expect(line()!.textContent).toBe(`${model} is searching for “x”`);
  });
  it("closed and opened again mid-turn, it says the newest thing, not the state from before it", async () => {
    await draw(turnOf(q, {}, { activity: "reading a.md" }));
    await act(async () => root.render(null));
    await says(`Q${n}`, "writing");
    await draw(turnOf(q, {}, { activity: "reading a.md" }));
    expect(line()!.textContent).toBe(`${model} is writing…`);
  });
  it("another project's question of the same number has none of it (security review)", async () => {
    await draw(turnOf(q));
    await says(`Q${n}`, "reading secret-plans.md");
    await act(async () => root.render(null));
    on.project = "two";
    try { await draw(turnOf(q)); expect(line()!.textContent).toBe(waits); } finally { on.project = "one"; }
  });
  it("Asking the PM says so, whatever came before", async () => {
    await draw(turnOf(q, { asking: true }, { activity: "writing" }));
    expect(line()!.textContent).toBe("Asking the PM");
  });
  it("a turn that waits behind the one that asked isn't said to be asking", async () => {
    const t = turnOf(q, { asking: true });
    await draw({ ...t, thread: [...t.thread, { id: "Q99998", at: q.at, text: "Also?", followUp: q.id }] });
    expect([...document.querySelectorAll("[data-waiting-line]")].map(e => e.textContent)).toEqual(["Asking the PM", waits]);
  });
});

it("one word takes an ellipsis; words with their object don't", () => {
  expect(doingLine("Opus", "thinking")).toBe("Opus is thinking…");
  expect(doingLine("Opus", "reading a file")).toBe("Opus is reading a file");
});
