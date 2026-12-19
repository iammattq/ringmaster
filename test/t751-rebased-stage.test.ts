import { describe, expect, it } from "vitest";
import { progression } from "../core/board/progress.mjs";
import { workerStatuses } from "../core/board/pool-slots.mjs";
import { blockerDone, freeMembers, isBuilt } from "../core/tiers.mjs";
import { sentBackBranches } from "../core/pr.mjs";

const branch = "fix/t8-label";
const done = { kind: "done", text: "T8 done", branch };
const progress = { kind: "progress", text: "T8 step 2" };
const update = { kind: "rebased", text: "T8 merged main" };
const back = { kind: "answer", back: true, branch };
const notice = { ...back, notice: "rebase" };
const time = (i: number) => new Date(1800000000000 + i * 1000).toISOString();

function read(...lines: object[]) {
  const inbox = { eng1: lines.map((l, i) => ({ ...l, at: time(i) })) };
  const people = [{ who: "eng1", now: "T8 label" }];
  const taken = [{ id: "T8", text: "label" }];
  const p = progression({ inbox, people, taken, reviews: { T8: [{ at: time(1), round: 1 }] } });
  const inReview = p.stages.T8.stage === "review" ? [{ id: "T8", who: "eng1" }] : [];
  const slots = workerStatuses(1, { eng1: true }, { people, progress: p, inReview, inbox: { eng1: inbox.eng1.at(-1) } });
  return {
    stage: p.stages.T8, facts: p.facts.T8, status: slots.rows[0].status,
    ready: blockerDone("T8", { inbox }), built: isBuilt(taken[0], inbox),
    back: sentBackBranches(inbox).has(branch),
    since: freeMembers({ size: 1, board: {}, inbox, why: () => "" }).since.eng1,
  };
}

describe("merging main preserves the card's handoff (T751)", () => {
  const working = { stage: { stage: "building" }, status: "working", ready: null, built: false, since: undefined };
  const review = { stage: { stage: "review" }, status: "in review", ready: { branch }, built: true, back: false };

  it("cannot finish a first build, even with a notice and duplicate reports", () => {
    expect(read(progress, update)).toMatchObject(working);
    expect(read(progress, notice, update, update)).toMatchObject({ ...working, stage: { stage: "building", step: 2 } });
    expect(read(progress, update, done)).toMatchObject(review);
  });

  it("keeps the original review and restores readiness only once", () => {
    expect(read(done, notice)).toMatchObject({ ready: null, back: true, since: undefined });
    expect(read(done, notice, progress, update, update)).toMatchObject({
      ...review, since: Date.parse(time(3)), facts: { doneAt: time(0), reviewed: time(1) },
    });
  });

  it("only a fresh done clears a review send-back, even around a conflict", () => {
    for (const seq of [[back], [notice, back], [back, notice]]) {
      const lines = [done, ...seq, progress, update, update];
      expect(read(...lines)).toMatchObject({ ...working, back: true });
      expect(read(...lines, done)).toMatchObject(review);
    }
  });

  it("keeps an older branch sent back when its worker now owns another card", () => {
    const people = [{ who: "eng1", now: "T9 new assignment" }];
    const inbox = { eng1: [done, back, update, { kind: "progress", text: "T9 started" }] };
    const p = progression({ people, inbox, taken: [{ id: "T8" }, { id: "T9" }] });
    expect(p.stages.T8).toEqual({ stage: "building" });
    expect(p.stages.T9).toEqual({ stage: "building", who: "eng1" });
    expect(blockerDone("T8", { inbox })).toBeNull();
  });

  it("keeps reports and send-backs on their own cards when a slot is reused", () => {
    const other = { kind: "done", text: "T7 done", branch: "fix/t7-other" };
    expect(read(other, progress, update)).toMatchObject(working);
    expect(read(done, other, back, update)).toMatchObject(working);
    expect(read(done, other, { ...back, branch: other.branch }, { ...update, text: "T7 merged main" })).toMatchObject(review);
    expect(read(done, back, other, { ...update, text: "T7 merged main" })).toMatchObject({ back: true, ready: null, stage: working.stage });
    expect(read({ ...done, text: "Round 1" }, notice, update)).toMatchObject(review);
  });
});
