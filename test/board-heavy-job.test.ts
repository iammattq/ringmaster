// A member waiting on its heavy job (T96): the watchdog marks it busy with the job's words, and its card says them in
// place of "Active", never Silent.
import { describe, expect, it } from "vitest";
import { agentOf, agentStatus, agentWord } from "../board/src/ly1/faces";

const state = (people: Record<string, unknown>) => ({ inbox: {}, watch: { people, runs: [] }, progress: null, releases: null }) as any;
const p = { who: "eng1", now: "T96: no idle alarm", tree: "/w/eng1" } as any;

describe("a member's card while its heavy job waits or runs (T96)", () => {
  it("says the job's words, active, not silent", () => {
    const a = agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true, busy: true, job: "tests running on the PC" } }), null);
    expect(agentStatus(a)).toBe("active");
    expect(agentWord(a)).toBe("Tests running on the PC");
    expect(a.word).toBe("tests running on the PC");
  });
  it("a job on the PC (T329): Working on the PC, or Waiting for PC", () => {
    expect(agentWord(agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true, busy: true, job: "working on the PC" } }), null))).toBe("Working on the PC");
    expect(agentWord(agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true, busy: true, job: "waiting for PC" } }), null))).toBe("Waiting for PC");
  });
  it("a job that lost the PC (T284): an active member's card says it; a silent one's stays Silent (its box says it)", () => {
    const lost = { lastSeen: null, alive: true, lost: true, job: "lost the PC after 41 min" };
    expect(agentWord(agentOf(p, state({ eng1: { state: "active", ...lost } }), null))).toBe("Lost the PC after 41 min");
    expect(agentStatus(agentOf(p, state({ eng1: { state: "silent", ...lost } }), null))).toBe("silent");
  });
  it("a busy lock without a job still reads Active; silence with no job reads Silent", () => {
    expect(agentWord(agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true, busy: true } }), null))).toBe("Active");
    expect(agentStatus(agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true } }), null))).toBe("silent");
  });
});
