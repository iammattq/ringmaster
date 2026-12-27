// @vitest-environment jsdom
// A card's face by its number (shape/CardFace.tsx), what the Flow map holds open over a chip: which face a card has at
// each stage, its status line and age, who has it now (T570), Next up, Not started (T784), and a merged card's day.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { AgentsContext, CardFace, cardOf, mergedLine, namesCard } from "../board/src/ly1/shape/CardFace";
import { agentOf } from "../board/src/ly1/faces";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type S = Record<string, any>;
/** The sample board (board/e2e/fixture/ideas.json): a whole state, a copy each time. */
const sample = (): S => JSON.parse(fs.readFileSync(path.resolve("board/e2e/fixture/ideas.json"), "utf8"));
const css = (file: string) => fs.readFileSync(path.resolve("board/src/ly1", file), "utf8");
async function face(state: S, id: string) {
  const agents = state.work.people.filter((p: S) => p.who !== "PM").map((p: S) => agentOf(p as never, state as never, null));
  const value = { state, m: { items: [] }, open: () => {}, pickIdea: () => {} } as unknown as ShapeValue;
  await act(async () => root.render(createElement(ShapeContext.Provider, { value }, createElement(AgentsContext.Provider, { value: agents }, createElement(CardFace, { id })))));
  return host.querySelector<HTMLElement>("[data-card-preview]")!;
}
const plain = (e: Element | null) => e!.textContent!.replace(/[\u00a0\u202f]/g, " ");

describe("the face a card has at each stage", () => {
  /** The board's state with one card at `stage` (core/board/ideas.mjs gives the cards in review). */
  const at = (stage: S | null) => {
    const progress = { stages: stage ? { T1: stage } : {}, started: stage && stage.stage !== "queued" ? [{ id: "T1", text: "a card", at: "2026-12-06T10:00:00.000Z" }] : [], members: {}, facts: {} };
    const next = stage?.stage === "queued" ? [{ id: "T1", at: "2026-12-06T10:00:00.000Z", text: "a card" }] : [];
    return cardOf({ next, progress, ...ideasOf({ next, progress }, Date.parse("2026-12-06T12:00:00.000Z")) } as never, "T1")?.kind;
  };
  it("queued, in progress, then in review from its member's done to the merge", () => {
    expect(at({ stage: "queued" })).toBe("queued");
    expect(at({ stage: "building", who: "eng1" })).toBe("progress");
    for (const stage of ["review", "checks", "you"]) expect(at({ stage, who: "eng1" }), stage).toBe("review");
    expect(at({ stage: "building", who: "eng1", since: "2026-12-06T11:00:00.000Z" })).toBe("progress"); // sent back
    expect(at(null)).toBeUndefined();
  });
  it("is a picture of the card: nothing on it presses", async () => {
    for (const id of ["T520", "T514", "T522", "T518"]) expect((await face(sample(), id)).querySelector("button:not(.cat), a, [tabindex]"), id).toBeNull();
  });
});

describe("a queued card", () => {
  it("Next up on the first ready card, nothing on the ones after it, a held card's reason; its number and version, no category", async () => {
    const state = sample();
    state.progress.stages.T518 = { stage: "briefed" };
    let f = await face(state, "T518");
    expect(plain(f)).toMatch(/T518[\s\S]*quick task/);
    expect(f.textContent).toContain(state.next.find((t: S) => t.id === "T518").text);
    expect(f.textContent).toContain("Next up");
    expect(f.querySelector(".face-meta .cat:not([data-idea])")).toBeNull();
    f = await face(state, "T523");
    expect(f.textContent).not.toContain("Next up");
    expect(plain(f)).toMatch(/Wait[\s\S]*T522/);
    state.next.unshift({ id: "T900", at: state.at, text: "one before it" });
    state.progress.stages.T900 = state.progress.stages.T518;
    expect((await face(state, "T900")).textContent).toContain("Next up");
    expect((await face(state, "T518")).textContent).not.toContain("Next up");
  });
});

describe("a card nobody is on (T784)", () => {
  const taken = (stage: S) => {
    const s = sample();
    s.progress.started.unshift({ id: "T808", text: "Compare the delete marks", at: new Date(Date.now() - 32 * 60_000).toISOString() });
    s.progress.stages.T808 = stage;
    return s;
  };
  it("says Not started and when it was taken; with a member on it, or before 30 minutes, it doesn't", async () => {
    const f = await face(taken({ stage: "briefed", nobody: true }), "T808");
    expect(f.textContent).toMatch(/Not started · taken 32m ago/);
    for (const stage of [{ stage: "briefed" }, { stage: "building", who: "eng1" }]) expect((await face(taken(stage), "T808")).textContent).not.toContain("Not started");
  });
});

describe("a card in review", () => {
  it("one waiting on the designer has the amber line, the others the review glyph and their own line, each ending in its age", async () => {
    const state = sample();
    const you = (await face(state, "T520")).querySelector("[data-status-line=you]")!;
    expect(you.querySelector(".status-lead")!.textContent).toBe("Look · waiting on you\u202f");
    expect(you.querySelector(".status-age")!.textContent).toMatch(/^· \d/);
    for (const id of ["T514", "T519", "T517"]) {
      const f = await face(state, id);
      expect(f.querySelector("[data-review-glyph]"), id).not.toBeNull();
      expect(f.querySelector("[data-status-line] .status-age")?.textContent, id).toMatch(/^· \d/);
    }
  });
  it("one gap before the age: the space is the words' last, the line has no flex gap, the glyph keeps a margin (T559)", () => {
    const rule = /\.rmb \.face-you-line \{([^}]*)\}/.exec(css("shape/card-face.css"))![1];
    expect(rule).not.toMatch(/(^|;)\s*gap\s*:/);
    expect(/\.rmb \.face-you-line \.ic \{([^}]*)\}/.exec(css("shape/card-face.css"))![1]).toMatch(/margin-right:\s*0\.25rem/);
    expect(/\.rmb \.status-line \.status-age \{([^}]*)\}/.exec(css("board.css"))![1]).toMatch(/padding-left:\s*0\.12em/);
  });
  it("a look or decide names a card by its id, its title or its branch, as a whole word", () => {
    expect(namesCard({ id: "L-T520" }, "T520")).toBe(true);
    expect(namesCard({ id: "L-x", title: "T520 · Light fades" }, "T520")).toBe(true);
    expect(namesCard({ id: "L-x", title: "T5201 other" }, "T520")).toBe(false);
    expect(namesCard({ id: "D-T520how" }, "T520")).toBe(false);
    expect(namesCard({ id: "L-x", branch: "t520-light-fades" }, "T520")).toBe(true);
    expect(namesCard({ id: "L-x", branch: "t5200-other" }, "T520")).toBe(false);
  });
});

describe("who has the card now (T570)", () => {
  const T = Date.parse("2026-12-07T15:00:00.000Z"), ago = (min: number) => new Date(T - min * 60_000).toISOString();
  beforeEach(() => { vi.useFakeTimers({ now: T, toFake: ["Date", "setInterval", "clearInterval"] }); });
  afterEach(() => { vi.useRealTimers(); });
  it("a second line under the status line, red past its usual time; none on a queued card, or one no one holds", async () => {
    const state = sample();
    state.holders = {
      T522: { kind: "member", who: "eng1", lead: "eng1 building", at: ago(12) },
      T514: { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(25), late: 20 },
      T519: { kind: "landing", who: "landing", lead: "Landing · suite", at: ago(4), of: 9, late: 18 },
      T518: { kind: "pm", who: "PM", lead: "never drawn", at: ago(1) },
    };
    for (const [id, words, red] of [["T522", "eng1 building · 12 min", false], ["T514", "PM reviewing · 25 min", true], ["T519", "Landing · suite 4 of 9 min", false]] as const) {
      const f = await face(state, id), holder = f.querySelector("[data-holder]");
      expect(plain(holder)).toBe(words);
      expect(holder!.hasAttribute("data-red"), id).toBe(red);
      expect([...f.querySelectorAll(".status-line")].at(-1), id).toBe(holder);
    }
    expect((await face(state, "T518")).querySelector("[data-holder]")).toBeNull();
    delete state.holders;
    expect((await face(state, "T514")).querySelector("[data-holder]")).toBeNull();
  });
  it("the age counts on and the line turns red when it passes its usual time", async () => {
    const state = sample();
    state.holders = { T514: { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(15), late: 20 } };
    const holder = (await face(state, "T514")).querySelector("[data-holder]")!;
    expect(holder.hasAttribute("data-red")).toBe(false);
    await act(async () => { vi.setSystemTime(T + 6 * 60_000); vi.advanceTimersByTime(30_000); });
    expect(plain(holder)).toBe("PM reviewing · 21 min");
    expect(holder.hasAttribute("data-red")).toBe(true);
  });
});

it("a merged card's line: its own day, else its stats' end, else Merged alone", () => {
  expect(mergedLine({ at: "2026-12-06T10:00:00.000Z" }, { text: "x" } as never)).toMatch(/^Merged Dec\.? 6$/);
  expect(mergedLine({}, { text: "x", stats: { to: "2026-12-05T10:00:00.000Z" } } as never)).toMatch(/^Merged Dec\.? 5$/);
  expect(mergedLine({}, { text: "x" } as never)).toBe("Merged");
});
