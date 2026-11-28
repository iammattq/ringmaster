// @vitest-environment jsdom
// T289: Watch (WatchPanel.tsx) in a DOM. Open, it reads the member's screen at once and every 3 s; closed, it never
// asks again. It shows the colours, says when the session is gone, and offers Open terminal on the laptop only.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIT, fitFont, WatchPanel } from "../board/src/ly1/WatchPanel";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root, calls: string[], reply: unknown;
const draw = (member: string | null) => act(async () => { root.render(createElement(WatchPanel, { member, onClose: () => draw(null) })); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const q = (sel: string) => document.querySelector<HTMLElement>(sel);

beforeEach(() => {
  vi.useFakeTimers();
  calls = []; reply = { ok: true, text: "\x1b[31mred\x1b[0m plain\nnext line", cols: 160, at: new Date().toISOString() };
  window.matchMedia = ((m: string) => ({ matches: false, media: m, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => { calls.push(`${init?.method ?? "GET"} ${url}`); return { json: async () => reply } as Response; }) as never;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe("Watch (T289)", () => {
  it("reads the screen when it opens and every 3 s while open, never once closed", async () => {
    await draw("eng1");
    await tick(0);
    expect(calls).toEqual(["GET /api/screen?member=eng1"]);
    expect(q("[data-watch-screen]")!.textContent).toBe("red plainnext line");
    expect(q("[data-watch-screen] span")!.style.color).toBe("rgb(205, 49, 49)");
    await tick(3000);
    expect(calls.length).toBe(2);
    await draw(null);
    await tick(10000);
    expect(calls.length).toBe(2);
  });

  it("a hung read gives up after 5 s and the refresh goes on", async () => {
    let hang = true;
    globalThis.fetch = vi.fn((url: string, init?: RequestInit) => {
      calls.push(`GET ${url}`);
      if (!hang) return Promise.resolve({ json: async () => reply } as Response);
      hang = false;
      return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    }) as never;
    await draw("eng1"); await tick(0);
    expect(calls.length).toBe(1);
    await tick(4900);
    expect(calls.length).toBe(1);
    expect(q("[data-watch-status]")!.textContent).toBe("Reading its screen…");
    await tick(100 + 3000);
    expect(calls.length).toBe(2);
    expect(q("[data-watch-screen]")!.textContent).toBe("red plainnext line");
  });

  it("says so when the session is gone", async () => {
    reply = { ok: false, error: "eng1's tmux session isn't running" };
    await draw("eng1"); await tick(0);
    expect(q("[data-watch-status]")!.textContent).toBe("eng1's tmux session isn't running");
  });

  it("offers Open terminal on the laptop (jsdom is localhost) and posts it", async () => {
    await draw("eng1"); await tick(0);
    await act(async () => { q("[data-open-terminal]")!.click(); });
    await tick(0);
    expect(calls).toContain("POST /api/terminal?member=eng1");
    expect(q("[data-terminal-note]")!.textContent).toMatch(/leaves the member running/);
  });

  // T299: never sideways. A wide box fits the text to its columns; a narrow one wraps the lines.
  it("wraps where nothing fits (jsdom measures nothing), and never scrolls sideways (T299)", async () => {
    await draw("eng1"); await tick(0);
    expect(q("[data-watch-screen]")!.dataset.fit).toBe("wrap");
    expect(q("[data-watch-screen] pre")!.className).toMatch(/whitespace-pre-wrap/);
    expect(q("[data-watch-screen] pre")!.style.fontSize).toBe(`${FIT.wrap}px`);
    expect(q("[data-watch-screen]")!.className).toMatch(/overflow-x-hidden/);
  });

  it("fits the columns where the box is wide enough (T299)", async () => {
    // a 1088 px box (padding is the stylesheet's, absent here) and a column 0.6 of the text size
    const cw = vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) { return this.hasAttribute("data-watch-screen") ? 1088 : 0; });
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return { width: this.textContent === "0".repeat(20) ? 120 : 0 } as DOMRect; });
    try {
      await draw("eng1"); await tick(0);
      expect(q("[data-watch-screen]")!.dataset.fit).toBe(String(fitFont(1087, 160, 0.6)));
      expect(q("[data-watch-screen] pre")!.style.fontSize).toBe("11.3px");
    } finally { cw.mockRestore(); rect.mockRestore(); }
  });
});

describe("fitFont (T299)", () => {
  it("sizes the text so the columns fill the width, to 0.1 px", () => {
    expect(fitFont(1087, 160, 0.6)).toBe(11.3);
    expect(fitFont(960, 160, 0.6)).toBe(10);
  });
  it("wraps (null) below the minimum, and caps at the maximum", () => {
    expect(fitFont(370, 160, 0.6)).toBeNull(); // the phone
    expect(fitFont(160 * 0.6 * FIT.min - 1, 160, 0.6)).toBeNull();
    expect(fitFont(160 * 0.6 * FIT.min, 160, 0.6)).toBe(FIT.min);
    expect(fitFont(3000, 160, 0.6)).toBe(FIT.max);
  });
  it("wraps until something is measured", () => {
    expect(fitFont(0, 160, 0.6)).toBeNull();
    expect(fitFont(1000, 0, 0.6)).toBeNull();
    expect(fitFont(1000, 160, 0)).toBeNull();
    expect(fitFont(NaN, 160, 0.6)).toBeNull();
  });
});
