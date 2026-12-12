// T213: the board shows a card's category as a small label (since T541, in its dialog's markers: D-T464), and the designer changes it
// from the label's menu (the categories), which writes the same field `ringmaster next category` does: next.json for a
// queued card, taken.json for a started one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { apply as typed } from "../board/src/apply.mjs";
import { categoryMarker, CategoryLabel } from "../board/src/ly1/faces";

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

describe("its home: the card's dialog markers (D-T464; T540 took it off the kanban face; T541)", () => {
  // a merged member card's ticket has left taken.json's open cards, so a pick would fail: a plain label, or none
  const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/state.json"), "utf8"));
  const pick = () => () => {};
  const html = (m: { label: unknown }[]) => m.map(x => renderToStaticMarkup(x.label as never)).join("");
  const of = (o: Record<string, string>) => ({ ...fixture, categories: { ...fixture.categories, of: o } });
  it("a queued card's: the menu, its own category or No category", () => {
    expect(html(categoryMarker(fixture, "T4", pick, { at: "t", text: "b", id: "T4", category: "fix" }))).toMatch(/data-dialog-category=""><button[^>]*data-category="fix"/);
    expect(html(categoryMarker(fixture, "T3", pick, { at: "t", text: "a", id: "T3" }))).toMatch(/<button[^>]*>No category</);
  });
  it("an open taken card's: the menu", () => {
    expect(fixture.categories.open).toContain("B3");
    expect(html(categoryMarker(of({ B3: "feature" }), "B3", pick))).toMatch(/<button[^>]*data-category="feature"/);
  });
  it("a card assigned by hand (no open taken entry): its category plain, nothing when it has none", () => {
    expect(fixture.categories.open).not.toContain("B5");
    expect(categoryMarker(of({ B3: "feature" }), "B5", pick)).toEqual([]);
    expect(html(categoryMarker(of({ B5: "fix" }), "B5", pick))).toMatch(/<span[^>]*data-category="fix"/);
    expect(html(categoryMarker(of({ B5: "fix" }), "B5", pick))).not.toContain("<button");
  });
  it("a merged card: its category plain, nothing when it has none", () => {
    expect(fixture.progress.stages.B2.stage).toBe("merged");
    expect(categoryMarker(of({ B3: "feature" }), "B2", pick)).toEqual([]);
    expect(html(categoryMarker(of({ B2: "fix" }), "B2", pick))).toMatch(/<span[^>]*data-category="fix"/);
  });
  it("none on a server before categories, or with no card", () => {
    expect(categoryMarker({ ...fixture, categories: undefined }, "T4", pick, { at: "t", text: "b", id: "T4" })).toEqual([]);
    expect(categoryMarker(fixture, undefined, pick)).toEqual([]);
  });
  it("the Queued card's dialog and the member's dialog both carry it", () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/Board.tsx"), "utf8");
    expect(src).toMatch(/markers=\{\[cardIdeaMarker\(state, \[shownTicket\.id\]\), \.\.\.categoryMarker\(shownTicket\.id, shownTicket\)/);
    expect(src).toMatch(/cardIdeaMarker\(state, shownAgent\.codes\), \.\.\.categoryMarker\(shownAgent\.ticket/);
  });
});
