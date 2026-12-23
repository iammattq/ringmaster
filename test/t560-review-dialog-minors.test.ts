// @vitest-environment jsdom
// T560: the T539 review's minors. A stopped review says what stopped it once; a running review's age is the same in its
// dialog and on its track row; a draft concept's row opens its draft; an item takes its idea only from a code it leads
// with, never one inside its title's sentence.
import fs from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { liveItem } from "../board/src/ly1/shape/Track";
import { ThisIdea } from "../board/src/ly1/shape/IdeaSide";
import { ReviewDialog, runningAge, runningLine } from "../board/src/ly1/shape/ReviewDialog";
import { conceptStage } from "../board/src/ly1/shape/ConceptDialog";
import { reviewLabel } from "../board/src/ly1/QuestionThread";
import { itemIdea } from "../board/src/items";
import type { BoardConcept, BoardReview } from "../core/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const load = (name: string) => JSON.parse(fs.readFileSync(`board/e2e/fixture/${name}.json`, "utf8"));
const count = (text: string, words: string) => text.toLowerCase().split(words.toLowerCase()).length - 1;

describe("1. a stopped review says what stopped it once", () => {
  const stopped = (why: "time" | "cap"): BoardReview => ({ id: "Q1-R1", at: "2026-12-01T10:00:00.000Z", cap: 2, answer: { at: "2026-12-01T10:07:00.000Z", text: "Half a review.", cost: 1.2, stopped: why } } as BoardReview);
  for (const [why, words] of [["time", "stopped at its time limit"], ["cap", "stopped at its $2 cap"]] as const) it(`stopped at its ${why === "time" ? "time limit" : "cap"}`, async () => {
    await act(async () => root.render(createElement(ReviewDialog, { review: stopped(why), of: "Q1", open: true, onClose: () => {} })));
    expect(document.querySelector('[data-review="capped"]')).not.toBeNull();
    expect(count(document.body.textContent ?? "", words)).toBe(1);
    // the head still says what it cost
    expect(document.body.textContent).toContain("Fable review · $1.20 of $2.00");
  });
  it("the thread's line keeps it (it has no notice)", () => {
    expect(reviewLabel(stopped("time"))).toBe("Fable review · $1.20 of $2.00 · stopped at its time limit");
    expect(reviewLabel(stopped("time"), { why: false })).toBe("Fable review · $1.20 of $2.00");
  });
});

describe("2. a running review's age: the dialog and the track row from the same time", () => {
  const s = load("ideas");
  const q718 = s.ideas.find((i: { id: string }) => i.id === "Q718");
  it("the fixture's row and its review start agree", () => {
    const r = s.questions.find((q: { id: string }) => q.id === "Q718").reviews[0];
    expect(q718.track.Review[0].line).toBe(runningAge(r, Date.parse(s.at)));
  });
  it("the row is worded again as it's drawn, from the review's own start", async () => {
    // the state was read two minutes after the review started; it has run five by now
    const at = new Date(Date.now() - 5 * 60_000).toISOString();
    const questions = s.questions.map((q: { id: string; reviews?: BoardReview[] }) => (q.id === "Q718" ? { ...q, reviews: [{ id: "Q718-R1", at, cap: 2, running: true }] } : q));
    const idea = { ...q718, track: { ...q718.track, Review: [{ ...q718.track.Review[0], line: "running · 2 min" }] } };
    const value = { state: { ...s, questions }, m: {}, idea, view: "idea", setView: () => {}, pickIdea: () => {}, about: true, setAbout: () => {}, open: () => {} } as unknown as ShapeValue;
    await act(async () => root.render(createElement(ShapeContext.Provider, { value }, createElement(ThisIdea))));
    const row = host.querySelector('[data-track-item="review"] .track-live')!.textContent;
    expect(row).toBe("running · 5 min");
    expect(runningLine({ id: "Q718-R1", at, cap: 2, running: true } as BoardReview).startsWith(row + " · ")).toBe(true);
  });
  it("a review that's back, or one the board doesn't know, keeps its line", () => {
    const back = { text: "Fable review", line: "done · $0.84", open: { kind: "review" as const, id: "R" } };
    expect(liveItem(back, [{ reviews: [{ id: "R", at: "2026-12-01T10:00:00.000Z", cap: 2, answer: { at: "2026-12-01T10:03:00.000Z", text: "x", cost: 0.84 } } as BoardReview] }])).toBe(back);
    expect(liveItem(back, [])).toBe(back);
  });
});

describe("3. a concept row marked draft opens its draft", () => {
  for (const name of ["ideas", "ideas-track", "ideas-chat", "ideas-many"]) it(`${name}.json`, () => {
    const s = load(name);
    const concepts = new Map<string, BoardConcept>(s.questions.flatMap((q: { concepts?: BoardConcept[] }) => (q.concepts ?? []).map(c => [c.id, c])));
    const drafts = s.ideas.flatMap((i: { track: Record<string, { line?: string; open?: { kind: string; id: string } }[]> }) => (i.track.Concept ?? []).filter(x => x.line === "draft"));
    for (const row of drafts) {
      expect(row.open?.kind).toBe("concept");
      const c = concepts.get(row.open!.id);
      expect(c, `${name}: ${row.open!.id}`).toBeDefined();
      expect(conceptStage(c)).toBe("draft");
    }
  });
});

describe("5. an item's idea comes only from a code it leads with", () => {
  const s = { cardIdea: { T520: "Q712", T522: "Q715" }, ideas: [{ id: "Q712" }, { id: "Q715" }, { id: "Q718" }] } as never;
  it("a title naming another card mid-sentence attaches nothing", () => {
    expect(itemIdea(s, { id: "D-bridges", title: "Should bridges fade like T520 does?" })).toBeUndefined();
    expect(itemIdea(s, { id: "R-T9cap", title: "T9 tests stopped, see Q718 for why" })).toBeUndefined();
    expect(itemIdea(s, { id: "L-9", title: "Bridge glow (after T522)" })).toBeUndefined();
  });
  it("a code the id carries or the title leads with still does", () => {
    expect(itemIdea(s, { id: "D-bridges", title: "T520 · Should bridges fade too?" })).toBe("Q712");
    expect(itemIdea(s, { id: "D-x", title: "T9, T522 queued" })).toBe("Q715");
    expect(itemIdea(s, { id: "D-Q718fade", title: "Should bridges fade like T520 does?" })).toBe("Q718");
    expect(itemIdea(s, { id: "L-T520b" })).toBe("Q712");
  });
});
