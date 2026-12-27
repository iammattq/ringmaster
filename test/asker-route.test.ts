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
    expect(jobs).toEqual([{ id: "Q1", thread: "Q1", text: "Q1, the designer asks: where is T12?", images: [], brainstorm: false, queued: expect.any(String) }]);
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
    // a second idea waits for the designer's next message (T1053); Respond still works after the Makes
    expect(mod.apply(root, { kind: "question", makeIdea: "Q2" })).toMatch(/^Q1 already made idea T1:/);
    expect(mod.apply(root, { kind: "question", text: "and c?", followUp: "Q1" })).toBe("");
    answer(String(questions().at(-1)!.id), "c is a checklist.");
    expect(mod.apply(root, { kind: "question", makeIdea: "Q2" })).toBe("");
  });
  it("an archived brainstorm takes no Make until unarchived; a response picks it up (T1027)", () => {
    start();
    expect(mod.apply(root, { kind: "question-archive", id: "Q1" })).toBe("");
    expect(mod.apply(root, { kind: "question", makeIdea: "Q1" })).toBe("Q1 is archived: unarchive it first");
    expect(mod.apply(root, { kind: "question", text: "x", followUp: "Q1" })).toBe("");
    expect(questions().at(-1)).toMatchObject({ text: "x", followUp: "Q1" });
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
  // T444: the doorbell rings an open ask itself and keeps it in bell-rung.json as "ask <id> <at>"
  it("an ask the doorbell already rang isn't repeated; one it didn't stays the fallback", async () => {
    const { delta } = await import("../core/checkin.mjs");
    const b = snap({ "Q3 2026-11-28T10:00:00Z": "Is T12 waiting on the PC?", "Q4 2026-11-28T10:01:00Z": "And T13?" });
    const out = delta(snap({}), b, { rung: { "ask Q3 2026-11-28T10:00:00Z": "Is T12 waiting on the PC?" }, cleared: [] });
    expect(out).toEqual(['asker question: Q4: And T13? (answer: ringmaster reply asker Q4 "<answer>")']);
  });
});

// T444: the board's question card says "Asking the PM" while the asker's ask on its thread is open
describe("questionsFor marks a thread the asker is asking the PM on (T444)", () => {
  const asks = (...l: object[]) => fs.writeFileSync(path.join(data, "asker-asks.jsonl"), l.map(x => JSON.stringify(x) + "\n").join(""));
  const p = () => ({ data, questions: path.join(data, "questions.json"), questionAnswers: path.join(data, "question-answers.json") });
  const now = Date.parse("2026-12-05T10:10:00Z");
  beforeEach(() => put(path.join(data, "questions.json"), [
    { id: "Q1", at: "2026-12-05T10:00:00Z", text: "a?" },
    { id: "Q2", at: "2026-12-05T10:00:00Z", text: "b?" },
    { id: "Q3", at: "2026-12-05T10:02:00Z", text: "and b2?", followUp: "Q2" },
  ]));
  const asking = () => Object.fromEntries(qmod.questionsFor(p(), now).map(q => [q.id, !!q.asking]));
  it("an open ask marks its thread's first question, a follow-up's too; none without one", () => {
    expect(asking()).toEqual({ Q1: false, Q2: false });
    asks({ at: "2026-12-05T10:05:00Z", kind: "ask", id: "Q1", thread: "Q1", text: "x" }, { at: "2026-12-05T10:06:00Z", kind: "ask", id: "Q3", thread: "Q2", text: "y" });
    expect(asking()).toEqual({ Q1: true, Q2: true });
  });
  it("a replied ask, or one past ASK_WAIT_MS, isn't asking", () => {
    asks({ at: "2026-12-05T10:05:00Z", kind: "ask", id: "Q1", thread: "Q1", text: "x" }, { at: "2026-12-05T10:07:00Z", kind: "reply", id: "Q1", text: "yes" },
      { at: "2026-12-05T09:30:00Z", kind: "ask", id: "Q2", thread: "Q2", text: "old" });
    expect(asking()).toEqual({ Q1: false, Q2: false });
  });
});

// T442: the asker's `Make a task:` waits in asker-tasks.jsonl; the board's settle pass, todo.json's one writer, moves it.
describe("the asker's tasks land in To do (T442)", () => {
  const todo = () => read(path.join(data, "todo.json")) as Array<Record<string, unknown>>;
  const sessions = () => read(path.join(data, "asker-sessions.json"));
  it("once, numbered, linked to its question, parked; the Ask thread's session moves to the card; a card's task names the card", async () => {
    const { projectPaths } = await import("../core/paths.mjs");
    const { answer: run } = await import("../core/asker.mjs");
    const p = projectPaths(root);
    put(path.join(data, "todo.json"), [{ id: "T7", at: "2026-12-01T00:00:00Z", text: "an older idea" }]);
    put(path.join(data, "questions.json"), [{ id: "Q3", text: "can the board show the PC's load?" }]);
    put(path.join(data, "asker-sessions.json"), { Q3: { session: "s-q3", model: "sonnet", at: "2026-12-05T10:00:00Z" } });
    const call = async (a: any) => ({ ok: true, text: "Yes.\n\nMake a task: Show the PC's load on the board.\nKind: other", session: a.resume ?? a.session });
    const shown = await run(p, { id: "Q3", thread: "Q3", text: "make it a task" }, { call, sleep: async () => {}, now: () => "2026-12-05T10:05:00.000Z" });
    expect(shown).toBe("Yes.\n\nAdded to your To do: Show the PC's load on the board.");
    expect(qmod.settleTasks(p)).toEqual(["T8"]);
    expect(todo()).toEqual([{ id: "T7", at: "2026-12-01T00:00:00Z", text: "an older idea" }, { id: "T8", at: "2026-12-05T10:05:00.000Z", text: "Show the PC's load on the board.", question: "Q3" }]);
    // settled twice (settleIdeas runs it before every look): no double
    qmod.settleIdeas(p);
    expect(qmod.settleTasks(p)).toEqual([]);
    expect(todo()).toHaveLength(2);
    // the card's chat starts with the Ask thread: the session is the card's now
    expect(sessions()).toEqual({ T8: { session: "s-q3", model: "sonnet", at: "2026-12-05T10:00:00Z", from: "Q3" } });
    // nothing queued, no bell: it's parked in To do
    expect(fs.existsSync(path.join(data, "next.json"))).toBe(false);
    expect(bells()).toEqual([]);
    // a card host's task (a follow-up on a merged card) names the card, and moves no session
    fs.appendFileSync(path.join(data, "asker-tasks.jsonl"), JSON.stringify({ at: "2026-12-05T11:00:00.000Z", text: "Follow up T8 on the laptop.", thread: "T8", card: "T8" }) + "\n");
    qmod.settleIdeas(p);
    expect(todo().at(-1)).toEqual({ id: "T9", at: "2026-12-05T11:00:00.000Z", text: "Follow up T8 on the laptop.", from: "T8" });
    expect(Object.keys(sessions())).toEqual(["T8"]);
  });
  it("the card sheet says where a task came from", async () => {
    const { cardSheet } = await import("../core/card-chat.mjs");
    const { projectPaths } = await import("../core/paths.mjs");
    put(path.join(data, "todo.json"), [{ id: "T8", at: "2026-12-05T10:05:00.000Z", text: "Show the PC's load.", question: "Q3" }]);
    expect(cardSheet(projectPaths(root), "T8", { git: () => "" })).toContain("T8 · To do (an idea)\nShow the PC's load.\nFrom Q3");
  });
});

describe("the asker's tasks: round 1 (T442)", () => {
  const todo = () => read(path.join(data, "todo.json")) as Array<Record<string, unknown>>;
  const pend = (t: Record<string, unknown>) => fs.appendFileSync(path.join(data, "asker-tasks.jsonl"), JSON.stringify(t) + "\n");
  it("a throw after the To do write (the numbering) can't add the task twice", async () => {
    const { projectPaths } = await import("../core/paths.mjs");
    const { numberAll } = await import("../core/board/ids.mjs");
    const p = projectPaths(root);
    pend({ at: "2026-12-05T10:05:00.000Z", text: "Show the PC's load.", thread: "Q3" });
    expect(() => qmod.settleTasks(p, { number: () => { throw new Error("boom"); } })).toThrow("boom");
    expect(fs.existsSync(path.join(data, "asker-tasks.jsonl"))).toBe(false);
    expect(fs.existsSync(path.join(data, ".asker.lock"))).toBe(false);
    expect(qmod.settleTasks(p)).toEqual([]);
    qmod.settleIdeas(p);
    expect(numberAll(p).todo.filter(x => x.text === "Show the PC's load.")).toEqual([{ id: "T1", at: "2026-12-05T10:05:00.000Z", text: "Show the PC's load.", question: "Q3" }]);
  });
  it("a held asker lock doesn't error the board's look: the task waits for the next one", async () => {
    const { projectPaths } = await import("../core/paths.mjs");
    const p = projectPaths(root);
    pend({ at: "2026-12-05T10:05:00.000Z", text: "Show the PC's load.", thread: "Q3" });
    fs.mkdirSync(path.join(data, ".asker.lock"));
    const t0 = Date.now();
    expect(() => qmod.settleIdeas(p)).not.toThrow();
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(fs.existsSync(path.join(data, "todo.json"))).toBe(false);
    fs.rmdirSync(path.join(data, ".asker.lock"));
    qmod.settleIdeas(p);
    expect(todo().map(x => x.text)).toEqual(["Show the PC's load."]);
  });
  it("the card's first turn on a moved Ask session counts only its own spend", async () => {
    const { projectPaths } = await import("../core/paths.mjs");
    const { answer: run, threadSession } = await import("../core/asker.mjs");
    const { cardJob, thread } = await import("../core/card-chat.mjs");
    const p = projectPaths(root);
    put(path.join(data, "questions.json"), [{ id: "Q3", text: "can the board show the PC's load?" }]);
    const deps = (text: string, cost: number) => ({ call: async (a: any) => ({ ok: true, text, session: a.resume ?? "s-q3", cost }), sleep: async () => {}, uuid: () => "s-q3", now: () => "2026-12-05T10:05:00.000Z" });
    await run(p, { id: "Q3", thread: "Q3", text: "make it a task" }, deps("Yes.\n\nMake a task: Show the PC's load.", 0.04));
    expect(threadSession(p, "Q3")).toMatchObject({ session: "s-q3", total: 0.04 });
    expect(qmod.settleTasks(p)).toEqual(["T1"]);
    expect(threadSession(p, "T1")).toMatchObject({ session: "s-q3", total: 0.04, from: "Q3" });
    put(path.join(dir, "states/proj/sessions.json"), {});
    await run(p, cardJob("T1", "how big a change?"), deps("Small.", 0.07));
    expect(thread(p, "T1").at(-1)).toMatchObject({ from: "host", text: "Small.", cost: 0.03 });
  });
});
