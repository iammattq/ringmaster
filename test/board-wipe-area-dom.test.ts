// @vitest-environment jsdom
// T537 (T556: in place of a match on ProjectWipe.tsx's text): the wipe is laid on a box. With an `area` it is that box
// (the panes right of the Ideas list); with none, the window under the bar. The mask's size and place on the wrapper,
// and the blurred band's fixed box, are read off the drawn page mid wipe-out. jsdom lays nothing out, so the boxes the
// wipe measures (the wrapper, the bar) are given to it.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectWipe, type Box, type Phase } from "../board/src/ly1/ProjectWipe";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const rect = (top: number, left: number, width: number, height: number) =>
  ({ top, left, width, height, bottom: top + height, right: left + width, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
/** Where the wrapper sits on the window (the mask's place is measured from its corner). */
const WRAP = rect(100, 50, 1200, 2000);
let host: HTMLDivElement, root: Root, realRect: typeof HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  // jsdom has no matchMedia (framer-motion's reduced motion): motion is on
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  realRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () { return this.hasAttribute("data-wipe") ? WRAP : realRect.call(this); };
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1280 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

const draw = (phase: Phase, o: { area?: () => Box | null; bar?: () => Element | null }) =>
  act(async () => root.render(createElement(ProjectWipe, { phase, ended: () => {}, ...o }, createElement("p", null, "the board"))));
const wrapper = () => host.querySelector("[data-wipe]") as HTMLElement;
const blur = () => host.querySelector("[data-wipe-blur]") as HTMLElement;
const boxOf = (el: HTMLElement) => ({ top: el.style.top, left: el.style.left, width: el.style.width, height: el.style.height });

describe("the wipe's area (T537)", () => {
  it("with an area: the mask is that box's size, placed at its corner on the wrapper; the band's blur covers just that box", async () => {
    const area: Box = { top: 150, left: 300, width: 400, height: 500 };
    await draw("out", { area: () => area });
    expect(wrapper().style.maskSize).toBe("400px 500px");
    expect(wrapper().style.maskPosition).toBe("250px 50px"); // 300 - 50, 150 - 100
    expect(wrapper().style.maskRepeat).toBe("no-repeat");
    expect(wrapper().style.maskImage).toMatch(/^linear-gradient\(135deg/);
    expect(boxOf(blur())).toEqual({ top: "150px", left: "300px", width: "400px", height: "500px" });
  });
  it("with none: the window under the bar, from its left edge and the bar's bottom to the window's", async () => {
    const bar = document.createElement("header");
    bar.getBoundingClientRect = () => rect(0, 0, 1280, 64);
    await draw("out", { bar: () => bar });
    expect(wrapper().style.maskSize).toBe("1280px 736px");
    expect(wrapper().style.maskPosition).toBe("-50px -36px");
    expect(boxOf(blur())).toEqual({ top: "64px", left: "0px", width: "1280px", height: "736px" });
  });
  it("an area that answers null falls back to the window under the bar", async () => {
    await draw("out", { area: () => null });
    expect(wrapper().style.maskSize).toBe("1280px 800px");
    expect(boxOf(blur())).toEqual({ top: "0px", left: "0px", width: "1280px", height: "800px" });
  });
  it("back to idle after a wipe: the mask is cleared and the blur gone", async () => {
    const area = () => ({ top: 150, left: 300, width: 400, height: 500 });
    await draw("out", { area });
    expect(wrapper().style.maskSize).toBe("400px 500px");
    await draw("idle", { area });
    expect(wrapper().style.maskSize).toBe("");
    expect(wrapper().style.maskPosition).toBe("");
    expect(wrapper().style.maskImage).toBe("");
    expect(blur()).toBeNull();
  });
});
