// T116: a held card shows the cards it waits for: each one's state from the board's state (board/src/ly1/waitingFor.ts),
// and the chips the member dialog's wait box shows (WaitBox; the Queued card's held box went with the old shape, T541). The CLI half (`next hold … --after`) is in harness.test.ts.
import { describe, expect, it } from "vitest";
import { allMerged, waitingFor, waitWord } from "../board/src/ly1/waitingFor";

const state = {
  next: [{ id: "T30", at: "t", text: "a" }, { id: "T31", at: "t", text: "b", hold: { reason: "x", at: "t" } }],
  work: { done: ["Fix: the mixer (T12, D40)", "Note mentioning T13 in passing"] },
  progress: {
    stages: {
      T30: { stage: "queued" as const }, T31: { stage: "briefed" as const },
      T87: { stage: "building" as const, who: "eng2", step: 1, steps: 3 },
      T88: { stage: "review" as const, who: "eng3" }, T89: { stage: "you" as const, who: "eng4" },
      T90: { stage: "merged" as const, who: "eng1" },
      T93: { stage: "checks" as const, who: "eng6", checks: { state: "running" as const, failed: [], pending: ["Test suite"] } },
      T91: { stage: "briefed" as const },
      T92: { stage: "briefed" as const, who: "eng5" },
    },
    started: [{ id: "T93", text: "", at: "t" }, { id: "T87", text: "", at: "t" }, { id: "T88", text: "", at: "t" }, { id: "T89", text: "", at: "t" }, { id: "T91", text: "", at: "t" }],
    members: { eng5: ["T92"] },
  },
};

describe("each card's state (waitingFor)", () => {
  it("in checks while its PR's checks run (T494)", () => {
    expect(waitingFor(["T93"], state)).toEqual([{ id: "T93", state: "checks", who: "eng6" }]);
    expect(waitingFor(["T93"], state).map(waitWord)).toEqual(["in checks"]);
  });
  it("queued or held on the queue; in progress with its member; in review (Review or For you); merged", () => {
    expect(waitingFor(["T30", "T31", "T87", "T88", "T89", "T90"], state)).toEqual([
      { id: "T30", state: "queued" }, { id: "T31", state: "held" },
      { id: "T87", state: "progress", who: "eng2" }, { id: "T88", state: "review", who: "eng3" },
      { id: "T89", state: "review", who: "eng4" }, { id: "T90", state: "merged" },
    ]);
  });
  it("a started card nobody carries is in progress; a carried one not taken is too", () => {
    expect(waitingFor(["T91", "T92"], state)).toEqual([{ id: "T91", state: "progress" }, { id: "T92", state: "progress", who: "eng5" }]);
  });
  it("a taken card nobody has been on for 30 minutes is not started (T784)", () => {
    const s = { ...state, progress: { ...state.progress, stages: { ...state.progress.stages, T91: { stage: "briefed" as const, nobody: true as const } } } };
    expect(waitingFor(["T91"], s).map(waitWord)).toEqual(["not started"]);
  });
  it("finished: off every live list (a merge the page doesn't read, a closed card); a done line naming it changes nothing (T131)", () => {
    expect(waitingFor(["T12", "T13", "T404"], state).map(w => w.state)).toEqual(["merged", "merged", "merged"]);
    const closed = { ...state, progress: { ...state.progress, started: [] } };
    expect(waitingFor(["T87"], closed)[0]!.state).toBe("merged");
  });
  it("says each state plainly, the member beside in progress", () => {
    expect(waitingFor(["T87", "T88", "T30", "T31", "T90"], state).map(waitWord)).toEqual(["in progress · eng2", "in review", "queued", "held", "merged"]);
  });
  it("all merged only when every one is", () => {
    expect(allMerged(waitingFor(["T90", "T12"], state))).toBe(true);
    expect(allMerged(waitingFor(["T90", "T87"], state))).toBe(false);
    expect(allMerged([])).toBe(false);
  });
});
