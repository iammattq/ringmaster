// T406 step 3: the left column as Q602 has it, drawn whole (the harness is board-ideas-buttons.test.ts'): the open count,
// Ask (its box, then its threads; a read answer one line), Brainstorms, Studies, then Later folded to its count. A read
// answer is out of Your work.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// the strip's tooltip is a portal to document.body, which the server renderer has no use for: drawn as nothing here
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const root = path.join(import.meta.dirname, "..");
const board = fs.readFileSync(path.join(root, "board/src/ly1/Board.tsx"), "utf8");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));
const at = "2026-11-24T12:00:00Z";
const answer = { at, text: "Indexes." };
const questions = [
  { id: "Q1", at, text: "Why is the search slow?", answer, read: at },
  { id: "Q2", at, text: "Which font?", answer },
  { id: "Q3", at, text: "Which rim?", brainstorm: true, answer },
];
const state = (over: object = {}) => ({ ...fixture, questions, ...over });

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
// Ideas open from its rail on desktop (T268; the phone has no rail), so its column is there to read
beforeEach(() => { stored.clear(); stored.set("ringmaster:rail:ideas", "1"); });

const draw = (s: unknown, phone = false) => {
  media.matches = phone;
  const api = new Proxy({}, { get: () => async () => ({}) });
  return renderToStaticMarkup(createElement(Ly1Board, { board: api, state: s, live: null, dark: true, onTheme: noop, updated: false }));
};
const left = (h: string) => { const i = h.indexOf('aria-label="Ideas" data-column'), j = h.indexOf('aria-label="Queued" data-column'); expect(i).toBeGreaterThan(-1); return h.slice(i, j); };

for (const phone of [false, true]) {
  describe(`${phone ? "the phone" : "desktop"}: the left column (T406 step 3)`, () => {
    it("top to bottom: the open count, Ask's box, Ask's threads, Brainstorms, Later; the head still reads Ideas", () => {
      const c = left(draw(state(), phone));
      const at = (s: string) => { const i = c.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
      expect(at("data-open-count")).toBeLessThan(at("data-ask-box"));
      expect(at("data-ask-box")).toBeLessThan(at('data-id="Q1"'));
      expect(at('data-id="Q1"')).toBeLessThan(at("data-brainstorms"));
      expect(at("data-brainstorms")).toBeLessThan(at("data-later"));
      expect(c).toMatch(/Open: 1 brainstorm, \d+ stud/);
      expect(c).toMatch(/<header data-column-head[\s\S]*?>Ideas</);
    });
    it("a read answer is one line; an unread one its card", () => {
      const c = left(draw(state(), phone));
      expect(c).toMatch(/class="ask-row" data-id="Q1"[^>]*>[\s\S]*?data-ask-line/);
      expect(c).toMatch(/<article data-id="Q2"/);
    });
    it("a read answer is out of Your work; an unread one in it", () => {
      const h = draw(state(), phone);
      expect(h).not.toMatch(/answer-Q1"/);
      expect(h).toMatch(/answer-Q2"/);
    });
    it("no open count while there are no brainstorms or studies", () => {
      const c = left(draw(state({ questions: questions.slice(0, 2), studies: [] }), phone));
      expect(c).not.toContain("data-open-count");
    });
  });
}
