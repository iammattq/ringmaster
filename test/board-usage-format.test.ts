// T184: the usage popover's words (board/src/usage.ts), as Omarchy's agents panel writes them.
import { describe, expect, it } from "vitest";
import { agentsOf, dayLabel, duration, limitsAgeText, limitsAt, parseUsage, percentText, resetText, tokens, agentTops, updatedText, usageLabel, type Usage, type UsageRecord } from "../board/src/usage";

const NOW = new Date(2026, 10, 25, 14, 0, 0).getTime(); // Wed 25 Nov, 2 pm local
const at = (ms: number) => new Date(NOW + ms).toISOString();
const H = 3600_000, M = 60_000;
const rec = (o: Partial<UsageRecord> = {}): UsageRecord => ({ name: "Claude Code", tier: "Max 20x", note: null, updatedAt: at(-5 * M), limits: [], days: [], ...o });

describe("percentText", () => {
  it("rounds to a whole percent", () => {
    expect([0, 0.004, 0.67, 0.905, 1, 1.03].map(percentText)).toEqual(["0%", "0%", "67%", "91%", "100%", "103%"]);
  });
});

describe("the reset countdown", () => {
  it("is Omarchy's: days and hours, hours and minutes, minutes (at least 1)", () => {
    expect(duration(2 * 24 * H + 3 * H + 20 * M)).toBe("2d 3h");
    expect(duration(2 * H + 10 * M + 30_000)).toBe("2h 10m");
    expect(duration(5 * M)).toBe("5m");
    expect(duration(10_000)).toBe("1m");
  });
  it("says Resets in …, nothing with no reset or one past", () => {
    expect(resetText(at(2 * H + 10 * M), NOW)).toBe("Resets in 2h 10m");
    expect(resetText(null, NOW)).toBe("");
    expect(resetText(at(-M), NOW)).toBe("");
  });
});

describe("updatedText", () => {
  it("says how long ago, live under an hour", () => {
    expect(updatedText(at(-20_000), NOW)).toEqual({ text: "Updated just now", stale: false });
    expect(updatedText(at(-12 * M), NOW)).toEqual({ text: "Updated 12m ago", stale: false });
    expect(updatedText(at(-60 * M), NOW)).toEqual({ text: "Updated 1h 0m ago", stale: false });
  });
  it("says it isn't current past an hour, or with no time", () => {
    expect(updatedText(at(-(2 * H + 5 * M)), NOW)).toEqual({ text: "Last updated 2h 5m ago, not current", stale: true });
    expect(updatedText(null, NOW)).toEqual({ text: "Not updated", stale: true });
  });
});

describe("limitsAgeText (T203)", () => {
  const weekly = [{ title: "Weekly", percent: 0.4, resetsAt: null }];
  it("says how old kept limits are past 15 minutes, nothing before", () => {
    expect(limitsAgeText(rec({ limits: weekly, limitsAt: at(-40 * M) }), NOW)).toBe("Limits from 40m ago");
    expect(limitsAgeText(rec({ limits: weekly, limitsAt: at(-10 * M) }), NOW)).toBe("");
  });
  it("says nothing with no limits or no time (an older server, a fixture)", () => {
    expect(limitsAgeText(rec({ limits: [], limitsAt: at(-40 * M) }), NOW)).toBe("");
    expect(limitsAgeText(rec({ limits: weekly }), NOW)).toBe("");
  });
});

describe("tokens", () => {
  it("is Omarchy's count", () => {
    expect([12, 3188, 447_371_984, 2_463_522_668].map(tokens)).toEqual(["12", "3.2K", "447.4M", "2.5B"]);
  });
});

describe("dayLabel", () => {
  it("is Today for today, else the weekday", () => {
    expect(dayLabel("2026-11-25", NOW)).toBe("Today");
    expect(dayLabel("2026-11-24", NOW)).toBe("Tue");
    expect(dayLabel("2026-11-19", NOW)).toBe("Thu");
  });
});

describe("limits and the icon's ring", () => {
  const usage: Usage = {
    claude: rec({ limits: [{ title: "Weekly", percent: 0.67, resetsAt: at(2 * 24 * H) }, { title: "Fable Weekly", percent: 0.13, resetsAt: at(2 * 24 * H) }] }),
    codex: rec({ name: "Codex", limits: [{ title: "Session", percent: 0.95, resetsAt: at(30 * M) }] }),
  };
  it("a window that reset since the record was read reads 0%, no reset", () => {
    expect(limitsAt(usage.codex!, NOW + 31 * M)).toEqual([{ title: "Session", percent: 0, resetsAt: null }]);
  });
  it("each agent's ring is its own fullest limit, until it resets (T349)", () => {
    expect(agentTops(usage, NOW)).toEqual([
      { key: "claude", agent: "Claude Code", limit: usage.claude!.limits[0] },
      { key: "codex", agent: "Codex", limit: usage.codex!.limits[0] },
    ]);
    expect(agentTops(usage, NOW + 31 * M).map(t => t.limit?.percent)).toEqual([0.67, 0]);
    expect(agentTops({ claude: null, codex: usage.codex }, NOW).map(t => t.key)).toEqual(["codex"]);
    expect(agentTops({ claude: rec({ limits: [] }), codex: null }, NOW)).toEqual([{ key: "claude", agent: "Claude Code", limit: null }]);
    expect(agentTops({ claude: null, codex: null }, NOW)).toEqual([]);
    expect(agentTops(null, NOW)).toEqual([]);
  });
  it("the button's label names each agent's ring (T349)", () => {
    expect(usageLabel(agentTops(usage, NOW))).toBe("Usage: Claude Code 67% of weekly, Codex 95% of session");
    expect(usageLabel(agentTops({ claude: null, codex: usage.codex }, NOW))).toBe("Usage: Codex 95% of session");
    expect(usageLabel(agentTops({ claude: rec({ limits: [] }), codex: usage.codex }, NOW))).toBe("Usage: Claude Code no limits, Codex 95% of session");
  });
  it("the agents are those with a record, Claude first", () => {
    expect(agentsOf(usage).map(a => a.key)).toEqual(["claude", "codex"]);
    expect(agentsOf({ claude: null, codex: usage.codex }).map(a => a.key)).toEqual(["codex"]);
    expect(agentsOf(null)).toEqual([]);
  });
});

describe("parseUsage", () => {
  it("keeps records, nulls anything else", () => {
    const r = rec();
    expect(parseUsage({ claude: r, codex: { limits: "x" } })).toEqual({ claude: r, codex: null, gemini: null });
    expect(parseUsage(null)).toBeNull();
    expect(parseUsage({ ok: false, error: "no such endpoint" })).toEqual({ claude: null, codex: null, gemini: null });
  });
});
