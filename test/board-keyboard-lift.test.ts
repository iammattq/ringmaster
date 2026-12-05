// T448: the phone's keyboard covered the answer box in an item's sheet. The sheet lifts its answers above the keyboard
// (board/src/dialog.tsx): the page carries the keyboard's height, the sheet's body takes it as bottom padding
// (board.css), and the focused field is scrolled into what's left. In a browser with a shortened visual viewport:
// board/e2e/t448-capture.mjs, on the PC.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { keyboardInset, revealBy, watchKeyboard } from "../board/src/dialog";

const read = (p: string) => fs.readFileSync(new URL("../board/src/" + p, import.meta.url), "utf8");

describe("the keyboard's inset (T448)", () => {
  it("is the layout viewport's height below the visual viewport", () => {
    expect(keyboardInset({ innerHeight: 844, visualViewport: { height: 508, offsetTop: 0, scale: 1 } })).toBe(336);
    // iOS panned the page up: the visual viewport's bottom is offsetTop lower
    expect(keyboardInset({ innerHeight: 844, visualViewport: { height: 508, offsetTop: 100, scale: 1 } })).toBe(236);
  });
  it("is none with no keyboard, no visual viewport, or a pinch zoom", () => {
    expect(keyboardInset({ innerHeight: 844, visualViewport: { height: 844, offsetTop: 0, scale: 1 } })).toBe(0);
    expect(keyboardInset({ innerHeight: 844, visualViewport: null })).toBe(0);
    expect(keyboardInset({ innerHeight: 844, visualViewport: { height: 422, offsetTop: 0, scale: 2 } })).toBe(0);
  });
});

describe("revealing the focused field (T448)", () => {
  const body = { top: 100, bottom: 800 };
  it("scrolls down so the field's bottom clears the keyboard's padding", () => {
    expect(revealBy({ top: 600, bottom: 660 }, body, 350)).toBe(210);
  });
  it("leaves a field already in view", () => {
    expect(revealBy({ top: 300, bottom: 360 }, body, 350)).toBe(0);
  });
  it("scrolls up to a field above the body's top, and never past a field's top to show its bottom", () => {
    expect(revealBy({ top: 60, bottom: 120 }, body, 350)).toBe(-40);
    expect(revealBy({ top: 150, bottom: 700 }, body, 350)).toBe(50);
  });
});

describe("the page's watcher (T448)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const page = () => {
    const vv = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    const props = new Map<string, string>();
    const doc = Object.assign(new EventTarget(), {
      documentElement: { style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) } },
      activeElement: null,
    });
    vi.stubGlobal("window", { innerHeight: 844, visualViewport: vv });
    vi.stubGlobal("document", doc);
    vi.stubGlobal("HTMLElement", class {});
    return { vv, props, key: (h: number, top = 0) => { vv.height = h; vv.offsetTop = top; vv.dispatchEvent(new Event("resize")); } };
  };
  it("sets the keyboard's height and pan while it's up, and clears them when it goes", () => {
    const { props, key } = page();
    const stop = watchKeyboard();
    expect(props.size).toBe(0);
    key(508);
    expect(props.get("--rm-keyboard")).toBe("336px");
    expect(props.get("--rm-keyboard-top")).toBe("0px");
    key(508, 40);
    expect(props.get("--rm-keyboard")).toBe("296px");
    expect(props.get("--rm-keyboard-top")).toBe("40px");
    key(844);
    expect(props.size).toBe(0);
    stop();
  });
  it("is one watcher for however many dialogs; the last to close stops it and clears the page", () => {
    const { props, key } = page();
    const a = watchKeyboard(), b = watchKeyboard();
    key(508);
    a();
    expect(props.get("--rm-keyboard")).toBe("336px");
    b();
    expect(props.size).toBe(0);
    key(400);
    expect(props.size).toBe(0);
  });
});

describe("the wiring (T448)", () => {
  it("every dialog body and each step of the paired look and decide lifts; the sheet's CSS takes the inset", () => {
    const dialog = read("dialog.tsx"), items = read("items.tsx"), css = read("ly1/board.css");
    expect(dialog).toMatch(/export function DialogBody[^]*?useKeyboardLift\(\);/);
    expect(items).toMatch(/function Step\([^]*?useKeyboardLift\(\);/);
    expect(css).toContain(".rmb [data-sheet-body] { padding-bottom: calc(var(--rm-bottom, max(var(--rm-keyboard, 0px), env(safe-area-inset-bottom, 0px))) + var(--spacing-md)); }");
    expect(css).toContain("- var(--rm-keyboard-top, 0px)); }");
  });
});
