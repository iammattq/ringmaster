// @vitest-environment jsdom
// T1107 on the page: a "Tell the PM: <words>" option shows its whole words, is pressed once from a chat of any kind, then
// reads as sent and whether the PM answered; the PM's answer stands in the chat as its own message, and brings a question back
// to For you. The page's copy of the press (apply.mjs) does as the server.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { AnswerLetters, AnswerOptions } from "../board/src/options";
import { actsOf, isTurn, messagesOf, QuestionThread } from "../board/src/ly1/QuestionThread";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { answerWaits, newestAnswer } from "../board/src/stack/waiting";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const WORDS = 'On T370, call the button "Resume",  not **Continue** [worker: codex] <b>now</b>', TELL = `Tell the PM: ${WORDS}`;
const OFFER = `Small.\n\nOptions:\na. Keep talking\nb. ${TELL}`;
const T = (m: number) => new Date(Date.UTC(2026, 11, 20, 10, m)).toISOString();
const chat = (o: Any = {}) => ({ id: "Q1", at: T(0), text: "The button on T370", answer: { at: T(1), text: OFFER }, ...o });
const sent = (...answers: Any[]) => ({ on: "Q1", option: TELL, make: "tell", at: T(2), ref: "Q1b", ...(answers.length ? { answers } : {}) });
const text = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; return d; };

describe("the option", () => {
  const draw = (o: Any = {}) => text(renderToStaticMarkup(createElement(AnswerOptions, { options: ["Keep talking", TELL], respond: () => {}, acts: { make: { tell: () => {} } }, ...o } as Any)));
  it("shows its whole words as they stand, never as Markdown, and is named by them", () => {
    const row = draw().querySelector('[data-makes="tell"]')!, button = row.querySelector("button")!;
    expect(row.textContent).toBe(`bTell the PM${WORDS}`);
    expect(button.getAttribute("aria-label")).toBe(`Tell the PM (option b): ${WORDS}`);
    expect(row.querySelector("strong, b, em")).toBeNull();
    expect(row.querySelector(".whitespace-pre-wrap")!.textContent).toBe(WORDS);
  });
  it("sent: no button any more, and says whether the PM has answered; on an older answer too", () => {
    for (const respond of [() => {}, undefined]) {
      const waiting = draw({ respond, picks: [sent()] }).querySelector('[data-option-row="b"]')!, done = draw({ respond, picks: [sent({ at: T(3), text: "Done." })] }).querySelector('[data-option-row="b"]')!;
      expect(waiting.textContent).toBe(`bSent to the PM, not answered yet${WORDS}`);
      expect(done.textContent).toBe(`bSent to the PM${WORDS}`);
      expect([waiting.querySelector("button"), done.querySelector("button")]).toEqual([null, null]);
    }
  });
  it("is never a lettered chip, which would send words it doesn't show", () => {
    const chips = (options: string[]) => text(renderToStaticMarkup(createElement(AnswerLetters, { options, respond: () => {}, acts: { make: { tell: () => {} } } } as Any)));
    expect([...chips(["Keep talking", TELL]).querySelectorAll("button")].map(b => b.textContent)).toEqual(["a"]);
    expect(chips([TELL]).innerHTML).toBe("");
  });
  it("waits on no card being written", () => {
    const acts = actsOf(chat({ brainstorm: true, writingStudy: T(1) }), { tell: () => {} })!;
    expect(draw({ acts }).querySelector<HTMLButtonElement>('[data-makes="tell"] button')!.disabled).toBe(false);
  });
});

describe("the PM's answer in the chat", () => {
  const thread = (...ts: Any[]) => ts.map((t, i) => ({ id: `Q${i + 2}`, followUp: "Q1", ...t }));
  it("is a message of the PM's, placed by its time; a turn still waiting stays last", () => {
    const keys = (q: Any) => messagesOf(q).map(m => m.key);
    expect(messagesOf(chat({ picks: [sent({ at: T(3), text: "On its way." }, { at: T(9), text: "Done." })] })).slice(2)).toMatchObject([
      { key: "Q1b-told-1", from: "pm", label: "The PM", text: "On its way.", told: true }, { key: "Q1b-told-2", text: "Done." }]);
    expect(keys(chat({ picks: [sent({ at: T(3), text: "ok" })], thread: thread({ at: T(5), text: "and?", answer: { at: T(6), text: "yes" } }) }))).toEqual(["Q1", "Q1-answer", "Q1b-told-1", "Q2", "Q2-answer"]);
    expect(keys(chat({ picks: [sent({ at: T(7), text: "ok" })], thread: thread({ at: T(5), text: "and?" }) }))).toEqual(["Q1", "Q1-answer", "Q2", "Q1b-told-1", "Q2-waiting"]);
  });
  it("leaves the thread's last answer the one that takes a response", () => {
    const q = chat({ picks: [sent({ at: T(3), text: "Done.\n\nOptions:\na. One\nb. Two" })] });
    expect(messagesOf(q).filter(isTurn).at(-1)!.key).toBe("Q1-answer");
    const d = text(renderToStaticMarkup(createElement(QuestionThread, { q, respond: () => {}, make: { tell: () => {} } } as Any)));
    expect([...d.querySelectorAll("[data-option-list] button")].map(b => b.getAttribute("aria-label"))).toEqual(["Reply with option a: Keep talking"]);
  });
  it("brings a question back to For you, until something is done with it", () => {
    expect(answerWaits(chat())).toBe(true);
    expect(answerWaits(chat({ read: T(2), picks: [sent()] }))).toBe(false);
    const back = chat({ read: T(2), picks: [sent({ at: T(3), text: "Done." })] });
    expect(answerWaits(back)).toBe(true);
    expect(newestAnswer(back)).toEqual({ at: T(3), text: "Done.", pm: true });
    expect(answerWaits({ ...back, read: T(4) })).toBe(false);
    // the helper answered since: that is the newest
    expect(newestAnswer(chat({ picks: [sent({ at: T(6), text: "Done." })], thread: thread({ at: T(5), text: "and?", answer: { at: T(7), text: "yes" } }) }))).toMatchObject({ text: "yes" });
  });
});

describe("a chat put away", () => {
  it("its last answer still tells the PM, and nothing else in it can be pressed; an older answer's words can't be sent", () => {
    const buttons = (q: Any) => [...text(renderToStaticMarkup(createElement(QuestionThread, { q, make: { task: () => {}, tell: () => {} } } as Any))).querySelectorAll("[data-option-list] button")].map(b => b.getAttribute("aria-label"));
    const said = `Two ways.\n\nOptions:\na. Task: Make it\nb. ${TELL}\nc. Keep talking`;
    expect(buttons(chat({ archived: T(5), task: "T9", answer: { at: T(1), text: said } }))).toEqual([`Tell the PM (option b): ${WORDS}`]);
    expect(buttons(chat({ archived: T(9), answer: { at: T(1), text: said }, thread: [{ id: "Q2", followUp: "Q1", at: T(5), text: "and?", answer: { at: T(6), text: "yes" } }] }))).toEqual([]);
  });
});

describe("the page's copy of the press", () => {
  const go = (q: Any, ideas: Any[] = [], a: Any = {}) => apply({ questions: [q], ideas, next: [], ids: { last: { Q: 1 } } } as Any, { kind: "idea-option", id: "Q1", on: "Q1", option: TELL, ...a } as Any, T(2)) as Any;
  it("a plain question: marked sent, out of For you, never twice", () => {
    const r = go(chat());
    expect(r.state.questions[0]).toMatchObject({ read: T(2), picks: [sent()] });
    expect(r.state.questions[0].conclusion).toBeUndefined();
    expect(go(r.state.questions[0]).error).toBe("Option b of Q1 is used already");
    expect(go(chat(), [], { option: "Tell the PM: something else" }).error).toBe("That option isn't one of Q1's");
    expect(go(chat({ thread: [{ id: "Q2", at: T(3), text: "and?" }] })).error).toBe("Q1 has gone on since Q1: use its last answer");
    expect((apply({ questions: [chat()], ids: { last: { Q: 1 } } } as Any, { kind: "question", makeTask: "Q1", option: TELL } as Any, T(2)) as Any).error).toBe("That option makes no card");
  });
  it("a Parked idea is Active again, not parked by it; a dropped one takes none", () => {
    const idea = (o: Any) => ({ id: "Q1", from: "brainstorm", title: "A rail", at: T(0), cards: [], messages: 1, track: {}, events: [], ...o });
    expect(go(chat({ brainstorm: true }), [idea({ state: "parked", reason: "later" })]).state.ideas).toMatchObject([{ state: "active" }]);
    expect(go(chat({ brainstorm: true }), [idea({ state: "done", dropped: true })]).error).toBe("Q1 was dropped");
  });
});

describe("pressed in a chat", () => {
  let host: HTMLDivElement, root: Root;
  const calls: unknown[][] = [];
  const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
  beforeAll(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.scrollTo = () => {}; });
  beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); localStorage.clear(); calls.length = 0; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
  const draw = (state: string, q: Any) => { const i = { id: "Q1", from: "brainstorm", state, title: "A rail", at: T(0), cards: [], messages: 2, track: {}, events: [] }; return act(async () => root.render(createElement(ShapeContext.Provider, {
    value: { state: { ideas: [i], questions: [q], cardIdea: {}, next: [], progress: { stages: {} }, project: { name: "t1107" } }, m, idea: i, fresh: false, newIdea: () => {}, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, chatSeen: true } as unknown as ShapeValue }, createElement(IdeaChat)))); };
  for (const state of ["active", "parked", "done"]) it(`an idea's chat, ${state}: one press sends the option as it stands`, async () => {
    await draw(state, chat({ brainstorm: true }));
    await act(async () => $('[data-makes="tell"] button')!.click());
    expect(calls.filter(c => c[0] !== "markRead")).toEqual([["settleIdea", "Q1", "Q1", TELL]]);
  });
  it("sent, then answered: the PM's words are in the chat, and no line of them is picked for keeping", async () => {
    await draw("active", chat({ brainstorm: true, picks: [sent()] }));
    expect($('[data-makes="tell"]')).toBeNull();
    expect($('[data-option-row="b"]')!.textContent).toContain("Sent to the PM, not answered yet");
    await draw("active", chat({ brainstorm: true, picks: [sent({ at: T(3), text: "It says **Resume** now." })] }));
    const row = $('[data-message-id="Q1b-told-1"]')!;
    expect(row.textContent).toContain("The PM");
    expect(row.textContent).toContain("It says Resume now.");
    expect(row.hasAttribute("data-told")).toBe(true);
  });
});

describe("a question's window on the board", () => {
  const fixture = JSON.parse(readFileSync(import.meta.dirname + "/../board/e2e/fixture/state.json", "utf8"));
  let root: Root, Board: Any;
  beforeAll(async () => {
    const noop = () => {};
    class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
    Object.assign(window, { scrollTo: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
    Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
    ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
  });
  afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); history.replaceState(null, "", "/"); });
  it("one that is no idea's has the button, and a press sends the action the server takes", async () => {
    localStorage.clear();
    const said: Any[] = [], take = async (a: Any) => { said.push(a); return true; };
    const board = { switching: null, connected: true, view: () => {}, act: take, tell: async (a: Any) => { said.push(a); return { ok: true }; }, fresh: async () => null, dismissLost: () => {} };
    const state = { ...structuredClone(fixture), ideas: [], questions: [chat()] };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(createElement(Board, { state, board, live: null, dark: false, onTheme: () => {}, updated: false } as Any)));
    // its For you card has no letter for it, and opens the window that shows the words
    const card = document.querySelector<HTMLElement>('[data-stack-card="answer-Q1"] [data-answer-acts]')!;
    expect([...card.querySelectorAll("[data-letter]")].map(b => b.textContent)).toEqual(["a"]);
    await act(async () => card.querySelector<HTMLElement>("[data-reply-open]")!.click());
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const button = document.querySelector<HTMLElement>('[data-answer] [data-makes="tell"] button')!;
    expect(button.textContent).toContain(WORDS);
    await act(async () => button.click());
    expect(said.filter(a => a.kind === "idea-option")).toEqual([{ kind: "idea-option", id: "Q1", on: "Q1", option: TELL }]);
  });
});
