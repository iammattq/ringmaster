// T202 (finding 7 of the v0.13.0 PM review): the look gate refused L-T197 over a two-day-old T33 note filed under the
// catch-all feature "General", and the PM got past it by relabelling the look. A look's open Needs-work notes are now
// those on its feature unless that is "General", and those of its own lineage (its code, its for-decide, its branch)
// under any feature. And a gate refusal exits non-zero (L-T200's came back 0 through the PM's `| tail -15`).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardCode, lineage, notesFor, record } from "../core/ledger.mjs";
import { answerNotes } from "../core/looks.mjs";

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, repo: string;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const ledger = () => data("decided.md");
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" });
const note = (id: string, feature: string, words = "too loud") => record({ id, date: "2026-11-23", title: `${id}'s look`, answer: `Needs work: ${words}` }, feature, undefined, ledger());
const ids = (item: object) => notesFor(item, ledger()).map(n => n.entry.id);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t202l-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a card's lineage (T202)", () => {
  it("reads the code from a look's id, a decide's id and a branch", () => {
    expect(["L-T197b", "D-T197m", "feature/t197-startup", "fix/t190-edges", "L206", "R-cut-1", ""].map(cardCode)).toEqual(["T197", "T197", "T197", "T190", "L206", "", ""]);
    expect([...lineage({ id: "L-T200", for: "D-T199pick", branch: "feature/t200-svg" })]).toEqual(["T200", "T199"]);
  });
});

describe("the look gate's notes by lineage, not by General (T202)", () => {
  it("passes L-T197 under General over T33's General note", () => {
    note("L-T33", "General");
    const look = { id: "L-T197", feature: "General", what: "The PM's rules", branch: "feature/t197-pm-rules" };
    expect(ids(look)).toEqual([]);
    expect(answerNotes(look, ledger())).toEqual({ look, open: [] });
  });

  it("finds a General note of its own code, its for-decide's or its branch's", () => {
    note("L-T197", "General");
    expect(ids({ id: "L-T197b", feature: "General" })).toEqual(["L-T197"]);
    expect(ids({ id: "L-x1", for: "D-T197pick" })).toEqual(["L-T197"]);
    expect(ids({ id: "L-x2", branch: "feature/t197-again" })).toEqual(["L-T197"]);
    expect(() => answerNotes({ id: "L-T197b", feature: "General", what: "w" }, ledger())).toThrow(/L-T197b not added: the designer's Needs-work notes on T197 are still open:\n {2}L-T197 · /);
  });

  it("finds its lineage's note under another feature, and still a named feature's notes", () => {
    note("L-T197", "Harness");
    note("L-T50", "Share row");
    expect(ids({ id: "L-T197b", feature: "Board" })).toEqual(["L-T197"]);
    expect(ids({ id: "L-T60", feature: "share row" })).toEqual(["L-T50"]);
    const { look, on } = answerNotes({ id: "L-T197b", feature: "Share row", what: "w", answers: "quieter" }, ledger()) as { look: { answering: string[] }; on: string };
    expect(look.answering).toEqual(["L-T197", "L-T50"]);
    expect(on).toBe("T197 and Share row");
  });

  it("ask prints its lineage's notes, not General's others", () => {
    note("L-T33", "General");
    note("L-T197", "General", "the gap");
    const r = spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify({ id: "D-T197m", feature: "General", title: "Merge T197", q: "Merge it?", newBecause: "new", noBranch: "a fixture: the notes it prints only" })], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Needs-work notes on T197, still open:\n  L-T197 · 2026-11-23 · L-T197's look — Needs work: the gap");
    expect(r.stdout).not.toContain("L-T33");
  });
});

describe("a look gate refusal (T202)", () => {
  it("exits non-zero: a capture older than the branch's head", () => {
    write(path.join(repo, "a.txt"), "a");
    git("add", "-A"); git("commit", "-qm", "a");
    git("checkout", "-qb", "feature/t200-svg");
    const shots = path.join(repo, "shots");
    write(path.join(shots, "x-before.png"), "b");
    write(path.join(shots, "x-after.png"), "a");
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(path.join(shots, "x-after.png"), old, old);
    write(path.join(repo, "b.txt"), "b");
    git("add", "a.txt", "b.txt"); git("commit", "-qm", "b");
    const look = { id: "L-T200", title: "SVG", what: "SVG images", branch: "feature/t200-svg", kind: "feature", feature: "Harness" };
    const r = spawnSync("node", [`${CORE}/looks.mjs`, "add", JSON.stringify(look), "--capture", "shots/x-after.png"], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.stderr).toContain("L-T200 fails the look gate: screenshot is older than feature/t200-svg's head commit");
    expect(r.status).toBe(1);
  });
});
