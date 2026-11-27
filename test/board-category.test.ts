// T213: the board shows a card's category as a small label on Queued and In progress cards, and the designer changes it
// from the label's menu (the categories), which writes the same field `ringmaster next category` does: next.json for a
// queued card, taken.json for a started one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { apply as typed } from "../board/src/apply.mjs";
import { AloneCard, CategoryLabel, TicketFace } from "../board/src/ly1/faces";

// the strip's tooltip and the menu are portals to document.body, which the server renderer has no use for
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-category-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
const { apply } = await import("../core/board/actions.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const repo = dir + "/proj";
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const setup = () => {
  put(data("config.json"), { name: "proj" });
  put(dir + "/machine.json", { projects: [repo] });
  put(data("team-status.json"), { updated: "x", people: [], done: [] });
  put(data("next.json"), [{ at: "t", text: "a", id: "T3" }, { at: "t", text: "b", id: "T4", category: "fix" }]);
  put(data("taken.json"), [{ id: "T9", text: "c", at: "t", category: "feature" }, { id: "T8", text: "d", at: "t", finished: { by: "merge", at: "t" } }]);
  fs.rmSync(data("bell.jsonl"), { force: true });
};
const list = [{ name: "feature", meaning: "new behaviour" }, { name: "fix", meaning: "something broken" }, { name: "polish", meaning: "a refinement" }];

describe("the category action (T213)", () => {
  it("sets a queued card's category in next.json and a started card's in taken.json, ringing nothing", () => {
    setup();
    expect(apply(repo, { kind: "category", id: "T3", category: "polish" })).toBe("");
    expect(read(data("next.json"))[0].category).toBe("polish");
    expect(apply(repo, { kind: "category", id: "T9", category: "Research" })).toBe("");
    expect(read(data("taken.json"))[0].category).toBe("research");
    expect(fs.existsSync(data("bell.jsonl"))).toBe(false);
  });
  it("refuses a category that isn't one, and a card that isn't queued or started", () => {
    setup();
    expect(apply(repo, { kind: "category", id: "T3", category: "bogus" })).toContain("isn't a category");
    expect(apply(repo, { kind: "category", id: "T77", category: "fix" })).toBe("no Queued or In progress card T77");
    expect(apply(repo, { kind: "category", id: "T8", category: "fix" })).toBe("no Queued or In progress card T8");
    expect(read(data("next.json"))[0].category).toBeUndefined();
  });
  it("a category added with --new is one the board can pick", () => {
    setup();
    put(data("categories.json"), [{ name: "docs", meaning: "writing", at: "t" }]);
    expect(apply(repo, { kind: "category", id: "T3", category: "docs" })).toBe("");
    fs.rmSync(data("categories.json"));
  });
});

describe("the board's state carries the categories (T213)", () => {
  it("the list, and each card's by its code: queued and taken", () => {
    setup();
    const s = readState(repo);
    expect(s.categories.list.map((c: { name: string }) => c.name)).toEqual(["feature", "fix", "polish", "harness", "research"]);
    expect(s.categories.of).toMatchObject({ T4: "fix", T9: "feature" });
    expect(s.categories.of.T3).toBeUndefined();
    // only the open taken cards can change theirs: T8 is finished
    expect(s.categories.open).toEqual(["T9"]);
  });
});

describe("the label (T213)", () => {
  const render = (el: unknown) => renderToStaticMarkup(el as never);
  it("names the card's category, a button that opens the categories' menu", () => {
    const h = render(createElement(CategoryLabel, { value: "fix", list, onPick: () => {} }));
    expect(h).toMatch(/<button[^>]*data-category="fix"[^>]*>fix<\/button>/);
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('aria-label="Category: fix. Change it"');
  });
  it("says No category when there's none; without a change it is a plain label", () => {
    expect(render(createElement(CategoryLabel, { list, onPick: () => {} }))).toMatch(/data-category=""[^>]*>No category</);
    const plain = render(createElement(CategoryLabel, { value: "polish", list }));
    expect(plain).toMatch(/<span[^>]*data-category="polish"[^>]*>polish<\/span>/);
    expect(plain).not.toContain("<button");
  });
  it("sits on a Queued card's top line and an In progress card's", () => {
    const t = { at: "2026-01-15T14:00:00.000Z", text: "the rim", id: "T4", category: "fix" };
    const q = render(createElement(TicketFace, { t, category: { list, onPick: () => {} } }));
    expect(q).toMatch(/class="meta".*data-category="fix"/);
    const a = render(createElement(AloneCard, { t: { id: "T9", text: "c", at: t.at }, i: 0, category: { value: "feature", list, onPick: () => {} } }));
    expect(a).toMatch(/class="meta".*data-category="feature"/);
  });
});

describe("the category in memory (T213: the preview build)", () => {
  const apply2 = typed as (s: unknown, a: unknown) => any;
  const base = () => ({ todo: [], next: [{ at: "t", text: "a", id: "T3" }], ids: { last: { T: 3, Q: 0, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null, categories: { list, of: { T9: "feature" }, open: ["T9"] } });
  it("sets it on a queued card, or on a started one in `of`", () => {
    expect(apply2(base(), { kind: "category", id: "T3", category: "polish" }).state.next[0].category).toBe("polish");
    expect(apply2(base(), { kind: "category", id: "T9", category: "fix" }).state.categories.of.T9).toBe("fix");
    expect(apply2(base(), { kind: "category", id: "T3", category: "bogus" }).error).toBeTruthy();
    // a started card that isn't open (hand-assigned, finished) is refused, as the server does
    expect(apply2(base(), { kind: "category", id: "B5", category: "fix" }).error).toBe("no Queued or In progress card B5");
  });
});

describe("a merged card's label (T213)", () => {
  // a merged member card's ticket has left taken.json's open cards, so a pick would fail: a plain label, or none
  const noop = () => {};
  const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/state.json"), "utf8"));
  let Ly1Board: (p: object) => unknown;
  beforeAll(async () => {
    Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
      localStorage: { getItem: () => null, setItem: noop, removeItem: noop } });
    ({ Ly1Board } = await import("../board/src/ly1/Board"));
    Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
  });
  afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });
  const progress = (of: Record<string, string>) => {
    const s = { ...fixture, categories: { ...fixture.categories, of } };
    const h = String(renderToStaticMarkup(createElement(Ly1Board as never, { board: new Proxy({}, { get: () => async () => ({}) }), state: s, live: null, dark: true, onTheme: noop, updated: false } as never)));
    const i = h.indexOf('aria-label="In progress" data-column'), j = h.indexOf('data-column=""', i + 40);
    return h.slice(i, j < 0 ? undefined : j);
  };
  const cardOf = (h: string, id: string) => { const i = h.indexOf(`data-id="${id}"`); return i < 0 ? "" : h.slice(i, h.indexOf("data-id=", i + 1) < 0 ? undefined : h.indexOf("data-id=", i + 1)); };
  it("no button on a card assigned by hand (no open taken entry): its category plain, nothing when it has none", () => {
    expect(fixture.categories.open).not.toContain("B5");
    expect(cardOf(progress({ B3: "feature" }), "B5")).not.toMatch(/data-category/);
    expect(cardOf(progress({ B5: "fix" }), "B5")).toMatch(/<span[^>]*data-category="fix"/);
  });
  it("no button on a merged card: its category plain, nothing when it has none; an open card keeps its button", () => {
    expect(fixture.progress.stages.B2.stage).toBe("merged");
    expect(cardOf(progress({ B3: "feature" }), "B2")).not.toMatch(/data-category/);
    expect(cardOf(progress({ B2: "fix" }), "B2")).toMatch(/<span[^>]*data-category="fix"/);
    expect(cardOf(progress({ B3: "feature" }), "B3")).toMatch(/<button[^>]*data-category="feature"/);
  });
});
