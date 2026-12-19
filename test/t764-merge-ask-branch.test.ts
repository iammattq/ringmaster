// T764 (one project's D-T648-merge): a decide that reads as a merge but has no "branch" went up unchecked, and the
// designer's Merge press couldn't merge. `ringmaster ask` refuses it, naming the fix; "noBranch": "<why>" lets a
// legitimate branchless one through (a stacked branch's plan, a hand merge), kept on the item.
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
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).decide;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t764-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const D = (extra: Record<string, unknown> = {}) => ({ id: "D-T9m", title: "Merge: the crate opens with one tap (T9)", q: "It passed review.", rec: "Merge", options: ["Merge", "One more round"], newBecause: "new", ...extra });

describe("ask refuses a merge question without its branch", () => {
  it("refuses a title that starts with Merge, naming branch, kind and noBranch", () => {
    const r = ask(D());
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('it reads as a merge (its title starts with "Merge") but has no "branch"');
    expect(r.stderr).toMatch(/Add "branch": "<branch>" and "kind"/);
    expect(r.stderr).toContain('"noBranch": "<why>"');
    expect(queue()).toEqual([]);
  });

  it("refuses an option that starts with Merge under any title", () => {
    const r = ask(D({ title: "The crate opens with one tap (T9): ready?", options: ["Wait", "Merge it now"], rec: "Merge it now" }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('an option starts with "Merge"');
    expect(queue()).toEqual([]);
  });

  it("adds it with noBranch, kept on the item", () => {
    const why = "a stacked branch's plan: its base hasn't merged yet";
    const r = ask(D({ noBranch: why }));
    expect(r.status, r.stderr).toBe(0);
    expect(queue()).toMatchObject([{ id: "D-T9m", noBranch: why }]);
  });

  it("refuses an empty or non-string noBranch, and noBranch beside branch", () => {
    for (const noBranch of ["", "   ", true]) {
      const r = ask(D({ noBranch }));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('"noBranch" says why');
    }
    const both = ask(D({ noBranch: "hand merge", branch: "t9-crate", kind: "feature" }));
    expect(both.status).toBe(1);
    expect(both.stderr).toContain('both "branch" and "noBranch"');
    expect(queue()).toEqual([]);
  });

  it("leaves a decide that isn't merge-shaped alone", () => {
    for (const d of [D({ title: "Split the crate order?", options: ["A: split", "B: keep"], rec: "A: split" }),
      D({ id: "D-T9b", title: "Should the merged list sort by date?", options: ["Sort it", "Merged lists stay as they are"], rec: "Sort it" })]) {
      const r = ask(d);
      expect(r.status, r.stderr).toBe(0);
    }
    expect(queue().map((d: { id: string }) => d.id)).toEqual(["D-T9m", "D-T9b"]);
  });

  it("leaves a review send-back's own Merge as is alone (it merges nothing itself), but still reads the rest", () => {
    const r = ask(D({ id: "D-T9back1", sendBack: true, title: "T9: send back?", options: ["Send it back: fix x", "Merge as is, gaps listed", "Stop"], rec: "Send it back: fix x" }));
    expect(r.status, r.stderr).toBe(0);
    const title = ask(D({ id: "D-T9back2", sendBack: true }));
    expect(title.status).toBe(1);
    expect(title.stderr).toContain('its title starts with "Merge"');
    const option = ask(D({ id: "D-T9back3", sendBack: true, title: "T9: send back?", options: ["Send it back: fix x", "Merge it now"], rec: "Merge it now" }));
    expect(option.status).toBe(1);
    expect(option.stderr).toContain('an option starts with "Merge"');
    expect(queue().map((d: { id: string }) => d.id)).toEqual(["D-T9back1"]);
  });

  it("refuses kind beside noBranch (its answer would be logged as a merge)", () => {
    const r = ask(D({ noBranch: "a hand merge", kind: "feature" }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"kind" beside "noBranch"');
    expect(queue()).toEqual([]);
  });
});
