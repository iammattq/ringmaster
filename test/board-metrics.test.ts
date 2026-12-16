// T182: the Metrics screen's read (core/board/state.mjs readMetrics) and its numbers (board/src/metrics/model.ts):
// the tiles' values and changes, the sparkline's dashed and hollow points, breakages by area, the ledger.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import type { Completed, DoneLine, EvalSum, LandedReply, MetricsSnapshot, TaskStats } from "../core/types";
import { Metrics, PullRequests, Shipping } from "../board/src/metrics/Metrics";
import { CardStats } from "../board/src/DoneLine";
import { readEvals, readMetrics } from "../core/board/state.mjs";
// @ts-ignore
import { BENCH_INBOX, inboxOf } from "../core/metrics.mjs";
// @ts-ignore
import { BENCH_INBOX as BENCH_FILE } from "../core/bench-later.mjs";
import { areasOf, askLine, changeOf, changeWords, codeOf, followUpLine, isPartial, KEY, kTok, ledgerOf, replayLine, sparkline, tilesOf, TILES, valueAt, waitsLine, withLanded } from "../board/src/metrics/model";
/** T541: Metrics takes the Releases page's data (Completed); a project with these lines and no release yet */
const done = (lines: DoneLine[]): Completed => ({ releases: [], lines, stats: { releases: 0, averageGapDays: null, unreleased: 0, placed: 0, total: lines.length } });

const snap = (version: string, o: { merged?: number | null; minutes?: number | null; usd?: number | null; breakages?: number | null; partial?: string[]; suite?: MetricsSnapshot['suite'] } = {}): MetricsSnapshot => ({
  v: 1, version, from: null, to: "2026-11-25T00:00:00.000Z", partial: o.partial ?? [],
  cards: { merged: o.merged === undefined ? 10 : o.merged, feature: null, fix: null, firstPass: null, sizeMedian: null },
  you: { answered: null, decides: null, looks: null, needsWork: null, minutes: null, answerMedianMin: null },
  ledger: { merge: { with: 6, against: 0, own: 0 }, choice: { with: 4, against: 1, own: 1 } },
  breakages: { board: { repairs: 2, incidents: null, items: ["T162 fixes LY1", "HF3"] }, harness: { repairs: 1, incidents: null, items: ["T163"] } },
  cost: { pm: null, members: null },
  perCard: { usd: o.usd === undefined ? 5 : o.usd, minutes: o.minutes === undefined ? 2 : o.minutes, breakages: o.breakages === undefined ? null : o.breakages, answered: null },
  ...(o.suite ? { suite: o.suite } : {}),
});

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const dataDir = (files: Record<string, unknown>) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "rm-metrics-"));
  dirs.push(d);
  fs.mkdirSync(path.join(d, "metrics"));
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, "metrics", f), typeof v === "string" ? v : JSON.stringify(v));
  return d;
};

describe("readMetrics", () => {
  it("reads each release's snapshot, oldest version first (v0.10.0 after v0.9.0), and nothing else in the folder", () => {
    const d = dataDir({ "v0.10.0.json": snap("v0.10.0"), "v0.9.0.json": snap("v0.9.0"), "v0.1.0.json": snap("v0.1.0"), "pm-cost.json": { banked: {} }, "events.jsonl": "{}\n" });
    expect(readMetrics(d).map((s: MetricsSnapshot) => s.version)).toEqual(["v0.1.0", "v0.9.0", "v0.10.0"]);
  });
  it("leaves out a file that doesn't parse or isn't a whole snapshot", () => {
    const d = dataDir({ "v0.1.0.json": "{not json", "v0.2.0.json": { v: 2, version: "v0.2.0" }, "v0.3.0.json": snap("v0.3.0") });
    expect(readMetrics(d).map((s: MetricsSnapshot) => s.version)).toEqual(["v0.3.0"]);
  });
  it("reads v1 and v2 (T376's added fields) snapshots in version order, and drops an unknown version (T459)", () => {
    const v2 = (version: string) => {
      const s = snap(version, { usd: null, partial: ["cost.members"] }) as unknown as Record<string, any>;
      return { ...s, v: 2, cost: { pm: null, members: null },
        you: { ...s.you, runItems: 0 },
        breakages: { board: { ...s.breakages.board, breaks: 1, oldFixes: 0 }, harness: { ...s.breakages.harness, breaks: 0, oldFixes: 1 } },
        perCard: { ...s.perCard, refusals: 1, sendBacks: 0, checkMin: 3, statusQuestions: 0 },
        refusals: { pm: { total: 1, byRule: { promise: 1 } }, member: { total: 0, byRule: {} } },
        sendBacks: { review: 1, pictures: 0, checks: 0, designer: 0 }, checks: { runs: 4, red: 1, rerunPasses: 0, runMin: 12, waitMin: 2 } };
    };
    const d = dataDir({ "v0.30.0.json": v2("v0.30.0"), "v0.28.0.json": snap("v0.28.0"), "v0.29.0.json": v2("v0.29.0"), "v0.35.0.json": { ...v2("v0.35.0"), v: 9 }, "v0.31.0.json": { ...v2("v0.31.0"), v: 3, cardsPerDay: 4 } });
    const got = readMetrics(d) as MetricsSnapshot[];
    expect(got.map(s => s.version)).toEqual(["v0.28.0", "v0.29.0", "v0.30.0", "v0.31.0"]);
    expect(got.map(s => s.v)).toEqual([1, 2, 2, 3]);
    expect(got[2]!.breakages.board!.repairs).toBe(2);
    expect(got[2]!.perCard.usd).toBeNull();
  });
  it("is empty with no metrics folder", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "rm-metrics-")); dirs.push(d);
    expect(readMetrics(d)).toEqual([]);
  });
  it("reads a new snapshot written after the last read", () => {
    const d = dataDir({ "v0.1.0.json": snap("v0.1.0") });
    expect(readMetrics(d)).toHaveLength(1);
    fs.writeFileSync(path.join(d, "metrics", "v0.2.0.json"), JSON.stringify(snap("v0.2.0")));
    expect(readMetrics(d).map((s: MetricsSnapshot) => s.version)).toEqual(["v0.1.0", "v0.2.0"]);
  });
  it("keeps a backfilled snapshot's partial fields null, as core/metrics.mjs wrote them", () => {
    const d = dataDir({ "v0.1.0.json": snap("v0.1.0", { merged: null, partial: ["cards.merged"] }) });
    const first = (readMetrics(d) as MetricsSnapshot[])[0]!;
    expect(first.cards.merged).toBeNull();
    expect(first.partial).toContain("cards.merged");
  });
});

describe("the replay test's line (T461)", () => {
  const sum = (o: Partial<EvalSum> = {}): EvalSum => ({ version: "v0.34.0", at: null, cards: ["T154", "T164", "T165", "T344", "T267"], passed: 4, usd: 12.5, pmTurns: 104, minutes: 66, ...o });
  it("is the latest eval with each change against the baseline", () => {
    expect(replayLine({ latest: sum({ version: "v0.35.0", passed: 5, usd: 11.4, pmTurns: 96, minutes: 70.25 }), baseline: sum() }))
      .toBe("Replay test v0.35.0 against the baseline v0.34.0: 5/5 pass (+1), $11.40 (−$1.10), 96 PM turns (−8), 70.3 min (+4.3)");
    expect(replayLine({ latest: sum({ version: "v0.35.0" }), baseline: sum() })).toBe("Replay test v0.35.0 against the baseline v0.34.0: 4/5 pass (±0), $12.50 (±0), 104 PM turns (±0), 66 min (±0)");
  });
  it("is the baseline alone with no later eval; a sum either lacks has no change; null with no eval", () => {
    expect(replayLine({ latest: sum(), baseline: sum() })).toBe("Replay test v0.34.0 (the baseline): 4/5 pass, $12.50, 104 PM turns, 66 min");
    expect(replayLine({ latest: sum({ version: "v0.35.0" }), baseline: sum({ version: "v0.17.0", pmTurns: null }) })).toContain("104 PM turns, 66 min (±0)");
    expect(replayLine({ latest: sum({ version: "v0.35.0", pmTurns: null }), baseline: sum() })).toContain("PM turns not recorded, 66 min");
    expect(replayLine({ latest: sum({ version: "v0.35.0", usd: null }), baseline: sum() })).toContain("4/5 pass (±0), $ not recorded, 104 PM turns (±0)");
    expect(replayLine(null)).toBeNull();
    expect(replayLine(undefined)).toBeNull();
  });
});

describe("readEvals (T461)", () => {
  const card = (pass: boolean, usd: number | null, pmTurns: number | null, minutes: number) => ({ pass, median: { usd, pmTurns, minutes } });
  it("is the newest eval by when it ran against the newest baseline, summed over the cards both ran", () => {
    const d = dataDir({
      "eval-v0.9.0.json": { version: "v0.9.0", baseline: true, at: "2026-11-01T00:00:00Z", cards: { T1: card(true, 1, null, 2) } },
      "eval-v0.20.0.json": { version: "v0.20.0", baseline: true, at: "2026-11-20T00:00:00Z", cards: { T1: card(true, 2, 20, 10), T2: card(false, 3, 30, 20) } },
      "eval-v0.21.0.json": { version: "v0.21.0", baseline: false, at: "2026-11-21T00:00:00Z", cards: { T1: card(true, 1.5, 15, 8), T2: card(true, 2, 25, 10), T3: card(true, 9, 9, 9) } },
      "eval-v0.22.0.json": "{not json", "v0.21.0.json": snap("v0.21.0"),
    });
    expect(readEvals(d)).toEqual({
      latest: { version: "v0.21.0", at: "2026-11-21T00:00:00Z", cards: ["T1", "T2"], passed: 2, usd: 3.5, pmTurns: 40, minutes: 18 },
      baseline: { version: "v0.20.0", at: "2026-11-20T00:00:00Z", cards: ["T1", "T2"], passed: 1, usd: 5, pmTurns: 50, minutes: 30 },
    });
  });
  it("goes by when an eval ran, not its version: v0.34.0-cost ran after the v0.34.0-main baseline", () => {
    const d = dataDir({
      "eval-v0.34.0-main.json": { version: "v0.34.0-main", baseline: true, at: "2026-12-05T17:14:00Z", cards: { T1: card(true, 2, 20, 10) } },
      "eval-v0.34.0-cost.json": { version: "v0.34.0-cost", baseline: false, at: "2026-12-06T09:00:00Z", cards: { T1: card(true, 1, 12, 8) } },
      "eval-v0.33.0.json": { version: "v0.33.0", baseline: false, cards: { T1: card(false, 9, 90, 90) } },
    });
    expect(readEvals(d)).toMatchObject({ latest: { version: "v0.34.0-cost", usd: 1 }, baseline: { version: "v0.34.0-main", usd: 2 } });
  });
  it("leaves a sum null when a card lacks it (an eval before PM turns were counted), and is null with no eval", () => {
    const d = dataDir({ "eval-v0.1.0.json": { version: "v0.1.0", baseline: true, cards: { T1: card(true, 1, null, 2) } } });
    expect(readEvals(d)).toEqual({ latest: expect.objectContaining({ version: "v0.1.0", pmTurns: null, at: null }), baseline: expect.objectContaining({ version: "v0.1.0" }) });
    expect(readEvals(dataDir({ "v0.1.0.json": snap("v0.1.0") }))).toBeNull();
  });
});

describe("the tiles", () => {
  it("show the latest release's numbers: the key five first (T608), then the plan's order, T461's three before the suite's time (T340), last", () => {
    const t = tilesOf([snap("v0.1.0"), snap("v0.2.0", { minutes: 1.5, usd: 4.74, merged: 12, suite: { avgSecs: 252, runs: 4 } })]);
    expect(t.map(x => x.key)).toEqual(["askToMain", "followUps", "doneToMain", "minutes", "breakages", "usd", "merged", "cardsPerDay", "pmTurns", "tokens", "suite"]);
    expect(t.slice(0, 5).map(x => x.key)).toEqual(KEY);
    // a snapshot before v 3 has none of T461's fields, one before T607 neither of its two: not recorded; done to main (T525) is joined in from the events
    expect(t.map(x => x.value)).toEqual([null, null, null, 1.5, null, 4.74, 12, null, null, null, 252]);
  });
  it("T461's tiles: cards per day (up is good), PM turns and tokens per card (down is good), tokens in k and M", () => {
    const v3 = (version: string, day: number, turns: number, total: number) => ({ ...snap(version), v: 3 as const, cardsPerDay: day, perCard: { ...snap(version).perCard, pmTurns: turns, tokens: { total, pm: { in: 1, out: 1 }, members: { in: 1, out: 1 } } } });
    const t = tilesOf([v3("v0.1.0", 4, 50, 14_000_000), v3("v0.2.0", 5, 40.25, 12_345_678)]);
    const [day, turns, tok] = ["cardsPerDay", "pmTurns", "tokens"].map(k => t.find(x => x.key === k)!);
    expect([day!.label, turns!.label, tok!.label]).toEqual(["cards per day", "PM turns per card", "tokens per card"]);
    expect(changeWords(day!.change, day!.format)).toBe("+1 since v0.1.0");
    expect(day!.change).toMatchObject({ better: true });
    expect(turns!.format(turns!.value!)).toBe("40.3");
    expect(turns!.change).toMatchObject({ by: -9.75, better: true });
    expect(tok!.format(tok!.value!)).toBe("12.3M");
    expect(changeWords(tok!.change, tok!.format)).toBe("−1.7M since v0.1.0");
    expect([kTok(340_400), kTok(900)]).toEqual(["340k", "900"]);
  });
  it("the suite's tile: secs shown as minutes to one place, down is good, null (or a snapshot before it) not recorded", () => {
    const [suite] = tilesOf([snap("v0.1.0", { suite: { avgSecs: 300, runs: 2 } }), snap("v0.2.0", { suite: { avgSecs: 252, runs: 4 } })]).filter(t => t.key === "suite");
    expect(suite!.label).toBe("average test run (min)");
    expect(suite!.format(suite!.value!)).toBe("4.2");
    expect(suite!.format(60)).toBe("1.0");
    expect(suite!.change).toEqual({ by: -48, better: true, against: "v0.1.0" });
    expect(changeWords(suite!.change, suite!.format)).toBe("−0.8 since v0.1.0");
    expect(suite!.say!(252)).toBe("4.2 min");
    // a change under the tile's shown places is no change, not "−0.0"
    expect(changeWords({ by: -0.7, better: true, against: "v0.21.0" }, suite!.format)).toBe("no change since v0.21.0");
    const [none] = tilesOf([snap("v0.1.0"), snap("v0.2.0", { suite: { avgSecs: null, runs: 0 }, partial: ["suite.avgSecs"] })]).filter(t => t.key === "suite");
    expect(none!.value).toBeNull();
    expect(none!.change).toEqual({ none: "partial", against: "v0.1.0", mine: true });
    expect(none!.points.map(p => p.value)).toEqual([null, null]);
  });
  it("change since the previous release, better by each tile's direction", () => {
    const [, , , minutes, , usd, merged] = tilesOf([snap("v0.1.0", { minutes: 2, usd: 5, merged: 10 }), snap("v0.2.0", { minutes: 2.5, usd: 4, merged: 12 })]);
    expect(minutes!.change).toEqual({ by: 0.5, better: false, against: "v0.1.0" });
    expect(usd!.change).toEqual({ by: -1, better: true, against: "v0.1.0" });
    expect(merged!.change).toEqual({ by: 2, better: true, against: "v0.1.0" });
    expect(changeWords(usd!.change, usd!.format)).toBe("−$1.00 since v0.1.0");
    expect(changeWords(minutes!.change, minutes!.format)).toBe("+0.5 since v0.1.0");
  });
  it("a null on either side is no change, never a guess", () => {
    const spec = TILES.find(t => t.key === "minutes")!;
    const c = changeOf(snap("v0.2.0"), snap("v0.1.0", { minutes: null, partial: ["perCard.minutes"] }), spec);
    expect(c).toEqual({ none: "partial", against: "v0.1.0", mine: false });
    expect(changeWords(c, spec.format)).toBe("v0.1.0 not recorded yet");
    const [, , , , breakages] = tilesOf([snap("v0.1.0"), snap("v0.2.0")]);
    expect(breakages!.value).toBeNull();
    expect(breakages!.change).toEqual({ none: "partial", against: "v0.1.0", mine: true });
    expect(changeWords(breakages!.change, breakages!.format)).toBe("not recorded yet");
  });
  it("a merged count null on either side is partial, not small", () => {
    const spec = TILES.find(t => t.key === "usd")!;
    expect(changeOf(snap("v0.2.0"), snap("v0.1.0", { merged: null, partial: ["cards.merged"] }), spec)).toEqual({ none: "partial", against: "v0.1.0", mine: false });
    const now = changeOf(snap("v0.2.0", { merged: null, partial: ["cards.merged"] }), snap("v0.1.0"), spec);
    expect(now).toEqual({ none: "partial", against: "v0.1.0", mine: true });
    expect(changeWords(now, spec.format)).toBe("not recorded yet");
  });
  it("a release under 3 merged cards isn't compared, on either side", () => {
    const spec = TILES.find(t => t.key === "usd")!;
    expect(changeOf(snap("v0.7.0"), snap("v0.6.0", { merged: 2 }), spec)).toEqual({ none: "small", against: "v0.6.0" });
    expect(changeOf(snap("v0.7.0", { merged: 2 }), snap("v0.6.0"), spec)).toEqual({ none: "small", against: "v0.6.0" });
    expect(changeWords({ none: "small", against: "v0.6.0" }, spec.format)).toBe("under 3 cards, not compared");
  });
  it("the first release has nothing to compare against; no release, no numbers", () => {
    expect(tilesOf([snap("v0.1.0")])[0]!.change).toEqual({ none: "first" });
    expect(tilesOf([]).every(t => t.value === null && t.points.length === 0)).toBe(true);
  });
  it("reads partial as named in partial (a parent path too) or null", () => {
    const s = snap("v0.1.0", { partial: ["ledger.merge"] });
    expect(isPartial(s, "ledger.merge.with")).toBe(true);
    expect(isPartial(s, "perCard.breakages")).toBe(true);
    expect(isPartial(s, "perCard.usd")).toBe(false);
    expect(valueAt(s, "cards.nope")).toBeNull();
  });
});

describe("the sparkline", () => {
  it("bridges a partial release with a dashed segment and draws a small release hollow", () => {
    const list = [snap("v0.1.0", { minutes: null }), snap("v0.2.0", { minutes: 4 }), snap("v0.3.0", { minutes: null }), snap("v0.4.0", { minutes: 2, merged: 2 }), snap("v0.5.0", { minutes: 3 })];
    const t = tilesOf(list).find(x => x.key === "minutes")!;
    const { dots, segments } = sparkline(t.points, 100, 20, 0);
    expect(dots.map(d => [d.version, d.hollow])).toEqual([["v0.2.0", false], ["v0.4.0", true], ["v0.5.0", false]]);
    // v0.1.0 (partial, before the first value) a dashed lead-in; v0.3.0 bridged dashed; v0.4.0 to v0.5.0 solid
    expect(segments.map(s => s.dashed)).toEqual([true, true, false]);
    expect(segments[0]).toMatchObject({ x1: 0, x2: 25, y1: 0, y2: 0 });
    // x by release (5 releases across 100), y highest value at the top
    expect(dots.map(d => d.x)).toEqual([25, 75, 100]);
    expect(dots[0]!.y).toBe(0);
    expect(dots[1]!.y).toBe(20);
  });
  it("with no known value, one dashed line across the middle; a lone value in the middle", () => {
    expect(sparkline([{ version: "v0.1.0", value: null, hollow: false }, { version: "v0.2.0", value: null, hollow: false }], 100, 20, 0))
      .toEqual({ dots: [], segments: [{ x1: 0, y1: 10, x2: 100, y2: 10, dashed: true }] });
    expect(sparkline([], 100, 20)).toEqual({ dots: [], segments: [] });
    const one = sparkline([{ version: "v0.1.0", value: 3, hollow: false }], 100, 20);
    expect(one.dots[0]).toMatchObject({ x: 50, y: 10 });
    expect(one.segments).toEqual([]);
  });
});

describe("breakages and the ledger", () => {
  it("lists the latest release's breakages by area, harness first, each item with its card", () => {
    const a = areasOf(snap("v0.11.0"));
    expect(a.map(x => x.area)).toEqual(["harness", "board"]);
    expect(a[1]!.items).toEqual([{ text: "T162 fixes LY1", code: "T162" }, { text: "HF3", code: "HF3" }]);
    expect(codeOf("T158b")).toBe("T158b");
    expect(codeOf("main red after T154")).toBeNull();
    expect(areasOf(undefined)).toEqual([]);
  });
  it("shows the project's own code's line (T652) third, only when it has a repair, an incident or an item", () => {
    const empty = snap("v0.11.0");
    empty.breakages = { ...empty.breakages, project: { repairs: 0, incidents: 0, items: [] } };
    expect(areasOf(empty).map(x => x.area)).toEqual(["harness", "board"]);
    const s = snap("v0.11.0");
    s.breakages = { project: { repairs: 1, incidents: 0, items: ["T401 fixes old"] }, ...s.breakages };
    expect(areasOf(s).map(x => x.area)).toEqual(["harness", "board", "project"]);
    const html = renderToStaticMarkup(createElement(Metrics, { list: [s], completed: done([]) }));
    expect(html).toMatch(/data-area="board"[\s\S]*data-area="project"[\s\S]*Project[\s\S]*1 repair[\s\S]*T401 fixes old/);
    expect(html).toContain("sm:grid-cols-3");
  });
  it("splits merges and choices with / against / own, null when partial", () => {
    expect(ledgerOf(snap("v0.11.0"))).toEqual([
      { label: "Merges", split: { with: 6, against: 0, own: 0 }, total: 6 },
      { label: "Choices", split: { with: 4, against: 1, own: 1 }, total: 6 },
    ]);
    const s = snap("v0.1.0"); s.ledger = { merge: null, choice: null };
    expect(ledgerOf(s).map(b => b.split)).toEqual([null, null]);
  });
});

describe("the waits on you (T605)", () => {
  it("gives your answer time and from your go to main as medians: whole minutes, hours past one, <1 min under a minute", () => {
    const s = snap("v0.39.1");
    s.you = { ...s.you, answerMedianMin: 0.2, approvalToMainMin: 14.4 };
    expect(waitsLine(s)).toBe("Your answer time: <1\u00a0min (median) · from your go to main: 14\u00a0min (median)");
    s.you = { ...s.you, answerMedianMin: 3.5, approvalToMainMin: 95 };
    expect(waitsLine(s)).toBe("Your answer time: 4\u00a0min (median) · from your go to main: 1\u00a0h 35\u00a0min (median)");
    s.you = { ...s.you, answerMedianMin: null };
    delete s.you.approvalToMainMin;
    expect(waitsLine(s)).toBe("Your answer time: not recorded yet · from your go to main: not recorded yet");
  });
});

describe("ask to main and cards from reviews in words (T607)", () => {
  it("says the median, its three parts (each its own median, the last not named like the tile) and what's left out", () => {
    const s = snap("v0.40.0");
    expect(askLine(s)).toBe("From ask to main: not recorded yet");
    s.askToMain = { medianMin: 382.5, queueMin: 41, buildingMin: 236, landingMin: 0.4, of: 9 };
    expect(askLine(s)).toBe("From ask to main: 6\u00a0h 23\u00a0min (median) · waiting in the queue 41\u00a0min, building 3\u00a0h 56\u00a0min, done to merged <1\u00a0min, each part its own median; time waiting on you or a release left out");
    expect(askLine(s)).not.toContain("done to main");
    s.askToMain = null;
    expect(askLine(s)).toBe("From ask to main: not recorded yet");
  });
  it("says the cards from reviews as a count and a share", () => {
    const s = snap("v0.40.0");
    expect(followUpLine(s)).toBe("Cards from reviews: not recorded yet");
    s.followUps = { share: 0.2, count: 2, of: 10 };
    expect(followUpLine(s)).toBe("Cards from reviews: 2 of 10 (20%), queued as a follow-up to another card");
  });
});

describe("better, worse or flat (T608)", () => {
  const spec = (k: string) => TILES.find(t => t.key === k)!;
  /** two releases of 10 cards each with `path` set to `a` then `b`; `partial` names it in the latest's partial list */
  const pair = (path: string, a: number | null, b: number | null, o: { partial?: boolean; merged?: number } = {}) => {
    const set = (s: MetricsSnapshot, v: number | null) => {
      const keys = path.split("."), last = keys.pop()!;
      let o2 = s as unknown as Record<string, unknown>;
      for (const k of keys) o2 = (o2[k] ??= {}) as Record<string, unknown>;
      o2[last] = v;
      return s;
    };
    return [set(snap("v0.1.0"), a), set(snap("v0.2.0", { merged: o.merged, partial: o.partial ? [path.split(".")[0]!] : [] }), b)] as const;
  };
  const mark = (k: string, a: number | null, b: number | null, o?: { partial?: boolean; merged?: number }) => tilesOf([...pair(spec(k).path, a, b, o)]).find(t => t.key === k)!.mark;
  // each figure kind: [key, before, after better, after worse, after flat]; down is good for all five key figures
  const cases: [string, number, number, number, number][] = [
    ["askToMain", 400, 340, 460, 390], // minutes, flat under 15
    ["followUps", 0.2, 0.1, 0.3, 0.17], // a share, flat under 5 points
    ["minutes", 2.7, 2.3, 3.1, 2.9], // flat under 0.25
    ["breakages", 0.5, 0.4, 0.6, 0.54], // flat under 0.05: the designer's "+0.04" is flat
    ["usd", 7, 6, 8, 7.4],
    ["pmTurns", 60, 50, 70, 61],
    ["tokens", 16e6, 12e6, 20e6, 16.5e6],
    ["suite", 150, 130, 170, 145],
  ];
  for (const [k, before, better, worse, flat] of cases) {
    it(`${k}: better down, worse up, flat under ${spec(k).flat}`, () => {
      expect([mark(k, before, better), mark(k, before, worse), mark(k, before, flat), mark(k, before, before)]).toEqual(["better", "worse", "flat", "flat"]);
    });
  }
  it("done to main (joined in from the events) is marked as the others: flat under 5 min", () => {
    const rel = (version: string, minutes: number) => ({ version, recorded: true, minutes }) as LandedReply["releases"][number];
    const at = (m: number) => tilesOf(withLanded([snap("v0.1.0"), snap("v0.2.0")], [rel("v0.1.0", 52), rel("v0.2.0", 52 + m)])).find(t => t.key === "doneToMain")!.mark;
    expect([at(-14), at(8), at(-4)]).toEqual(["better", "worse", "flat"]);
  });
  it("none: the first release, a figure missing on either side, one named partial, a release under 3 cards", () => {
    expect(tilesOf([pair("askToMain.medianMin", 400, 300)[1]]).find(t => t.key === "askToMain")!.mark).toBeNull();
    expect(mark("askToMain", 400, null)).toBeNull();
    expect(mark("minutes", Number.NaN, 2)).toBeNull();
    // a median over some of the cards (askToMain in partial) keeps its words, but no mark
    expect(mark("askToMain", 400, 300, { partial: true })).toBeNull();
    expect(mark("minutes", 3, 2, { merged: 2 })).toBeNull();
  });
  it("merged cards and cards per day have no good direction: never marked", () => {
    expect([spec("merged").flat, spec("cardsPerDay").flat]).toEqual([null, null]);
    expect(mark("merged", 10, 20)).toBeNull();
    expect(mark("cardsPerDay", 10, 4)).toBeNull();
  });
  it("draws a marked change with its arrow and its word, in levain's colour; an unmarked one plain", () => {
    const list = [...pair("perCard.minutes", 2.7, 3.1)];
    list[1]!.perCard.usd = 5.2; // flat against 5
    const html = renderToStaticMarkup(createElement(Metrics, { list, completed: done([]) }));
    expect(html).toMatch(/data-tile="minutes"[\s\S]*?<p data-change="true" data-mark="worse" class="[^"]*color-error-fg[^"]*"><span data-mark-word[^>]*><svg[^>]*lucide-arrow-up[\s\S]*?<\/svg><span class="[^"]*color-error-bg[^"]*">worse<\/span><\/span>\+0\.4 since v0\.1\.0<\/p>/);
    expect(html).toMatch(/data-tile="usd"[\s\S]*?data-mark="flat"[^>]*><span data-mark-word[^>]*><svg[^>]*lucide-arrow-right[\s\S]*?<\/svg><span[^>]*>flat<\/span><\/span>\+\$0\.20 since v0\.1\.0<\/p>/);
    expect(html).toMatch(/data-tile="merged"[\s\S]*?<p data-change="true" class="[^"]*">no change since v0\.1\.0<\/p>/);
    expect(html).toMatch(/data-key-figures[\s\S]*data-tile="breakages"[\s\S]*data-supporting[\s\S]*data-tile="usd"/);
  });
});

describe("the view, on the real snapshots", () => {
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, "../board/e2e/fixture/metrics.json"), "utf8")) as MetricsSnapshot[];
  const lines = [{ id: "T163", text: "T163: the guard's refusal", release: "v0.11.0" }, { id: "T159", text: "T159: an old line", release: "v0.9.0" }] as DoneLine[];
  const html = renderToStaticMarkup(createElement(Metrics, { list: real, completed: done(lines) }));
  it("shows v0.11.0's tiles, breakages per card and the suite's time (before T340's snapshots) not recorded yet", () => {
    expect(html).toContain('data-metrics="v0.11.0"');
    const tiles = [...html.matchAll(/data-tile="([a-zA-Z]+)"[^>]*><p[^>]*>(.*?)<\/p>/g)].map(m => [m[1], m[2]!.replace(/<[^>]+>/g, "")]);
    const none = "not recorded yet";
    expect(tiles).toEqual([["askToMain", "6\u00a0h 23\u00a0min"], ["followUps", "20%"], ["doneToMain", "reading…"], ["minutes", "2"], ["breakages", none], ["usd", "$4.74"], ["merged", "10"], ["cardsPerDay", none], ["pmTurns", none], ["tokens", none], ["suite", none]]); // T525: read after the first render
    expect(html).toContain("+$0.98 since v0.10.0");
    expect(html).toMatch(/data-tile="breakages"[\s\S]*?<p data-change[^>]*>\u00a0<\/p>/);
    expect(html.match(/not recorded yet/g)).toHaveLength(7); // the five tiles once each, each area's incidents once
    expect(html).not.toContain("data-replay"); // no eval
    expect(html).not.toContain("— since");
  });
  it("draws the sparklines: v0.6.0 (2 cards) hollow, v0.1.0–v0.2.0 (partial) a dashed lead-in, breakages per card one dashed line", () => {
    expect(html).toMatch(/data-hollow="true"[^>]*>(<title>)?v0\.6\.0/);
    expect(html).toContain('data-dashed="true"');
    expect(html).toMatch(/data-tile="minutes"[\s\S]*?<line data-dashed="true" x1="3"/);
    expect(html).toMatch(/data-tile="breakages"[\s\S]*?data-spark="empty"[^>]*><line data-dashed="true"/);
  });
  it("lists breakages by area: a code with a done line opens it, one without is plain", () => {
    expect(html).toMatch(/data-area="harness"[\s\S]*data-breakage="T163"[\s\S]*data-area="board"/);
    expect(html).toContain('data-breakage="T159"');
    expect(html).toContain("1 repair · incidents not recorded yet");
    expect(html).toMatch(/data-breakage-plain="true">T162 fixes LY1/);
  });
  it("splits the ledger: merges all with, choices 4 / 1 / 1", () => {
    expect(html).toMatch(/data-ledger="merges"[\s\S]*6 with · 0 against · 0 own/);
    expect(html).toMatch(/data-ledger="choices"[\s\S]*4 with · 1 against · 1 own/);
  });
  it("says ask to main and the cards from reviews under the tiles (T607)", () => {
    expect(html).toMatch(/data-key-figures[\s\S]*data-tile="breakages"[\s\S]*<p data-ask-line[^>]*>From ask to main: 6\u00a0h 23\u00a0min \(median\)[^<]*done to merged 1\u00a0h 15\u00a0min, each part its own median; time waiting on you or a release left out<\/p>/);
    expect(html).toMatch(/<p data-follow-ups[^>]*>Cards from reviews: 2 of 10 \(20%\)[\s\S]*data-supporting/);
  });
  it("says the two waits under the ledger (T605)", () => {
    expect(html).toMatch(/data-ledger="choices"[\s\S]*<p data-waits[^>]*>Your answer time: &lt;1\u00a0min \(median\) · from your go to main: 3\u00a0min \(median\)<\/p>/);
  });
  it("runs on a fixture holding only what the screen reads (no cost, of you.* only the latest's two waits, no other card counts, T607's two on the latest)", () => {
    for (const s of real) {
      // T607: the latest two carry ask to main and the follow-ups (synthetic: they predate them; T608 needs the one before to compare), whole
      const t607 = real.slice(-2).includes(s) ? ["askToMain", "followUps"] : [];
      expect(Object.keys(s).filter(k => k !== "you").sort()).toEqual([...t607, "breakages", "cards", "cost", "ledger", "partial", "perCard", "to", "version"].sort());
      expect(Object.keys(s.you ?? {}).sort()).toEqual(s === real.at(-1) ? ["answerMedianMin", "approvalToMainMin"] : []);
      expect(Object.keys(s.cards)).toEqual(["merged"]);
      expect(s.cost).toBeNull();
      expect(s.partial.filter(p => !/^(cards\.merged|perCard|ledger|breakages)(\.|$)/.test(p))).toEqual([]);
    }
  });
  it("shows the replay test's line under the tiles (T461)", () => {
    const sum = { version: "v0.34.0", at: null, cards: ["T1", "T2"], passed: 2, usd: 10, pmTurns: 50, minutes: 30 };
    const withEval = renderToStaticMarkup(createElement(Metrics, { list: real, completed: done(lines), evals: { latest: sum, baseline: sum } }));
    expect(withEval).toMatch(/data-tile="suite"[\s\S]*<p data-replay[^>]*>Replay test v0\.34\.0 \(the baseline\): 2\/2 pass, \$10\.00, 50 PM turns, 30 min<\/p>/);
  });
  it("says so with no snapshot yet", () => {
    expect(renderToStaticMarkup(createElement(Metrics, { list: [], completed: done([]) }))).toContain("No release has metrics yet");
  });
});

describe("the suite's tile, on the real snapshots with suite backfilled (T340)", () => {
  // v0.1.0–v0.23.0, each one's suite from heavy-times.jsonl as `metrics backfill` fills it; v0.10.0 and v0.15.0–v0.17.0 had no run
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, "../board/e2e/fixture/metrics-t340.json"), "utf8")) as MetricsSnapshot[];
  const tileOf = (html: string) => html.match(/data-tile="suite"[\s\S]*?data-spark[\s\S]*?<\/svg>/)![0];
  it("shows v0.23.0's average in minutes, its change, and a point per release in minutes", () => {
    const tile = tileOf(renderToStaticMarkup(createElement(Metrics, { list: real, completed: done([]) })));
    expect(tile).toMatch(/<p[^>]*>1\.2<\/p><p[^>]*>average test run \(min\)<\/p>/);
    expect(tile).toContain("no change since v0.22.0"); // 68.4 s to 70.4 s: 0.0 min
    expect(tile).toContain("<title>v0.23.0: 1.2 min</title>");
    expect(tile).toContain("v0.10.0 unknown");
    expect(tile.match(/<circle/g)).toHaveLength(real.filter(s => s.suite?.avgSecs != null).length);
    expect(tile).toContain('data-dashed="true"'); // across v0.10.0 and v0.15.0–v0.17.0
  });
  it("says not recorded yet for v0.17.0 (no run in its window), its sparkline running dashed to the end", () => {
    const list = real.slice(0, real.findIndex(s => s.version === "v0.17.0") + 1);
    const tile = tileOf(renderToStaticMarkup(createElement(Metrics, { list, completed: done([]) })));
    expect(tile).toContain("not recorded yet");
    expect(tile).toMatch(/<line data-dashed="true" x1="[\d.]+" y1="[\d.]+" x2="117"/);
  });
});

describe("a breakage's dialog", () => {
  it("shows the card's time, active time and cost, no tokens", () => {
    const t = { input: 1200, output: 34000, cacheWrite: 5600, cacheRead: 780000 };
    const s = { v: 1, id: "T163", members: ["eng1"], sessions: 1, from: "2026-11-25T10:00:00.000Z", to: "2026-11-25T11:30:00.000Z", wallMs: 5400000, activeMs: 2700000,
      tokens: t, models: { "claude-opus-5-5": { tokens: t, cost: 3.2 } }, cost: 3.2, pricesAt: "2026-11-01", source: "done", at: "2026-11-25T11:30:00.000Z" } as TaskStats;
    const html = renderToStaticMarkup(createElement(CardStats, { s }));
    expect(html).toMatch(/Time[\s\S]*Active[\s\S]*Cost[\s\S]*\$3\.20/);
    expect(html).not.toMatch(/Tokens|Input|Output|Cache|780|Model/);
  });
});

describe("the inbox metrics reads (T528)", () => {
  it("takes each member's lines with who wrote them, and leaves the harness's bench.jsonl out: there's no member called bench", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "rm-inbox-"));
    dirs.push(d);
    fs.writeFileSync(`${d}/eng1.jsonl`, JSON.stringify({ at: "2026-12-06T10:00:00.000Z", kind: "done", text: "T1: x" }) + "\n");
    fs.writeFileSync(`${d}/${BENCH_FILE}`, JSON.stringify({ at: "2026-12-06T11:00:00.000Z", kind: "progress", text: "Bench fps: p50 61 (on T1's thread)" }) + "\n");
    fs.writeFileSync(`${d}/notes.txt`, "not an inbox");
    expect(BENCH_INBOX).toBe(BENCH_FILE);
    expect(inboxOf(d)).toEqual([{ at: "2026-12-06T10:00:00.000Z", kind: "done", text: "T1: x", who: "eng1" }]);
    expect(inboxOf(d + "/none")).toEqual([]);
  });
});

// T541 (Q13): the Releases page's three numbers moved into Metrics, in its own figures and type
describe("Shipping (T541)", () => {
  const data: Completed = {
    releases: [{ tag: "v0.4.0", date: "2026-12-01", count: 3 }, { tag: "v0.3.0", date: "2026-11-24", count: 2 }] as Completed["releases"],
    lines: [], stats: { releases: 7, averageGapDays: 3.4, unreleased: 4, placed: 5, total: 9 },
    unreleasedDecisions: { with: 5, against: 1, own: 2, none: 0 },
    prs: { counts: [{ label: "Today", opened: 2, merged: 1, releases: 0 }, { label: "This week", opened: 9, merged: 7, releases: 1 }], recent: [] },
  };
  const html = renderToStaticMarkup(createElement(Shipping, { data }));
  const figure = (k: string) => html.match(new RegExp(`data-figure="${k}"[^>]*><p[^>]*>([^<]*)</p><p[^>]*>([^<]*)</p>`))?.slice(1);
  it("how many releases, and how often; what's done and not released", () => {
    expect(html).toMatch(/Shipping[\s\S]*v0\.4\.0 · /);
    expect(figure("releases")).toEqual(["7", "releases so far"]);
    expect(figure("gap")).toEqual(["3.4 d", "between releases, on average"]);
    expect(figure("unreleased")).toEqual(["4", "done, not released yet"]);
  });
  it("the designer's decisions since the last release, against the PM's rec", () => {
    expect(html).toContain("Since v0.4.0: Decisions: 5 with the PM · 1 against · 2 your own");
  });
  it("PRs, in the tiles' figures: merged per period, opened and releases on its change line; no table", () => {
    const pr = renderToStaticMarkup(createElement(PullRequests, { prs: data.prs! }));
    expect(pr).toMatch(/data-pr-period="This week"[^>]*><p[^>]*>7<\/p><p[^>]*>merged this week<\/p><p[^>]*>9 opened · 1 release<\/p>/);
    expect(pr).toMatch(/data-pr-period="Today"[^>]*><p[^>]*>1<\/p><p[^>]*>merged today<\/p><p[^>]*>2 opened · 0 releases<\/p>/);
    expect(pr).not.toContain("<table");
    expect(html).not.toContain("data-pr-counts");
  });
  it("with no release yet: no gap, no decisions line or PR table it has no data for", () => {
    const none = renderToStaticMarkup(createElement(Shipping, { data: { releases: [], lines: [], stats: { releases: 0, averageGapDays: null, unreleased: 0, placed: 0, total: 0 } } }));
    expect(none).toMatch(/data-figure="gap"[^>]*><p[^>]*>–<\/p>/);
    expect(none).not.toMatch(/data-decisions-line|data-pr-counts/);
  });
  it("Metrics shows it above the releases' tiles", () => {
    const h = renderToStaticMarkup(createElement(Metrics, { list: [], completed: data }));
    expect(h.indexOf("data-shipping")).toBeGreaterThan(-1);
    expect(h.indexOf("data-shipping")).toBeLessThan(h.indexOf("No release has metrics yet"));
    expect(h.indexOf("data-shipping")).toBeLessThan(h.indexOf("data-pr-counts"));
    expect(h.indexOf("data-pr-counts")).toBeLessThan(h.indexOf("No release has metrics yet"));
  });
});
