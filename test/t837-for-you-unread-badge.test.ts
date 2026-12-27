// @vitest-environment jsdom
// T837: the For you bar's badge counts the unread items, not all of them, and is gone once all are read; the bar stays
// while anything is in For you, and leaves nothing to find or name when it's empty (its slide away is t813's).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardStack, HIDE_AFTER } from "../board/src/stack/CardStack";
import { unreadKey } from "../board/src/stack/unread";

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
  localStorage.clear();
  vi.useRealTimers();
});

const draw = (items: string[], openKey: string | null = null) => act(async () => {
  root.render(createElement(CardStack<string>, {
    variant: "floating", label: "For you", items, getKey: k => k, titleOf: k => "Title " + k, readScope: "t837", openKey,
    renderItem: k => createElement("div", null, k),
  }));
});
const read = (...keys: string[]) => localStorage.setItem(unreadKey("t837"), JSON.stringify(keys));
const layer = () => document.querySelector<HTMLElement>(".fy-floating")!;
const bar = () => document.querySelector<HTMLButtonElement>(".fy-bar")!;
const badge = () => bar().querySelector(".fy-bar-n")?.textContent ?? null;
const name = () => bar().getAttribute("aria-label");
const key = (k: string) => act(async () => { document.querySelector(".fy-deck")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });

describe("T837 For you's badge", () => {
  it("counts the unread items, and the name says both counts", async () => {
    read("D1");
    await draw(["D1", "D2", "D3"]);
    expect(badge()).toBe("2");
    expect(name()).toBe("For you, 3 items, 2 unread");
  });

  it("is gone once all are read, the bar still there with its word", async () => {
    read("D1", "D2", "D3");
    await draw(["D1", "D2", "D3"]);
    expect(badge()).toBeNull();
    expect(name()).toBe("For you, 3 items");
    expect(bar().querySelector(".fy-bar-word")!.textContent).toBe("For you");
    expect(bar().disabled).toBe(false);
    expect(bar().dataset.empty).toBe("false");
    expect(layer().hasAttribute("data-gone")).toBe(false);
  });

  it("says one item as one", async () => {
    await draw(["D1"]);
    expect(name()).toBe("For you, 1 item, 1 unread");
  });

  it("drops as cards are read, in the open stack or in their dialog", async () => {
    await draw(["D1", "D2", "D3"]);
    expect(badge()).toBe("3");
    await draw(["D1", "D2", "D3"], "D3");
    await draw(["D1", "D2", "D3"]);
    expect(badge()).toBe("2");
    await act(async () => bar().click());
    expect(badge()).toBe("1");
    await key("ArrowDown");
    expect(badge()).toBeNull();
    await key("Escape");
    expect(badge()).toBeNull();
    expect(name()).toBe("For you, 3 items");
  });

  it("counts an item again once what there is to read in it is another (T1048), its place and its open stack as they were", async () => {
    let says = "D2:a1";
    const show = () => act(async () => {
      root.render(createElement(CardStack<string>, { variant: "floating", label: "For you", items: ["D1", "D2"], getKey: k => k, readKey: k => (k === "D2" ? says : k), titleOf: k => k, readScope: "t837", renderItem: k => createElement("div", null, k) }));
    });
    const edge = (k: string) => document.querySelector(`[data-stack-card="${k}"]`)!.parentElement!.hasAttribute("data-unread");
    read("D1", "D2:a1");
    await show();
    expect([badge(), edge("D2")]).toEqual([null, false]);
    await act(async () => bar().click());
    says = "D2:a2";
    await show();
    expect([badge(), edge("D1"), edge("D2")]).toEqual(["1", false, true]);
    await key("ArrowDown");
    expect(badge()).toBeNull();
    expect(JSON.parse(localStorage.getItem(unreadKey("t837"))!).sort()).toEqual(["D1", "D2:a2"]);
  });

  it("comes back at 1, with the pulse, for an arrival among read items", async () => {
    read("D1", "D2");
    await draw(["D1", "D2"]);
    await draw(["D1", "D2", "D3"]);
    expect(badge()).toBe("1");
    expect(bar().classList.contains("fy-pulse")).toBe(true);
  });
});

describe("T837 with For you empty", () => {
  it("has no badge and, gone, no named region; an arrival brings both back", async () => {
    await draw(["D1"]);
    expect(layer().getAttribute("aria-label")).toBe("For you");
    await draw([]);
    expect(badge()).toBeNull();
    expect(name()).toBe("For you, nothing waiting");
    await act(async () => { vi.advanceTimersByTime(HIDE_AFTER); });
    expect(layer().hasAttribute("data-gone")).toBe(true);
    expect(layer().hasAttribute("aria-label")).toBe(false);
    expect(bar().disabled).toBe(true);
    await draw(["D2"]);
    expect(layer().hasAttribute("data-gone")).toBe(false);
    expect(layer().getAttribute("aria-label")).toBe("For you");
    expect(badge()).toBe("1");
  });
});
