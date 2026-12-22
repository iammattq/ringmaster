// @vitest-environment jsdom
// T814: at rest For you is a compact yellow button (its glyph, "For you", the count); a hover, keyboard focus, the open
// stack or a note unfolds the first unread card's title. The widths themselves are checked in the browser (board/e2e/t814.mjs).
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardStack } from "../board/src/stack/CardStack";
import { unreadKey } from "../board/src/stack/unread";

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
});
const draw = (items: string[], note?: string) => act(async () => {
  root.render(createElement(CardStack<string>, {
    variant: "floating", label: "For you", items, getKey: k => k, titleOf: k => "Title " + k, readScope: "t814", note,
    renderItem: k => createElement("div", null, k),
  }));
});
const more = () => document.querySelector<HTMLElement>(".fy-bar > .fy-bar-more")!;

describe("T814 For you button", () => {
  it("keeps the title and chevron in the part that folds, and the count out of it", async () => {
    await draw(["D1", "D2"]);
    expect(more().querySelector(".fy-bar-lead")!.textContent).toBe("Title D1");
    expect(more().querySelector(".fy-bar-up")).not.toBeNull();
    expect(more().querySelector(".fy-bar-n")).toBeNull();
    expect(document.querySelector(".fy-bar > .fy-bar-n")!.textContent).toBe("2");
  });

  it("names the first unread card, the one the stack opens on", async () => {
    localStorage.setItem(unreadKey("t814"), '["D1"]');
    await draw(["D1", "D2", "D3"]);
    expect(more().querySelector(".fy-bar-lead")!.textContent).toBe("Title D2");
  });

  it("carries a note in the title's place, marked so the button unfolds for it", async () => {
    await draw(["D1"], "not sent");
    expect(more().querySelector("[data-stack-note]")!.textContent).toBe("not sent");
  });
});

describe("T814 styles", () => {
  const css = readFileSync("board/src/ly1/board.css", "utf8");
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  it("puts dark words on the yellow at AA or better", () => {
    const [, y, ink] = /--fy-y: (#\w{6}); --fy-ink: (#\w{6});/.exec(css)!;
    expect(css).toContain("background: var(--fy-y); color: var(--fy-ink);");
    expect((lum(y!) + 0.05) / (lum(ink!) + 0.05)).toBeGreaterThan(4.5);
  });

  it("unfolds in 240 ms and folds in 200 ms, on hover only where there is a pointer that hovers", () => {
    expect(css).toContain("transition: grid-template-columns 200ms var(--ease-out), opacity 200ms var(--ease-out);");
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.fy-bar:hover:not\(\[data-empty="true"\]\) \.fy-bar-more \{ grid-template-columns: 1fr; opacity: 1; transition-duration: 240ms; \}/);
    expect(css).toContain('.fy-bar:focus-visible:not([data-empty="true"]) .fy-bar-more');
    expect(css).toContain(".fy-bar:has([data-stack-note]) .fy-bar-more");
    expect(css.match(/\.fy-bar:hover/g)).toHaveLength(2);
  });
});
