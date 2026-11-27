// T158: the phone strip's debug readout shows only with ?debug=strip, and carries the fields the designer's iPhone reports.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FIELDS, readStrip, restLog, StripDebug, stripDebugOn } from "../board/src/ly1/StripDebug";

const render = (search: string) => renderToStaticMarkup(createElement(StripDebug, { search }));

describe("the strip debug readout (T158)", () => {
  it("renders nothing without the flag", () => {
    expect(render("")).toBe("");
    expect(render("?debug=other")).toBe("");
    expect(stripDebugOn("?x=1&debug=strip")).toBe(true);
  });
  it("renders a fixed, pointer-events-none panel with the flag, listing every field", () => {
    const h = render("?debug=strip");
    expect(h).toContain("data-strip-debug");
    expect(h).toContain("pointer-events:none");
    expect(h).toContain("position:fixed");
    for (const f of FIELDS) expect(h).toContain(f);
  });
  it("reads the strip, the rail, the viewports, the root and the touched element", () => {
    const strip = { offsetHeight: 700, clientHeight: 700, scrollLeft: 201, scrollTop: 0, clientWidth: 402, scrollWidth: 1206 };
    const rail = {};
    const header = { getBoundingClientRect: () => ({ top: -60, bottom: 91 }) };
    const picker = { getBoundingClientRect: () => ({ top: -18 }) };
    const els: Record<string, unknown> = { "[data-strip]": strip, "[data-rail]": rail, "#root header": header, "#root header .switcher": picker };
    const doc = { querySelector: (q: string) => els[q] ?? null, documentElement: { scrollHeight: 978 } } as unknown as Document;
    const win = {
      innerHeight: 800, visualViewport: { height: 780 }, scrollY: 60,
      getComputedStyle: (e: unknown) => (e === header ? { paddingTop: "99px" } : { transform: "matrix(1, 0, 0, 1, 0, 0)" }),
      matchMedia: (q: string) => ({ matches: q === "(display-mode: standalone)" }),
    } as unknown as Window;
    const touched = { tagName: "DIV", attributes: [{ name: "data-column", value: "" }], closest: (q: string) => (q === "[data-strip]" ? {} : null) } as unknown as Element;
    const out = readStrip(doc, win, { getBoundingClientRect: () => ({ height: 812 }) } as Element, touched, [{ left: 402, page: "1.000" }]);
    expect(out).toContain("offsetHeight 700");
    expect(out).toContain("scrollWidth 1206");
    expect(out).toContain("page 0.500");
    expect(out).toContain("rail matrix(1, 0, 0, 1, 0, 0)");
    expect(out).toContain("innerHeight 800  visualViewport 780");
    expect(out).toContain("root 812");
    expect(out).toContain("touch div data-column=");
    expect(out).toContain("in-strip true");
    expect(out).toContain("rests 402/1.000");
    // T161: the page's scroll and the phone's top
    expect(out).toContain("scrollY 60  scrollHeight 978");
    expect(out).toContain("rm-top 99px  standalone true");
    expect(out).toContain("header top -60 bottom 91  picker top -18");
  });
  it("reads '-' for a missing header and picker (T161)", () => {
    const doc = { querySelector: () => null, documentElement: { scrollHeight: 874 } } as unknown as Document;
    const win = { innerHeight: 874, scrollY: 0, getComputedStyle: () => ({}), matchMedia: () => ({ matches: false }) } as unknown as Window;
    const out = readStrip(doc, win, null, null, []);
    expect(out).toContain("rm-top -  standalone false");
    expect(out).toContain("header -  picker top -");
  });
  it("logs a rest only for scrolls on or inside the strip, not another scroller's", () => {
    vi.useFakeTimers();
    const strip = { scrollLeft: 402, clientWidth: 402, closest: (q: string) => (q === "[data-strip]" ? strip : null) };
    const inside = { closest: (q: string) => (q === "[data-strip]" ? strip : null) };
    const other = { closest: () => null };
    const doc = { querySelector: () => strip } as unknown as Document;
    const win = { clearTimeout, setTimeout } as unknown as Window;
    const log = restLog(doc, win);
    log.onScroll({ target: other } as unknown as Event); vi.advanceTimersByTime(200);
    log.onScrollEnd({ target: other } as unknown as Event);
    expect(log.rests).toEqual([]);
    log.onScroll({ target: strip } as unknown as Event); vi.advanceTimersByTime(200);
    log.onScrollEnd({ target: inside } as unknown as Event);
    expect(log.rests).toEqual([{ left: 402, page: "1.000" }, { left: 402, page: "1.000" }]);
    vi.useRealTimers();
  });
});
