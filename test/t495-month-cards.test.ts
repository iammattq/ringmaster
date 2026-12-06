// T495: Month, part two. Cards finished per day and member cost per card (core/board/month.mjs cardsOf, readCards,
// readMonth), GET /api/month with `month=YYYY-MM`, and the screen's additions (board/src/metrics: the two card charts,
// the readout's cards, the month picker, the "not yet" lines), rendered statically.
process.env.TZ = "America/Toronto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import type { MonthReply } from "../core/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t495-month-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const { cardsOf, daysEnding, monthParam, monthWindow, percentile, readCards, readMonth } = await import("../core/board/month.mjs");
const { usageDaysDir } = await import("../core/board/usage-collect.mjs");
const { cardPartsOf, monthChoices, niceTop, p90Words, readoutOf, sampleMonth, shiftMonth, LAST_30 } = await import("../board/src/metrics/month-data");
const { MonthView, MonthPicker, NOT_YET } = await import("../board/src/metrics/Month");

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const done = (id: string, at: string, o: Record<string, unknown> = {}) => ({ id, text: id, at, finished: { by: "merge", at }, ...o });
const DAYS = daysEnding("2026-12-05");

describe("cardsOf: cards to days", () => {
  it("a finish at 00:06Z lands on the local day before; a closed card isn't counted", () => {
    const r = cardsOf([{ name: "sample", taken: [
      done("S1", "2026-12-05T00:06:00Z"),
      done("S2", "2026-12-05T15:00:00Z"),
      done("S3", "2026-12-05T16:00:00Z", { closed: { why: "x", at: "2026-12-05T16:00:00Z" } }),
      { id: "S4", text: "still going", at: "2026-12-05T10:00:00Z" },
    ], stats: {} }], DAYS);
    expect(r.cards.map((c: { id: string; day: string }) => [c.id, c.day])).toEqual([["S1", "2026-12-04"], ["S2", "2026-12-05"]]);
    expect(r.perDay).toEqual({ "2026-12-04": { sample: 1 }, "2026-12-05": { sample: 1 } });
  });

  it("no stats file: counted, cost null; a null cost: counted, out of median and p90", () => {
    const r = cardsOf([{ name: "sample", taken: [done("S1", "2026-12-01T15:00:00Z"), done("S2", "2026-12-01T16:00:00Z"), done("S3", "2026-12-01T17:00:00Z")],
      stats: { S2: { cost: null }, S3: { cost: 4 } } }], DAYS);
    expect(r.cards.map((c: { cost: number | null }) => c.cost)).toEqual([null, null, 4]);
    expect(r.perDay["2026-12-01"]).toEqual({ sample: 3 });
    expect(r.cardCost).toEqual({ median: 4, p90: null, priced: 1, unknown: 2 });
  });

  it("the same code in two projects is two cards", () => {
    const r = cardsOf([
      { name: "sample", taken: [done("T1", "2026-12-01T15:00:00Z")], stats: { T1: { cost: 2 } } },
      { name: "demo", taken: [done("T1", "2026-12-01T15:00:00Z")], stats: { T1: { cost: 6 } } },
    ], DAYS);
    expect(r.cards).toHaveLength(2);
    expect(r.perDay["2026-12-01"]).toEqual({ sample: 1, demo: 1 });
    expect(r.cardCost.median).toBe(4);
  });

  it("nearest-rank p90, and none under 10 priced cards", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([5, 1, 3], 90)).toBe(5);
    expect(percentile([], 90)).toBeNull();
    const taken = (n: number) => Array.from({ length: n }, (_, i) => done(`S${i + 1}`, "2026-12-02T15:00:00Z"));
    const stats = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`S${i + 1}`, { cost: i + 1 }]));
    expect(cardsOf([{ name: "s", taken: taken(9), stats: stats(9) }], DAYS).cardCost.p90).toBeNull();
    expect(cardsOf([{ name: "s", taken: taken(20), stats: stats(20) }], DAYS).cardCost.p90).toBe(18);
    expect(p90Words(null)).toBe("p90 needs 10 cards");
    expect(p90Words(18)).toBe("p90 $18.0");
  });

  it("cardsSince is the earliest finish in any project, inside the window or not; none finished: null", () => {
    const r = cardsOf([
      { name: "a", taken: [done("S1", "2026-12-01T15:00:00Z")], stats: {} },
      { name: "b", taken: [done("S9", "2026-09-10T15:00:00Z"), done("S8", "2026-10-01T15:00:00Z", { closed: { why: "x", at: "" } })], stats: {} },
    ], DAYS);
    expect(r.cardsSince).toBe("2026-09-10");
    expect(r.cards).toHaveLength(1);
    expect(cardsOf([{ name: "a", taken: [], stats: {} }], DAYS).cardsSince).toBeNull();
  });
});

describe("readCards, readMonth and GET /api/month", () => {
  const project = (name: string, taken: unknown, stats: Record<string, unknown> = {}) => {
    const root = path.join(dir, name);
    put(path.join(root, ".ringmaster", "config.json"), { name });
    if (taken !== undefined) put(path.join(root, ".ringmaster", "taken.json"), taken);
    for (const [id, s] of Object.entries(stats)) put(path.join(root, ".ringmaster", "stats", `${id}.json`), s);
    return { name, root };
  };

  it("reads only the window's stats files; a corrupt taken.json or stats file is logged and skipped", () => {
    const a = project("pa", [done("S1", "2026-12-01T15:00:00Z"), done("S2", "2026-12-01T16:00:00Z"), done("S3", "2026-10-01T16:00:00Z"), done("../x", "2026-12-01T16:00:00Z")],
      { S1: { id: "S1", cost: 3.5 }, S2: "{ not json", S3: { id: "S3", cost: 9 } });
    const b = project("pb", "{ broken");
    const log = vi.fn();
    const got = readCards([a, b], DAYS, log);
    expect(got[0].stats).toEqual({ S1: { id: "S1", cost: 3.5 } });
    expect(got[1]).toEqual({ name: "pb", taken: [], stats: {} });
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.map(c => c[0]).join("\n")).toMatch(/S2\.json can't be read[\s\S]*pb\/\.ringmaster\/taken\.json can't be read/);
    const r = cardsOf(got, DAYS);
    expect(r.cards.filter((c: { id: string }) => c.id !== "../x").map((c: { id: string; cost: number | null }) => [c.id, c.cost])).toEqual([["S1", 3.5], ["S2", null]]);
  });

  it("monthParam and a month's window: February has 28 days; the month under way ends today", () => {
    expect(["2026-02", "2026-13", "2026-2", "x", "2026-02-01"].map(monthParam)).toEqual(["2026-02", null, null, null, null]);
    expect(monthWindow("2026-02", "2026-12-05")).toEqual({ end: "2026-02-28", days: 28 });
    expect(monthWindow("2026-12", "2026-12-05")).toEqual({ end: "2026-12-05", days: 5 });
    const r = readMonth({ dir: path.join(dir, "nowhere"), month: "2026-02", projects: [] });
    expect(r.days.map((d: { day: string }) => d.day)).toEqual(Array.from({ length: 28 }, (_, i) => `2026-02-${String(i + 1).padStart(2, "0")}`));
    expect(r).toMatchObject({ month: "2026-02", end: "2026-02-28", cards: [], cardsSince: null });
  });

  it("the route: two projects answer together; `month=2026-02` gives 28 days; a bad month is a 400", async () => {
    const a = project("one", [done("S1", "2026-11-28T15:00:00Z"), done("S2", "2026-02-10T15:00:00Z")], { S1: { id: "S1", cost: 2 } });
    const b = project("two", [done("S1", "2026-11-28T18:00:00Z")], { S1: { id: "S1", cost: 6 } });
    put(dir + "/machine.json", { projects: [a.root, b.root] });
    put(path.join(usageDaysDir(), "2026-11-28.json"), { v: 1, rows: [] });
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] });
    try {
      const r = (await (await fetch(`http://localhost:${s.port}/api/month?end=2026-11-30`)).json()) as MonthReply;
      expect(r.days.find(d => d.day === "2026-11-28")!.cards).toEqual({ one: 1, two: 1 });
      expect(r.cardCost).toEqual({ median: 4, p90: null, priced: 2, unknown: 0 });
      expect(r.cardsSince).toBe("2026-02-10");
      const feb = (await (await fetch(`http://localhost:${s.port}/api/month?month=2026-02`)).json()) as MonthReply;
      expect(feb.days).toHaveLength(28);
      expect(feb.month).toBe("2026-02");
      expect(feb.cards!.map(c => [c.project, c.id, c.cost])).toEqual([["one", "S2", null]]);
      expect((await fetch(`http://localhost:${s.port}/api/month?month=2026-13`)).status).toBe(400);
      expect((await fetch(`http://localhost:${s.port}/api/month?month=x`)).status).toBe(400);
    } finally { await s.close(); }
  });
});

const fixture = JSON.parse(fs.readFileSync(new URL("../board/e2e/fixture/month-t471.json", import.meta.url), "utf8")) as MonthReply;
const html = (data: MonthReply = fixture, initial?: string) => renderToStaticMarkup(createElement(MonthView, { data, initial }));
const readout = (h: string) => /<p data-readout[^>]*>(.*?)<\/p>/.exec(h)![1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const figure = (h: string, id: string) => new RegExp(`<figure data-chart="${id}"[\\s\\S]*?</figure>`).exec(h)?.[0] ?? "";

describe("the card charts (Month.tsx)", () => {
  it("the fixture: synthetic cards, an outlier, one without stats and one with a null cost, none on days without a file", () => {
    expect(fixture.cards!.length).toBeGreaterThanOrEqual(30);
    expect(fixture.cards!.every(c => /^S\d+$/.test(c.id) && ["sample", "demo"].includes(c.project))).toBe(true);
    expect(fixture.cards!.filter(c => c.cost === null)).toHaveLength(2);
    expect(Math.max(...fixture.cards!.map(c => c.cost ?? 0))).toBeGreaterThan(5 * fixture.cardCost!.median!);
    const nofile = new Set(fixture.days.filter(d => !d.recorded).map(d => d.day));
    expect(fixture.cards!.some(c => nofile.has(c.day))).toBe(false);
    for (const d of fixture.days) expect(Object.values(d.cards ?? {}).reduce((a, n) => a + n, 0)).toBe(fixture.cards!.filter(c => c.day === d.day).length);
  });

  it("Cards finished: a column per day, the stack the fixture's total, a project legend", () => {
    const f = figure(html(), "cards");
    expect(f.match(/data-col="/g)).toHaveLength(30);
    expect(f.match(/data-bar="/g)!.length).toBe(fixture.days.reduce((a, d) => a + Object.keys(d.cards ?? {}).length, 0));
    expect(f).toContain(">sample<");
    expect(f).toContain(">demo<");
    expect(f).toContain("Cards are recorded from");
    // bar heights add up to the day's count on the chart's scale
    const day = fixture.days.find(d => Object.keys(d.cards ?? {}).length === 2)!;
    const hs = [...f.matchAll(new RegExp(`data-bar="${day.day}"[^>]*height="([\\d.]+)"`, "g"))].map(m => Number(m[1]));
    const n = Object.values(day.cards!).reduce((a, k) => a + k, 0);
    const top = 2 * Math.ceil(niceTop(Math.max(...fixture.days.map(d => Object.values(d.cards ?? {}).reduce((a, k) => a + k, 0)))) / 2);
    expect(hs.reduce((a, h) => a + h, 0)).toBeCloseTo((n / top) * 120, 0);
  });

  it("Cards finished: whole-card ticks, so the half line is a real count (round 1)", () => {
    const f = figure(html(), "cards");
    const labels = [...f.matchAll(/text-anchor="end"[^>]*>([^<]+)</g)].map(m => m[1]);
    expect(labels).toEqual(["0", "3", "6"]); // the fixture's busiest day has 3 cards: niceTop 5 would put the half line at 2.5
  });

  it("Member cost per card: a dot per priced card, median and p90 lines with their words, the cost-less counted in the note", () => {
    const f = figure(html(), "card-cost");
    expect(f.match(/data-card="/g)).toHaveLength(fixture.cardCost!.priced);
    expect(f).toContain("data-card-median");
    expect(f).toContain("data-card-p90");
    expect(f).toContain(`median $${fixture.cardCost!.median!.toFixed(2)}`);
    expect(f).toContain(`p90 $${fixture.cardCost!.p90!.toFixed(2)}`);
    expect(f).toContain("2 cards without a cost are counted in Cards finished, not drawn");
    const few = { ...fixture, cardCost: { ...fixture.cardCost!, p90: null } };
    expect(figure(html(few), "card-cost")).toContain("p90 needs 10 cards");
  });

  it("each dot sits on its finish day's column", () => {
    const h = html();
    const c = fixture.cards!.find(k => k.cost !== null)!;
    const f = figure(h, "card-cost");
    const col = new RegExp(`data-col="${c.day}" x="([\\d.]+)" y="[\\d.]+" width="([\\d.]+)"`).exec(f)!;
    const cx = Number(new RegExp(`data-card="${c.id}" data-day="${c.day}"[^>]*cx="([\\d.]+)"`).exec(f)![1]);
    expect(cx).toBeGreaterThanOrEqual(Number(col[1]));
    expect(cx).toBeLessThanOrEqual(Number(col[1]) + Number(col[2]));
  });

  it("a day's dots centre on the day, however many (round 1)", () => {
    const f = figure(html(), "card-cost");
    const days = new Set(fixture.cards!.filter(k => k.cost !== null).map(k => k.day));
    for (const day of days) {
      const col = new RegExp(`data-col="${day}" x="([\\d.]+)" y="[\\d.]+" width="([\\d.]+)"`).exec(f)!;
      const mid = Number(col[1]) + Number(col[2]) / 2;
      const cxs = [...f.matchAll(new RegExp(`data-day="${day}"[^>]*cx="([\\d.]+)"`, "g"))].map(m => Number(m[1]));
      const n = Math.min(5, cxs.length);
      expect(cxs.slice(0, n).reduce((a, x) => a + x, 0) / n).toBeCloseTo(mid, 0);
    }
  });

  it("the legend draws median and p90 in their own line's dash (round 1)", () => {
    const f = figure(html(), "card-cost");
    const dash = (attr: string) => new RegExp(`${attr}[^>]*stroke-dasharray="([^"]+)"`).exec(f)![1];
    const legend = [...f.matchAll(/data-dash="([^"]+)"/g)].map(m => m[1]);
    expect(legend).toEqual([dash("data-card-median"), dash("data-card-p90")]);
    expect(legend[0]).not.toBe(legend[1]);
  });

  it("a reply without cards (before T495) draws T471's five charts alone", () => {
    const { cards: _c, cardCost: _cc, cardsSince: _s, ...old } = fixture;
    expect(html(old as MonthReply).match(/data-chart="/g)).toHaveLength(5);
  });
});

describe("the readout's cards", () => {
  it("a day with cards: counts by project, costs highest first, those without a cost", () => {
    const day = fixture.cards!.find(c => c.cost === null)!.day;
    const mine = fixture.cards!.filter(c => c.day === day);
    const t = readout(html(fixture, day));
    expect(t).toContain(`${mine.length} card${mine.length === 1 ? "" : "s"}: `);
    expect(t).toContain(`${mine.filter(c => c.cost === null).length} without a cost`);
    const many = { ...fixture.days.find(d => d.day === "2026-11-28")!, cards: { sample: 2, demo: 1 } };
    const parts = cardPartsOf(many, [
      { id: "S4", project: "sample", day: "2026-11-28", cost: 3.1 }, { id: "S7", project: "demo", day: "2026-11-28", cost: 6.25 },
      { id: "S8", project: "sample", day: "2026-11-28", cost: null },
    ], "2026-11-10");
    expect(parts.map(p => p.text).join(" · ")).toBe("3 cards: sample 2, demo 1 · S7 $6.25, S4 $3.10 · 1 without a cost");
  });

  it("a busy day names its six costliest and counts the rest", () => {
    const cards = Array.from({ length: 9 }, (_, i) => ({ id: `S${i + 1}`, project: "sample", day: "2026-12-01", cost: i + 1 }));
    const parts = cardPartsOf({ ...fixture.days[0]!, day: "2026-12-01", cards: { sample: 9 } }, cards, "2026-11-01");
    expect(parts[1]!.text).toBe("S9 $9.00, S8 $8.00, S7 $7.00, S6 $6.00, S5 $5.00, S4 $4.00, 3 more");
  });

  it("a day before cards were recorded says so; a day after with none says none", () => {
    const before = fixture.days.find(d => d.recorded && d.day < fixture.cardsSince!)!;
    expect(readout(html(fixture, before.day))).toContain("cards not recorded yet");
    const none = fixture.days.find(d => d.recorded && d.day > fixture.cardsSince! && !Object.keys(d.cards ?? {}).length)!;
    expect(readout(html(fixture, none.day))).toContain("no cards finished");
    expect(readoutOf(none).some(p => p.key === "cards")).toBe(false); // T471's call: no cards asked, none shown
  });
});

describe("the month picker", () => {
  it("Last 30 days, then each month from today's back to the first day file's", () => {
    expect(monthChoices("2026-09-14", "2026-12-05")).toEqual([
      { value: LAST_30, label: "Last 30 days" },
      { value: "2026-12", label: "December 2026" }, { value: "2026-11", label: "November 2026" },
      { value: "2026-10", label: "October 2026" }, { value: "2026-09", label: "September 2026" },
    ]);
    expect(monthChoices("2025-12-30", "2026-01-02").map(c => c.value)).toEqual([LAST_30, "2026-01", "2025-12"]);
    expect(monthChoices(null, "2026-12-05").map(c => c.value)).toEqual([LAST_30, "2026-12"]);
    const h = renderToStaticMarkup(createElement(MonthPicker, { since: "2026-11-06", today: "2026-12-05", value: "2026-11", onChange: () => {} }));
    expect(h).toMatch(/<select[^>]*aria-label="Which days"/);
    expect(h).toMatch(/<option value="2026-11"[^>]*selected/);
  });

  it("a month asks for month=, the trailing window for end=, each cached apart", async () => {
    const asked: string[] = [];
    const reply = (u: string) => (u.includes("month=") ? sampleMonth(fixture, "2026-11", "2026-12-05") : fixture);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { asked.push(u); return new Response(JSON.stringify(reply(u))); }));
    try {
      const { monthOf } = await import("../board/src/api");
      await monthOf("2026-12-05", "2026-11");
      await monthOf("2026-12-05", "2026-11");
      await monthOf("2026-12-05");
      expect(asked).toEqual(["/api/month?month=2026-11", "/api/month?end=2026-12-05"]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("the footer names the window: the trailing 30 days, or the month picked", () => {
    expect(html()).toMatch(/data-month-window[^>]*>The trailing 30 days, /);
    const nov = sampleMonth(fixture, "2026-11", "2026-12-05");
    expect(nov.days).toHaveLength(30);
    expect(nov.days[0]!.day).toBe("2026-11-01");
    expect(nov.cards!.every(c => c.day.startsWith("2026-11"))).toBe(true);
    expect(html(nov)).toMatch(/data-month-window[^>]*>November 2026, /);
    const oct = sampleMonth(fixture, "2026-10", "2026-12-05");
    expect(oct.days).toHaveLength(31);
  });

  it("shiftMonth moves the cards' days and cardsSince with the rest", () => {
    const s = shiftMonth(fixture, "2026-12-07");
    expect(s.cardsSince).toBe("2026-11-12");
    expect(s.cards![0]!.day).not.toBe(fixture.cards![0]!.day);
    expect(s.days.find(d => d.day === s.cards![0]!.day)).toBeTruthy();
  });
});

describe("the not-yet lines", () => {
  it("all three show under the charts, on the trailing view and an earlier month", () => {
    for (const data of [fixture, sampleMonth(fixture, "2026-11", "2026-12-05")]) {
      const h = html(data);
      const list = /<ul data-not-yet[^>]*>([\s\S]*?)<\/ul>/.exec(h)![1]!;
      for (const t of NOT_YET) expect(list).toContain(t);
      expect(h.indexOf("data-not-yet")).toBeGreaterThan(h.lastIndexOf("data-chart="));
    }
    expect(NOT_YET[0]).toMatch(/^First pass by week: not yet\./);
    expect(NOT_YET[1]).toMatch(/^Share of the weekly limit: not yet\./);
    expect(NOT_YET[2]).toMatch(/^Experiment readouts: not yet\./);
  });
});
