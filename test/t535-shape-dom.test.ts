// @vitest-environment jsdom
// T535: the new shape (T541: the board, with no switch), the idea chip (a card's idea as
// the `.cat` pill, its title cut to 24, a button that shows the idea; "quick task" with none), and the bare panes' data.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChip, cut } from "../board/src/ly1/shape/IdeaChip";
import { DONE_SHOWN, IdeasList, needsYouFirst, quietLine } from "../board/src/ly1/shape/IdeasList";
import { chatLines } from "../board/src/ly1/shape/IdeaChat";
import { Track } from "../board/src/ly1/shape/Track";
import { building, kanbanColumns } from "../board/src/ly1/shape/Kanban";
import { firstIdea } from "../board/src/ly1/shape/Shape";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { window.scrollTo = () => {}; /* jsdom has none; framer measures through it (T537: Collapse) */ host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); history.replaceState(null, "", "/"); });

const idea = (o: Record<string, unknown>) => ({ from: "brainstorm", state: "active", at: "2026-12-06T10:00:00.000Z", cards: [], messages: 2, track: {}, events: [], ...o });
const ideas = [
  idea({ id: "Q712", title: "Pools feel pointless on short routes", badge: "Look needs you", you: true, cards: ["T520"],
    track: { Review: [{ text: "Fable review", line: "done · $0.84", open: { kind: "review", id: "Q712-R1" } }], "In review": [{ text: "T520 · your look", line: "waiting on you", open: { kind: "look", id: "L-T520" }, you: true }] },
    events: [{ at: "2026-12-06T09:30:00.000Z", text: "T520 queued", open: { kind: "card", id: "T520" } }] }),
  idea({ id: "Q715", title: "Mixer stalls feel unfair", badge: "Building" }),
  idea({ id: "Q701", title: "Co-op mode", state: "parked", reason: "waits for netcode", doc: "knowledge/co-op.md", shelved: [{ id: "T9", text: "x" }] }),
  idea({ id: "Q662", title: "Day/night cycle", state: "done", dropped: true, reason: "too slow to read" }),
  idea({ id: "Q640", title: "Pools store light", state: "done", release: "v0.35.0", doc: "knowledge/pools.md" }),
];
const state = { ideas, cardIdea: { T520: "Q712" }, questions: [], next: [{ id: "T518", at: "t", text: "Bridge tile snaps wrong" }],
  inReview: [{ id: "T520", text: "Light fades", line: "Look · waiting on you", you: true }],
  doneGroups: [{ version: "v0.37.0", status: "planned", cards: [{ id: "T515", text: "Mixer input colours" }], count: 1 }, { version: "v0.36.0", status: "shipped", at: "2026-12-04", cards: [], count: 6 }],
  progress: { stages: { T522: { stage: "building", who: "eng1" }, T520: { stage: "you" } }, started: [{ id: "T522", text: "Show the dry input", at: "t" }, { id: "T520", text: "Light fades", at: "t" }] } };
const picked: string[] = [], opened: unknown[] = [], pickedUp: unknown[] = [];
const value = (over: Partial<ShapeValue> = {}) => ({ state, m: { pickUpIdea: (...a: unknown[]) => { pickedUp.push(a); return Promise.resolve(true); } }, idea: ideas[0], view: "idea", setView: () => {},
  pickIdea: (id: string) => picked.push(id), open: (t: unknown) => opened.push(t), fresh: false, newIdea: () => {}, ...over }) as unknown as ShapeValue;
const draw = (el: unknown, v = value()) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el as never)));

// T541: the switch (?shape=2 / ?shape=1, kept in the browser, useShape.ts) is gone: the shape is the board
describe("no switch", () => {
  it("the board always draws the shape; nothing reads ?shape or keeps it", () => {
    const at = (f: string) => path.join(import.meta.dirname, "../board/src/ly1", f);
    const src = (f: string) => fs.readFileSync(at(f), "utf8");
    expect(fs.existsSync(at("shape/useShape.ts"))).toBe(false);
    const board = src("Board.tsx");
    expect(board).toMatch(/return \(\s*<KanbanPartsContext\.Provider value=\{parts\}>\s*<TrackOpenContext\.Provider value=\{trackOpen\}>\s*<Shape /);
    for (const f of ["Board.tsx", "shape/Shape.tsx", "pageTitle.ts"]) expect(src(f)).not.toMatch(/(?<![-\w])shape=|useShape\b|shape2|rm-shape/);
  });
});

describe("the idea chip", () => {
  it("cuts a title to 24 characters", () => {
    expect(cut("Co-op mode")).toBe("Co-op mode");
    expect(cut("Pools feel pointless on short routes")).toBe("Pools feel pointless on…");
    expect(cut("Pools feel pointless on short routes").length).toBeLessThanOrEqual(24);
    expect(cut("x".repeat(24))).toBe("x".repeat(24));
  });
  it("a card's idea: the .cat pill, the number and whole title as its name, a button that shows the idea", async () => {
    picked.length = 0;
    await draw(createElement(IdeaChip, { id: "T520" }));
    const b = host.querySelector("button.cat") as HTMLButtonElement;
    expect(b.textContent).toBe("Pools feel pointless on…");
    expect(b.title).toBe("Q712: Pools feel pointless on short routes");
    expect(b.getAttribute("aria-label")).toBe("Q712: Pools feel pointless on short routes");
    expect(b.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    await act(async () => b.click());
    expect(picked).toEqual(["Q712"]);
  });
  it("a card with no idea says quick task, as plain text; an idea can be named itself", async () => {
    await draw(createElement(IdeaChip, { id: "T518" }));
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toBe("quick task");
    await draw(createElement(IdeaChip, { idea: "Q715" }));
    expect(host.querySelector("button.cat")?.textContent).toBe("Mixer stalls feel unfair");
  });
});

describe("the bare panes' data", () => {
  it("the Ideas list: Active, Parked and Done with their counts, the badge, the quiet lines, Pick up alone (its shelved cards are offered, never sent back with it)", async () => {
    pickedUp.length = 0; picked.length = 0;
    await draw(createElement(IdeasList));
    expect([...host.querySelectorAll("h3")].map(h => h.textContent)).toEqual(["Active · 2", "Parked · 1", "Done · 2"]);
    expect(host.querySelector('[data-id="Q712"] [data-badge]')?.textContent).toBe("Look needs you");
    expect(host.querySelector('[data-id="Q712"] [data-you]')).not.toBeNull();
    expect(host.querySelector('[data-id="Q712"] button')?.getAttribute("aria-current")).toBe("true");
    expect(quietLine(ideas[2] as never)).toBe("waits for netcode · co-op.md");
    expect(quietLine(ideas[3] as never)).toBe("dropped: too slow to read");
    expect(quietLine(ideas[4] as never)).toBe("shipped v0.35.0 · pools.md");
    await act(async () => (host.querySelector('[data-id="Q715"] button') as HTMLButtonElement).click());
    expect(picked).toEqual(["Q715"]);
    // T537: Parked and Done are folded to start with; the chevron opens one (T648: one at a time)
    expect(host.querySelector('[data-id="Q701"]')).toBeNull();
    await act(async () => (host.querySelector('button[aria-label="Expand Parked"]') as HTMLButtonElement).click());
    const up = [...host.querySelectorAll('[data-id="Q701"] button')].find(b => b.textContent === "Pick up") as HTMLButtonElement;
    await act(async () => up.click());
    expect(pickedUp).toEqual([["Q701"]]);
    await act(async () => (host.querySelector('button[aria-label="Expand Done"]') as HTMLButtonElement).click());
    expect([...host.querySelectorAll('[data-id="Q640"] button')].some(b => b.textContent === "Pick up")).toBe(false);
  });
  it("T537 the list's rows: the ones that need you first, the current row only in Idea view, a just-started idea's thinking mark, no Pick up on a dropped one", async () => {
    const more = [idea({ id: "Q720", title: "New one", badge: undefined }), ...ideas.slice(1, 2), ideas[0], ...ideas.slice(2)];
    expect(needsYouFirst(more.filter(i => i.state === "active") as never).map(i => i.id)).toEqual(["Q712", "Q720", "Q715"]);
    await draw(createElement(IdeasList), value({ state: { ...state, ideas: more } as never }));
    expect([...host.querySelectorAll('[data-ideas="active"] [data-id]')].map(e => e.getAttribute("data-id"))).toEqual(["Q712", "Q720", "Q715"]);
    expect(host.querySelector('[data-id="Q720"] [data-starting]')).not.toBeNull();
    expect(host.querySelector('[data-id="Q712"] .rm-idea-surface')).not.toBeNull();
    await draw(createElement(IdeasList), value({ view: "project" }));
    expect(host.querySelector(".rm-idea-surface")).toBeNull();
    expect(host.querySelector("[aria-current]")).toBeNull();
    await act(async () => (host.querySelector('button[aria-label="Expand Done"]') as HTMLButtonElement).click());
    expect(host.querySelector('[data-id="Q662"]')?.textContent).toContain("dropped: too slow to read");
    expect([...host.querySelectorAll('[data-id="Q662"] button')].some(b => b.textContent === "Pick up")).toBe(false);
  });
  it("T537 the list's states: none; an empty section reads \u00b7 0 with no chevron; many: Done shows its newest 20, then Show all", async () => {
    await draw(createElement(IdeasList), value({ state: { ...state, ideas: [] } as never, idea: undefined }));
    expect(host.textContent).toBe("No features yet. New starts one.");
    expect(host.querySelector("h3")).toBeNull();
    const many = [ideas[0], ...Array.from({ length: 45 }, (_, n) => idea({ id: `Q${100 + n}`, title: `Old ${n}`, state: "done", release: "v0.1.0" }))];
    await draw(createElement(IdeasList), value({ state: { ...state, ideas: many } as never }));
    expect([...host.querySelectorAll("h3")].map(h => h.textContent)).toEqual(["Active \u00b7 1", "Parked \u00b7 0", "Done \u00b7 45"]);
    expect(host.querySelector('button[aria-label="Expand Parked"]')).toBeNull();
    await act(async () => (host.querySelector('button[aria-label="Expand Done"]') as HTMLButtonElement).click());
    expect(host.querySelectorAll('[data-ideas="done"] [data-id]').length).toBe(DONE_SHOWN);
    const all = [...host.querySelectorAll("button")].find(b => b.textContent === "Show all \u00b7 45") as HTMLButtonElement;
    await act(async () => all.click());
    expect(host.querySelectorAll('[data-ideas="done"] [data-id]').length).toBe(45);
  });
  it("the chat's lines: the Brainstorm's turns and the idea's events, by time", () => {
    const q = { id: "Q712", at: "2026-12-06T09:00:00.000Z", text: "Pools feel pointless.", answer: { at: "2026-12-06T09:01:00.000Z", text: "Nothing makes distance cost anything." },
      thread: [{ id: "Q713", at: "2026-12-06T09:40:00.000Z", text: "Go on" }] };
    expect(chatLines(ideas[0] as never, [q] as never).map(l => `${l.who}: ${l.text}`)).toEqual(
      ["you: Pools feel pointless.", "model: Nothing makes distance cost anything.", "event: T520 queued", "you: Go on"]);
    expect(chatLines(idea({ id: "T40", from: "todo", title: "a note" }) as never, []).map(l => l.text)).toEqual(["a note"]);
  });
  it("T549: a turn with no time keeps its place in the chat (it sorts as the turn before it); nothing throws", () => {
    const q = { id: "Q712", at: "2026-12-06T09:00:00.000Z", text: "Pools feel pointless.", answer: { text: "An answer with no time." },
      thread: [{ id: "Q713", text: "A response with no time" }, { id: "Q714", at: "2026-12-06T09:40:00.000Z", text: "Go on", answer: { at: "2026-12-06T09:41:00.000Z", text: "Yes." } }] };
    const i = idea({ id: "Q712", events: [{ at: "2026-12-06T09:30:00.000Z", text: "T520 queued" }, { text: "an event with no time" }] });
    expect(chatLines(i as never, [q] as never).map(l => `${l.who}: ${l.text}`)).toEqual(
      ["event: an event with no time", "you: Pools feel pointless.", "model: An answer with no time.", "you: A response with no time", "event: T520 queued", "you: Go on", "model: Yes."]);
  });
  it("T549: the chip on a look or decide: its idea from itemIdea; one no idea names says quick task", async () => {
    await draw(createElement("div", null, createElement(IdeaChip, { id: "D-Q712colour" }), createElement(IdeaChip, { id: "D-T9m" })), value({ state: { ...state, itemIdea: { "D-Q712colour": "Q712" } } as never }));
    expect(host.querySelector("button.cat")!.getAttribute("data-idea")).toBe("Q712");
    expect(host.querySelector(".idea-none")!.textContent).toBe("quick task");
  });
  it("the track: all seven stages in order (T539), needs you on its stage, an item's live line, and Open", async () => {
    opened.length = 0;
    await draw(createElement(Track));
    expect([...host.querySelectorAll("[data-stage]")].map(s => s.getAttribute("data-stage"))).toEqual(["Talk", "Review", "Concept", "Cards", "Build", "In review", "Done"]);
    expect(host.querySelector('[data-stage="In review"] h3 .track-you')?.textContent).toBe("needs you");
    expect(host.querySelector('[data-stage="Review"] .track-live')?.textContent).toBe("done · $0.84");
    await act(async () => (host.querySelector('[data-stage="In review"] button') as HTMLButtonElement).click());
    expect(opened).toEqual([{ kind: "look", id: "L-T520" }]);
  });
  it("the kanban: four columns with their counts; In progress leaves out the cards in review (their bodies: test/t540-kanban-dom.test.ts)", () => {
    expect(building(state as never).map(c => `${c.id} ${c.who}`)).toEqual(["T522 eng1"]);
    const cols = kanbanColumns({ ...state, pool: 4, work: { people: [] } } as never);
    // Done counts what is merged and not released yet (T540): the planned version's one card, not the shipped six
    expect(cols.map(c => `${c.title} ${c.count}`)).toEqual(["Queued 1", "In progress 1", "In review 1", "Done 1"]);
    expect(cols[1]).toMatchObject({ pool: 4, glyph: "idle" });
    expect(cols[2]).toMatchObject({ you: true, glyph: "you" });
  });
  it("the page opens on the first Active idea waiting on you, else the first Active, else the first", () => {
    expect(firstIdea(state as never)?.id).toBe("Q712");
    expect(firstIdea({ ideas: [ideas[2], ideas[1]] } as never)?.id).toBe("Q715");
    expect(firstIdea({ ideas: [ideas[3]] } as never)?.id).toBe("Q662");
    expect(firstIdea({} as never)).toBeUndefined();
  });
});
