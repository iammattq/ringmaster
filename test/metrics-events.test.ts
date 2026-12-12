// T179: the metrics events log, core/metrics-events.mjs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { append, areaWrong, boardHandovers, countHandover, eventsFile, freeMinutes, hasRepair, incident, repairEvent, sourceData, takeArea, watchIncidents } from "../core/metrics-events.mjs";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-metrics-")); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });
const lines = () => fs.readFileSync(eventsFile(dir), "utf8").trim().split("\n").map(l => JSON.parse(l));

describe("metrics events", () => {
  it("appends one line per event with at, making the folder", () => {
    expect(append(dir, { kind: "back", code: "T1", member: "eng1", branch: "feature/t1-x" })).toBe(true);
    expect(append(dir, { kind: "back", code: "T2", member: "eng2", branch: "feature/t2-y" })).toBe(true);
    const [a, b] = lines();
    expect(a).toMatchObject({ kind: "back", code: "T1", member: "eng1", branch: "feature/t1-x" });
    expect(Date.parse(a.at)).toBeGreaterThan(Date.now() - 60_000);
    expect(b.code).toBe("T2");
    expect(eventsFile(dir)).toBe(`${dir}/metrics/events.jsonl`);
  });

  it("never throws into its caller: a failed write prints one line", () => {
    fs.writeFileSync(`${dir}/metrics`, "a file where the folder goes");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(append(dir, { kind: "back" })).toBe(false);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toMatch(/^metrics: event not logged/);
  });

  it("builds an event given as a function inside the guard: one that throws is one line, not a throw", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(append(dir, () => ({ kind: "answered", id: "D1" }))).toBe(true);
    expect(append(dir, () => { throw new Error("bad item"); })).toBe(false);
    expect(lines()).toEqual([expect.objectContaining({ kind: "answered", id: "D1" })]);
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toBe("metrics: event not logged (bad item)");
  });
});

// T180: breakages
describe("takeArea and areaWrong", () => {
  it("takes --area and --fixes out, anywhere in the args", () => {
    expect(takeArea(["Fix: x (T1)", "--area", "board", "--fixes", "T156"])).toEqual({ area: "board", fixes: "T156", rest: ["Fix: x (T1)"] });
    expect(takeArea(["--fixes", "old", "w"])).toEqual({ fixes: "old", rest: ["w"] });
    expect(takeArea(["w"])).toEqual({ rest: ["w"] });
  });
  it("refuses a missing or wrong value, or a flag twice", () => {
    expect(() => takeArea(["--area"])).toThrow("--area needs harness or board");
    expect(() => takeArea(["--area", "--fix"])).toThrow("--area needs harness or board");
    expect(() => takeArea(["--area", "phone"])).toThrow('--area is harness or board, not "phone"');
    expect(() => takeArea(["--fixes", "a fix"])).toThrow("--fixes is the code");
    expect(() => takeArea(["--area", "board", "--area", "harness"])).toThrow("one --area only");
  });
  it("a fix needs an area; the rest take neither", () => {
    expect(areaWrong("fix", {})).toMatch(/^a fix needs its area/);
    expect(areaWrong("fix", { area: "harness" })).toBe("");
    expect(areaWrong("feature", {})).toBe("");
    expect(areaWrong("breaking", { fixes: "T1" })).toBe("--fixes is for a fix, and this line is a breaking");
    expect(repairEvent("Fix: x (T2)", undefined, { area: "board" })).toEqual({ kind: "repair", code: null, area: "board", fixes: null, line: "Fix: x (T2)" });
    expect(repairEvent("Fix: the PM's rules (D-pmdoc)", undefined, { area: "harness", fixes: "T197" }).code).toBe("D-pmdoc");
    expect(repairEvent("Fix: x (T2, D-y)", "T2", { area: "board" }).code).toBe("T2");
  });
});

describe("incidents", () => {
  it("appends {kind: incident, area, what}", () => {
    expect(incident(dir, "board", "client error")).toBe(true);
    expect(lines()[0]).toMatchObject({ kind: "incident", area: "board", what: "client error" });
  });

  it("sourceData is the machine's Ringmaster checkout's data folder, or empty", () => {
    expect(sourceData({}, () => ({ data: "x" }))).toBe("");
    expect(sourceData({ source: "/r" }, (p: string) => ({ data: p + "/.ringmaster" }))).toBe("/r/.ringmaster");
  });

  it("hasRepair: a repair event for the code, not another kind or code; no log is none", () => {
    expect(hasRepair(dir, "T6")).toBe(false);
    append(dir, { kind: "back", code: "T6" });
    append(dir, repairEvent("Fix: x (T7)", "T7", { area: "board" }));
    expect(hasRepair(dir, "T6")).toBe(false);
    append(dir, repairEvent("Fix: y (T6)", "T6", { area: "harness" }));
    expect(hasRepair(dir, "T6")).toBe(true);
  });

  it("watchIncidents: an alarm once per raise, the first tick only a seed; restarts by their rise, a lower count a new baseline", () => {
    const a = { id: "W-eng1", title: "eng1 silent 20 min" }, p = { id: "W-pm-prompt", title: "pm stuck" };
    let r = watchIncidents({ raised: [] }, [a], null);
    expect(r.incidents).toEqual([{ area: "harness", what: "W-eng1: eng1 silent 20 min", type: "member-alarm" }]);
    r = watchIncidents(r.keep, [a, p], null);
    expect(r.incidents.map(i => i.what)).toEqual(["W-pm-prompt: pm stuck"]);
    r = watchIncidents(r.keep, [p], null);
    expect(r.incidents).toEqual([]);
    expect(watchIncidents(r.keep, [a, p], null).incidents.map(i => i.what)).toEqual(["W-eng1: eng1 silent 20 min"]);
    // the first tick (no file yet, as after a deploy) seeds what's up without logging it; a later raise logs
    r = watchIncidents({}, [a, p], null);
    expect(r).toEqual({ incidents: [], keep: { raised: ["W-eng1", "W-pm-prompt"], restarts: null } });
    expect(watchIncidents(r.keep, [a, p], null).incidents).toEqual([]);
    expect(watchIncidents(watchIncidents(r.keep, [p], null).keep, [a, p], null).incidents.map(i => i.what)).toEqual(["W-eng1: eng1 silent 20 min"]);
    // restarts: the first reading is the baseline
    r = watchIncidents({}, [], 5);
    expect(r).toEqual({ incidents: [], keep: { raised: [], restarts: 5 } });
    r = watchIncidents(r.keep, [], 7);
    expect(r.incidents).toEqual([{ area: "board", what: "ringmaster-board.service restarted 2 times (NRestarts 5 → 7)", type: "board-restart" }]);
    // not read this tick: the count kept
    expect(watchIncidents(r.keep, [], null).keep.restarts).toBe(7);
    expect(watchIncidents(r.keep, [], 0)).toEqual({ incidents: [], keep: { raised: [], restarts: 0 } });
  });

  it("watchIncidents: a restart that was the board's handover to a new version isn't an incident (T202)", () => {
    // the first reading seeds both counts
    let r = watchIncidents({}, [], 144, 3);
    expect(r).toEqual({ incidents: [], keep: { raised: [], restarts: 144, handovers: 3 } });
    // two handovers, two restarts: nothing logged
    r = watchIncidents(r.keep, [], 146, 5);
    expect(r).toEqual({ incidents: [], keep: { raised: [], restarts: 146, handovers: 5 } });
    // a handover counted before its restart shows waits for the next tick
    r = watchIncidents(r.keep, [], 146, 6);
    expect(r).toEqual({ incidents: [], keep: { raised: [], restarts: 146, handovers: 5 } });
    r = watchIncidents(r.keep, [], 147, 6);
    expect(r.incidents).toEqual([]);
    // a crash among handovers is logged alone
    r = watchIncidents(r.keep, [], 149, 7);
    expect(r.incidents).toEqual([{ area: "board", what: "ringmaster-board.service restarted once (NRestarts 147 → 149, less 1 handover to a new version)", type: "board-restart" }]);
    expect(r.keep.handovers).toBe(7);
    // a reboot: a new baseline for both
    expect(watchIncidents(r.keep, [], 0, 7)).toEqual({ incidents: [], keep: { raised: [], restarts: 0, handovers: 7 } });
  });

  it("countHandover counts in the machine's state folder; boardHandovers reads 0 with none", () => {
    const was = process.env.RINGMASTER_STATE_ROOT;
    process.env.RINGMASTER_STATE_ROOT = dir + "/sr";
    try {
      expect(boardHandovers()).toBe(0);
      countHandover(); countHandover();
      expect(boardHandovers()).toBe(2);
    } finally { if (was === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = was; }
  });

});

describe("freeMinutes (T603)", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 12, 10, min)).toISOString();
  const ms = (min: number) => Date.UTC(2026, 11, 12, 10, min);
  it("counts each 'free' spell to the card's next state, its start, or the end of the window", () => {
    const events = [
      { at: at(0), kind: "queue-state", code: "T1", state: "free" },
      { at: at(10), kind: "queue-state", code: "T1", state: "startable" },
      { at: at(20), kind: "queue-state", code: "T1", state: "free" },
      { at: at(25), kind: "started", code: "T1" },
      { at: at(30), kind: "queue-state", code: "T2", state: "free" },
      { at: at(5), kind: "queue-state", code: "T3", state: "blocked" },
      { at: at(40), kind: "queue-state", code: "T4", state: "free" },
      { at: at(45), kind: "queue-state", code: "T4", state: "gone" },
      { at: at(1), kind: "refused", rule: "x" },
    ];
    expect(freeMinutes(events, { until: ms(50) })).toEqual({ total: 15 + 20 + 5, cards: { T1: 15, T2: 20, T4: 5 } });
  });
  it("counts only inside the window", () => {
    const events = [{ at: at(0), kind: "queue-state", code: "T1", state: "free" }, { at: at(30), kind: "started", code: "T1" }];
    expect(freeMinutes(events, { from: ms(10), until: ms(20) })).toEqual({ total: 10, cards: { T1: 10 } });
    expect(freeMinutes([], { until: ms(20) })).toEqual({ total: 0, cards: {} });
  });
});
