// @vitest-environment jsdom
// T300: a hidden member's Watch sits in its card's top row, right after the codes, with lucide's eye; there is no Watch
// row at the card's foot; pressing it opens Watch and not the card. A member that isn't hidden has no Watch at all.
// T541: the card is the kanban's (StartedFace with its member, T540: the eye alone), the old shape's AgentFace gone.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentOf, Card, StartedFace } from "../board/src/ly1/faces";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const state = { inbox: {}, watch: { people: {}, runs: [] }, progress: { members: { eng1: ["T298"] } }, releases: null, next: [], silences: {} } as any;
const a = agentOf({ who: "eng1", now: "T298: the racing test" } as any, state, null);

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const draw = async (onWatch?: () => void) => {
  const onOpen = vi.fn();
  await act(async () => { root.render(createElement(Card, { id: "T298", onOpen }, createElement(StartedFace, { t: { id: "T298", text: "the racing test" }, chip: null, state, member: { a, onWatch } }))); });
  return onOpen;
};

describe("Watch in the card's top row (T300)", () => {
  it("sits in the top row right after the codes, with the eye, and nowhere else", async () => {
    await draw(() => {});
    const buttons = host.querySelectorAll("[data-watch-button]");
    expect(buttons).toHaveLength(1);
    const b = buttons[0]!, meta = host.querySelector(".meta")!;
    expect(b.getAttribute("aria-label")).toBe("Watch eng1's screen");
    expect(b.querySelector("svg.lucide-eye")).not.toBeNull();
    // the top row: the number, then Watch, then the right end
    const [codes, watch] = [...meta.children];
    expect(codes!.textContent).toMatch(/T298$/);
    expect(watch!.contains(b)).toBe(true);
    // the card's children: the top row, the title, nothing more (no Watch row at the foot)
    const card = host.querySelector("article")!;
    expect([...card.children].slice(0, 2).map(c => c.tagName)).toEqual(["DIV", "H3"]);
    expect(card.querySelectorAll("[data-watch-button]")).toHaveLength(1);
  });
  it("opens Watch, not the card; the rest of the card still opens it", async () => {
    const onWatch = vi.fn();
    const onOpen = await draw(onWatch);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-watch-button]")!.click(); });
    expect(onWatch).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLElement>("[data-card-title]")!.click(); });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
  it("a member that isn't hidden has no Watch", async () => {
    await draw(undefined);
    expect(host.querySelector("[data-watch-button]")).toBeNull();
  });
});
