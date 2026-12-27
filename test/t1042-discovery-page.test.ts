// @vitest-environment jsdom
// T1042: what a discovery worker makes, on the page: being made over the reply box with Stop, where it ended in the thread
// with its study's buttons, and in a plain question's window. What a press does is the server's (t1042-discovery.test.ts).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { OptionList } from "../board/src/options";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root, answer: Any = { ok: true };
const calls: unknown[][] = [];
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; answer = { ok: true }; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(answer); } });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
const buttons = (el: Element | null) => [...el!.querySelectorAll("button, a.proto-link")].map(b => b.textContent);

const ID = "Q925", NAME = "folding-rail", at = (n: number) => `2026-12-08T10:${String(n).padStart(2, "0")}:00.000Z`, NOW = at(50);
const run = (id: string, state: string, more: Any = {}): Any => ({ id, ask: `Q95${id}`, kind: "prototype", title: "A rail that folds", name: NAME, round: 1, state, at: at(1),
  ...(state === "waiting" ? {} : { startedAt: at(2) }), ...(["done", "stopped"].includes(state) ? { endedAt: at(20) } : {}), ...(state === "done" ? { url: `/previews/${NAME}/` } : {}), ...more });
const page = { name: NAME, title: "A rail that folds", url: `/previews/${NAME}/`, at: at(20), path: "", idea: ID };
/** The sample's idea with `work` in its chat, its page up when `up`, and `verdict` given on it. */
const board = (work: Any[], { up = true, verdict }: { up?: boolean; verdict?: Any } = {}): Any => ({ ...chat,
  studies: [...((chat as Any).studies ?? []), ...(up ? [page] : [])], studyIdeas: { ...(chat as Any).studyIdeas, [NAME]: ID },
  ideas: (chat as Any).ideas.map((i: Any) => (i.id === ID ? { ...i, studies: up ? [{ name: NAME, title: page.title, page: true, url: page.url }] : [], ...(verdict ? { prototype: { study: NAME, title: page.title, url: page.url, verdict } } : { prototype: undefined }), prototypes: undefined } : i)),
  questions: (chat as Any).questions.map((q: Any) => (q.id === ID ? { ...q, work } : q)) });
const value = (state: Any) => ({ state, m, idea: state.ideas.find((i: Any) => i.id === ID), fresh: false, view: "idea", setView: () => {}, about: false, setAbout: () => {}, pickIdea: () => {}, newIdea: () => {}, newTask: () => {}, open: () => {} }) as unknown as ShapeValue;
const draw = (state: Any) => act(async () => root.render(createElement(ShapeContext.Provider, { value: value(state) }, createElement(IdeaChat))));
const making = () => $$(".chat-foot [data-making]"), made = () => $(`.chat-transcript [data-prototype-card=${NAME}]`);

describe("being made", () => {
  it("is over the reply box with Stop, and the box stays in use", async () => {
    await draw(board([run("W1", "running")], { up: false }));
    expect(making()).toHaveLength(1);
    expect(making()[0]!.textContent).toMatch(/^Prototype being madestarted .* agoA rail that foldsStop$/);
    expect($<HTMLTextAreaElement>(".chat-composer textarea")!.disabled).toBe(false);
    await press($("[data-making-stop]"));
    expect(calls).toContainEqual(["stopMaking", "W1"]);
  });
  it("a stop the board refuses says why, and it is still there", async () => {
    answer = { ok: false, error: "It couldn't be stopped" };
    await draw(board([run("W1", "running")], { up: false }));
    await press($("[data-making-stop]"));
    expect(making()[0]!.querySelector("[role=alert]")!.textContent).toBe("It couldn't be stopped");
  });
  it("one that waits for a place says so; one just asked for is starting", async () => {
    await draw(board([run("W4", "waiting", { full: 3 }), run("W5", "waiting", { kind: "research", name: "x" })], { up: false }));
    expect(making()[0]!.textContent).toContain("Prototype waiting");
    expect(making()[0]!.textContent).toContain("Three are being made already. This starts when one is done.");
    expect(making()[1]!.textContent).toMatch(/^Research starting/);
  });
  it("a chat with none has no row", async () => {
    await draw(board([], { up: false }));
    expect($(".chat-makings")).toBeNull();
  });
});

describe("where it ended", () => {
  it("a page has its study's buttons in the thread, and research says nobody checked it", async () => {
    await draw(board([run("W1", "done", { kind: "research" })]));
    expect(buttons(made())).toEqual(["Open", "Approve", "Refine", "Discard"]);
    expect(made()!.textContent).toMatch(/Research(?: ready)?, not checked/);
    expect(making()).toHaveLength(0);
  });
  it("one that was stopped with nothing to show is a line with why", async () => {
    await draw(board([run("W1", "stopped", { why: "You stopped it." })], { up: false }));
    expect($("[data-made=W1]")!.textContent).toBe("Prototype stopped A rail that foldsYou stopped it.");
  });
  it("one stopped at the hour with a page says why over its buttons", async () => {
    await draw(board([run("W1", "stopped", { why: "It reached its hour.", url: page.url })]));
    expect(made()!.textContent).toContain("Prototype stoppedIt reached its hour.");
    expect(buttons(made())).toEqual(["Open", "Approve", "Refine", "Discard"]);
  });
  it("what the worker said of it is over its buttons, and not while the next round is made", async () => {
    const done = run("W1", "done", { note: "Seen in stills only." });
    await draw(board([done]));
    expect(made()!.querySelector("[data-made-note]")!.textContent).toBe("Seen in stills only.");
    await draw(board([done, run("W2", "running", { round: 2, at: at(30) })], { verdict: { how: "refine", at: at(30), words: "Wider" } }));
    expect(made()!.querySelector("[data-made-note]")).toBeNull();
  });
  it("Refine: the next round is being made, with the words and Change; then the page is there to answer again", async () => {
    const verdict = { how: "refine", at: at(30), words: "Wider" }, two = (state: string, more: Any = {}) => run("W2", state, { round: 2, at: at(30), endedAt: at(40), ...more });
    await draw(board([run("W1", "done"), two("running", { endedAt: undefined })], { verdict }));
    expect(made()!.textContent).toContain("Round 2 being madeWider");
    expect(buttons(made())).toEqual(["Open", "Change", "Discard"]);
    expect(making()[0]!.textContent).toMatch(/^Round 2 being made/);
    await draw(board([run("W1", "done"), two("done")], { verdict: { ...verdict, locked: "The next round is published" } }));
    expect(buttons(made())).toEqual(["Open", "Approve", "Refine", "Discard"]);
    expect(made()!.textContent).toContain("Prototype ready · Round 2");
    expect(made()!.textContent).not.toMatch(/Wider|PM/);
    expect($("[data-made=W1]")!.textContent).toBe("Prototype ready A rail that folds");
    await draw(board([run("W1", "done"), two("stopped", { why: "You stopped it.", url: page.url })], { verdict }));
    expect(buttons(made())).toEqual(["Open", "Approve", "Refine", "Discard"]);
    expect(made()!.textContent).toContain("Round 2 stoppedYou stopped it.");
  });
});

describe("the page's own copy of a press", () => {
  const did = (s: Any, a: Any) => apply(s, a, NOW) as Any, work = (r: Any) => r.state.questions.find((q: Any) => q.id === ID).work;
  it("Refine starts the next round at once, and not twice", () => {
    const refine = { kind: "idea-verdict", id: ID, study: NAME, verdict: "refine", text: "Wider" };
    const r = did(board([run("W1", "done")]), refine);
    expect(work(r).at(-1)).toMatchObject({ id: "W2", name: NAME, round: 2, state: "waiting" });
    expect(r.state.ideas.find((i: Any) => i.id === ID).badge).toBe("Round 2 being made");
    expect(did(r.state, refine).error).toMatch(/being made already/);
  });
  it("Stop ends it", () => {
    expect(work(did(board([run("W1", "running")]), { kind: "discovery-stop", id: "W1" }))[0]).toMatchObject({ state: "stopped", why: "You stopped it." });
    expect(did(board([]), { kind: "discovery-stop", id: "W1" }).error).toMatch(/nothing called W1/);
  });
});

it("a plain question's window has the same rows, over its actions", async () => {
  const state = board([run("W1", "done"), run("W2", "running", { name: "other", title: "Another" })]), q = state.questions.find((x: Any) => x.id === ID), no = () => {};
  await act(async () => root.render(createElement(ShapeContext.Provider, { value: value(state) }, createElement(QuestionActions, { q, onOpenIdea: no, archive: no, unarchive: no, dismiss: no, makeIdea: no, makeTask: no, makeStudy: no, respond: async () => true } as Any))));
  expect(buttons($(`[data-question-foot] [data-prototype-card=${NAME}]`))).toEqual(["Open", "Approve", "Refine", "Discard"]);
  expect($("[data-question-foot] [data-making=W2]")!.textContent).toContain("Another");
});

it("the option that asked for it says it is being made, then made", async () => {
  const o = "Study: a rail that folds", pick = { on: "Q1", option: o, make: "study", at: NOW, run: "W1" };
  const list = (p: Any) => act(async () => root.render(createElement(OptionList, { options: [o], acts: { make: { study: () => {} } }, picks: [p] } as Any)));
  await list({ ...pick, writing: true });
  expect($("[data-option-row]")!.textContent).toMatch(/Study being made/);
  await list(pick);
  expect($("[data-option-row]")!.textContent).toMatch(/Study made/);
  expect($("[data-option-row] button")).toBeNull();
});
