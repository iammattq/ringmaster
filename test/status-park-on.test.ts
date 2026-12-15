// T187: `ringmaster status --park <name> "<why>" --on <project>` parks a member waiting on another project (levain):
// kept as the park's `parkOn`, dropped by an unpark, a park without --on, or a new or cleared now.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { longParks, PARK_LONG_MIN, parkArgs, parkGone, setNow, setPark } from "../core/status.mjs";

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, repo: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const boardFile = () => repo + "/docs/team-status.json";
const board = () => JSON.parse(fs.readFileSync(boardFile(), "utf8"));
const status = (...a: string[]) => spawnSync("node", [CORE + "/status.mjs", ...a], { env: env(), encoding: "utf8" });
const eng3 = () => board().people.find((p: any) => p.who === "eng3");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "park-on-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 4 });
  put(boardFile(), { updated: "x", people: [{ who: "PM" }, { who: "eng3", tree: "/t/eng3", now: "T50: the drawer", since: "s" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("--park … --on <project>", () => {
  it("reads --on from anywhere after the name; the rest is the why", () => {
    expect(parkArgs(["eng3", "needs", "the", "Drawer", "--on", "levain"])).toEqual({ who: "eng3", why: "needs the Drawer", on: "levain" });
    expect(parkArgs(["eng3", "--on", "levain", "needs the Drawer"])).toEqual({ who: "eng3", why: "needs the Drawer", on: "levain" });
    expect(parkArgs(["eng3", "held"])).toEqual({ who: "eng3", why: "held", on: "" });
    expect(parkArgs(["eng3", "x", "--on"])).toEqual({ error: "--on needs a project" });
    expect(parkArgs(["eng3", "x", "--on", "--y"])).toEqual({ error: "--on needs a project" });
  });
  it("setPark keeps the project beside the why; a park without one, or an unpark, drops it", () => {
    const b = { people: [{ who: "eng3", now: "T50: x" }] } as any;
    expect(setPark(b, "eng3", "needs the Drawer", undefined, "levain")).toBe(true);
    expect(b.people[0]).toMatchObject({ park: "needs the Drawer", parkOn: "levain" });
    setPark(b, "eng3", "held");
    expect(b.people[0].parkOn).toBeUndefined();
    setPark(b, "eng3", "x", undefined, "levain");
    setPark(b, "eng3", "");
    expect(b.people[0].park).toBeUndefined();
    expect(b.people[0].parkOn).toBeUndefined();
  });
  it("a new now unparks it, the project too", () => {
    const b = { people: [{ who: "eng3", now: "T50: x", park: "p", parkOn: "levain" }] } as any;
    setNow(b, "eng3", "T51: y", "t");
    expect(b.people[0].park).toBeUndefined();
    expect(b.people[0].parkOn).toBeUndefined();
  });
  it("the CLI writes it to the board and says so; unparking clears it", () => {
    const r = status("--park", "eng3", "needs levain's Drawer (L-T80)", "--on", "levain");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("eng3 parked on levain: needs levain's Drawer (L-T80)");
    expect(eng3()).toMatchObject({ park: "needs levain's Drawer (L-T80)", parkOn: "levain" });
    expect(status("--park", "eng3", "").status).toBe(0);
    expect(eng3().park).toBeUndefined();
    expect(eng3().parkOn).toBeUndefined();
  });
  it("refuses --on with no project, or with no why", () => {
    const r = status("--park", "eng3", "x", "--on");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--on needs a project");
    const s = status("--park", "eng3", "--on", "levain");
    expect(s.status).toBe(2);
    expect(s.stderr).toContain("--on needs a why");
    expect(eng3().park).toBeUndefined();
  });
});

describe("a park's start and its items (T628)", () => {
  it("a park records when it began; the same why keeps it, a new why, a new now or an unpark resets it", () => {
    const b = { people: [{ who: "eng3", now: "T50: x" }] } as any;
    setPark(b, "eng3", "waiting on Q12", undefined, "", "2026-12-01T10:00:00.000Z");
    expect(b.people[0].parkSince).toBe("2026-12-01T10:00:00.000Z");
    setPark(b, "eng3", "waiting on Q12", undefined, "", "2026-12-01T11:00:00.000Z");
    expect(b.people[0].parkSince).toBe("2026-12-01T10:00:00.000Z");
    setPark(b, "eng3", "held for T51", undefined, "", "2026-12-01T12:00:00.000Z");
    expect(b.people[0].parkSince).toBe("2026-12-01T12:00:00.000Z");
    setPark(b, "eng3", "");
    expect(b.people[0].parkSince).toBeUndefined();
    setPark(b, "eng3", "p");
    setNow(b, "eng3", "T51: y", "t");
    expect(b.people[0].parkSince).toBeUndefined();
  });
  it("the CLI stamps it", () => {
    expect(status("--park", "eng3", "waiting on Q12").status).toBe(0);
    expect(Date.parse(eng3().parkSince)).toBeGreaterThan(Date.now() - 60_000);
  });
  it("parkGone: the words that were items (answered or withdrawn) and aren't on the queue now", () => {
    const cleared = ["Q12", "D-T112drawer", "L-T50"];
    expect(parkGone("waiting on your pick (Q12)", new Set(), cleared)).toEqual(["Q12"]);
    expect(parkGone("waiting on D-T112drawer, then L-T50.", new Set(), cleared)).toEqual(["D-T112drawer", "L-T50"]);
    // one named item still up: it still waits on that one, so not stale
    expect(parkGone("waiting on D-T112drawer, then L-T50.", new Set(["L-T50"]), cleared)).toEqual([]);
    // a card code, an item still up, or no ids at all: none
    expect(parkGone("held until T50 merges", new Set(), cleared)).toEqual([]);
    expect(parkGone("waiting on Q12", new Set(["Q12"]), cleared)).toEqual([]);
    expect(parkGone("waiting on your pick", new Set(), cleared)).toEqual([]);
    expect(parkGone("waiting on Q12", new Set(), null)).toEqual([]);
  });
  it("longParks: one line per park past PARK_LONG_MIN, keyed by its start; not a park with no start or whose card waits on the designer", () => {
    expect(PARK_LONG_MIN).toBe(60);
    const now = Date.parse("2026-12-01T12:00:00.000Z");
    const b = { people: [
      { who: "eng1", now: "T50: x", park: "waiting on the PC", parkSince: "2026-12-01T10:47:00.000Z" },
      { who: "eng2", now: "T51: y", park: "held", parkSince: "2026-12-01T11:30:00.000Z" },
      { who: "eng3", now: "T52: z", park: "old park" },
      { who: "eng4", now: "x", park: "waiting on your pick", parkSince: "2026-12-01T09:00:00.000Z" },
    ] };
    const out = longParks(b, { now, designer: (codes: string[]) => codes.includes("T53"), branchOf: (w: string) => (w === "eng4" ? "feature/t53-a" : ""), branchCodes: (br: string) => (br ? ["T53"] : []) });
    expect(out).toEqual({ "eng1 2026-12-01T10:47:00.000Z": 'alarm: eng1 parked 73m: waiting on the PC: is it still waiting on that? Unpark it (ringmaster status --park eng1 "") or give it its next step' });
    expect(longParks(b, { now, landing: new Set(["T50", "T53"]), branchOf: (w: string) => w === "eng4" ? "feature/t53-a" : "",
      branchCodes: (br: string) => br ? ["T53"] : [] })).toEqual({});
    // eng4's card on the designer's board no more: it rings
    expect(Object.keys(longParks(b, { now }))).toEqual(["eng1 2026-12-01T10:47:00.000Z", "eng4 2026-12-01T09:00:00.000Z"]);
    // a park naming an open designer item that doesn't name the card: no ring while it's open, a ring once it's gone
    const named = { people: [{ who: "eng5", now: "T60: w", park: "waiting on your pick, D-foo.", parkSince: "2026-12-01T09:00:00.000Z" }] };
    expect(longParks(named, { now, open: new Set(["D-foo"]) })).toEqual({});
    expect(Object.keys(longParks(named, { now, open: new Set(["D-bar"]) }))).toEqual(["eng5 2026-12-01T09:00:00.000Z"]);
  });
});
