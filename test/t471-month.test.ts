// T471: the Month screen. The days from the daily rows (core/board/month.mjs), GET /api/month, the screen's numbers
// (board/src/metrics/month-data.ts) and its readout's words (board/src/metrics/Month.tsx, rendered statically).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import type { Completed, DoneLine, MonthDay, MonthReply } from "../core/types";
/** T541: Metrics takes the Releases page's data (Completed); a project with these lines and no release yet */
const done = (lines: DoneLine[]): Completed => ({ releases: [], lines, stats: { releases: 0, averageGapDays: null, unreleased: 0, placed: 0, total: lines.length } });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t471-month-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const { dayOf, daysOf, daysEnding, dayParam, familyOf, median, readMonth } = await import("../core/board/month.mjs");
const { usageDaysDir } = await import("../core/board/usage-collect.mjs");
const { costPoint, ctxWords, defaultDay, readoutOf, shiftMonth, ticks, xAxis, PAD_L } = await import("../board/src/metrics/month-data");
const { MonthView } = await import("../board/src/metrics/Month");
const { Metrics } = await import("../board/src/metrics/Metrics");

type Row = Record<string, unknown>;
const range = (a: number, n: number) => Array.from({ length: n }, (_, i) => a + i);
/** A row: a Claude Opus session of project "sample", member eng1, on 2026-12-01, priced. */
const row = (o: Row = {}): Row => ({
  day: "2026-12-01", agent: "claude", session: "s1", project: "sample", member: "eng1", card: "S1", model: "claude-opus-4-5",
  tokens: { input: 10, output: 20, cacheRead: 900, cacheWrite5m: 70, cacheWrite1h: 0 }, cost: 1, pricesAt: "2026-11-03", slots: [72], replies: 4, ctx: { 100000: 4 }, ...o,
});

describe("dayOf: one day's numbers from its rows", () => {
  it("a session with two model rows counts its slots once; session-hours sum over sessions", () => {
    const d = dayOf("2026-12-01", [
      row({ slots: range(60, 12) }),
      row({ model: "claude-haiku-4-5", slots: range(66, 12) }), // 6 slots shared with its Opus row
      row({ session: "s2", slots: range(60, 6) }),
    ]);
    expect(d.sessionHours).toBe(3 + 1); // s1: slots 60–77 (18) = 3 h; s2: 1 h
    expect(d.recorded).toBe(true);
  });

  it("peak: the most distinct sessions in one slot, a session's two model rows counted once", () => {
    const d = dayOf("2026-12-01", [
      row({ slots: [10, 11] }), row({ model: "claude-haiku-4-5", slots: [11] }),
      row({ session: "s2", slots: [11, 12] }), row({ session: "s3", agent: "codex", model: "gpt-codex", cost: null, slots: [11] }),
      row({ session: "s4", slots: [12] }),
    ]);
    expect(d.peak).toBe(3);
  });

  it("context: the median reply's bucket; on an even count the lower middle reply", () => {
    // 4 replies: 2 in 60k, 2 in 100k → the lower middle (the 2nd) is in 60k
    expect(dayOf("x", [row({ ctx: { 60000: 2 } }), row({ session: "s2", ctx: { 100000: 2 } })]).ctxMedian).toEqual([60000, 80000]);
    // 5 replies: the 3rd is in 100k
    expect(dayOf("x", [row({ ctx: { 60000: 2 } }), row({ session: "s2", ctx: { 100000: 3 } })]).ctxMedian).toEqual([100000, 150000]);
    expect(dayOf("x", [row({ ctx: { 1000000: 1 } })]).ctxMedian).toEqual([1000000, null]);
    expect(dayOf("x", []).ctxMedian).toBeNull();
  });

  it("Codex and Gemini rows: tokens counted, their cost null, out of cost per session-hour, their replies counted as unpriced", () => {
    const d = dayOf("2026-12-01", [
      row({ slots: range(0, 30), cost: 30 }), // 5 h at $30
      row({ session: "c1", agent: "codex", model: "gpt-codex", cost: null, slots: range(30, 30), replies: 7 }),
      row({ session: "g1", agent: "gemini", model: "gemini-pro", cost: null, slots: range(60, 6), replies: 2 }),
    ]);
    expect(d.tokens).toEqual({ Opus: 1000, Codex: 1000, Gemini: 1000 });
    expect(d.cost).toEqual({ Opus: 30, Codex: null, Gemini: null });
    expect(d.unpriced).toBe(9);
    expect(d.sessionHours).toBe(11);
    expect(d.pricedHours).toBe(5);
    expect(d.costPerHour).toBe(6); // $30 ÷ the priced rows' 5 h, not ÷ 11 h
  });

  it("a row with no project lands in noProject (session-hours and tokens), and still counts in the day's totals", () => {
    const d = dayOf("2026-12-01", [row({ slots: range(0, 6) }), row({ session: "x", project: null, member: null, card: null, slots: range(0, 12) })]);
    expect(d.noProject).toEqual({ sessionHours: 2, tokens: 1000 });
    expect(d.sessionHours).toBe(3);
    expect(d.tokens.Opus).toBe(2000);
  });

  it("a row with a project but no member lands in noProject too, and still counts in the totals", () => {
    const d = dayOf("2026-12-01", [row({ slots: range(0, 6) }), row({ session: "x", member: null, card: null, slots: range(0, 12) })]);
    expect(d.noProject).toEqual({ sessionHours: 2, tokens: 1000 });
    expect(d.sessionHours).toBe(3);
    expect(d.memberCost).toBe(1);
  });

  it("the PM's cost apart from the members'; a model family with priced and unpriced rows keeps the priced sum", () => {
    const d = dayOf("x", [row({ member: "pm", card: null, cost: 2 }), row({ session: "s2", cost: 3 }), row({ session: "s3", cost: null })]);
    expect([d.pmCost, d.memberCost, d.cost.Opus, d.unpriced]).toEqual([2, 3, 5, 4]);
  });

  it("no file: not recorded, all zero", () => {
    expect(dayOf("2026-12-01", null)).toMatchObject({ recorded: false, sessionHours: 0, peak: 0, costPerHour: null, unpriced: 0, tokens: {} });
  });

  it("model families: Claude's by name, Codex's and Gemini's by agent", () => {
    expect(["claude-opus-4-5", "claude-fable-5-2", "claude-sonnet-4-5", "claude-haiku-4-5", "claude-x"].map(model => familyOf({ agent: "claude", model }))).toEqual(["Opus", "Fable", "Sonnet", "Haiku", "Other"]);
    expect([familyOf({ agent: "codex", model: "gpt-5" }), familyOf({ agent: "gemini", model: null })]).toEqual(["Codex", "Gemini"]);
  });
});

describe("daysOf: the window, its median and flags", () => {
  // each day: `h` priced hours of one session at `rate` dollars an hour
  const day = (h: number, rate: number, o: Row = {}) => [row({ slots: range(0, Math.round(h * 6)), cost: h * rate, ...o })];
  const window = (spec: Record<string, Row[] | null>, end = "2026-12-05", days = 5) => daysOf((d: string) => spec[d] ?? null, { end, days });

  it("a day under 5 priced session-hours has no cost per session-hour and is out of the median, whatever its rate", () => {
    const w = window({ "2026-12-01": day(5, 6), "2026-12-02": day(29 / 6, 100), "2026-12-03": day(6, 8), "2026-12-04": day(10, 7) });
    const short = w.days.find((d: MonthDay) => d.day === "2026-12-02")!;
    expect(short.pricedHours).toBeCloseTo(4.83, 2);
    expect(short.costPerHour).toBeNull();
    expect(short.flagged).toBe(false);
    expect(w.days.find((d: MonthDay) => d.day === "2026-12-01")!.costPerHour).toBe(6); // exactly 5 h counts
    expect(w.median).toBe(7); // of 6, 7, 8: the short day's 100 left out
  });

  it("flagged: above 1.5 times the median; it names its main model and its top card, an unflagged day neither", () => {
    const w = window({
      "2026-12-01": day(10, 6), "2026-12-02": day(10, 6), "2026-12-03": day(10, 6),
      "2026-12-04": [row({ slots: range(0, 60), cost: 40, card: "S7" }), row({ session: "s2", model: "claude-fable-5-2", slots: range(0, 60), cost: 80, card: "S8" }),
        row({ session: "s3", model: "claude-fable-5-2", slots: range(0, 60), cost: 30, card: "S7" })],
      "2026-12-05": day(10, 9), // exactly 1.5 × 6: not above
    });
    // 12-04: $150 over three sessions of 10 h each → $5
    const d4 = w.days.find((d: MonthDay) => d.day === "2026-12-04")!;
    expect(d4.costPerHour).toBe(5);
    expect(w.median).toBe(6);
    expect(w.days.filter((d: MonthDay) => d.flagged)).toEqual([]);
    expect(w.days.find((d: MonthDay) => d.day === "2026-12-05")!.mainModel).toBeUndefined();

    const w2 = window({
      "2026-12-01": day(10, 6), "2026-12-02": day(10, 6), "2026-12-03": day(10, 6),
      "2026-12-04": [row({ slots: range(0, 30), cost: 40, card: "S7" }), row({ session: "s2", model: "claude-fable-5-2", slots: range(0, 30), cost: 50, card: "S8" }),
        row({ session: "s3", model: "claude-fable-5-2", slots: range(0, 30), cost: 60, card: "S7" })],
    });
    const f = w2.days.find((d: MonthDay) => d.day === "2026-12-04")!;
    expect(f.costPerHour).toBe(10); // $150 ÷ 15 h
    expect(w2.median).toBe(6);
    expect(f.flagged).toBe(true);
    expect(f.mainModel).toBe("Fable"); // $110 against Opus's $40
    expect(f.topCard).toEqual({ id: "S7", cost: 100 }); // S7's $40 + $60 against S8's $50
  });

  it("the window: the days ending on `end`, oldest first, across a month's end", () => {
    expect(daysEnding("2026-12-02", 4)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(daysEnding("2026-12-05")).toHaveLength(30);
    expect(daysEnding("2026-12-05")[0]).toBe("2026-11-06");
  });

  it("median: the middle, or the mean of the two middles", () => {
    expect([median([3, 1, 2]), median([4, 1, 3, 2]), median([])]).toEqual([2, 2.5, null]);
  });
});

describe("readMonth and GET /api/month", () => {
  const days = (sub: string, files: Record<string, unknown>) => {
    const d = path.join(dir, sub);
    fs.mkdirSync(d, { recursive: true });
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, f), typeof v === "string" ? v : JSON.stringify(v));
    return d;
  };

  it("`end` gives the 30 days ending there; a missing day is not recorded; a corrupt day file is logged and skipped, not fatal", () => {
    const d = days("read", {
      "2026-10-01.json": { v: 1, rows: [row({ day: "2026-10-01" })] }, // before the window: only `since`
      "2026-11-20.json": { v: 1, rows: [row({ day: "2026-11-20", slots: range(0, 36), cost: 42 })] },
      "2026-11-21.json": "{ not json",
      "2026-11-22.json": { v: 1 },
      "cursor.json": { files: {} },
    });
    const log = vi.fn();
    const r = readMonth({ dir: d, end: "2026-11-30", log });
    expect(r.end).toBe("2026-11-30");
    expect(r.days.map((x: MonthDay) => x.day)).toEqual(daysEnding("2026-11-30"));
    expect(r.since).toBe("2026-10-01");
    const by = (k: string) => r.days.find((x: MonthDay) => x.day === k)!;
    expect(by("2026-11-20")).toMatchObject({ recorded: true, sessionHours: 6, costPerHour: 7 });
    expect(by("2026-11-21").recorded).toBe(false);
    expect(by("2026-11-22").recorded).toBe(false);
    expect(by("2026-11-23").recorded).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]![0]).toMatch(/2026-11-21\.json can't be read/);
    expect(r.median).toBe(7);
  });

  it("a file that parses but has a bad row (slots: 5) is logged and its day not recorded; the rest still answer", () => {
    const d = days("badrow", {
      "2026-11-20.json": { v: 1, rows: [row({ day: "2026-11-20", slots: range(0, 36), cost: 42 })] },
      "2026-11-21.json": { v: 1, rows: [row({ day: "2026-11-21", slots: 5 })] },
    });
    const log = vi.fn();
    const r = readMonth({ dir: d, end: "2026-11-30", log });
    const by = (k: string) => r.days.find((x: MonthDay) => x.day === k)!;
    expect(by("2026-11-20")).toMatchObject({ recorded: true, sessionHours: 6 });
    expect(by("2026-11-21")).toMatchObject({ recorded: false, sessionHours: 0 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toMatch(/2026-11-21\.json has a bad row/);
  });

  it("no folder at all: 30 days not recorded, no `since`", () => {
    const r = readMonth({ dir: path.join(dir, "nowhere"), end: "2026-12-05" });
    expect(r.days).toHaveLength(30);
    expect(r.days.every((x: MonthDay) => !x.recorded)).toBe(true);
    expect(r.since).toBeNull();
  });

  it("dayParam: only a real YYYY-MM-DD", () => {
    expect(["2026-12-05", "2026-02-30", "2026-12-5", "x", ""].map(dayParam)).toEqual(["2026-12-05", null, null, null, null]);
  });

  it("the route answers from the machine's day files; a bad `end` is a 400; another site can't read it", async () => {
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [] }));
    const d = usageDaysDir();
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "2026-11-28.json"), JSON.stringify({ v: 1, rows: [row({ day: "2026-11-28" })] }));
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] });
    try {
      const r = await fetch(`http://localhost:${s.port}/api/month?end=2026-11-30`);
      expect(r.status).toBe(200);
      const body = (await r.json()) as MonthReply;
      expect(body.end).toBe("2026-11-30");
      expect(body.days).toHaveLength(30);
      expect(body.days.filter(x => x.recorded).map(x => x.day)).toEqual(["2026-11-28"]);
      expect((await fetch(`http://localhost:${s.port}/api/month?end=2026-13-01`)).status).toBe(400);
      expect((await fetch(`http://localhost:${s.port}/api/month`)).status).toBe(200);
      expect((await fetch(`http://localhost:${s.port}/api/month`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    } finally { await s.close(); }
  });
});

const fixture = JSON.parse(fs.readFileSync(new URL("../board/e2e/fixture/month-t471.json", import.meta.url), "utf8")) as MonthReply;

describe("the screen's numbers (month-data.ts)", () => {
  it("one x for a day in every chart: columns side by side, bars centred in them", () => {
    const x = xAxis(358, 30);
    expect(x.col(0)).toBe(PAD_L);
    expect(x.bar(3) + x.bw / 2).toBeCloseTo(x.mid(3), 6);
    expect(x.col(29) + x.step).toBeCloseTo(358 - 28, 6);
  });

  it("ticks every 7 days, the last day always one", () => {
    expect(ticks(30)).toEqual([1, 8, 15, 22, 29]);
  });

  it("shiftMonth moves every day so the last is `end`", () => {
    const s = shiftMonth(fixture, "2027-01-10");
    expect(s.days.at(-1)!.day).toBe("2027-01-10");
    expect(s.days[0]!.day).toBe("2026-12-12");
    expect(s.end).toBe("2027-01-10");
  });

  it("a day under 5 h is drawn hollow at its own ratio; a day with no priced use isn't drawn", () => {
    const base = fixture.days.find(d => d.recorded && d.costPerHour === null)!;
    expect(costPoint(base)).toMatchObject({ hollow: true });
    expect(costPoint({ ...base, pricedHours: 0 })).toBeNull();
  });

  it("the default day is the last with a file", () => {
    const days = fixture.days.map((d, i) => (i >= 28 ? { ...d, recorded: false } : d));
    expect(defaultDay(days)).toBe(27);
  });

  it("context words", () => {
    expect([ctxWords([100000, 150000]), ctxWords([1000000, null]), ctxWords([0, 10000])]).toEqual(["100k–150k", "1M+", "0k–10k"]);
  });
});

describe("the readout (Month.tsx)", () => {
  const html = (initial?: string, data = fixture) => renderToStaticMarkup(createElement(MonthView, { data, initial }));
  const readout = (h: string) => /<p data-readout[^>]*>(.*?)<\/p>/.exec(h)![1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  it("the fixture holds what the captures show: one flagged day, three under 5 h, two without a file", () => {
    expect(fixture.days).toHaveLength(30);
    expect(fixture.days.filter(d => d.flagged)).toHaveLength(1);
    expect(fixture.days.filter(d => d.recorded && d.costPerHour === null)).toHaveLength(3);
    expect(fixture.days.filter(d => !d.recorded)).toHaveLength(2);
  });

  it("a flagged day's words: its cost per session-hour, main model and top card, and its counts", () => {
    const f = fixture.days.find(d => d.flagged)!;
    const t = readout(html(f.day));
    expect(t).toContain(`$${f.costPerHour!.toFixed(1)}/session-h · flagged: ${f.mainModel}, ${f.topCard!.id} $${Math.round(f.topCard!.cost)}`);
    expect(t).toContain(`${f.peak} peak · ${Math.round(f.sessionHours * 10) / 10} session-h`);
    expect(t).toMatch(/\d+k–\d+k context/);
    expect(t).toMatch(/Opus [\d.]+[MB]/);
    expect(readoutOf(f).find(p => p.key === "perHour")!.tone).toBe("flag");
  });

  it("a day without a file says so; a day under 5 h says it's out; no-project and unpriced counts show", () => {
    expect(readout(html(fixture.days.find(d => !d.recorded)!.day))).toMatch(/No record for this day$/);
    const short = fixture.days.find(d => d.recorded && d.costPerHour === null)!;
    expect(readout(html(short.day))).toContain("under 5 priced session-h: out of cost per session-h");
    const loose = fixture.days.find(d => d.noProject.sessionHours > 0 && d.unpriced > 0)!;
    const t = readout(html(loose.day));
    expect(t).toMatch(/no project: [\d.]+ session-h, [\d.]+[kMB]? tokens/);
    expect(t).toContain(`${loose.unpriced} unpriced replies, out of cost`);
  });

  it("opens on the last day with a file; draws five charts with a column per day; the median line's words", () => {
    const h = html();
    const last = fixture.days.at(-1)!;
    expect(readout(h).startsWith(new Date(last.day + "T12:00:00").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" }))).toBe(true);
    // T471's five, then T495's two card charts (the fixture carries cards since T495)
    expect(h.match(/data-chart="/g)).toHaveLength(7);
    expect(h.match(/data-col="/g)).toHaveLength(210);
    expect(h).toContain(`median $${fixture.median!.toFixed(2)} · flag above $${(fixture.median! * 1.5).toFixed(2)}`);
    expect(h.match(/data-flagged="true"/g)).toHaveLength(1);
    expect(h.match(/data-hollow="true"/g)).toHaveLength(3);
  });

  it("a hollow point above every solid one sets the scale, so it isn't pinned to the top line", () => {
    const i = fixture.days.findIndex(d => d.recorded && d.costPerHour === null && d.pricedHours > 0);
    const short = fixture.days[i]!;
    const data = { ...fixture, days: fixture.days.map((d, k) => (k === i ? { ...d, cost: { Opus: short.pricedHours * 90 } } : d)) };
    const cy = Number(new RegExp(`data-point="${short.day}"[^>]*cy="([\\d.]+)"`).exec(html(undefined, data))![1]);
    expect(cy).toBeCloseTo(8 + 120 * 0.1, 0); // $90 on a $100 scale: TOP 8 + a tenth of the 120 px plot, not pinned at 8
  });

  it("the context axis's bottom label reads 0, not 0k", () => {
    const ctx = /<figure data-chart="context"[\s\S]*?<\/figure>/.exec(html())![0];
    expect(ctx).toMatch(/>0<\/text>/);
    expect(ctx).not.toContain(">0k<");
  });

  it("no day files: says so, no charts", () => {
    const empty = { ...fixture, since: null, median: null, days: fixture.days.map(d => ({ ...d, recorded: false })) };
    const h = html(undefined, empty);
    expect(h).toContain('data-month="empty"');
    expect(h).not.toContain("data-chart");
  });

  it("Metrics shows Releases | Month, on Releases", () => {
    const h = renderToStaticMarkup(createElement(Metrics, { list: [], completed: done([]) }));
    expect(h).toMatch(/Releases[\s\S]*Month/);
    expect(h).toContain("No release has metrics yet");
  });
});
