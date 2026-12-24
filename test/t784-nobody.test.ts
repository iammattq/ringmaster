// T784: a card taken 30 minutes ago with no member, no branch ahead of main and no now line stops reading as under way:
// its stage entry says `nobody`, and the check-in rings the PM once for it. On 2026-12-21 one project's T808, T809 and
// T810 sat In progress about 2.5 hours with nobody on them.
import { describe, expect, it } from "vitest";
import { NOBODY_MIN, progression } from "../core/board/progress.mjs";

const at = "2026-12-21T13:48:00.000Z", after = (min: number) => Date.parse(at) + min * 60_000;
const card = (more: object = {}) => ({ id: "T808", text: "Compare the delete marks", at, ...more });
const facts = (more: object = {}) => ({
  next: [], taken: [card()], people: [] as object[], registry: [] as object[], inbox: {}, queue: { decide: [], look: [] },
  briefs: { T808: "# T808: Delete marks\n" }, merges: [], now: after(32), ...more,
});
const stage = (more: object = {}) => progression(facts(more) as never).stages.T808;

describe("a taken card nobody is on", () => {
  it("reads as before until 30 minutes after it was taken, then nobody; it stays a started card", () => {
    expect(NOBODY_MIN).toBe(30);
    expect(stage({ now: after(29) })).toEqual({ stage: "briefed" });
    expect(stage({ now: after(30) })).toEqual({ stage: "briefed", nobody: true });
    expect(stage({ briefs: {} })).toEqual({ stage: "queued", nobody: true });
    expect(progression(facts() as never).started.map((t: { id: string }) => t.id)).toEqual(["T808"]);
  });
  it("a member arriving takes it off: by its now, its brief, or a session whose window has just opened", () => {
    expect(stage({ people: [{ who: "eng1", now: "T808: the marks" }] })).toEqual({ stage: "building", who: "eng1" });
    const registry = [{ name: "eng1", task: "/x/tasks/T808-delete-marks.md", branch: "feature/t808-delete-marks" }];
    expect(stage({ people: [{ who: "eng1" }], registry })).toEqual({ stage: "briefed", who: "eng1" });
    expect(stage({ registry })).toEqual({ stage: "briefed" });
  });
  it("the PM's own now naming it counts as someone on it", () => {
    expect(stage({ people: [{ who: "PM", now: "T808: writing the brief" }] })).toEqual({ stage: "briefed" });
    expect(stage({ people: [{ who: "PM", now: "Running: eng2 T907, eng1 T808." }] })).toEqual({ stage: "briefed" });
    expect(stage({ people: [{ who: "PM", now: "Reviewing T700" }] })).toHaveProperty("nobody", true);
  });
  it("a branch ahead of main is someone's work: a session's outside the pool, or an earlier member's", () => {
    const branch = "feature/t808-delete-marks", git = { branches: () => [branch], ahead: () => ({ text: "first part", at }) };
    expect(stage(git)).toEqual({ stage: "building", who: "outside session", outside: true });
    expect(stage({ ...git, past: [branch] })).toEqual({ stage: "briefed" });
    expect(stage({ ...git, ahead: () => null })).toHaveProperty("nobody", true);
  });
  it("one waiting on the designer, reported done, queued again, finished or closed isn't one", () => {
    expect(stage({ queue: { decide: [{ id: "D-T808", title: "T808: which three?" }], look: [] } })).toEqual({ stage: "you" });
    expect(stage({ queue: { decide: [], look: [], run: [{ id: "R-T808", title: "Install the tool" }] } })).toEqual({ stage: "briefed" });
    expect(stage({ inbox: { eng1: [{ kind: "done", text: "T808: landed", at }] } })).not.toHaveProperty("nobody");
    expect(stage({ next: [card()] })).not.toHaveProperty("nobody");
    for (const over of [{ finished: { by: "merge", at } }, { closed: { why: "x", at } }]) expect(stage({ taken: [card(over)] })).not.toHaveProperty("nobody");
  });
  it("a card with no readable time, or facts with no clock, is never marked", () => {
    expect(stage({ taken: [card({ at: "" })] })).not.toHaveProperty("nobody");
    expect(stage({ now: undefined })).not.toHaveProperty("nobody");
  });
});
