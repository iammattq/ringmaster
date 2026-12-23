// @vitest-environment jsdom
// T406 step 3, review 1: the read on close and the paste guard, in the DOM. (T541: the column's own Ask box went with
// the Ideas column; Ask is the + window's, board-add-menu-dom.test.ts.)
// - Closing an Ask answer's dialog marks it read (closeAnswer → m.markRead → the question-read action): its answer
//   leaves Your work. Nothing is seeded read: the close does it.
// - A paste with an image goes to a box marked [data-paste-focused] only while focus is in it (TodoDialog.tsx ImageField).
// The whole board on a host that applies each action's optimistic change, as api.ts does before the server answers.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map (T848: the opening view) measures by them
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  ({ Ly1Board } = await import("../board/src/ly1/Board") as never);
  ({ TodoFields } = await import("../board/src/ly1/TodoDialog") as never);
});
beforeEach(() => {
  sent.length = 0;
  localStorage.clear();
  localStorage.setItem("ringmaster:rail:ideas", "1"); // Ideas open from its rail (desktop)
  made = "Q1"; more = {};
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

/** The board on a host holding its state: each action is recorded and its optimistic change applied. */
// what T7 is made from (Q1 unless a test says otherwise) and anything else the state starts with
let made = "Q1", more: Record<string, unknown> = {};
function Host() {
  const [s, setS] = useState(() => ({ ...fixture, ...more, questions: structuredClone(questions), next: fixture.next.map((t: { id: string }) => t.id === "T7" ? { ...t, question: made } : t) }));
  const board = new Proxy({
    switching: null, // settled: no project switch under way (ProjectWipe shows the live state)
    act: (a: Action, optimistic?: (s: unknown) => unknown) => { sent.push(a); if (optimistic) setS(x => optimistic(x) as typeof x); return Promise.resolve(true); },
  } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  return createElement(Ly1Board, { board, state: s, live: null, dark: false, onTheme: () => {}, updated: false });
}
const draw = async () => { await act(async () => { view.render(createElement(Host)); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
// Your work's card for the answer (CardStack's data-stack-card, keyed answer-<id>). The stack opens it on motion's onTap,
// which jsdom never fires (a press and release, then a frame), so the answer is opened the other way the board offers:
// T7 is made from Q1 here, and its dialog's "Q1 and its answer" (FromQuestion) opens it
const inWork = (id: string) => !!document.querySelector(`[data-stack-card="answer-${id}"]`);

describe("closing an Ask answer's dialog reads it (closeAnswer → markRead)", () => {
  it("Q1 starts unread, its answer in Your work; opened (from T7's dialog) and closed, it's read and out of Your work", async () => {
    await draw();
    expect(inWork("Q1")).toBe(true);
    await act(async () => { document.querySelector<HTMLElement>('[data-open-on-tap][data-id="T7"]')!.click(); });
    const from = [...document.querySelectorAll<HTMLButtonElement>("[data-from-question] button")].find(b => b.textContent === "Q1 and its answer")!;
    await act(async () => { from.click(); });
    expect(document.querySelector("[data-answer]")).not.toBeNull();
    expect(sent.some(a => a.kind === "question-read")).toBe(false); // opening alone doesn't read it
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(sent.filter(a => a.kind === "question-read")).toEqual([{ kind: "question-read", id: "Q1" }]);
    expect(inWork("Q1")).toBe(false);
  });
});

// T541 (step 3): a ticket made from a Brainstorm opens its idea, not the old Brainstorm dialog (QuestionActions' brainstorm
// foot, removed)
describe("FromQuestion on a Brainstorm picks its idea", () => {
  const idea = (id: string, title: string) => ({ id, title, state: "active", at, from: "brainstorm", cards: [], messages: 0, track: {}, events: [] });
  /** Opens T7's card (made from Q3) and picks "Q3 and its answer". */
  const fromQ3 = async () => {
    made = "Q3"; more = { ideas: [idea("Q2", "Another"), idea("Q3", "Which rim?")] };
    await draw();
    await act(async () => { document.querySelector<HTMLElement>('[data-open-on-tap][data-id="T7"]')!.click(); });
    const from = [...document.querySelectorAll<HTMLButtonElement>("[data-from-question] button")].find(b => b.textContent === "Q3 and its answer")!;
    expect(from).toBeTruthy();
    await act(async () => { from.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(document.querySelector("[data-answer]")).toBeNull();
  };
  it("T7 made from Q3 (a Brainstorm, an idea): Q3 and its answer opens Q3's chat, no answer dialog", async () => {
    await fromQ3();
    // from Project: Features is asked for, and once the view's wipe ends the Features list (drawn in Features view
    // alone since T634) marks Q3 as the picked idea
    expect(document.querySelector("[data-shape]")?.getAttribute("data-want")).toBe("idea");
    await vi.waitFor(() => expect(document.querySelector("[data-shape]")?.getAttribute("data-view")).toBe("idea"), { timeout: 3000, interval: 50 });
    expect(document.querySelector('[data-id][aria-current="true"]')?.getAttribute("data-id")).toBe("Q3");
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
