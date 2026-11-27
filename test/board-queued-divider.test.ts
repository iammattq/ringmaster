// T134: Queued's divider only when it divides. With no New cards, Queued is any column: no New label, no hairline, no
// Briefed label, the Briefed cards right under the head. New, the hairline and the Briefed label come in together (the
// board's collapse motion) when a card arrives in New, and while an Ideas card in the hand is over Queued, when New opens
// as a drop target (a dashed box a card's height); dragged back to Ideas, they go again.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { overQueued, QueuedSections } from "../board/src/ly1/columns";
import { moveOf } from "../board/src/model";

const newList = (ids: string[]) => (empty: unknown) =>
  createElement("div", { role: "list", "aria-label": "New" }, ...ids.map(id => createElement("div", { key: id, "data-id": id })), ids.length ? null : (empty as never));
const draw = (fresh: string[], briefed: number, over: boolean) => renderToStaticMarkup(createElement(QueuedSections, {
  fresh: fresh.length, briefed, over, dropHeight: 88, newList: newList(fresh),
  emptyLine: createElement("p", { "data-empty-line": "" }, "Nothing queued."),
  briefedLists: createElement("div", { role: "list", "aria-label": "Briefed" }, createElement("div", { "data-id": "B" })),
}));

describe("Queued with no New cards (1)", () => {
  const h = draw([], 2, false);
  it("no hairline, no labels, no drop box", () => {
    expect(h).not.toContain("data-queued-hairline");
    expect(h).not.toMatch(/data-queued-label/);
    expect(h).not.toContain("data-queued-drop");
  });
  it("New's list stays, empty and first (so Briefed, registered after it, keeps the band between them), then the Briefed cards", () => {
    expect(h).toMatch(/aria-label="New"><\/div><div data-briefed=""><div role="list" aria-label="Briefed"/);
  });
});

describe("New cards: the sections and the hairline between them (2)", () => {
  const h = draw(["A"], 2, false);
  it("New's label and its cards, the hairline, then Briefed's label and cards", () => {
    const at = (s: string) => h.indexOf(s);
    expect(at('data-queued-label="new"')).toBeGreaterThanOrEqual(0);
    expect(at('data-queued-label="new"')).toBeLessThan(at('data-id="A"'));
    expect(at('data-id="A"')).toBeLessThan(at("data-queued-hairline"));
    expect(at("data-queued-hairline")).toBeLessThan(at('data-queued-label="briefed"'));
    expect(at('data-queued-label="briefed"')).toBeLessThan(at('data-id="B"'));
  });
  it("New's label collapses above its list, the hairline and Briefed's label below it; New's list is never inside a collapse", () => {
    expect(h).toMatch(/data-collapse="queued-new"[^>]*><h3[^>]*data-queued-label="new"[^>]*>New<\/h3><\/div><div role="list" aria-label="New">/);
    expect(h).toMatch(/data-collapse="queued-divider"[^>]*><div data-queued-hairline=""[^>]*><\/div><h3[^>]*data-queued-label="briefed"[^>]*>Briefed<\/h3><\/div><div data-briefed="">/);
  });
  it("no drop box while nothing is over Queued", () => expect(h).not.toContain("data-queued-drop"));
  it("no Briefed cards: New alone, no hairline", () => {
    const n = draw(["A"], 0, false);
    expect(n).toContain('data-queued-label="new"');
    expect(n).not.toMatch(/data-queued-hairline|data-queued-label="briefed"/);
  });
});

describe("an Ideas card dragged over Queued (3)", () => {
  const h = draw([], 2, true);
  it("New opens as a drop target: its label, the dashed box a card's height in its list, the hairline", () => {
    expect(h).toContain('data-queued-label="new"');
    expect(h).toMatch(/aria-label="New"><div[^>]*data-collapse="queued-drop"[^>]*><div data-queued-drop=""[^>]*style="height:88px"/);
    expect(h).toContain("data-queued-hairline");
  });
  it("dragged out: as it was", () => expect(draw([], 2, false)).toBe(draw([], 2, false)) );
  it("nothing queued at all: the empty line, and the drop box instead while over", () => {
    expect(draw([], 0, false)).toContain("data-empty-line");
    expect(draw([], 0, false)).not.toContain("data-queued-drop");
    const o = draw([], 0, true);
    expect(o).toContain("data-queued-drop");
    expect(o).not.toContain("data-empty-line");
  });
  it("with New cards already, no extra box (levain's own gap shows where it lands)", () => expect(draw(["A"], 2, true)).not.toContain("data-queued-drop"));
  it("a drop in New queues it in New, the same call as today", () => {
    expect(moveOf({ from: "todo", to: "queued", key: "T1", index: 0 } as never, { todo: [{ id: "T1", text: "x", at: "" }], fresh: [], ready: [], waiting: [] })).toEqual({ kind: "queue", id: "T1", before: null });
  });
});

describe("overQueued: where the hand is", () => {
  const rect = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h }) as DOMRect;
  const queued = rect(500, 100, 400, 600), ideas = rect(50, 140, 400, 300);
  it("on as it enters Queued's column", () => expect(overQueued(false, 600, 300, queued, ideas)).toBe(true));
  it("off as it reaches Ideas' list (or just above or below it, as the drop's aim)", () => {
    expect(overQueued(true, 200, 300, queued, ideas)).toBe(false);
    expect(overQueued(true, 200, 120, queued, ideas)).toBe(false);
    expect(overQueued(true, 200, 480, queued, ideas)).toBe(false);
  });
  it("elsewhere (between the columns, over In progress) it stays as it was, as the drop's aim does", () => {
    expect(overQueued(true, 470, 300, queued, ideas)).toBe(true);
    expect(overQueued(true, 1000, 300, queued, ideas)).toBe(true);
    expect(overQueued(false, 1000, 300, queued, ideas)).toBe(false);
  });
  it("no Queued column on the page: off", () => expect(overQueued(true, 600, 300, null, ideas)).toBe(false));
});
