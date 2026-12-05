// T449: iOS can leave the viewport where the keyboard had it once the keyboard closes (WebKit 297779), so the board's
// fixed and sticky parts ride up the screen with the page. board/src/dialog.tsx's unstickViewport nudges the page's
// scroll 1px and back once the keyboard is down, and again while the viewport still reads stuck.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEYBOARD_GRACE, SHRUNK, UNSTICK_AT, unstickViewport, viewportStuck } from "../board/src/dialog";

describe("a stuck viewport (T449)", () => {
  it("is the visual viewport still panned or short of the layout viewport", () => {
    expect(viewportStuck({ innerHeight: 874, visualViewport: { height: 874, offsetTop: 0, scale: 1 } })).toBe(false);
    expect(viewportStuck({ innerHeight: 874, visualViewport: { height: 874, offsetTop: 24, scale: 1 } })).toBe(true);
    expect(viewportStuck({ innerHeight: 874, visualViewport: { height: 463, offsetTop: 0, scale: 1 } })).toBe(true);
  });
  it("is the layout viewport itself still a keyboard short of the tallest seen, not a toolbar's worth", () => {
    const shrunk = { innerHeight: 463, visualViewport: { height: 463, offsetTop: 0, scale: 1 } };
    expect(viewportStuck(shrunk)).toBe(false);
    expect(viewportStuck(shrunk, 874)).toBe(true);
    expect(viewportStuck({ innerHeight: 874 - SHRUNK, visualViewport: { height: 874 - SHRUNK, offsetTop: 0, scale: 1 } }, 874)).toBe(false);
  });
  it("isn't a pinch zoom or a browser with no visual viewport", () => {
    expect(viewportStuck({ innerHeight: 874, visualViewport: { height: 437, offsetTop: 200, scale: 2 } })).toBe(false);
    expect(viewportStuck({ innerHeight: 874, visualViewport: null })).toBe(false);
  });
});

describe("the page's unsticker (T449)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  // two frames' time: the nudge holds its 1px for two animation frames
  const FRAMES = 40;
  const field = (tag: string | null) => tag === null ? null : ({ matches: (sel: string) => sel.includes(tag) });
  const page = (y = 300, height = 3000) => {
    const vv = Object.assign(new EventTarget(), { height: 874, offsetTop: 0, scale: 1 });
    const scrolls: number[] = [];
    const root = { style: { minHeight: "" }, get scrollHeight() { return Math.max(height, parseFloat(root.style.minHeight) || 0); } };
    const win = {
      innerHeight: 874, innerWidth: 402, scrollX: 0, scrollY: y, visualViewport: vv,
      // a page scrolls only as far as it's taller than the viewport
      scrollTo: ({ top }: ScrollToOptions) => { const to = Math.max(0, Math.min(top!, root.scrollHeight - win.innerHeight)); scrolls.push(to); win.scrollY = to; },
      setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) as unknown as number,
      clearTimeout: (t: number) => clearTimeout(t),
      requestAnimationFrame: (f: FrameRequestCallback) => setTimeout(() => f(0), 16) as unknown as number,
      cancelAnimationFrame: (t: number) => clearTimeout(t),
    };
    const doc = Object.assign(new EventTarget(), { activeElement: null as unknown as Element | null, documentElement: root });
    const blur = (from: string, to: string | null = null) => {
      const e = Object.assign(new Event("focusout"), { relatedTarget: field(to) });
      Object.defineProperty(e, "target", { value: field(from) });
      doc.activeElement = field(to) as unknown as Element | null;
      doc.dispatchEvent(e);
    };
    const focus = (tag: string) => {
      const e = new Event("focusin");
      Object.defineProperty(e, "target", { value: field(tag) });
      doc.activeElement = field(tag) as unknown as Element;
      doc.dispatchEvent(e);
    };
    const { stop, check } = unstickViewport(win as never, doc as never);
    return { vv, win, doc, root, scrolls, blur, focus, stop, check };
  };

  it("nudges the page 1px once the keyboard is down, and back two frames later, leaving it where it was", () => {
    const { scrolls, blur, win, stop } = page(300);
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[0]! - 1);
    expect(scrolls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(scrolls).toEqual([299]);
    vi.advanceTimersByTime(16);
    expect(scrolls).toEqual([299]);
    vi.advanceTimersByTime(16);
    expect(scrolls).toEqual([299, 300]);
    expect(win.scrollY).toBe(300);
    // the viewport reads right: no more nudges
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("a page scrolled while the 1px is held (a fling) isn't sent back", () => {
    const { scrolls, blur, win, stop } = page(300);
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[0]!);
    expect(scrolls).toEqual([299]);
    win.scrollY = 520;
    vi.advanceTimersByTime(FRAMES);
    expect(scrolls).toEqual([299]);
    expect(win.scrollY).toBe(520);
    stop();
  });
  it("at the page's top nudges down, not up", () => {
    const { scrolls, blur, stop } = page(0);
    blur("input");
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([1, 0]);
    stop();
  });
  it("a page too short to scroll is made 1px taller for the nudge, then given back its own height", () => {
    const { scrolls, blur, root, stop } = page(0, 600);
    root.style.minHeight = "";
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[0]!);
    expect(scrolls).toEqual([1]);
    expect(root.style.minHeight).toBe("875px");
    vi.advanceTimersByTime(FRAMES);
    expect(scrolls).toEqual([1, 0]);
    expect(root.style.minHeight).toBe("");
    stop();
  });
  it("nudges again at each later check while the viewport still reads stuck", () => {
    const { scrolls, blur, vv, stop } = page(300);
    vv.offsetTop = 411;
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[1]! + FRAMES);
    expect(scrolls).toEqual([299, 300, 299, 300]);
    vv.offsetTop = 0;
    vi.advanceTimersByTime(UNSTICK_AT[2]!);
    expect(scrolls.length).toBe(4);
    stop();
  });
  it("leaves the page alone when focus goes to another field, or comes back to one before the keyboard is down", () => {
    const { scrolls, blur, doc, stop } = page(300);
    blur("textarea", "input");
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
    blur("input");
    doc.activeElement = field("textarea") as unknown as Element;
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
    stop();
  });
  it("a stuck viewport seen with nothing being typed in is unstuck the same way, and a good one is left alone", () => {
    const { scrolls, vv, stop } = page(300);
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
    vv.height = 463;
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("a layout viewport left a keyboard short is nudged at each check until it's back", () => {
    const { scrolls, blur, vv, win, stop } = page(300);
    win.innerHeight = 463; vv.height = 463;
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[1]! + FRAMES);
    expect(scrolls).toEqual([299, 300, 299, 300]);
    win.innerHeight = 874; vv.height = 874;
    vi.advanceTimersByTime(UNSTICK_AT[2]!);
    expect(scrolls.length).toBe(4);
    // a new width (the phone turned) starts the tallest over
    win.innerWidth = 874; win.innerHeight = 402; vv.height = 402;
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(2000);
    expect(scrolls.length).toBe(4);
    stop();
  });
  it("a shrink the nudges don't clear is the window's height from then on, but never one seen just after the keyboard", () => {
    const { scrolls, blur, vv, win, stop } = page(300);
    // the layout viewport left 600 tall as the keyboard closes: still the keyboard's, so still stuck
    win.innerHeight = 600; vv.height = 600;
    blur("textarea");
    vi.advanceTimersByTime(2000);
    expect(scrolls.length).toBe(6);
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(2000);
    expect(scrolls.length).toBe(12);
    // well after the keyboard, nudges that don't clear it: a window made shorter, and it stays so
    vi.advanceTimersByTime(KEYBOARD_GRACE);
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(2000);
    expect(scrolls.length).toBe(18);
    vv.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(2000);
    expect(scrolls.length).toBe(18);
    stop();
  });
  it("a dialog closing after its field was typed in, with no focusout (Safari), runs the same checks", () => {
    const { scrolls, doc, focus, check, stop } = page(300);
    focus("textarea");
    // the field goes with the sheet before the dialog's cleanup runs
    doc.activeElement = null;
    check();
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("a dialog closing ms after its field's focusout (x, Send) keeps the keyboard's nudge, the viewport reading right", () => {
    const { scrolls, blur, check, stop } = page(300);
    blur("textarea");
    check();
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("two closes after typing (a dialog's body and its step both watch) still nudge once the keyboard is down", () => {
    const { scrolls, doc, focus, check, stop } = page(300);
    focus("textarea");
    doc.activeElement = null;
    check(); check();
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("a dialog closing with nothing focused nudges only a stuck viewport", () => {
    const { scrolls, vv, check, stop } = page(300);
    check();
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
    vv.offsetTop = 120;
    check();
    vi.advanceTimersByTime(UNSTICK_AT[0]! + FRAMES);
    expect(scrolls).toEqual([299, 300]);
    stop();
  });
  it("stopping mid-nudge cancels its frames and ends it there: the page back where it was, at its own height", () => {
    const { scrolls, blur, root, win, stop } = page(0, 600);
    blur("textarea");
    vi.advanceTimersByTime(UNSTICK_AT[0]!);
    expect(root.style.minHeight).toBe("875px");
    stop();
    expect(scrolls).toEqual([1, 0]);
    expect(win.scrollY).toBe(0);
    expect(root.style.minHeight).toBe("");
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([1, 0]);
  });
  it("stops listening once stopped", () => {
    const { scrolls, blur, stop } = page(300);
    stop();
    blur("textarea");
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
  });
});
