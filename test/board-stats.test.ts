// A task's stats in words on the Completed tab (T40), against the sample project's lines (e2e/fixture/state.json).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { duration, modelName, money, summary, totalsLine, tokensShort } from "../board/src/statsText";

const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../board/e2e/fixture/state.json"), "utf8"));
const line = (id: string) => fixture.completed.lines.find((l: { id: string }) => l.id === id);

describe("stats in words", () => {
  it("says times, tokens and money briefly", () => {
    expect([duration(40_000), duration(35 * 60_000), duration(130 * 60_000), duration(60 * 60_000)]).toEqual(["40s", "35m", "2h 10m", "1h 0m"]);
    expect([tokensShort(312), tokensShort(820_400), tokensShort(4_399_592)]).toEqual(["312", "820k", "4.4M"]);
    expect([money(0.04), money(8.294), money(12.4), money(null)]).toEqual(["$0.04", "$8.29", "$12", "cost unknown"]);
    expect([modelName("claude-opus-5-5"), modelName("claude-fable-5-2"), modelName("claude-nova-1"), modelName("gpt-x")]).toEqual(["Opus 5.5", "Fable 5.2", "Nova 1", "gpt-x"]);
  });

  it("gives the sample's card lines and totals (what the sample checks look for)", () => {
    expect(summary(line("F14").stats)).toBe("2h 10m · 4.4M tokens · $4.29");
    expect(summary(line("F13").stats)).toBe("48m · 1.4M tokens · cost unknown");
    expect(totalsLine(fixture.completed.unreleasedTotals)).toBe("2 tasks · 2h 58m (1h 57m active) · 5.8M tokens · $4.29+ · 1 cost unknown");
    expect(totalsLine(fixture.completed.releases[0].totals)).toBe("2 tasks · 3h 47m (2h 18m active) · 25.3M tokens · $16");
    expect(totalsLine({ tasks: 1, wallMs: 0, activeMs: 0, tokens: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0 }, cost: 0, costUnknown: 1 })).toBe("1 task · 0s (0s active) · 1 tokens · 1 cost unknown");
  });
});
