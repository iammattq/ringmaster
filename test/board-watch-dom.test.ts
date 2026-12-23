// @vitest-environment jsdom
// T289: Watch (WatchPanel.tsx) in a DOM. Open, it reads the member's screen at once and every 3 s; closed, it never
// asks again. It shows the colours, says when the session is gone, and offers Open terminal on the laptop only.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentOf, MemberLine } from "../board/src/ly1/faces";
import { FIT, fitFont, liveMember, storyTime, WatchPanel } from "../board/src/ly1/WatchPanel";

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

describe("MemberLine with Codex activity", () => {
  it.each(["Starting", "Working", "Editing", "Running tests on PC"])("shows %s over a previous blocker", async action => {
    const worker = { who: "eng1", agent: "Codex", action, launchedAt: Date.now() };
    const state = { inbox: { eng1: { kind: "blocked", text: "old", at: new Date(Date.now() - 60000).toISOString() } }, workers: { T5: worker }, next: [] } as never;
    const a = agentOf({ who: "eng1", now: "T5: Mixer" }, state, null);
    await act(async () => root.render(createElement(MemberLine, { a, code: "T5", state })));
    expect(q("[data-status-line]")!.textContent).toContain("eng1 · Codex · " + action);
  });
  it.each([0, 60000])("keeps a blocker filed %i ms after launch over live work", async elapsed => {
    const worker = { who: "eng1", agent: "Codex", action: "Editing", launchedAt: Date.now() - elapsed };
    const line = { kind: "blocked", text: "Needs input", at: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString() };
    const state = { inbox: { eng1: line }, workers: { T5: worker }, next: [] } as never;
    const a = agentOf({ who: "eng1", now: "T5: Mixer" }, state, null);
    await act(async () => root.render(createElement(MemberLine, { a, code: "T5", state })));
    expect(q('[data-status-line="blocked"]')!.textContent).toContain("Needs input");
  });

  it.each([
    ["blocked", 3, "PC down", "blocked", "Blocked"],
    ["question", 16, "Should the click fade?", "you", "Asked"],
    ["question", 3, "Should the click fade?", "member", "Asked the PM"],
  ] as const)("keeps the %s words at %i minutes", async (kind, minutes, text, style, label) => {
    const line = { kind, text, at: new Date(Date.now() - minutes * 60000).toISOString() };
    const worker = { who: "eng1", agent: "Codex", action: kind === "blocked" ? "PC down" : "Awaiting an answer" };
    const state = { inbox: { eng1: line }, workers: { T5: worker }, next: [] } as never;
    const a = agentOf({ who: "eng1", now: "T5: Mixer" }, state, null);
    await act(async () => root.render(createElement(MemberLine, { a, code: "T5", state })));
    const row = q(`[data-status-line="${style}"]`)!;
    expect(row.textContent).toContain(text);
    if (style === "member") expect(row.textContent).toContain(label);
    else expect(row.querySelector(".flag." + style)?.textContent).toContain(label);
  });

  // T902: the watchdog's snapshot is five minutes old at most, and the worker's own activity can still say Working
  const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  it.each([
    ["its run ended, nothing recorded", { kind: "progress", text: "step 2", at: at(9) }, "blocked", "Stopped 3m ago: reason unknown"],
    ["a block that is a usage limit", { kind: "blocked", text: "T5 Codex run ended without done (exit 1: You've hit your usage limit).", at: at(3) }, "blocked", "Stopped 3m ago: hit its usage limit"],
    ["it has written since the snapshot (T881)", { kind: "progress", text: "resumed in its slot", at: at(1) }, "member", "eng1 · Codex · Working"],
    ["it asked the PM and its run ended", { kind: "question", text: "which port?", at: at(3) }, "member", "Asked the PM 3m ago: which port?"],
  ] as const)("%s", async (_, line, style, says) => {
    const watch = { at: at(2), people: { eng1: { state: "stopped", alive: false, lastSeen: at(3) } } };
    const state = { inbox: { eng1: line }, watch, workers: { T5: { who: "eng1", agent: "Codex", action: "Working" } }, next: [], progress: { stages: { T5: { stage: "building", who: "eng1" } } } } as never;
    const a = agentOf({ who: "eng1", now: "T5: Mixer" }, state, null);
    await act(async () => root.render(createElement(MemberLine, { a, code: "T5", state })));
    expect(q(`[data-status-line="${style}"]`)?.textContent).toBe(says);
  });
});

describe("a member whose session ended while it waits (T902)", () => {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  it.each([
    ["parked by the PM", { parked: "waits for the pick" }, { kind: "parked", text: "waits for the pick" }],
    ["waiting on the designer's look", {}, { kind: "you", item: "Look:L-T5", text: "L-T5" }],
    ["waiting on another project", {}, { kind: "project", text: "waits for levain" }],
  ])("%s: its card doesn't say stopped, as its holder doesn't", (_, person, wait) => {
    const state = { inbox: { eng1: { kind: "progress", text: "step 2", at: at(9) } }, waiting: { eng1: wait }, next: [], progress: { stages: { T5: { stage: "building", who: "eng1" } } },
      watch: { at: at(2), people: { eng1: { state: "stopped", alive: false, lastSeen: at(3), ...person } } } } as never;
    expect(agentOf({ who: "eng1", now: "T5: Mixer" }, state, null).stopped).toBe(false);
  });
  it.each([
    ["its card building", { T5: { stage: "building", who: "eng1" } }, true],
    ["its card in review, another member's building", { T5: { stage: "review", who: "eng1" }, T6: { stage: "building", who: "eng2" } }, false],
    ["no card at all", {}, false],
  ])("%s: stopped only while it builds, as its holder says", async (_, stages, stopped) => {
    const state = { inbox: { eng1: { kind: "progress", text: "step 2", at: at(9) } }, next: [], progress: { stages },
      watch: { at: at(2), people: { eng1: { state: "stopped", alive: false, lastSeen: at(3) } } } } as never;
    const a = agentOf({ who: "eng1", now: "T5: Mixer" }, state, null);
    await act(async () => root.render(createElement(MemberLine, { a, code: "T5", state })));
    expect([a.stopped, !!q('[data-status-line="blocked"]')]).toEqual([stopped, stopped]);
  });
});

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

describe("Watch on a card (T570)", () => {
  const T = Date.now(), ago = (min: number) => new Date(T - min * 60_000).toISOString();
  const building = { kind: "member", who: "eng2", lead: "eng2 building", at: ago(12) };
  const reviewing = { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(3), late: 20 };
  const state = (holder: object, people: object = { eng2: { state: "active", alive: true } }, hidden = ["eng2"]) => ({ holders: { T5: holder }, watch: { people, runs: [] }, hidden }) as never;
  const drawCard = (s: unknown) => act(async () => { root.render(createElement(WatchPanel, { member: null, card: "T5", state: s as never, onClose: () => {} })); });
  it("uses the story for a hidden Codex worker and separates the timed PM answer from activity", async () => {
    const worker = { who: "eng2", agent: "Codex", model: "gpt-6.3-astra", effort: "medium", action: "Editing" };
    reply = { ok: true, id: "T5", activity: [{ at: ago(1), text: "Edited src/a.ts" }], lines: [{ at: ago(5), text: "PM to eng2: use blue", by: "pm" }] };
    await drawCard({ ...(state(building) as object), workers: { T5: worker } }); await tick(0);
    expect(calls).toEqual(["GET /api/story?id=T5&activity=1"]);
    expect(q("[data-activity] li")!.textContent).toContain("Edited src/a.ts");
    expect(q("[data-activity] time")!.textContent).toBe(storyTime(ago(1)));
    reply = { ...(reply as object), activity: [{ at: ago(0), text: "Ran git status" }] };
    await tick(10000);
    expect(q("[data-activity] li")!.textContent).toContain("Ran git status");
    expect(q("[data-worker]")!.textContent).toBe("eng2 · Codex · Editinggpt-6.3-astra · medium effort");
    expect(q('[data-by="pm"] time')!.getAttribute("datetime")).toBe(ago(5));
    expect(q('[data-by="pm"]')!.textContent).toContain("PM to eng2: use blue");
    await drawCard({ ...(state(reviewing) as object), workers: { T5: { ...worker, action: "Ready for review" } } });
    expect(q("[data-worker]")!.textContent).toContain("Ready for review");
    expect(q("[data-watch-screen]")).toBeNull();
  });
  it("its member's screen only while the member works on it: the card's holder, alive and running hidden", () => {
    expect(liveMember("T5", state(building))).toBe("eng2");
    expect(liveMember("T5", state(reviewing))).toBeNull();
    expect(liveMember("T5", state(building, { eng2: { state: "stopped", alive: false } }))).toBeNull();
    expect(liveMember("T5", state(building, undefined, []))).toBeNull();
    expect(liveMember("T6", state(building))).toBeNull();
  });
  it("closes when the board switches to another project (T590): a card's Watch is its own project's", async () => {
    let closed = 0;
    const on = (name: string) => act(async () => { root.render(createElement(WatchPanel, { member: null, card: "T5", state: { ...(state(reviewing) as object), project: { name } } as never, onClose: () => { closed++; } })); });
    await on("alpha"); await tick(0);
    await on("alpha"); await tick(0);
    expect(closed).toBe(0);
    await on("beta"); await tick(0);
    expect(closed).toBe(1);
  });
  it("a working card shows the screen; once its member reports done, the story, and never the screen again", async () => {
    await drawCard(state(building)); await tick(0);
    expect(calls).toEqual(["GET /api/screen?member=eng2"]);
    expect(q("[data-worker]")).toBeNull();
    expect(q("[data-activity]")).toBeNull();
    expect(q("[data-watch-card]")!.getAttribute("data-watch-shows")).toBe("screen");
    expect(q("[data-holder]")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("eng2 building · 12 min");
    reply = { ok: true, id: "T5", lines: [{ at: ago(1), text: "Reported done: the holder line", by: "member" }, { at: ago(30), text: "eng2 started", by: "member" }] };
    calls = [];
    await drawCard(state(reviewing)); await tick(0);
    expect(calls).toEqual(["GET /api/story?id=T5"]);
    expect(q("[data-watch-screen]")).toBeNull();
    expect(q("[data-holder]")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("PM reviewing · 3 min");
    expect([...document.querySelectorAll("[data-story] li .story-text")].map(e => e.textContent)).toEqual(["Reported done: the holder line", "eng2 started"]);
    expect(document.querySelector("[data-story] time")!.getAttribute("datetime")).toBe(ago(1));
    // read again while open; no screen read since
    await tick(10_000);
    expect(calls).toEqual(["GET /api/story?id=T5", "GET /api/story?id=T5"]);
  });
  it("a finished member that exited: the story", async () => {
    reply = { ok: true, id: "T5", lines: [] };
    await drawCard(state(building, { eng2: { state: "stopped", alive: false } })); await tick(0);
    expect(calls).toEqual(["GET /api/story?id=T5"]);
    expect(q("[data-story-empty]")).not.toBeNull();
  });
  it("a line's local time: the time today, the day too before", () => {
    const now = new Date(2026, 11, 7, 15, 0);
    expect(storyTime(new Date(2026, 11, 7, 9, 5).toISOString(), now)).toMatch(/09:05/);
    expect(storyTime(new Date(2026, 11, 6, 9, 5).toISOString(), now)).toMatch(/(Dec 6|6 Dec), .*09:05/);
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
