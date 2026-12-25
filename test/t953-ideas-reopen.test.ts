// @vitest-environment jsdom
// T953: on the phone, a press on an idea's card gets to its chat: when the swipe back's own snap pulls the slide back to
// the list, when the slide is dropped, when the list is still sliding in, and on a list where slides were dropped before
// (the same card, another, New). A finger that takes over is left alone. The whole board is drawn, as in t866. In a real browser: board/e2e/t953.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { SLIDE_QUIET, SLIDE_TRIES } from "../board/src/ly1/shape/slideTo";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
const [one, two] = fixture.ideas.filter((i: Any) => i.state === "active").map((i: Any) => i.id) as string[];
const WIDTH = 390;
let phone = true, root: Root | undefined, Board: (p: object) => never;
/** What the strip's next slides do: land (as a slide left alone), be dropped, or stop part way (`at` px). */
let slides: ("land" | "drop" | number)[] = [];
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q) || (phone && /max-width/.test(q)), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  const scrollTo = function (this: HTMLElement, to?: { left?: number }) {
    if (!this.matches("[data-strip]") || to?.left === undefined) return;
    const how = slides.shift() ?? "land";
    if (how === "drop") return;
    this.scrollLeft = how === "land" ? to.left : how;
    this.dispatchEvent(new Event("scroll"));
  };
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo, getAnimations: () => [] });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.matches("[data-strip]") ? WIDTH : 0; } });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
});
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
beforeEach(() => { localStorage.clear(); slides = []; phone = true; });
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); history.replaceState(null, "", "/"); });

const load = async () => {
  history.replaceState(null, "", `/?tab=idea&idea=${one}`);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Board, { board: api, state: structuredClone(fixture), live: null, dark: true, onTheme: () => {}, updated: false })));
};
const press = (sel: string) => act(async () => $(sel)!.click());
const pick = (id: string) => press(`[data-ideas] [data-id="${id}"] [data-opens]`);
const back = () => press('[data-pill="Ideas"]');
const chat = () => { const p = $("section[data-pane=chat]"); return p?.dataset.chat === "new" ? "new" : p?.dataset.idea; };
/** What the phone shows: the strip's page, the pill lit and the chat's idea. */
const shows = () => ({ page: $("[data-strip]")!.scrollLeft / WIDTH, pill: $('[data-pill][aria-current="true"]')!.dataset.pill, chat: chat() });
/** The strip pulled back to the list after its slide landed: the swipe's snap, late. */
const pullBack = () => act(async () => { const s = $("[data-strip]")!; s.scrollLeft = 0; s.dispatchEvent(new Event("scroll")); });
/** Long enough for a slide to be tried again until it stops trying. */
const rest = () => act(() => new Promise(r => setTimeout(r, SLIDE_QUIET * (SLIDE_TRIES + 1) + 150)));
const opened = (id: string) => ({ page: 1, pill: "Chat", chat: id });

describe("back on the list, a press on a card opens its chat (T953)", () => {
  for (const [which, id] of [["the same card", one], ["another card", two]] as const) {
    it(`by the pill: ${which}`, async () => {
      await load(); await back();
      expect(shows().page).toBe(0);
      await pick(id!);
      expect(shows()).toEqual(opened(id!));
    });
    it(`pulled back to the list by the swipe's snap: ${which}`, async () => {
      await load(); await back();
      await pick(id!); await pullBack();
      expect(shows()).toEqual({ page: 0, pill: "Ideas", chat: id }); // the designer's screenshot: outlined, still the list
      await rest();
      expect(shows()).toEqual(opened(id!));
    });
    it(`its slide dropped: ${which}`, async () => {
      await load(); await back();
      slides = ["drop", "drop"];
      await pick(id!); await rest();
      expect(shows()).toEqual(opened(id!));
    });
    it(`on a list where every slide was dropped before: ${which}`, async () => {
      await load(); await back();
      slides = Array(SLIDE_TRIES + 2).fill("drop"); // levain's, this one's, and its tries
      await pick(one!); await rest();
      expect(slides).toEqual([]);
      expect(shows()).toEqual({ page: 0, pill: "Ideas", chat: one });
      await pick(id!);
      expect(shows()).toEqual(opened(id!));
    });
    it(`while the list is still sliding in: ${which}`, async () => {
      await load();
      slides = [WIDTH * 0.7]; // under way, the chat still the nearer
      await back();
      expect(shows().page).toBeCloseTo(0.7);
      await pick(id!);
      expect(shows()).toEqual(opened(id!));
    });
  }
  it("New, after a slide to the chat was dropped", async () => {
    await load(); await back();
    slides = Array(SLIDE_TRIES + 2).fill("drop");
    await pick(two!); await rest();
    await press("[data-new-idea]");
    expect(shows()).toEqual(opened("new"));
  });
  // touchmove alone: the finger was already swiping when the slide started
  for (const finger of ["pointerdown", "touchmove"]) {
    it(`a finger that goes back to the list as the slide is followed stays there: ${finger}`, async () => {
      await load(); await back();
      await pick(two!);
      await act(async () => { window.dispatchEvent(new Event(finger)); });
      await back(); await rest();
      expect(shows()).toEqual({ page: 0, pill: "Ideas", chat: two });
    });
  }
  it("on a computer: New, then the same card and another", async () => {
    phone = false;
    await load();
    for (const id of [one!, two!]) { await press("[data-new-idea]"); expect(chat()).toBe("new"); await pick(id); expect(chat()).toBe(id); }
  });
});
