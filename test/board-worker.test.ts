import { expect, it } from "vitest";
import { proc } from "../core/proc.mjs";
import { workersFor, recentSteps } from "../core/board/worker.mjs";

const rec = { agent: "codex", model: "gpt-6.3-astra", effort: "high", at: 20, branch: "feature/t5-a", run: "new", session: "private" };
const previous = { ...rec, effort: "medium", branch: "feature/t4-b", run: "old" };
const watch = { people: { eng1: { alive: true } } };
const slot = { name: "eng1", branch: rec.branch, started: 10 };
const sessions = { members: [slot], last: { eng1: rec }, history: { eng1: [previous, rec] } };
const progress = { members: { eng1: ["T5"] }, stages: { T5: { stage: "building", who: "eng1" }, T4: { stage: "review" } } };

it("keeps the completed card separate from work in its reused slot and projects only display fields", () => {
  expect(workersFor(progress, sessions, watch, (code: string) => code === "T4" ? { run: "old", action: "ready" } :
    { run: "new", action: "testing", command: "private" })).toEqual({
    T4: { who: "eng1", agent: "Codex", model: rec.model, effort: "medium", action: "Ready for review" },
    T5: { who: "eng1", agent: "Codex", model: rec.model, effort: "high", action: "Running tests on PC" },
  });
});

it("keeps the Codex label after approval and slot reuse", () => {
  const landing = { stages: { T4: { stage: "landing" } } };
  expect(workersFor(landing, sessions, watch, () => ({ run: "old", action: "ready" })).T4)
    .toMatchObject({ who: "eng1", agent: "Codex", model: rec.model, effort: "medium" });
});

it("rejects stale runs, stale assignments, other branches and unknown stream data", () => {
  const event = { run: "new", action: "editing" };
  for (const e of [{ ...event, run: "stale" }, { ...event, action: "private" }])
    expect(workersFor(progress, sessions, watch, () => e)).toEqual({});
  for (const member of [{ ...slot, started: 30 }, { ...slot, branch: previous.branch }])
    expect(workersFor(progress, { ...sessions, members: [member] }, watch, () => event)).toEqual({});
});

it("drops in-flight work after a stop or missing watchdog reading but retains filed outcomes", () => {
  for (const stopped of [{ people: { eng1: { alive: false } } }, null]) {
    for (const action of ["working", "editing", "testing", "capture", "build"])
      expect(workersFor(progress, sessions, stopped, () => ({ run: "new", action }))).toEqual({});
    for (const action of ["waiting", "blocked", "offline"])
      expect(workersFor(progress, sessions, stopped, () => ({ run: "new", action }))).toHaveProperty("T5");
  }
});

it("shows Starting before the first conversation and on send-back despite a stale session or watchdog", () => {
  const launch = { who: "eng1", branch: rec.branch, at: 31, model: rec.model, effort: "high", run: "resume", action: "starting", pid: process.pid, start: proc.start(process.pid) };
  for (const last of [{}, { eng1: rec }]) {
    const fresh = { ...sessions, last, members: [{ ...slot, started: 30 }] };
    for (const action of ["starting", "editing", "ready"]) {
      const result = workersFor(progress, fresh, { people: { eng1: { alive: false } } }, () => ({ ...launch, action }));
      expect(result.T5).toMatchObject({ who: "eng1", launchedAt: 31, action: action === "editing" ? "Editing" : "Starting" });
    }
    expect(workersFor(progress, fresh, null, () => ({ ...launch, at: 20 })).T5.action).toBe("Starting");
    for (const stale of [{ at: 20, start: "gone" }, { who: "eng2" }, { branch: previous.branch }, { start: "wrong" }])
      expect(workersFor(progress, fresh, null, () => ({ ...launch, ...stale }))).toEqual({});
  }
});

it("never shows Ready on a building card", () => {
  expect(workersFor(progress, sessions, watch, () => ({ run: "new", action: "ready" })).T5.action).toBe("Starting");
});

it("returns the latest fifteen labels newest first without extra fields", () => {
  const steps = Array.from({ length: 50 }, (_, i) => ({ at: String(i), text: "Ran ls", extra: "private" }));
  const result = recentSteps(steps);
  expect(result).toHaveLength(15);
  expect(result[0]).toEqual({ at: "49", text: "Ran ls" });
  expect(result.at(-1).at).toBe("35");
});
