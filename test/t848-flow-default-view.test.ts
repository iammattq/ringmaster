// @vitest-environment jsdom
// T848: Build and Deploy opens on the Flow map, on the desktop and on a phone; the Kanban's tab switches to it and Flow's
// back; a reload opens Flow again; Knowledge and Ideas and Metrics open as before. Drawn sizes, the first frames and the
// Kanban's own geometry: board/e2e/t848.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

const fixture = fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8");
let phone = false, root: Root | undefined;
let Board: (p: object) => never;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
  // a phone answers the width queries alone, not reduced motion or a dark theme
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: phone && /max-width/.test(q), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
});
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
afterEach(async () => { await close(); phone = false; history.replaceState(null, "", "/"); });

/** A fresh load of the board at this address. */
async function load(search = "") {
  await close();
  history.replaceState(null, "", "/" + search);
  const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Board, { board: api, state: JSON.parse(fixture), live: null, dark: true, onTheme: () => {}, updated: false })));
}
const pair = () => [...document.querySelectorAll<HTMLButtonElement>('[data-flow-switch] [role="tab"]')];
const selected = () => pair().filter(t => t.getAttribute("aria-selected") === "true").map(t => t.textContent);
const press = (name: string) => act(async () => pair().find(t => t.textContent === name)!.click());
/** Whether an element is there with nothing hiding it (`hidden`, or display none) on the way up. */
const shows = (e: Element | null) => {
  for (let at = e; at; at = at.parentElement) if ((at as HTMLElement).hidden || (at as HTMLElement).style.display === "none") return false;
  return !!e;
};
const view = () => ({ selected: selected(), map: shows(document.querySelector(".flow-map")), kanban: shows(document.querySelector("[data-release]")) });
const onFlow = { selected: ["Flow"], map: true, kanban: false }, onKanban = { selected: ["Kanban"], map: false, kanban: true };

for (const narrow of [false, true]) describe(narrow ? "on a phone" : "on the desktop", () => {
  it("Build and Deploy opens on Flow; the Kanban's tab switches, Flow's goes back; a reload opens Flow", async () => {
    phone = narrow;
    await load();
    expect(view()).toEqual(onFlow);
    await press("Kanban");
    expect(view()).toEqual(onKanban);
    await press("Flow");
    expect(view()).toEqual(onFlow);
    await press("Kanban");
    await load();
    expect(view()).toEqual(onFlow);
  });
  it("Knowledge and Ideas and Metrics open as before, with no map and no Kanban | Flow", async () => {
    phone = narrow;
    for (const tab of ["idea", "metrics"]) {
      await load("?tab=" + tab);
      expect(document.querySelector<HTMLElement>("[data-shape]")!.dataset.view).toBe(tab);
      expect([pair().length, document.querySelectorAll(".flow-map").length]).toEqual([0, 0]);
    }
  });
});
