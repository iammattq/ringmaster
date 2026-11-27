// T213: the release snapshot counts per category (the queued card's, carried to taken.json and onto the merge's repair
// event): merged cards, the designer's answers and minutes, and repairs. Cards with none count as "uncategorised".
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BIN, data, env, write } from "./helpers/harness";
// @ts-expect-error plain .mjs
import { categoryRows, snapshot, windows } from "../core/metrics.mjs";
import { repairEvent } from "../core/metrics-events.mjs";

const H = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 24, h, m)).toISOString();
const rel = [
  { version: "v0.1.0", status: "tagged", at: H(10), items: ["T1"] },
  { version: "v0.2.0", status: "tagged", at: H(20), items: ["T3", "T4", "T6", "F9"] },
];
const lines = [
  { text: "Phone pills (T6, L-T6, eng1)" },
  { text: "Fix: the board's dot shows again (T4, L-T4, eng1)" },
  { text: "Queue waits after T3 (T3, D-T3m, eng2)" },
  { text: "A hand-made line with no code", id: "F9" },
  { text: "Fix: the PM starts (T1, eng1)" },
];
const taken = [
  { id: "T3", text: "queue waits", at: H(3), category: "feature" },
  { id: "T4", text: "the dot", at: H(3), category: "fix" },
  { id: "T6", text: "pills", at: H(3), category: "polish" },
];
const bell = [
  { kind: "answer", at: H(11), id: "D-T3m", text: "Merge" },
  { kind: "answer", at: H(11, 2), id: "L-T4", text: "Good" },
  { kind: "answer", at: H(11, 3), id: "L-T6", text: "Good" },
  { kind: "answer", at: H(13), id: "D300", text: "Blue" }, // names no card
  { kind: "edit", at: H(14), id: "T6", text: "pills, rounder" },
];
const events = [{ kind: "repair", at: H(15), code: "T4", area: "board", fixes: null, line: "Fix: the board's dot shows again (T4, L-T4, eng1)", category: "fix" }];
const src = (over: Record<string, unknown> = {}) => ({
  releases: rel, lines, start: H(1), bellStart: H(2), bell, ledger: [], inbox: [], events, stats: {}, merges: [], pmCost: null, taken, ...over,
});

describe("the snapshot's categories (T213)", () => {
  it("counts merged cards, answers, minutes and repairs per category; a card or answer with none is uncategorised", () => {
    const s = snapshot(windows(rel)[1], src());
    expect(s.v).toBe(1);
    expect(s.categories).toEqual({
      feature: { merged: 1, answered: 1, minutes: 1, repairs: 0 },
      fix: { merged: 1, answered: 1, minutes: 1, repairs: 1 },
      polish: { merged: 1, answered: 1, minutes: 2, repairs: 0 },
      harness: { merged: 0, answered: 0, minutes: 0, repairs: 0 },
      research: { merged: 0, answered: 0, minutes: 0, repairs: 0 },
      uncategorised: { merged: 1, answered: 1, minutes: 1, repairs: 0 },
    });
    // the per-category merged cards add up to the window's
    expect(Object.values(s.categories as Record<string, { merged: number }>).reduce((n, c) => n + c.merged, 0)).toBe(s.cards.merged);
  });

  it("takes a repair's own category before the taken card's; a category added later gets its row", () => {
    const s = snapshot(windows(rel)[1], src({ events: [{ ...events[0], category: "harness" }], categories: [{ name: "docs", meaning: "x" }] }));
    expect(s.categories.harness.repairs).toBe(1);
    expect(s.categories.fix.repairs).toBe(0);
    expect(s.categories.docs).toEqual({ merged: 0, answered: 0, minutes: 0, repairs: 0 });
  });

  it("leaves a count null and partial where its whole field is: answers before the bell, merged before closes were kept", () => {
    const s = snapshot(windows(rel)[1], src({ bellStart: H(12) }));
    expect(s.categories.fix).toEqual({ merged: 1, answered: null, minutes: null, repairs: 1 });
    expect(s.partial).toEqual(expect.arrayContaining(["categories.answered", "categories.minutes"]));
    const early = snapshot(windows(rel)[0], src({ start: "2026-11-23T12:00:00.000Z" }));
    expect(early.categories.uncategorised.merged).toBeNull();
    expect(early.partial).toContain("categories.merged");
  });

  it("an earlier snapshot keeps its shape: no categories, no rows", () => {
    expect(categoryRows({ v: 1, version: "v0.1.0" })).toEqual([]);
  });

  it("prints no row whose counts are all null or zero (a partial snapshot)", () => {
    expect(categoryRows({ categories: { fix: { merged: null, answered: null, minutes: null, repairs: null }, polish: { merged: 0, answered: null, minutes: 0, repairs: null }, feature: { merged: 2, answered: null, minutes: null, repairs: 0 } } }))
      .toEqual(["feature: 2 merged, null answers, null min, 0 repairs"]);
  });

  it("prints one row per category with anything in it", () => {
    const rows = categoryRows(snapshot(windows(rel)[1], src()));
    expect(rows).toEqual([
      "feature: 1 merged, 1 answers, 1 min, 0 repairs",
      "fix: 1 merged, 1 answers, 1 min, 1 repairs",
      "polish: 1 merged, 1 answers, 2 min, 0 repairs",
      "uncategorised: 1 merged, 1 answers, 1 min, 0 repairs",
    ]);
  });
});

describe("the repair event's category (T213)", () => {
  it("is carried when given, left off when not", () => {
    expect(repairEvent("Fix: x (T2)", "T2", { area: "board", category: "fix" })).toMatchObject({ code: "T2", category: "fix" });
    expect("category" in repairEvent("Fix: x (T2)", "T2", { area: "board" })).toBe(false);
  });
});

describe("ringmaster metrics show (T213)", () => {
  it("prints the per-category rows after the snapshot", () => {
    write(data("releases.json"), rel);
    write(data("metrics/v0.2.0.json"), snapshot(windows(rel)[1], src()));
    const r = spawnSync(BIN, ["metrics", "show", "v0.2.0"], { env: env(), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("By category:\n  feature: 1 merged, 1 answers, 1 min, 0 repairs\n  fix: 1 merged");
  });
});
