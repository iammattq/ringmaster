// T42: each answered decide item's bucket against the PM's rec, and the ledger line that keeps it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decisionsLine } from "../board/src/decisionText";
import { answerOption, bucketOf, formatEntry, readLedger, recOption, recText, writeLedger } from "../core/ledger.mjs";

describe("bucketOf", () => {
  const opts = ["Merge", "Hold"];
  it("with: the answer is the option the rec names", () => {
    expect(bucketOf("Merge", opts, "Merge")).toBe("with");
    expect(bucketOf("merge.", opts, "  merge ")).toBe("with");
  });
  it("with: an option with notes after it still counts as that option", () => {
    expect(bucketOf("Merge", opts, "Merge: and tag it v0.13")).toBe("with");
    expect(bucketOf("Merge", opts, "Hold: wait for the icons")).toBe("against");
  });
  it("against: another listed option", () => {
    expect(bucketOf("Merge", opts, "Hold")).toBe("against");
  });
  it("own: typed words, Different, or an option's text changed", () => {
    expect(bucketOf("Merge", opts, "Merge after T40 lands")).toBe("own");
    expect(bucketOf("Merge", opts, "Different: I will say")).toBe("own");
    expect(bucketOf("Merge", opts, "Stronger, as recommended")).toBe("own");
    expect(bucketOf("Codes only, as read", ["Codes only, as read", "Codes and travel", "Different: I will say"], "Different: I will say")).toBe("own");
  });
  it("an option with the PM's note in brackets is that option", () => {
    expect(bucketOf("Merge", ["Merge", "Needs work"], 'Merge (with the L4 note "a status colour")')).toBe("with");
  });
  it("a rec in other words names the one option with its lead phrase; two such options name neither", () => {
    expect(recOption("Yes: a small Sonnet job (HF3), the server re-reads", ["Yes, as HF3", "Not now"])).toBe("Yes, as HF3");
    expect(recOption("Start it next: it moves to the top", ["Start it next: top of Queued", "Ask why it waits"])).toBe("Start it next: top of Queued");
    expect(recOption("A + B + D now; C after (it needs the morph)", ["A + B + D now, C after", "All four now"])).toBe("A + B + D now, C after");
    expect(recOption("A. It is seamless at no field cost", ["A · Bake from 3D", "B · Live 3D"])).toBe("A · Bake from 3D");
    expect(recOption("Yes, as proposed, with a cap of 3", ["Yes, cap 3", "Yes, cap 4"])).toBeNull();
  });
  it("a free-text rec names the option it starts with or contains", () => {
    const o = ["Yes", "No"];
    expect(bucketOf("Yes: a small Sonnet job (HF3)", o, "Yes")).toBe("with");
    expect(bucketOf("Yes: a small Sonnet job (HF3)", o, "No")).toBe("against");
    const phone = ["The same on the phone", "Only a Brief link on the phone"];
    expect(recOption("The same on the phone (it scrolls)", phone)).toBe("The same on the phone");
    expect(recOption("Drop T2 and T3. Keep T4–T17 for now", ["Drop T2 and T3 only", "Drop T2 and T3"])).toBe("Drop T2 and T3");
    expect(recOption("I'd say merge now, since it's reviewed", ["Hold", "Merge now"])).toBe("Merge now");
  });
  it("an option meaning 'as recommended' is the one the rec names", () => {
    const o = ["As recommended (1 and 4 yes, 2 and 3 no)", "All four", "Tell me which ones"];
    expect(bucketOf("1 yes. 2 and 3 no.", o, "As recommended (1 and 4 yes, 2 and 3 no)")).toBe("with");
    expect(bucketOf("1 yes. 2 and 3 no.", o, "All four")).toBe("against");
  });
  it("own when the rec names no option, and none without a rec; Yes and No when options are left out", () => {
    expect(bucketOf("Now. You have already approved how it looks.", ["Merge now, icons after", "Wait for the icons"], "Wait for the icons")).toBe("own");
    expect(bucketOf(undefined, opts, "Merge")).toBeNull();
    expect(bucketOf("  ", opts, "Merge")).toBeNull();
    expect(bucketOf("Yes, build it now", undefined, "Yes")).toBe("with");
  });
  it("words inside a word don't name an option", () => {
    expect(recOption("Nothing more", ["No", "Yes"])).toBeNull();
    expect(answerOption("Nope", ["No", "Yes"])).toBeNull();
  });
});

describe("the ledger line", () => {
  it("keeps the rec and the bucket, and reads back the same", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"));
    const file = path.join(dir, "decided.md");
    const entries = [
      { id: "D1", date: "2026-11-23", title: "Merge T40?", answer: "Hold: after the icons", rec: "Merge · now, it's reviewed", bucket: "against" },
      { id: "D2", date: "2026-11-23", title: "Glass — frosted?", answer: "clear — with a rim [faint]", rec: recText("Frosted,\n  as in L211 [the mock]"), bucket: "own", supersededBy: "D3" },
      { id: "D3", date: "2026-11-23", title: "Glass again", answer: "frosted" },
    ];
    writeLedger([{ feature: "Mixer", entries }], file);
    expect(fs.readFileSync(file, "utf8")).toContain("- D1 · 2026-11-23 · Merge T40? — Hold: after the icons [rec: Merge · now, it's reviewed · against]\n");
    expect(formatEntry(entries[1])).toBe("- D2 · 2026-11-23 · Glass — frosted? — clear — with a rim [faint] [rec: Frosted, as in L211 (the mock) · own] (superseded by D3)");
    const back = readLedger(file)[0].entries;
    expect(back[0]).toEqual(entries[0]);
    expect(back[2]).toEqual(entries[2]);
    // a title with " — " can't round-trip (answer.mjs writes " - " in titles); the rest of the line still does
    expect(back[1]).toMatchObject({ rec: "Frosted, as in L211 (the mock)", bucket: "own", supersededBy: "D3" });
    expect(back.map(formatEntry).join("\n")).toBe(entries.map(formatEntry).join("\n"));
  });
});

describe("decisions in words (Completed)", () => {
  const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../board/e2e/fixture/state.json"), "utf8"));
  it("gives a release's line, and each decision's word (what the sample checks look for)", () => {
    expect(decisionsLine(fixture.completed.releases[0].decisions)).toBe("Decisions: 2 with the PM · 1 against · 1 your own");
    expect(decisionsLine(fixture.completed.unreleasedDecisions)).toBe("Decisions: 2 with the PM · 0 against · 1 your own");
    expect(decisionsLine(fixture.completed.releases[1].decisions)).toBe("Decisions: 2 with no rec on record");
    expect(decisionsLine({ with: 18, against: 3, own: 4, none: 2 })).toBe("Decisions: 18 with the PM · 3 against · 4 your own · 2 with no rec on record");
  });
});
