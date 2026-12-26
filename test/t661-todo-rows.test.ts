// @vitest-environment jsdom
// T661: every To do note has its own Parked row in the Features list (core/board/ideas.mjs), one a Brainstorm or a
// question made too (`of`: that idea), with Start and Drop (IdeasList.tsx; actions.mjs "start", "drop"); Drop asks once
// in the row. A plain note keeps Pick up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { restLine } from "../board/src/ly1/shape/IdeaChat";
import type { Idea } from "../core/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const brainstorm = (id: string, over: Record<string, unknown> = {}) => ({ id, at: ago(600), text: `Idea ${id}`, brainstorm: true, answer: { at: ago(599), text: "an answer" }, ...over });

describe("ideasOf: a row for every To do note", () => {
  it("a note saved from a question gets its own Parked row, `of` its idea, and stays on that idea's track", () => {
    const r = ideasOf({ questions: [brainstorm("Q1")], todo: [{ id: "T8", at: ago(40), text: "Saved from the chat\nmore", question: "Q1" }] }, T0);
    const row = r.ideas.find(i => i.id === "T8");
    expect(row).toMatchObject({ state: "parked", from: "todo", of: "Q1", reason: "saved for later", title: "Saved from the chat", cards: [], track: {} });
    expect(r.cardIdea).toEqual({ T8: "Q1" });
    expect(r.ideas.find(i => i.id === "Q1")!.track.Cards).toEqual([{ text: "T8 · Saved from the chat", line: "saved for later", open: { kind: "card", id: "T8" } }]);
  });
  it("a plain note is as before: Parked, no `of`", () => {
    const row = ideasOf({ todo: [{ id: "T7", at: ago(50), text: "A thought" }] }, T0).ideas.find(i => i.id === "T7");
    expect(row).toEqual({ id: "T7", title: "A thought", state: "parked", reason: "saved for later", from: "todo", at: ago(50), cards: [], messages: 0, track: {}, events: [] });
  });
  it("an idea's park mark on its Q doesn't move the note's row, and the note's own id never doubles a row", () => {
    const r = ideasOf({ questions: [brainstorm("Q1")], todo: [{ id: "T8", at: ago(40), text: "x", question: "Q1" }, { id: "T8", at: ago(30), text: "again" }], marks: { Q1: { parked: { at: ago(5), reason: "later" } } } }, T0);
    expect(r.ideas.filter(i => i.id === "T8")).toHaveLength(1);
    expect(r.ideas.find(i => i.id === "T8")).toMatchObject({ state: "parked", reason: "saved for later" });
  });
});

describe("Start and Drop take a question-made note (actions.mjs)", () => {
  let dir: string, root: string, data: string;
  let mod: typeof import("../core/board/actions.mjs");
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const todo = () => JSON.parse(fs.readFileSync(path.join(data, "todo.json"), "utf8")) as { id: string }[];
  const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t661-"));
    put(path.join(dir, "machine.json"), { projects: [] });
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    vi.stubEnv("RINGMASTER_ASKER", "");
    mod = await import("../core/board/actions.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    data = path.join(root, ".ringmaster");
    put(path.join(data, "config.json"), { name: "proj" });
    fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
    mod.setAskerStarter(() => {});
    expect(mod.apply(root, { kind: "question", text: "A rail for ideas", brainstorm: true })).toBe("");
    put(path.join(data, "todo.json"), [{ id: "T8", at: ago(40), text: "Saved from the chat", question: "Q1" }, { id: "T9", at: ago(30), text: "Another", question: "Q1" }]);
  });
  afterEach(() => mod.setAskerStarter(null));

  it("Start: off To do, and the PM's start bell carries it", () => {
    expect(mod.apply(root, { kind: "start", id: "T8" })).toBe("");
    expect(todo().map(t => t.id)).toEqual(["T9"]);
    expect(bells().filter(b => b.kind === "start")).toMatchObject([{ kind: "start", id: "T8", text: "Saved from the chat" }]);
  });
  it("Drop: off To do, nothing rung", () => {
    const before = bells().length;
    expect(mod.apply(root, { kind: "drop", id: "T9" })).toBe("");
    expect(todo().map(t => t.id)).toEqual(["T8"]);
    expect(bells()).toHaveLength(before);
  });
});

describe("the Parked row (IdeasList)", () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => { window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const row = (o: Partial<Idea>) => ({ from: "todo", state: "parked", reason: "saved for later", at: ago(10), cards: [], messages: 0, track: {}, events: [], ...o }) as Idea;
  const calls: string[] = [];
  const m = { start: (id: string) => { calls.push(`start ${id}`); return Promise.resolve(true); }, drop: (id: string) => { calls.push(`drop ${id}`); return Promise.resolve(true); }, pickUpIdea: (id: string) => { calls.push(`pickup ${id}`); return Promise.resolve(true); } };
  const draw = (ideas: Idea[]) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: { ideas, questions: [] }, m, idea: undefined, view: "idea", setView: () => {}, pickIdea: () => {}, open: () => {}, fresh: false, newIdea: () => {} } as unknown as ShapeValue }, createElement(IdeasList))));
  const li = (id: string) => host.querySelector(`[data-id="${id}"]`) as HTMLElement;
  const buttons = (id: string) => [...li(id).querySelectorAll("button")].map(b => b.getAttribute("aria-label") ?? b.textContent);
  const press = (id: string, text: string) => act(async () => [...li(id).querySelectorAll("button")].find(b => b.textContent === text)!.click());
  beforeEach(() => { calls.length = 0; });

  it("a question-made note: Start and Drop; a plain one: Start, Drop and Pick up; a parked Brainstorm: Pick up, and its … menu (T1027)", async () => {
    await draw([row({ id: "T8", title: "From a chat", of: "Q1" }), row({ id: "T7", title: "Plain" }), row({ id: "Q3", title: "Parked idea", from: "brainstorm", reason: "later" })]);
    expect(buttons("T8")).toEqual(["Start", "Drop"]);
    expect(buttons("T7")).toEqual(["Start", "Drop", "Pick up"]);
    expect(buttons("Q3")).toEqual(["Pick up", "More for Parked idea"]);
  });
  it("Start calls start with the note's id", async () => {
    await draw([row({ id: "T8", title: "From a chat", of: "Q1" })]);
    await press("T8", "Start");
    expect(calls).toEqual(["start T8"]);
  });
  it("Drop asks once in the row: Keep leaves it, Drop drops it", async () => {
    await draw([row({ id: "T8", title: "From a chat", of: "Q1" })]);
    await press("T8", "Drop");
    expect(calls).toEqual([]);
    expect(li("T8").querySelector("[data-drop-confirm]")?.textContent).toContain("Drop T8 from To do?");
    expect(buttons("T8")).toEqual(["Drop", "Keep"]);
    await press("T8", "Keep");
    expect(buttons("T8")).toEqual(["Start", "Drop"]);
    await press("T8", "Drop");
    await press("T8", "Drop");
    expect(calls).toEqual(["drop T8"]);
  });
});

describe("the chat's bar on a question-made note", () => {
  it("says whose card it is, with no Park-Drop or Pick up (both refuse it)", () => {
    const i = { id: "T8", title: "x", from: "todo", state: "parked", reason: "saved for later", of: "Q1", at: ago(1), cards: [], messages: 0, track: {}, events: [] } as Idea;
    expect(restLine(i)).toEqual({ text: "Parked: saved for later · a card of Q1" });
  });
});
