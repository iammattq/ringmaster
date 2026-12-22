// @vitest-environment jsdom
// T792 supersedes T647's folding section. The same bar stays mounted across arrivals and removals.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CardStack } from "../board/src/stack/CardStack";

let root: Root;
const opened = vi.fn(), shown = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const draw = (items: string[], openKey?: string) => act(async () => {
  root.render(createElement(CardStack<string>, {
    variant: "floating", label: "For you", items, getKey: k => k, titleOf: k => k,
    renderItem: k => createElement("div", null, k), onShown: shown, onOpen: opened, openKey,
  }));
});
const bar = () => document.querySelector<HTMLButtonElement>(".fy-bar")!;
const deck = () => document.querySelector<HTMLElement>(".fy-deck")!;
const click = (el: HTMLElement) => act(async () => el.click());
const key = (key: string) => act(async () => {
  deck().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
});

it("keeps one bar mounted across emptying and pulses on arrival without counting hidden cards as viewed", async () => {
  // T813: empty at mount the bar is gone (t813-foryou-bar-hides.test.ts); an arrival to a showing bar pulses
  await draw(["D0"]);
  const button = bar();
  await draw(["D0", "D1"]);
  expect(bar()).toBe(button);
  expect(button.disabled).toBe(false);
  expect(button.classList.contains("fy-pulse")).toBe(true);
  expect(shown).not.toHaveBeenCalled();
  await draw(["D1"]);
  await click(button);
  expect(shown).toHaveBeenLastCalledWith(["D1"]);
  await draw([]);
  expect(bar()).toBe(button);
  expect(button.classList.contains("fy-pulse")).toBe(false);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(shown).toHaveBeenLastCalledWith([]);
  await draw(["D2"]);
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

it("cycles through twelve cards in both directions and keeps the dialog separate from the fan", async () => {
  const items = Array.from({ length: 12 }, (_, i) => "D" + i);
  await draw(items);
  expect(bar().classList.contains("fy-pulse")).toBe(false);
  await click(bar());
  expect(document.activeElement).toBe(deck());
  expect(document.querySelectorAll(".fy-deck-card:not([hidden])")).toHaveLength(5);
  for (const id of items) {
    expect(shown).toHaveBeenLastCalledWith([id]);
    await key("ArrowDown");
  }
  expect(shown).toHaveBeenLastCalledWith(["D0"]);
  await key("ArrowUp");
  await key("Enter");
  expect(opened).toHaveBeenCalledExactlyOnceWith("D11");
  await draw(items, "D11");
  expect(shown).toHaveBeenLastCalledWith([]);
  await key("Escape");
  expect(bar().getAttribute("aria-expanded")).toBe("true");
  await draw(items);
  expect(shown).toHaveBeenLastCalledWith(["D11"]);
  await key("Escape");
  expect(document.activeElement).toBe(bar());
  expect(shown).toHaveBeenLastCalledWith([]);
});

it("tapping a back card brings it forward, arrivals preserve that card, and tapping the front opens it", async () => {
  await draw(["A", "B", "C"]);
  await click(bar());
  await click(document.querySelector<HTMLElement>('[data-depth="2"]')!);
  expect(opened).not.toHaveBeenCalled();
  await draw(["new", "A", "B", "C"]);
  expect(shown).toHaveBeenLastCalledWith(["C"]);
  await click(document.querySelector<HTMLElement>('[data-depth="0"]')!);
  expect(opened).toHaveBeenCalledExactlyOnceWith("C");
  await click(document.querySelector<HTMLElement>(".fy-scrim")!);
  expect(bar().getAttribute("aria-expanded")).toBe("false");
});
