// T533: beside done to main, the split at the designer's go (done to go, go to main, from T531's landing log), the
// slowest tenth, and the cards waiting now in the landing queue (core/board/landed.mjs; GET /api/landed), their words
// (board/src/metrics/landed-data.ts), and the test-run tile counting the landing queue's whole runs (core/metrics.mjs).
process.env.TZ = "America/Toronto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import type { LandedDay, LandedReply, MonthReply } from "../core/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t533-landed-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const { goTimes, withGo, landedDays, landedReleases, waitingNow, readLanded, TENTH_MIN } = await import("../core/board/landed.mjs");
const { dayWords, releaseWords, waitingWords } = await import("../board/src/metrics/landed-data");
const { MonthView } = await import("../board/src/metrics/Month");
// @ts-expect-error plain .mjs
const { isWholeSuite, suiteOf, windows } = await import("../core/metrics.mjs");

const NB = "\u00a0";
const M = 60_000;
const SINCE = "2026-12-01T12:00:00Z";
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 6, h, m)).toISOString(); // Dec 6, Toronto's afternoon
/** A fastLane row: done at `done`, merged `toMain` minutes later. */
const row = (code: string, done: string, toMain: number, rounds = 1) => ({ code, done, merged: new Date(Date.parse(done) + toMain * M).toISOString(), doneToMergedMs: toMain * M, rounds });
const round = (outcome: string, cards: { code: string; queuedAt: string | null }[], when = at(23)) => ({ at: when, kind: "round", started: when, cards: cards.map(c => ({ ...c, branch: "b" })), outcome, runs: [] });

describe("goTimes: each card's go from the landing log", () => {
  it("the queuedAt on a landed round's line; a batch entry's codes each get it; a round that didn't land gives none", () => {
    const lines = [
      round("sent back", [{ code: "T9", queuedAt: at(15) }]),
      round("landed", [{ code: "T1", queuedAt: at(15) }, { code: "T2, T3", queuedAt: at(16) }]),
      round("landed after a flake", [{ code: "T4", queuedAt: at(17) }]),
      round("already passed", [{ code: "T5", queuedAt: null }]),
      { at: at(18), kind: "wait", code: "T6", branch: "b", on: "pc", since: at(18) },
    ];
    expect(goTimes(lines)).toEqual({ T1: at(15), T2: at(16), T3: at(16), T4: at(17) });
  });
});

describe("the split and the slowest tenth", () => {
  // five cards done at 15:00, each landing at a different time; T5 landed before the log began (no go)
  const rows = withGo([
    row("T1", at(15), 10), row("T2", at(15), 20), row("T3", at(15), 30), row("T4", at(15), 40), row("T5", at(15), 100),
  ], { T1: at(15, 4), T2: at(15, 6), T3: at(15, 10), T4: at(15, 30) });

  it("medians of done to go and go to main over the cards with a go; a card with none is left out and counted", () => {
    const [d] = landedDays(rows, ["2026-12-06"], SINCE);
    // done to go 4, 6, 10, 30 → 8; go to main 6, 14, 20, 10 → 12
    expect(d.split).toEqual({ measured: 4, noGo: 1, badGo: 0, doneToGo: 8, goToMain: 12 });
    // done to main itself is unchanged by the split: all five cards
    expect(d).toMatchObject({ landed: 5, measured: 5, minutes: 30 });
  });

  it("the slowest tenth: done to main's nearest-rank 90th percentile, over the same cards as the median", () => {
    expect(TENTH_MIN).toBe(5);
    expect(landedDays(rows, ["2026-12-06"], SINCE)[0].tenth).toBe(100);
    const ten = withGo(Array.from({ length: 10 }, (_, i) => row(`T${i + 1}`, at(15), (i + 1) * 10)), {});
    expect(landedDays(ten, ["2026-12-06"], SINCE)[0].tenth).toBe(90);
  });

  it("fewer than 5 measured cards: no slowest tenth, not a guess", () => {
    const d = landedDays(rows.slice(0, 4), ["2026-12-06"], SINCE)[0];
    expect(d.measured).toBe(4);
    expect(d.tenth).toBeNull();
    // a card with no done time doesn't count towards the 5
    const r = withGo([...rows.slice(0, 4), { ...row("T6", at(15), 5), done: null, doneToMergedMs: null }], {});
    expect(landedDays(r, ["2026-12-06"], SINCE)[0]).toMatchObject({ landed: 5, measured: 4, tenth: null });
  });

  it("a go before its done or after its merge is no go", () => {
    const odd = withGo([row("T1", at(15), 10), row("T2", at(15), 10)], { T1: at(14), T2: at(16) });
    expect(landedDays(odd, ["2026-12-06"], SINCE)[0].split).toEqual({ measured: 0, noGo: 0, badGo: 2, doneToGo: null, goToMain: null });
    // beside a card with a usable go and one with none: each counted apart
    const mixed = withGo([row("T1", at(15), 10), row("T2", at(15), 10), row("T3", at(15), 10)], { T1: at(14), T2: at(15, 4) });
    expect(landedDays(mixed, ["2026-12-06"], SINCE)[0].split).toEqual({ measured: 1, noGo: 1, badGo: 1, doneToGo: 4, goToMain: 6 });
  });

  it("v0.45.0 measures all six cards even though five merged before the previous tag", () => {
    // December 12 flow review, Eastern, first done / successful queue entry / main.
    const stamp = (time: string) => `2026-12-12T${time}-05:00`;
    const cards = [
      ["T655", "13:55:26", "13:56:27", "14:00:04"],
      ["T654", "14:02:44", "14:06:13", "14:09:14"],
      ["T658", "14:09:49", "14:12:48", "14:15:42"],
      ["T659", "14:17:07", "14:21:52", "14:24:29"],
      ["T661", "14:31:19", "14:33:13", "14:36:15"],
      ["T656", "14:27:29", "15:05:06", "15:14:01"],
    ].map(([code, d, g, m]) => ({ code, done: stamp(d), go: stamp(g), merged: stamp(m),
      doneToMergedMs: Date.parse(stamp(m)) - Date.parse(stamp(d)), rounds: code === "T656" ? 3 : 1 }));
    const tags = [
      { version: "v0.44.0", status: "tagged", at: stamp("14:53:51") },
      { version: "v0.45.0", status: "tagged", at: stamp("15:22:53") },
    ];
    expect(landedReleases(cards, tags, SINCE)[1]).toMatchObject({ measured: 1, minutes: 47, rounds: 3, tenth: null });
    const [previous, current] = landedReleases(cards, [{ ...tags[0], items: [] }, { ...tags[1], items: cards.map(c => c.code) }], SINCE);
    expect(previous.landed).toBe(0);
    expect(current).toEqual({ version: "v0.45.0", recorded: true, landed: 6, measured: 6, skipped: 0, minutes: 6, rounds: 1, tenth: 47,
      split: { measured: 6, noGo: 0, badGo: 0, doneToGo: 3, goToMain: 3 } });
  });

  it("per release, as per day", () => {
    const rel = landedReleases(rows, [{ version: "v1", status: "tagged", at: at(12) }, { version: "v2", status: "tagged", at: at(23) }], SINCE);
    expect(rel[1]).toMatchObject({ version: "v2", recorded: true, measured: 5, tenth: 100, split: { measured: 4, noGo: 1, badGo: 0, doneToGo: 8, goToMain: 12 } });
  });
});

describe("waitingNow: the live queue's cards past the limit", () => {
  const now = Date.parse(at(20));
  const queue = [
    { branch: "t1-a", codes: ["T1"], waiting: { on: "checks", since: at(18, 50) } }, // 70 min
    { branch: "t2-b", codes: ["T2"], waiting: { on: "pc", since: at(19, 30) } }, // 30 min: under
    { branch: "t3-c", codes: ["T3", "T4"], waiting: { on: "member", since: at(17), rung: true } }, // 180 min
    { branch: "t5-d", codes: ["T5"] }, // queued before T531: no wait kept
    // T550: a card queued by its decide, with no codes kept: named by its branch's card, not the decide's ID
    { branch: "feature/t318-thing", id: "D-T318-merge2", waiting: { on: "pc", since: at(18, 55) } }, // 65 min
  ];
  it("the cards whose wait began more than the limit ago, longest first, with what each waits on", () => {
    expect(waitingNow(queue, 60, now)).toEqual({ limit: 60, cards: [
      { code: "T3, T4", on: "member", since: at(17), mins: 180 },
      { code: "T1", on: "checks", since: at(18, 50), mins: 70 },
      { code: "T318", on: "pc", since: at(18, 55), mins: 65 },
    ] });
    expect(waitingNow(queue, 200, now).cards).toEqual([]);
    expect(waitingNow(null, 60, now)).toEqual({ limit: 60, cards: [] });
  });
  it("its words: one card, several, and zero says so plainly", () => {
    expect(waitingWords(waitingNow(queue.slice(0, 2), 60, now))).toBe(`Waiting now: 1 card, T1, 1${NB}h 10${NB}min, on its checks`);
    expect(waitingWords(waitingNow(queue.slice(0, 4), 60, now))).toBe(`Waiting now: 2 cards past the 1${NB}h limit: T3, T4 3${NB}h on its member’s fix · T1 1${NB}h 10${NB}min on its checks`);
    expect(waitingWords({ limit: 45, cards: [] })).toBe(`Waiting now: none past the 45${NB}min limit`);
  });
});

describe("readLanded and GET /api/landed: the log and the queue joined by card code", () => {
  const name = "gamma", root = path.join(dir, name), state = path.join(dir, "state", name);
  fs.mkdirSync(root + "/.ringmaster/metrics", { recursive: true });
  fs.mkdirSync(root + "/.ringmaster/stats", { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(root + "/.ringmaster/config.json", JSON.stringify({ name, landingStuckMins: 30 }));
  fs.writeFileSync(root + "/.ringmaster/releases.json", "[]");
  const events = [
    { at: "2026-12-05T13:00:00Z", kind: "launched", codes: ["T1", "T2"] },
    { at: at(16), kind: "pr", action: "merged", codes: ["T1"] },
    { at: at(16, 30), kind: "pr", action: "merged", codes: ["T2"] },
  ];
  fs.writeFileSync(root + "/.ringmaster/metrics/events.jsonl", events.map(e => JSON.stringify(e)).join("\n") + "\n");
  for (const c of ["T1", "T2"]) fs.writeFileSync(`${root}/.ringmaster/stats/${c}.rounds.jsonl`, JSON.stringify({ source: "done", to: at(15) }) + "\n");
  // T1 went through the queue (go 15:20, landed 16:00); T2 merged with no line (before the log, or by hand)
  fs.writeFileSync(state + "/landing-rounds.jsonl", JSON.stringify(round("landed", [{ code: "T1", queuedAt: at(15, 20) }], at(16))) + "\nnot json\n");
  const since = new Date(Date.now() - 45 * M).toISOString();
  fs.writeFileSync(state + "/held-merges.json", JSON.stringify([{ branch: "t7-x", codes: ["T7"], args: ["t7-x"], on: "landing", at: since, waiting: { on: "reviewer", since } }]));

  it("each card's go joined to its row by code; waiting now from the queue at the config's landingStuckMins", () => {
    const r = readLanded({ root, end: "2026-12-08" }) as LandedReply;
    expect(r.baseline.split).toEqual({ measured: 1, noGo: 1, badGo: 0, doneToGo: 20, goToMain: 40 });
    expect(r.baseline).toMatchObject({ measured: 2, minutes: 75, tenth: null });
    expect(r.waiting).toEqual({ limit: 30, cards: [{ code: "T7", on: "reviewer", since, mins: 45 }] });
  });

  it("no log and no queue: nothing split, none waiting", () => {
    fs.renameSync(state, state + "-gone");
    try {
      const r = readLanded({ root, end: "2026-12-08" }) as LandedReply;
      expect(r.baseline.split).toEqual({ measured: 0, noGo: 2, badGo: 0, doneToGo: null, goToMain: null });
      expect(r.waiting).toEqual({ limit: 30, cards: [] });
    } finally { fs.renameSync(state + "-gone", state); }
  });

  it("served with the rest of GET /api/landed", async () => {
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [root] }));
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] });
    try {
      const r = (await (await fetch(`http://localhost:${s.port}/api/landed?project=${name}&end=2026-12-08`)).json()) as LandedReply;
      expect(r.waiting.cards.map(c => c.code)).toEqual(["T7"]);
      expect(r.baseline.split.goToMain).toBe(40);
    } finally { await s.close(); }
  });
});

describe("the words beside done to main", () => {
  const sum = (o: Partial<LandedDay> = {}): LandedDay => ({ day: "2026-12-06", recorded: true, landed: 6, measured: 6, minutes: 22, rounds: 1.5, skipped: 0, tenth: 48, split: { measured: 6, noGo: 0, badGo: 0, doneToGo: 9, goToMain: 13 }, ...o });
  it("a release: the split and the slowest tenth, each saying so when it has nothing", () => {
    expect(releaseWords(sum())).toBe(`done to go 9${NB}min · go to main 13${NB}min · slowest tenth 48${NB}min`);
    expect(releaseWords(sum({ split: { measured: 4, noGo: 2, badGo: 0, doneToGo: 9, goToMain: 13 } }))).toBe(`done to go 9${NB}min · go to main 13${NB}min (2 cards with no go time left out) · slowest tenth 48${NB}min`);
    expect(releaseWords(sum({ measured: 3, tenth: null, split: { measured: 0, noGo: 3, badGo: 0, doneToGo: null, goToMain: null } })))
      .toBe("done to go and go to main not recorded yet: no card here landed through the queue’s log · slowest tenth needs 5 cards (3 so far)");
    // T550: a go outside done to merge reads "no usable go time", never "not recorded" or a figure
    expect(releaseWords(sum({ measured: 3, tenth: null, split: { measured: 0, noGo: 1, badGo: 2, doneToGo: null, goToMain: null } })))
      .toBe("done to go and go to main: no usable go time (2 cards’ go before their done or after their merge, 1 card with no go time) · slowest tenth needs 5 cards (3 so far)");
    expect(releaseWords(sum({ split: { measured: 4, noGo: 1, badGo: 1, doneToGo: 9, goToMain: 13 } })))
      .toBe(`done to go 9${NB}min · go to main 13${NB}min (1 card with no go time and 1 with no usable go time left out) · slowest tenth 48${NB}min`);
    expect(releaseWords(sum({ recorded: false }))).toBe("done to go, go to main and slowest tenth not recorded yet");
    expect(releaseWords(undefined)).toBe("done to go, go to main and slowest tenth not recorded yet");
  });
  it("a day in Month's readout: the split and the slowest tenth after done to main, left off when it has none", () => {
    expect(dayWords(sum())).toBe(`done to main 22${NB}min · 1.5${NB}rounds · 6 landed · done to go 9${NB}min · go to main 13${NB}min · slowest tenth 48${NB}min`);
    expect(dayWords(sum({ tenth: null, split: { measured: 0, noGo: 6, badGo: 0, doneToGo: null, goToMain: null } }))).toBe(`done to main 22${NB}min · 1.5${NB}rounds · 6 landed · done to go not recorded yet`);
    // T550: no measured card's go between its done and its merge
    expect(dayWords(sum({ tenth: null, split: { measured: 0, noGo: 4, badGo: 2, doneToGo: null, goToMain: null } }))).toBe(`done to main 22${NB}min · 1.5${NB}rounds · 6 landed · no usable go time`);
    expect(dayWords(sum({ tenth: null, split: { measured: 4, noGo: 0, badGo: 2, doneToGo: 9, goToMain: 13 } }))).toBe(`done to main 22${NB}min · 1.5${NB}rounds · 6 landed · done to go 9${NB}min · go to main 13${NB}min (2 with no usable go time left out)`);
  });
  it("Month's Done to main chart says waiting now", () => {
    const monthDay = (d: string) => ({ day: d, recorded: true, sessionHours: 2, peak: 1, tokens: { Opus: 100 }, cost: { Opus: 1 }, pmCost: 0, costPerHour: null, pricedHours: 0, flagged: false, ctxMedian: null, unpriced: 0, noProject: { sessionHours: 0, tokens: 0 }, cards: {} });
    const month = { end: "2026-12-06", days: ["2026-12-05", "2026-12-06"].map(monthDay), median: null, since: "2026-12-01", cards: [], cardCost: { median: null, p90: null, priced: 0, unknown: 0 }, cardsSince: "2026-12-01" } as unknown as MonthReply;
    const landed: LandedReply = { name: "ringmaster", today: "2026-12-06", since: SINCE, baseline: sum(), days: [sum({ day: "2026-12-05" }), sum()], releases: [], waiting: { limit: 60, cards: [{ code: "T1", on: "checks", since: at(18), mins: 70 }] } };
    const h = renderToStaticMarkup(createElement(MonthView, { data: month, landed }));
    // T550: on its own line, after the chart's note
    expect(h).toMatch(new RegExp(`<p[^>]*data-landed-waiting[^>]*>Waiting now: 1 card, T1, 1${NB}h 10${NB}min, on its checks\\.</p>`));
    expect(h).not.toMatch(/tenth from 5 cards\. Waiting now/);
    expect(h).toContain(`slowest tenth 48${NB}min`);
  });
});

describe("the test-run tile counts the landing queue's whole runs", () => {
  const H = (h: number) => new Date(Date.UTC(2026, 11, 6, h)).toISOString();
  const [, w] = windows([{ version: "v1", status: "tagged", at: H(1), items: [] }, { version: "v2", status: "tagged", at: H(23), items: [] }]);
  const run = (cmd: string, secs: number, label = "landing T1") => ({ at: H(12), machine: "pc", kind: "suite", label, cmd, secs, code: 0 });
  it("a landing run booked as its fast checks then its suite, in one command", () => {
    expect(isWholeSuite("sh -c pnpm typecheck && pnpm test:all", "pnpm test:all", "vitest run", "pnpm typecheck")).toBe(true);
    // ringmaster's own: no fast checks, the suite as is
    expect(isWholeSuite("sh -c pnpm test", "pnpm test", "vitest run", "")).toBe(true);
    // a suite that is itself a chain (another project's): the suite exactly as written
    expect(isWholeSuite("sh -c pnpm typecheck && pnpm test:all", "pnpm typecheck && pnpm test:all", "vitest run", "pnpm typecheck")).toBe(true);
    // still not: a targeted run, another chain
    expect(isWholeSuite("sh -c pnpm typecheck && pnpm test:all test/a.test.ts", "pnpm typecheck && pnpm test:all", "vitest run", "pnpm typecheck")).toBe(false);
    expect(isWholeSuite("sh -c pnpm install && pnpm test:all", "pnpm test:all", "vitest run", "pnpm typecheck")).toBe(false);
    expect(isWholeSuite("sh -c pnpm typecheck && pnpm test:all", "pnpm test:all", "vitest run", "")).toBe(false);
  });
  it("in the window's average", () => {
    const runs = [run("sh -c pnpm typecheck && pnpm test:all", 600), run("sh -c pnpm test:all", 400, "pr suite x"), run("sh -c pnpm exec vitest run test/a.test.ts", 5, "landing rerun T1")];
    expect(suiteOf(w, runs, "pnpm test:all", "vitest run", "pnpm typecheck")).toEqual({ avgSecs: 500, runs: 2 });
    expect(suiteOf(w, runs, "pnpm test:all", "vitest run")).toEqual({ avgSecs: 400, runs: 1 });
  });
});
