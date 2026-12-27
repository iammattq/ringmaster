// @vitest-environment jsdom
// T960: a project with no task opens on Ideas with the first-feature guide running, and has no Flow map until it has one;
// the guide's steps are read from the board's state (board/src/guide.ts) and pass on the real action; a board with work
// shows only the guide's link; closed, it stays closed. Sizes and what is pinned: board/e2e/t960.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { guideOf as readGuide } from "../core/board/guide.mjs";
import { askedGuide, guideAt, guideOf, hasTask, keptGuide, openingView } from "../board/src/guide";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `../board/e2e/fixture/${f}.json`), "utf8"));
const empty = read("ideas-empty"), busy = read("ideas");
const AT = "2026-12-07T14:50:00.000Z";
const OFFER = "Here is a plan.\n\nBuild guide: Add a search box\n\n**Goal**: find things.";
const { guide: GUIDE } = readGuide(OFFER) as Any;
const feature = (id: string, answer?: string, more: Any = {}) => ({ id, at: AT, text: "A search box", brainstorm: true, ...(answer ? { answer: { at: AT, text: answer, ...(answer === OFFER ? { guide: GUIDE } : {}) } } : {}), ...more });
/** The empty project with these features, and maybe a card queued from one. */
const withFeatures = (questions: Any[], next: Any[] = [], cardIdea: Any = {}) => ({
  ...structuredClone(empty), questions, next, cardIdea,
  ideas: questions.map(q => ({ id: q.id, title: q.text, state: "active", from: "brainstorm", at: q.at, activity: q.at, cards: [], messages: 1, events: [], track: {}, reviews: [], concepts: [] })),
});
const card = { id: "T1", at: AT, text: "Add a search box" };
const FIRST = { first: true, before: [] };

describe("what the board's state says", () => {
  it("a task is one queued, started, in review or done; a note or a feature isn't", () => {
    expect(hasTask(empty)).toBe(false);
    expect(hasTask({ ...empty, todo: [card] } as Any)).toBe(false);
    expect(hasTask(withFeatures([feature("Q1", OFFER)]) as Any)).toBe(false);
    for (const has of [{ next: [card] }, { inReview: [card] }, { progress: { ...empty.progress, started: [card] } }, { progress: { ...empty.progress, stages: { T1: { stage: "merged" } } } },
      { completed: { ...empty.completed, lines: [card] } }, { completed: { ...empty.completed, releases: [{ version: "v0.1.0" }] } }]) expect(hasTask({ ...empty, ...has } as Any)).toBe(true);
    expect(hasTask(busy)).toBe(true);
  });
  it("a project with no task opens on Ideas, unless the address names a view", () => {
    expect([openingView("", empty), openingView("", busy)]).toEqual(["idea", "project"]);
    expect([openingView("?tab=project", empty), openingView("?tab=knowledge", empty), openingView("?tab=idea", busy)]).toEqual(["project", "knowledge", "idea"]);
  });
  it("starts by itself only with no task; a kept one goes on; a closed one doesn't come back", () => {
    expect(guideOf("", empty)).toEqual(FIRST);
    expect(guideOf("", busy)).toBeNull();
    expect(guideOf(JSON.stringify(FIRST), busy)).toEqual(FIRST);
    expect(guideOf("closed", empty)).toBeNull();
    expect(keptGuide("{not json")).toBeNull();
  });
  it("each step is the feature's own", () => {
    const at = (...a: Parameters<typeof withFeatures>) => guideAt(FIRST, withFeatures(...a) as Any);
    expect(at([])).toEqual({ step: 1 });
    expect(at([feature("Q1")])).toEqual({ step: 2, feature: "Q1", waiting: true });
    expect(at([feature("Q1", "Where should it go?")])).toEqual({ step: 2, feature: "Q1", waiting: false });
    expect(at([feature("Q1", OFFER)])).toEqual({ step: 3, feature: "Q1", waiting: false });
    // queued, its tasks not written yet; a Task: option makes nothing in a feature's chat (T1030), so it is still talk
    expect(at([feature("Q1", undefined, { answer: { at: AT, text: OFFER, guide: { ...GUIDE, queued: AT } } })])).toEqual({ step: 3, feature: "Q1", waiting: true });
    expect(at([feature("Q1", "A plan.\n\nOptions:\na. Task: Add a search box")])).toMatchObject({ step: 2 });
    // a reply after the offer: back to talking
    expect(at([feature("Q1", OFFER, { thread: [{ id: "Q2", at: AT, text: "Smaller?" }] })])).toMatchObject({ step: 2, waiting: true });
    expect(at([feature("Q1", OFFER, { writingTask: AT })])).toMatchObject({ step: 3, waiting: true });
    expect(at([feature("Q1", OFFER)], [card], { T1: "Q1" })).toMatchObject({ step: 4, feature: "Q1" });
    // made from a follow-up's answer: listed on that turn
    expect(at([feature("Q1", OFFER, { thread: [{ id: "Q2", at: AT, text: "Smaller?", answer: { at: AT, text: OFFER }, tasks: ["T1"] }] })])).toMatchObject({ step: 4, feature: "Q1" });
    // a note saved from it is no task (cardIdea names both)
    expect(guideAt(FIRST, { ...withFeatures([feature("Q1", OFFER, { ideas: ["T1"] })], [], { T1: "Q1" }), todo: [card] } as Any)).toMatchObject({ step: 3, feature: "Q1" });
    // a task made another way is still the project's first
    expect(at([], [card])).toEqual({ step: 4 });
    // an archived feature isn't followed
    expect(at([feature("Q1", OFFER, { archived: AT })])).toEqual({ step: 1 });
  });
  it("asked for on a board with work, only a feature started since moves it", () => {
    const old = withFeatures([feature("Q1", OFFER)], [card], { T1: "Q1" }) as Any, g = askedGuide(old);
    expect(g).toEqual({ first: false, before: ["Q1"] });
    expect(guideAt(g, old)).toEqual({ step: 1 });
    expect(guideAt(g, withFeatures([feature("Q1", OFFER), feature("Q3", OFFER)], [card], { T1: "Q1" }) as Any)).toMatchObject({ step: 3, feature: "Q3" });
    expect(guideAt(g, withFeatures([feature("Q1", OFFER), feature("Q3", OFFER)], [card, { ...card, id: "T2" }], { T1: "Q1", T2: "Q3" }) as Any)).toMatchObject({ step: 4, feature: "Q3" });
  });
});

let phone = false, root: Root | undefined;
let Board: (p: object) => never;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q) || (phone && /max-width/.test(q)), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
});
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
beforeEach(() => localStorage.clear());
afterEach(async () => { await close(); phone = false; history.replaceState(null, "", "/"); });
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const settle = async (until: () => boolean) => { for (let i = 0; i < 60 && !until(); i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
const render = (state: Any) => act(async () => root!.render(createElement(Board, { board: api, state, live: null, dark: true, onTheme: () => {}, updated: false })));
async function load(state: Any, search = "") {
  await close();
  history.replaceState(null, "", "/" + search);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await render(structuredClone(state));
}
const step = () => $("[data-guide]")?.dataset.guide;
const view = () => $("[data-shape]")!.dataset.view;
const press = (sel: string) => act(async () => $(sel)!.click());
const go = async (name: string, to: string) => {
  await act(async () => [...document.querySelectorAll<HTMLElement>('[data-view-switch] [role="tab"]')].find(t => t.textContent === name)!.click());
  await settle(() => view() === to);
};

for (const narrow of [false, true]) describe(narrow ? "on a phone" : "on a computer", () => {
  beforeEach(() => { phone = narrow; });
  it("an empty project opens on Ideas, the guide running; Build and Deploy has no map until there is a task", async () => {
    await load(empty);
    expect([view(), step(), !!$("[data-guide-link]")]).toEqual(["idea", "1", false]);
    await go("Build and Deploy", "project");
    expect($(".flow-map")).toBeNull();
    await render(withFeatures([], [card]));
    expect([!!$(".flow-map"), step()]).toEqual([true, "4"]);
  });
  it("a board with work opens as before, with the link alone; pressed, the guide starts", async () => {
    await load(busy);
    expect([view(), step()]).toEqual(["project", undefined]);
    await go("Ideas", "idea");
    await press("[data-guide-link]");
    expect([step(), !!$("[data-guide-link]")]).toEqual(["1", false]);
  });
  it("the steps pass as the board's state changes, and the plan is named before a task can be made", async () => {
    await load(empty);
    const words = () => $("[data-guide]")!.textContent!;
    expect(words()).not.toContain("Claude plan");
    for (const [n, state, plan] of [["2", withFeatures([feature("Q1", "Where should it go?")]), false], ["3", withFeatures([feature("Q1", OFFER)]), true], ["4", withFeatures([feature("Q1", OFFER)], [card], { T1: "Q1" }), false]] as const) {
      await render(state);
      expect([step(), words().includes("press Queue. The PM then writes its tasks and starts agents on them, which use your Claude plan")]).toEqual([n, plan]);
    }
    // a reload keeps the last step until Done; then it stays closed
    await load(withFeatures([feature("Q1", OFFER)], [card], { T1: "Q1" }));
    expect(step()).toBe("4");
    await press("[data-guide-close]");
    expect(step()).toBeUndefined();
  });
  it("closed, it stays closed on the next load, and the link brings it back", async () => {
    await load(empty);
    await press("[data-guide-close]");
    await load(empty);
    expect([view(), step()]).toEqual(["idea", undefined]);
    await press("[data-guide-link]");
    expect(step()).toBe("1");
  });
  it("Show the chat goes to the feature's chat", async () => {
    await load(withFeatures([feature("Q1", OFFER)]));
    await press("[data-guide-act]");
    await settle(() => $("section[data-pane=chat]")?.dataset.idea === "Q1");
    expect($("section[data-pane=chat]")!.dataset.idea).toBe("Q1");
    expect($("[data-guide-act]")).toBeNull();
  });
  it("the guide's button and + open Add on Feature, and the tab last used is kept for after the guide", async () => {
    await load(empty);
    const tab = () => $("[data-add-panel]")?.dataset.addPanel, open = () => $("[data-fab-menu]")?.dataset.open === "true";
    const kept = Object.keys(localStorage).find(k => k.endsWith("guide"))!.replace(/guide$/, "add-tab");
    localStorage.setItem(kept, "question");
    for (const by of ["[data-guide-act]", "[data-fab-trigger]"]) {
      await load(empty);
      expect(tab()).toBe("question");
      await press(by);
      await settle(() => tab() === "feature");
      expect([by, tab(), open(), localStorage.getItem(kept)]).toEqual([by, "feature", true, "question"]);
    }
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle(() => !open());
    await press("[data-guide-close]");
    await press("[data-fab-trigger]");
    await settle(() => tab() === "question");
    expect([open(), tab()]).toEqual([true, "question"]);
  });
});

it("a switch from a board with work to an empty project shows Ideas", async () => {
  await load(busy);
  expect(view()).toBe("project");
  await render(structuredClone(empty));
  await settle(() => view() === "idea");
  expect([view(), step()]).toEqual(["idea", "1"]);
  // and back: it was moved, not asked for
  await render(structuredClone(busy));
  await settle(() => view() === "project");
  expect(view()).toBe("project");
  // Ideas pressed on the board with work is kept through a switch
  await go("Ideas", "idea");
  await render(structuredClone(empty));
  await render(structuredClone(busy));
  await settle(() => false);
  expect(view()).toBe("idea");
  // pressed on the empty project counts too
  await load(empty);
  await go("Build and Deploy", "project");
  await go("Ideas", "idea");
  await render(structuredClone(busy));
  await settle(() => false);
  expect(view()).toBe("idea");
});

it("the + hidden while the phone's chat is in view comes back while its window is open", () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/chat.css"), "utf8");
  const hides = css.split("\n").filter(l => l.includes("data-chat-in-view") && l.includes("[data-fab-menu]"));
  expect(hides).toHaveLength(1);
  expect(hides[0]).toContain('[data-fab-menu]:not([data-open="true"])');
});

it("at step 1 a study's New task still opens Task with its line; + pressed after it opens on Feature", async () => {
  const { AddMenu } = await import("../board/src/ly1/AddMenu"), { ShapeContext } = await import("../board/src/ly1/shape/context");
  const send = async () => true, tab = () => $("[data-add-panel]")?.dataset.addPanel, open = () => $("[data-fab-menu]")?.dataset.open === "true";
  const draw = (preset?: Any) => act(async () => root!.render(createElement(ShapeContext.Provider, { value: { guideAdd: true, state: {} } } as Any,
    createElement(AddMenu as Any, { project: "sample", addTask: send, ask: send, feature: send, preset }))));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await draw();
  await draw({ text: "From the study", n: 1 });
  await settle(() => open() && tab() === "task");
  await settle(() => false);
  expect([open(), tab(), $<HTMLTextAreaElement>("#add-task-text")!.value]).toEqual([true, "task", "From the study"]);
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle(() => !open());
  await press("[data-fab-trigger]");
  await settle(() => tab() === "feature");
  expect([open(), tab()]).toEqual([true, "feature"]);
});
