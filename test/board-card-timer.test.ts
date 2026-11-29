// @vitest-environment jsdom
// T334 (D-T334): an In progress card's timer, and its dialog's On it row, count from the card's start (taken.json's
// `at`, carried in progress.started) until it's done, through every commit and send-back; a card with no recorded start
// keeps T72's reading (its now's since, or a later send-back).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentOf, AgentDetails, AgentFace, Card } from "../board/src/ly1/faces";
import { onItSince } from "../board/src/ly1/stageTip";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const take = "2026-11-28T15:00:00.000Z", commit = "2026-11-28T17:30:00-05:00", back = "2026-11-28T23:10:00.000Z";
const state = (started: { id: string; text: string; at?: string }[], stages: Record<string, unknown> = {}, members: Record<string, string[]> = { eng1: ["T334"] }) =>
  ({ inbox: {}, watch: { people: {}, runs: [] }, progress: { members, stages, started }, releases: null, next: [], silences: {} }) as any;
const card = (at?: string) => ({ id: "T334", text: "the card timer", ...(at ? { at } : {}) });
const eng1 = { who: "eng1", now: "T334 step 2: the timer", since: commit } as any;

describe("onItSince (D-T334)", () => {
  it("is the card's start, whatever its now's since or a send-back says", () => {
    expect(onItSince(["T334"], [card(take)], commit, [{ stage: "building", since: back }])).toBe(take);
  });
  it("takes the earliest start when the card leads with several codes", () => {
    const early = "2026-11-27T09:00:00.000Z";
    expect(onItSince(["T334", "T335"], [card(take), { id: "T335", at: early }, { id: "T9", at: "2026-01-01T00:00:00Z" }], commit, [])).toBe(early);
  });
  it("falls back to T72's reading with no recorded start", () => {
    expect(onItSince(["T334"], [card()], commit, [{ stage: "building", since: back }])).toBe(back);
    expect(onItSince(["T334"], [], commit, [])).toBe(commit);
    expect(onItSince([], undefined, commit, [])).toBe(commit);
    expect(onItSince(["T334"], [{ id: "T334", at: "not a date" }], commit, [])).toBe(commit);
  });
});

describe("a member's card (D-T334)", () => {
  it("shows the time since the take after the member has committed since", () => {
    expect(agentOf(eng1, state([card(take)], { T334: { stage: "building", step: 2, steps: 4 } }), null).since).toBe(take);
  });
  it("keeps counting from the take after a send-back", () => {
    expect(agentOf(eng1, state([card(take)], { T334: { stage: "building", since: back } }), null).since).toBe(take);
  });
  it("keeps counting from the take once done, in Review", () => {
    expect(agentOf(eng1, state([card(take)], { T334: { stage: "review" } }), null).since).toBe(take);
  });
  it("stops counting from the take once the card is merged or finished: it drops out of started", () => {
    // progress.started leaves out a finished, closed or merged card (core/board/progress.mjs); the member's card, if it
    // still shows, reads its own since again
    expect(agentOf(eng1, state([], { T334: { stage: "merged", who: "eng1" } }), null).since).toBe(commit);
    expect(agentOf(eng1, state([{ id: "T9", text: "another card", at: take }], { T334: { stage: "merged" } }), null).since).toBe(commit);
  });
  it("falls back to today's reading for a card taken before `at` was kept", () => {
    expect(agentOf(eng1, state([card()], { T334: { stage: "building", since: back } }), null).since).toBe(back);
    expect(agentOf(eng1, state([card()]), null).since).toBe(commit);
  });
  it("falls back for a role member with no card", () => {
    const role = { who: "levain", now: "Reviewing the tokens branch", since: commit } as any;
    expect(agentOf(role, state([card(take)], {}, {}), null).since).toBe(commit);
  });
  it("leaves the PM's card on its own since", () => {
    const pm = { who: "PM", now: "T334: reviewing", since: commit } as any;
    expect(agentOf(pm, state([card(take)], {}, {}), null).since).toBe(commit);
  });
});

describe("the card and its dialog agree (D-T334)", () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

  it("both count from the take", async () => {
    const s = state([card(take)], { T334: { stage: "building", since: back } }), a = agentOf(eng1, s, null);
    await act(async () => { root.render(createElement(Card, { id: "T334" }, createElement(AgentFace, { a, state: s }))); });
    const onCard = [...host.querySelectorAll("time")].map(t => t.getAttribute("datetime"));
    expect(onCard).toContain(take);
    expect(onCard).not.toContain(new Date(back).toISOString());
    await act(async () => { root.render(createElement(AgentDetails, { a })); });
    const row = [...host.querySelectorAll("dt")].find(d => d.textContent === "On it")!;
    expect(row.nextElementSibling!.querySelector("time")!.getAttribute("datetime")).toBe(take);
  });
});
