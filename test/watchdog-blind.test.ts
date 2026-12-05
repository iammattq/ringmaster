// T440: a watchdog that can't see the machine's processes (T432) says so on the board once it has been blind 10
// minutes: W-blind, from `blindSince` in watch.json, kept across blind ticks and dropped by the first tick that sees.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, data, dir, env, read, write } from "./helpers/harness";

const tick = (sees: boolean) => {
  execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks", ...(sees ? {} : { SESSIONS_SEES: "0" }) }) });
  return read(data("watch.json"));
};
const ids = (w: { runs: { id: string }[] }) => w.runs.map(r => r.id);
/** A last tick's watch.json, blind since `mins` minutes ago. */
const blindFor = (mins: number) => {
  const since = new Date(Date.now() - mins * 60000).toISOString();
  write(data("watch.json"), { at: "x", people: {}, runs: [], slots: [], blindSince: since });
  return since;
};
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

describe("the watchdog blind on the board (T440)", () => {
  it("records when blindness began, keeps it across blind ticks, and raises nothing under 10 minutes", () => {
    write(data("team-status.json"), { people: [] });
    const first = tick(false);
    expect(Date.now() - Date.parse(first.blindSince)).toBeLessThan(60000);
    expect(ids(first)).toEqual([]);
    const second = tick(false);
    expect(second.blindSince).toBe(first.blindSince);
    blindFor(9);
    expect(ids(tick(false))).toEqual([]);
  });

  it("blind 10 minutes or more raises W-blind once, naming the start time", () => {
    write(data("team-status.json"), { people: [] });
    const since = blindFor(10);
    const w = tick(false);
    expect(w.blindSince).toBe(since);
    expect(ids(w)).toEqual(["W-blind"]);
    expect(w.runs[0]).toMatchObject({ title: `Watchdog blind since ${hhmm(since)}: members' status may be out of date`, snooze: `blind ${since}`, auto: "watchdog", commands: [] });
    // the next blind tick: still one, same title
    const again = tick(false);
    expect(ids(again)).toEqual(["W-blind"]);
    expect(again.runs[0].title).toBe(w.runs[0].title);
  });

  it("names the day too when the blindness began on an earlier one", () => {
    write(data("team-status.json"), { people: [] });
    blindFor(60 * 30);
    expect(tick(false).runs[0].title).toMatch(/^Watchdog blind since \d{4}-\d\d-\d\d \d\d:\d\d: members' status may be out of date$/);
  });

  it("a tick that sees clears W-blind and removes blindSince", () => {
    write(data("team-status.json"), { people: [] });
    blindFor(20);
    expect(ids(tick(false))).toEqual(["W-blind"]);
    const w = tick(true);
    expect(ids(w)).toEqual([]);
    expect(w).not.toHaveProperty("blindSince");
    // blind again: a fresh start, nothing raised yet
    const b = tick(false);
    expect(Date.now() - Date.parse(b.blindSince)).toBeLessThan(60000);
    expect(ids(b)).toEqual([]);
  });

  it("a Not now on W-blind holds while it stays blind, and is forgotten once it sees", async () => {
    write(data("team-status.json"), { people: [] });
    blindFor(15);
    const w = tick(false);
    const { runKey } = await import(CORE + "/queue-lib.mjs");
    write(data("watch-dismissed.json"), [runKey(w.runs[0])]);
    expect(ids(tick(false))).toEqual([]);
    expect(ids(tick(false))).toEqual([]);
    expect(read(data("watch-dismissed.json"))).toHaveLength(1);
    tick(true);
    expect(read(data("watch-dismissed.json"))).toEqual([]);
  });

  it("a Not now holds across midnight: it is keyed by the start, not the title, which gains the day", () => {
    write(data("team-status.json"), { people: [] });
    // dismissed on the evening it began (its title then had no day); now past midnight
    const since = blindFor(60 * 26);
    write(data("watch-dismissed.json"), [{ id: "W-blind", title: `blind ${since}` }]);
    expect(ids(tick(false))).toEqual([]);
    expect(read(data("watch-dismissed.json"))).toHaveLength(1);
  });
});
