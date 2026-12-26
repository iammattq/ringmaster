// @vitest-environment jsdom
// T874: sending from a rule of a Knowledge document. The whole board is drawn: words selected in a rule (or, on a touch
// screen, a tap on it) offer Task, Ask and Idea; each goes to the board with its rule; what was sent is listed under its
// section; and the rule's link, in the card, the answer and the idea's chat, opens the reader at the rule. How it looks and
// scrolls: board/e2e/t874.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { lifted, readPassage, sentFrom } from "../board/src/passage";
// @ts-expect-error: plain ES module
import { parseDoc, passageText } from "../core/knowledge-docs.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FIXTURE = path.join(import.meta.dirname, "../board/e2e/fixture");
// reads: board/e2e/fixture
const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURE, "ideas.json"), "utf8"));
const fresh = (): Any[] => fs.readdirSync(path.join(FIXTURE, "knowledge")).sort().map(f => parseDoc(fs.readFileSync(path.join(FIXTURE, "knowledge", f), "utf8"), f.slice(0, -3)));
const market = { ...fixture, feedback: { held: 0, new: 0 } };

let phone = false, root: Root | undefined;
/** What the board answers for the documents, and each address asked. */
let answer: () => Promise<Response>, asked: string[] = [];
const docs = (documents: Any[]) => async () => new Response(JSON.stringify({ ok: true, documents }), { status: 200 });
let Board: (p: object) => never;
let menu: typeof import("../board/src/ly1/PhoneMenu");
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async (url: string) => { if (!String(url).startsWith("/api/knowledge-docs")) return new Response("{}", { status: 500 }); asked.push(String(url)); return answer(); },
  });
  // a phone answers max-width, a wide window min-width, and everyone asks for reduced motion: no wipe to wait for
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q) || (phone ? /max-width|coarse/.test(q) : /min-width/.test(q)), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  const BOX = { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20, x: 0, y: 0 };
  Object.assign(Range.prototype, { getBoundingClientRect: () => BOX, getClientRects: () => [BOX] });
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
  menu = await import("../board/src/ly1/PhoneMenu");
});
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
beforeEach(() => { sentActions = []; refuse = ""; answered = undefined; kept = []; localStorage.clear(); asked = []; answer = docs(fresh()); menu.slide.done = true; });
afterEach(async () => { await close(); phone = false; history.replaceState(null, "", "/"); });

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const settle = async (until: () => boolean) => { for (let i = 0; i < 60 && !until(); i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const press = (sel: string) => act(async () => $(sel)!.click());
/** What was sent, the board's words when it refuses one, and what its answer waits for. */
let sentActions: Any[] = [], refuse = "", answered: Promise<void> | undefined, kept: Any[] = [];
async function load(search: string, state: Any = fixture) {
  await close();
  getSelection()?.removeAllRanges();
  history.replaceState(null, "", "/" + search);
  let now = structuredClone(state);
  const draw = () => root!.render(createElement(Board, { board: api, state: now, live: null, dark: true, onTheme: () => {}, updated: false } as never));
  const tell = async (a: Any) => {
    if (a.kind === "idea-keep") kept.push(a);
    if (!a.passage) return { ok: true };
    sentActions.push(a);
    await answered;
    if (refuse) return { ok: false, error: refuse };
    now = (apply(now, a, NOW) as Any).state;
    draw();
    return { ok: true };
  };
  const api = new Proxy({ switching: null, tell } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => draw());
  await act(async () => {});
}
const reader = () => $("[data-doc-reader]");
const DOC = "light-and-mirrors", NOW = "2026-12-23T12:00:00.000Z";
const document_ = () => fresh().find(d => d.slug === DOC)!;
const [first, second] = document_().rules as Any[];
/** A passage as the server writes it into a text (core/knowledge-docs.mjs). */
const carried = (text: string, r = first) => `${text}\n\n${passageText({ doc: DOC, rule: r.name, subject: document_().subject, words: r.text, link: `/?project=ideas&tab=knowledge&doc=${DOC}&rule=${r.name}` })}`;
const passage = (r = first) => ({ doc: DOC, rule: r.name });
/** The board with something sent of each kind, as the server keeps them. */
const withSent = () => {
  const s = structuredClone(fixture);
  s.next = [...(s.next ?? []), { id: "T9001", at: NOW, text: carried("Say it in feet too"), passage: passage() }];
  s.questions = [...(s.questions ?? []),
    { id: "Q9002", at: NOW, text: carried("Why this one?"), passage: passage(), answer: { at: NOW, text: "Because the light bounces." } },
    { id: "Q9003", at: NOW, text: carried("A demo of it"), passage: passage(second), brainstorm: true, answer: { at: NOW, text: "Tell me more." } }];
  s.ideas = [...(s.ideas ?? []), { id: "Q9003", title: "A demo of it", state: "active", from: "brainstorm", at: NOW, badge: "Talking", cards: [], messages: 1, track: {}, events: [] }];
  return s;
};
const words = (name: string) => $(`[data-doc-rule="${name}"] [data-rule-words]`)!;
const named = (label: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].find(b => (b.getAttribute("aria-label") ?? b.textContent!).trim() === label);
const select = async (name: string) => act(async () => {
  const r = document.createRange(), w = words(name);
  r.selectNodeContents(w);
  w.getBoundingClientRect = () => new DOMRect(10, 10, 200, 20); // (jsdom lays nothing out, and the box needs a place)
  getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
  for (const kind of ["pointerdown", "pointerup"]) w.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0 }));
  await new Promise(done => setTimeout(done, 20));
});
const field = () => $<HTMLTextAreaElement>("[data-rule-box] textarea")!;
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
/** What the picked rule offers: levain's menu on a computer, the bar on a touch screen. */
const offer = (label: string) => (phone ? named(label, $(".rm-doc-foot") ?? document.createElement("p")) : $$("[role=menuitem]").find(b => b.textContent!.trim() === label));
const choose = (label: string) => act(async () => offer(label)!.click());
const send = (what: string) => act(async () => named("Send the " + what)!.click());
const openReader = async () => { await load(`?tab=knowledge&doc=${DOC}`); await settle(() => !!reader()); };

describe("a text that came from a rule", () => {
  it("is read back as the server wrote it", () => {
    expect(readPassage(carried("Say it in feet too"))).toEqual({ typed: "Say it in feet too", passage: { doc: DOC, rule: first.name, subject: document_().subject, words: first.text } });
    expect(readPassage("Say it in feet too")).toBeNull();
  });
  it("shows only what was typed, and is listed with where it is now", () => {
    const s = lifted(withSent());
    expect(s.next.at(-1)!.text).toBe("Say it in feet too");
    expect(sentFrom(s, DOC).map(x => [x.kind, x.rule, x.text, x.where])).toEqual([
      ["ask", first.name, "Why this one?", "Answered in For you"], ["idea", second.name, "A demo of it", "Active in Ideas"], ["task", first.name, "Say it in feet too", "Queued in Build and Deploy"]]);
    expect(sentFrom(s, "another")).toEqual([]);
  });
  it("is still listed once an agent has the card, which keeps only the text", () => {
    const s = structuredClone(fixture);
    s.progress = { ...s.progress, started: [...(s.progress?.started ?? []), { id: "T9001", at: NOW, text: carried("Say it in feet too") }] };
    expect(sentFrom(lifted(s), DOC).map(x => [x.id, x.where])).toEqual([["T9001", "In progress in Build and Deploy"]]);
  });
});

describe("sending, on a computer", () => {
  for (const [label, action] of [["Task", { kind: "task" }], ["Ask", { kind: "question" }], ["Idea", { kind: "question", brainstorm: true }]] as const) {
    it(`${label}: words selected in a rule open the menu, then a box, and the rule goes with what is typed`, async () => {
      await openReader();
      await select(first.name);
      await choose(label);
      await type("My words");
      await send(label.toLowerCase());
      expect(sentActions).toEqual([{ ...action, text: "My words", passage: passage() }]);
      await settle(() => !field());
      expect(field()).toBeNull();
      expect($$("[data-sent]").map(e => e.textContent)).toEqual([expect.stringContaining("My words")]);
    });
  }
  it("keeps a half-written line when the document is closed and opened again", async () => {
    await openReader();
    await select(first.name); await choose("Ask"); await type("Half of it");
    await openReader();
    await select(first.name); await choose("Task");
    expect(field().value).toBe("Half of it");
    // another rule has its own
    await openReader();
    await select(second.name); await choose("Task");
    expect(field().value).toBe("");
  });
  it("Escape in the box closes the box; the document closes on the next one", async () => {
    const escape = (at: Element) => act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await openReader();
    await select(first.name); await choose("Ask"); await type("Half of it");
    await escape(field());
    await settle(() => !$("[data-rule-box]"));
    expect(reader()).toBeTruthy();
    await escape(words(first.name));
    await settle(() => !reader());
  });
  it("says why when the board refuses, and keeps the words", async () => {
    refuse = "This card is too long";
    await openReader();
    await select(first.name); await choose("Task"); await type("My words"); await send("task");
    expect($("[data-rule-box]")!.textContent).toContain("This card is too long");
    expect(field().value).toBe("My words");
  });
  describe("while a send is on its way", () => {
    let done: () => void;
    const closeBox = async () => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(() => !field()); };
    beforeEach(async () => {
      answered = new Promise(r => { done = r; });
      await openReader();
      await select(first.name); await choose("Task"); await type("My words"); await send("task");
    });
    it("the words stay in the box and can't be sent twice", async () => {
      expect(field().value).toBe("My words");
      expect(field().readOnly).toBe(true);
      await closeBox();
      await select(first.name); await choose("Task");
      expect(field().value).toBe("");
      await act(async () => done());
      expect(sentActions).toHaveLength(1);
      expect(field()).toBeTruthy();
    });
    it("its answer leaves another rule's box and words alone", async () => {
      await closeBox();
      await select(second.name); await choose("Ask"); await type("Another");
      await act(async () => done());
      await settle(() => $$("[data-sent]").length > 0);
      expect(field().value).toBe("Another");
    });
    it("refused once its box is closed, the words are back in the rule's box", async () => {
      refuse = "This card is too long";
      await closeBox();
      await act(async () => done());
      await select(first.name); await choose("Task");
      expect(field().value).toBe("My words");
    });
  });
  it("offers nothing for words outside the rules", async () => {
    await openReader();
    await act(async () => {
      const h = $("[data-doc-section]")!, r = document.createRange();
      r.selectNodeContents(h); getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
      for (const kind of ["pointerdown", "pointerup"]) h.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0 }));
      await new Promise(done => setTimeout(done, 20));
    });
    expect(offer("Task")).toBeUndefined();
  });
});

describe("sending, on a phone", () => {
  beforeEach(() => { phone = true; });
  it("a tap picks the whole rule, and a second lets it go", async () => {
    await openReader();
    await act(async () => words(first.name).click());
    expect(["Task", "Ask", "Idea"].map(l => !!offer(l))).toEqual([true, true, true]);
    await act(async () => words(first.name).click());
    expect($(".rm-doc-foot")).toBeNull();
  });
  it("the box takes the bar's place, and a line says where it went", async () => {
    await openReader();
    await act(async () => words(second.name).click());
    await choose("Task");
    expect($(".rm-doc-quote")!.textContent).toBe(words(second.name).textContent!.replace(/\s+/g, " ").trim());
    await type("My words"); await send("task");
    expect(sentActions).toEqual([{ kind: "task", text: "My words", passage: passage(second) }]);
    await settle(() => !!$("[data-sent-note]"));
    expect($("[data-sent-note]")!.textContent).toContain("Queued in Build and Deploy");
  });
});

describe("the rule's link", () => {
  const atRule = (name: string) => { expect(reader()!.dataset.docReader).toBe(DOC); expect(document.activeElement).toBe($(`[data-doc-rule="${name}"]`)); };
  it("as an address: the reader opens at the rule, and the address goes back to the board's own", async () => {
    await load(`?tab=knowledge&doc=${DOC}&rule=${second.name}`);
    await settle(() => !!reader());
    atRule(second.name);
    expect(new URLSearchParams(location.search).has("rule")).toBe(false);
  });
  it("says so when the rule is gone", async () => {
    await load(`?tab=knowledge&doc=${DOC}&rule=not-there-now`);
    await settle(() => !!reader());
    expect(reader()!.textContent).toContain("The rule this came from is no longer in this document");
  });
  for (const [what, id, r] of [["the card", "T9001", first], ["the answer", "Q9002", first], ["the idea's chat", "Q9003", second]] as const) {
    it(`from ${what}`, async () => {
      await load(`?tab=knowledge&doc=${DOC}`, withSent());
      await settle(() => !!reader());
      // under its section, and its press goes to it
      // (a press focuses it, and a dialog gives the focus back there as it closes)
      const opener = $(`[data-sent="${id}"] [data-opens]`)!;
      await act(async () => { opener.focus(); opener.click(); });
      await settle(() => !!$("[data-from-rule]"));
      const link = $("[data-from-rule] a")!;
      expect(new URL((link as HTMLAnchorElement).href).search).toBe(`?project=${encodeURIComponent(fixture.project.name)}&tab=knowledge&doc=${DOC}&rule=${r.name}`);
      await act(async () => link.click());
      await settle(() => document.activeElement === $(`[data-doc-rule="${r.name}"]`));
      atRule(r.name);
    });
  }
});

describe("an idea sent from a rule", () => {
  const selectIn = (from: Node, to: Node) => act(async () => {
    const r = document.createRange();
    r.setStartBefore(from); r.setEndAfter(to);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    for (const kind of ["pointerdown", "pointerup"]) from.parentElement!.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0 }));
    await new Promise(done => setTimeout(done, 20));
  });
  it("Keep takes the words typed, never the rule or its link", async () => {
    await load("?tab=idea&idea=Q9003", withSent());
    await settle(() => !!$('[data-message-id="Q9003"] [data-from-rule]'));
    const row = $('[data-message-id="Q9003"]')!, rule = row.querySelector("[data-from-rule]")!;
    await selectIn(rule.firstElementChild!, rule.lastElementChild!);
    expect(offer("Keep this line")).toBeUndefined();
    await selectIn(row.querySelector("article > :last-child")!.firstElementChild!, rule);
    await choose("Keep this line");
    expect(kept.map(k => [k.on, k.by, k.text])).toEqual([["Q9003", "you", "A demo of it"]]);
  });
});
