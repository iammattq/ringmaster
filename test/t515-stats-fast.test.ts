// T515 step 8: `ringmaster stats fast` per card: build (first launch to first done), done-to-merged (that done to the
// PR's merge) and rounds (1 + send-backs before the merge), from the metrics events log and each card's rounds file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { fastLane, firstDones } from "../core/stats.mjs";
import { removeScratch } from "./helpers/scratch-leftovers";

const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 16, 0) + min * 60_000).toISOString();
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t515-stats-")); });
afterEach(() => removeScratch(dir));

describe("stats fast (T515)", () => {
  it("build, done-to-merged and rounds per card, oldest launch first; a back after the merge or a rebase notice isn't a round", () => {
    const events = [
      { at: at(0), kind: "launched", codes: ["T2"] },
      { at: at(5), kind: "launched", codes: ["T1"] },
      { at: at(30), kind: "back", code: "T1", why: "review" },
      { at: at(31), kind: "launched", codes: ["T1"] },
      { at: at(40), kind: "back", code: "T1", why: "review" },
      { at: at(41), kind: "back", code: "T1", why: "conflict", notice: "rebase" },
      { at: at(60), kind: "pr", action: "merged", codes: ["T1"] },
      { at: at(70), kind: "back", code: "T1", why: "review" },
      { at: at(80), kind: "pr", action: "merged", codes: ["T1"] },
    ];
    const rows = fastLane(events, { T1: at(23), T2: at(12) });
    expect(rows.map((r: { code: string }) => r.code)).toEqual(["T2", "T1"]);
    expect(rows[1]).toMatchObject({ code: "T1", launched: at(5), done: at(23), merged: at(60), buildMs: 18 * 60_000, doneToMergedMs: 37 * 60_000, rounds: 3 });
    expect(rows[0]).toMatchObject({ code: "T2", buildMs: 12 * 60_000, merged: null, doneToMergedMs: null, rounds: 1 });
  });

  it("a card with no done yet: build and rounds unknown", () => {
    const [r] = fastLane([{ at: at(0), kind: "launched", codes: ["T3"] }], {});
    expect(r).toMatchObject({ code: "T3", buildMs: null, doneToMergedMs: null, rounds: null });
  });

  it("the first done is the first source:done line of the card's rounds file", () => {
    fs.writeFileSync(path.join(dir, "T1.rounds.jsonl"), [{ source: "backfill", to: at(1) }, { source: "done", to: at(20) }, { source: "done", to: at(50) }].map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(firstDones(dir, ["T1", "T9"])).toEqual({ T1: at(20) });
  });
});
