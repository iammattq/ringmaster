// @vitest-environment jsdom
// T626: Done's Release… is the Release dialog's green (its class); T629: on the version's line, pushed to its right edge;
// off while releasing or with nothing to cut, still the green (levain's disabled dims it).
import fs from "node:fs";
import path from "node:path";
import { act, createElement, type ReactNode } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { KanbanPartsContext, kanbanColumns, type KanbanParts } from "../board/src/ly1/shape/Kanban";
import { GREEN } from "../board/src/Release";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type S = Record<string, any>;
const sample = (): S => JSON.parse(fs.readFileSync(path.resolve("board/e2e/fixture/ideas.json"), "utf8"));
const parts = (state: S): KanbanParts => ({
  queued: null, strip: null, agents: [], openAgent: null, setOpenAgent: () => undefined, watch: () => undefined, watchCard: () => undefined,
  target: id => (id ? state.releases?.targets?.[id] : undefined), poolButton: null, marks: null, chat: {} as never,
  TapCard: ({ id, children }) => createElement("div", { "data-card": id }, children),
});
async function release(state: S, over: S = {}) {
  const value = { state, m: { items: [], cut: {}, deployGo: () => Promise.resolve(true), ...over }, idea: state.ideas[0], view: "project", setView: () => {}, pickIdea: () => {}, open: () => {} } as unknown as ShapeValue;
  const cols = kanbanColumns(state as never);
  await act(async () => root.render(createElement(ShapeContext.Provider, { value }, createElement(KanbanPartsContext.Provider, { value: parts(state) },
    ...cols.map(c => createElement("section", { key: c.title }, c.body as ReactNode))))));
  return host.querySelector('[data-release="v0.37.0"] [data-release-open]') as HTMLButtonElement;
}
const css = fs.readFileSync(path.resolve("board/src/ly1/board.css"), "utf8");

describe("Done's Release… (T626)", () => {
  it("wears the Release dialog's green: the primary Button with its class, no outline", async () => {
    const b = await release(sample());
    expect(b.classList.contains(GREEN)).toBe(true);
    expect(b.className).toContain("bg-[var(--color-primary)]");
    expect(b.className).not.toContain("pill-gradient-border");
    expect(b.disabled).toBe(false);
  });
  it("sits on the version's line (T629): in the group's head after the pill, pushed to the right edge", async () => {
    const b = await release(sample());
    const head = b.closest("header")!;
    expect(head.matches("[data-release] > header.kb-group-head")).toBe(true);
    expect(head.firstElementChild?.textContent).toBe("v0.37.0");
    // levain's Button sits in a span of its own: the slot round that is the head's last item, pushed right
    const slot = head.lastElementChild!;
    expect(slot.matches("span.ml-auto[data-release-slot]")).toBe(true);
    expect(head.querySelector("[data-release-pill]")?.nextElementSibling).toBe(slot);
    expect(slot.contains(b)).toBe(true);
    expect(host.querySelector(".kb-release-row")).toBeNull();
    expect(css).not.toContain("kb-release-row");
    // the head is inset 0.25rem; the slot steps back out so its right edge is the cards' (T626's edge kept)
    expect(css).toMatch(/\.rmb \.kb-group-head > \[data-release-slot\] \{ margin-right: -0\.25rem; \}/);
  });
  it("off while releasing or with nothing to cut: still the green, disabled (levain dims it)", async () => {
    const going = sample();
    going.releases.versions[0].go = going.at;
    let b = await release(going);
    expect(b.disabled).toBe(true);
    expect(b.classList.contains(GREEN)).toBe(true);
    expect(b.className).toContain("disabled:opacity-50");
    b = await release(sample(), { cut: null });
    expect(b.disabled).toBe(true);
  });
});
