// T339: the board server sends a board question to the asker (core/asker.mjs), not to the PM: no bell line. A project
// with `asker: false` (or RINGMASTER_ASKER=off) keeps the PM's /ask turn. A brainstorm is a question on its own list,
// on Opus; its Makes come from any answer and never archive it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Job = { id: string; thread: string; text: string; full?: string; images?: string[]; brainstorm?: boolean };
let dir: string, root: string, data: string;
let jobs: Job[];
let mod: typeof import("../core/board/actions.mjs");
let qmod: typeof import("../core/board/questions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t339-route-"));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  qmod = await import("../core/board/questions.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  jobs = [];
  mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

const answer = (id: string, text: string) => put(path.join(data, "question-answers.json"), { ...(fs.existsSync(path.join(data, "question-answers.json")) ? read(path.join(data, "question-answers.json")) : {}), [id]: { at: new Date().toISOString(), text, session: "s-1" } });
const questions = () => read(path.join(data, "questions.json")) as Array<Record<string, unknown>>;

describe("a board question goes to the asker (T339)", () => {
  it("a new question: an asker job, no PM bell", () => {
    expect(mod.apply(root, { kind: "question", text: "where is T12?" })).toBe("");
    expect(bells()).toEqual([]);
    expect(jobs).toEqual([{ id: "Q1", thread: "Q1", text: "Q1, the designer asks: where is T12?", images: [], brainstorm: false }]);
  });
  it("Respond: the response alone to resume the thread, the whole thread for a fresh one", () => {
    mod.apply(root, { kind: "question", text: "where is T12?" });
    answer("Q1", "In review.");
    expect(mod.apply(root, { kind: "question", text: "who reviews it?", followUp: "Q1" })).toBe("");
    const j = jobs.at(-1)!;
    expect(j).toMatchObject({ id: "Q2", thread: "Q1", text: "Follow-up on Q1. The designer now responds: who reviews it?", brainstorm: false });
    expect(j.full).toContain("Q1, the designer asked: where is T12?\nYour answer: In review.");
    expect(bells()).toEqual([]);
  });
  it("Make an idea goes to the asker too", () => {
    mod.apply(root, { kind: "question", text: "where is T12?" });
    answer("Q1", "In review.");
    expect(mod.apply(root, { kind: "question", makeIdea: "Q1" })).toBe("");
    expect(jobs.at(-1)).toMatchObject({ id: "Q2", thread: "Q1", brainstorm: false });
    expect(jobs.at(-1)!.text).toMatch(/^Make an idea from Q1: write one To do idea from your last answer/);
    expect(bells()).toEqual([]);
  });
  it("a New brainstorm: marked, on Opus (brainstorm: true), its own first prompt", () => {
    expect(mod.apply(root, { kind: "question", text: "how should onboarding feel?", brainstorm: true })).toBe("");
    expect(questions()[0]).toMatchObject({ id: "Q1", brainstorm: true });
    expect(jobs[0]).toMatchObject({ id: "Q1", thread: "Q1", text: "Q1, the designer starts a brainstorm: how should onboarding feel?", brainstorm: true });
  });
  it("`asker: false` keeps the PM's route: a bell line, no asker job", () => {
    put(path.join(data, "config.json"), { name: "proj", asker: false });
    expect(mod.apply(root, { kind: "question", text: "where is T12?" })).toBe("");
    expect(jobs).toEqual([]);
    expect(bells()).toMatchObject([{ kind: "question", id: "Q1", text: "where is T12?" }]);
  });
  it("RINGMASTER_ASKER=off does the same", () => {
    vi.stubEnv("RINGMASTER_ASKER", "off");
    mod.apply(root, { kind: "question", text: "where is T12?" });
    expect(jobs).toEqual([]);
    expect(bells()).toHaveLength(1);
  });
});

describe("a brainstorm's Makes (T339, D-T339)", () => {
  const start = () => {
    mod.apply(root, { kind: "question", text: "onboarding?", brainstorm: true });
    answer("Q1", "Three angles: a, b, c.");
    mod.apply(root, { kind: "question", text: "say more about b", followUp: "Q1" });
    answer("Q2", "b is a guided tour.");
  };
  it("from an earlier answer: the asker is told which, the card is listed under that answer, the brainstorm stays open", async () => {
    start();
    expect(mod.apply(root, { kind: "question", makeIdea: "Q1" })).toBe("");
    const turn = questions().at(-1)!;
    expect(turn).toMatchObject({ makeIdea: "Q1" });
    expect(turn).not.toHaveProperty("from"); // Q1 is the thread's first: its own answer is the default
    answer(String(turn.id), "A guided tour on first open.");
    const { projectPaths } = await import("../core/paths.mjs");
    qmod.settleIdeas(projectPaths(root));
    const q1 = questions().find(q => q.id === "Q1")!;
    expect(q1).toMatchObject({ brainstorm: true, ideas: ["T1"] });
    expect(q1).not.toHaveProperty("archived");
    expect(q1).not.toHaveProperty("idea");
    // and another, a task, from the response's answer: listed under Q2
    expect(mod.apply(root, { kind: "question", makeTask: "Q2" })).toBe("");
    const t2 = questions().at(-1)!;
    expect(t2).toMatchObject({ makeTask: "Q1", from: "Q2" });
    expect(jobs.at(-1)!.text).toContain('from your answer that begins "b is a guided tour."');
    answer(String(t2.id), "Build the tour.");
    qmod.settleIdeas(projectPaths(root));
    expect(questions().find(q => q.id === "Q2")).toMatchObject({ tasks: ["T2"] });
    // a third: still open (no "already made")
    expect(mod.apply(root, { kind: "question", makeIdea: "Q2" })).toBe("");
    // Respond still works after the Makes
    answer(String(questions().at(-1)!.id), "Another idea.");
    qmod.settleIdeas(projectPaths(root));
    expect(mod.apply(root, { kind: "question", text: "and c?", followUp: "Q1" })).toBe("");
  });
  it("an archived brainstorm takes no Make or response until unarchived", () => {
    start();
    expect(mod.apply(root, { kind: "question-archive", id: "Q1" })).toBe("");
    expect(mod.apply(root, { kind: "question", makeIdea: "Q1" })).toBe("Q1 is archived: unarchive it first");
    expect(mod.apply(root, { kind: "question", text: "x", followUp: "Q1" })).toBe("Q1 is archived: unarchive it first");
  });
});

describe("the asker's ask in the PM's check-in (T339)", () => {
  const snap = (asks: Record<string, string>) => ({ heads: {}, inbox: {}, people: {}, answers: {}, runs: {}, pc: { last: [], down: null }, asks });
  it("a new open ask prints one line that wakes the PM, naming the reply command; once", async () => {
    const { delta, rings } = await import("../core/checkin.mjs");
    const out = delta(snap({}), snap({ "Q3 2026-11-28T10:00:00Z": "Is T12 waiting on the PC?" }));
    expect(out).toEqual(['asker question: Q3: Is T12 waiting on the PC? (answer: ringmaster reply asker Q3 "<answer>")']);
    expect(rings(out)).toBe(true);
    expect(delta(snap({ "Q3 2026-11-28T10:00:00Z": "x" }), snap({ "Q3 2026-11-28T10:00:00Z": "x" }))).toEqual([]);
  });
});
