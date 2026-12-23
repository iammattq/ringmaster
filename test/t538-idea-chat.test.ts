// @vitest-environment jsdom
// T538: the idea's chat as a pane (board/src/ly1/shape/IdeaChat.tsx): the thread with the idea's events placed by
// time, nothing said twice (a review that is back and a saved concept are their event), a draft kept for each idea,
// Park's one button and its required reason, read-only Parked and Done ideas, the follow-from-the-bottom rule, the …
// menu's review row, and the + window's tabs under the switch. The scroll, the phone's pinned composer and the pictures run in
// a real browser: board/e2e/shape-capture.mjs, on the PC.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftKey } from "../core/board/reload.mjs";
import { ShapeContext, type ShapeValue, type Started } from "../board/src/ly1/shape/context";
import { ANSWERER, answererOf, chatLines, draftId, IdeaChat, landingTop, madeBy, paneMessages, restLine } from "../board/src/ly1/shape/IdeaChat";
import { ParkDialog, parkButton, parkFailure, parkRefusal, REASON_MAX } from "../board/src/ly1/shape/ParkDialog";
import { atNewest, follows, waitingFor, type Message } from "../board/src/ly1/QuestionThread";
import { jobRows } from "../board/src/ly1/QuestionActions";
import { TABS, tabOf } from "../board/src/ly1/AddMenu";
import sample from "../board/e2e/fixture/ideas.json";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ideaOf = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
const qOf = (s: Any, id: string) => s.questions.find((q: Any) => q.id === id);
const pane = (s: Any, id: string) => paneMessages(ideaOf(s, id), qOf(s, id));
const said = (l: Message[]) => l.map(m => (m.from === "event" ? `event: ${m.text}` : m.waiting ? `${m.from}: …` : `${m.from}: ${m.text.slice(0, 24)}`));

const calls: unknown[][] = [];
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const value = (state: Any, id?: string, over: Partial<ShapeValue> = {}) => ({ state, m, idea: id ? ideaOf(state, id) : undefined, fresh: false, newIdea: () => {}, newAsked: 0, about: false, setAbout: () => {}, view: "idea", setView: () => {},
  pickIdea: () => {}, open: (t: unknown) => calls.push(["open", t]), ...over }) as unknown as ShapeValue;
/** Shape's part (T866): it holds a new idea's first message until the board has the idea */
const Host = ({ v }: { v: ShapeValue }) => {
  const [started, setStarted] = useState<Started | null>(null);
  return createElement(ShapeContext.Provider, { value: { ...v, started, setStarted } }, createElement(IdeaChat));
};
const draw = (v: ShapeValue) => act(async () => root.render(createElement(Host, { v })));
/** Park's dialog, open: nothing on the page opens its Later and Decided since T868 (they're asked for); a study's Drop does its No */
const drawPark = (v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, createElement(ParkDialog, { idea: v.idea!, open: true, onClose: () => {} }))));
// the phone's composer is a portal on the body: look in the whole page
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const box = () => $("[data-chat-composer] textarea") as HTMLTextAreaElement | null;
const type = (el: HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("the thread: messages and events by time", () => {
  it("the sample's Q712: both sides named, then its events in order, the one that needs you last", () => {
    const l = pane(sample, "Q712");
    expect(l.slice(0, 2).map(x => `${x.from}:${x.label}`)).toEqual(["you:You", `pm:${ANSWERER}`]);
    // Q712's concept is saved (T573): it is its event only, with no draft turn offering Save above it
    expect(l.slice(2).map(x => (x.concept ? `concept:${x.concept.id}` : x.text))).toEqual(["Fable review · $0.84", "Concept saved: light-fading.md", "T520 queued · @light-fading",
      "Went with the rec on T520: fade per tile, not per wire. Reply to change it.", "T520 is ready for a look"]);
    expect(l.at(-1)!.event).toMatchObject({ you: true, open: { kind: "look", id: "L-T520" } });
  });
  it("an event goes before the first turn that came after it, and after a turn of the same moment", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 10, min)).toISOString();
    const q = { id: "Q1", at: at(0), brainstorm: true, text: "first", answer: { at: at(1), text: "answer one" },
      thread: [{ id: "Q2", at: at(10), text: "second", answer: { at: at(11), text: "answer two" } }] };
    const idea = { id: "Q1", from: "brainstorm", state: "active", title: "first", at: at(11), cards: [], messages: 4, track: {},
      events: [{ at: at(1), text: "same moment as answer one" }, { at: at(5), text: "between" }, { at: at(30), text: "after all" }] };
    expect(said(paneMessages(idea as Any, q as Any))).toEqual(["you: first", "pm: answer one", "event: same moment as answer one", "event: between", "you: second", "pm: answer two", "event: after all"]);
  });
  it("a turn still waiting on its answer stays last, an event before its mark", () => {
    expect(said(pane(sample, "Q705")).slice(-3)).toEqual(["you: Glow is too faint on dar", "event: Quick fix T519 attached to this idea", "pm: …"]);
  });
  it("a review that is back is its event only (what stopped it said); one still running is the thread's own line, with no event", () => {
    const backed = pane(chat, "Q925");
    expect(backed.filter(x => x.from === "review")).toEqual([]);
    expect(backed.filter(x => x.from === "event").map(x => x.text)).toEqual(["Fable review back · $0.84"]);
    // the review came back before the second turn: its event sits between them
    expect(said(backed)).toEqual(["you: Is the fade rule sound?", "pm: I think so. A review wou", "event: Fable review back · $0.84", "you: Bridges, then?", "pm: Count a bridge as one ti"]);
    expect(pane(chat, "Q924").filter(x => x.from === "event").map(x => x.text)).toEqual(["Fable review back · $3.90", "Fable review back · $4.12 · stopped at its $4 cap"]);
    const running = pane(chat, "Q926");
    expect(running.filter(x => x.from === "event")).toEqual([]);
    expect(running.filter(x => x.from === "review").map(x => x.review!.running)).toEqual([true]);
  });
  it("a saved concept is its event only; a draft, one being saved and one not saved stay in the thread", () => {
    const of = (id: string) => pane(chat, id).filter(x => x.from === "concept" || x.from === "event").map(x => x.from);
    expect(of("Q921")).toEqual(["event"]);
    expect(pane(chat, "Q921").at(-1)!.text).toBe("Concept saved: wire-hum.md");
    for (const id of ["Q923", "Q922", "Q920", "Q919"]) expect(of(id)).toEqual(["concept"]);
  });
  it("the long thread is 300 messages and events, every key its own", () => {
    const l = pane(chat, "Q929");
    expect(l).toHaveLength(300);
    expect(new Set(l.map(x => x.key)).size).toBe(300);
    expect(l.filter(x => x.from === "event")).toHaveLength(60);
  });
  it("T573: the sample's Q712 draws its saved concept as its event, with no Save as knowledge above it", async () => {
    await draw(value(sample, "Q712"));
    expect($("[data-concept-save]")).toBeNull();
    expect([...document.querySelectorAll('[data-message="event"] .chat-event-text')].map(e => e.textContent)).toContain("Concept saved: light-fading.md");
  });
  it("T573: an event with no time leads, in its own order, as chatLines has it", () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 10, min)).toISOString();
    const q = { id: "Q1", at: at(0), brainstorm: true, text: "first", answer: { at: at(1), text: "answer one" } };
    const idea = { id: "Q1", from: "brainstorm", state: "active", title: "first", at: at(1), cards: [], messages: 2, track: {},
      events: [{ text: "no time one" }, { at: "", text: "no time two" }, { at: at(5), text: "after" }] };
    expect(said(paneMessages(idea as Any, q as Any))).toEqual(["event: no time one", "event: no time two", "you: first", "pm: answer one", "event: after"]);
    expect(chatLines(idea as Any, [q as Any]).map(l => l.text)).toEqual(["no time one", "no time two", "first", "answer one", "after"]);
  });
  it("an idea with no Brainstorm is its title and its events", () => {
    expect(said(paneMessages({ id: "T40", from: "todo", state: "active", title: "a note", at: "2026-12-06T10:00:00.000Z", cards: [], messages: 1, track: {}, events: [{ at: "2026-12-06T11:00:00.000Z", text: "T41 queued" }] } as Any)))
      .toEqual(["you: a note", "event: T41 queued"]);
  });
});

describe("the phone's landing rule (T573)", () => {
  const at = (o: Partial<Parameters<typeof landingTop>[0]>) => landingTop({ paneEnd: 3000, screen: 800, scrollY: 0, stripTop: 0, land: false, ...o });
  it("following only moves down, to the pane's end at the screen's foot", () => {
    expect(at({ scrollY: 0 })).toBe(2200);
    expect(at({ scrollY: 2200 })).toBeNull();
    expect(at({ scrollY: 2600 })).toBeNull();
  });
  it("a landing goes to the pane's end up as well as down", () => {
    expect(at({ land: true, scrollY: 0 })).toBe(2200);
    expect(at({ land: true, scrollY: 2600 })).toBe(2200);
  });
  it("a landing never goes above the strip's top (T568): a short thread lands with the strip under its pills", () => {
    expect(at({ land: true, paneEnd: 600, stripTop: 261, scrollY: 1500 })).toBe(261);
    expect(at({ land: true, paneEnd: 600, stripTop: 261, scrollY: 0 })).toBe(261);
    // following ignores the strip's top: nothing to move down to
    expect(at({ paneEnd: 600, stripTop: 261, scrollY: 0 })).toBeNull();
  });
  it("a thread that fits from the page's top stays put", () => {
    expect(at({ land: true, paneEnd: 700 })).toBeNull();
    expect(at({ paneEnd: 700 })).toBeNull();
  });
});

describe("the follow rule", () => {
  it("at the newest within 24 px of the end", () => {
    expect(atNewest(1000, 500, 500)).toBe(true);
    expect(atNewest(1000, 480, 500)).toBe(true);
    expect(atNewest(1000, 470, 500)).toBe(false);
  });
  it("follows from the bottom, or the designer's own message; never an answer or an event while they read further up", () => {
    const you = { key: "a", from: "you", at: "", text: "x" } as Message, pm = { key: "b", from: "pm", at: "", text: "y" } as Message;
    const event = { key: "c", from: "event", at: "", text: "z" } as Message, waiting = { key: "d", from: "pm", at: "", text: "", waiting: true } as Message;
    expect(follows(true, [you, pm])).toBe(true);
    expect(follows(false, [you, pm])).toBe(false);
    expect(follows(false, [you, pm, event])).toBe(false);
    expect(follows(false, [pm, you, waiting])).toBe(true);
  });
});

describe("the composer", () => {
  it("an Active idea: Respond… and nothing under it; This idea and … in the head (T868)", async () => {
    await draw(value(chat, "Q925"));
    expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe("active");
    expect($("[data-chat-label]")!.textContent).toBe("Feature · Q925");
    expect($("[data-chat-title]")!.textContent).toBe("Is the fade rule sound?");
    expect(box()!.placeholder).toBe("Respond…");
    expect(box()!.disabled).toBe(false);
    expect([...$("[data-chat-head]")!.querySelectorAll("button")].map(b => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["This idea", "More"]);
  });
  it("waiting on the first answer: the box is off and there is no … menu yet", async () => {
    await draw(value(chat, "Q930"));
    expect(box()!.disabled).toBe(true);
    expect(box()!.placeholder).toBe("Waiting for Opus…");
    expect($("[data-chat-more]")).toBeNull();
  });
  it.each([
    [{ agent: "codex", model: "gpt-6.3-astra", effort: "high" }, "Codex · Astra 6.3"],
    [{ agent: "claude", model: "sonnet", effort: "low" }, "Sonnet"],
    [{ agent: "codex" }, "Codex"],
  ])("names the saved Feature model in replies, waiting turns and the composer (%s)", async (featurePick, label) => {
    const state = structuredClone(chat);
    const q = qOf(state, "Q930");
    q.featurePick = featurePick;
    q.answer = { at: q.at, text: "First reply" };
    q.thread = [{ id: "Q931", at: q.at, text: "More?" }];
    await draw(value(state, "Q930"));
    const replies = [...host.querySelectorAll('[data-message="pm"]')];
    expect(replies[0].querySelector("article .type-caption > span")!.textContent).toBe(label);
    expect(replies[1].textContent).toContain(`Waiting for ${label}…`);
    expect(box()!.placeholder).toBe(`Waiting for ${label}…`);
  });
  it("keeps the previous labels for unmarked Ask and Feature threads", () => {
    expect(answererOf({ id: "Q1", text: "Ask", at: "" })).toBe("Sonnet");
    expect(answererOf(qOf(chat, "Q930"))).toBe("Opus");
  });
  it("a draft is kept for each idea, and New has its own", async () => {
    expect(draftId("Q925")).not.toBe(draftId("Q924"));
    expect(draftId()).toBe("idea-chat-new");
    await draw(value(chat, "Q925"));
    await type(box()!, "half a thought");
    expect(localStorage.getItem(draftKey("ideas-chat", draftId("Q925")))).toBe("half a thought");
    await draw(value(chat, "Q924"));
    expect(box()!.value).toBe("");
    await type(box()!, "another");
    await draw(value(chat, "Q925"));
    expect(box()!.value).toBe("half a thought");
    await draw(value(chat, undefined, { fresh: true }));
    expect(box()!.value).toBe("");
    await draw(value(chat, "Q924"));
    expect(box()!.value).toBe("another");
  });
  it("an event's Open shows what it names", async () => {
    await draw(value(sample, "Q712"));
    const events = [...document.querySelectorAll<HTMLElement>("[data-message=event]")];
    expect(events).toHaveLength(5);
    expect(events.filter(e => e.hasAttribute("data-you")).map(e => e.textContent)).toEqual(["T520 is ready for a lookOpen"]);
    // one that names nothing has no Open
    expect(events[3]!.querySelector("button")).toBeNull();
    await act(async () => { events[0]!.querySelector("button")!.click(); });
    expect(calls.at(-1)).toEqual(["open", { kind: "review", id: "Q712-R1" }]);
  });
});

describe("New, and no idea picked", () => {
  it("New is a conversation: one line, the box, no tools", async () => {
    await draw(value(chat, undefined, { fresh: true }));
    expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe("new");
    expect($("[data-chat-empty]")!.textContent).toBe("Start anywhere. One line is enough.");
    expect(box()!.placeholder).toBe("What’s on your mind?");
    expect($("[data-chat-more]")).toBeNull();
    expect($("[data-park]")).toBeNull();
  });
  it("its first message starts the idea and shows as sent, waiting on its answer", async () => {
    await draw(value(chat, undefined, { fresh: true }));
    await type(box()!, "Mirrors could split a beam");
    await act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(calls.at(-1)).toEqual(["brainstorm", "Mirrors could split a beam", []]);
    expect([...document.querySelectorAll("[data-message]")].map(e => e.getAttribute("data-message"))).toEqual(["you", "pm"]);
    expect(box()!.disabled).toBe(true);
  });
  it("no idea picked says so, with no box", async () => {
    await draw(value(chat));
    expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe("none");
    expect($("[data-chat-empty]")!.textContent).toBe("This feature isn’t on the board. Pick another from the list, or press New.");
    expect(box()).toBeNull();
  });
});

describe("Parked and Done", () => {
  it("what stands over a Parked idea's composer, and in a Done one's place", () => {
    expect(restLine(ideaOf(chat, "Q910"))).toEqual({ text: "Parked: waits for netcode", pickUp: true });
    expect(restLine(ideaOf(chat, "Q909"))).toEqual({ text: "Shipped in v0.35.0" });
    expect(restLine(ideaOf(chat, "Q908"))).toEqual({ text: "Dropped: too slow to read" });
    expect(restLine(ideaOf(chat, "Q925"))).toBeNull();
    expect(restLine({ ...ideaOf(chat, "Q910"), from: "study" })).toEqual({ text: "Parked: waits for netcode" });
  });
  it("a Parked idea: its thread, its composer under Pick up (T858; no Drop, T868), no … menu; Pick up brings its shelved cards back", async () => {
    await draw(value(chat, "Q910"));
    expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe("parked");
    expect(document.querySelectorAll("[data-message]").length).toBe(4);
    expect(box()).not.toBeNull();
    expect($("[data-chat-more]")).toBeNull();
    expect($("[data-chat-rest]")!.textContent).toBe("Parked: waits for netcodePick up");
    await act(async () => { $("[data-pick-up]")!.click(); });
    expect(calls.at(-1)).toEqual(["pickUpIdea", "Q910", ["T530"]]);
  });
  it("a Done idea, shipped or dropped: no composer and no Pick up", async () => {
    await draw(value(chat, "Q909"));
    expect($("[data-chat-rest]")!.textContent).toBe("Shipped in v0.35.0");
    expect($("[data-chat-composer]")).toBeNull();
    expect($("[data-pick-up]")).toBeNull();
    await draw(value(chat, "Q908"));
    expect($("[data-chat-rest]")!.textContent).toBe("Dropped: too slow to read");
    expect($("[data-chat-composer]")).toBeNull();
  });
});

describe("Done by its cards (T632): the composer stays", () => {
  const cardsDone = () => ({ ...chat, ideas: chat.ideas.map((i: Any) => (i.id === "Q925" ? { ...i, state: "done", reason: "its cards are done", cardsDone: true, badge: undefined } : i)) });
  it("no bar in the composer's place", () => {
    expect(restLine(ideaOf(cardsDone(), "Q925"))).toBeNull();
  });
  it("its thread and the composer, no Park; a response goes to its Brainstorm", async () => {
    await draw(value(cardsDone(), "Q925"));
    expect($("[data-pane=chat]")!.getAttribute("data-chat")).toBe("done");
    expect($("[data-chat-rest]")).toBeNull();
    expect($("[data-park]")).toBeNull();
    expect(box()).not.toBeNull();
    await type(box()!, "One more thing about the rail");
    await act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(calls.at(-1)).toEqual(["respond", "Q925", "One more thing about the rail"]);
  });
});

describe("Park", () => {
  it("one button: Park, or Drop while No is chosen; off until there's a reason", () => {
    expect(parkButton("later", "")).toEqual({ label: "Park", off: true });
    expect(parkButton("later", "   ")).toEqual({ label: "Park", off: true });
    expect(parkButton("later", "waits for netcode")).toEqual({ label: "Park", off: false });
    expect(parkButton("no", "")).toEqual({ label: "Drop", off: true });
    expect(parkButton("no", "too slow to read")).toEqual({ label: "Drop", off: false });
  });
  it("the board's own refusals, in its words: no reason, one too long, an idea parked already", () => {
    expect(parkRefusal(chat as Any, "Q925", "later", "waits for netcode")).toBeNull();
    expect(parkRefusal(chat as Any, "Q925", "no", "too fiddly")).toBeNull();
    expect(parkRefusal(chat as Any, "Q925", "later", " ")).toBe("Say why it's parked, in a line");
    expect(parkRefusal(chat as Any, "Q925", "no", "")).toBe("Say why it's dropped, in a line");
    expect(parkRefusal(chat as Any, "Q925", "later", "x".repeat(REASON_MAX + 1))).toMatch(/at most 200 characters/);
    expect(parkRefusal(chat as Any, "Q910", "later", "again")).toBe("Q910 is parked already");
  });
  it("a Park the server refused says the server's reason; the general line only when there is none", () => {
    expect(parkFailure("Q925 has a review running: wait for it, or stop it first.")).toBe("Q925 has a review running: wait for it, or stop it first. Nothing changed.");
    expect(parkFailure("Q910 is parked already")).toBe("Q910 is parked already. Nothing changed.");
    expect(parkFailure()).toBe("The board didn’t take it. Nothing changed: try again.");
    expect(parkFailure(" ")).toBe("The board didn’t take it. Nothing changed: try again.");
  });
});

describe("review 1", () => {
  it("the waiting line names a model plainly and a role with the: Waiting for Opus…, Waiting for the PM", () => {
    expect(waitingFor(ANSWERER)).toBe("Waiting for Opus…");
    expect(waitingFor()).toBe("Waiting for the PM");
    expect(waitingFor("Host")).toBe("Waiting for the Host");
  });
  it("a Parked or dropped idea's concept draft keeps Save and Edit", async () => {
    const q = (chat as Any).questions.find((x: Any) => x.concepts?.some((c: Any) => !c.save && !c.writing && !c.lost));
    expect(q).toBeTruthy();
    for (const state of ["parked", "done"]) {
      const s = { ...chat, ideas: (chat as Any).ideas.map((i: Any) => (i.id === q.id ? { ...i, state, ...(state === "parked" ? { parked: { at: i.at, reason: "waits" } } : { dropped: { at: i.at, reason: "no" } }) } : i)) };
      await draw(value(s, q.id));
      expect(!!$("[data-chat-composer]")).toBe(state === "parked");
      expect($("[data-concept-save]")).not.toBeNull();
      expect($("[data-concept-edit-toggle]")).not.toBeNull();
    }
  });
  it("Summarize to doc while it writes: its row in the … menu says so, off", async () => {
    const q = (chat as Any).questions.find((x: Any) => x.concepts?.some((c: Any) => c.writing));
    await draw(value(chat, q.id));
    await act(async () => { $("[data-chat-more]")!.click(); });
    expect($("[data-summarize=writing]")!.textContent).toBe("Summarizing…");
    expect(($("[data-summarize]") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the … menu's review row", () => {
  it("the review with its cap, alone (T868: a study is one of the agent's options)", () => {
    expect(jobRows(qOf(chat, "Q925")).map(r => [r.value, r.label, !!r.disabled])).toEqual([["review", "Fable review · cap $4", false]]);
  });
  it("a review running: its row says so, off", () => {
    expect(jobRows(qOf(chat, "Q926"))[0]).toEqual({ value: "review", label: "Fable review running", disabled: true });
  });
  it("the idea's job money spent: Raise the limit…, which asks first", async () => {
    const [raise] = jobRows(qOf(chat, "Q924"));
    expect(raise).toMatchObject({ value: "raise", label: "Raise the limit…", asks: { line: "$9.52 of this feature’s $10 for jobs is spent. Raise the limit to $20?", go: "Raise to $20" } });
    await draw(value(chat, "Q924"));
    calls.length = 0;
    await act(async () => { $("[data-chat-more]")!.click(); });
    await act(async () => { $("[data-job=raise]")!.click(); });
    expect(calls).toEqual([]);
    expect($("[data-chat-raise] p")!.textContent).toBe(raise.asks!.line);
    await act(async () => { $("[data-chat-raise] button")!.click(); });
    expect(calls).toEqual([["raiseJobs", "Q924"]]);
  });
});

describe("the + window's tabs under the switch", () => {
  it("Feature, then Task, then Ask a question (T643: the designer's order); no Idea", () => {
    expect(TABS.map(t => t.id)).toEqual(["feature", "task", "question"]);
  });
  it("a tab kept from the old shape that's gone falls to Task", () => {
    expect(tabOf("idea")).toBe("task");
    expect(tabOf("question")).toBe("question");
    expect(tabOf("")).toBe("task");
  });
});

describe("T558: the review's minors", () => {
  const enter = () => act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  it("New's follow binds to its thread once the message is sent (the list exists only then)", async () => {
    const boxes: Element[] = [];
    const add = HTMLElement.prototype.addEventListener;
    HTMLElement.prototype.addEventListener = function (this: HTMLElement, type: string, ...rest: unknown[]) {
      if (type === "scroll" && this.hasAttribute("data-chat-scroll")) boxes.push(this);
      return (add as Any).call(this, type, ...rest);
    } as Any;
    try {
      await draw(value(chat, undefined, { fresh: true }));
      expect(boxes).toHaveLength(0); // no thread yet: nothing to follow
      await type(box()!, "Mirrors could split a beam");
      await enter();
      expect($("[data-chat-scroll] [role=log] article")).not.toBeNull();
      expect(boxes).toEqual([$("[data-chat-scroll]")]);
    } finally { HTMLElement.prototype.addEventListener = add; }
  });
  it("New picks its own Brainstorm: the new one with its words, not one an Ask made at the same moment", async () => {
    const at = "2026-12-07T15:00:00.000Z", sent = { text: "Mirrors could split a beam", before: new Set(["Q925"]) };
    const idea = (id: string) => ({ id, from: "brainstorm", state: "active", title: id, at, cards: [], messages: 1, track: {}, events: [] });
    const ideas = [idea("Q925"), idea("Q931"), idea("Q932")] as Any;
    const questions = [{ id: "Q931", at, brainstorm: true, text: "From an Ask: is the glow right?" }, { id: "Q932", at, brainstorm: true, text: "Mirrors could split a beam" }] as Any;
    expect(madeBy(sent, ideas, questions)!.id).toBe("Q932");
    expect(madeBy(sent, ideas.slice(0, 2), questions)).toBeUndefined();
    // on the pane: the board's next state holds both; New picks its own
    const picked: string[] = [];
    const v = (s: Any) => value(s, undefined, { fresh: true, pickIdea: (id: string) => picked.push(id) });
    await draw(v(chat));
    await type(box()!, "Mirrors could split a beam");
    await enter();
    const next = { ...chat, ideas: [idea("Q931"), idea("Q932"), ...(chat as Any).ideas], questions: [...questions, ...(chat as Any).questions] };
    await draw(v(next));
    expect(picked).toEqual(["Q932"]);
  });
  it("a response the network lost comes back in its idea's box, unless something new was typed there", async () => {
    const lost = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(name !== "respond"); } });
    await draw(value(chat, "Q925", { m: lost as Any }));
    await type(box()!, "And if the bridge is diagonal?");
    await enter();
    expect(calls.at(-1)).toEqual(["respond", "Q925", "And if the bridge is diagonal?"]);
    expect(box()!.value).toBe("And if the bridge is diagonal?");
  });
  it("a parked idea says Parked: … once, in its bar; a dropped one Dropped: … once", async () => {
    for (const [id, words] of [["Q910", "Parked: waits for netcode"], ["Q908", "Dropped: too slow to read"]]) {
      expect(ideaOf(chat, id).events.map((e: Any) => e.text)).toContain(words);
      expect(pane(chat, id).map(x => x.text)).not.toContain(words);
      await draw(value(chat, id));
      expect(document.body.textContent!.split(words).length - 1).toBe(1);
      expect($("[data-chat-rest]")!.textContent).toContain(words);
    }
    // a parked study's bar says Study: …, so its events stay
    const study = { ...ideaOf(chat, "study:wire-colours"), events: [{ at: "2026-12-07T10:00:00.000Z", text: "Parked: B reads best at night" }] };
    expect(paneMessages(study).map(x => x.text)).toContain("Parked: B reads best at night");
  });
  it("every event's key is its own, the same words at the same moment too", () => {
    const at = "2026-12-06T11:00:00.000Z";
    const i = { id: "T40", from: "todo", state: "active", title: "a note", at: "2026-12-06T10:00:00.000Z", cards: [], messages: 1, track: {},
      events: [{ at, text: "T41 queued" }, { at, text: "T41 queued" }, { at, text: "T42 queued" }] };
    const l = paneMessages(i as Any).filter(x => x.from === "event");
    expect(l).toHaveLength(3);
    expect(new Set(l.map(x => x.key)).size).toBe(3);
    expect(l[0]!.key).toBe(`event-${at}-T41 queued`);
  });
  it("the pane's ResizeObserver is made once, not on every draw", async () => {
    const was = (globalThis as Any).ResizeObserver;
    let made = 0;
    (globalThis as Any).ResizeObserver = class { constructor() { made++; } observe() {} disconnect() {} unobserve() {} };
    try {
      await draw(value(chat, "Q925"));
      const first = made;
      expect(first).toBeGreaterThan(0);
      await type(box()!, "a");
      await type(box()!, "ab");
      await draw(value(chat, "Q925"));
      expect(made).toBe(first);
    } finally { (globalThis as Any).ResizeObserver = was; }
  });
  it("the phone's column room is fitted again when only the pinned pills' height changes (a pill wraps)", async () => {
    const was = (globalThis as Any).ResizeObserver;
    const watchers: { cb: () => void; seen: Element[] }[] = [];
    (globalThis as Any).ResizeObserver = class {
      w = { cb: () => {}, seen: [] as Element[] };
      constructor(cb: () => void) { this.w.cb = cb; watchers.push(this.w); }
      observe(e: Element) { this.w.seen.push(e); } disconnect() { this.w.seen = []; } unobserve() {}
    };
    const wrap = document.createElement("div"), pills = document.createElement("div"), strip = document.createElement("div");
    const rail = document.createElement("div"), page = document.createElement("div"), body = document.createElement("div"), column = document.createElement("div");
    pills.setAttribute("data-pills", ""); strip.setAttribute("data-strip", ""); rail.setAttribute("data-rail", ""); column.className = "column";
    let pillH = 40;
    Object.defineProperty(pills, "offsetHeight", { get: () => pillH });
    column.append(host); body.append(column); page.append(body); rail.append(page); strip.append(rail); wrap.append(pills, strip); document.body.append(wrap);
    try {
      await draw(value(chat, "Q925"));
      const before = column.style.minHeight;
      expect(before).toMatch(/^\d+px$/);
      pillH = 80; // a pill wrapped: nothing else changed size
      await act(async () => { for (const w of watchers) if (w.seen.includes(pills)) w.cb(); });
      expect(column.style.minHeight).toBe(`${parseInt(before) - 40}px`);
    } finally { (globalThis as Any).ResizeObserver = was; document.body.append(host); wrap.remove(); }
  });
  it("Park's No is a drop: its words say so and there is no Summarize to doc; Later keeps it, ticked", async () => {
    await drawPark(value(chat, "Q925"));
    const tick = () => document.querySelector<HTMLInputElement>("input#park-summarize-Q925");
    expect(tick()?.checked).toBe(true);
    const no = [...document.querySelectorAll<HTMLElement>("[data-park-dialog] [role=radio]")].find(b => b.textContent === "No (Done, dropped)")!;
    await act(async () => { no.click(); });
    expect($("[data-park-words]")!.textContent).toBe("Dropping says no: it goes to Done with its reason.");
    expect($("[data-park-summarize]")).toBeNull();
    expect(tick()).toBeNull();
    const later = [...document.querySelectorAll<HTMLElement>("[data-park-dialog] [role=radio]")].find(b => b.textContent === "Later (Parked)")!;
    await act(async () => { later.click(); });
    expect(tick()?.checked).toBe(true);
  });
  it("Save as knowledge/… is one line that fits the pane: its words in a truncating span, the whole name in its tip", async () => {
    await draw(value(chat, "Q923"));
    const save = $("[data-concept-save]")!;
    expect(save.getAttribute("title")).toBe("Save as knowledge/wire-hum.md");
    expect(save.querySelector("span.truncate")!.textContent).toBe("Save as knowledge/wire-hum.md");
    expect(save.className).toMatch(/max-w-full/);
    // levain's wrapper span is the row's item: the row holds it to the pane's width (the overflow T558's capture found)
    const wrap = save.parentElement!, row = wrap.parentElement!;
    expect(wrap.tagName).toBe("SPAN");
    expect(row.className).toMatch(/\[&>span\]:max-w-full/);
    expect(row.className).toMatch(/\[&>span\]:min-w-0/);
    expect(save.querySelector("span.truncate")!.className).toMatch(/min-w-0/);
  });
  it("the Q910 fixture's turns are in order: each answer after its message", () => {
    const q = qOf(chat, "Q910");
    for (const t of [q, ...q.thread]) expect(Date.parse(t.answer.at)).toBeGreaterThan(Date.parse(t.at));
    expect(Date.parse(q.thread[0].at)).toBeGreaterThan(Date.parse(q.answer.at));
  });
});
