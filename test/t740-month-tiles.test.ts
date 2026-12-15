import { describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { comparison, dailyMedian } from "../board/src/metrics/MonthTiles";
import { MonthView } from "../board/src/metrics/Month";
import type { MonthReply } from "../core/types";
import fixture from "../board/e2e/fixture/month-t471.json";

describe("Month's daily comparisons", () => {
  it("omits missing observations, includes zero and averages the middle pair", () => {
    expect(dailyMedian([null])).toBeNull();
    expect(dailyMedian([5, null, 0, 1])).toBe(1);
    expect(dailyMedian([98, 0, null, 33, 32])).toBe(32.5);
  });

  it("rounds relative changes and avoids undefined percentages", () => {
    expect(comparison(150, 32.5)).toBe("+362%");
    expect(comparison(7, 32.5)).toBe("−78%");
    expect(comparison(55, 55)).toBe("At median");
    expect(comparison(null, 20)).toBeNull();
    expect(comparison(20, null)).toBeNull();
    expect(comparison(0, 0)).toBe("At median");
    expect(comparison(3, 0)).toBe("Above median");
  });

  it("keeps cards independent of usage coverage, including unknown costs and recorded zeros", () => {
    const days = fixture.days.slice(0, 3).map((d, i) => ({
      ...d, recorded: i !== 1, cards: i === 1 ? { sample: 1 } : {},
    }));
    const data = { ...fixture, days, cardsSince: days[1]!.day,
      cards: [{ day: days[1]!.day, project: "sample", id: "S1", cost: null }] } as MonthReply;
    const render = (i: number) => renderToStaticMarkup(createElement(MonthView, { data, initial: days[i]!.day }))
      .split('class="month-day"')[1]!.split('role="group"')[0]!;
    expect(render(0)).toContain("— cards completed");
    expect(render(1)).toContain("1 card completed");
    expect(render(1)).toContain("1 without a cost");
    expect(render(1)).toContain("No record for this day");
    expect(render(2)).toContain("0 cards completed");
    expect(render(2)).toContain("cards completed · median 0.5");
  });
});
