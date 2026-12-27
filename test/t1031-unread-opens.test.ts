// @vitest-environment jsdom
// T1031: on the whole page, every kind of row the Unread list can have opens what it names, and reading it takes it off.
import { readFileSync } from "node:fs";
import { createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { UNREAD_FROM, unreadChats } from "../core/board/unread.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture = JSON.parse(readFileSync(import.meta.dirname + "/../board/e2e/fixture/state.json", "utf8"));
const at = (min: number) => new Date(Date.parse(UNREAD_FROM) + min * 60_000).toISOString();
let root: Root, Board: typeof import("../board/src/ly1/Board").Ly1Board;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map measures by them
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
});
afterEach(() => { root.unmount(); document.body.replaceChildren(); history.replaceState(null, "", "/"); });

const idea = (id: string, more: Any = {}) => ({ id, title: `Idea ${id}`, state: "active", from: "brainstorm", at: at(1), cards: [], messages: 2, track: {}, events: [], ...more });
const talk = (id: string, more: Any = {}) => ({ id, at: at(1), text: `The words of ${id}`, brainstorm: true, answer: { at: at(5), text: `The answer to ${id}` }, ...more });
const asks = (id: string, more: Any = {}) => talk(id, { brainstorm: undefined, ...more });
const page = [{ id: "W1", ask: "Q1#a", kind: "research", title: "Hinges", name: "hinges", round: 1, state: "done", at: at(6), startedAt: at(6), endedAt: at(9) }];

/** The page with one unread chat, its presses applied to the state as the board would. */
async function draw(part: Any) {
  localStorage.clear(); sessionStorage.clear();
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  history.replaceState(null, "", "/?tab=idea&idea=Q9"); // another idea's chat is open, or the page would read the first one
  let state: Any = { ...structuredClone(fixture), cardChats: {}, queue: { updated: at(0), run: [], look: [], decide: [] },
    ideas: [idea("Q9"), ...(part.ideas ?? [])], questions: [talk("Q9", { read: at(20) }), ...part.questions] };
  const again = () => root.render(createElement(Board, { state, board, live: null, dark: false, onTheme: () => {} } as never));
  const press = async (a: Any) => { state = (apply(state, a, at(30)) as Any).state ?? state; again(); return true; };
  const board: Any = { switching: null, connected: true, view: vi.fn(), act: vi.fn(press), tell: vi.fn(async (a: Any) => { await press(a); return { ok: true }; }), fresh: vi.fn(async () => state), dismissLost: vi.fn() };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  again();
  return () => state;
}
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const click = async (sel: string) => { await vi.waitFor(() => expect($(sel), sel).not.toBeNull()); $(sel)!.click(); };

describe("a row of the Unread list", () => {
  it.each<[string, string, Any]>([
    ["an Active idea", "Q1", { ideas: [idea("Q1")], questions: [talk("Q1")] }],
    ["a Parked idea", "Q1", { ideas: [idea("Q1", { state: "parked" })], questions: [talk("Q1")] }],
    ["a Done idea", "Q1", { ideas: [idea("Q1", { state: "done" })], questions: [talk("Q1")] }],
    ["an idea with a worker's page", "Q1", { ideas: [idea("Q1")], questions: [talk("Q1", { read: at(6), work: page })] }],
    ["a question whose Task was made before its page came", "Q1", { ideas: [idea("Q1", { cards: ["T5"] })], questions: [asks("Q1", { read: at(6), archived: at(7), task: "T5", work: page })] }],
    ["a question in the closed line", "Q1", { ideas: [idea("Q1", { aside: "question", state: "done" })], questions: [asks("Q1")] }],
  ])("%s: opens its chat, which reads it", async (_, id, part) => {
    const state = await draw(part);
    expect(unreadChats(state()).map((n: Any) => n.id)).toEqual([id]);
    await click("[data-unread-only]");
    await click(`[data-ideas=unread] [data-id="${id}"] [data-opens]`);
    await vi.waitFor(() => expect($("[data-chat-body], .chat-transcript")!.textContent).toContain(`The answer to ${id}`));
    await vi.waitFor(() => expect(unreadChats(state())).toEqual([]), 5000);
  });

  it.each<[string, Any]>([
    ["the PM's answer on a card", { cardAnswer: "T5" }],
    ["an Assess", { about: "T5" }],
    ["one with a worker's page after its answer was read", { about: "T5", read: at(6), work: page }],
    ["one archived before its page came", { about: "T5", read: at(6), archived: at(7), idea: "T5", work: page }],
  ])("a question with no row of its own, %s: opens over the page, and closing it reads it", async (_, more) => {
    const state = await draw({ questions: [asks("Q7", more)] });
    expect(unreadChats(state())).toMatchObject([{ kind: "question", id: "Q7" }]);
    await click("[data-unread-only]");
    await click("[data-ideas=unread] [data-id=Q7] [data-opens]");
    const dialog = "[role=dialog]:has([data-answer-scroll])";
    await vi.waitFor(() => expect($(dialog)!.textContent).toContain("The answer to Q7"));
    await click(`${dialog} button[aria-label=Close]`);
    await vi.waitFor(() => expect(unreadChats(state())).toEqual([]));
    await vi.waitFor(() => expect($("[data-ideas=unread] [data-id=Q7]")).toBeNull());
  });
});
