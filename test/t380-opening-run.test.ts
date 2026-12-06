// @vitest-environment jsdom
// T380 round 2 (L-T380s): the opening's turns and skips (runOpening, ring-intro.ts; RingIntro.tsx runs it). Playing goes
// to stage at 6.5 s if the stage is in view, else once it scrolls in; stage to done 1.5 s later. A key, a click or a tap skips to
// the settled page at any point (a click, not pointerdown: a finger's scroll starts with one); a scroll or a scrolling key
// does before the stage's turn, and after it only brings the stage into view (or past it, in one jump: it still plays).
// Review 2 (T380-review2.md).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type OpeningState, runOpening, STAGE_AT, STAGE_MS, STAGE_VIEW } from "../site/app/ring-intro";

let stops: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerHeight", 900); });
afterEach(() => { stops.forEach(f => f()); stops = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

/** A stage like the hero's: Claude windows and the board, each at a top on the screen (height 0 = hidden here). */
function hero(tops: Record<string, number> = {}, hidden: string[] = []) {
  const stage = document.createElement("div");
  stage.innerHTML = '<div class="term t3"></div><div class="term t1"></div><div class="win"></div>';
  for (const el of stage.querySelectorAll<HTMLElement>(".term, .win")) {
    const k = el.classList.contains("win") ? "win" : el.classList[1];
    el.getBoundingClientRect = () => ({ top: tops[k] ?? 2000, height: hidden.includes(k) ? 0 : 300 }) as DOMRect;
  }
  return stage;
}
/** Scroll the page by `dy`: every part moves up, then the scroll event. */
function scroll(stage: Element, dy: number) {
  for (const el of stage.querySelectorAll<HTMLElement>(".term, .win")) {
    const r = el.getBoundingClientRect();
    el.getBoundingClientRect = () => ({ top: r.top - dy, height: r.height }) as DOMRect;
  }
  dispatchEvent(new Event("scroll"));
}
const key = (k: string) => dispatchEvent(new KeyboardEvent("keydown", { key: k }));
function run(state: "playing" | "stage", stage: Element | null = hero()) {
  const seen: OpeningState[] = [];
  const stop = runOpening(state, s => seen.push(s), stage);
  stops.push(stop);
  return { seen, stop };
}

describe("the opening's turns", () => {
  it("turns to the stage at 6.5 s when the stage is in view, its top 120 px up the screen", () => {
    const { seen } = run("playing", hero({ t3: 900 - STAGE_VIEW }));
    vi.advanceTimersByTime(STAGE_AT - 1);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["stage"]);
  });

  it("waits when the stage's top is less than 120 px up the screen", () => {
    const { seen } = run("playing", hero({ t3: 900 - STAGE_VIEW + 1 }));
    vi.advanceTimersByTime(STAGE_AT + 5000);
    expect(seen).toEqual([]);
  });

  it("waits for the stage to scroll into view, then turns at once; a scroll then doesn't skip", () => {
    const stage = hero({ t1: 1000 });
    const { seen } = run("playing", stage);
    vi.advanceTimersByTime(STAGE_AT + 5000);
    scroll(stage, 10); // its top at 990: not yet
    expect(seen).toEqual([]);
    scroll(stage, 300); // at 690, 210 px up the screen
    expect(seen).toEqual(["stage"]);
  });

  it("turns when one jump takes the stage past the top of the screen, never leaving it hidden", () => {
    const stage = hero({ t3: 1200, t1: 1300, win: 1400 });
    const { seen } = run("playing", stage);
    vi.advanceTimersByTime(STAGE_AT);
    scroll(stage, 3000);
    expect(seen).toEqual(["stage"]);
  });

  it("turns at 6.5 s when the page was already past the stage (a reload part way down)", () => {
    const { seen } = run("playing", hero({ t3: -800, t1: -700, win: -600 }));
    vi.advanceTimersByTime(STAGE_AT);
    expect(seen).toEqual(["stage"]);
  });

  it("settles 1.5 s into the stage", () => {
    const { seen } = run("stage");
    vi.advanceTimersByTime(STAGE_MS - 1);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["done"]);
  });

  it("goes by the parts that show: a Claude window hidden on this screen doesn't count", () => {
    const { seen } = run("playing", hero({ t3: 300 }, ["t3"]));
    vi.advanceTimersByTime(STAGE_AT);
    expect(seen).toEqual([]);
    const { seen: two } = run("playing", hero({ win: 300 }));
    vi.advanceTimersByTime(STAGE_AT);
    expect(two).toEqual(["stage"]);
  });

  it("settles at the stage's turn when there's no stage", () => {
    const { seen } = run("playing", null);
    vi.advanceTimersByTime(STAGE_AT);
    expect(seen).toEqual(["done"]);
  });
});

describe("the opening's skips", () => {
  it("skips to the settled page on a scroll before the stage's turn", () => {
    const { seen } = run("playing");
    vi.advanceTimersByTime(2000);
    dispatchEvent(new Event("scroll"));
    expect(seen).toEqual(["done"]);
  });

  it("skips on a key or a click (a tap), while playing or during the stage", () => {
    for (const state of ["playing", "stage"] as const) for (const ev of [() => key("Enter"), () => key("a"), () => dispatchEvent(new MouseEvent("click"))]) {
      const { seen, stop } = run(state);
      ev();
      expect(seen, state).toEqual(["done"]);
      stop();
    }
  });

  it("a scrolling key before the turn skips, as a scroll does", () => {
    const { seen } = run("playing");
    vi.advanceTimersByTime(2000);
    key("PageDown");
    expect(seen).toEqual(["done"]);
  });

  it("after the turn, Space, Page Down and the arrows scroll, not skip: the stage still plays when it comes into view", () => {
    const stage = hero({ t1: 1100 });
    const { seen } = run("playing", stage);
    vi.advanceTimersByTime(STAGE_AT);
    for (const k of [" ", "PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End"]) key(k);
    expect(seen).toEqual([]);
    scroll(stage, 400);
    expect(seen).toEqual(["stage"]);
  });

  it("a finger's scroll after the turn (pointerdown, then scroll, no click) still waits for the stage to come into view", () => {
    const stage = hero({ t1: 1100 });
    const { seen } = run("playing", stage);
    vi.advanceTimersByTime(STAGE_AT + 500);
    dispatchEvent(new Event("pointerdown"));
    scroll(stage, 50);
    expect(seen).toEqual([]);
    scroll(stage, 300);
    expect(seen).toEqual(["stage"]);
  });

  it("a touch during the stage doesn't skip it either; a key does", () => {
    const { seen } = run("stage");
    dispatchEvent(new Event("pointerdown"));
    dispatchEvent(new Event("scroll"));
    key(" ");
    expect(seen).toEqual([]);
    key("Escape");
    expect(seen).toEqual(["done"]);
  });

  it("stops listening once stopped: timers and events", () => {
    const { seen, stop } = run("playing", hero({ t3: 300 }));
    stop();
    vi.advanceTimersByTime(STAGE_AT * 2);
    dispatchEvent(new Event("scroll")); key("a"); dispatchEvent(new MouseEvent("click"));
    expect(seen).toEqual([]);
  });
});
