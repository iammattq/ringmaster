// A task's stats in words on the Completed tab (T40), against the sample project's lines (e2e/fixture/state.json).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { duration, modelName, money, summary, tokensShort } from "../board/src/statsText";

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
  });
});
