// T376 (D-T375b, T375's rows 4 and 5): what happened to each alarm (alarmEnds: one alarm-end event as it goes, not-now,
// cleared or acted), and the snapshot's status questions per merged card and waved-off share per alarm type.
import { describe, expect, it } from "vitest";
import { alarmEnds, alarmType } from "../core/metrics-events.mjs";
import { snapshot, t376Rows, windows } from "../core/metrics.mjs";

const T = (m: number) => new Date(Date.UTC(2026, 10, 30, 10, m)).toISOString();
const up = (...ids: string[]) => ids.map(id => ({ id, type: alarmType(id, id === "W-eng1") }));

describe("alarmType", () => {
  it("names a member's alarm `member`, the rest by id", () => {
    expect(alarmType("W-eng1", true)).toBe("member");
    expect(alarmType("W-pm-prompt")).toBe("pm-prompt");
    expect(alarmType("W-release")).toBe("release");
    expect(alarmType("W-slot-4211")).toBe("slot");
  });
});

describe("alarmEnds", () => {
  it("the first reading only seeds: an alarm already up has no start and ends with no event", () => {
    const a = alarmEnds({}, up("W-eng1"), [], T(0));
    expect(a.ends).toEqual([]);
    expect(a.keep).toEqual({ open: { "W-eng1": { since: null, type: "member" } } });
    expect(alarmEnds(a.keep, [], [], T(1)).ends).toEqual([]);
  });
  it("an alarm raised later keeps its start; gone with nothing on it, it cleared", () => {
    const a = alarmEnds({ open: {} }, up("W-eng1"), [], T(0));
    expect(a.keep.open["W-eng1"]).toEqual({ since: T(0), type: "member" });
    const b = alarmEnds(a.keep, up("W-eng1"), [], T(1));
    expect(b.ends).toEqual([]);
    expect(b.keep).toEqual(a.keep);
    expect(alarmEnds(b.keep, [], [], T(5)).ends).toEqual([{ id: "W-eng1", type: "member", outcome: "cleared", since: T(0) }]);
  });
  it("a dismiss while it was up: not-now; one before it was raised doesn't count", () => {
    const keep = { open: { "W-eng1": { since: T(2), type: "member" } } };
    expect(alarmEnds(keep, [], [{ at: T(3), kind: "dismiss", id: "W-eng1" }], T(9)).ends[0].outcome).toBe("not-now");
    expect(alarmEnds(keep, [], [{ at: T(1), kind: "dismiss", id: "W-eng1" }], T(9)).ends[0].outcome).toBe("cleared");
  });
  it("an action on it (or a release cut, for the release warning) is acted, even after a Not now", () => {
    const keep = { open: { "W-release": { since: T(0), type: "release" }, "W-pm-prompt": { since: T(0), type: "pm-prompt" } } };
    const bell = [{ at: T(1), kind: "dismiss", id: "W-release" }, { at: T(2), kind: "release-go", version: "v0.3.0" }, { at: T(3), kind: "release-prep", id: "W-pm-prompt" }];
    const { ends } = alarmEnds(keep, [], bell, T(9));
    expect(ends.map(e => [e.id, e.outcome])).toEqual([["W-release", "acted"], ["W-pm-prompt", "acted"]]);
  });
  it("reads the bell only when an alarm ended", () => {
    let reads = 0;
    const bell = () => { reads++; return []; };
    alarmEnds({ open: { "W-eng1": { since: T(0), type: "member" } } }, up("W-eng1"), bell, T(1));
    expect(reads).toBe(0);
    alarmEnds({ open: { "W-eng1": { since: T(0), type: "member" } } }, [], bell, T(1));
    expect(reads).toBe(1);
  });
});

describe("the snapshot's status questions and alarms", () => {
  const D = (h: number) => new Date(Date.UTC(2026, 10, 29, h)).toISOString();
  const rel = [{ version: "v0.1.0", status: "tagged", at: D(10), items: [] }, { version: "v0.2.0", status: "tagged", at: D(20), items: ["T3", "T4"] }];
  const base = {
    releases: rel, lines: [{ text: "Fix: a (T3, eng1)" }, { text: "Fix: b (T4, eng1)" }], start: D(1), bellStart: D(2), bell: [], ledger: [], inbox: [], stats: {},
    merges: [{ hash: "m3", at: D(15), codes: ["T3"], size: 1, files: [] }, { hash: "m4", at: D(16), codes: ["T4"], size: 1, files: [] }], runs: [], agents: [],
  };
  const events = [
    { kind: "question", at: D(5), id: "Q1", status: true }, // before the window: the recording covers it
    { kind: "question", at: D(11), id: "Q2", status: true },
    { kind: "question", at: D(12), id: "Q3", status: false },
    { kind: "question", at: D(13), id: "Q4", status: true },
    { kind: "alarm-end", at: D(6), type: "member", outcome: "cleared" },
    { kind: "alarm-end", at: D(11), type: "member", outcome: "not-now" },
    { kind: "alarm-end", at: D(12), type: "member", outcome: "cleared" },
    { kind: "alarm-end", at: D(13), type: "member", outcome: "not-now" },
    { kind: "alarm-end", at: D(14), type: "member", outcome: "acted" },
    { kind: "alarm-end", at: D(15), type: "release", outcome: "not-now" },
  ];
  const w = windows(rel)[1];
  it("counts the window's tagged and status questions, and status questions per merged card", () => {
    const s = snapshot(w, { ...base, events });
    expect(s.questions).toEqual({ tagged: 3, status: 2 });
    expect(s.perCard.statusQuestions).toBe(1);
  });
  it("gives each alarm type's outcomes and its waved-off share", () => {
    const s = snapshot(w, { ...base, events });
    expect(s.alarms).toEqual({
      member: { ended: 4, notNow: 2, cleared: 1, acted: 1, wavedOff: 0.5 },
      release: { ended: 1, notNow: 1, cleared: 0, acted: 0, wavedOff: 1 },
    });
    const rows = t376Rows(s);
    expect(rows).toContain("status questions: 2 of 3; 1/card");
    expect(rows).toContain("alarms waved off: member 50% of 4, release 100% of 1");
  });
  it("is partial for a window before either recording began", () => {
    const late = events.map(e => ({ ...e, at: D(21) }));
    const s = snapshot(w, { ...base, events: late });
    expect(s.questions).toBeNull();
    expect(s.alarms).toBeNull();
    expect(s.partial).toEqual(expect.arrayContaining(["questions", "alarms", "perCard.statusQuestions"]));
    expect(t376Rows(s)).toEqual(expect.arrayContaining(["status questions: n/a; n/a/card", "alarms waved off: n/a"]));
  });
});
