// T187: `ringmaster status --park <name> "<why>" --on <project>` parks a member waiting on another project (levain):
// kept as the park's `parkOn`, dropped by an unpark, a park without --on, or a new or cleared now.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parkArgs, setNow, setPark } from "../core/status.mjs";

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
