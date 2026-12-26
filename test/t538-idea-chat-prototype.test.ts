// @vitest-environment jsdom
// T872 (T853 card 11): the prototype's card in the chat, with the four verdict buttons and Change; side threads, opened
// where This idea opens; and a prototype's look in For you, which has no verdict of its own and opens the idea at its card.
// How a verdict is recorded is T867's (test/idea-verdict*), how a side thread is kept and answered T869's (test/idea-side*).
import { act, createElement, Fragment, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { choicesOf, ItemBody, useOpener, type Item } from "../board/src/items";
import { ItemFace } from "../board/src/ly1/faces";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { ThisIdea } from "../board/src/ly1/shape/IdeaSide";
import { closeSide, openSideThread } from "../board/src/ly1/shape/SideThread";
import { useBoardModel } from "../board/src/model";
import { parkRefusal } from "../core/board/park-rule.mjs";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root, answer: Any = { ok: true };
const calls: unknown[][] = [];
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; answer = { ok: true }; });
afterEach(async () => { await act(async () => { closeSide(); root.unmount(); }); host.remove(); });

const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(answer); } });
const did = (name: string) => calls.filter(c => c[0] === name);
/** The fixture with `idea` on idea `id`, and `q` on its first question. */
const withIdea = (id: string, idea: Any, q: Any = {}) => ({ ...chat, ideas: chat.ideas.map((i: Any) => (i.id === id ? { ...i, ...idea } : i)), questions: chat.questions.map((x: Any) => (x.id === id ? { ...x, ...q } : x)) }) as Any;
const value = (state: Any, id: string, over: Any = {}) => ({ state, m, idea: state.ideas.find((i: Any) => i.id === id), fresh: false, view: "idea", setView: () => {}, about: false, setAbout: (on: boolean) => calls.push(["setAbout", on]),
  pickIdea: (x: string) => calls.push(["pickIdea", x]), newIdea: (t?: string) => calls.push(["newIdea", t]), newTask: (t: string) => calls.push(["newTask", t]), open: () => {}, ...over }) as ShapeValue;
const draw = (v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, createElement(Fragment, null, createElement(IdeaChat), createElement(ThisIdea)))));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
const typeIn = (el: HTMLElement | null, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el!.dispatchEvent(new Event("input", { bubbles: true }));
});
/** The side panel slides shut: gone once it has left. */
const left = async () => { for (let i = 0; i < 60 && $("[data-side-panel]"); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); }); };
const enter = (el: HTMLElement | null) => act(async () => { el!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

const STUDY = "study:wire-colours";
const proto = { study: "wire-colours", title: "Wire colours: three palettes", url: "/api/study?name=ideas-chat--wire-colours", look: "S31" };
const open = withIdea(STUDY, { prototype: proto }), given = (verdict: Any) => withIdea(STUDY, { prototype: { ...proto, look: undefined, verdict: { at: "2026-12-07T14:00:00.000Z", ...verdict } } });
const verdicts = () => $$("[data-verdict]").map(b => b.textContent);

describe("the prototype's card", () => {
  it("names the prototype, opens its page, and has the four verdicts in one row", async () => {
    await draw(value(open, STUDY));
    expect($$("[data-prototype-card]")).toHaveLength(1);
    expect($("[data-prototype-card]")!.textContent).toContain("Wire colours: three palettes");
    expect($("[data-prototype-card] a")!.getAttribute("href")).toBe(proto.url);
    expect(verdicts()).toEqual(["Proceed", "Refine", "Park", "Drop"]);
    expect($$("[data-status-card-actions]").map(r => r.querySelectorAll("[data-verdict]").length)).toEqual([4]);
  });
  it("is the same on an idea whose chat it was made for", async () => {
    await draw(value(withIdea("Q925", { prototype: proto }), "Q925"));
    expect(verdicts()).toEqual(["Proceed", "Refine", "Park", "Drop"]);
    expect($("[data-chat-composer]")).not.toBeNull();
  });
  it.each(["proceed", "park", "drop"])("%s goes in one press", async how => {
    await draw(value(open, STUDY));
    await press($(`[data-verdict=${how}]`));
    expect(did("giveVerdict")).toEqual([["giveVerdict", STUDY, "S31", how, "", []]]);
  });
  it("Refine asks for its words first, then sends them", async () => {
    await draw(value(open, STUDY));
    await press($("[data-verdict=refine]"));
    expect(did("giveVerdict")).toEqual([]);
    expect(($("[data-refine-send]") as HTMLButtonElement).disabled).toBe(true);
    await typeIn($("[data-refine] textarea"), "Palette C too");
    await press($("[data-refine-send]"));
    expect(did("giveVerdict")).toEqual([["giveVerdict", STUDY, "S31", "refine", "Palette C too", []]]);
  });
  it("Proceed with words already in Refine's box sends them as its notes", async () => {
    await draw(value(open, STUDY));
    await press($("[data-verdict=refine]"));
    await typeIn($("[data-refine] textarea"), "Use B");
    await press($("[data-verdict=proceed]"));
    expect(did("giveVerdict")).toEqual([["giveVerdict", STUDY, "S31", "proceed", "Use B", []]]);
  });
  it("Proceed with Refine's box closed sends no notes, and keeps what was typed there", async () => {
    await draw(value(open, STUDY));
    await press($("[data-verdict=refine]"));
    await typeIn($("[data-refine] textarea"), "Use B");
    await press($("[data-verdict=refine]"));
    await press($("[data-verdict=proceed]"));
    expect(did("giveVerdict")).toEqual([["giveVerdict", STUDY, "S31", "proceed", "", []]]);
    await press($("[data-verdict=refine]"));
    expect(($("[data-refine] textarea") as HTMLTextAreaElement).value).toBe("Use B");
  });
  it("focus stays on the card after a verdict, and goes back to a refused box", async () => {
    await draw(value(open, STUDY));
    $("[data-verdict=park]")!.focus();
    await press($("[data-verdict=park]"));
    expect(document.activeElement).toBe($("[data-prototype-card]"));
    answer = { ok: false, error: "no" };
    await press($("[data-verdict=refine]"));
    await typeIn($("[data-refine] textarea"), "C");
    $("[data-refine] textarea")!.focus();
    await act(async () => { $("[data-refine] textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(did("giveVerdict")).toHaveLength(2);
    expect(document.activeElement).toBe($("[data-refine] textarea"));
  });
  describe("an image in Refine's box", () => {
    const real = globalThis.fetch, sent: unknown[] = [];
    beforeEach(() => { sent.length = 0; globalThis.fetch = ((...a: unknown[]) => { sent.push(a); return new Promise(() => {}); }) as typeof fetch; });
    afterEach(() => { globalThis.fetch = real; });
    /** An image pasted while `on` has the focus; its upload never ends. */
    const paste = (on: HTMLElement) => act(async () => {
      on.focus();
      const e = new Event("paste", { bubbles: true, cancelable: true }), file = new File(["x"], "a.png", { type: "image/png" });
      Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => file }], getData: () => "" } });
      on.dispatchEvent(e);
    });
    const off = () => $$("[data-verdict]").filter(b => (b as HTMLButtonElement).disabled).map(b => b.textContent);
    it("is taken only while the focus is in the box", async () => {
      await draw(value(open, STUDY));
      await press($("[data-verdict=refine]"));
      await paste($("[data-verdict=park]")!);
      expect(sent).toHaveLength(0);
      await paste($("[data-refine] textarea")!);
      expect(sent).toHaveLength(1);
    });
    it("holds Proceed and Refine while it uploads, and no longer once a Park closed the box and Change took it back", async () => {
      await draw(value(open, STUDY));
      await press($("[data-verdict=refine]"));
      await paste($("[data-refine] textarea")!);
      expect(off()).toEqual(["Proceed", "Refine"]);
      await press($("[data-verdict=park]"));
      await draw(value(given({ how: "park", asks: "why" }), STUDY));
      await draw(value(open, STUDY));
      expect(off()).toEqual([]);
    });
  });
  it("a refusal is said on the card, the words kept", async () => {
    answer = { ok: false, error: "S31 is answered already" };
    await draw(value(open, STUDY));
    await press($("[data-verdict=refine]"));
    await typeIn($("[data-refine] textarea"), "Palette C too");
    await press($("[data-refine-send]"));
    expect($("[data-verdict-refused]")!.textContent).toContain("S31 is answered already");
    expect(($("[data-refine] textarea") as HTMLTextAreaElement).value).toBe("Palette C too");
  });
  it("given: what it was and its words, no verdict buttons, and Change", async () => {
    await draw(value(given({ how: "refine", words: "Palette C too" }), STUDY));
    expect(verdicts()).toEqual([]);
    expect($("[data-verdict-given]")!.textContent).toContain("Palette C too");
    await press($("[data-verdict-change]"));
    expect(did("changeVerdict")).toEqual([["changeVerdict", STUDY]]);
  });
  it("Change is gone once the PM has started, which the card says", async () => {
    await draw(value(given({ how: "refine", words: "C", locked: "The PM has started: T900 is on it" }), STUDY));
    expect($("[data-verdict-change]")).toBeNull();
    expect($("[data-prototype-card]")!.textContent).toContain("The PM has started: T900 is on it");
  });
  it("a Park or Drop asks why afterwards, in a line", async () => {
    await draw(value(given({ how: "park", asks: "why" }), STUDY));
    await typeIn($("[data-verdict-why] input"), "after netcode");
    await press($("[data-verdict-why] button[type=submit]"));
    expect(did("verdictWhy")).toEqual([["verdictWhy", STUDY, "after netcode"]]);
  });
});

describe("an open study with no look up", () => {
  it("has its card, with its page and Drop alone: the board refuses a Park on it, being Parked already", async () => {
    await draw(value(chat, STUDY));
    expect($$("[data-prototype-card]")).toHaveLength(1);
    expect($("[data-prototype-card] a")!.getAttribute("href")).toBe(proto.url);
    expect($$("[data-prototype-card] button").map(b => b.textContent)).toEqual(["Drop"]);
    expect(parkRefusal({ id: STUDY, parked: true }, "later")).toBe(`${STUDY} is parked already`);
  });
  it("has it while Active too, its card open (T1024); not once dropped and reopened by a fix", async () => {
    await draw(value(withIdea(STUDY, { state: "active", badge: "Building" }), STUDY));
    expect($("[data-prototype-card] a")!.getAttribute("href")).toBe(proto.url);
    expect($$("[data-prototype-card] button").map(b => b.textContent)).toEqual(["Drop"]);
    await draw(value(withIdea(STUDY, { state: "active", badge: "Fix open", dropped: true }), STUDY));
    expect($("[data-prototype-card]")).toBeNull();
  });
  /** The page's own model over a board that answers when `reply` is called, its state changing as api.ts's does: an
   *  optimistic change shows at once and is taken back by a refusal; a taken action's state shows before its promise ends. */
  const live = async () => {
    const sent: Any[] = [];
    let reply: (r: { ok: boolean; error?: string }) => Promise<void> = async () => {};
    const Page = () => {
      const [state, setState] = useState<Any>(chat);
      const tell = (a: Any, optimistic?: (s: Any) => Any) => new Promise(res => {
        sent.push(a);
        if (optimistic) setState(optimistic);
        reply = r => act(async () => { setState(r.ok ? (apply(state, a) as Any).state : state); res(r); });
      });
      const m = useBoardModel({ act: async () => true, tell } as Any, state, null);
      return createElement(ShapeContext.Provider, { value: value(state, STUDY, { m }) }, createElement(IdeaChat));
    };
    await act(async () => root.render(createElement(Page)));
    return { sent, reply: (r: { ok: boolean; error?: string }) => reply(r) };
  };
  const why = () => $("[data-study-drop-why] input") as HTMLInputElement | null, go = () => $("[data-study-drop-why] button") as HTMLButtonElement | null;
  it.each([["refused", "wire-colours is decided already", "wire-colours is decided already"], ["lost by the network", undefined, "The board didn’t take it"]])("Drop asks why first, then sends it; %s, it says so and keeps the reason", async (_, error, said) => {
    const { sent, reply } = await live();
    await press($("[data-study-drop]"));
    expect(sent).toEqual([]);
    expect(go()!.disabled).toBe(true);
    await typeIn(why(), "not needed");
    await press(go());
    expect(sent).toEqual([{ kind: "study-drop", name: "wire-colours", text: "not needed" }]);
    expect(why()?.value).toBe("not needed"); // still there while it sends, and not sent twice
    expect(go()!.disabled).toBe(true);
    await reply({ ok: false, error });
    expect($("[data-verdict-refused]")!.textContent).toContain(said);
    expect(why()!.value).toBe("not needed");
    expect(go()!.disabled).toBe(false);
  });
  it("dropped, its card goes", async () => {
    const { reply } = await live();
    await press($("[data-study-drop]"));
    await typeIn(why(), "not needed");
    await press(go());
    await reply({ ok: true });
    expect($("[data-prototype-card]")).toBeNull();
  });
});

describe("no verdict buttons outside the card", () => {
  it("an idea with no prototype has none, a decided study's too", async () => {
    for (const id of ["Q925", "study:pool-shapes"]) {
      await draw(value(chat, id));
      expect($$("button").map(b => b.textContent).filter(t => /^(Proceed|Refine|Park|Drop|Go ahead|Needs work)$/.test(t ?? ""))).toEqual([]);
    }
  });
  it("a study's … menu: New task and New brainstorm, the study named and linked", async () => {
    await draw(value(open, STUDY));
    for (const [row, call] of [["New task", "newTask"], ["New brainstorm", "newIdea"]]) {
      await press($("[data-chat-more]"));
      expect($$("[role=menuitem]").map(b => b.textContent)).toEqual(["New task", "New brainstorm"]);
      await press($$("[role=menuitem]").find(b => b.textContent === row)!);
      expect(calls.at(-1)).toEqual([call, expect.stringContaining("From the study “Wire colours: three palettes”")]);
    }
  });
  const look = { kind: "look", id: "S31", title: "Wire colours", l: { id: "S31", at: "", what: "Three palettes", link: proto.url, study: true } } as unknown as Item;
  it("its look in For you offers no answer, on its card or in its dialog, which leads to the card", async () => {
    expect(choicesOf(look).map(c => c.label)).toEqual(["Good", "Needs work"]);
    expect(choicesOf({ ...look, prototype: STUDY } as Item)).toEqual([]);
    await act(async () => root.render(createElement(ShapeContext.Provider, { value: value(open, STUDY) }, createElement(ItemBody, { item: { ...look, prototype: STUDY } as Item, project: "p", answer: async () => true }))));
    expect($$("button").map(b => b.textContent)).toEqual(["Go to its card"]);
    await press($("button"));
    expect(did("pickIdea")).toEqual([["pickIdea", STUDY]]);
  });
  it("its face in For you says no answers either, and that a press opens it", async () => {
    const face = async (it: Item) => { await act(async () => root.render(createElement(ShapeContext.Provider, { value: value(open, STUDY) }, createElement(ItemFace, { it })))); return host.textContent!; };
    expect(await face(look)).toMatch(/Good.*Needs work.*to answer/);
    const proto = await face({ ...look, prototype: STUDY } as Item);
    expect(proto).not.toMatch(/Good|Needs work|to answer/);
    expect(proto).toContain("to open");
  });
  it("it is never pinned over a decide, whose answers would go with it", async () => {
    const slotsOf = async (state: Any) => {
      let slots: Any[] = [];
      const Probe = () => { slots = useBoardModel({ act: async () => true, tell: async () => ({ ok: true }) } as Any, state, null).slots; return null; };
      await act(async () => root.render(createElement(Probe)));
      return slots.filter(s => /^(S31|D7)$/.test(s.id)).map(s => [s.kind, s.id, s.prototype]);
    };
    const paired = (s: Any) => ({ ...s, queue: { ...s.queue, decide: [{ id: "D7", at: "", q: "Which palette?" }], look: [{ id: "S31", at: "", what: "Three palettes", for: "D7" }] } });
    expect(await slotsOf(paired(chat))).toEqual([["pair", "S31", undefined]]);
    expect(await slotsOf(paired(open))).toEqual([["look", "S31", STUDY], ["decide", "D7", undefined]]);
  });
  it("its card in For you opens the idea; any other card opens as it did", async () => {
    let go: (k: string) => void = () => {};
    const Probe = () => { go = useOpener(k => calls.push(["opened", k])); return null; };
    await act(async () => root.render(createElement(ShapeContext.Provider, { value: value(open, "Q925") }, createElement(Probe))));
    await act(async () => { go("S31"); go("D7"); });
    expect(calls).toEqual([["pickIdea", STUDY], ["opened", "D7"]]);
  });
});

const side = { id: "s-1", at: "2026-12-07T14:30:00.000Z", on: "Q925", by: "answer", line: "A review would say for sure.", turns: [{ id: "Q1300", at: "2026-12-07T14:30:00.000Z", text: "Would it?", answer: { at: "2026-12-07T14:31:00.000Z", text: "Yes, for the bridges." } }] };
const threaded = (over: Any = {}) => withIdea("Q925", {}, { sides: [{ ...side, ...over }] });
/** The reply boxes in use: not one in a part that is out of use while a thread is open. */
const boxes = () => $$("textarea").filter(t => !t.closest("[inert], [hidden]"));

describe("side threads", () => {
  it("one shows under its line's message, and opens where This idea does, with the only reply box", async () => {
    await draw(value(threaded(), "Q925", { about: true }));
    expect($("[data-side-panel]")!.textContent).toContain("What you started from");
    expect(boxes()).toHaveLength(1);
    await press($("[data-side-open='s-1']"));
    expect($$("[data-side-panel]")).toHaveLength(1);
    expect($("[data-side-panel]")!.textContent).toContain("A review would say for sure.");
    expect($("[data-side-panel]")!.textContent).toContain("Yes, for the bridges.");
    expect($("[data-side-panel]")!.textContent).not.toContain("What you started from");
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]!.closest("[data-side-panel]")).not.toBeNull();
  });
  it("opening and closing one keeps both half-written replies", async () => {
    await draw(value(threaded(), "Q925"));
    await typeIn(boxes()[0]!, "Half a reply");
    await press($("[data-side-open='s-1']"));
    await typeIn(boxes()[0]!, "Half an aside");
    await act(async () => closeSide());
    await left();
    expect(boxes().map(b => (b as HTMLTextAreaElement).value)).toEqual(["Half a reply"]);
    await press($("[data-side-open='s-1']"));
    expect(boxes().map(b => (b as HTMLTextAreaElement).value)).toEqual(["Half an aside"]);
  });
  it("two on one line keep a half-written reply each, and a new one there starts empty", async () => {
    await draw(value(withIdea("Q925", {}, { sides: [side, { ...side, id: "s-2" }] }), "Q925"));
    const words = async (id: string) => { await press($(`[data-side-open='${id}']`)); return (boxes()[0] as HTMLTextAreaElement).value; };
    expect(await words("s-1")).toBe("");
    await typeIn(boxes()[0]!, "Half an aside");
    expect(await words("s-2")).toBe("");
    await act(async () => openSideThread({ idea: "Q925", on: "Q925", by: "answer", line: side.line, before: ["s-1", "s-2"] }));
    expect((boxes()[0] as HTMLTextAreaElement).value).toBe("");
    expect(await words("s-1")).toBe("Half an aside");
  });
  it("a message goes to it; off while its answer is awaited", async () => {
    await draw(value(threaded(), "Q925"));
    await press($("[data-side-open='s-1']"));
    await typeIn(boxes()[0]!, "And the tuning?");
    await enter(boxes()[0]!);
    expect(did("saySide")).toEqual([["saySide", "Q925", "s-1", "And the tuning?"]]);
    await draw(value(threaded({ turns: [{ id: "Q1300", at: side.at, text: "Would it?" }] }), "Q925"));
    expect((boxes()[0] as HTMLTextAreaElement).disabled).toBe(true);
    expect(($("[data-side-back]") as HTMLButtonElement).disabled).toBe(true);
  });
  it("a new one is made by its first message, then is the thread shown", async () => {
    await draw(value(chat, "Q925"));
    await act(async () => openSideThread({ idea: "Q925", on: "Q925", by: "answer", line: side.line, before: [] }));
    expect(calls).toEqual([]);
    await typeIn(boxes()[0]!, "Would it?");
    await enter(boxes()[0]!);
    expect(did("openSide")).toEqual([["openSide", "Q925", { on: "Q925", by: "answer", line: side.line }, "Would it?"]]);
    await draw(value(threaded(), "Q925"));
    expect($("[data-side-panel]")!.textContent).toContain("Yes, for the bridges.");
  });
  it("a message the board refused comes back in its box, with the reason", async () => {
    answer = { ok: false, error: "The asker is off" };
    await draw(value(threaded(), "Q925"));
    await press($("[data-side-open='s-1']"));
    await typeIn(boxes()[0]!, "And the tuning?");
    await enter(boxes()[0]!);
    expect((boxes()[0] as HTMLTextAreaElement).value).toBe("And the tuning?");
    expect($("[data-side-refused]")!.textContent).toContain("The asker is off");
  });
  it("Bring back and Remove", async () => {
    await draw(value(threaded(), "Q925"));
    await press($("[data-side-open='s-1']"));
    await press($("[data-side-back]"));
    expect(did("bringBack")).toEqual([["bringBack", "Q925", "s-1"]]);
    await press($("[data-side-remove]"));
    expect(did("removeSide")).toEqual([["removeSide", "Q925", "s-1"]]);
    await left();
    expect($("[data-side-panel]")).toBeNull();
  });
  const back = { at: "2026-12-07T14:40:00.000Z", by: "agent", text: "A review settles the bridges." };
  it("a brought-back line stands in the chat and opens its thread", async () => {
    await draw(value(threaded({ back }), "Q925"));
    expect($("[data-side-line='s-1']")!.textContent).toContain("A review settles the bridges.");
    await press($("[data-side-line='s-1'] button"));
    expect($("[data-side-panel]")!.textContent).toContain("Yes, for the bridges.");
  });
  it("Bring back is off once its line is back, until something newer is answered", async () => {
    const off = () => ($("[data-side-back]") as HTMLButtonElement).disabled, turn = { id: "Q1301", at: "2026-12-07T14:45:00.000Z", text: "And ramps?", answer: { at: "2026-12-07T14:46:00.000Z", text: "Ramps too." } };
    await draw(value(threaded({ back }), "Q925"));
    await press($("[data-side-line='s-1'] button"));
    expect(off()).toBe(true);
    await draw(value(threaded({ back, turns: [...side.turns, turn] }), "Q925"));
    expect(off()).toBe(false);
  });
  it("a removed thread's line stays, with nothing to open", async () => {
    await draw(value(threaded({ back, turns: [], removed: "2026-12-07T14:50:00.000Z" }), "Q925"));
    expect($("[data-side-line='s-1']")!.textContent).toContain("A review settles the bridges.");
    expect($("[data-side-line='s-1'] button")).toBeNull();
    expect($("[data-side-open]")).toBeNull();
  });
  it("a slow answer from the board is only for the thread it was asked of", async () => {
    const two = withIdea("Q925", {}, { sides: [side, { ...side, id: "s-2", line: "Another line." }] });
    let land: (r: Any) => void = () => {};
    const slow = () => { answer = new Promise(r => { land = r; }); };
    await draw(value(two, "Q925"));
    for (const [button, result] of [["remove", { ok: true }], ["back", { ok: false, error: "Too late" }]] as const) {
      await act(async () => openSideThread({ idea: "Q925", id: "s-1" }));
      slow();
      await press($(`[data-side-${button}]`));
      await act(async () => openSideThread({ idea: "Q925", id: "s-2" }));
      await act(async () => { land(result); });
      expect($("[data-side-thread]")!.dataset.sideThread).toBe("s-2");
      expect($("[data-side-refused]")).toBeNull();
      expect(($("#side-reply") as HTMLTextAreaElement).disabled).toBe(false);
    }
  });
  it("focus waits on the thread while its message is answered, then is back in its box", async () => {
    await act(async () => openSideThread({ idea: "Q925", id: "s-1" }));
    await draw(value(threaded(), "Q925"));
    $("#side-reply")!.focus();
    await typeIn($("#side-reply"), "And at night?");
    await enter($("#side-reply"));
    const asked = { id: "Q1301", at: "2026-12-07T14:40:00.000Z", text: "And at night?" };
    await draw(value(threaded({ turns: [...side.turns, asked] }), "Q925"));
    expect(($("#side-reply") as HTMLTextAreaElement).disabled).toBe(true);
    expect(document.activeElement).toBe($("[data-side-thread]"));
    await draw(value(threaded({ turns: [...side.turns, { ...asked, answer: { at: asked.at, text: "Yes" } }] }), "Q925"));
    expect(document.activeElement).toBe($("#side-reply"));
  });
  it("New closes it: the same idea picked again has none open", async () => {
    await act(async () => openSideThread({ idea: "Q925", id: "s-1" }));
    await draw(value(threaded(), "Q925"));
    await draw({ ...value(threaded(), "Q925"), idea: null } as Any);
    await draw(value(threaded(), "Q925"));
    await left();
    expect($("[data-side-thread]")).toBeNull();
  });
  it("another idea picked closes it", async () => {
    await draw(value(threaded(), "Q925"));
    await press($("[data-side-open='s-1']"));
    await draw(value(threaded(), "Q924"));
    await draw(value(threaded(), "Q925"));
    await left();
    expect($("[data-side-panel]")).toBeNull();
  });
});

describe("shown at once, as the board will have it (apply.mjs)", () => {
  const NOW = "2026-12-07T15:00:00.000Z";
  const ideaIn = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
  const looks = withIdea(STUDY, { prototype: proto }); looks.queue = { ...looks.queue, look: [{ id: "S31", at: "", what: "Three palettes", link: proto.url, study: true }] };
  it.each([["proceed", "active"], ["refine", "parked"], ["park", "parked"], ["drop", "done"]])("%s: its verdict, its look gone, the idea %s", (verdict, state) => {
    const r = (apply as Any)(looks, { kind: "idea-verdict", id: STUDY, look: "S31", verdict, ...(verdict === "refine" ? { text: "C too" } : {}) }, NOW);
    expect(r.error).toBeUndefined();
    expect(ideaIn(r.state, STUDY)).toMatchObject({ state, prototype: { verdict: { how: verdict, at: NOW } } });
    expect(ideaIn(r.state, STUDY).prototype.look).toBeUndefined();
    expect(ideaIn(r.state, STUDY).prototype.verdict.asks).toBe(["park", "drop"].includes(verdict) ? "why" : undefined);
    expect(r.state.queue.look).toEqual([]);
  });
  it("Drop with a card still being built: Active, as the board has it", () => {
    const busy = withIdea("Q925", { prototype: proto, state: "active", dropped: undefined, track: { Build: [{ text: "T1", line: "building" }] } });
    busy.queue = looks.queue;
    const r = (apply as Any)(busy, { kind: "idea-verdict", id: "Q925", look: "S31", verdict: "drop" }, NOW);
    expect(ideaIn(r.state, "Q925")).toMatchObject({ state: "active", dropped: true, badge: "Fix open" });
  });
  it("Refine with no words is refused in the board's words", () => {
    expect((apply as Any)(looks, { kind: "idea-verdict", id: STUDY, look: "S31", verdict: "refine" }, NOW).error).toBe("Say what to change");
  });
  it("a side thread: made, spoken in, and removed", () => {
    const made = (apply as Any)(chat, { kind: "idea-side", id: "Q925", on: "Q925", by: "answer", line: side.line, text: "Would it?" }, NOW).state;
    const [s] = made.questions.find((q: Any) => q.id === "Q925").sides;
    expect(s).toMatchObject({ on: "Q925", by: "answer", line: side.line, turns: [{ text: "Would it?" }] });
    const gone = (apply as Any)(threaded(), { kind: "idea-side-remove", id: "Q925", side: "s-1" }, NOW).state;
    expect(gone.questions.find((q: Any) => q.id === "Q925").sides ?? []).toEqual([]);
  });
});
