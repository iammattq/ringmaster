// T175: page zoom is locked in the Home Screen app only (board/src/zoomLock.ts): the viewport meta, the root's
// touch-action (board.css under html[data-zoom-lock]) and WebKit's gesture events. A Safari tab keeps page zoom.
// The page as a browser builds it runs on the PC (board/e2e/t175-capture.mjs).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { LOCK_VIEWPORT, lockedViewport, lockZoom } from "../board/src/zoomLock";

const META = "width=device-width, initial-scale=1, viewport-fit=cover";

/** A document with just what lockZoom touches. */
function fakeDoc(content: string | null = META) {
  const attrs = new Map<string, string>();
  const listeners = new Map<string, { f: (e: Event) => void; o: unknown }>();
  const meta = content === null ? null : {
    c: content,
    getAttribute: () => meta!.c,
    setAttribute: (_: string, v: string) => { meta!.c = v; },
  };
  const doc = {
    querySelector: (s: string) => (s === 'meta[name="viewport"]' ? meta : null),
    addEventListener: (t: string, f: (e: Event) => void, o: unknown) => { listeners.set(t, { f, o }); },
    removeEventListener: (t: string) => { listeners.delete(t); },
    documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) },
  };
  /** Fires a gesture event; whether it was prevented. */
  const fire = (t: string) => { let prevented = false; listeners.get(t)?.f({ preventDefault: () => { prevented = true; } } as Event); return prevented; };
  return { doc: doc as unknown as Parameters<typeof lockZoom>[0], meta, attrs, listeners, fire };
}

describe("the zoom lock in the Home Screen app (T175)", () => {
  it("standalone: the meta, the root's marker and the gesture events, all three", () => {
    const d = fakeDoc();
    lockZoom(d.doc, true);
    expect(d.meta!.c).toBe(`${META}, ${LOCK_VIEWPORT}`);
    expect(d.attrs.has("data-zoom-lock")).toBe(true);
    expect(d.fire("gesturestart")).toBe(true);
    expect(d.fire("gesturechange")).toBe(true);
    // passive: false, or WebKit ignores the preventDefault
    expect(d.listeners.get("gesturestart")!.o).toEqual({ passive: false });
    expect(d.listeners.get("gesturechange")!.o).toEqual({ passive: false });
  });
  it("a Safari tab (not standalone): nothing changes, page zoom stays", () => {
    const d = fakeDoc();
    lockZoom(d.doc, false);
    expect(d.meta!.c).toBe(META);
    expect(d.attrs.size).toBe(0);
    expect(d.listeners.size).toBe(0);
  });
  it("undoing it puts everything back", () => {
    const d = fakeDoc();
    lockZoom(d.doc, true)();
    expect(d.meta!.c).toBe(META);
    expect(d.attrs.size).toBe(0);
    expect(d.listeners.size).toBe(0);
  });
  it("no viewport meta: the other two layers still lock", () => {
    const d = fakeDoc(null);
    lockZoom(d.doc, true);
    expect(d.attrs.has("data-zoom-lock")).toBe(true);
    expect(d.fire("gesturestart")).toBe(true);
  });
  it("the meta gains the lock once", () => {
    expect(lockedViewport(META)).toBe(`${META}, maximum-scale=1, user-scalable=no`);
    expect(lockedViewport(lockedViewport(META))).toBe(lockedViewport(META));
  });
});

describe("the lock's wiring (T175)", () => {
  const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
  const main = fs.readFileSync(new URL("../board/src/main.tsx", import.meta.url), "utf8");
  it("the root's touch-action is pan-x pan-y only under the lock's marker", () => {
    expect(css).toMatch(/html\[data-zoom-lock\]\s*\{\s*touch-action: pan-x pan-y;\s*\}/);
    expect(css.match(/touch-action: pan-x pan-y/g)).toHaveLength(1);
  });
  it("the page installs it from the board's standalone test", () => {
    expect(main).toMatch(/lockZoom\(document, isStandalone\(/);
  });
});
