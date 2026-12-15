// @vitest-environment jsdom
// T660: the v0.44.0 release review's defects (CodeRabbit, #262): the release-prep bell rings (no id needed), its words and
// release.md say the version is readied on the release box (no Cut item, T636), the Features list opened empty opens the
// first section that gets rows, and an unqueued card made from a feature keeps its link.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ideasOf } from "../core/board/ideas.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";

const ROOT = path.join(import.meta.dirname, "..");
const src = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("the release-prep bell (actions.mjs → bell.ts)", () => {
  // bell.ts runs as a plugin (its types from Claude Code): doorbell/tests/bell.test.tsx rings this line through it
  // (pnpm test:doorbell); here, the two ends agree: actions.mjs writes no id, and bell.ts's parse asks none of it
  it("actions.mjs writes it with no id: kind, version, count and text", () => {
    expect(src("core/board/actions.mjs")).toContain('bell(p, { kind: "release-prep", version: run.prep.version, count: run.prep.count, text: run.title });');
  });
  it("bell.ts's parse doesn't ask a release-prep line for an id", () => {
    const needsId = src("doorbell/hooks/bell.ts").match(/: \(!\[([^\]]*)\]\.includes\(b\?\.kind\) \|\| typeof \(b as \{ id\?: unknown \}\)\.id === 'string'\)/);
    expect(needsId?.[1]).toContain("'answer'");
    expect(needsId?.[1]).not.toContain("'release-prep'");
  });
  it("its words say the version reads ready on the release box, with no Cut item", () => {
    const line = src("doorbell/hooks/bell.ts").split("\n").find(l => l.includes("case 'release-prep':"))!;
    expect(line).toContain("reads ready on the Done column's release box, where Release… is the designer's go");
    expect(line).not.toMatch(/\bCut\b/);
  });
});

describe("release.md's prep bullets", () => {
  it("say plan readies the version and the box shows it ready with Release, and post no Cut", () => {
    const md = src("playbook/pm/release.md");
    const prep = md.split("\n").filter(l => l.startsWith("- When the first open version's work") || l.startsWith("- In a project with a public repository, readying"));
    expect(prep).toHaveLength(2);
    expect(prep[0]).toContain("plan readies it: the Done column's release box shows it ready, with Release…");
    for (const l of prep) expect(l).not.toMatch(/posts? (no )?(the )?Cut|Cut goes up|never a Cut|The Cut's/);
  });
});

describe("an unqueued card made from a feature keeps its link", () => {
  const T0 = Date.parse("2026-12-12T12:00:00.000Z");
  const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
  const q1 = { id: "Q1", at: ago(600), text: "Idea Q1", brainstorm: true, answer: { at: ago(599), text: "an answer" } };
  // the asker's Make a task: the card names its question only (questions.mjs settleTasks); the PM's unqueue keeps the
  // record whole in unqueued.json (next.mjs)
  const card = { id: "T6", at: ago(300), text: "Card T6", question: "Q1" };
  it("queued, it's the feature's; unqueued, it still is, Done on the track, and the feature is done", () => {
    expect(ideasOf({ questions: [q1], next: [card] }, T0).cardIdea).toEqual({ T6: "Q1" });
    const r = ideasOf({ questions: [q1], unqueued: [{ ...card, unqueued: { why: "not needed", at: ago(150) } }] } as Parameters<typeof ideasOf>[0], T0);
    expect(r.cardIdea).toEqual({ T6: "Q1" });
    const i = r.ideas.find(x => x.id === "Q1")!;
    expect(i.cards).toEqual(["T6"]);
    expect(i.track.Done).toEqual([expect.objectContaining({ text: "T6 · Card T6", line: "closed" })]);
    expect(i).toMatchObject({ state: "done", cardsDone: true });
  });
  it("a question from before questions were features still claims no card", () => {
    const old = { id: "Q9", at: "2026-01-01T00:00:00.000Z", text: "what time is it", answer: { at: "2026-01-01T00:01:00.000Z", text: "noon" } };
    const r = ideasOf({ questions: [old], unqueued: [{ ...card, question: "Q9", unqueued: { why: "x", at: ago(150) } }] } as Parameters<typeof ideasOf>[0], T0);
    expect(r.cardIdea).toEqual({});
  });
});

describe("the Features list opened empty (IdeasList useOpenSection)", () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  let host: HTMLDivElement, root: Root;
  beforeEach(() => { window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const idea = (o: Record<string, unknown>) => ({ from: "brainstorm", state: "active", at: "2026-12-06T10:00:00.000Z", cards: [], messages: 2, track: {}, events: [], badge: "Talking", ...o });
  const value = (ideas: unknown[]) => ({ state: { ideas, questions: [] }, m: { pickUpIdea: () => Promise.resolve(true) }, idea: undefined, view: "idea", setView: () => {},
    pickIdea: () => {}, open: () => {}, fresh: false, newIdea: () => {} }) as unknown as ShapeValue;
  const draw = (ideas: unknown[]) => act(async () => root.render(createElement(ShapeContext.Provider, { value: value(ideas) }, createElement(IdeasList))));
  const openOnes = () => ["active", "parked", "done"].filter(id => host.querySelector(`[data-ideas="${id}"]`)?.hasAttribute("data-open"));
  const rows = (id: string) => host.querySelector(`[data-ideas="${id}"]`)!.querySelectorAll("[data-id]").length;

  it("from empty to one active feature: Active opens", async () => {
    await draw([]);
    expect(host.querySelector("[data-ideas-none]")).not.toBeNull();
    await draw([idea({ id: "Q1", title: "One" })]);
    expect(openOnes()).toEqual(["active"]);
    expect(rows("active")).toBe(1);
  });
  it("from empty to only a parked one: Parked opens; then an active one doesn't move it", async () => {
    await draw([]);
    await draw([idea({ id: "Q3", title: "Three", state: "parked", reason: "later" })]);
    expect(openOnes()).toEqual(["parked"]);
    await draw([idea({ id: "Q3", title: "Three", state: "parked", reason: "later" }), idea({ id: "Q1", title: "One" })]);
    expect(openOnes()).toEqual(["parked"]);
  });
  it("emptied and filled again: Active opens", async () => {
    await draw([idea({ id: "Q1", title: "One" })]);
    await draw([]);
    await draw([idea({ id: "Q2", title: "Two" })]);
    expect(openOnes()).toEqual(["active"]);
  });
  it("closed by its chevron, it stays closed as rows come (T648); the list emptied and filled again, Active opens", async () => {
    await draw([idea({ id: "Q1", title: "One" })]);
    await act(async () => (host.querySelector('button[aria-label="Collapse Active"]') as HTMLButtonElement).click());
    expect(openOnes()).toEqual([]);
    await draw([idea({ id: "Q1", title: "One" }), idea({ id: "Q2", title: "Two" })]);
    expect(openOnes()).toEqual([]);
    await draw([]);
    await draw([idea({ id: "Q3", title: "Three" })]);
    expect(openOnes()).toEqual(["active"]);
  });
});
