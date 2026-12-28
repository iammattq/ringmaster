// @vitest-environment jsdom
// T539: the idea's track (the head's note, items that open; This idea draws them, T868), what a
// review is in its dialog, a release's notes read from their file, and an item's idea.
import fs from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { TrackBadge, TrackOpenContext, stageItems, trackNote } from "../board/src/ly1/shape/Track";
import { ThisIdea } from "../board/src/ly1/shape/IdeaSide";
import { reviewState, runningLine } from "../board/src/ly1/shape/ReviewDialog";
import { readNotes } from "../board/src/flow/Notes";
import { isCut, itemIdea } from "../board/src/items";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const fixture = JSON.parse(fs.readFileSync("board/e2e/fixture/ideas.json", "utf8"));
const states = JSON.parse(fs.readFileSync("board/e2e/fixture/ideas-track.json", "utf8"));
const of = (id: string, s = fixture) => s.ideas.find((i: { id: string }) => i.id === id);

const picked: string[] = [], opened: unknown[] = [];
const value = (idea: unknown, state: unknown = fixture) => ({ state, m: {}, idea, view: "idea", setView: () => {}, about: true, setAbout: () => {}, pickIdea: (id: string) => picked.push(id), open: (t: unknown) => opened.push(t) }) as unknown as ShapeValue;
const draw = (el: unknown, v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el as never)));

it("a brand-new idea has its chat, whatever its track holds", () => {
  expect(stageItems(of("Q801", states), "Talk")).toEqual([{ text: "This chat", line: "1 message" }]);
});

describe("the head's note", () => {
  it("the badge; a Parked idea's reason; how a Done one ended", () => {
    expect(trackNote(of("Q712"))).toBe("Look needs you");
    expect(trackNote(of("Q701"))).toBe("Parked: waits for netcode");
    expect(trackNote({ state: "parked" } as never)).toBe("Parked");
    expect(trackNote(of("Q662"))).toBe("Dropped: too slow to read");
    expect(trackNote(of("Q640"))).toBe("Shipped v0.35.0");
  });
  it("amber when the idea waits on the designer", async () => {
    await draw(createElement(TrackBadge), value(of("Q712")));
    expect(host.querySelector("[data-badge]")?.className).toContain("you");
    await draw(createElement(TrackBadge), value(of("Q715")));
    expect(host.querySelector("[data-badge]")?.className).not.toContain("you");
  });
});

describe("the items, in This idea (T868)", () => {
  const side = () => createElement(ThisIdea);
  const rows = (p = "") => [...document.querySelectorAll<HTMLElement>(`${p} [data-track-item]`)];
  it("an item's words and live line; a card's rows together; needs you amber; every item a button", async () => {
    await draw(side(), value(of("Q712")));
    expect(rows().map(r => r.getAttribute("title"))).toEqual(["This chat · 7 messages", "Fable review · done · $0.84",
      "T520 · Light fades 10% per tile", "T520 · built by eng2 · 22 min", "T520 · your look · waiting on you"]);
    expect(rows().every(r => r.tagName === "BUTTON")).toBe(true);
    expect([...document.querySelectorAll(".track-live.you")].map(e => e.textContent)).toEqual(["waiting on you"]);
  });
  it("an item opens what it names; This chat shuts the panel on the chat", async () => {
    opened.length = 0; picked.length = 0;
    await draw(side(), value(of("Q712")));
    for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-id]")) await act(async () => b.click());
    expect(opened).toEqual([{ kind: "review", id: "Q712-R1" }, { kind: "card", id: "T520" }, { kind: "card", id: "T520" }, { kind: "look", id: "L-T520" }]);
    await act(async () => (document.querySelector('[data-track-item="chat"]') as HTMLButtonElement).click());
    expect(picked).toEqual(["Q712"]);
  });
  it("an item whose target has nothing to open is plain words, not a button", async () => {
    const open = { opened: null, keyOf: () => undefined, opens: (t: { kind: string }) => t.kind !== "card" };
    await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: open }, createElement(ShapeContext.Provider, { value: value(of("Q712")) }, side()))));
    const card = rows("[data-idea-part=cards]")[0];
    expect(card.tagName).toBe("DIV");
    expect(card.hasAttribute("data-plain")).toBe(true);
    expect(rows("[data-idea-part=reviews]")[0].tagName).toBe("BUTTON");
  });
  it("14 cards; a 140-character title whole in its title", async () => {
    await draw(side(), value(of("Q804", states), states));
    expect(new Set(rows("[data-idea-part=cards]").map(r => r.dataset.id)).size).toBe(14);
    await draw(side(), value(of("Q805", states), states));
    expect(rows("[data-idea-part=cards]")[0].getAttribute("title")).toMatch(/^T620 · Light that has travelled .{100,} · queued$/);
  });
  it("no idea: nothing", async () => {
    await draw(side(), value(undefined));
    expect(document.body.textContent).toBe("");
  });
});

describe("a review, and a knowledge file", () => {
  it("a review's state", () => {
    const r = { id: "R", at: "2026-12-06T10:00:00.000Z", cap: 4 };
    expect(reviewState({ ...r, running: true })).toBe("running");
    expect(reviewState(r)).toBe("lost");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 1, ms: 1, failed: true } })).toBe("failed");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 4, ms: 1, stopped: "cap" } })).toBe("capped");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 0.84, ms: 1 } })).toBe("done");
    expect(runningLine({ ...r, running: true }, Date.parse(r.at) + 3 * 60_000)).toBe("running · 3 min · cap $4");
  });
  it("a knowledge file: read, missing or unreadable", async () => {
    const res = (status: number, text = "") => async () => ({ ok: status < 400, status, text: async () => text });
    expect(await readNotes("x", res(200, "# X"))).toEqual({ state: "ready", text: "# X" });
    expect(await readNotes("x", res(404))).toEqual({ state: "missing" });
    expect(await readNotes("x", res(500))).toEqual({ state: "unreadable", why: "the board answered 500" });
    expect(await readNotes("x", async () => { throw new Error("offline"); })).toEqual({ state: "unreadable", why: "offline" });
  });
});

describe("an item's idea", () => {
  const s = { cardIdea: fixture.cardIdea, ideas: fixture.ideas };
  it("from its origins' cards, else the codes in its id and title, else none (a quick fix)", () => {
    expect(itemIdea(s, { id: "L-9", origins: [{ code: "T522" }] as never })).toBe("Q715");
    expect(itemIdea(s, { id: "L-T520", title: "T520 · Light fades 10% per tile" })).toBe("Q712");
    expect(itemIdea(s, { id: "D-Q715colour", title: "Should a stalled mixer keep its colour?" })).toBe("Q715");
    expect(itemIdea(s, { id: "R-T519cap", title: "T519 tests hit their spending limit" })).toBeUndefined();
    expect(itemIdea(s, { id: "L-T520b" })).toBe("Q712");
  });
  it("the release Cut names none", () => {
    expect(isCut({ kind: "run", id: "R-cut-v0.37.0" })).toBe(true);
    expect(isCut({ kind: "run", id: "R-T519cap" })).toBe(false);
  });
});
