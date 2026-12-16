// T525: done to main for the project open, per day and per release (core/board/landed.mjs; GET /api/landed), its words
// (board/src/metrics/landed-data.ts), Releases' tile (model.ts withLanded) and Month's chart (Month.tsx, rendered statically).
process.env.TZ = "America/Toronto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import type { LandedDay, LandedReply, MetricsSnapshot, MonthReply } from "../core/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t525-landed-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const { landedDays, landedReleases, readLanded, baselineOf, BASELINE } = await import("../core/board/landed.mjs");
const { dayWords, minutes, rounds, shiftLanded } = await import("../board/src/metrics/landed-data");
const { tilesOf, withLanded, changeWords } = await import("../board/src/metrics/model");
const { MonthView } = await import("../board/src/metrics/Month");

const M = 60_000;
const NB = " ";
type Row = { code: string; merged: string | null; doneToMergedMs: number | null; rounds: number | null };
const row = (code: string, merged: string | null, mins: number | null, rounds: number | null): Row => ({ code, merged, doneToMergedMs: mins === null ? null : mins * M, rounds });
// T533's fields: no slowest tenth under 5 cards; no go time with no landing log
const NOSPLIT = (noGo = 0) => ({ measured: 0, noGo, badGo: 0, doneToGo: null, goToMain: null });
const day = (d: string, o: Partial<LandedDay> = {}): LandedDay => ({ day: d, recorded: true, landed: 0, measured: 0, minutes: null, rounds: null, skipped: 0, tenth: null, split: NOSPLIT(), ...o });
const SINCE = "2026-12-01T12:00:00Z";

describe("landedDays: medians per local day", () => {
  it("median minutes and rounds over the measured cards; a card with no done time is skipped and counted", () => {
    const rows = [
      row("T1", "2026-12-06T15:00:00Z", 10, 1),
      row("T2", "2026-12-06T16:00:00Z", 30, 2),
      row("T3", "2026-12-06T17:00:00Z", 50, 3),
      row("T4", "2026-12-06T18:00:00Z", 20, 2),
      row("T5", "2026-12-06T19:00:00Z", null, 2), // landed, no done: "?" in stats fast
      row("T6", null, 5, 1), // not landed
    ];
    const [d] = landedDays(rows, ["2026-12-06"], SINCE);
    expect(d).toEqual({ day: "2026-12-06", recorded: true, landed: 5, measured: 4, minutes: 25, rounds: 2, skipped: 1, tenth: null, split: NOSPLIT(4) });
  });

  it("the day is the designer's local day: a merge at 02:00Z lands the day before in Toronto", () => {
    const r = landedDays([row("T1", "2026-12-06T02:00:00Z", 12, 1)], ["2026-12-05", "2026-12-06"], SINCE);
    expect(r.map((d: LandedDay) => d.landed)).toEqual([1, 0]);
  });

  it("only a day wholly after the first launch is recorded; none at all with no launch", () => {
    const r = landedDays([], ["2026-11-30", "2026-12-01", "2026-12-02"], SINCE);
    expect(r.map((d: LandedDay) => d.recorded)).toEqual([false, false, true]);
    expect(r[2]).toEqual(day("2026-12-02"));
    expect(landedDays([], ["2026-12-02"], null)[0].recorded).toBe(false);
  });
});

describe("landedReleases: medians per release window", () => {
  const releases = [
    { version: "v1", status: "tagged", at: "2026-11-30T12:00:00Z" },
    { version: "v2", status: "tagged", at: "2026-12-02T12:00:00Z" }, // starts before the first launch
    { version: "v3", status: "tagged", at: "2026-12-04T12:00:00Z" },
    { version: "v4", status: "planned" },
  ];
  it("reserves listed cards before legacy windows and distinguishes missing timing, zero and empty lists", () => {
    const rows = [row("T1", "2026-12-02T10:00:00Z", 0, 1), row("T2", "2026-12-03T10:00:00Z", 9, 1)];
    const tags = [{ ...releases[2], items: [] }, releases[0], releases[1],
      { version: "v5", status: "tagged", at: "2026-12-05T12:00:00Z", items: ["T1", "T1", "T3", "T4"] },
      { version: "v6", status: "tagged", at: "2026-12-06T12:00:00Z", items: ["T1", "T5"] }];
    const sums = landedReleases(rows, tags, SINCE, [], [{ id: "T4", closed: {} }]);
    expect(sums.map(s => s.landed)).toEqual([0, 0, 0, 2, 1]);
    expect(sums[3]).toMatchObject({ measured: 1, skipped: 1, minutes: 0 });
    expect(sums[4]).toMatchObject({ measured: 0, skipped: 1, minutes: null, rounds: null });
  });

  it("a merge after a release's from, up to its to; a release starting before the first launch is not recorded", () => {
    const rows = [row("T1", "2026-12-02T10:00:00Z", 40, 2), row("T2", "2026-12-03T10:00:00Z", 10, 1), row("T3", "2026-12-04T12:00:00Z", 30, 3), row("T4", "2026-12-04T13:00:00Z", 5, 1)];
    const r = landedReleases(rows, releases, "2026-12-01T12:00:00Z");
    expect(r.map((x: { version: string }) => x.version)).toEqual(["v1", "v2", "v3"]);
    expect(r[0].recorded).toBe(false);
    expect(r[1]).toMatchObject({ recorded: false, landed: 1 });
    expect(r[2]).toEqual({ version: "v3", recorded: true, landed: 2, measured: 2, minutes: 20, rounds: 2, skipped: 0, tenth: null, split: NOSPLIT(2) });
  });
});

describe("baselineOf: the config's doneToMainBaseline", () => {
  it("a date moves it; anything else falls back to Dec 6", () => {
    expect(baselineOf({ doneToMainBaseline: "2026-12-07" })).toBe("2026-12-07");
    for (const bad of ["Dec 7", "2026-12-7", 20261207, null, "", "2026-12-07T00:00"]) expect(baselineOf({ doneToMainBaseline: bad })).toBe(BASELINE);
    expect(baselineOf(undefined)).toBe("2026-12-06");
  });
});

describe("readLanded and GET /api/landed: the project open", () => {
  const project = (name: string, events: unknown[], dones: Record<string, string>, config: Record<string, unknown> = {}, releases: unknown[] = []) => {
    const root = path.join(dir, name);
    fs.mkdirSync(root + "/.ringmaster/metrics", { recursive: true });
    fs.mkdirSync(root + "/.ringmaster/stats", { recursive: true });
    fs.writeFileSync(root + "/.ringmaster/config.json", JSON.stringify({ name, ...config }));
    fs.writeFileSync(root + "/.ringmaster/releases.json", JSON.stringify(releases));
    fs.writeFileSync(root + "/.ringmaster/metrics/events.jsonl", events.map(e => JSON.stringify(e)).join("\n") + "\n");
    for (const [c, to] of Object.entries(dones)) fs.writeFileSync(`${root}/.ringmaster/stats/${c}.rounds.jsonl`, JSON.stringify({ source: "done", to }) + "\n");
    return { name, root };
  };
  const a = project("alpha", [
    { at: "2026-12-05T14:00:00Z", kind: "launched", codes: ["T1"] },
    { at: "2026-12-06T14:00:00Z", kind: "launched", codes: ["T2"] },
    { at: "2026-12-06T16:00:00Z", kind: "back", code: "T2", why: "review" },
    { at: "2026-12-06T16:00:00Z", kind: "pr", action: "merged", codes: ["T1"] },
    { at: "2026-12-06T17:00:00Z", kind: "pr", action: "merged", codes: ["T2"] },
  ], { T1: "2026-12-06T15:00:00Z", T2: "2026-12-06T16:30:00Z" }, {}, [
    { version: "v1", status: "tagged", at: "2026-12-06T13:00:00Z" },
    { version: "v2", status: "tagged", at: "2026-12-06T18:00:00Z" },
  ]);
  const b = project("beta", [{ at: "2026-12-05T14:00:00Z", kind: "launched", codes: ["T9"] }], {}, { doneToMainBaseline: "not a day" });

  it("uses Completed IDs and batched PR codes across a rename, ignoring a historical title reference", () => {
    const c = project("renamed", [
      { at: SINCE, kind: "launched", codes: ["T1", "T2"], branch: "feature/old" },
      { at: "2026-12-06T16:00:00Z", kind: "pr", action: "merged", codes: ["T1", "T2"], branch: "feature/new" },
      // Reusing the old name must not move the batch's merge time to 19:00.
      { at: "2026-12-06T17:00:00Z", kind: "launched", codes: ["T3"], branch: "feature/old" },
      { at: "2026-12-06T19:00:00Z", kind: "pr", action: "merged", codes: ["T3"], branch: "feature/old" },
    ], { T1: "2026-12-06T15:50:00Z", T2: "2026-12-06T15:30:00Z", T3: "2026-12-06T18:00:00Z" }, {}, [
      { version: "v1", status: "tagged", at: "2026-12-06T17:00:00Z", items: [] },
      { version: "v2", status: "tagged", at: "2026-12-06T18:00:00Z", items: ["F9", "T1"] },
      { version: "v3", status: "tagged", at: "2026-12-06T20:00:00Z", items: ["T3"] },
    ]);
    const text = "Follow up T1 (T2, eng1)";
    fs.writeFileSync(c.root + "/.ringmaster/team-status.json", JSON.stringify({ done: [text, "Original (T1, eng1)"] }));
    fs.writeFileSync(c.root + "/.ringmaster/board-ids.json", JSON.stringify({ done: { [text]: "F9" } }));
    const result = readLanded({ root: c.root, end: "2026-12-06" });
    expect(result.releases[1]).toMatchObject({ measured: 2, minutes: 20 });
    expect(result.releases[2]).toMatchObject({ measured: 1, minutes: 60 });
    expect(result.days.at(-1)).toMatchObject({ measured: 3, minutes: 30 });
  });

  it("its name, its days for Month's window, its releases, its baseline day and first launch", () => {
    const r = readLanded({ root: a.root, end: "2026-12-08" });
    expect(r.name).toBe("alpha");
    expect(r.since).toBe("2026-12-05T14:00:00Z");
    expect(r.days).toHaveLength(30);
    expect(r.days.at(-1).day).toBe("2026-12-08");
    // T1: 60 min, 1 round; T2: 30 min, 2 rounds (one send-back)
    expect(r.baseline).toEqual({ day: BASELINE, recorded: true, landed: 2, measured: 2, minutes: 45, rounds: 1.5, skipped: 0, tenth: null, split: NOSPLIT(2) });
    expect(r.releases).toEqual([
      { version: "v1", recorded: false, landed: 0, measured: 0, minutes: null, rounds: null, skipped: 0, tenth: null, split: NOSPLIT() },
      { version: "v2", recorded: true, landed: 2, measured: 2, minutes: 45, rounds: 1.5, skipped: 0, tenth: null, split: NOSPLIT(2) },
    ]);
    expect(readLanded({ root: a.root, month: "2026-11" }).days).toHaveLength(30);
  });

  it("an invalid doneToMainBaseline reads as Dec 6", () => {
    expect(readLanded({ root: b.root, end: "2026-12-08" }).baseline.day).toBe("2026-12-06");
  });

  it("answers for ?project= only, with Month's window", async () => {
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [a.root, b.root] }));
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] });
    try {
      const r = (await (await fetch(`http://localhost:${s.port}/api/landed?project=alpha&end=2026-12-08`)).json()) as LandedReply;
      expect(r.days.at(-1)!.day).toBe("2026-12-08");
      expect(r.releases.map(x => x.version)).toEqual(["v1", "v2"]);
      expect((await fetch(`http://localhost:${s.port}/api/landed?project=alpha&end=Dec`)).status).toBe(400);
      expect((await fetch(`http://localhost:${s.port}/api/landed?project=nope`)).status).toBe(404);
    } finally { await s.close(); }
  });
});

describe("the words", () => {
  it("times never split: no-break spaces", () => {
    expect([minutes(0), minutes(59), minutes(60), minutes(139)]).toEqual([`0${NB}min`, `59${NB}min`, `1${NB}h`, `2${NB}h 19${NB}min`]);
    expect(minutes(139)).not.toMatch(/\d [a-z]/);
    expect([rounds(1), rounds(2.5)]).toEqual([`1${NB}round`, `2.5${NB}rounds`]);
  });
  it("a day's readout: its numbers, none landed, cards without a done time, not recorded", () => {
    expect(dayWords(day("2026-12-05", { landed: 15, measured: 8, minutes: 21, rounds: 2.5, skipped: 7 }))).toBe(`done to main 21${NB}min · 2.5${NB}rounds · 15 landed (7 skipped, no done time) · done to go not recorded yet`);
    expect(dayWords(day("2026-12-05"))).toBe("none landed on main");
    expect(dayWords(day("2026-12-05", { landed: 2, skipped: 2 }))).toBe("2 landed on main (2 skipped, no done time)");
    expect(dayWords(day("2026-12-05", { recorded: false, landed: 3 }))).toBe("done to main not recorded");
  });
  it("the preview's sample moves so today is today", () => {
    const r = shiftLanded({ name: "x", today: "2026-12-08", since: "2026-12-01T12:00:00.000Z", baseline: day("2026-12-06"), days: [day("2026-12-07"), day("2026-12-08")], releases: [], waiting: { limit: 60, cards: [] } }, "2026-12-10");
    expect(r.today).toBe("2026-12-10");
    expect(r.since).toBe("2026-12-03T12:00:00.000Z");
    expect(r.baseline.day).toBe("2026-12-08");
    expect(r.days.map(d => d.day)).toEqual(["2026-12-09", "2026-12-10"]);
  });
});

const snap = (version: string, merged = 10) => ({ v: 3, version, from: null, to: "2026-12-06T00:00:00Z", partial: [], cards: { merged }, perCard: {}, breakages: {}, ledger: {} }) as unknown as MetricsSnapshot;
const sum = (version: string, recorded: boolean, m: number | null) => ({ version, recorded, landed: 3, measured: 3, minutes: m, rounds: 2, skipped: 0, tenth: null, split: NOSPLIT(3) });

describe("Releases: the done to main tile", () => {
  const list = [snap("v1"), snap("v2"), snap("v3")];
  const tile = (releases?: LandedReply["releases"]) => tilesOf(withLanded(list, releases)).find((t: { key: string }) => t.key === "doneToMain")!;
  it("the latest release's median, its change and its trend; a release before the records reads not recorded", () => {
    const t = tile([sum("v1", false, 22), sum("v2", true, 60), sum("v3", true, 38)]);
    expect(t.value).toBe(38);
    expect(t.format(t.value)).toBe(`38${NB}min`);
    expect(changeWords(t.change, t.format)).toBe(`−22${NB}min since v2`);
    expect(t.points.map((p: { value: number | null }) => p.value)).toEqual([null, 60, 38]);
  });
  it("not recorded: none read, or the latest release before the records", () => {
    expect(tile(undefined).value).toBeNull();
    expect(tile([sum("v3", false, 20)]).value).toBeNull();
    expect(tilesOf(withLanded(list, undefined))).toHaveLength(11);
  });
});

describe("Month: the Done to main chart", () => {
  const monthDay = (d: string) => ({ day: d, recorded: true, sessionHours: 2, peak: 1, tokens: { Opus: 100 }, cost: { Opus: 1 }, pmCost: 0, costPerHour: null, pricedHours: 0, flagged: false, ctxMedian: null, unpriced: 0, noProject: { sessionHours: 0, tokens: 0 }, cards: {} });
  const month = { end: "2026-12-08", days: ["2026-12-06", "2026-12-07", "2026-12-08"].map(monthDay), median: null, since: "2026-12-01", cards: [], cardCost: { median: null, p90: null, priced: 0, unknown: 0 }, cardsSince: "2026-12-01" } as unknown as MonthReply;
  const landed: LandedReply = { name: "ringmaster", today: "2026-12-08", since: SINCE, baseline: day("2026-12-06", { landed: 6, measured: 6, minutes: 59, rounds: 3 }), releases: [], waiting: { limit: 60, cards: [] },
    days: [day("2026-12-06", { landed: 6, measured: 6, minutes: 59, rounds: 3 }), day("2026-12-07"), day("2026-12-08", { landed: 8, measured: 6, minutes: 22, rounds: 1.5, skipped: 2 })] };
  const html = (l: LandedReply | "failed" | null) => renderToStaticMarkup(createElement(MonthView, { data: month, landed: l }));
  it("after Cards finished: a point per day with a median, the baseline dashed, the selected day's numbers in the readout", () => {
    const h = html(landed);
    expect(h.indexOf('data-chart="landed"')).toBeGreaterThan(h.indexOf('data-chart="cards"'));
    expect(h.indexOf('data-chart="landed"')).toBeLessThan(h.indexOf('data-chart="card-cost"'));
    expect((h.match(/data-landed-point=/g) ?? []).length).toBe(2);
    expect(h).toContain("data-landed-baseline");
    expect(h).toContain(`Baseline Dec 6: 59${NB}min`);
    expect(h).toContain(`Ringmaster: done to main 22${NB}min · 1.5${NB}rounds · 8 landed (2 skipped, no done time)`);
    // one project's number: no project colours on it
    expect(h.slice(h.indexOf('data-chart="landed"'), h.indexOf('data-chart="card-cost"'))).not.toContain("--m-p");
  });
  it("reading, and a failed read, say so; the other charts draw regardless", () => {
    expect(html(null)).toContain("Reading done to main");
    const f = html("failed");
    expect(f).toContain("Done to main couldn’t be read");
    expect(f).toContain('data-chart="sessions"');
  });
});
