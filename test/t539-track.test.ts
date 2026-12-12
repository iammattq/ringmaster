// @vitest-environment jsdom
// T539: the idea's track (seven stages, each one's ring by its own items, the head's note, items that open), what a
// review and a concept are in their dialogs, a look's concept change as Was and Now, and an item's idea.
import fs from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { STAGES, Track, TrackBadge, TrackOpenContext, isNextRelease, itemState, stageGlyph, stageItems, trackNote } from "../board/src/ly1/shape/Track";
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
const glyphs = (i: never) => STAGES.map(s => stageGlyph(i, s));

const picked: string[] = [], opened: unknown[] = [];
const value = (idea: unknown, state: unknown = fixture) => ({ state, m: {}, idea, view: "idea", setView: () => {}, pickIdea: (id: string) => picked.push(id), open: (t: unknown) => opened.push(t) }) as unknown as ShapeValue;
const draw = (el: unknown, v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el as never)));

describe("a stage's ring is what is true of its own items", () => {
  it("the sample's four ideas", () => {
    expect(glyphs(of("Q712"))).toEqual(["done", "done", "done", "done", "done", "you", "todo"]);
    expect(glyphs(of("Q715"))).toEqual(["done", "todo", "done", "idle", "active", "todo", "todo"]);
    // its fix is built and waits on its review: Build is here, and still
    expect(glyphs(of("Q705"))).toEqual(["done", "todo", "done", "done", "idle", "todo", "done"]);
    expect(glyphs(of("Q718"))).toEqual(["done", "active", "todo", "todo", "todo", "todo", "todo"]);
  });
  it("an empty stage is the dashed ring wherever it sits, never a tick", () => {
    // Q705 shipped: Review and In review hold nothing, between stages that are finished
    expect(stageGlyph(of("Q705"), "Review")).toBe("todo");
    expect(stageGlyph(of("Q705"), "In review")).toBe("todo");
  });
  it("a brand-new idea: Talk is where it is, the rest dashed", () => {
    expect(glyphs(of("Q801", states))).toEqual(["idle", "todo", "todo", "todo", "todo", "todo", "todo"]);
    expect(stageItems(of("Q801", states), "Talk")).toEqual([{ text: "This chat", line: "1 message" }]);
  });
  it("nothing turns on a Parked or a Done idea", () => {
    const running = { state: "parked", messages: 2, track: { Review: [{ text: "Fable review", line: "running · 3 min" }] } } as never;
    expect(stageGlyph(running, "Review")).toBe("idle");
    expect(glyphs(of("Q803", states))).toEqual(["done", "todo", "done", "done", "done", "todo", "done"]);
    expect(glyphs(of("Q802", states))).not.toContain("active");
  });
  it("an item's state from its stage and its words", () => {
    const idea = { state: "active", track: {} } as never;
    expect(itemState("Review", { text: "r", line: "failed" }, idea)).toBe("done");
    expect(itemState("Concept", { text: "c", line: "writing" }, idea)).toBe("running");
    expect(itemState("Concept", { text: "c", line: "saved" }, idea)).toBe("done");
    expect(itemState("Cards", { text: "T1", line: "shelved" }, idea)).toBe("waiting");
    expect(itemState("Build", { text: "T1", line: "eng1 · 4 min ago" }, idea)).toBe("running");
    expect(itemState("Build", { text: "T1", line: "quick fix · in review" }, idea)).toBe("waiting");
    expect(itemState("Done", { text: "T1", line: "waiting", you: true }, idea)).toBe("you");
  });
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

describe("the track", () => {
  it("always seven stages; an item's words and live line; needs you; every item a button", async () => {
    await draw(createElement(Track), value(of("Q712")));
    expect([...host.querySelectorAll("[data-stage]")].map(s => `${s.getAttribute("data-stage")}:${s.getAttribute("data-glyph")}`))
      .toEqual(["Talk:done", "Review:done", "Concept:done", "Cards:done", "Build:done", "In review:you", "Done:todo"]);
    const rows = [...host.querySelectorAll("[data-track-item]")];
    expect(rows.map(r => r.getAttribute("title"))).toEqual(["This chat · 7 messages", "Fable review · done · $0.84", "light-fading.md · saved",
      "T520 · Light fades 10% per tile", "T520 · built by eng2 · 22 min", "T520 · your look · waiting on you"]);
    expect(rows.every(r => r.tagName === "BUTTON")).toBe(true);
    expect([...host.querySelectorAll(".track-you")].map(e => e.closest("[data-stage]")?.getAttribute("data-stage"))).toEqual(["In review"]);
    expect(host.querySelector('[data-stage="In review"] .track-live')?.className).toContain("you");
    // the rings are the board's (status.tsx), one a stage
    expect(host.querySelectorAll(".track-rail .ic.st").length).toBe(7);
  });
  it("an item opens what it names; Talk's shows the chat", async () => {
    opened.length = 0; picked.length = 0;
    await draw(createElement(Track), value(of("Q712")));
    for (const b of host.querySelectorAll<HTMLButtonElement>("button[data-id]")) await act(async () => b.click());
    expect(opened).toEqual([{ kind: "review", id: "Q712-R1" }, { kind: "concept", id: "Q712-C1" }, { kind: "card", id: "T520" }, { kind: "card", id: "T520" }, { kind: "look", id: "L-T520" }]);
    await act(async () => (host.querySelector('[data-track-item="chat"]') as HTMLButtonElement).click());
    expect(picked).toEqual(["Q712"]);
  });
  it("an item whose target has nothing to open is plain words, not a button", async () => {
    const open = { opened: null, keyOf: () => undefined, opens: (t: { kind: string }) => t.kind !== "card" };
    await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: open }, createElement(ShapeContext.Provider, { value: value(of("Q712")) }, createElement(Track)))));
    const card = host.querySelector('[data-stage="Cards"] [data-track-item]')!;
    expect(card.tagName).toBe("DIV");
    expect(card.hasAttribute("data-plain")).toBe(true);
    expect(host.querySelector('[data-stage="Review"] [data-track-item]')!.tagName).toBe("BUTTON");
  });
  it("14 cards under Cards; a 140-character title whole in its title; no idea", async () => {
    await draw(createElement(Track), value(of("Q804", states), states));
    expect(host.querySelectorAll('[data-stage="Cards"] [data-track-item]').length).toBe(14);
    await draw(createElement(Track), value(of("Q805", states), states));
    expect(host.querySelector('[data-stage="Cards"] [data-track-item]')?.getAttribute("title")).toMatch(/^T620 · Light that has travelled .{100,} · queued$/);
    await draw(createElement(Track), value(undefined));
    expect(host.textContent).toBe("Pick a feature to see where it is.");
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
describe("a release item opens only the next cut", () => {
  it("the cut's version, with or without its v; never a shipped one", () => {
    expect(isNextRelease("v0.37.0", "v0.37.0")).toBe(true);
    expect(isNextRelease("0.37.0", "v0.37.0")).toBe(true);
    expect(isNextRelease("v0.37.0", "v0.36.0")).toBe(false);
    expect(isNextRelease(undefined, "v0.36.0")).toBe(false);
  });
});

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
