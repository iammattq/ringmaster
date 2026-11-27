// T136 (1) and (2): Ideas' and Questions' "+" leave their heads for a full-width New idea / New question button at the
// top of their cards (alone when there are none), which grows into the same dialog (its morph, add-todo / add-question,
// moves to it); each head's right side has a chevron that collapses its cards and keeps the head and its count. Collapsed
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
beforeEach(() => stored.clear());

const draw = (s: unknown, phone = false) => {
  media.matches = phone;
  const api = new Proxy({}, { get: () => async () => ({}) });
  return renderToStaticMarkup(createElement(Ly1Board, { board: api, state: s, live: null, dark: true, onTheme: noop, updated: false }));
};
/** The Ideas column's markup, Questions included (they share its container). */
const ideas = (h: string) => { const i = h.indexOf('aria-label="Ideas" data-column'), j = h.indexOf('aria-label="Queued" data-column'); expect(i).toBeGreaterThan(-1); return h.slice(i, j > i ? j : undefined); };
const head = (h: string) => ideas(h).match(/<header data-column-head[\s\S]*?<\/header>/)![0];
const qHead = (h: string) => ideas(h).match(/<header [^>]*data-questions-head[\s\S]*?<\/header>/)![0];
/** The Ideas cards' part: from the head to the Questions section. */
const ideasCards = (h: string) => { const c = ideas(h); return c.slice(c.indexOf("</header>"), c.indexOf("data-questions")); };
const questionsCards = (h: string) => { const c = ideas(h); return c.slice(c.indexOf("</header>", c.indexOf("data-questions-head"))); };

for (const phone of [false, true]) {
  describe(`${phone ? "the phone" : "desktop"}: New idea and New question (T136 1, 2)`, () => {
    it("the heads' + are gone: no Add idea or Ask a question button in either head", () => {
      const h = draw(state(), phone);
      expect(head(h)).not.toMatch(/aria-label="Add idea"|aria-label="Ask a question"|lucide-plus/);
      expect(qHead(h)).not.toMatch(/aria-label="Add idea"|aria-label="Ask a question"|lucide-plus/);
    });
    it("a full-width New idea button sits before the first idea; New question before the first question", () => {
      const h = draw(state(), phone), c = ideasCards(h), q = questionsCards(h);
      expect(c).toMatch(/<button[^>]*data-new="idea"[^>]*>[\s\S]*?New idea<\/span><\/button>/);
      expect(c.indexOf('data-new="idea"')).toBeLessThan(c.indexOf('data-id="T'));
      expect(q).toMatch(/<button[^>]*data-new="question"[^>]*>[\s\S]*?New question<\/span><\/button>/);
      expect(q.indexOf('data-new="question"')).toBeLessThan(q.indexOf('data-id="Q1"'));
      expect(c.match(/<button[^>]*data-new="idea"[^>]*>/)![0]).toMatch(/\bw-full\b/);
    });
    it("alone when there are none: no empty line beside it", () => {
      const h = draw(state({ todo: [], questions: [] }), phone);
      expect(ideasCards(h)).toContain('data-new="idea"');
      expect(questionsCards(h)).toContain('data-new="question"');
      expect(ideas(h)).not.toMatch(/No ideas yet|No questions\./);
    });
    it("the heads carry a chevron, open: it points down and says it collapses", () => {
      const h = draw(state(), phone);
      expect(head(h)).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Collapse Ideas"/);
      expect(qHead(h)).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Collapse Questions"/);
      expect(head(h)).toContain("lucide-chevron-down");
    });
    it("collapsed Ideas: its head and count stay, its cards and New idea go; Questions stays open", () => {
      stored.set("ringmaster:collapsed:ideas", "1");
      const h = draw(state(), phone);
      expect(head(h)).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Expand Ideas"/);
      expect(head(h)).toMatch(/>Ideas<\/h2>/);
      expect(head(h)).toMatch(/>2<\/span>/);
      expect(ideasCards(h)).not.toMatch(/data-new="idea"|data-id="T4"|data-id="T5"/);
      expect(questionsCards(h)).toContain('data-new="question"');
      expect(questionsCards(h)).toContain('data-id="Q1"');
    });
    it("collapsed Questions: its head and count stay, its cards and New question go; Ideas stays open", () => {
      stored.set("ringmaster:collapsed:questions", "1");
      const h = draw(state(), phone);
      expect(qHead(h)).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Expand Questions"/);
      expect(qHead(h)).toMatch(/>Questions<\/h2>[\s\S]*>2<\/span>/);
      expect(questionsCards(h)).not.toMatch(/data-new="question"|data-id="Q1"/);
      expect(ideasCards(h)).toContain('data-new="idea"');
    });
  });
}

describe("the buttons open the same dialogs, with the same morph (T136 1, 2)", () => {
  it("New idea carries add-todo's layoutId and opens Add idea; New question carries add-question's and opens Ask", () => {
    expect(board).toMatch(/<NewButton[^>]*morph=\{morphId\('add-todo'\)\}[^>]*onClick=\{\(\) => setAdding\(true\)\}/);
    expect(board).toMatch(/<NewButton[^>]*morph=\{morphId\('add-question'\)\}[^>]*onClick=\{\(\) => setAsking\(true\)\}/);
    expect(board).toContain('<StatusCardDialog id="add-todo" open={adding}');
    expect(board).toContain('<StatusCardDialog id="add-question" open={asking}');
  });
  it("light mode gives the button the default border as its edge (the subtle one is lost on the grey column)", () => {
    const css = fs.readFileSync(path.join(root, "board/src/ly1/board.css"), "utf8");
    expect(css).toMatch(/html:not\(\.dark\) \.rmb button\.new-button \{ box-shadow: inset 0 0 0 1px var\(--color-border-default\); \}/);
  });
  it("the button keeps its place while its dialog is open (the morph leaves from it and comes back to it)", async () => {
    const { NewButton } = await import("../board/src/ly1/columns");
    const shut = renderToStaticMarkup(createElement(NewButton, { label: "New idea", kind: "idea", morph: "m", open: false, onClick: noop }));
    const open = renderToStaticMarkup(createElement(NewButton, { label: "New idea", kind: "idea", morph: "m", open: true, onClick: noop }));
    expect(shut).toMatch(/^<button/);
    expect(open).toMatch(/^<div aria-hidden="true"/);
    expect(open).not.toContain("<button");
  });
});
