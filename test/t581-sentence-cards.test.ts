// T581: a card taken under a sentence (`ringmaster next take T336 --as "Sliders snap to the grid"`: taken.json holds
// { id: "Sliders snap to the grid", was: "T336" }) is still T336 everywhere the board looks it up by code: its category
// and pick, its origin, `ringmaster merge` / `done` marking it finished, and where an idea's card lies (T575's cardCode).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { markFinished } from "../core/board/progress.mjs";
import { originsOf } from "../core/board/origins.mjs";
import { ideasOf } from "../core/board/ideas.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t581-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
const { apply } = await import("../core/board/actions.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const at = "2026-12-11T12:00:00.000Z";
const sentence = (over: Record<string, unknown> = {}) => ({ id: "Sliders snap to the grid", text: "The sliders should snap to the grid lines", at, was: "T336", ...over });

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const readFile = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const repo = dir + "/proj";
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const setup = (taken: object[]) => {
  put(data("config.json"), { name: "proj" });
  put(dir + "/machine.json", { projects: [repo] });
  put(data("team-status.json"), { updated: "x", people: [], done: [] });
  put(data("next.json"), []);
  put(data("taken.json"), taken);
};

describe("a card taken under a sentence keeps its category (T581)", () => {
  it("the board's categories carry it under its code, and it is open to a pick", () => {
    setup([sentence({ category: "fix" }), { id: "Done long ago", text: "x", at, was: "T300", category: "polish", finished: { by: "merge", at } }]);
    const s = readState(repo, { readOnly: true });
    expect(s.categories.of).toEqual({ T336: "fix", T300: "polish" });
    expect(s.categories.open).toEqual(["T336"]);
  });
  it("a pick under its code is accepted and written onto its record", () => {
    setup([sentence({ category: "fix" })]);
    expect(apply(repo, { kind: "category", id: "T336", category: "polish" })).toBe("");
    expect(readFile(data("taken.json"))).toEqual([sentence({ category: "polish" })]);
  });
  it("a finished one still refuses a pick", () => {
    setup([sentence({ finished: { by: "merge", at } })]);
    expect(apply(repo, { kind: "category", id: "T336", category: "polish" })).toBe("no Queued or In progress card T336");
  });
});

describe("a card taken under a sentence keeps its origin (T581)", () => {
  it("a decide naming T336 finds the card's words", () => {
    const o = originsOf({ queue: { decide: [{ id: "D-T336sb1", title: "T336 Sliders snap: send back?" }] }, taken: [sentence()], next: [], done: [], ledger: [] });
    expect(o["D-T336sb1"]).toEqual([{ code: "T336", text: "The sliders should snap to the grid lines", at, from: "card" }]);
  });
});

describe("a card taken under a sentence is finished by its code (T581)", () => {
  it("merge / done naming T336 marks it, returning its code; its raw id still works", () => {
    const list = [sentence()];
    expect(markFinished(list, ["T336"], "merge", at)).toEqual(["T336"]);
    expect(list[0].finished).toEqual({ by: "merge", at });
    const raw = [sentence()];
    expect(markFinished(raw, ["Sliders snap to the grid"], "done", at)).toEqual(["T336"]);
    expect(raw[0].finished).toEqual({ by: "done", at });
  });
  it("a codeless id and an unnamed code are left alone", () => {
    const list = [{ id: "Valve caps", text: "y", at }, sentence()];
    expect(markFinished(list, ["T999"], "merge", at)).toEqual([]);
    expect(list.some(t => "finished" in t)).toBe(false);
  });
});

describe("where an idea's card lies, for a closed sentence record (T581)", () => {
  const T0 = Date.parse(at);
  const brainstorm = { id: "Q1", at, text: "Idea Q1", brainstorm: true, answer: { at, text: "an answer" }, tasks: ["T336"] };
  const progress = { stages: { T336: { stage: "review", who: "eng2" } }, started: [], members: {}, facts: {} };
  it("closed under its sentence id, T336 is done: not In review, the idea no longer waits on it", () => {
    const r = ideasOf({ questions: [brainstorm], taken: [sentence({ closed: at })], progress }, T0);
    expect(r.inReview).toEqual([]);
    // closed without merging, nothing shipped: it stays Active and Talking (T632 needs a merged card)
    expect(r.ideas.find(i => i.id === "Q1")?.badge).toBe("Talking");
  });
  it("open under its sentence id, its review stage shows it In review", () => {
    const r = ideasOf({ questions: [brainstorm], taken: [sentence()], progress }, T0);
    expect(r.inReview.map(c => c.id)).toEqual(["T336"]);
  });
});
