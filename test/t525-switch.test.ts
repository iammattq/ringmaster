// @vitest-environment jsdom
// T525 (round 3): the board keeps Metrics mounted across a project switch, so its Releases tile and its Month chart ask
// GET /api/landed again for the project now open, never keep the last one's.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Completed, DoneLine, MetricsSnapshot } from "../core/types";
/** T541: Metrics takes the Releases page's data (Completed); a project with these lines and no release yet */
const done = (lines: DoneLine[]): Completed => ({ releases: [], lines, stats: { releases: 0, averageGapDays: null, unreleased: 0, placed: 0, total: lines.length } });

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ open: "alpha", asked: [] as string[] }));
vi.mock("../board/src/api", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  project: () => api.open,
  landedOf: () => { api.asked.push(api.open); return new Promise(() => {}); },
  monthOf: () => new Promise(() => {}),
}));
const { Month } = await import("../board/src/metrics/Month");
const { Metrics } = await import("../board/src/metrics/Metrics");

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; api.open = "alpha"; api.asked = []; });
const switched = (el: () => ReturnType<typeof createElement>) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root!.render(el()));
  api.open = "beta";
  act(() => root!.render(el())); // the switch re-renders the board; this stays mounted
  return api.asked;
};

describe("a project switch asks done to main again", () => {
  it("Month's chart", () => {
    expect(switched(() => createElement(Month))).toEqual(["alpha", "beta"]);
  });
  it("Releases' tile", () => {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, "../board/e2e/fixture/metrics.json"), "utf8")) as MetricsSnapshot[];
    expect(switched(() => createElement(Metrics, { list, completed: done([]) }))).toEqual(["alpha", "beta"]);
  });
});
