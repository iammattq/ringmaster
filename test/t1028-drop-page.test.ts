// @vitest-environment jsdom
// T1028, the page: Drop asks first, on a row, in a chat and on one study, in the server's words; a refusal asks again with the
// new list; a failed stop says why; an idea or a study with a task has no Drop; each of an idea's studies has its own card or
// row; and a dropped idea's link, and a link to a dropped study, say so. The board's own model; the ideas are made up.
import { act, createElement, Fragment, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { wasDropped } from "../core/board/drop-words.mjs";
import { apply } from "../board/src/apply.mjs";
import { DroppedStudies, Markdown } from "../board/src/markdown";
import { askDropIn, showsIdea } from "../board/src/ly1/shape/arriving";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { useBoardModel } from "../board/src/model";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
const texts = (sel: string) => $$(sel).map(b => b.textContent);

const ID = "Q925";
const withIdea = (more: Any = {}, state: Any = {}) => ({ ...chat, ...state, ideas: chat.ideas.map((i: Any) => (i.id === ID ? { ...i, ...more } : i)) }) as Any;
const study = (name: string, more: Any = {}) => ({ name, title: `The ${name}`, url: `/api/study?name=x--${name}`, tasks: [], ...more });
const LIST = { ok: true, id: ID, whole: true, key: "k1", title: "Drop this idea?", lines: ["Its chat goes.", "It can't be undone."], button: "Drop" };

/** The page over `state`: `asks` answers each ask in turn (the last again after), `went` each press; `sent` what was pressed. */
const page = async (state: Any, { asks = [LIST], went = [{ ok: true }], view = "chat", over = {} as Any }: Any = {}) => {
  const sent: Any[] = [], asked: Any[] = [], made: Any[] = [];
  let set: (s: Any) => void = () => {};
  const next = (l: Any[]) => (l.length > 1 ? l.shift() : l[0]);
  const Page = () => {
    const [s, change] = useState<Any>(state);
    set = change;
    const take = async (a: Any, now?: (s: Any) => Any) => { sent.push(a); if (now) change(now); return next(went); };
    const m = { ...useBoardModel({ act: async (a: Any, now?: Any) => (await take(a, now)).ok, tell: take } as Any, s, null), askDrop: async (...a: Any[]) => { asked.push(a); return next(asks); } };
    const value = { state: s, m, idea: s.ideas.find((i: Any) => i.id === ID) ?? null, picked: ID, view: "idea", setView: () => {}, fresh: false, about: false, setAbout: () => {},
      pickIdea: () => {}, open: () => {}, newTask: (t: string) => made.push(["task", t]), newIdea: (t: string) => made.push(["idea", t]), ...over } as unknown as ShapeValue;
    return createElement(ShapeContext.Provider, { value }, createElement(view === "list" ? IdeasList : IdeaChat));
  };
  await act(async () => root.render(createElement(Page)));
  return { sent, asked, made, set: (s: Any) => act(async () => set(s)) };
};
const menuDrop = async () => { await press($("[data-chat-more]")); await press($("[data-move=drop]")); };
const rowMenu = async () => { await press($(`[data-id="${ID}"] [data-row-more]`)); return $$("[data-move]"); };
const DROP = { kind: "idea-drop", id: ID, confirm: "k1" };

describe("one of its studies", () => {
  const two = [study("reef"), study("dune")];
  it("while it stops, the chat and the row name it, not the whole idea", async () => {
    const drops = { [ID]: { study: "dune", at: "2026-12-26T01:00:00.000Z" } };
    await page(withIdea({ studies: two }, { drops }));
    expect($("[data-drop-state=going]")!.textContent).toBe("Discarding the study “The dune”…");
    await act(async () => root.render(null));
    await page(withIdea({ studies: two }, { drops }), { view: "list" });
    expect($("[data-drop-state=going]")!.textContent).toBe("Discarding the study “The dune”…");
  });
  it("a study-born idea with two and no look up shows its own once, with no Discard while there is a task on it", async () => {
    const own = { id: "study:reef", from: "study", state: "active", studies: two, tasks: [], cards: [], prototype: undefined, prototypes: undefined };
    const state = (more: Any = {}) => { const s = withIdea({ ...own, ...more }); return { ...s, studies: [{ name: "reef", title: "The reef", url: "/x", at: "2026-12-26T01:00:00.000Z" }] }; };
    const shown = async (s: Any) => { await act(async () => root.render(null)); return page(s, { over: { idea: s.ideas.find((i: Any) => i.id === "study:reef"), picked: "study:reef" } }); };
    const drops = () => $$("[data-prototype-card]").map(r => [r.dataset.prototypeCard, !!r.querySelector("[data-verdict=drop]")]);
    await shown(state());
    expect(drops()).toEqual([["reef", true], ["dune", true]]);
    await shown(state({ tasks: ["T5"] }));
    expect(drops()).toEqual([["reef", false], ["dune", true]]);
    await shown(state({ studies: [two[0]] }));
    expect(drops()).toEqual([["reef", true]]);
  });
});

describe("in the chat", () => {
  it("Drop asks, naming what goes, and sends nothing; Keep ends it; Drop again and Drop sends the list's key", async () => {
    const { sent, asked } = await page(withIdea());
    await menuDrop();
    expect(asked).toEqual([[ID, undefined]]);
    expect($("[data-drop-ask]")!.textContent).toContain("Drop this idea?");
    expect(texts(".drop-line")).toEqual(LIST.lines);
    expect([$("[data-drop-yes]")!.textContent, $("[data-drop-no]")!.textContent]).toEqual(["Drop", "Keep"]);
    await press($("[data-drop-no]"));
    expect([$("[data-drop-ask]"), sent]).toEqual([null, []]);
    await menuDrop();
    await press($("[data-drop-yes]"));
    expect(sent).toEqual([DROP]);
    expect($("[data-drop-ask]")).toBeNull();
  });
  it("something added since: refused, and it asks again with the new list and its key", async () => {
    const more = { ...LIST, key: "k2", lines: ["Its chat and a study go."] };
    const { sent } = await page(withIdea(), { asks: [LIST, more], went: [{ ok: false, error: "Something on it changed" }, { ok: true }] });
    await menuDrop();
    await press($("[data-drop-yes]"));
    expect($("[data-drop-refused]")!.textContent).toBe("Something on it changed");
    expect(texts(".drop-line")).toEqual(more.lines);
    await press($("[data-drop-yes]"));
    expect(sent).toEqual([DROP, { ...DROP, confirm: "k2" }]);
  });
  it("the server says it can't be dropped: why, and Close alone", async () => {
    await page(withIdea(), { asks: [{ ok: false, error: "It has a task" }] });
    await menuDrop();
    expect($("[data-drop-refused]")!.textContent).toBe("It has a task");
    expect([$("[data-drop-yes]"), $("[data-drop-no]")!.textContent]).toEqual([null, "Close"]);
  });
  it("Escape keeps it", async () => {
    await page(withIdea());
    await menuDrop();
    await act(async () => { $("[data-drop-ask]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect($("[data-drop-ask]")).toBeNull();
  });
  it("being dropped, and a stop that failed: why, Drop again, and Keep", async () => {
    const { sent, set } = await page(withIdea({}, { drops: { [ID]: { at: "2026-12-25T00:00:00.000Z" } } }));
    expect($("[data-drop-state=going]")!.textContent).toBe("Dropping…");
    await press($("[data-chat-more]"));
    expect($("[data-move=drop]")).toBeNull();
    await set(withIdea({}, { drops: { [ID]: { at: "2026-12-25T00:00:00.000Z", why: "The study could not be stopped." } } }));
    expect($("[data-drop-state=failed]")!.textContent).toContain("Nothing was dropped. The study could not be stopped.");
    await press($("[data-drop-again]"));
    expect($("[data-drop-yes]")).not.toBeNull();
    await press($("[data-drop-no]"));
    await press($("[data-drop-keep]"));
    expect(sent).toEqual([{ kind: "idea-drop", id: ID, keep: true }]);
    expect($("[data-drop-state]")).toBeNull();
  });
  it("with a task: no Drop in its menu", async () => {
    await page(withIdea({ tasks: ["T9"] }));
    await press($("[data-chat-more]"));
    expect($("[data-move=park]")).not.toBeNull();
    expect($("[data-move=drop]")).toBeNull();
  });
  it("an answer's Drop option pressed in For you: its idea's chat asks", async () => {
    const shown: string[] = [], off = showsIdea(id => shown.push(id));
    const { sent } = await page(withIdea());
    await act(async () => askDropIn(ID));
    off();
    expect([shown, sent]).toEqual([[ID], []]);
    expect($("[data-drop-ask]")).not.toBeNull();
  });
});

describe("on a row", () => {
  it("asks where the row is, with Drop and Keep; the row is back with Keep", async () => {
    const { sent } = await page(withIdea(), { view: "list" });
    await press((await rowMenu()).find(b => b.dataset.move === "drop")!);
    const row = $(`[data-id="${ID}"]`) ?? $(".drop-row")!;
    expect($(".drop-row")!.textContent).toContain("Drop this idea?");
    expect(row).not.toBeNull();
    await press($("[data-drop-no]"));
    expect([$(".drop-row"), sent]).toEqual([null, []]);
    await press((await rowMenu()).find(b => b.dataset.move === "drop")!);
    await press($("[data-drop-yes]"));
    expect(sent).toEqual([DROP]);
  });
  it("with a task: Done and Park, no Drop", async () => {
    await page(withIdea({ tasks: ["T9"] }), { view: "list" });
    expect((await rowMenu()).map(b => b.dataset.move)).toEqual(["done", "park"]);
  });
  it("a stop that failed says why on the row", async () => {
    await page(withIdea({}, { drops: { [ID]: { at: "2026-12-25T00:00:00.000Z", why: "It could not be stopped." } } }), { view: "list" });
    expect($("[data-drop-state=failed]")!.textContent).toBe("Nothing was dropped. It could not be stopped.");
    expect($("[data-drop-again]")).not.toBeNull();
  });
});

describe("an idea's studies, each on its own", () => {
  const ideaVerdictOf = (i: Any) => Object.fromEntries([i.prototype, ...(i.prototypes ?? [])].map((p: Any) => [p.study, p.look ? "open" : p.verdict.how]));
  const look = (name: string, id: string) => ({ study: name, title: `The ${name}`, url: `/api/study?name=x--${name}`, look: id, alone: [] });
  const two = () => withIdea({ studies: [study("reef", { look: "S1" }), study("dune", { look: "S2" }), study("moss"), study("fern", { tasks: ["T9"] }), study("kelp", { url: undefined, making: true })],
    prototypes: [look("reef", "S1")], prototype: look("dune", "S2") });
  const rows = () => $$("[data-prototype-card]").map(c => [c.dataset.prototypeCard, [...c.querySelectorAll("[data-verdict]")].map(b => b.textContent)]);
  it("two open looks lead the list: Approve, Refine and Discard on each, the press naming its own look", async () => {
    const { sent, asked } = await page(two());
    expect($("[data-answer-toggle]")!.textContent).toBe("5 studies2 to answer");
    await press($("[data-answer-toggle]"));
    expect(rows().slice(0, 2)).toEqual(["reef", "dune"].map(n => [n, ["Approve", "Refine", "Discard"]]));
    await press($("[data-prototype-card=reef] [data-verdict=drop]"));
    expect(asked).toEqual([[ID, "reef"]]);
    await press($("[data-drop-no]"));
    await press($("[data-prototype-card=reef] [data-verdict=approve]"));
    expect(sent).toMatchObject([{ kind: "idea-verdict", id: ID, look: "S1", verdict: "approve" }]);
  });
  it("a study with no open look: answered by its name while the board lists it open; none being made, no Discard with a task", async () => {
    const s = two(), open = { name: "moss", title: "The moss", url: "/api/study?name=x--moss", at: "2026-12-07T14:00:00.000Z" };
    const { asked, sent } = await page({ ...s, studies: [open, { ...open, name: "kelp" }] }, { asks: [{ ...LIST, whole: false, button: "Discard" }] });
    await press($("[data-answer-toggle]"));
    expect(rows().slice(2)).toEqual([["moss", ["Approve", "Refine", "Discard"]], ["fern", []], ["kelp", ["Discard"]]]);
    await press($("[data-prototype-card=moss] [data-verdict=drop]"));
    expect([asked, $("[data-drop-yes]")!.textContent]).toEqual([[[ID, "moss"]], "Discard"]);
    await press($("[data-drop-yes]"));
    expect(sent).toEqual([{ ...DROP, study: "moss" }]);
  });
  it("an idea's only study goes with its idea: the button says Drop, as the ask over it does", async () => {
    await page(two(), { asks: [LIST] });
    await press($("[data-answer-toggle]"));
    await press($("[data-prototype-card=reef] [data-verdict=drop]"));
    expect([$("[data-drop-confirm]")!.textContent, $("[data-drop-yes]")!.textContent]).toEqual([expect.stringContaining("Drop this idea?"), "Drop"]);
  });
  it("one approved before a later verdict still says Approved", async () => {
    const decided = { name: "moss", title: "The moss", url: "/u", at: "2026-12-07T14:00:00.000Z", decided: { how: "go", at: "2026-12-07T15:00:00.000Z" } };
    await page({ ...two(), studiesDecided: [decided] });
    await press($("[data-answer-toggle]"));
    expect($("[data-prototype-card=moss] [data-verdict-given]")!.textContent).toBe("Approved");
  });
  it("two Proceeds: each says its own build", async () => {
    const going = (name: string, landed: number) => ({ study: name, title: `The ${name}`, url: "/u", verdict: { how: "proceed", at: "2026-12-07T14:00:00.000Z" }, build: { landed, total: 3, cards: ["T1", "T2", "T3"] } });
    await page(withIdea({ studies: [study("reef"), study("dune")], prototypes: [going("reef", 1)], prototype: going("dune", 2) }));
    await press($("[data-answer-toggle]"));
    expect(texts("[data-proto-build]")).toEqual([expect.stringContaining("1 of 3"), expect.stringContaining("2 of 3")]);
  });
  it("the preview's own board: a verdict on the older look, then a Drop of one study and of the idea", () => {
    const looks = [{ id: "S1", at: "", what: "Reef", study: true }, { id: "S2", at: "", what: "Dune", study: true }];
    const s = { ...two(), queue: { ...chat.queue, look: looks } }, NOW = "2026-12-07T15:00:00.000Z", of = (r: Any) => r.state.ideas.find((i: Any) => i.id === ID);
    const r = (apply as Any)(s, { kind: "idea-verdict", id: ID, look: "S1", verdict: "proceed" }, NOW);
    expect(ideaVerdictOf(of(r))).toEqual({ dune: "open", reef: "proceed" });
    const one = (apply as Any)(s, { ...DROP, study: "dune" }, NOW);
    expect(ideaVerdictOf(of(one))).toEqual({ reef: "open" });
    expect(of(one).studies.map((x: Any) => x.name)).toEqual(["reef", "moss", "fern", "kelp"]);
    expect(one.state.queue.look.map((l: Any) => l.id)).toEqual(["S1"]);
    const all = (apply as Any)(s, DROP, NOW);
    expect(of(all)).toBeUndefined();
    expect(all.state.dropped).toEqual([ID, ...["reef", "dune", "moss", "fern", "kelp"].map(n => `study:${n}`)]);
    expect((apply as Any)(s, { kind: "idea-drop", id: ID }, NOW).error).toMatch(/asks first/);
  });
});

describe("after it", () => {
  it("a dropped idea's link says so, and opens no blank chat", async () => {
    await page({ ...chat, ideas: chat.ideas.filter((i: Any) => i.id !== ID), dropped: [ID] });
    expect($("[data-was-dropped]")!.textContent).toMatch(/^This idea was dropped\./);
    await act(async () => root.render(null));
    await page({ ...withIdea(), dropped: ["study:reef"], droppedAlone: ["study:reef"] }, { over: { idea: null, picked: "study:reef" } });
    expect($("[data-was-dropped]")!.textContent).toMatch(/^This study was dropped\./);
    expect($("[data-chat-composer]")).toBeNull();
  });
  it("which ids are a dropped idea's: its own, its cards' looks and decides; not a longer number", () => {
    const dropped = ["Q12", "T5", "study:reef"];
    expect(["Q12", "study:reef", "L-T5", "D-T5rim", "T5"].filter(id => wasDropped(dropped, id))).toHaveLength(5);
    expect(["Q1", "Q123", "L-T55", "T51", "study:reefs", "", undefined].filter(id => wasDropped(dropped, id))).toEqual([]);
    expect(wasDropped(undefined, "Q1")).toBe(false);
  });
  it("a link to a dropped study is its words, not a link; another's stays one", async () => {
    const draw = (dropped: string[], text = "See [the reef](http://localhost:4790/reef/) and [the dune](http://localhost:4790/dune/).") => act(async () => root.render(createElement(DroppedStudies.Provider, { value: { dropped, previews: ["https://pc.example.net/preview/", "http://localhost:4790/"] } }, createElement(Fragment, null, createElement(Markdown, { text } as Any)))));
    await draw(["study:reef"]);
    expect(texts("a")).toEqual(["the dune"]);
    expect($("[data-dropped-link]")!.textContent).toBe("the reef (dropped)");
    await draw([]);
    expect(texts("a")).toEqual(["the reef", "the dune"]);
    // only a link to the previews: a page called docs isn't every site's docs
    await draw(["study:docs"], "[a](https://x.example/docs/start) [b](https://pc.example.net/docs/) [c](https://pc.example.net/preview/docs/)");
    expect([texts("a"), texts("[data-dropped-link]")]).toEqual([["a", "b"], ["c (dropped)"]]);
  });
});
