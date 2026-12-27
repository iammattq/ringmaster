// @vitest-environment jsdom
// T639: a question the designer asks in Ask is a feature (an idea) the way a Brainstorm is: Active with its chat, Park,
// Make a task and the unread dot; one from before QUESTIONS_FROM is Done. An Assess, a card's answer and a dismissed
// question stay where they were.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ideasOf, isAsked, QUESTIONS_FROM } from "../core/board/ideas.mjs";
import { doneWord } from "../core/board/park-rule.mjs";
import { apply as typed } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat, paneMessages } from "../board/src/ly1/shape/IdeaChat";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const T0 = Date.parse(QUESTIONS_FROM) + 3 * 86_400_000;
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const before = (min: number) => new Date(Date.parse(QUESTIONS_FROM) - min * 60_000).toISOString();
type Parts = Parameters<typeof ideasOf>[0];
const asked = (id: string, over: Record<string, unknown> = {}) => ({ id, at: ago(60), text: `Why did ${id} ship in 0.51?\nmore words`, answer: { at: ago(59), text: "a commit was tagged" }, ...over });
const read = (f: Parts) => ideasOf(f, T0);
const idea = (f: Parts, id: string) => { const i = read(f).ideas.find(x => x.id === id); if (!i) throw new Error(`no idea ${id}`); return i; };

describe("ideasOf: a question the designer asked", () => {
  it("is an Active idea from its question: its first line the title, its chat the question and answer, unread until opened", () => {
    const i = idea({ questions: [asked("Q743")] }, "Q743");
    expect(i).toMatchObject({ id: "Q743", from: "question", state: "active", title: "Why did Q743 ship in 0.51?", badge: "Talking", messages: 2, cards: [], unread: true, at: ago(59) });
    expect(i.track).toEqual({ Talk: [{ text: "This chat", line: "2 messages" }] });
    expect(idea({ questions: [asked("Q743", { read: ago(30) })] }, "Q743").unread).toBeUndefined();
  });
  it("a follow-up joins its chat; its answer is unread again (the response cleared `read`, addFollowUp)", () => {
    const i = idea({ questions: [asked("Q1", { thread: [{ id: "Q2", at: ago(40), text: "and the perf ones?", followUp: "Q1", answer: { at: ago(39), text: "0.51 too" } }] })] }, "Q1");
    expect(i).toMatchObject({ state: "active", messages: 4, at: ago(39), unread: true });
  });
  it("a Brainstorm is as it was", () => {
    const i = idea({ questions: [{ ...asked("Q1"), brainstorm: true }] }, "Q1");
    expect(i).toMatchObject({ from: "brainstorm", state: "active", badge: "Talking" });
  });
  it("QUESTIONS_FROM is the evening T639 merged (6 p.m. UTC, 12 Dec), so a question asked after the merge lands in Active", () => {
    expect(QUESTIONS_FROM).toBe("2026-12-12T18:00:00.000Z");
    expect(idea({ questions: [asked("Q7", { at: "2026-12-12T19:00:00.000Z", answer: { at: "2026-12-12T19:01:00.000Z", text: "yes" } })] }, "Q7").state).toBe("active");
    expect(idea({ questions: [asked("Q8", { at: "2026-12-12T17:00:00.000Z", answer: { at: "2026-12-12T17:01:00.000Z", text: "yes" } })] }, "Q8").state).toBe("done");
  });
  it("one asked and answered before QUESTIONS_FROM is Done, its card left a quick task; a response since brings it to Active", () => {
    const old = asked("Q5", { at: before(60), answer: { at: before(59), text: "yes" }, task: "T9" });
    const r = read({ questions: [old], next: [{ id: "T9", at: before(50), text: "a fix" }] });
    expect(r.ideas).toMatchObject([{ id: "Q5", state: "done", reason: "asked before questions were features", cards: [] }]);
    expect(r.cardIdea).toEqual({});
    const since = { ...old, task: undefined, thread: [{ id: "Q6", at: ago(5), text: "still?", followUp: "Q5" }] };
    expect(idea({ questions: [since] }, "Q5").state).toBe("active");
  });
  it("a card made from it is its card: Queued while it waits, Done once it merged", () => {
    const q = asked("Q1", { archived: ago(30), task: "T5" });
    const queued = idea({ questions: [q], next: [{ id: "T5", at: ago(29), text: "Group the optics changes" }] }, "Q1");
    expect(queued).toMatchObject({ state: "active", badge: "Building 0 of 1", cards: ["T5"] });
    expect(read({ questions: [q], next: [{ id: "T5", at: ago(29), text: "x" }] }).cardIdea).toEqual({ T5: "Q1" });
    const merged = idea({ questions: [q], taken: [{ id: "T5", at: ago(29), text: "x", finished: { at: ago(10), by: "merge" } }] }, "Q1");
    expect(merged).toMatchObject({ state: "done", cardsDone: true });
    // a card that names it by its `question` too
    expect(read({ questions: [asked("Q1")], next: [{ id: "T6", at: ago(5), text: "y", question: "Q1" }] }).cardIdea).toEqual({ T6: "Q1" });
  });
  it("archived without making anything, or Done in Ask: Done", () => {
    expect(idea({ questions: [asked("Q1", { archived: ago(5) })] }, "Q1")).toMatchObject({ state: "done", reason: "archived" });
    expect(idea({ questions: [asked("Q1", { done: ago(5) })] }, "Q1")).toMatchObject({ state: "done", reason: "done in Ask" });
  });
  it("parked by its mark; a look naming its Q is its item", () => {
    expect(idea({ questions: [asked("Q1")], marks: { Q1: { parked: { at: ago(1), reason: "after the release" } } } }, "Q1")).toMatchObject({ state: "parked", reason: "after the release" });
    const r = read({ questions: [asked("Q1")], queue: { look: [], decide: [{ id: "D-Q1split", title: "Split the release?" }] } });
    expect(r.itemIdea).toEqual({ "D-Q1split": "Q1" });
    expect(r.ideas[0]).toMatchObject({ badge: "Needs you: a decide", you: true });
  });
  it("an Assess, a card's answer and a dismissed question are no idea", () => {
    const qs = [asked("Q1", { about: "T7" }), asked("Q2", { cardAnswer: "T8" }), asked("Q3", { dismissed: ago(1) })];
    expect(read({ questions: qs }).ideas).toEqual([]);
    expect(qs.map(isAsked)).toEqual([false, false, false]);
    expect(isAsked(asked("Q4"))).toBe(true);
  });
});

describe("Park's rule: a question archived by a Make is Active by its cards", () => {
  it("doneWord", () => {
    expect(doneWord({ archived: ago(1), task: "T5" })).toBe("");
    expect(doneWord({ archived: ago(1) })).toBe("archived");
    expect(doneWord({ archived: ago(1), task: "T5", brainstorm: true })).toBe("archived");
    expect(doneWord({ closed: ago(1) })).toBe("closed");
  });
  it("the page parks a question idea whose question made a task", () => {
    const st = { ids: { last: { Q: 1, T: 5, F: 0 } }, next: [], questions: [{ ...asked("Q1", { archived: ago(5), task: "T5" }) }],
      ideas: [{ id: "Q1", from: "question", state: "active", title: "t", at: ago(5), badge: "Queued", cards: ["T5"], messages: 2, track: {}, events: [] }] };
    const r = (typed as Any)(st, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" });
    expect(r.error).toBeUndefined();
    expect(r.state.ideas[0]).toMatchObject({ state: "parked", reason: "after the release" });
  });
});

describe("Park and Pick up on the server (actions.mjs)", () => {
  let dir: string, root: string, data: string;
  let mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), paths: typeof import("../core/paths.mjs");
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const file = (name: string) => path.join(data, name);
  const json = (name: string, or: unknown) => (fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name), "utf8")) : or);
  const state = () => ideasOf({ questions: qmod.questionsFor(paths.projectPaths(root)), todo: [], next: json("next.json", []), taken: [], marks: json("ideas.json", {}) });
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t639-"));
    put(path.join(dir, "machine.json"), { projects: [] });
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    vi.stubEnv("RINGMASTER_ASKER", "");
    mod = await import("../core/board/actions.mjs");
    qmod = await import("../core/board/questions.mjs");
    paths = await import("../core/paths.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    data = path.join(root, ".ringmaster");
    put(path.join(data, "config.json"), { name: "proj" });
    mod.setAskerStarter(() => {});
  });
  afterEach(() => { mod.setAskerStarter(null); vi.useRealTimers(); });

  it("an Ask question lands in Active; Park and Pick up keep it, through ideas.json", () => {
    expect(mod.apply(root, { kind: "question", text: "Why did it all go out in 0.51?" })).toBe("");
    put(file("question-answers.json"), { Q1: { at: new Date().toISOString(), text: "a commit was tagged" } });
    expect(state().ideas).toMatchObject([{ id: "Q1", from: "question", state: "active", unread: true }]);
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" })).toBe("");
    expect(state().ideas[0]).toMatchObject({ state: "parked", reason: "after the release" });
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(state().ideas[0]).toMatchObject({ state: "active" });
    expect(json("questions.json", [])).toHaveLength(1);
  });
  it("one made into a task can still be parked; an archived one is Done already", () => {
    put(file("questions.json"), [{ id: "Q1", at: new Date().toISOString(), text: "q", archived: new Date().toISOString(), task: "T5" }, { id: "Q2", at: new Date().toISOString(), text: "r", archived: new Date().toISOString() }]);
    put(file("question-answers.json"), { Q1: { at: new Date().toISOString(), text: "a" }, Q2: { at: new Date().toISOString(), text: "b" } });
    expect(mod.apply(root, { kind: "idea-park", id: "Q2", how: "later", reason: "x" })).toBe("Q2 is done already: it's archived");
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "x" })).toBe("");
  });
  it("an Assess or a card's answer isn't an idea to park", () => {
    put(file("questions.json"), [{ id: "Q1", at: new Date().toISOString(), text: "q", about: "T7" }, { id: "Q2", at: new Date().toISOString(), text: "q", cardAnswer: "T8" }]);
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "x" })).toBe("no idea Q1 on this board");
    expect(mod.apply(root, { kind: "idea-park", id: "Q2", how: "later", reason: "x" })).toBe("no idea Q2 on this board");
  });
});

describe("the question's chat", () => {
  let host: HTMLDivElement, root: Root;
  const calls: unknown[][] = [];
  const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
  beforeEach(() => { (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const ideaOf = (o: Record<string, unknown> = {}) => ({ id: "Q743", from: "question", state: "active", title: "Why did it all ship in 0.51?", at: ago(59), badge: "Talking", cards: [], messages: 2, track: {}, events: [], ...o });
  const draw = (q: Any, i: Any) => act(async () => root.render(createElement(ShapeContext.Provider, {
    value: { state: { ideas: [i], questions: [q], cardIdea: {}, next: [], progress: { stages: {} }, project: { name: "t639" } }, m, idea: i, fresh: false, newIdea: () => {}, view: "idea",
      setView: () => {}, pickIdea: () => {}, open: () => {}, chatSeen: true } as unknown as ShapeValue,
  }, createElement(IdeaChat))));

  it("its answer is Sonnet's; the composer takes a response; its last answer's options make the task or study (T868); its … menu has Rename, Join, Park and Drop alone (T1027, T1031)", async () => {
    const q: Any = asked("Q743");
    expect(paneMessages(ideaOf() as Any, q as Any).map(x => `${x.from}:${x.label}`)).toEqual(["you:You", "pm:Sonnet"]);
    await draw(q, ideaOf({ unread: true }));
    expect(host.querySelector("[data-reply-box]")).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-chat-more]")!.click());
    expect([...document.querySelectorAll("[role=menuitem]")].map(b => b.textContent)).toEqual(["Rename", "Join to another idea", "Park", "Drop"]);
    // the chat on screen reads it (T633)
    expect(calls.filter(c => c[0] === "markRead")).toEqual([["markRead", "Q743"]]);
    const respond = host.querySelector<HTMLTextAreaElement>("[data-reply-box] textarea, textarea[data-reply-box]");
    expect(respond).not.toBeNull();
    const offers = { ...q, answer: { ...q.answer, text: "Which?\n\nOptions:\na. Task: split the release\nb. Study: how it split" } };
    await draw(offers, ideaOf());
    for (const [kind, call, option] of [["task", "makeTask", "Task: split the release"], ["study", "makeStudy", "Study: how it split"]]) {
      await act(async () => host.querySelector<HTMLButtonElement>(`[data-makes="${kind}"] button`)!.click());
      expect(calls.at(-1)).toEqual([call, "Q743", "Q743", option]);
    }
  });
  it("made into a task, it still takes a response (T858), and nothing says it doesn't", async () => {
    await draw(asked("Q743", { archived: ago(5), task: "T5" }), ideaOf({ badge: "Queued", cards: ["T5"] }));
    expect(host.querySelector("[data-reply-box]")).not.toBeNull();
    expect(host.querySelector("[data-chat-rest]")).toBeNull();
  });
  it("one from before QUESTIONS_FROM, in the closed line (T1027), takes a message like any other", async () => {
    await draw(asked("Q5", { at: before(60) }), ideaOf({ id: "Q5", state: "done", reason: "asked before questions were features", aside: "question" }));
    expect(host.querySelector("[data-reply-box]")).not.toBeNull();
    for (const none of ["[data-chat-rest]", "[data-chat-done]"]) expect(host.querySelector(none), none).toBeNull();
    // its … menu, there since T1031
    await act(async () => host.querySelector<HTMLButtonElement>("[data-chat-more]")!.click());
    expect([...document.querySelectorAll("[role=menuitem]")].map(b => b.textContent)).toEqual(["Rename", "Join to another idea"]);
  });
});
