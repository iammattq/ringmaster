// A member the PM parked on purpose (T101, `ringmaster status --park`): the watchdog says "parked" with the reason, and
// its card says "Parked: <why>", idle, never Silent.
import { describe, expect, it } from "vitest";
import { agentOf, agentStatus, agentWord } from "../board/src/ly1/faces";

const state = (people: Record<string, unknown>, inbox: Record<string, unknown> = {}) => ({ inbox, watch: { people, runs: [] }, progress: null, releases: null }) as any;
const p = { who: "eng3", now: "T50: the restart", tree: "/w/eng3", park: "held until T50 merges" } as any;

describe("a parked member's card (T101)", () => {
  it("says Parked with the reason, idle, not silent", () => {
    const a = agentOf(p, state({ eng3: { state: "parked", lastSeen: null, alive: true, parked: "held until T50 merges" } }), null);
    expect(agentStatus(a)).toBe("idle");
    expect(agentWord(a)).toBe("Parked: held until T50 merges");
  });
  it("a question it asks still shows over the park", () => {
    const line = { at: new Date(Date.now() - 20 * 60000).toISOString(), kind: "question", text: "which port?" };
    const a = agentOf(p, state({ eng3: { state: "parked", lastSeen: null, alive: true, parked: "held" } }, { eng3: line }), null);
    expect(agentWord(a)).toBe("Waiting on you");
  });
});
