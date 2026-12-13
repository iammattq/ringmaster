// T628 (from a client project's report): a park past an hour rings the PM once per park, never while its card
// waits on the designer (core/checkin.mjs, status.mjs longParks). The other four items' tests sit beside the code they
// change: heavy-limit (items 2, 3), board-waiting (items 1, 3), status-park-on (items 1, 4), harness-core-watchdog
// (items 1, 3), t628-select-text (item 5).
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { delta } from "../core/checkin.mjs";
import { CORE, config, data, env, read, repo, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const checkin = () => execFileSync("node", [CORE + "/checkin.mjs"], { env: env(), encoding: "utf8", cwd: repo });

describe("a long park rings the PM once (T628 item 4)", () => {
  it("the check-in's delta has a park's line the first time only, by its start; a new park rings again", () => {
    const snap = (parks: Record<string, string>) => ({ heads: {}, inbox: {}, people: {}, answers: {}, runs: {}, pc: { last: [] }, parks });
    const line = "alarm: eng1 parked 61m: waiting on the PC: …";
    expect(delta(snap({}), snap({ "eng1 2026-12-01T10:00:00.000Z": line }))).toEqual([line]);
    expect(delta(snap({ "eng1 2026-12-01T10:00:00.000Z": line }), snap({ "eng1 2026-12-01T10:00:00.000Z": line.replace("61m", "90m") }))).toEqual([]);
    expect(delta(snap({ "eng1 2026-12-01T10:00:00.000Z": line }), snap({ "eng1 2026-12-01T12:00:00.000Z": line }))).toEqual([line]);
  });

  it("starts an undated park once without refreshing the board", () => {
    config();
    const file = data("team-status.json"), updated = ago(90);
    write(file, { updated, people: [{ who: "eng1", now: "T50: drawer", park: "held" }], done: [] });
    const start = Date.now();
    checkin();
    const board = read(file);
    expect(board.updated).toBe(updated);
    expect(Date.parse(board.people[0].parkSince)).toBeGreaterThanOrEqual(start);
    const before = statSync(file);
    checkin();
    expect(statSync(file).ino).toBe(before.ino);
    expect(read(file)).toEqual(board);
    board.people[0].parkSince = ago(70);
    write(file, board);
    expect(checkin()).toContain("eng1 parked 70m");
  });

  it("the check-in rings for a park over an hour old, once; not for one under the hour or one whose card is on the designer's board", () => {
    config();
    const people = [
      { who: "eng1", now: "T50: the drawer", park: "waiting on the PC", parkSince: ago(70) },
      { who: "eng2", now: "T51: the menu", park: "held", parkSince: ago(30) },
      { who: "eng3", now: "T52: the dock", park: "waiting on your pick", parkSince: ago(90) },
      { who: "eng4", now: "T53: the tray", park: "waiting on your pick, D-foo", parkSince: ago(90) },
    ];
    write(data("decisions.json"), { decide: [{ id: "D-T52", title: "Which dock?" }, { id: "D-foo", title: "Which colour?" }], look: [], run: [] });
    // the first check-in only saves its snapshot: one before the parks
    write(data("team-status.json"), { updated: new Date().toISOString(), people: people.map(({ park, parkSince, ...p }) => p), done: [] });
    expect(checkin()).toContain("first check-in");
    write(data("team-status.json"), { updated: new Date().toISOString(), people, done: [] });
    const first = checkin();
    expect(first).toMatch(/alarm: eng1 parked 70m: waiting on the PC: is it still waiting on that\? Unpark it \(ringmaster status --park eng1 ""\) or give it its next step/);
    expect(first).not.toContain("eng2 parked");
    expect(first).not.toContain("eng3 parked");
    expect(first).not.toContain("eng4 parked");
    expect(checkin()).not.toContain("eng1 parked");
  });
});
