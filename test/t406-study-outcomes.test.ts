// T406: a study's outcome in the board's data folder (core/previews.mjs) and the feature its Go ahead goes under in
// decided.md (core/board/actions.mjs studyFeature). The actions end to end are board.test's "a study's outcome (T406)".
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { outcomesFile, readOutcomes, splitArchived, studyDecided, studyRound } from "../core/previews.mjs";
import { studyFeature } from "../core/board/actions.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "t406-"));
const s = (name: string) => ({ name, title: name, at: "t", path: "/p", url: "/u" });

describe("a study's outcome (T406)", () => {
  it("counts the rounds sent back (the card's round is one more) and records Go ahead or Drop with the words", () => {
    const data = tmp();
    expect(readOutcomes(data)).toEqual({});
    expect(studyRound(data, "rim")).toBe(2);
    expect(studyRound(data, "rim")).toBe(3);
    studyDecided(data, "rim", "go", "ship B", { at: "2026-12-01T00:00:00Z" });
    studyDecided(data, "sky", "drop", "not needed", { at: "2026-12-01T00:00:00Z" });
    expect(JSON.parse(fs.readFileSync(outcomesFile(data), "utf8"))).toEqual({
      rim: { rounds: 2, decided: { how: "go", at: "2026-12-01T00:00:00Z", words: "ship B" } },
      sky: { decided: { how: "drop", at: "2026-12-01T00:00:00Z" , words: "not needed" } },
    });
    studyDecided(data, "sea", "go", "", { at: "t" });
    expect(readOutcomes(data).sea).toEqual({ decided: { how: "go", at: "t" } });
  });

  it("a broken outcomes file reads as none", () => {
    const data = tmp();
    fs.writeFileSync(outcomesFile(data), "not json");
    expect(readOutcomes(data)).toEqual({});
  });

  it("splits the index: open, archived, decided (a dropped one keeps its archive time); each carries its round", () => {
    const out = splitArchived([s("a"), s("b"), s("c"), s("d")], { b: "t1", c: "t2" }, { a: { rounds: 1 }, c: { decided: { how: "drop", at: "t", words: "no" } }, d: { decided: { how: "go", at: "t" } } });
    expect(out.studies).toEqual([{ ...s("a"), round: 2 }]);
    expect(out.archived).toEqual([{ ...s("b"), archived: "t1" }]);
    expect(out.decided).toEqual([{ ...s("c"), archived: "t2", decided: { how: "drop", at: "t", words: "no" } }, { ...s("d"), decided: { how: "go", at: "t" } }]);
    // without outcomes, as before T406
    expect(splitArchived([s("a"), s("b")], { b: "t1" })).toEqual({ studies: [s("a")], archived: [{ ...s("b"), archived: "t1" }], decided: [] });
  });
});

describe("the feature a study's Go ahead goes under (T406)", () => {
  it("its card's newest decided.md line's, else Studies", () => {
    const f = path.join(tmp(), "decided.md");
    fs.writeFileSync(f, "# Decided\n\n## Mixer\n- D-T9 · 2026-11-20 · Rim? — frosted\n\n## Bench\n- D-T9b · 2026-11-21 · Rim, again? — clear\n- D8 · 2026-11-20 · Name? — Bench\n");
    expect(studyFeature("T9", f)).toBe("Bench");
    expect(studyFeature("T10", f)).toBe("Studies");
    expect(studyFeature(undefined, f)).toBe("Studies");
    expect(studyFeature("T9", f + ".missing")).toBe("Studies");
  });
});
