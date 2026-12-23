// @vitest-environment jsdom
// T539: the idea's track (the head's note, items that open; This idea draws them, T868), what a
// review and a concept are in their dialogs, a look's concept change as Was and Now, and an item's idea.
import fs from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { TrackBadge, TrackOpenContext, stageItems, trackNote } from "../board/src/ly1/shape/Track";
import { ThisIdea } from "../board/src/ly1/shape/IdeaSide";
import { reviewState, runningLine } from "../board/src/ly1/shape/ReviewDialog";
import { conceptStage, readConcept, slugOf } from "../board/src/ly1/shape/ConceptDialog";
import { LookConcepts, wasNow } from "../board/src/concepts";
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
    expect(rows().map(r => r.getAttribute("title"))).toEqual(["This chat · 7 messages", "light-fading.md · saved", "Fable review · done · $0.84",
      "T520 · Light fades 10% per tile", "T520 · built by eng2 · 22 min", "T520 · your look · waiting on you"]);
    expect(rows().every(r => r.tagName === "BUTTON")).toBe(true);
    expect([...document.querySelectorAll(".track-live.you")].map(e => e.textContent)).toEqual(["waiting on you"]);
  });
  it("an item opens what it names; This chat shuts the panel on the chat", async () => {
    opened.length = 0; picked.length = 0;
    await draw(side(), value(of("Q712")));
    for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-id]")) await act(async () => b.click());
    expect(opened).toEqual([{ kind: "concept", id: "Q712-C1" }, { kind: "review", id: "Q712-R1" }, { kind: "card", id: "T520" }, { kind: "card", id: "T520" }, { kind: "look", id: "L-T520" }]);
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

describe("a review and a concept", () => {
  it("a review's state", () => {
    const r = { id: "R", at: "2026-12-06T10:00:00.000Z", cap: 4 };
    expect(reviewState({ ...r, running: true })).toBe("running");
    expect(reviewState(r)).toBe("lost");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 1, ms: 1, failed: true } })).toBe("failed");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 4, ms: 1, stopped: "cap" } })).toBe("capped");
    expect(reviewState({ ...r, answer: { at: r.at, text: "x", cost: 0.84, ms: 1 } })).toBe("done");
    expect(runningLine({ ...r, running: true }, Date.parse(r.at) + 3 * 60_000)).toBe("running · 3 min · cap $4");
  });
  it("a concept: where it is, its slug, and its file read, missing or unreadable", async () => {
    expect(conceptStage(undefined)).toBe("file");
    expect(conceptStage({ id: "C", at: "t", writing: true })).toBe("writing");
    expect(conceptStage({ id: "C", at: "t", lost: true })).toBe("lost");
    expect(conceptStage({ id: "C", at: "t", draft: { at: "t", text: "x" } })).toBe("draft");
    expect(conceptStage({ id: "C", at: "t", save: { slug: "x", at: "t", saved: { at: "t", rel: "knowledge/x.md" } } })).toBe("saved");
    expect(slugOf("knowledge/light-fading.md")).toBe("light-fading");
    const res = (status: number, text = "") => async () => ({ ok: status < 400, status, text: async () => text });
    expect(await readConcept("x", res(200, "# X"))).toEqual({ state: "ready", text: "# X" });
    expect(await readConcept("x", res(404))).toEqual({ state: "missing" });
    expect(await readConcept("x", res(500))).toEqual({ state: "unreadable", why: "the board answered 500" });
    expect(await readConcept("x", async () => { throw new Error("offline"); })).toEqual({ state: "unreadable", why: "offline" });
  });
});

const diff = (hunks: string) => `diff --git a/knowledge/x.md b/knowledge/x.md\nindex 111..222 100644\n--- a/knowledge/x.md\n+++ b/knowledge/x.md\n${hunks}`;
describe("wasNow", () => {
  it("a changed paragraph: Was and Now, no headers, no @@", () => {
    expect(wasNow(diff("@@ -5,3 +5,3 @@\n ## What it is\n-Light fades 10% a tile.\n+Light fades 10% a tile, down to 20%.\n \n"))).toEqual([{ was: "Light fades 10% a tile.", now: "Light fades 10% a tile, down to 20%." }]);
  });
  it("new only; removed only", () => {
    expect(wasNow(diff("@@ -9,2 +9,3 @@\n ## Still open\n - one\n+- two\n"))).toEqual([{ now: "- two" }]);
    expect(wasNow(diff("@@ -9,3 +9,2 @@\n ## Still open\n-- one\n - two\n"))).toEqual([{ was: "- one" }]);
  });
  it("a wrapped paragraph is one run; list items and a blank line keep their own lines", () => {
    expect(wasNow(diff("@@ -5,3 +5,6 @@\n ## What it is\n-One.\n+The board at once; the name is asked\n+the first time something is shared.\n+\n+- one\n+- two\n"))).toEqual([{ was: "One.", now: "The board at once; the name is asked the first time something is shared.\n\n- one\n- two" }]);
  });
  it("two hunks: a pair for each, a hunk's lines joined", () => {
    expect(wasNow(diff("@@ -5,3 +5,4 @@\n ## What it is\n-A.\n+B.\n+C.\n \n@@ -20,2 +21,2 @@\n ## Why\n-Because.\n+Because of D.\n"))).toEqual([{ was: "A.", now: "B. C." }, { was: "Because.", now: "Because of D." }]);
  });
  it("the Changes section's lines are left out, in the hunk or named on its @@ line", () => {
    expect(wasNow(diff("@@ -9,4 +9,6 @@\n ## Still open\n-- one\n+- two\n \n ## Changes\n+- 2026-12-06: two, not one.\n - 2026-12-01: first written.\n"))).toEqual([{ was: "- one", now: "- two" }]);
    expect(wasNow(diff("@@ -30,2 +30,3 @@ ## Changes\n - 2026-12-01: first written.\n+- 2026-12-06: more.\n"))).toEqual([]);
    // a section after Changes counts again
    expect(wasNow(diff("@@ -9,4 +9,6 @@\n ## Changes\n+- 2026-12-06: x.\n \n ## Notes\n+A note.\n"))).toEqual([{ now: "A note." }]);
  });
  it("a diff with only frontmatter: nothing", () => {
    expect(wasNow(diff("@@ -1,4 +1,4 @@\n ---\n-updated: 2026-12-01\n+updated: 2026-12-06\n type: mechanic\n ---\n"))).toEqual([]);
    // the words after the frontmatter still count
    expect(wasNow(diff("@@ -1,5 +1,5 @@\n ---\n-updated: 2026-12-01\n+updated: 2026-12-06\n ---\n-Old.\n+New.\n"))).toEqual([{ was: "Old.", now: "New." }]);
  });
  it("a new file: its words are New", () => {
    expect(wasNow("diff --git a/knowledge/y.md b/knowledge/y.md\nnew file mode 100644\nindex 000..111\n--- /dev/null\n+++ b/knowledge/y.md\n@@ -0,0 +1,5 @@\n+---\n+type: mechanic\n+---\n+# Y\n+Words.\n")).toEqual([{ now: "# Y\nWords." }]);
  });
});

describe("a look's concepts", () => {
  const concepts = fixture.queue.look[0].concepts;
  it("Was and Now in plain words: no diff, no + or -, no monospace; the chip opens the doc", async () => {
    opened.length = 0;
    await draw(createElement(LookConcepts, { concepts }), value(of("Q712")));
    expect(host.querySelector("pre")).toBeNull();
    expect(host.querySelector("[data-concept-diff]")).toBeNull();
    expect(host.innerHTML).not.toContain("font-mono");
    expect(host.innerHTML).not.toMatch(/success-fg|error-fg/);
    const changes = [...host.querySelectorAll("[data-concept-change]")];
    expect(changes.map(c => [...c.querySelectorAll("[data-change]")].map(x => x.getAttribute("data-change")))).toEqual([["was", "now"], ["new"]]);
    expect(changes[0]!.textContent).toContain("down to a floor of 20%");
    expect(host.textContent).not.toMatch(/^[+-]|@@|diff --git/m);
    expect([...host.querySelectorAll("[data-concept-state]")].map(e => e.textContent)).toEqual(["updated", "unchanged: pools refill at full strength, as written"]);
    await act(async () => (host.querySelector("button[data-concept-open]") as HTMLButtonElement).click());
    expect(opened).toEqual([{ kind: "concept", id: "knowledge/light-fading.md" }]);
  });
  it("not updated is amber; on today's board the name is plain words", async () => {
    await act(async () => root.render(createElement(LookConcepts, { concepts: [{ file: "knowledge/x.md", card: "T1", status: "not updated", words: "" }] })));
    expect(host.querySelector("[data-concept-state]")?.className).toContain("--rm-amber");
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("x");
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
