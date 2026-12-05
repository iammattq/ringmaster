// @vitest-environment jsdom
// T449: the page's unsticker wired into the board's dialogs, through a mounted dialog (react-dom/client and act). On a
// phone (a coarse pointer), a dialog closed with its field still focused (Escape, a swipe: Safari sends no focusout,
// and the field is gone by the time the dialog's cleanup runs) nudges the page once the keyboard is down; one closed
// with nothing typed in leaves the page alone; on a desktop nothing is watched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const scrolls: number[] = [];
const mount = async (coarse: boolean) => {
  vi.resetModules();
  window.matchMedia = ((q: string) => ({ matches: coarse && q.includes("coarse"), media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
  const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  const { act, createElement } = await import("../board/node_modules/react");
  const { createRoot } = await import("../board/node_modules/react-dom/client");
  const { DialogBody } = await import("../board/src/dialog");
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(DialogBody, null, createElement("textarea", { id: "note" }))); });
  const close = async () => { await act(async () => { root.unmount(); }); host.remove(); };
  return { box: host.querySelector("textarea")!, close };
};
// Safari: a focused field taken out with its dialog sends no focusout
const noFocusout = (e: Event) => e.stopImmediatePropagation();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "Date"] });
  scrolls.length = 0;
  vi.spyOn(window, "scrollTo").mockImplementation(((o: ScrollToOptions) => { scrolls.push(o.top!); }) as never);
  window.addEventListener("focusout", noFocusout, true);
});
afterEach(() => {
  window.removeEventListener("focusout", noFocusout, true);
  vi.restoreAllMocks(); vi.useRealTimers();
});

describe("a dialog's close (T449)", () => {
  it("on a phone, closed with its field focused, nudges the page once the keyboard is down", async () => {
    const { box, close } = await mount(true);
    box.focus();
    await close();
    expect(document.activeElement).not.toBe(box);
    vi.advanceTimersByTime(400);
    // jsdom's page is too short to scroll: the nudge is down 1px
    expect(scrolls).toEqual([1]);
  });
  it("on a phone, closed with nothing typed in, leaves a page that reads right alone", async () => {
    const { close } = await mount(true);
    await close();
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
  });
  it("on a desktop, watches nothing", async () => {
    const { box, close } = await mount(false);
    box.focus();
    await close();
    vi.advanceTimersByTime(2000);
    expect(scrolls).toEqual([]);
  });
});
