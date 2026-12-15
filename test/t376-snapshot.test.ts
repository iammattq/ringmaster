// T376: the snapshot's v 2 numbers: refusals by role and rule, send-backs by why, check time, card time, run items, PM
// replies and undone sessions per merged card; breakages only when a repair fixes a card merged in the 14 days
// before (old fixes apart); incidents by type.
import { describe, expect, it } from "vitest";
import { BREAK_DAYS, deltas, isBreak, snapshot, t376Rows, windows } from "../core/metrics.mjs";
import { INCIDENT_TYPES, incidentType } from "../core/metrics-events.mjs";

const D = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 29, h, m)).toISOString();
const rel = [
  { version: "v0.1.0", status: "tagged", at: D(10), items: ["T2"] },
  { version: "v0.2.0", status: "tagged", at: D(20), items: ["T3", "T4", "T6"] },
];
const lines = [
  { text: "Fix: pills line up (T6, eng1)" },
  { text: "Fix: the board's dot shows again (T4, eng1)" },
  { text: "Fix: the queue waits (T3, eng2)" },
  { text: "Breaking: new data folder (T2, eng1)" },
];
const merges = [
  { hash: "m3", at: D(16), codes: ["T3"], size: 10, files: [] },
  { hash: "m4", at: D(15), codes: ["T4"], size: 10, files: [] },
  { hash: "m6", at: D(17), codes: ["T6"], size: 10, files: [] },
  { hash: "m2", at: D(9), codes: ["T2"], size: 10, files: [] },
  { hash: "m1", at: "2026-11-01T00:00:00.000Z", codes: ["T1"], size: 10, files: [] },
];
const run = (at: string, code: number, over: Record<string, unknown> = {}) => ({ at, machine: "pc", kind: "suite", cmd: "pnpm exec vitest run", secs: 90, code, card: "T4", tree: "a", runSecs: 60, waitSecs: 30, ...over });
const events = [
  { kind: "repair", at: D(15), code: "T4", area: "board", fixes: "T2", line: "Fix: …" }, // T2 merged 6 h before: a breakage
  { kind: "repair", at: D(16), code: "T3", area: "harness", fixes: "T1", line: "Fix: …" }, // T1 merged 28 days before: old
  { kind: "repair", at: D(17), code: "T6", area: "harness", fixes: "old", line: "Fix: …" },
  { kind: "incident", at: D(12), area: "harness", what: "main red: suite at abc (run 1)" },
  { kind: "incident", at: D(13), area: "harness", what: "W-eng1: eng1 silent 20 min", type: "member-alarm" },
  { kind: "incident", at: D(14), area: "board", what: "ringmaster-board.service restarted once" },
  { kind: "incident", at: D(14, 30), area: "board", what: "client error: x is undefined" },
  { kind: "refused", at: D(5), role: "pm", who: "pm", rule: "promise" }, // before the window: the recording covers it
  { kind: "refused", at: D(11), role: "pm", who: "pm", rule: "board-stale" },
  { kind: "refused", at: D(11, 5), role: "pm", who: "pm", rule: "board-stale" },
  { kind: "refused", at: D(11, 10), role: "member", who: "eng1", rule: "test-on-laptop" },
  { kind: "back", at: D(11), code: "T4", why: "pictures" },
  { kind: "back", at: D(12), code: "T6", why: "conflict", notice: "rebase" },
  { kind: "back", at: D(13), code: "T3" }, // before --why: unknown
  { kind: "pr", at: D(15), action: "merged", branch: "fix/t4", number: 1, url: "u", codes: ["T4"] },
];
const agents = [
  { at: D(2), event: "slot-task", name: "eng1", branch: "feature/t2-data" },
  { at: D(11), event: "slot-task", name: "eng1", branch: "fix/t4-dot" },
  { at: D(13), event: "slot-task", name: "eng1", branch: "fix/t4-dot" }, // a resume: the first start counts
  { at: D(10, 30), event: "slot-task", name: "eng2", branch: "fix/t3-queue" },
  { at: D(12), event: "slot-exit-undone", name: "eng2", task: "x" },
];
const bell = [
  { at: D(12), kind: "answer", id: "R-tools", text: "Done" },
  { at: D(13), kind: "answer", id: "R-tools", text: "Done again" },
  { at: D(14), kind: "answer", id: "R-devrepo", text: "Done" },
  { at: D(14), kind: "answer", id: "D-x", text: "yes" },
];
const src = (over: Record<string, unknown> = {}) => ({
  releases: rel, lines, start: D(1), bellStart: D(2), bell, ledger: [], inbox: [], events, stats: {}, merges,
  pmCost: { windows: { "v0.2.0": { usd: 3, out: 1, fresh: 1, replies: 30, partial: false } } },
  runs: [run(D(5), 0, { card: "T2" }), run(D(11, 30), 1), run(D(12), 0), run(D(12, 30), 1, { card: "T9" })],
  agents, ...over,
});
const w = () => windows(rel)[1];

describe("breakages vs old fixes", () => {
  it("counts a repair as a breakage only when it fixes a card merged in the 14 days before; old, none and older apart", () => {
    const s = snapshot(w(), src());
    expect(s.v).toBe(3);
    expect(s.breakages.board).toMatchObject({ repairs: 1, breaks: 1, oldFixes: 0, incidents: 2 });
    expect(s.breakages.harness).toMatchObject({ repairs: 2, breaks: 0, oldFixes: 2, incidents: 2 });
    expect(s.breakages.harness.items).toEqual(expect.arrayContaining(["T3 fixes T1 (old)", "T6 fixes old"]));
    expect(s.breakages.board.items).toContain("T4 fixes T2");
    // per card: breakages and incidents, never an old fix
    expect(s.perCard.breakages).toBe(round2((0 + 2 + 1 + 2) / 3));
  });
  it("counts the project's own code's fixes on a third line, like the other two (T652)", () => {
    // T6 becomes a game fix that repairs T2 (merged 8 h before): a project breakage
    const ev = events.map(e => (e.code === "T6" ? { ...e, area: "project", fixes: "T2" } : e));
    const s = snapshot(w(), src({ events: ev }));
    expect(s.breakages.project).toEqual({ repairs: 1, breaks: 1, oldFixes: 0, incidents: 0, items: ["T6 fixes T2"] });
    expect(s.breakages.harness).toMatchObject({ repairs: 1, breaks: 0, oldFixes: 1 });
    expect(s.perCard.breakages).toBe(round2((0 + 2 + 1 + 2 + 1 + 0) / 3));
    expect(t376Rows(s)).toContain("breakages: harness 0, board 1, project 1; old fixes apart: harness 1, board 0, project 0");
    // with no project fixes the line is there, empty, and metrics show leaves it out
    expect(snapshot(w(), src()).breakages.project).toEqual({ repairs: 0, breaks: 0, oldFixes: 0, incidents: 0, items: [] });
  });
  it("places the fixed card by its merge, else the tag of the release that lists it; the repair by its own merge, else its time", () => {
    const s = src();
    expect(BREAK_DAYS).toBe(14);
    expect(isBreak({ code: "T4", fixes: "T2", at: D(15) }, s)).toBe(true);
    expect(isBreak({ code: "T3", fixes: "T1", at: D(16) }, s)).toBe(false);
    expect(isBreak({ code: "T6", fixes: "old", at: D(17) }, s)).toBe(false);
    expect(isBreak({ code: "T6", fixes: null, at: D(17) }, s)).toBe(false);
    expect(isBreak({ code: "T6", fixes: "T99", at: D(17) }, s)).toBe(false); // a card not found
    // no merge for T2: v0.1.0's tag (D 10) stands in
    expect(isBreak({ code: "T8", fixes: "T2", at: D(19) }, { ...s, merges: [] })).toBe(true);
    // 14 days to the minute is in; a minute past is out
    const at = (ms: number) => new Date(Date.parse(D(9)) + ms).toISOString();
    expect(isBreak({ code: "T8", fixes: "T2", at: at(14 * 86_400_000) }, s)).toBe(true);
    expect(isBreak({ code: "T8", fixes: "T2", at: at(14 * 86_400_000 + 60_000) }, s)).toBe(false);
  });
  it("compares breakages per card only between two v 2 snapshots", () => {
    const snap = (version: string, v: number, breakages: number) => ({ v, version, cards: { merged: 5 }, you: {}, perCard: { breakages } });
    expect(deltas(snap("v3", 2, 1), snap("v2", 2, 2), snap("v1", 1, 3))).toContain("breakages per card: 1 (vs v2 -1, v1 n/a)");
  });
});

describe("incidents by type", () => {
  it("splits the window's incidents by type, the old ones' read from their words", () => {
    const s = snapshot(w(), src());
    expect(s.incidents).toEqual({ "main-red": 1, "board-restart": 1, "page-error": 1, "member-alarm": 1, "pm-stuck": 0, "run-verify-failed": 0, other: 0 });
    expect(Object.keys(s.incidents)).toEqual(INCIDENT_TYPES);
    expect(incidentType({ what: "W-pm-prompt: pm stuck" })).toBe("pm-stuck");
    expect(incidentType({ what: "W-eng3: eng3 silent 20 min" })).toBe("member-alarm");
    expect(incidentType({ what: "ringmaster-board.service restarted 3 times" })).toBe("board-restart");
    expect(incidentType({ what: "something else" })).toBe("other");
    expect(incidentType({ what: "main red: x", type: "pm-stuck" })).toBe("pm-stuck");
  });
  it("is null and partial before incidents were kept", () => {
    const s = snapshot(windows(rel)[0], src({ start: "2026-11-20T00:00:00.000Z" }));
    expect(s.incidents).toBeNull();
    expect(s.partial).toContain("incidents");
  });
});

describe("refusals, send-backs, checks, card time and the on-disk numbers", () => {
  it("counts refusals by role and rule in the window", () => {
    const s = snapshot(w(), src());
    expect(s.refusals).toEqual({ pm: { total: 2, byRule: { "board-stale": 2 } }, member: { total: 1, byRule: { "test-on-laptop": 1 } } });
    expect(s.perCard.refusals).toBe(1);
    // a window that starts before the first refused event is partial
    const late = snapshot(w(), src({ events: events.filter(e => e.at !== D(5)) }));
    expect(late.refusals).toEqual({ pm: null, member: null });
    expect(late.partial).toEqual(expect.arrayContaining(["refusals.pm", "refusals.member", "perCard.refusals"]));
  });
  it("counts send-backs by why; a rebase notice is a conflict round but not a send-back for the first-pass rate", () => {
    const s = snapshot(w(), src());
    expect(s.sendBacks).toEqual({ pictures: 1, conflict: 1, unknown: 1 });
    expect(s.perCard.sendBacks).toBe(1);
    // T6's only round was the notice: still first pass
    expect(s.cards.firstPass).toBe(0.33);
  });
  it("sums the merged cards' check time, red runs and rerun-passes from heavy's times", () => {
    const s = snapshot(w(), src());
    expect(s.checks).toEqual({ runs: 2, red: 1, rerunPasses: 1, runMin: 2, waitMin: 1 });
    expect(s.perCard).toMatchObject({ checkMin: 0.67, redRuns: 0.33, rerunPasses: 0.33 });
    // before heavy's lines carried the card: partial
    const old = snapshot(w(), src({ runs: [run(D(11), 1, { card: undefined })].map(({ card, ...r }) => r) }));
    expect(old.checks).toBeNull();
    expect(old.partial).toContain("checks");
  });
  it("gives card time from the first slot-task to the merge, run items, PM replies and undone sessions", () => {
    const s = snapshot(w(), src());
    // T4: 11:00 to 15:00 = 4 h; T3: 10:30 to 16:00 = 5.5 h; T6 has no slot-task
    expect(s.cardTime).toEqual({ medianHours: 4.8, of: 2 });
    expect(s.you.runItems).toBe(2);
    expect(s.perCard.pmReplies).toBe(10);
    expect(s.sessions).toEqual({ undone: 1 });
    expect(s.perCard.undone).toBe(0.33);
    const none = snapshot(w(), src({ agents: [] }));
    expect(none.cardTime).toBeNull();
    expect(none.sessions.undone).toBeNull();
    expect(none.partial).toEqual(expect.arrayContaining(["cardTime", "sessions.undone"]));
  });
  it("leaves pr events out of every number", () => {
    const a = snapshot(w(), src()), b = snapshot(w(), src({ events: events.filter(e => e.kind !== "pr") }));
    expect(a).toEqual(b);
  });
  it("counts review rounds once per class, keeping earlier reviews unknown and other reasons separate", () => {
    const review = { kind: "back", at: D(14), code: "T4", why: "review" };
    const s = snapshot(w(), src({ events: [...events, review,
      { ...review, classes: ["brief", "brief", "evidence"] },
      { ...review, classes: ["brief"] },
      { ...review, code: "T2", classes: ["regression"] },
      { ...review, at: D(21), classes: ["regression"] },
    ] }));
    expect(s.sendBacks.review).toBe(3);
    expect(s.perCard.sendBacks).toBe(2);
    expect(s.sendBacksByClass).toEqual({ unknown: 1, evidence: 1, brief: 2 });
    expect(t376Rows(s)).toContain("review send-backs by class: unknown 1, evidence 1, brief 2");
  });
  it("shows the new rows in metrics show, and none for a v 1 snapshot", () => {
    const rows = t376Rows(snapshot(w(), src()));
    expect(rows).toContain("refusals: PM 2 (board-stale 2); members 1 (test-on-laptop 1); 1/card");
    expect(rows).toContain("send-backs: pictures 1, conflict 1, unknown 1; 1/card");
    expect(rows).toContain("checks: 2 runs, 1 red, 1 rerun-passes, 2 min running, 1 min waiting; 0.67 min/card");
    expect(rows).toContain("breakages: harness 0, board 1; old fixes apart: harness 2, board 0");
    expect(rows).toContain("incidents: main-red 1, board-restart 1, page-error 1, member-alarm 1");
    expect(t376Rows({ v: 1 })).toEqual([]);
  });
});

function round2(n: number) { return Math.round(n * 100) / 100; }
