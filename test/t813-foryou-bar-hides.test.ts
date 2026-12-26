// @vitest-environment jsdom
// T813: with nothing waiting the For you bar slides off the screen and is gone; an arrival slides it back up and nudges.
// Empty at mount it's simply not there; items gone and back within HIDE_AFTER never bounce it; an emptied open stack
// closes first. The board's bottom room for the bar keys on the same `data-gone`.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardStack, HIDE_AFTER } from "../board/src/stack/CardStack";

let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

const draw = (items: string[], note?: string) => act(async () => {
  root.render(createElement(CardStack<string>, {
    variant: "floating", label: "For you", items, getKey: k => k, titleOf: k => k,
    renderItem: k => createElement("div", null, k), note,
  }));
});
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const layer = () => document.querySelector<HTMLElement>(".fy-floating")!;
const bar = () => document.querySelector<HTMLButtonElement>(".fy-bar")!;
const gone = () => layer().hasAttribute("data-gone");

describe("T813 For you bar hides with nothing waiting", () => {
  it("is gone from the first frame when the board loads with nothing waiting, with no arrival mark", async () => {
    await draw([]);
    expect(gone()).toBe(true);
    expect(layer().hasAttribute("data-arrived")).toBe(false);
    expect(bar().disabled).toBe(true);
  });

  it("shows from the first frame when items are waiting at load", async () => {
    await draw(["D1"]);
    expect(gone()).toBe(false);
    expect(layer().hasAttribute("data-arrived")).toBe(false);
  });

  it("slides back up on an arrival, marked for the nudge in place of the pulse", async () => {
    await draw([]);
    const button = bar();
    await draw(["D1"]);
    expect(bar()).toBe(button);
    expect(gone()).toBe(false);
    expect(layer().hasAttribute("data-arrived")).toBe(true);
    expect(button.classList.contains("fy-pulse")).toBe(false);
    expect(button.disabled).toBe(false);
    // a further arrival to the showing bar pulses as before, and the nudge's timing goes back to its own
    await draw(["D1", "D2"]);
    expect(button.classList.contains("fy-pulse")).toBe(true);
    expect(layer().hasAttribute("data-arrived")).toBe(false);
  });

  it("drops the arrival mark once the stack is opened, so the nudge keeps its own delay after", async () => {
    await draw([]);
    await draw(["D1"]);
    expect(layer().hasAttribute("data-arrived")).toBe(true);
    await act(async () => bar().click());
    expect(layer().hasAttribute("data-arrived")).toBe(false);
  });

  it("goes HIDE_AFTER after the last item leaves, not before", async () => {
    await draw(["D1"]);
    await draw([]);
    expect(gone()).toBe(false);
    await wait(HIDE_AFTER - 50);
    expect(gone()).toBe(false);
    await wait(50);
    expect(gone()).toBe(true);
  });

  it("never bounces when an item leaves and another comes within the second", async () => {
    await draw(["D1"]);
    await draw([]);
    await wait(HIDE_AFTER / 2);
    await draw(["D2"]);
    await wait(HIDE_AFTER * 2);
    expect(gone()).toBe(false);
    expect(layer().hasAttribute("data-arrived")).toBe(false);
    expect(bar().classList.contains("fy-pulse")).toBe(true);
  });

  it("closes an open stack emptied by its last answer at once, and only then goes", async () => {
    await draw(["D1"]);
    await act(async () => bar().click());
    expect(bar().getAttribute("aria-expanded")).toBe("true");
    await draw([]);
    expect(bar().getAttribute("aria-expanded")).toBe("false");
    expect(layer().dataset.open).toBe("false");
    expect(gone()).toBe(false);
    await wait(HIDE_AFTER);
    expect(gone()).toBe(true);
  });
});

describe("T813 with a line to show on the bar (T804: a dropped press)", () => {
  const line = "“Ink” not sent: D12 was answered elsewhere";

  it("stays while the line shows after the last item went, and goes a second after it clears", async () => {
    await draw(["D12"]);
    await draw([], line);
    await wait(8000);
    expect(gone()).toBe(false);
    expect(bar().textContent).toContain(line);
    await draw([]);
    await wait(HIDE_AFTER - 50);
    expect(gone()).toBe(false);
    await wait(50);
    expect(gone()).toBe(true);
  });

  it("is there at mount for a line, and comes back for one, with nothing waiting and no arrival mark", async () => {
    await draw([], line);
    expect(gone()).toBe(false);
    await draw([]);
    await wait(HIDE_AFTER);
    expect(gone()).toBe(true);
    await draw([], line);
    expect(gone()).toBe(false);
    expect(layer().hasAttribute("data-arrived")).toBe(false);
  });
});

describe("T813 styles", () => {
  const css = readFileSync("board/src/ly1/board.css", "utf8");

  it("slides the gone bar off by its own translate, 220 ms ease-in down and 280 ms ease-out up, then hides it", () => {
    expect(css).toContain(".fy-floating { --fy-in-t: 280ms; --fy-out-t: 220ms; --fy-ease-in: cubic-bezier(0.4, 0, 1, 1); }");
    expect(css).toMatch(/\.fy-floating\[data-gone\] \.fy-bar \{ translate: 0 calc\(var\(--fy-bottom\) \+ var\(--fy-barh\) \+ 32px\); visibility: hidden;/);
    expect(css).toContain("transition: translate var(--fy-out-t) var(--fy-ease-in), visibility 0s var(--fy-out-t); }");
    expect(css).toContain("translate var(--fy-in-t) var(--ease-out), opacity var(--fy-in-t) var(--ease-out), visibility 0s; }");
  });

  it("fades in place under reduced motion", () => {
    // the block that holds the bar's own rule: the file has others, before it and after
    const reduce = (css.match(/@media \(prefers-reduced-motion: reduce\) \{\n[\s\S]*?\n\}/g) ?? []).find(b => b.includes(".fy-floating[data-gone] .fy-bar")) ?? "";
    expect(reduce).toContain(".fy-floating[data-gone] .fy-bar { translate: none; opacity: 0; transition: opacity var(--fy-out-t) var(--fy-ease-in), visibility 0s var(--fy-out-t) !important; }");
    expect(reduce).toContain(".fy-floating .fy-bar { transition: opacity var(--fy-in-t) var(--ease-out), visibility 0s !important; }");
  });

  it("nudges as the slide lands after an arrival", () => {
    expect(css).toContain('.fy-floating[data-arrived][data-open="false"] .fy-bar[data-unread="true"]:not(.fy-pulse, :active)::after { animation-delay: var(--fy-in-t); }');
  });

  it("keeps the board's bottom room for the bar only while it shows", () => {
    expect(css).toContain(".rmb:has(:where(.fy-floating:not([data-gone]))) .rm-shell.fab-room { padding-bottom: calc(64px + 1.5rem");
    expect(css).toContain(":root[data-chat-in-view]:has(:where(.fy-floating:not([data-gone]))) .rmb .chat-pane[data-phone] { padding-bottom: calc(var(--chat-foot-h, 7.5rem) + 76px); }");
    expect(css).not.toMatch(/^\.rmb \.rm-shell\.fab-room \{/m);
  });
});
