// T482 (D-plustabs; before it T259's menu, D-T259menu): the board's + window, one round button at the bottom-right,
// levain's FabMenu (AddMenu.tsx), that opens one panel: Ask · Task · Idea tabs over one box. The motion, the fill switch
// and the close are FabMenu's own (levain's tests); here, what the board gives it: the panel and its tabs, the
// designer's colours (not a levain token), its place on the Work board only, the columns' room under it, the carry rule
// between tabs, and a Task or Idea card's chat starting with its filed words. The DOM's own run: board-add-menu-dom.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// the strip's tooltip is a portal to document.body, which the server renderer has no use for: drawn as nothing here
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const root = path.join(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(root, "board/src/ly1/board.css"), "utf8");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));

const noop = () => {};
const media = { matches: false };
const where = { search: "" };
let Ly1Board: (p: object) => unknown;
let FILL: { light: string; dark: string }, FILL_TEXT: { light: string; dark: string };
let carries: (a: { text: string; images: string[] }, b: { text: string; images: string[] }) => boolean;
let chatMessages: (lines: never[], brief?: null, streamed?: string, filed?: { id: string; text: string; images?: string[]; at: string } | null) => { key: string; from: string; text: string; images?: string[]; waiting?: boolean }[];
beforeAll(async () => {
  Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { get search() { return where.search; }, href: "http://x/", pathname: "/" },
    matchMedia: () => ({ matches: media.matches, addEventListener: noop, removeEventListener: noop }),
    // Ideas open from its rail on desktop (T268), so its column is there to read
    localStorage: { getItem: (k: string) => (k === "ringmaster:rail:ideas" ? "1" : null), setItem: noop, removeItem: noop } });
  ({ Ly1Board } = await import("../board/src/ly1/Board"));
  ({ FILL, FILL_TEXT, carries } = (await import("../board/src/ly1/AddMenu")) as never);
  ({ chatMessages } = (await import("../board/src/ly1/CardChat")) as never);
  Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
});
afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });

const draw = (phone = false, search = "") => {
  media.matches = phone; where.search = search;
  const api = new Proxy({}, { get: () => async () => ({}) });
  return renderToStaticMarkup(createElement(Ly1Board, { board: api, state: fixture, live: null, dark: true, onTheme: noop, updated: false }));
};
const column = (h: string, name: string) => { const i = h.indexOf(`aria-label="${name}" data-column`); expect(i).toBeGreaterThan(-1); const j = h.indexOf('data-column=""', i + 30); return h.slice(i, j > i ? j : undefined); };
const menu = (h: string) => { const i = h.indexOf("data-fab-menu"); return i < 0 ? "" : h.slice(h.lastIndexOf("<div", i)); };

for (const phone of [false, true]) {
  describe(`${phone ? "the phone (402)" : "desktop"}: the add menu`, () => {
    it("no New task, New idea or New question in the Ideas column", () => {
      expect(column(draw(phone), "Ideas")).not.toMatch(/data-new=|New task|New idea|New question/);
    });
    it("one round button, closed, a plus, named Open Add; its contents hidden until it opens", () => {
      const m = menu(draw(phone));
      expect(m).toMatch(/data-fab-menu="" data-open="false"/);
      expect(m).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Open Add"/);
      expect(m).toMatch(/data-glyph="plus"/);
      expect(m).toMatch(/role="dialog" aria-label="Add" aria-hidden="true" inert=""/);
    });
    it("one row only, the panel's (T482): pressed as it opens, its back row hidden (board.css)", () => {
      const m = menu(draw(phone));
      expect([...m.matchAll(/data-fab-item="(\w+)"/g)].map(x => x[1])).toEqual(["add"]);
      expect(css).toContain('.rmb [data-fab-level="add"] > header { display: none; }');
      // round 1: the panel sits in place and shows with the open's fade; the list never shows
      expect(css).toContain('.rmb [data-fab-level="add"] { transform: none !important; visibility: inherit !important; }');
      expect(css).toContain('.rmb [data-fab-menu]:has([data-fab-level="add"]) [data-fab-list] { visibility: hidden !important; }');
      expect(css).toContain('.rmb [data-fab-menu][data-open="true"]:has([data-fab-level="add"]) > [data-fab-content] { transition-delay: 0s !important; }');
    });
    it("the tabs: Ask, Task, Idea, in that order; Ask chosen the first time", () => {
      const m = menu(draw(phone));
      const tabs = [...m.matchAll(/role="radio" aria-checked="(\w+)"[^>]*><span>(\w+)</g)].map(x => [x[2], x[1]]);
      expect(tabs).toEqual([["Ask", "true"], ["Task", "false"], ["Idea", "false"]]);
      expect(m).not.toMatch(/New task|Save for later|New brainstorm|New idea|New question/);
    });
    it("one box per tab (ChatInput), only Ask's in view; each sends by its verb; each one's line on where it goes", () => {
      const m = menu(draw(phone));
      const form = (noun: string) => { const i = m.indexOf(`data-add-form="${noun}"`); expect(i).toBeGreaterThan(-1); return m.slice(m.lastIndexOf("<div", i), m.indexOf("data-add-form", i + 20) > 0 ? m.indexOf("data-add-form", i + 20) : undefined); };
      expect(form("question")).not.toMatch(/^<div[^>]*hidden/);
      expect(form("task")).toMatch(/^<div[^>]*hidden=""/);
      expect(form("idea")).toMatch(/^<div[^>]*hidden=""/);
      expect(form("question")).toMatch(/id="add-question-text"[\s\S]*aria-label="Ask"/);
      expect(form("task")).toMatch(/id="add-task-text"[\s\S]*aria-label="Queue"/);
      expect(form("idea")).toMatch(/id="add-todo-text"[\s\S]*aria-label="Save"/);
      expect(form("question")).toContain("Answered in Your work, without acting on it. Past two turns, the thread moves to Brainstorms.");
      expect(form("task")).toContain("It goes straight to Queued, for the PM to brief.");
      expect(form("idea")).toContain("It waits in Later, under the column.");
      // the model and effort pick on Task only
      expect(form("task")).toContain("data-task-pick-trigger");
      expect(form("idea") + form("question")).not.toContain("data-task-pick-trigger");
    });
    it("the columns keep room under their last card for it", () => {
      expect((draw(phone).match(/class="fab-room /g) ?? []).length).toBeGreaterThan(0);
    });
    it("only on the Work board: not on Releases or Metrics", () => {
      expect(menu(draw(phone, "?tab=done"))).toBe("");
      expect(menu(draw(phone, "?tab=metrics"))).toBe("");
    });
  });
}

describe("the designer's colours (D-T259menu), passed by the board, not a levain token", () => {
  it("dark: the word mark's cream #f5e9cf with #2b2418; light: a soft blue #dce5f6 with black", () => {
    expect(FILL).toEqual({ dark: "#f5e9cf", light: "#dce5f6" });
    expect(FILL_TEXT).toEqual({ dark: "#2b2418", light: "#000000" });
  });
  it("the mark on each fill is AA (4.5:1 or more)", () => {
    const lum = (hex: string) => {
      const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
    expect(ratio(FILL.dark, FILL_TEXT.dark)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(FILL.light, FILL_TEXT.light)).toBeGreaterThanOrEqual(4.5);
  });
  it("the cream is the word mark's: no new colour in the board's CSS, and the old button's are gone", () => {
    expect(css).toContain("--rm-wordmark: #f5e9cf;");
    expect(css).not.toMatch(/--rm-cream|--rm-on-cream|task-fab/);
  });
});

describe("T312: open, on its own fill, a highlight of the fill's own hue and a softer focused box (D-T312A)", () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const rule = (mode: "dark" | "light") => {
    const sel = mode === "dark" ? "html.dark .rmb [data-fab-content][data-levain-scheme] {" : "html:not(.dark) .rmb [data-fab-content][data-levain-scheme] {";
    const i = css.indexOf(sel); expect(i).toBeGreaterThan(-1);
    const body = css.slice(i, css.indexOf("}", i));
    return { canvas: /--color-surface-canvas: (#[0-9a-f]{6});/.exec(body)?.[1] ?? "", focus: /--rm-add-focus: (#[0-9a-f]{6});/.exec(body)?.[1] ?? "" };
  };
  for (const mode of ["dark", "light"] as const) {
    it(`${mode}: the row highlight is the fill lightened, its own hue; the text on it AA, the ring 3:1`, () => {
      const { canvas } = rule(mode), fill = FILL[mode];
      expect(lum(canvas)).toBeGreaterThan(lum(fill));
      // its channels keep the fill's order (cream: r > g > b; blue: b > g > r), so not a grey or white
      const order = (h: string) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return [0, 1, 2].sort((i, j) => c[j]! - c[i]!).join(); };
      expect(order(canvas)).toBe(order(fill));
      expect(ratio(canvas, fill)).toBeGreaterThan(1.05);
      expect(ratio(canvas, "#24221d")).toBeGreaterThanOrEqual(4.5); // light mode's text-default, measured (t312-capture)
      expect(ratio(canvas, FILL_TEXT[mode])).toBeGreaterThanOrEqual(3); // the ring on a fill is the fill's text (levain)
    });
    it(`${mode}: the focused box's edge is 4.5:1 on the fill, not near-black`, () => {
      const r = ratio(rule(mode).focus, FILL[mode]);
      expect(r).toBeGreaterThanOrEqual(4.5);
      expect(r).toBeLessThan(5);
    });
  }
  it("only the open menu's own textarea, focused, and not over an error's red", () => {
    expect(css).toContain('.rmb [data-fab-content] textarea:focus:not([aria-invalid="true"]) { border-color: var(--rm-add-focus); --tw-ring-color: var(--rm-add-focus); }');
  });
});

describe("the columns' room: the button's size and its inset, 1.5rem plus the safe area, as FabMenu places it", () => {
  it("fab-room pads the columns' end that far", () => {
    expect(css).toContain(".rmb .fab-room { padding-bottom: calc(56px + 1.5rem + var(--safe-bottom) + var(--spacing-sm)); }");
  });
});

describe("switching tabs (T482, the PM's answer): what's typed goes to an empty tab; a tab with its own draft keeps it", () => {
  const d = (text: string, images: string[] = []) => ({ text, images });
  it("typed, to an empty tab: it carries", () => {
    expect(carries(d("split the page"), d(""))).toBe(true);
    expect(carries(d("", ["attachments/a.png"]), d("  "))).toBe(true);
  });
  it("to a tab with its own words or images: it stays", () => {
    expect(carries(d("split the page"), d("a digest"))).toBe(false);
    expect(carries(d("split the page"), d("", ["attachments/b.png"]))).toBe(false);
  });
  it("nothing typed: nothing to carry", () => {
    expect(carries(d("   "), d(""))).toBe(false);
  });
});

describe("a Task or Idea card's chat starts with its filed words (T482)", () => {
  const filed = { id: "T9", text: "Split the settings page", images: ["attachments/a.png"], at: "2026-12-05T10:00:00Z" };
  it("no lines yet: one bubble, the designer's, its key the card's, with its images; the host isn't waiting", () => {
    expect(chatMessages([], null, "", filed)).toEqual([{ key: "filed-T9", from: "you", at: filed.at, text: filed.text, images: filed.images }]);
  });
  it("with lines: first, before them", () => {
    const lines = [{ at: "2026-12-05T11:00:00Z", from: "you", text: "and the phone?" }, { at: "2026-12-05T11:01:00Z", from: "host", text: "Yes." }] as never[];
    expect(chatMessages(lines, null, "", filed).map(m => m.key)).toEqual(["filed-T9", "you-0-2026-12-05T11:00:00Z", "host-1-2026-12-05T11:01:00Z"]);
  });
  it("the board gives it to the Idea and Task sheets, from the card itself (no server change)", () => {
    const board = fs.readFileSync(path.join(root, "board/src/ly1/Board.tsx"), "utf8");
    expect(board).toContain("const filedOf = (t: Todo): Filed => ({ id: t.id!, text: t.text, images: t.images, at: t.at });");
    expect(board.match(/filed=\{filedOf\(shown(Note|Ticket)\)\}/g)).toEqual(["filed={filedOf(shownNote)}", "filed={filedOf(shownTicket)}"]);
  });
});
