// T223 (PM review v0.15.0, finding 2): `ringmaster ask` refuses a decide whose title, q, options or rec use a
// team-internal word the designer doesn't know (D-review0140: "What are harness cards?"), naming the word; nothing queued.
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t223-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const D = (extra: Record<string, unknown> = {}) => ({ id: "D9", title: "Queue the fixes?", q: "Three small fixes from the review.", rec: "A: one small task", options: ["A", "B"], newBecause: "new review", ...extra });

describe("ask refuses team-internal words", () => {
  const terms = ["harness card", "H card", "tier", "look gate", "decide item", "Stop guard", "doorbell"];
  // all the words in one field at a time: the refusal names every one of them
  it.each(["title", "q", "rec", "options"] as const)("each word is named in %s", field => {
    const up = terms.map(term => term.toUpperCase()).join(", ");
    const r = ask(D({ [field]: field === "options" ? ["A", `B: one ${up} for it`] : `About the ${up}, please.` }));
    expect(r.status).not.toBe(0);
    for (const term of terms) expect(r.stderr).toContain(`"${term}"`);
    expect(r.stderr).toMatch(/plain words/);
    expect(queued()).toEqual([]);
  });

  it("a clean decide passes", () => {
    const r = ask(D());
    expect(r.status).toBe(0);
    expect(queued()).toEqual(["D9"]);
  });

  it("whole words only: tiers, frontier, doorbells, gateway pass", () => {
    const r = ask(D({ title: "frontier tiers", q: "the doorbells chime; the rehcard; stop guarding", rec: "the look gateway" }));
    expect(r.status).toBe(0);
    expect(queued()).toEqual(["D9"]);
  });

  it("names each word once, in the order of the list", () => {
    const r = ask(D({ title: "Tier and doorbell", q: "the tier", options: ["a harness card"] }));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('"harness card", "tier" and "doorbell"');
  });
});
