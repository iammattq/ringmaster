// T136 (3), D-T136split: Queued in two sections. On top, New: the cards with no brief yet (progress stage `queued`, or
// no stage at all). Below, under a hairline, Briefed: the cards with a brief, ready ones first, then the held ones (a
// held card is the PM's triage, so it goes below too). Each section reorders only among its own cards; an empty section
// isn't drawn (no label, no hairline); Queued's empty line stays when both are.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { moveOf, splitQueued } from "../board/src/model";

vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const root = path.join(import.meta.dirname, "..");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));
const at = "2026-11-24T12:00:00Z";
const card = (id: string, hold = false) => ({ id, text: `the ${id} task`, at, ...(hold ? { hold: { reason: "after T1", at } } : {}) });
// A: no stage (just queued); B, E: briefed; C: queued; D: held and briefed; F: held, no brief
const next = [card("A"), card("B"), card("C"), card("D", true), card("E"), card("F", true)];
const stages = { B: { stage: "briefed" }, C: { stage: "queued" }, D: { stage: "briefed" }, E: { stage: "briefed" } };
const ids = (l: { id?: string }[]) => l.map(x => x.id);

describe("the split (model)", () => {
  it("New: no brief yet; Briefed: the ready ones with a brief, then the held ones", () => {
    const s = splitQueued(next, stages);
    expect(ids(s.fresh)).toEqual(["A", "C"]);
    expect(ids(s.ready)).toEqual(["B", "E"]);
    expect(ids(s.waiting)).toEqual(["D", "F"]);
  });
  it("a card moves from New to Briefed when its brief appears", () => {
    expect(ids(splitQueued(next, { ...stages, A: { stage: "briefed" } }).ready)).toEqual(["A", "B", "E"]);
  });
  it("no progress at all (an older server): every ready card is New", () => {
    expect(ids(splitQueued(next, undefined).fresh)).toEqual(["A", "B", "C", "E"]);
  });
});

describe("moves: each section reorders among its own cards only", () => {
  const l = { todo: [card("T1"), card("T2")], ...splitQueued(next, stages) };
  const mv = (from: string, to: string, key: string, index: number) => moveOf({ from, to, key, index } as never, l);
  it("within New, Briefed and the held: a move before that list's card", () => {
    expect(mv("queued", "queued", "C", 0)).toEqual({ kind: "move", id: "C", before: "A" });
    expect(mv("briefed", "briefed", "E", 0)).toEqual({ kind: "move", id: "E", before: "B" });
    expect(mv("briefed", "briefed", "B", 1)).toEqual({ kind: "move", id: "B", before: null });
    expect(mv("waiting", "waiting", "F", 0)).toEqual({ kind: "move", id: "F", before: "D" });
  });
  it("an idea dropped in Queued lands in New, wherever it's dropped (it has no brief yet)", () => {
    expect(mv("todo", "queued", "T1", 1)).toEqual({ kind: "queue", id: "T1", before: "C" });
    expect(mv("todo", "briefed", "T1", 0)).toEqual({ kind: "queue", id: "T1", before: null });
    expect(mv("todo", "waiting", "T1", 0)).toEqual({ kind: "queue", id: "T1", before: null });
  });
  it("across the sections nothing changes; any Queued card dragged to Ideas goes back", () => {
    for (const [f, t] of [["queued", "briefed"], ["briefed", "queued"], ["briefed", "waiting"], ["waiting", "briefed"], ["queued", "waiting"], ["waiting", "queued"]]) expect(mv(f!, t!, "A", 0)).toBeNull();
    for (const f of ["queued", "briefed", "waiting"]) expect(mv(f, "todo", "B", 0)).toEqual({ kind: "unqueue", id: "B" });
    expect(mv("todo", "todo", "T2", 0)).toEqual({ kind: "move", id: "T2", before: "T1" });
  });
});

describe("Queued drawn (T136 3)", () => {
  const noop = () => {};
  let Ly1Board: (p: object) => unknown;
  beforeAll(async () => {
    Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
      localStorage: { getItem: () => null, setItem: noop, removeItem: noop } });
    ({ Ly1Board } = await import("../board/src/ly1/Board"));
    Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
  });
  afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });
  const queued = (n: typeof next, st: object = stages) => {
    const s = { ...fixture, next: n, progress: { ...fixture.progress, stages: st, started: [] }, work: { ...fixture.work, people: [] } };
    const h = renderToStaticMarkup(createElement(Ly1Board, { board: new Proxy({}, { get: () => async () => ({}) }), state: s, live: null, dark: true, onTheme: noop, updated: false }));
    const i = h.indexOf('aria-label="Queued" data-column');
    return h.slice(i, h.indexOf("<section", i + 1));
  };
  const list = (h: string, name: string) => { const m = h.match(new RegExp(`role="list" aria-label="${name}"[\\s\\S]*?(?=role="list"|data-briefed|$)`)); return m ? [...m[0].matchAll(/data-id="([^"]+)"/g)].map(x => x[1]) : null; };

  it("New on top with its label; Briefed below under the hairline, ready before held", () => {
    const h = queued(next);
    expect(list(h, "New")).toEqual(["A", "C"]);
    expect(list(h, "Briefed")).toEqual(["B", "E"]);
    expect(list(h, "Waiting")).toEqual(["D", "F"]);
    expect(h).toMatch(/data-queued-label="new"[^>]*>New</);
    // the hairline, then Briefed's label, then its cards (T134: the hairline and the label collapse together under New's list)
    expect(h).toMatch(/data-queued-hairline=""[^>]*><\/div><h3[^>]*data-queued-label="briefed"[^>]*>Briefed<\/h3><\/div><div data-briefed="">/);
    expect(h.indexOf('data-queued-label="new"')).toBeLessThan(h.indexOf('data-id="A"'));
    expect(h.indexOf('data-id="C"')).toBeLessThan(h.indexOf("data-briefed"));
  });
  it("no New cards: no New label, no hairline, no Briefed label (T134: Queued is any column then)", () => {
    const h = queued([card("B"), card("D", true)]);
    expect(h).not.toMatch(/data-queued-label|data-queued-hairline/);
    expect(h).toContain("data-briefed");
    // the New list stays, empty, mounted before Briefed's (T134 review: so Briefed keeps the band between them)
    expect(h).toMatch(/role="list" aria-label="New"/);
  });
  it("no Briefed cards: no Briefed section, no hairline", () => {
    const h = queued([card("A"), card("C")]);
    expect(h).toContain('data-queued-label="new"');
    expect(h).not.toMatch(/data-briefed|data-queued-hairline/);
  });
  it("nothing queued: no labels, Queued's empty line", () => {
    const h = queued([]);
    expect(h).not.toMatch(/data-queued-label|data-briefed/);
    expect(h).toContain("Nothing queued.");
  });
  it("no chevron on Queued", () => {
    // the column's head (a card's category label opens a menu, T213: its aria-expanded isn't a chevron)
    expect(queued(next).match(/<header data-column-head[\s\S]*?<\/header>/)?.[0]).not.toMatch(/aria-expanded/);
  });
});
