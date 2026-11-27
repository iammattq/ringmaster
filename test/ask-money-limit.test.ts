// T245 (PM review v0.17.0, finding 1): D-T183run's rec said "at most $75", the safety limit, read as the price.
// `ringmaster ask` refuses a "$" figure next to "at most", "limit", "cap" or "stopped" unless the text also gives
// an expected figure ("about $N", "expected $N"); nothing is queued and the refusal says why in one line.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(item)], { env: env(), encoding: "utf8", cwd: repo });
const queued = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).decide.map((d: { id: string }) => d.id);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t245-ask-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const D = (extra: Record<string, unknown> = {}) => ({ id: "D9", title: "Run the test?", q: "Re-run three past cards.", rec: "A: run it", options: ["A", "B"], newBecause: "new", ...extra });

describe("ask refuses a money limit that stands alone", () => {
  const alone: [string, string][] = [
    ["rec", "A: run it, at most $75"],
    ["q", "It stops at a $5 limit per card."],
    ["options", "B: run it with a cap of $20"],
    ["title", "Run it ($10 cap)?"],
    ["rec", "T164 stopped at its $5.50 limit"],
  ];
  for (const [field, value] of alone) {
    it(`${field}: ${value}`, () => {
      const r = ask(D({ [field]: field === "options" ? ["A", value] : value }));
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/a limit, with no expected cost/);
      expect(r.stderr.trim().split("\n")).toHaveLength(1);
      expect(queued()).toEqual([]);
    });
  }

  const ok: [string, string][] = [
    ["rec", "A: run it, about $10 (from T183's run), at most $75 as a limit"],
    ["rec", "A: expected $12, stopped at $75"],
    ["q", "Expected cost: $9; the cap is $30."],
    ["rec", "A: run it; it cost $10.26 last time"],
    ["rec", "A: limit the run to three cards"],
    ["rec", "A: run it, $10 expected, at most $75 as a limit"],
    ["rec", "A: run it, $10 (estimated), capped at $75"],
  ];
  for (const [field, value] of ok) {
    it(`passes: ${value}`, () => {
      const r = ask(D({ [field]: value }));
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expect(queued()).toEqual(["D9"]);
    });
  }

  it("checks each part on its own: an expected figure in the rec doesn't cover a bare limit in an option (review 1)", () => {
    const r = ask(D({ rec: "A: run it, about $10", options: ["A: run it", "B: run all of them, at most $75"] }));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/"at most \$75", a limit, with no expected cost/);
    expect(queued()).toEqual([]);
    const q = ask(D({ q: "Re-run three past cards, about $10.", rec: "A: run it, stopped at $75" }));
    expect(q.status).not.toBe(0);
    expect(queued()).toEqual([]);
    expect(ask(D({ options: ["A: run it, about $10, at most $75", "B: skip it"] })).status).toBe(0);
  });
});
