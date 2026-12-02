// @vitest-environment jsdom
// T406 step 3, review 1: the column's own Ask box, the read on close and the paste guard, in the DOM.
// - Ask's box (Board.tsx AskBox) sends a question (the board's act, kind "question").
// - Closing an Ask answer's dialog marks it read (closeAnswer → m.markRead → the question-read action): the thread folds
//   to its line in Ask and its answer leaves Your work. Nothing is seeded read: the close does it.
// - A paste with an image goes to a box marked [data-paste-focused] only while focus is in it (TodoDialog.tsx ImageField).
// The whole board on a host that applies each action's optimistic change, as api.ts does before the server answers.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const root = path.join(import.meta.dirname, "..");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));
const at = "2026-11-24T12:00:00Z";
const questions = [
  { id: "Q1", at, text: "Why is the search slow?", answer: { at, text: "Indexes." } },
  { id: "Q3", at, text: "Which rim?", brainstorm: true, answer: { at, text: "Two." } },
];

type Action = { kind: string; [k: string]: unknown };
const sent: Action[] = [];
let host: HTMLDivElement, view: Root;
let Ly1Board: (p: object) => unknown, TodoFields: (p: object) => unknown;

beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { ResizeObserver: Observer, IntersectionObserver: Observer });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  window.scrollTo = noop as never;
  // a pasted image's upload (taken by the box) answers no: only whether the paste was taken is checked
  globalThis.fetch = (async () => new Response("{}", { status: 500 })) as never;
  Element.prototype.scrollIntoView = noop;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  ({ Ly1Board } = await import("../board/src/ly1/Board") as never);
  ({ TodoFields } = await import("../board/src/ly1/TodoDialog") as never);
});
beforeEach(() => {
  sent.length = 0;
  localStorage.clear();
  localStorage.setItem("ringmaster:rail:ideas", "1"); // Ideas open from its rail (desktop)
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

/** The board on a host holding its state: each action is recorded and its optimistic change applied. */
function Host() {
  const [s, setS] = useState(() => ({ ...fixture, questions: structuredClone(questions) }));
  const board = new Proxy({
    switching: null, // settled: no project switch under way (ProjectWipe shows the live state)
    act: (a: Action, optimistic?: (s: unknown) => unknown) => { sent.push(a); if (optimistic) setS(x => optimistic(x) as typeof x); return Promise.resolve(true); },
  } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  return createElement(Ly1Board, { board, state: s, live: null, dark: false, onTheme: () => {}, updated: false });
}
const draw = async () => { await act(async () => { view.render(createElement(Host)); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const askList = () => host.querySelector<HTMLElement>('section[data-questions] [role="list"]')!;
const inWork = (id: string) => !!document.querySelector(`[data-key="answer-${id}"], [data-stack-key="answer-${id}"]`) || (document.querySelector('section[aria-label="Your work"]')?.textContent ?? "").includes("Why is the search slow?");
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("the column's Ask box (AskBox)", () => {
  it("sends what it holds as a question, and empties", async () => {
    await draw();
    const box = host.querySelector<HTMLElement>("[data-ask-box]")!;
    expect(box).not.toBeNull();
    const text = box.querySelector<HTMLTextAreaElement>("textarea")!;
    await type(text, "  which font?  ");
    const button = [...box.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Ask")!;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(sent.filter(a => a.kind === "question")).toEqual([expect.objectContaining({ kind: "question", text: "which font?" })]);
    expect(text.value).toBe("");
  });
});

describe("closing an Ask answer's dialog reads it (closeAnswer → markRead)", () => {
  it("Q1 starts unread: a card in Ask and its answer in Your work; closed, it's read, one line, out of Your work", async () => {
    await draw();
    expect(askList().querySelector('.ask-row[data-id="Q1"]')).toBeNull();
    expect(askList().querySelector('[data-id="Q1"]')).not.toBeNull();
    expect(inWork("Q1")).toBe(true);
    await act(async () => { askList().querySelector<HTMLElement>('[data-id="Q1"]')!.click(); });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(sent.some(a => a.kind === "question-read")).toBe(false); // opening alone doesn't read it
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(sent.filter(a => a.kind === "question-read")).toEqual([{ kind: "question-read", id: "Q1" }]);
    expect(askList().querySelector('.ask-row[data-id="Q1"] [data-ask-line]')).not.toBeNull();
    expect(inWork("Q1")).toBe(false);
  });
});

describe("a paste goes to a [data-paste-focused] box only while focus is in it (ImageField)", () => {
  const paste = () => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => new File(["x"], "a.png", { type: "image/png" }) }] } });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const fields = (scoped: boolean) => createElement("div", scoped ? { "data-paste-focused": "" } : {},
    createElement(TodoFields, { id: "box", noun: "question", text: "", onText: () => {}, images: [], onImages: () => {} }));
  it("ignored with focus outside the box; taken with focus in it", async () => {
    await act(async () => { view.render(fields(true)); });
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(paste()).toBe(false);
    host.querySelector<HTMLTextAreaElement>("textarea")!.focus();
    expect(paste()).toBe(true);
  });
  it("a box not marked takes a paste wherever focus is (the dialogs' and the add menu's forms, as before)", async () => {
    await act(async () => { view.render(fields(false)); });
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(paste()).toBe(true);
  });
});
