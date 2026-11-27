// T195: a card's Codex line, from the watchdog's codex (core/codex.mjs summary): its runs, or the limit's reset while it
// holds, on a card that uses Codex.
import { describe, expect, it } from "vitest";
import { agentOf, codexLine, resetWords } from "../board/src/ly1/faces";

const now = new Date(2026, 10, 25, 14, 0).getTime();
const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).toISOString();
const runs = { cards: { T5: { used: 1, budget: 3 } } };

describe("a card's Codex line (T195)", () => {
  it("reads the card's runs of its budget, and nothing for a card without runs", () => {
    expect(codexLine(["T5"], runs, now)).toBe("Codex 1 of 3");
    expect(codexLine(["T4", "T5"], runs, now)).toBe("Codex 1 of 3");
    expect(codexLine(["T6"], runs, now)).toBeNull();
    expect(codexLine(["T5"], undefined, now)).toBeNull();
  });
  it("while the limit holds, a card that uses Codex reads its reset; one that never ran Codex doesn't", () => {
    const limit = { cards: { T5: { used: 1, budget: 3 }, T6: { used: 0, budget: 3 } }, limit: { resetsAt: at(25, 18, 15), card: "T6" } };
    expect(codexLine(["T5"], limit, now)).toBe("Codex limit: resets 6:15 pm");
    expect(codexLine(["T6"], limit, now)).toBe("Codex limit: resets 6:15 pm");
    expect(codexLine(["T7"], limit, now)).toBeNull();
  });
  it("words a later day's reset with its date", () => {
    expect(resetWords(at(26, 9, 5), now)).toBe("Nov 26, 9:05 am");
    expect(resetWords(at(25, 0, 30), now)).toBe("12:30 am");
  });
  it("reaches the agent from the watch, by the member's codes", () => {
    const state = { inbox: {}, watch: { people: {}, runs: [], codex: runs }, progress: { members: { eng1: ["T5"] } }, releases: null } as any;
    expect(agentOf({ who: "eng1", now: "T5: a card", tree: "/w/eng1" } as any, state, null).codex).toBe("Codex 1 of 3");
  });
  it("an agy member's card carries the weekly Gemini allowance left (T235); a Claude member's none", () => {
    const people = { eng1: { state: "active", lastSeen: null, alive: true, agent: "agy", allowance: "Gemini 72% left" }, eng2: { state: "active", lastSeen: null, alive: true } };
    const state = { inbox: {}, watch: { people, runs: [] }, progress: { members: {} }, releases: null } as any;
    expect(agentOf({ who: "eng1", now: "T5: a card", tree: "/w/eng1" } as any, state, null).allowance).toBe("Gemini 72% left");
    expect(agentOf({ who: "eng2", now: "T6: a card", tree: "/w/eng2" } as any, state, null).allowance).toBeNull();
  });
});
