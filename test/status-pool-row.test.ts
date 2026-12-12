// A pool member with no people row gets one when its now is set (T165): `ringmaster status` and `--park` add the row
// for eng<n> with n within the pool's size; out-of-range and role names still refuse. sync's staleRows keeps the row.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setNow, setPark } from "../core/status.mjs";
import { staleRows } from "../core/pool.mjs";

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
const four = () => ({ updated: "x", people: [{ who: "PM" }, { who: "eng1 (interface)", tree: "/t/eng1", now: "T1: a", since: "s" }, { who: "eng2" }, { who: "eng3" }, { who: "eng4" }, { who: "fable (research)" }], done: [] });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "status-row-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 5 });
  put(boardFile(), four());
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("setNow on a pool member with no row", () => {
  it("adds eng5's row after eng4 (pool 5) and sets its now", () => {
    const b = four();
    expect(setNow(b, "eng5", "T37: x", "t", { size: 5, team: "/team" })).toBe(true);
    expect(b.people.map(p => p.who)).toEqual(["PM", "eng1 (interface)", "eng2", "eng3", "eng4", "eng5", "fable (research)"]);
    expect(b.people[5]).toEqual({ who: "eng5", tree: "/team/eng5", now: "T37: x", since: "t" });
  });

  it("puts a missing middle member in pool order", () => {
    const b = { people: [{ who: "PM" }, { who: "eng1" }, { who: "eng3" }, { who: "lev" }] };
    expect(setNow(b, "eng2", "T2: y", "t", { size: 4, team: "/team" })).toBe(true);
    expect(b.people.map(p => p.who)).toEqual(["PM", "eng1", "eng2", "eng3", "lev"]);
    const c = { people: [{ who: "PM" }, { who: "eng2" }] };
    expect(setNow(c, "eng1", "T1: z", "t", { size: 4, team: "/team" })).toBe(true);
    expect(c.people.map(p => p.who)).toEqual(["PM", "eng1", "eng2"]);
  });

  it("refuses eng5 when the pool is 4, and role names and unknown names at any size", () => {
    for (const k of ["eng5", "fable2", "harness", "lev", "bob", "eng0", "ENG5x"]) {
      const b = four();
      expect(setNow(b, k, "T: x", "t", { size: 4, team: "/team" })).toBe(false);
      expect(b.people).toHaveLength(6);
    }
    expect(setNow(four(), "lev", "T: x", "t", { size: 10, team: "/team" })).toBe(false);
  });

  it("clearing a missing member's now adds no row", () => {
    const b = four();
    expect(setNow(b, "eng5", null, "t", { size: 5, team: "/team" })).toBe(false);
    expect(b.people).toHaveLength(6);
  });

  it("--park on a missing in-range member adds its row and parks it", () => {
    const b = four();
    expect(setPark(b, "eng5", "waiting on T36", { size: 5, team: "/team" })).toBe(true);
    expect(b.people[5]).toEqual({ who: "eng5", tree: "/team/eng5", park: "waiting on T36", parkSince: expect.any(String) });
    expect(setPark(four(), "eng5", "w", { size: 4, team: "/team" })).toBe(false);
  });

  it("staleRows keeps the added row while it has a now", () => {
    const b = four();
    setNow(b, "eng5", "T37: x", "t", { size: 5, team: "/team" });
    const r = staleRows({ size: 5, board: b, live: [] });
    expect(r.drop).toEqual([]);
    expect(r.keep.find(x => x.name === "eng5")).toBeTruthy();
  });
});

describe("ringmaster status", () => {
  it("adds eng5's row from the config's pool (5) and sets its now", () => {
    const r = status(JSON.stringify({ eng5: "T37: x" }));
    expect(r.status).toBe(0);
    const p = board().people;
    expect(p.map((x: { who: string }) => x.who)).toEqual(["PM", "eng1 (interface)", "eng2", "eng3", "eng4", "eng5", "fable (research)"]);
    // written relative to the project (T311): no home path in the data folder
    expect(p[5]).toMatchObject({ who: "eng5", tree: "../proj-team/eng5", now: "T37: x" });
  });

  it("still refuses eng5 with pool 4, and an unknown name, writing nothing", () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 4 });
    for (const k of ["eng5", "nobody"]) {
      const r = status(JSON.stringify({ [k]: "T37: x" }));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("NO UNIQUE MATCH for " + k);
      expect(board().people).toHaveLength(6);
    }
  });

  it("--park adds a missing in-range member's row", () => {
    const r = status("--park", "eng5", "waiting");
    expect(r.status).toBe(0);
    expect(board().people[5]).toMatchObject({ who: "eng5", park: "waiting" });
  });
});
