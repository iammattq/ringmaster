// T136 (1) and (2): Ideas' and Questions' "+" left their heads; since T259 (D-T259menu) New idea and New question aren't
// in the column at all, but in the board's add menu (AddMenu, levain's FabMenu) with New task. Each head's right side has a chevron that collapses its cards and keeps the head and its count. Collapsed
// or open is the viewer's own (localStorage) and starts open. The same on the phone.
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
const questions = [{ id: "Q1", at, text: "Why is the search slow?" }, { id: "Q2", at, text: "Which font?" }];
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
/** The Ideas column's markup, Questions included (they share its container). */
const ideas = (h: string) => { const i = h.indexOf('aria-label="Ideas" data-column'), j = h.indexOf('aria-label="Queued" data-column'); expect(i).toBeGreaterThan(-1); return h.slice(i, j > i ? j : undefined); };
const head = (h: string) => ideas(h).match(/<header data-column-head[\s\S]*?<\/header>/)![0];
const qHead = (h: string) => ideas(h).match(/<header [^>]*data-questions-head[\s\S]*?<\/header>/)![0];
/** T406 step 3: Ideas' cards are Later, the column's last section (its own head); Ask (Questions' list) leads. */
const lHead = (h: string) => ideas(h).match(/<header [^>]*data-later-head[\s\S]*?<\/header>/)![0];
const ideasCards = (h: string) => { const c = ideas(h); return c.slice(c.indexOf("</header>", c.indexOf("data-later-head"))); };
const questionsCards = (h: string) => { const c = ideas(h); const i = c.indexOf("</header>", c.indexOf("data-questions-head")); return c.slice(i, c.indexOf("data-brainstorms", i)); };

for (const phone of [false, true]) {
  describe(`${phone ? "the phone" : "desktop"}: New idea and New question (T136 1, 2)`, () => {
    it("the heads' + are gone: no Add idea or Ask a question button in either head", () => {
      const h = draw(state(), phone);
      expect(head(h)).not.toMatch(/aria-label="Add idea"|aria-label="Ask a question"|lucide-plus/);
      expect(qHead(h)).not.toMatch(/aria-label="Add idea"|aria-label="Ask a question"|lucide-plus/);
    });
    it("no New idea or New question in the column (T259: the add menu holds them), empty or not; no empty line", () => {
      for (const h of [draw(state(), phone), draw(state({ todo: [], questions: [] }), phone)]) {
        expect(ideas(h)).not.toMatch(/data-new=|New idea|New question/);
        expect(ideas(h)).not.toMatch(/No ideas yet|No questions\./);
      }
    });
    it("the sections carry a chevron: Ask's open, pointing down; Later's folded to start with (T406 step 3); none on the column's head", () => {
      const h = draw(state(), phone);
      expect(head(h)).not.toMatch(/aria-label="(Collapse|Expand) Ideas"/);
      expect(qHead(h)).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Collapse Ask"/);
      expect(qHead(h)).toContain("lucide-chevron-down");
      expect(lHead(h)).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Expand Later"/);
    });
    it("Later folded: its head and count stay, its cards go; Ask stays open", () => {
      const h = draw(state(), phone);
      expect(lHead(h)).toMatch(/>Later<\/h2>[\s\S]*>2<\/span>/);
      expect(ideasCards(h)).not.toMatch(/data-id="T4"|data-id="T5"/);
      expect(questionsCards(h)).toContain('data-id="Q1"');
    });
    it("Later opened (kept as \"0\"): its cards show", () => {
      stored.set("ringmaster:collapsed:ideas", "0");
      const h = draw(state(), phone);
      expect(lHead(h)).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Collapse Later"/);
      expect(ideasCards(h)).toContain('data-id="T4"');
    });
    it("collapsed Ask: its head and count stay, its box and threads go", () => {
      stored.set("ringmaster:collapsed:questions", "1");
      const h = draw(state(), phone);
      expect(qHead(h)).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Expand Ask"/);
      expect(qHead(h)).toMatch(/>Ask<\/h2>[\s\S]*>2<\/span>/);
      expect(questionsCards(h)).not.toMatch(/data-id="Q1"|data-ask-box/);
    });
  });
}

describe("New idea and New question live in the add menu (T259, D-T259menu)", () => {
  it("the board has no New buttons and no Add idea or Ask dialog of its own: AddMenu, on the Work tab, holds them", () => {
    expect(board).not.toMatch(/<NewButton|setAdding|setAsking|id="add-todo"|id="add-question"/);
    expect(board).toContain("{tab === 'work' && g('Add', addMenu, true)}");
  });
});
