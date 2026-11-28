// T268: on a computer Ideas (its questions too) folds into a narrow rail at the kanban's left, closed by default, so
// Queued and In progress lead; its expand button opens it into today's column, whose fold button folds it back. Open or
// closed is kept per browser. The phone keeps its columns and pills, and opens on Queued (D-T268start). The look and
// the motion in a browser: board/e2e/t268-capture.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { gridColumns, RAIL_KEY } from "../board/src/ly1/columns";

vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const root = path.join(import.meta.dirname, "..");
const board = fs.readFileSync(path.join(root, "board/src/ly1/Board.tsx"), "utf8");
const columnsSrc = fs.readFileSync(path.join(root, "board/src/ly1/columns.tsx"), "utf8");
const css = fs.readFileSync(path.join(root, "board/src/ly1/board.css"), "utf8");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));
const asked = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/questions.json"), "utf8")).questions;

const noop = () => {};
const media = { matches: false };
const stored = new Map<string, string>();
const storage = { broken: false };
let Ly1Board: (p: object) => unknown;
beforeAll(async () => {
  const guard = <T,>(f: () => T) => { if (storage.broken) throw new Error("SecurityError"); return f(); };
  Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
    matchMedia: () => ({ matches: media.matches, addEventListener: noop, removeEventListener: noop }),
    localStorage: {
      getItem: (k: string) => guard(() => stored.get(k) ?? null),
      setItem: (k: string, v: string) => guard(() => void stored.set(k, v)),
      removeItem: (k: string) => guard(() => void stored.delete(k)),
    } });
  ({ Ly1Board } = await import("../board/src/ly1/Board"));
  Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
});
afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });
beforeEach(() => { stored.clear(); storage.broken = false; });

const draw = (phone = false, state = fixture) => {
  media.matches = phone;
  const api = new Proxy({}, { get: () => async () => ({}) });
  return renderToStaticMarkup(createElement(Ly1Board, { board: api, state, live: null, dark: true, onTheme: noop, updated: false }));
};
const rail = (h: string) => { const i = h.indexOf('id="ideas-rail"'); expect(i).toBeGreaterThan(-1); return h.slice(i, h.indexOf('aria-label="Queued" data-column', i)); };
const grid = (h: string) => h.match(/<main class="fab-room[^"]*" style="grid-template-columns:([^"]*)"/)?.[1];
const ideasCount = fixture.todo.length;

describe("desktop: Ideas' rail (T268)", () => {
  it("opens closed: a rail with the expand button, Ideas' lightbulb and count; no Ideas column, no Ideas list", () => {
    const h = draw(), r = rail(h);
    expect(r).toMatch(/data-ideas-rail="closed"/);
    expect(r).toMatch(new RegExp(`<button[^>]*aria-expanded="false" aria-controls="ideas-rail" aria-label="Open Ideas, ${ideasCount} ideas, 0 questions"`));
    expect(r).toContain("lucide-panel-left-open");
    expect(r).toContain("lucide-lightbulb");
    expect(r).toMatch(new RegExp(`data-count-badge=""[^>]*>${ideasCount}<`));
    expect(h).not.toContain('aria-label="Ideas" data-column');
    expect(h).not.toMatch(/role="list" aria-label="Ideas"/);
    expect(h).not.toContain('aria-label="Questions"');
  });
  it("closed, the rail's track takes no share of the width: Queued and In progress lead", () => {
    expect(grid(draw())).toBe("minmax(2.5rem, 0fr) 1fr 1.2fr");
    expect(draw()).toContain('aria-label="Queued" data-column');
    expect(draw()).toContain('aria-label="In progress" data-column');
  });
  it("open (kept in this browser), it's today's column: its cards, chevron, Questions, and a fold button", () => {
    stored.set(RAIL_KEY, "1");
    const h = draw(), r = rail(h);
    expect(r).toMatch(/data-ideas-rail="open"/);
    expect(r).toContain('aria-label="Ideas" data-column');
    expect(r).toMatch(/aria-label="Collapse Ideas"/);
    expect(r).toMatch(/<button[^>]*aria-expanded="true" aria-controls="ideas-rail" aria-label="Fold Ideas"/);
    expect(r).toContain("lucide-panel-left-close");
    expect(r).toMatch(/role="list" aria-label="Ideas"/);
    expect(r).toContain('aria-label="Questions"');
    expect(r).not.toContain("lucide-panel-left-open");
    expect(grid(h)).toBe("minmax(2.5rem, 1fr) 1fr 1.2fr");
  });
  it("with storage out of reach, it's closed", () => {
    storage.broken = true;
    expect(rail(draw())).toMatch(/data-ideas-rail="closed"/);
  });
  it("the two tracks differ only in the rail's share, so the grid's motion interpolates them", () => {
    const nums = (s: string) => s.replace(/[\d.]+/g, "#");
    expect(nums(gridColumns(true))).toBe(nums(gridColumns(false)));
  });
  it("moves with levain's recipes, none under reduced motion: the tracks shift, the contents fade in", () => {
    expect(board).toContain("animate={{ gridTemplateColumns: gridColumns(railOpen) }} transition={motionFor('shift', reduce)}");
    expect(columnsSrc).toContain("transition={motionFor('contentIn', reduce)}");
  });
});

describe("desktop: Questions on the closed strip (T285)", () => {
  // the fixture's questions (Q3 answered, Q4 waiting), their times as written: Q4 has waited months, so it's late
  const withQuestions = (fresh = false) => ({ ...fixture, questions: fresh ? asked.map((q: { answer?: unknown }) => (q.answer ? q : { ...q, at: new Date().toISOString() })) : asked });
  const strip = (h: string) => rail(h).slice(0, rail(h).indexOf("</section>"));
  const questionsButton = (h: string) => strip(h).match(/<button[^>]*data-rail-questions=""[\s\S]*?<\/button>/)?.[0] ?? "";
  const badges = (h: string) => [...h.matchAll(/<span data-count-badge="" class="([^"]*)">(\d+)</g)].map(m => ({ cls: m[1]!, n: Number(m[2]) }));

  it("under Ideas' lightbulb and count: Questions' own icon (its head's) and its count, after them in the strip", () => {
    const s = strip(draw(false, withQuestions())), q = questionsButton(draw(false, withQuestions()));
    expect(s.indexOf("lucide-lightbulb")).toBeLessThan(s.indexOf("data-rail-questions"));
    expect(q).toContain('data-status="ask"');
    expect(badges(s).map(b => b.n)).toEqual([ideasCount, asked.length]);
  });
  it("with no questions, the icon shows with 0, as the head does", () => {
    const q = questionsButton(draw());
    expect(q).toContain('data-status="ask"');
    expect(badges(q)).toEqual([{ cls: expect.not.stringMatching(/\byou\b/), n: 0 }]);
  });
  it("amber when a question has waited on the PM past 15 minutes; not while it's fresh; Ideas' count never", () => {
    const late = badges(strip(draw(false, withQuestions()))), fresh = badges(strip(draw(false, withQuestions(true))));
    expect(late[1]!.cls).toMatch(/\byou\b/);
    expect(fresh[1]!.cls).not.toMatch(/\byou\b/);
    expect(late[0]!.cls).not.toMatch(/\byou\b/);
  });
  it("its button opens the rail, named with the count and the late; the expand button names both columns", () => {
    const h = draw(false, withQuestions());
    expect(questionsButton(h)).toMatch(/aria-expanded="false" aria-controls="ideas-rail" aria-label="Open Questions, 2 questions, 1 late"/);
    expect(strip(h)).toContain(`aria-label="Open Ideas, ${ideasCount} ideas, 2 questions, 1 late"`);
    expect(strip(draw(false, { ...fixture, questions: [asked[0]] }))).toContain(`aria-label="Open Ideas, ${ideasCount} ideas, 1 question"`);
  });
  it("board.css: the strip's late count is amber, as the heads' are; Questions' head stops under the bar when scrolled to", () => {
    expect(css).toContain(".rmb [data-rail] .count.you { color: var(--rm-amber); }");
    expect(css).toContain(".rmb [data-questions-head] { scroll-margin-top: calc(var(--rm-bar) + var(--spacing-md)); }");
    expect(draw()).toContain('data-rail=""');
  });
});

describe("the phone: no rail, and it opens on Queued (D-T268start)", () => {
  it("keeps its three columns and pills, Ideas included, with nothing stored", () => {
    const h = draw(true);
    expect(h).not.toContain("data-ideas-rail");
    expect(h).toContain('aria-label="Ideas" data-column');
    expect(h).not.toContain("lucide-panel-left");
  });
  it("Queued's pill is the current one", () => {
    const h = draw(true);
    const current = [...h.matchAll(/<[^>]*aria-current="true"[^>]*>([\s\S]*?)<\/(?:button|a)>/g)].map(x => x[1]);
    expect(current).toHaveLength(1);
    expect(current[0]).toContain("Queued, ");
  });
});
