// T507: a Brainstorm can start a Fable review. The board server's half (core/board/questions.mjs startReview,
// raiseJobLimit, questionsFor; core/board/actions.mjs brainstorm-review / brainstorm-raise), the asker's (core/asker.mjs
// review, callReview, claudeArgs' budget) and the thread's markup (QuestionThread.tsx, QuestionActions.tsx). Claude and
// the asker starter are stubbed throughout: no Fable call runs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { callReview, claudeArgs, review, REVIEW_MODEL } from "../core/asker.mjs";
import { messagesOf, QuestionThread, reviewLabel } from "../board/src/ly1/QuestionThread";
import { jobItems, QuestionActions } from "../board/src/ly1/QuestionActions";
import { apply } from "../board/src/apply.mjs";

type Job = { id: string; thread: string; text: string; kind?: string; cap?: number };
let dir: string, root: string, data: string;
let jobs: Job[];
let mod: typeof import("../core/board/actions.mjs");
let qmod: typeof import("../core/board/questions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const answersFile = () => path.join(data, "question-answers.json");
const answers = () => (fs.existsSync(answersFile()) ? read(answersFile()) : {});
const answer = (id: string, text: string, more: Record<string, unknown> = {}, at = new Date().toISOString()) => put(answersFile(), { ...answers(), [id]: { at, text, ...more } });
const questions = () => read(path.join(data, "questions.json")) as Array<Record<string, any>>;
const shown = (id = "Q1") => qmod.questionsFor({ questions: path.join(data, "questions.json"), questionAnswers: answersFile(), data } as any).find(q => q.id === id) as any;
const ledger = () => { try { return fs.readFileSync(path.join(data, "decided.md"), "utf8"); } catch { return ""; } };
/** A review's result as the asker writes it. */
const back = (id: string, cost: number, more: Record<string, unknown> = {}) => answer(id, "Weak spot: the cap.", { kind: "review", model: "fable", cost, ms: 1000, cap: 4, ...more });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t507-"));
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
  jobs = [];
  mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

/** A brainstorm Q1, answered. */
function brainstorm() {
  expect(mod.apply(root, { kind: "question", text: "cards keep their talk?", brainstorm: true })).toBe("");
  answer("Q1", "Yes: link the idea.");
  jobs = [];
}

describe("Start a job → Fable review on the server", () => {
  it("starts a review job on Fable's cap: the thread so far and the ask, listed on the brainstorm; no bell", () => {
    brainstorm();
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: "Q1-R1", thread: "Q1", kind: "review", cap: 4 });
    expect(jobs[0].text).toContain("Q1, the designer asked: cards keep their talk?\nYour answer: Yes: link the idea.");
    expect(jobs[0].text).toContain("Argue against this idea: weaknesses, risks, what's missing, what to cut. Plain words, under 400 words; cite file:line where code matters.");
    expect(questions()[0].reviews).toEqual([{ id: "Q1-R1", at: expect.any(String), cap: 4 }]);
    expect(shown().reviews).toEqual([{ id: "Q1-R1", at: expect.any(String), cap: 4, running: true }]);
    expect(fs.existsSync(path.join(dir, "states/proj/bell.jsonl"))).toBe(false);
  });
  it("one review at a time; Respond still goes while it runs", () => {
    brainstorm();
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" });
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("A Fable review is running on Q1 already");
    // the thread stays usable: a response is taken and goes to the asker
    expect(mod.apply(root, { kind: "question", text: "and the phone?", followUp: "Q1" })).toBe("");
    expect(jobs.at(-1)).toMatchObject({ id: "Q2", thread: "Q1" });
    back("Q1-R1", 1.5);
    expect(shown().reviews[0]).toMatchObject({ answer: { text: "Weak spot: the cap.", cost: 1.5 } });
    expect(shown().reviews[0].running).toBeUndefined();
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("");
    expect(jobs.at(-1)).toMatchObject({ id: "Q1-R2" });
    // the second review reads the first
    expect(jobs.at(-1)!.text).toContain("An earlier Fable review");
  });
  it("a review the asker never finished stops counting as running after JOBS.ms", () => {
    brainstorm();
    const old = new Date(Date.now() - qmod.JOBS.ms - 1000).toISOString();
    qmod.startReview({ questions: path.join(data, "questions.json"), questionAnswers: answersFile(), data } as any, "Q1", old);
    expect(shown().reviews[0].running).toBeUndefined();
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("");
  });
  it("a review back since the designer's last turn goes to the thread's session with the next Respond", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    const t = Date.parse("2026-12-06T10:00:00Z"), at = (s: number) => vi.setSystemTime(t + s * 1000);
    at(0); brainstorm();
    at(1); mod.apply(root, { kind: "brainstorm-review", id: "Q1" });
    at(2); back("Q1-R1", 0.84);
    at(3); mod.apply(root, { kind: "question", text: "fair?", followUp: "Q1" });
    expect(jobs.at(-1)!.text).toBe("Follow-up on Q1. A Fable review the designer started came back:\nWeak spot: the cap.\n\nThe designer now responds: fair?");
    at(4); answer("Q2", "Mostly.");
    at(5); mod.apply(root, { kind: "question", text: "ok", followUp: "Q1" });
    expect(jobs.at(-1)!.text).toBe("Follow-up on Q1. The designer now responds: ok");
  });
  it("only an open brainstorm, and only with the asker", () => {
    mod.apply(root, { kind: "question", text: "plain question" });
    answer("Q1", "Answer.");
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("no brainstorm Q1 on this board");
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q9" })).toBe("no brainstorm Q9 on this board");
    mod.apply(root, { kind: "question", text: "think", brainstorm: true });
    answer("Q2", "Ok.");
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q2" })).toMatch(/needs the asker/);
  });
});

describe("the Brainstorm's $10 of jobs", () => {
  it("each review's cap is $4 or what's left; Start is refused under $1 left, the total shown", () => {
    brainstorm();
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); back("Q1-R1", 4.22);
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); back("Q1-R2", 3.1);
    expect(shown().jobs).toEqual({ spent: 7.32, limit: 10, left: 2.68 });
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" });
    expect(jobs.at(-1)).toMatchObject({ id: "Q1-R3", cap: 2.68 });
    back("Q1-R3", 2.08, { cap: 2.68 });
    expect(shown().jobs).toEqual({ spent: 9.4, limit: 10, left: 0.6 });
    const before = jobs.length;
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("$9.40 of $10 spent on Q1's jobs: raise its limit to start another");
    expect(jobs).toHaveLength(before);
  });
  it("Raise adds $10, logged in decided.md as a decide's answer; refused while there's room", () => {
    brainstorm();
    expect(mod.apply(root, { kind: "brainstorm-raise", id: "Q1" })).toBe("Q1 has $10 of its $10 left");
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); back("Q1-R1", 4.5);
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); back("Q1-R2", 5.1);
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toMatch(/^\$9\.60 of \$10 spent/);
    expect(mod.apply(root, { kind: "brainstorm-raise", id: "Q1" })).toBe("");
    expect(ledger()).toMatch(/## Brainstorms\n- R-Q1-1 · \d{4}-\d{2}-\d{2} · Raise Q1's job limit \(\$9\.60 of \$10 spent\) — Raised to \$20/);
    expect(shown().jobs).toEqual({ spent: 9.6, limit: 20, left: 10.4 });
    expect(mod.apply(root, { kind: "brainstorm-review", id: "Q1" })).toBe("");
    expect(jobs.at(-1)).toMatchObject({ id: "Q1-R3", cap: 4 });
  });
  it("a review's real cost counts, past its cap too", () => {
    brainstorm();
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); back("Q1-R1", 4.31, { stopped: "cap" });
    expect(shown().jobs.spent).toBe(4.31);
  });
  it("a failed review stays failed on the board, its cost counted", () => {
    brainstorm();
    mod.apply(root, { kind: "brainstorm-review", id: "Q1" }); answer("Q1-R1", "The review failed: overloaded.", { kind: "review", model: "fable", cost: 0.12, ms: 5, cap: 4, failed: true });
    expect(shown().reviews[0].answer).toMatchObject({ text: "The review failed: overloaded.", failed: true });
    expect(shown().jobs.spent).toBe(0.12);
  });
});

describe("the asker's review job", () => {
  const P = () => ({ project: root, data, name: "proj", questionAnswers: answersFile() });
  it("one call on Fable with the cap, its result saved under the review's id with its cost", async () => {
    const calls: any[] = [];
    const line = await review(P(), { id: "Q1-R1", thread: "Q1", kind: "review", cap: 4, text: "the thread" },
      { call: async (a: any) => { calls.push(a); return { ok: true, text: "Cut the track.", cost: 0.8412, ms: 61000, stopped: "" }; }, now: () => "2026-12-06T10:00:00Z", uuid: () => "u1" });
    expect(calls).toEqual([{ session: "u1", model: "fable", prompt: "the thread", budget: 4 }]);
    expect(line).toEqual({ at: "2026-12-06T10:00:00Z", text: "Cut the track.", kind: "review", model: REVIEW_MODEL, cost: 0.8412, ms: 61000, cap: 4 });
    expect(answers()["Q1-R1"]).toEqual(line);
  });
  it("a run its $4 cap stops still posts what it wrote, marked stopped, its real cost kept", async () => {
    const line = await review(P(), { id: "Q1-R1", thread: "Q1", kind: "review", cap: 4, text: "t" },
      { call: async () => ({ ok: false, text: "Half a review.", cost: 4.31, ms: 300000, stopped: "cap", error: "stopped at its cap" }) });
    expect(line).toMatchObject({ text: "Half a review.", cost: 4.31, stopped: "cap" });
    expect(line.failed).toBeUndefined();
    const nothing = await review(P(), { id: "Q1-R2", thread: "Q1", kind: "review", cap: 4, text: "t" },
      { call: async () => ({ ok: false, text: "", cost: 4.05, ms: 1, stopped: "cap" }) });
    expect(nothing).toMatchObject({ text: "It wrote nothing before it stopped.", stopped: "cap", cost: 4.05 });
  });
  it("a failed call says so and is never tried again", async () => {
    let n = 0;
    const line = await review(P(), { id: "Q1-R1", thread: "Q1", kind: "review", cap: 4, text: "t" },
      { call: async () => { n++; return { ok: false, text: "", cost: 0, ms: 5, stopped: "", error: "overloaded" }; } });
    expect(n).toBe(1);
    expect(line).toMatchObject({ text: "The review failed: overloaded.", failed: true, cost: 0 });
  });
  it("claudeArgs: the cap as --max-budget-usd, the reply streamed", () => {
    const args = claudeArgs({ session: "u1", model: "fable", prompt: "x", budget: 4 });
    expect(args.slice(0, 7)).toEqual(["-p", "--session-id", "u1", "--model", "fable", "--max-budget-usd", "4"]);
    expect(args).toEqual(expect.arrayContaining(["--tools", "Read,Grep,Glob", "--output-format", "stream-json"]));
    expect(claudeArgs({ session: "u1", model: "sonnet", prompt: "x" })).not.toContain("--max-budget-usd");
  });
  it("callReview reads the stream: a cap stop (error_max_budget_usd, no result) gives the words so far and the real cost", async () => {
    const bin = path.join(dir, "claude-cap"), log = path.join(dir, "cap-args.json");
    const ev = (t: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });
    const lines = [ev("Risk one: "), ev("cost."), JSON.stringify({ type: "result", subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 4.31, errors: ["Reached maximum budget ($4)"] })];
    fs.writeFileSync(bin, `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\n${lines.map(l => `console.log(${JSON.stringify(l)});`).join("\n")}\nprocess.exit(1);\n`, { mode: 0o755 });
    const r = await callReview(P(), { session: "u1", model: "fable", prompt: "x", budget: 4 }, { bin, previews: path.join(dir, "pv"), harness: "" });
    expect(r).toMatchObject({ ok: false, text: "Risk one: cost.", cost: 4.31, stopped: "cap" });
    expect(read(log).slice(0, 7)).toEqual(["-p", "--session-id", "u1", "--model", "fable", "--max-budget-usd", "4"]);
    // a finished run: its result, not the narration
    const ok = [ev("Reading… "), JSON.stringify({ type: "result", subtype: "success", is_error: false, result: " The review. ", total_cost_usd: 1.48 })];
    fs.writeFileSync(bin, `#!/usr/bin/env node\n${ok.map(l => `console.log(${JSON.stringify(l)});`).join("\n")}\n`, { mode: 0o755 });
    expect(await callReview(P(), { session: "u2", model: "fable", prompt: "x", budget: 4 }, { bin, previews: path.join(dir, "pv"), harness: "" })).toMatchObject({ ok: true, text: "The review.", cost: 1.48, stopped: "" });
  });
  it("the clock stops a run with SIGINT and keeps its real cost; one that won't stop is killed at $0", async () => {
    const ev = (t: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });
    // claude -p on SIGINT mid-stream: a result event (error_during_execution) with the run's total, then exit
    const aborted = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, total_cost_usd: 2.17 });
    const bin = path.join(dir, "claude-slow");
    fs.writeFileSync(bin, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(ev("Half a review"))});\nprocess.on("SIGINT", () => { console.log(${JSON.stringify(aborted)}); process.exit(1); });\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
    const r = await callReview(P(), { session: "u3", model: "fable", prompt: "x", budget: 4 }, { bin, previews: path.join(dir, "pv"), harness: "", timeoutMs: 300, graceMs: 3000 });
    expect(r).toMatchObject({ ok: false, text: "Half a review", cost: 2.17, stopped: "time" });
    const deaf = path.join(dir, "claude-deaf");
    fs.writeFileSync(deaf, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(ev("Some words"))});\nprocess.on("SIGINT", () => {});\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
    const k = await callReview(P(), { session: "u4", model: "fable", prompt: "x", budget: 4 }, { bin: deaf, previews: path.join(dir, "pv"), harness: "", timeoutMs: 300, graceMs: 300 });
    expect(k).toMatchObject({ ok: false, text: "Some words", cost: 0, stopped: "time" });
    // one that wrote its result but won't exit keeps that cost when the grace runs out
    const stuck = path.join(dir, "claude-stuck");
    fs.writeFileSync(stuck, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(ev("Late words"))});\nprocess.on("SIGINT", () => { console.log(${JSON.stringify(aborted)}); });\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
    const s = await callReview(P(), { session: "u5", model: "fable", prompt: "x", budget: 4 }, { bin: stuck, previews: path.join(dir, "pv"), harness: "", timeoutMs: 300, graceMs: 1000 });
    expect(s).toMatchObject({ ok: false, text: "Late words", cost: 2.17, stopped: "time" });
  });
});

describe("the thread shows it", () => {
  const base = { id: "Q1", at: "2026-12-06T10:00:00Z", text: "cards keep their talk?", brainstorm: true, answer: { at: "2026-12-06T10:01:00Z", text: "Yes." } };
  it("the review's line: its cost of its cap, stopped at its cap, running, lost", () => {
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 4, answer: { at: "", text: "x", cost: 0.84, ms: 1 } })).toBe("Fable review · $0.84 of $4.00");
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 4, answer: { at: "", text: "x", cost: 4.31, ms: 1, stopped: "cap" } })).toBe("Fable review · $4.31 of $4.00 · stopped at its $4 cap");
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 4, running: true })).toBe("Fable review running · cap $4");
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 2.68, running: true })).toBe("Fable review running · cap $2.68");
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 4 })).toBe("Fable review · didn’t come back");
    expect(reviewLabel({ id: "Q1-R1", at: "", cap: 4, answer: { at: "", text: "The review failed: overloaded.", cost: 0, ms: 1, failed: true } })).toBe("Fable review failed · $0.00 of $4.00");
  });
  it("a review sits in the thread by when it came back; a response after it still takes the options", () => {
    const q = { ...base, reviews: [{ id: "Q1-R1", at: "2026-12-06T10:02:00Z", cap: 4, answer: { at: "2026-12-06T10:06:00Z", text: "Cut it.", cost: 1.2, ms: 1 } }],
      thread: [{ id: "Q2", at: "2026-12-06T10:03:00Z", text: "phone?", answer: { at: "2026-12-06T10:04:00Z", text: "Later.\n\nOptions:\na. Now\nb. Later" } },
        { id: "Q3", at: "2026-12-06T10:07:00Z", text: "ok", answer: { at: "2026-12-06T10:08:00Z", text: "Done." } }] } as any;
    expect(messagesOf(q).map(m => m.key)).toEqual(["Q1", "Q1-answer", "Q2", "Q2-answer", "Q1-R1", "Q3", "Q3-answer"]);
    const html = renderToStaticMarkup(createElement(QuestionThread, { q, respond: () => {} }));
    expect(html).toContain('data-message="review"');
    // the label breaks only between its parts, and the time never splits (390: no "$4 / cap", no "7:32 / a.m.")
    expect(html.replace(/<[^>]+>/g, "")).toContain("Fable review · $1.20 of $4.00");
    expect(html).toContain('<span class="whitespace-nowrap">$1.20 of $4.00</span>');
    expect(html).toMatch(/<time [^>]*class="[^"]*whitespace-nowrap/);
    expect(html).toContain("Cut it.");
  });
  it("a running review is a row while the thread goes on, and the last answer still takes a response", () => {
    const q = { ...base, answer: { at: "2026-12-06T10:01:00Z", text: "Pick.\n\nOptions:\na. Now\nb. Later" }, reviews: [{ id: "Q1-R1", at: "2026-12-06T10:02:00Z", cap: 4, running: true }] } as any;
    expect(messagesOf(q).at(-1)).toMatchObject({ key: "Q1-R1", from: "review", waiting: true });
    const html = renderToStaticMarkup(createElement(QuestionThread, { q, respond: () => {} }));
    expect(html).toContain('data-review="running"');
    expect(html.replace(/<[^>]+>/g, "")).toContain("Fable review running · cap $4");
    // the answer's letters send (respond is on it), though the review row is last
    expect(html).toContain("data-reply-options");
  });
  it("Start a job's rows: the review with its cap; off while one runs; past the limit the total and Raise", () => {
    expect(jobItems(base as any)).toEqual([{ value: "review", label: "Fable review · up to $4 · about 5 min" }]);
    expect(jobItems({ ...base, jobs: { spent: 7.32, limit: 10, left: 2.68 } } as any)[0].label).toBe("Fable review · up to $2.68 · about 5 min");
    expect(jobItems({ ...base, reviews: [{ id: "Q1-R1", at: "", cap: 4, running: true }] } as any)).toEqual([{ value: "review", label: "Fable review · one is running", disabled: true }]);
    expect(jobItems({ ...base, jobs: { spent: 9.4, limit: 10, left: 0.6 } } as any)).toEqual([
      { value: "review", label: "Limit reached · $9.40 of $10 spent", disabled: true },
      { value: "raise", label: "Raise this Brainstorm’s limit to $20" },
    ]);
  });
  it("the open brainstorm's foot has Start a job beside the reply box; a plain question's doesn't", () => {
    const props = { idea: undefined, task: undefined, study: undefined, onOpenIdea: () => {}, archive: () => {}, unarchive: () => {}, dismiss: () => {}, makeIdea: () => {}, makeTask: () => {}, makeStudy: () => {}, respond: async () => true, startReview: () => {}, raiseJobs: () => {} };
    const html = renderToStaticMarkup(createElement(QuestionActions, { q: base as any, ...props }));
    expect(html).toContain("data-start-job");
    expect(html).toContain("Start a job");
    expect(html).toContain("data-reply-box");
    const plain = renderToStaticMarkup(createElement(QuestionActions, { q: { ...base, brainstorm: undefined } as any, ...props }));
    expect(plain).not.toContain("data-start-job");
  });
});

describe("the preview's apply (board/src/apply.mjs, T507)", () => {
  const storm = (extra = {}) => ({ ids: { last: { Q: 9, T: 1 } }, todo: [], next: [], questions: [{ id: "Q1", brainstorm: true, at: "2026-01-01T00:00:00.000Z", text: "x", answer: { at: "2026-01-01T00:01:00.000Z", text: "y" }, ...extra }] });
  it("starts a review, running, capped at what's left; refuses a second while it runs", () => {
    const r = apply(storm({ jobs: { spent: 7.5, limit: 10, left: 2.5 } }), { kind: "brainstorm-review", id: "Q1" }, "2026-01-02T00:00:00.000Z");
    expect(r.state.questions[0].reviews).toEqual([{ id: "Q1-R1", at: "2026-01-02T00:00:00.000Z", cap: 2.5, running: true }]);
    expect(apply(r.state, { kind: "brainstorm-review", id: "Q1" }).error).toBe("A Fable review is running on Q1 already");
  });
  it("refuses below $1 left with the total, and Raise adds $10 only then", () => {
    const over = storm({ jobs: { spent: 9.4, limit: 10, left: 0.6 } });
    expect(apply(over, { kind: "brainstorm-review", id: "Q1" }).error).toBe("$9.40 of $10 spent on Q1's jobs: raise its limit to start another");
    expect(apply(over, { kind: "brainstorm-raise", id: "Q1" }).state.questions[0].jobs).toEqual({ spent: 9.4, limit: 20, left: 10.6 });
    expect(apply(storm(), { kind: "brainstorm-raise", id: "Q1" }).error).toBe("Q1 has $10 of its $10 left");
    // after an overspend (left clamped at 0) Raise leaves what the server counts: $20 - $10.60, not $10
    expect(apply(storm({ jobs: { spent: 10.6, limit: 10, left: 0 } }), { kind: "brainstorm-raise", id: "Q1" }).state.questions[0].jobs).toEqual({ spent: 10.6, limit: 20, left: 9.4 });
  });
});
