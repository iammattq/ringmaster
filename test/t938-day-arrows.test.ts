// @vitest-environment jsdom
// T938: the arrows beside Month's date move the selected day by one, for the tiles, the charts and the announced sentence
// alike, and each is disabled at its end of the window.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MonthView } from "../board/src/metrics/Month";
import { longDay } from "../board/src/metrics/month-data";
import type { MonthReply } from "../core/types";
import fixture from "../board/e2e/fixture/month-t471.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as Record<string, unknown>).ResizeObserver ??= class { observe() {} disconnect() {} };

const data = fixture as unknown as MonthReply, days = data.days, last = days.length - 1;
let root: Root, box: HTMLElement;
beforeEach(() => { box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });

const open = (i: number) => act(() => root.render(createElement(MonthView, { data, initial: days[i]!.day })));
const arrow = (name: string) => box.querySelector<HTMLButtonElement>(`.date button[aria-label="${name}"]`)!;
const press = (name: string) => act(() => arrow(name).click());
/** Every place that shows the selected day shows day `i`, and only that one. */
function shows(i: number) {
  expect(box.querySelector(".date b")!.textContent).toBe(longDay(days[i]!.day));
  expect(box.querySelector('[data-part="day"]')!.textContent!.trim()).toBe(longDay(days[i]!.day));
  const charts = [...box.querySelectorAll("[data-chart]")].filter(c => c.querySelector("[data-col]"));
  expect(charts.length).toBeGreaterThan(3);
  for (const c of charts) {
    expect([...c.querySelectorAll('[data-col][fill="var(--m-sel)"]')].map(r => r.getAttribute("data-col"))).toEqual([days[i]!.day]);
  }
}

it("moves the day by one each way", () => {
  open(10);
  shows(10);
  press("Previous day"); shows(9);
  press("Next day"); press("Next day"); shows(11);
});

it("disables each arrow at its end of the window only", () => {
  open(1);
  expect([arrow("Previous day").disabled, arrow("Next day").disabled]).toEqual([false, false]);
  press("Previous day"); shows(0);
  expect([arrow("Previous day").disabled, arrow("Next day").disabled]).toEqual([true, false]);
  press("Next day"); shows(1);
  act(() => root.unmount()); root = createRoot(box);
  open(last - 1); press("Next day"); shows(last);
  expect([arrow("Previous day").disabled, arrow("Next day").disabled]).toEqual([false, true]);
});
