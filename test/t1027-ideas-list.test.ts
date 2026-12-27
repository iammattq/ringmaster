// @vitest-environment jsdom
// T1027, the page's list: Active, Parked and a folded Done, with the closed line "Questions and old studies" at the foot; an
// Active row's "…" (Done, Park, Drop), a Parked one's (Done), Pick up on Done; and the line a row leaves in the group it left,
// with its link. The board's own model over apply.mjs, as on the page. The ideas are made up.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { ideaColumns } from "../board/src/ly1/shape/ideaColumns";
import { openStudy } from "../board/src/ly1/shape/PrototypeCard";
import { movesOf } from "../board/src/ly1/shape/ideaMoves";
import { DONE_SHOWN, IdeasList } from "../board/src/ly1/shape/IdeasList";
import { useBoardModel } from "../board/src/model";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push((this as HTMLElement).dataset.id ?? ""); };
  scrolled.length = 0; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const scrolled: string[] = [];
const AT = "2026-12-20T10:00:00.000Z";
const idea = (id: string, more: Any = {}) => ({ id, from: "brainstorm", title: `The idea ${id}`, name: `Idea ${id}`, state: "active", badge: "Talking", at: AT, cards: [], messages: 1, track: {}, events: [], ...more });
const ideas = [
  idea("Q1"), idea("Q2", { badge: "Shipped, 2 tasks", build: { landed: 2, total: 2, cards: ["T1", "T2"] }, cards: ["T1", "T2"] }),
  idea("Q3", { state: "parked", badge: undefined, still: "1 task still being built" }), idea("study:reef", { from: "study", state: "parked", badge: undefined }),
  idea("Q4", { state: "done", badge: undefined }), idea("Q5", { state: "done", badge: undefined, dropped: true }),
  idea("Q6", { from: "question", state: "done", badge: undefined, aside: "question" }), idea("study:old", { from: "study", state: "done", badge: undefined, aside: "study" }),
];
const board = (of: Any[] = ideas, more: Any = {}) => ({ ...chat, questions: [], studies: [], next: [], ...more, ideas: of }) as Any;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const press = (el: HTMLElement | null) => act(async () => el!.click());
const heads = () => [...document.querySelectorAll("h3")].map(h => h.textContent);
const ids = (group: string) => [...document.querySelectorAll<HTMLElement>(`[data-ideas=${group}] [data-id]`)].map(r => r.dataset.id);
const row = (id: string) => $(`[data-id="${id}"]`);
const menu = async (id: string) => { await press(row(id)!.querySelector("[data-row-more]")); return [...document.querySelectorAll<HTMLElement>("[data-move]")]; };
const pick = async (id: string, how: string) => press((await menu(id)).find(b => b.dataset.move === how) ?? null);
const left = (group: string) => $(`[data-ideas=${group}] [data-moved]`)?.querySelector("p")?.textContent;

/** The list over `state`, each action shown as the page shows it; `sent` the actions, `opened` the ideas picked, `set` the
 *  board's next state. */
const page = async (state: Any) => {
  const sent: Any[] = [], opened: string[] = [];
  let set: (s: Any) => void = () => {};
  const Page = () => {
    const [s, change] = useState<Any>(state);
    set = change;
    const take = async (a: Any, now?: (s: Any) => Any) => { sent.push(a); if (now) change(now); return { ok: true }; };
    const m = useBoardModel({ act: take, tell: take } as Any, s, null);
    const value = { state: s, m, view: "idea", pickIdea: (id: string) => opened.push(id) } as unknown as ShapeValue;
    return createElement(ShapeContext.Provider, { value }, createElement(IdeasList));
  };
  await act(async () => root.render(createElement(Page)));
  return { sent, opened, set: (s: Any) => act(async () => set(s)) };
};

describe("beside the list", () => {
  it("the count is the Active group's, without a question in the closed line", () => {
    const state = board([idea("Q1"), idea("Q6", { from: "question", aside: "question" })]);
    expect(ideaColumns(state)[0].count).toBe(1);
  });
  it("a study's idea keeps its study's card with a task on it, until a Proceed", () => {
    const study = { name: "reef", title: "The reef", url: "http://localhost:4790/reef/", at: AT };
    const it = (more: Any = {}) => idea("study:reef", { from: "study", build: { landed: 0, total: 1, cards: ["T1"] }, ...more });
    const of = (i: Any) => openStudy(board([i], { studies: [study] }), i)?.name;
    expect(of(it())).toBe("reef");
    expect(of(it({ prototype: { study: "reef", verdict: { how: "proceed" } } }))).toBeUndefined();
  });
});

describe("the groups", () => {
  it("Active, Parked, a folded Done and the closed line, each with its count; every idea is in one of them", async () => {
    await page(board());
    expect(heads()).toEqual(["Active · 2", "Parked · 2", "Done · 2", "Questions and old studies · 2"]);
    expect([ids("done"), ids("line")]).toEqual([[], []]);
    await press($("[data-fold=done]"));
    await press($("[data-fold=line]"));
    expect([ids("active"), ids("parked"), ids("done"), ids("line")].flat()).toEqual(ideas.map(i => i.id));
    expect($("[data-fold=done]")!.getAttribute("aria-expanded")).toBe("true");
    await press($("[data-fold=done]"));
    expect(ids("done")).toEqual([]);
  });
  it("the search opens both folded groups, and nothing it finds is hidden", async () => {
    await page(board());
    const box = $("[data-ideas-search] input") as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "idea"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([ids("done"), ids("line")]).toEqual([["Q4", "Q5"], ["Q6", "study:old"]]);
    expect($("[data-fold]")).toBeNull();
  });
  it("many done ones: the first ones, then Show all", async () => {
    await page(board(Array.from({ length: DONE_SHOWN + 5 }, (_, n) => idea(`Q${100 + n}`, { state: "done", badge: undefined }))));
    await press($("[data-fold=done]"));
    expect(ids("done")).toHaveLength(DONE_SHOWN);
    await press($(".rm-idea-more button"));
    expect(ids("done")).toHaveLength(DONE_SHOWN + 5);
  });
  it("an unread answer in the closed line shows its dot on the line's head", async () => {
    await page(board([ideas[0], ideas[6]], { questions: [{ id: "Q6", at: AT, text: "The idea Q6", answer: { at: AT, text: "an answer" } }] }));
    expect($("[data-fold=line] .rm-idea-unread")).not.toBeNull();
    expect($("[data-ideas=active] h3 .rm-idea-unread")).toBeNull();
  });
  it("a Parked row says what is still being built", async () => {
    await page(board());
    expect(row("Q3")!.querySelector("[data-still]")!.textContent).toBe("1 task still being built");
  });
});

describe("a row's moves", () => {
  it("Active: Done, Park and Drop in the …, and Done on a shipped row alone", async () => {
    await page(board());
    expect((await menu("Q1")).map(b => b.textContent)).toEqual(["Done", "Park", "Drop"]);
    expect(document.querySelectorAll("[data-idea-done]")).toHaveLength(1);
    expect(row("Q2")!.querySelector("[data-idea-done]")).not.toBeNull();
  });
  it("Parked, a study too: Pick up in view and Done in the …; Done: Pick up, not on a dropped one; none in the closed line", async () => {
    await page(board());
    await press($("[data-fold=done]"));
    await press($("[data-fold=line]"));
    for (const id of ["Q3", "study:reef", "Q4"]) expect(row(id)!.querySelector("[data-pick-up]"), id).not.toBeNull();
    for (const id of ["Q5", "Q6", "study:old"]) expect(row(id)!.querySelector("[data-pick-up]"), id).toBeNull();
    for (const id of ["Q4", "Q5", "Q6", "study:old"]) expect(row(id)!.querySelector("[data-row-more]"), id).toBeNull();
    expect((await menu("Q3")).map(b => b.textContent)).toEqual(["Done"]);
  });
  it("Pick up on a Parked row puts the cards its Park took out back in Queued", async () => {
    const { sent } = await page(board([idea("Q3", { state: "parked", badge: undefined, cards: ["T9"], shelved: [{ id: "T9", text: "The rim" }] })]));
    await press(row("Q3")!.querySelector("[data-pick-up]"));
    expect(sent).toEqual([{ kind: "idea-pickup", id: "Q3", cards: ["T9"] }]);
    expect(row("Q3")!.closest("[data-ideas]")!.getAttribute("data-ideas")).toBe("active");
  });
  it("each is one press, with no reason asked, and leaves its line where the row was", async () => {
    for (const [id, how, action, from, words] of [
      ["Q1", "done", { kind: "idea-done", id: "Q1" }, "active", "Idea Q1: now in Done"],
      ["Q1", "park", { kind: "idea-park", id: "Q1", how: "later" }, "active", "Idea Q1: now in Parked"],
      ["Q3", "done", { kind: "idea-done", id: "Q3" }, "parked", "Idea Q3: now in Done"],
    ] as const) {
      const { sent } = await page(board());
      await pick(id, how);
      expect(sent, how).toEqual([action]);
      expect(ids(from)).not.toContain(id);
      expect(left(from)).toBe(words);
      expect($("[data-moved-said]")!.textContent).toBe(words);
      await act(async () => root.unmount());
      root = createRoot(host);
    }
  });
});

describe("the line a row leaves", () => {
  it("none at first; its link opens the folded group, the idea's chat and the row, and takes the line away", async () => {
    const { opened } = await page(board());
    expect($("[data-moved]")).toBeNull();
    await press($("[data-idea-done]"));
    expect([left("active"), ids("done")]).toEqual(["Idea Q2: now in Done", []]);
    await press($("[data-moved-show]"));
    expect(ids("done")).toContain("Q2");
    expect([opened, scrolled, $("[data-moved]")]).toEqual([["Q2"], ["Q2"], null]);
  });
  it("Pick up says Active; the line of a row that is back goes, and an emptied group keeps its line", async () => {
    const { set } = await page(board([ideas[2]]));
    await press(row("Q3")!.querySelector("[data-pick-up]"));
    expect([heads(), left("parked")]).toEqual([["Active · 1", "Parked · 0"], "Idea Q3: back in Active"]);
    await set(board([ideas[2]]));
    expect([heads(), left("active"), $("[data-ideas=parked] [data-moved]")]).toEqual([["Active · 0", "Parked · 1"], "Idea Q3: now in Parked", null]);
  });
  it("one the board moved says so too: a new decide on a Done idea", async () => {
    const { set } = await page(board([ideas[4]]));
    await set(board([{ ...ideas[4], state: "active", badge: "Needs you: a decide", you: true }]));
    expect(left("done")).toBe("Idea Q4: back in Active");
  });
  it("a row that is gone: the idea it became or joined, Queued, or off To do with no link", () => {
    const note = idea("T9", { from: "todo", state: "parked", cards: ["T9"] }) as Any, study = idea("study:kelp", { from: "study", state: "parked", cards: ["T7"] }) as Any;
    expect(movesOf([note], [idea("Q9", { note: "T9", name: "Kelp" })] as Any)).toEqual([{ id: "T9", from: "parked", name: "Idea T9", words: "back in Active", to: "Q9" }]);
    expect(movesOf([study], [idea("Q9", { cards: ["T7"], name: "Kelp" })] as Any)).toEqual([{ id: "study:kelp", from: "parked", name: "Idea study:kelp", words: "now on “Kelp”", to: "Q9" }]);
    expect(movesOf([note], [], [{ id: "T9" }])).toEqual([{ id: "T9", from: "parked", name: "Idea T9", words: "now in Queued" }]);
    expect(movesOf([note], [])).toEqual([{ id: "T9", from: "parked", name: "Idea T9", words: "off To do" }]);
    expect(movesOf([idea("Q6", { aside: "question", state: "done" })] as Any, [idea("Q6")] as Any)[0].words).toBe("now in Active");
  });
});
// the page's own copy of the board refuses nothing the menu offers
it("apply.mjs takes every move the rows offer", () => {
  for (const a of [{ kind: "idea-done", id: "Q3" }, { kind: "idea-pickup", id: "Q4" }, { kind: "idea-pickup", id: "study:reef" }, { kind: "idea-done", id: "study:reef" }]) expect((apply(board(), a as Any) as Any).error, JSON.stringify(a)).toBeUndefined();
});
