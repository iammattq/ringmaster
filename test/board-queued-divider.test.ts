// T134: Queued's divider only when it divides. With no New cards, Queued is any column: no New label, no hairline, no
// Briefed label, the Briefed cards right under the head. New, the hairline and the Briefed label come in together (the
// board's collapse motion) when a card arrives in New. (T541: the drop box an Ideas card dragged over Queued opened went
// with the Ideas column; nothing drags between columns in the new shape.)
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { QueuedSections } from "../board/src/ly1/columns";
import { moveOf } from "../board/src/model";

const newList = (ids: string[]) => (empty: unknown) =>
  createElement("div", { role: "list", "aria-label": "New" }, ...ids.map(id => createElement("div", { key: id, "data-id": id })), ids.length ? null : (empty as never));
const draw = (fresh: string[], briefed: number) => renderToStaticMarkup(createElement(QueuedSections, {
  fresh: fresh.length, briefed, newList: newList(fresh),
  emptyLine: createElement("p", { "data-empty-line": "" }, "Nothing queued."),
  briefedLists: createElement("div", { role: "list", "aria-label": "Briefed" }, createElement("div", { "data-id": "B" })),
}));

describe("Queued with no New cards (1)", () => {
  const h = draw([], 2);
  it("no hairline, no labels", () => {
    expect(h).not.toContain("data-queued-hairline");
    expect(h).not.toMatch(/data-queued-label/);
  });
  it("New's list stays, empty and first (so Briefed, registered after it, keeps the band between them), then the Briefed cards", () => {
    expect(h).toMatch(/aria-label="New"><\/div><div data-briefed=""><div role="list" aria-label="Briefed"/);
  });
});

describe("New cards: the sections and the hairline between them (2)", () => {
  const h = draw(["A"], 2);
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
  it("no Briefed cards: New alone, no hairline", () => {
    const n = draw(["A"], 0);
    expect(n).toContain('data-queued-label="new"');
    expect(n).not.toMatch(/data-queued-hairline|data-queued-label="briefed"/);
  });
});

describe("a drop in Queued (3)", () => {
  it("a drop in New queues it in New, the same call as today", () => {
    expect(moveOf({ from: "todo", to: "queued", key: "T1", index: 0 } as never, { todo: [{ id: "T1", text: "x", at: "" }], fresh: [], ready: [], waiting: [] })).toEqual({ kind: "queue", id: "T1", before: null });
  });
});
