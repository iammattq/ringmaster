import { expect, it } from "vitest";
import { workerStatuses } from "../core/board/pool-slots.mjs";
import { plainLine } from "../core/board/pm-line.mjs";
import { poolLine } from "../board/src/ly1/shape/poolLine";

const at = new Date().toISOString();
const question = { kind: "question", at, text: "Which size?" };
const stage = (who: string, stage = "building") => ({ who, stage });
const card = (id: string, who: string) => ({ id, who, text: "Title of " + id });

it("counts the new assignment, review and open question once each despite the stale Running line and two exited slots", () => {
  const people = [{ who: "eng1", now: "T727" }, { who: "eng3", now: "T729" }, { who: "eng4", now: "T728" }];
  expect(plainLine({ board: { people }, queue: {} })).toBe("Running: eng1 T727, eng3 T729, eng4 T728.");
  const sessions = { members: [{ name: "eng1", branch: "feature/t731-bench" }] };
  const started = [card("T731", "eng1"), card("T729", "eng3"), card("T728", "eng4")];
  const progress = { started, members: { eng1: ["T727"] }, stages: {
    T731: stage("eng1"), T727: stage("eng1", "review"), T729: stage("eng3", "checks"), T728: stage("eng4"),
  } };
  const slots = workerStatuses(6, { eng1: true, eng3: false, eng4: false }, { people, sessions, progress,
    inReview: [card("T727", "eng1"), started[1]], inbox: { eng3: { kind: "done" }, eng4: question } });
  expect(slots.rows).toMatchObject([
    { who: "eng1", status: "working", code: "T731", title: "Title of T731" },
    { who: "eng2", status: "free" }, { who: "eng3", status: "in review", code: "T729" },
    { who: "eng4", status: "blocked", code: "T728", reason: "PM · Which size?" },
    { who: "eng5", status: "free" }, { who: "eng6", status: "free" },
  ]);
  expect(slots.busy).toBe(slots.rows.filter(r => r.status !== "free").length);
  expect(poolLine({ poolSlots: slots })?.count).toBe("3 busy · 3 free");
});

it("counts ten active workers without any taken cards and an entirely free pool", () => {
  const live = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["eng" + (i + 1), true]));
  expect(workerStatuses(10, live, {})).toMatchObject({ busy: 10, free: 0 });
  expect(workerStatuses(10, {}, {})).toMatchObject({ busy: 0, free: 10 });
});

it("distinguishes a stopped run from a stale watchdog pulse, an escalation, a blocker and a park", () => {
  const progress = { stages: { T1: stage("eng1"), T2: stage("eng2") } };
  const slots = workerStatuses(4, { eng1: false, eng3: true }, { progress, watch: { people: { eng1: { alive: true } } },
    inbox: { eng1: { kind: "answer" }, eng2: { ...question, at: "2020-01-01" }, eng3: { kind: "blocked", text: "Missing files" } },
    people: [{ who: "eng4", park: "Release approval" }] });
  expect(slots.rows).toMatchObject([{ status: "stopped", code: "T1" },
    { status: "blocked", reason: "Designer · Which size?" }, { status: "blocked", reason: "PM · Missing files" },
    { status: "waiting", reason: "Release approval" }]);
});

it.each(["running", "waiting"])("names a %s PC job and counts it as waiting", state => {
  const pcJob = { state, label: "t733-workers", kind: "suite", since: at, place: 2 };
  const watch = { people: { eng1: { busy: true, job: "suite", pcJob } } };
  expect(workerStatuses(1, {}, { watch }).rows[0]).toMatchObject({
    status: "waiting", reason: expect.stringContaining("PC · Tests: t733-workers"),
  });
});

it("names the designer's open item and drops an earlier assignment's question", () => {
  const sessions = { members: [{ name: "eng1", started: Date.now(), branch: "feature/t2-label" }] };
  const inbox = { eng1: { ...question, at: "2020-01-01" } };
  const open = [{ kind: "Decide", id: "D-T2", title: "T2 label" }];
  expect(workerStatuses(1, { eng1: true }, { sessions, inbox, open }).rows[0]).toMatchObject({
    status: "blocked", reason: "Designer · Decide D-T2: T2 label",
  });
});

it("uses the current launch before the board updates and strips the code from a fallback title", () => {
  const sessions = { members: [{ name: "eng1", branch: "feature/t2-label" }] };
  const people = [{ who: "eng1", now: "T1: Previous title" }, { who: "eng2", now: "T3 · New title" }];
  const progress = { stages: { T1: stage("eng1"), T3: stage("eng2") } };
  const slots = workerStatuses(2, { eng1: true, eng2: true }, { sessions, people, progress });
  expect(slots.rows[0].code).toBe("T2");
  expect(slots.rows[0].title).toBeFalsy();
  expect(slots.rows[1]).toMatchObject({ code: "T3", title: "New title" });
});

it("frees a closed member even when the last inbox line was an unanswered question or blocker", () => {
  const inbox = { eng1: { ...question, at: "2020-01-01" }, eng2: { kind: "blocked", text: "Old blocker" } };
  const sessions = { members: [{ name: "eng1", branch: "feature/t1-old" }] };
  const progress = { stages: { T1: stage("eng1", "merged") } };
  expect(workerStatuses(2, { eng1: false }, { inbox, sessions, progress })).toEqual({
    busy: 0, free: 2, rows: [{ who: "eng1", status: "free" }, { who: "eng2", status: "free" }],
  });
});

it.each(["Blocked", "Awaiting an answer"])("uses Codex %s even before the question reaches the inbox", action => {
  const progress = { stages: { T1: stage("eng1") } };
  const workers = { T1: { who: "eng1", action } };
  for (const eng1 of [true, false]) {
    expect(workerStatuses(1, { eng1 }, { progress, workers }).rows[0]).toMatchObject({
      status: "blocked", code: "T1", reason: expect.stringContaining("PM"),
    });
  }
});

it("shows a live run finishing after merge until the slot exits", () => {
  const progress = { members: { eng1: ["T1"] }, stages: { T1: stage("eng1", "merged") } };
  expect(workerStatuses(1, { eng1: true }, { progress })).toMatchObject({
    busy: 1, rows: [{ status: "finishing", code: "T1" }],
  });
  expect(workerStatuses(1, { eng1: false }, { progress }).free).toBe(1);
});
