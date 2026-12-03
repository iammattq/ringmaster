// T406 step 4 (D-T406count): the left column's head shows no number beside Ideas; the Open line gives the counts. The
// other heads keep theirs; Ideas' phone pill and closed rail keep its count (no Open line there). The board is drawn
// whole as t406c-column.test.ts draws it.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Column, pill } from "../board/src/ly1/columns";

vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "board/e2e/fixture/state.json"), "utf8"));
const noop = () => {};
const media = { matches: false };
const stored = new Map<string, string>();
let Ly1Board: (p: object) => unknown;
beforeAll(async () => {
  Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
    matchMedia: () => ({ matches: media.matches, addEventListener: noop, removeEventListener: noop }),
    localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } });
  ({ Ly1Board } = await import("../board/src/ly1/Board"));
  Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
});
afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });
beforeEach(() => { stored.clear(); stored.set("ringmaster:rail:ideas", "1"); });

const draw = (phone: boolean) => {
  media.matches = phone;
  const api = new Proxy({}, { get: () => async () => ({}) });
  return renderToStaticMarkup(createElement(Ly1Board, { board: api, state: fixture, live: null, dark: true, onTheme: noop, updated: false }));
};
const headOf = (h: string, name: string) => { const i = h.indexOf(`aria-label="${name}" data-column`); expect(i).toBeGreaterThan(-1); return /<header data-column-head=""[^>]*>([\s\S]*?)<\/header>/.exec(h.slice(i))![1]!; };

for (const phone of [false, true]) {
  describe(`${phone ? "the phone" : "desktop"}: Ideas' head (D-T406count)`, () => {
    it("reads Ideas with no number beside it; Queued's head keeps its count", () => {
      const h = draw(phone);
      expect(fixture.todo.length).toBeGreaterThan(0);
      const ideas = headOf(h, "Ideas");
      expect(ideas).toContain(">Ideas</h2>");
      expect(ideas).not.toContain("data-count-badge");
      expect(headOf(h, "Queued")).toContain("data-count-badge");
    });
  });
}

describe("hideCount", () => {
  it("a head with hideCount draws no count; its pill keeps it", () => {
    const spec = { title: "Ideas", glyph: "todo" as const, count: 3, hideCount: true };
    expect(renderToStaticMarkup(createElement(Column, spec, null))).not.toContain("data-count-badge");
    expect(renderToStaticMarkup(createElement("div", null, pill(spec).count))).toContain(">3<");
  });
});
