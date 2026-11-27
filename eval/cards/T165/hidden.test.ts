// The eval's hidden test for T165 (core/eval): "a worker that starts gets its card on the board". Rewritten from the
// merge's test (test/status-pool-row.test.ts) to the behaviour the card asks for, through `ringmaster status` only: the
// original called setNow/setPark with an argument the fix added, and pinned the row's place and its tree, which the card
// doesn't ask for. staleRows is the base's own (same signature there), so a correct fix with other names passes.
// T244 (D-T183fix): the merge's corner case "clearing a missing member's now adds no row" is left out: the card never
// asks for it, and v0.17.0's replay failed on it alone.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, repo: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const boardFile = () => repo + "/docs/team-status.json";
const people = (): { who: string; now?: string; park?: string }[] => JSON.parse(fs.readFileSync(boardFile(), "utf8")).people;
const status = (...a: string[]) => spawnSync("node", [CORE + "/status.mjs", ...a], { env: env(), encoding: "utf8" });
const pool = (n: number) => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: n });
const four = () => ({ updated: "x", people: [{ who: "PM" }, { who: "eng1 (interface)", now: "T1: a", since: "s" }, { who: "eng2" }, { who: "eng3" }, { who: "eng4" }, { who: "fable (research)" }], done: [] });
const eng5 = () => people().filter(p => p.who.split(" ")[0] === "eng5");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-t165-"));
  repo = dir + "/proj";
  pool(5);
  put(boardFile(), four());
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("status sets the now of a pool member with no row (eng5, pool 5): its row appears, the others stay", () => {
  const r = status(JSON.stringify({ eng5: "T37: x" }));
  expect(r.status).toBe(0);
  expect(eng5()).toHaveLength(1);
  expect(eng5()[0].now).toBe("T37: x");
  const others = people().filter(p => p.who.split(" ")[0] !== "eng5").map(p => p.who);
  expect(others).toEqual(four().people.map(p => p.who));
});

it("a second now for eng5 updates its one row", () => {
  expect(status(JSON.stringify({ eng5: "T37: x" })).status).toBe(0);
  expect(status(JSON.stringify({ eng5: "T38: y" })).status).toBe(0);
  expect(eng5()).toHaveLength(1);
  expect(eng5()[0].now).toBe("T38: y");
});

it("refuses a pool name past the pool's size, and names that aren't pool members, writing nothing", () => {
  pool(4);
  for (const k of ["eng5", "nobody", "lev"]) {
    const r = status(JSON.stringify({ [k]: "T37: x" }));
    expect(r.status).not.toBe(0);
    expect(people()).toHaveLength(6);
  }
});

it("--park adds a missing in-range member's row, parked", () => {
  const r = status("--park", "eng5", "waiting on T36");
  expect(r.status).toBe(0);
  expect(eng5()).toHaveLength(1);
  expect(eng5()[0].park).toBe("waiting on T36");
});

it("sync's stale-row sweep keeps the added row while it has a now", async () => {
  expect(status(JSON.stringify({ eng5: "T37: x" })).status).toBe(0);
  const { staleRows } = await import("../core/pool.mjs");
  const r = staleRows({ size: 5, board: { people: people() }, live: [] });
  expect(r.drop.map((x: { name: string }) => x.name)).not.toContain("eng5");
});
