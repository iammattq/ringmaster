// T227: the side-by-side pair (T217) had no zoom: in the Home Screen app (page zoom locked) a pinch did nothing, in a
// Safari tab it zoomed the whole page. It zooms by itself now (board/src/PairZoom.tsx). Here: its surface takes every
// touch (touch-action: none), and the zoom math (pinch about a midpoint, pan, double tap, the edges). The gestures
// themselves (real two-finger CDP touch at 402, app and tab) run on the PC: board/e2e/t227-capture.mjs.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clampPair, doubleTapPair, tapGate, wheelFactor, PAIR_REST, PAIR_ZOOM, PairZoom, panPair, pairTransform, zoomPair } from "../board/src/PairZoom";
import { debugTaps } from "../board/src/phone/Debug";

// a phone: the stacked pair 402 wide, 1700 tall, on a 402 x 874 screen
const phone = { w: 402, h: 1700, W: 402, H: 874 };
// a desktop: the pair fits
const desk = { w: 1440, h: 900, W: 1440, H: 900 };

describe("the pair's zoom surface (T227)", () => {
  it("takes every touch on itself, so the page never pinches, and starts at rest", () => {
    const html = renderToStaticMarkup(createElement(PairZoom, null, createElement("p", null, "pair")));
    expect(html).toMatch(/data-pair-zoom=""[^>]*data-zoom="1"/);
    expect(html).toContain("touch-none");
    expect(html).toContain("<p>pair</p>");
    expect(html).toContain(pairTransform(PAIR_REST));
  });
});

describe("the pair's zoom math (T227)", () => {
  it("a pinch spreading 80 px to 280 px zooms 3.5x about the midpoint, which stays put", () => {
    const m = { x: 201, y: 437 };
    const z = zoomPair(PAIR_REST, 3.5, m, phone);
    expect(z.scale).toBe(3.5);
    // the content point under the midpoint at rest (201, 437) is still under it
    expect(z.x + 201 * z.scale).toBeCloseTo(m.x);
    expect(z.y + 437 * z.scale).toBeCloseTo(m.y);
  });
  it("a pinch whose midpoint moves pans with it", () => {
    const z = zoomPair(PAIR_REST, 2, { x: 200, y: 400 }, phone, { x: 150, y: 350 });
    expect(z.x + 200 * 2).toBeCloseTo(150);
    expect(z.y + 400 * 2).toBeCloseTo(350);
  });
  it("stays within 1x-5x", () => {
    expect(zoomPair(PAIR_REST, 9, { x: 0, y: 0 }, phone).scale).toBe(PAIR_ZOOM.max);
    expect(zoomPair(PAIR_REST, 0.3, { x: 0, y: 0 }, phone).scale).toBe(PAIR_ZOOM.min);
  });
  it("at 1x a pan scrolls the stack (it overflows down), never past its ends, and not sideways (it fits)", () => {
    expect(panPair(PAIR_REST, -50, -300, phone)).toEqual({ scale: 1, x: 0, y: -300 });
    expect(panPair(PAIR_REST, 0, -5000, phone).y).toBe(874 - 1700);
    expect(panPair(PAIR_REST, 0, 300, phone).y).toBe(0);
  });
  it("zoomed, a pan moves both ways, the edges never inside the screen", () => {
    const z = zoomPair(PAIR_REST, 2, { x: 201, y: 437 }, phone);
    const moved = panPair(z, 40, 30, phone);
    expect(moved.x - z.x).toBe(40);
    expect(moved.y - z.y).toBe(30);
    expect(panPair(z, 5000, 5000, phone)).toMatchObject({ x: 0, y: 0 });
    expect(panPair(z, -5000, -5000, phone)).toMatchObject({ x: 402 - 804, y: 874 - 3400 });
  });
  it("an axis that fits is centred", () => {
    expect(clampPair({ scale: 1, x: 200, y: -80 }, desk)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(clampPair({ scale: 1, x: 0, y: 0 }, { w: 300, h: 400, W: 402, H: 874 })).toEqual({ scale: 1, x: 51, y: 237 });
  });
  it("a double tap zooms to 2.5x about the tap, another back to 1x about it (staying where it is in the stack)", () => {
    const scrolled = panPair(PAIR_REST, 0, -600, phone);
    const tap = { x: 201, y: 400 };
    const z = doubleTapPair(scrolled, tap, phone);
    expect(z.scale).toBe(PAIR_ZOOM.double);
    expect(z.y + (400 + 600) * z.scale).toBeCloseTo(tap.y);
    const back = doubleTapPair(z, tap, phone);
    expect(back).toEqual({ scale: 1, x: 0, y: -600 });
  });
});

// T227: the pinch log (board/src/phone/Debug.tsx) turns on in the Home Screen app, which has no address bar for ?debug,
// with five taps on the phone menu's Version row within 3 s.
describe("the debug readout's taps (T227)", () => {
  it("keeps the taps of the last 3 s, so five quick ones count and slow ones don't", () => {
    let taps: number[] = [];
    for (const t of [0, 400, 800, 1200, 1600]) taps = debugTaps(taps, t);
    expect(taps).toHaveLength(5);
    taps = [];
    for (const t of [0, 1000, 2000, 3000, 4000]) taps = debugTaps(taps, t);
    expect(taps).toEqual([2000, 3000, 4000]);
  });
});

// T227 review: the pair's taps and clicks (PairZoom's tapGate), on fake timers.
describe("the pair's taps (T227 review)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const gate = () => { const opened: string[] = []; return { opened, g: tapGate<string>(b => opened.push(b)) }; };

  it("a single tap on an image opens it alone 300 ms later, not before", () => {
    const { opened, g } = gate();
    g.down(); expect(g.tap(0, 100, 100)).toBe(false);
    expect(g.click("This build", 1)).toBe("stop");
    vi.advanceTimersByTime(PAIR_ZOOM.doubleMs - 1);
    expect(opened).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(opened).toEqual(["This build"]);
  });
  it("a double tap zooms (tap is true), calls off the first tap's open and swallows its own click", () => {
    const { opened, g } = gate();
    g.down(); g.tap(0, 100, 100); g.click("Target", 1);
    g.down(); expect(g.tap(150, 104, 98)).toBe(true);
    expect(g.click("Target", 2)).toBe("stop");
    vi.advanceTimersByTime(1000);
    expect(opened).toEqual([]);
  });
  it("two taps too far apart in time or space are two single taps", () => {
    const { g } = gate();
    g.down(); g.tap(0, 100, 100);
    g.down(); expect(g.tap(PAIR_ZOOM.doubleMs + 1, 100, 100)).toBe(false);
    g.down(); expect(g.tap(PAIR_ZOOM.doubleMs + 50, 100 + PAIR_ZOOM.doublePx + 1, 100)).toBe(false);
  });
  it("a click after a drag or a pinch is no tap: stopped, nothing opens, the scrim doesn't close", () => {
    const { opened, g } = gate();
    g.down(); g.dragged();
    expect(g.click("Target", 1)).toBe("stop");
    g.down(); g.dragged();
    expect(g.click(null, 1)).toBe("stop"); // off the images: the scrim's close is stopped too
    vi.advanceTimersByTime(1000);
    expect(opened).toEqual([]);
    g.down();
    expect(g.click(null, 1)).toBe("pass"); // a plain tap on the scrim reaches its close
  });
  it("a key's click (detail 0) opens at once", () => {
    const { opened, g } = gate();
    expect(g.click("This build", 0)).toBe("stop");
    expect(opened).toEqual(["This build"]);
  });
  it("the pair closing within 300 ms of a tap calls its open off", () => {
    const { opened, g } = gate();
    g.down(); g.tap(0, 100, 100); g.click("This build", 1);
    vi.advanceTimersByTime(200);
    g.cancel();
    vi.advanceTimersByTime(1000);
    expect(opened).toEqual([]);
  });
});

describe("ctrl+wheel's zoom per event (T227 review)", () => {
  it("a trackpad's small deltas zoom as before; a mouse notch is held to about x1.1", () => {
    expect(wheelFactor(-4)).toBeCloseTo(Math.exp(0.04));
    expect(wheelFactor(-100)).toBeCloseTo(Math.exp(0.1));
    expect(wheelFactor(100)).toBeCloseTo(Math.exp(-0.1));
  });
});
