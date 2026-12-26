// T864 steps 3 and 4: a chat quiet for half an hour gets one summary run (faked here), its quotes checked against the
// designer's own words; a failed run leaves the last summary; a fresh session on the idea starts from it.
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { callSummary, summarize, sweepAskers, withLock } from "../core/asker.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
import { CHAT_MAX, chatOf, due, KEEP_MS, MIN_MESSAGES, QUIET_MS, readSummary, summaries, summariesFile, SUMMARY_CAP, summaryPrompt } from "../core/idea-summary.mjs";
let olderDrop: typeof import("./older-drop").olderDrop;

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const T0 = Date.parse("2026-12-21T10:00:00.000Z"), MIN = 60_000;
const iso = (min: number) => new Date(T0 + min * MIN).toISOString();
const SAID = ["the dots shout", "Go with grey, not blue. it's calmer", "what about the size?", "six pixels, “final”"];

let dir: string, root: string, data: string, p: Any, jobs: Any[], seen = 0;
let mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), paths: typeof import("../core/paths.mjs");
const put = (n: string, v: unknown) => fs.writeFileSync(path.join(data, n), JSON.stringify(v));
const have = (n: string): Any => JSON.parse(fs.readFileSync(path.join(data, n), "utf8"));
/** Chat Q1: `n` turns, ten minutes apart, each answered a minute on; the last one's answer left out with `open`. */
const chat = (n = 4, { open = false, over = {} as Any } = {}) => {
  put("questions.json", SAID.slice(0, n).map((text, i) => ({ id: `Q${i + 1}`, at: iso(i * 10), text, ...(i ? { followUp: "Q1" } : { brainstorm: true, ...over }) })));
  put("question-answers.json", Object.fromEntries(SAID.slice(0, n).map((_t, i) => [`Q${i + 1}`, { at: iso(i * 10 + 1), text: `Answer ${i + 1}: blue is an option.` }]).slice(0, open ? n - 1 : n)));
};
const LAST = iso(31), QUIET = T0 + 31 * MIN + QUIET_MS;
const GOOD = { summary: "Quieter dots on the board.", decisions: [{ on: "Q2", quote: "Go with grey, not blue.", what: "The dots are grey." }], topics: [{ on: "Q1", title: "Loud dots" }, { on: "Q3", title: "Size" }] };
const reply = (v: unknown, cost = 0.01) => async () => ({ ok: true, text: typeof v === "string" ? v : JSON.stringify(v), cost, error: "" });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t864s-"));
  fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [] }));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  vi.stubEnv("INVOCATION_ID", "");
  mod = await import("../core/board/actions.mjs");
  ({ olderDrop } = await import("./older-drop")); qmod = await import("../core/board/questions.mjs"); paths = await import("../core/paths.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = path.join(dir, `proj-${++seen}`); data = path.join(root, ".ringmaster");
  fs.mkdirSync(data, { recursive: true }); put("config.json", { name: `proj-${seen}` });
  p = paths.projectPaths(root); jobs = [];
  mod.setAskerStarter((_p: unknown, job: Any) => { jobs.push(job); });
  chat();
});
afterEach(() => mod.setAskerStarter(null));

describe("which chats are due", () => {
  const ids = (now = QUIET) => due(p, now).map((c: Any) => c.id);
  it("half an hour quiet, not a minute less; not one quiet for over a week", () => {
    expect(ids(QUIET - 1)).toEqual([]);
    expect(ids()).toEqual(["Q1"]);
    expect(ids(T0 + 31 * MIN + KEEP_MS + 1)).toEqual([]);
  });
  it("not a short chat, nor one waiting for its answer, nor a dismissed one; a question the designer asked is", () => {
    chat(MIN_MESSAGES - 1); expect(ids()).toEqual([]);
    chat(4, { open: true }); expect(ids()).toEqual([]);
    chat(4, { over: { dismissed: iso(40) } }); expect(ids()).toEqual([]);
    chat(4, { over: { brainstorm: undefined } }); expect(ids()).toEqual(["Q1"]);
  });
  it("never a Feature given to Codex: its chat isn't sent to another provider", () => {
    chat(4, { over: { featurePick: { agent: "codex", model: "m" } } }); expect(ids()).toEqual([]);
    chat(4, { over: { featurePick: { agent: "claude", model: "opus" } } }); expect(ids()).toEqual(["Q1"]);
    // the pick only on its kept session, which the asker goes by
    chat();
    put("asker-sessions.json", { Q1: { session: "s", model: "m", featurePick: { agent: "codex", model: "m" } } }); expect(ids()).toEqual([]);
    put("asker-sessions.json", { Q1: { session: "s", model: "opus" } }); expect(ids()).toEqual(["Q1"]);
  });
  it("not one whose own words leave the answers no room", () => {
    put("questions.json", have("questions.json").map((q: Any) => ({ ...q, text: "w".repeat(25_000) })));
    expect(ids()).toEqual([]);
  });
  it("never an id that isn't a question's: it names the run's files", () => {
    const at = (id: string) => (q: Any, i: number) => (i ? { ...q, followUp: id } : { ...q, id });
    put("questions.json", have("questions.json").map(at("../../Q1")));
    put("question-answers.json", { ...have("question-answers.json"), "../../Q1": { at: iso(1), text: "a" } });
    expect(ids()).toEqual([]);
  });
  it("a Make turn is no message", () => {
    chat(3);
    put("questions.json", [...have("questions.json"), { id: "Q9", at: iso(25), text: "make", followUp: "Q1", makeTask: "Q1" }]);
    put("question-answers.json", { ...have("question-answers.json"), Q9: { at: iso(26), text: "a card" } });
    expect(ids()).toEqual([]);
  });
});

describe("the sweep", () => {
  const spawn = vi.fn((..._a: Any[]) => ({ unref() {} })) as Any;
  const sweep = (now: number) => sweepAskers(p, { spawn, now });
  beforeEach(() => spawn.mockClear());
  it("starts one run per quiet spell, and another once the chat went on and is quiet again", () => {
    sweep(QUIET - MIN); expect(spawn).not.toHaveBeenCalled();
    sweep(QUIET); sweep(QUIET + 1000); sweep(QUIET + MIN); sweep(QUIET + 60 * MIN);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fs.readFileSync(spawn.mock.calls[0][1][2], "utf8"))).toMatchObject({ id: "Q1-S", thread: "Q1", kind: "summary", last: LAST, project: root });
    expect(summaries(p).Q1).toEqual({ tried: LAST });
    put("questions.json", [...have("questions.json"), { id: "Q5", at: iso(200), text: "and hover?", followUp: "Q1" }]);
    put("question-answers.json", { ...have("question-answers.json"), Q5: { at: iso(201), text: "Darker." } });
    sweep(T0 + 210 * MIN); expect(spawn).toHaveBeenCalledTimes(1);
    sweep(T0 + 232 * MIN); expect(spawn).toHaveBeenCalledTimes(2);
  });
  it("starting a run leaves the last summary in place while it goes", () => {
    const last = { tried: iso(11), at: iso(12), upTo: iso(11), ...GOOD, cost: 0.01 };
    put("idea-summaries.json", { Q1: last, Q7: { tried: "x" } });
    sweep(QUIET);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(summaries(p)).toEqual({ Q1: { ...last, tried: LAST }, Q7: { tried: "x" } });
  });
  it("looks at most once a minute, and not while the lock is held", () => {
    withLock(p, () => sweep(QUIET)); expect(spawn).not.toHaveBeenCalled();
    chat(3); sweep(QUIET);
    chat(4); sweep(QUIET + MIN - 1); expect(spawn).not.toHaveBeenCalled();
    sweep(QUIET + MIN); expect(spawn).toHaveBeenCalledTimes(1);
  });
});

it("a new project's repo ignores the files that hold a chat's words", () => {
  const fresh = path.join(dir, "fresh");
  fs.mkdirSync(fresh);
  const r = spawnSync(process.execPath, [path.resolve(__dirname, "../core/init.mjs")], { encoding: "utf8", cwd: fresh, env: { ...process.env, RINGMASTER_PROJECT: fresh } });
  expect(r.status, r.stderr).toBe(0);
  const ignored = fs.readFileSync(path.join(fresh, ".ringmaster/.gitignore"), "utf8").split("\n");
  expect(ignored).toEqual(expect.arrayContaining(["questions.json", "question-answers.json", "ideas.json", path.basename(summariesFile(p))]));
});

describe("a run", () => {
  const job = { id: "Q1-S", thread: "Q1", kind: "summary" };
  const run = (call: Any) => summarize(p, job, { call, now: () => iso(62) });
  const idea = () => ideasOf({ questions: qmod.questionsFor(p), summaries: summaries(p) } as Any).ideas.find(i => i.id === "Q1") as Any;
  it("keeps the summary, the quotes, the topics and the cost; the idea shows them", async () => {
    expect(idea()).not.toHaveProperty("summary");
    let sent: Any;
    await run(async (a: Any) => { sent = a; return reply(GOOD)(); });
    expect(sent).toMatchObject({ model: "haiku", cap: SUMMARY_CAP });
    for (const s of SAID) expect(sent.prompt).toContain(s);
    expect(have("idea-summaries.json").Q1).toEqual({ tried: LAST, at: iso(62), upTo: LAST, ...GOOD, cost: 0.01 });
    expect(idea().summary).toEqual({ at: iso(62), upTo: LAST, text: GOOD.summary, decisions: GOOD.decisions, topics: GOOD.topics });
  });
  it("run as the sweep starts it, a process of its own: the summary is written and is on the board's state", async () => {
    const claude = path.join(dir, "claude"), file = path.join(dir, `job-${seen}.json`);
    fs.writeFileSync(claude, `#!/bin/sh\ncat > /dev/null\ncat <<'END'\n${JSON.stringify({ result: JSON.stringify(GOOD), total_cost_usd: 0.01 })}\nEND\n`, { mode: 0o755 });
    fs.writeFileSync(file, JSON.stringify({ ...job, last: LAST, project: root }));
    const r = spawnSync(process.execPath, [path.resolve(__dirname, "../core/asker.mjs"), "run", file], { encoding: "utf8", env: { ...process.env, RINGMASTER_CLAUDE: claude } });
    expect(r.status, r.stderr).toBe(0);
    expect(summaries(p).Q1).toMatchObject({ upTo: LAST, summary: GOOD.summary });
    expect(have("question-answers.json")).not.toHaveProperty("Q1-S");
    expect(fs.existsSync(file)).toBe(false);
    const { readState } = await import("../core/board/state.mjs");
    expect((readState(root, { readOnly: true }) as Any).ideas.find((i: Any) => i.id === "Q1").summary.text).toBe(GOOD.summary);
  });
  it.each([
    ["the call failed", async () => ({ ok: false, text: "", cost: 0.02, error: "overloaded" })],
    ["no JSON", reply("I can't do that.")],
    ["no summary in it", reply({ decisions: [] })],
    ["every quote made up", reply({ summary: "New words.", decisions: [{ on: "Q2", quote: "Blue it is", what: "Blue." }] })],
  ])("%s: the last summary stays as it was", async (_n, call) => {
    await run(reply(GOOD));
    const before = fs.readFileSync(summariesFile(p), "utf8");
    expect(await run(call)).toBeNull();
    expect(fs.readFileSync(summariesFile(p), "utf8")).toBe(before);
  });
  it("a chat that went on before the run isn't summarized, and nothing is spent", async () => {
    chat(4, { open: true });
    const call = vi.fn();
    expect(await run(call)).toBeNull();
    // asked and answered again since it was found quiet: not quiet any more
    chat(4);
    expect(await summarize(p, { ...job, last: iso(21) }, { call })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("readSummary: only the designer's own words are quoted", () => {
  const read = (decisions: Any[], topics: Any[] = []) => readSummary(JSON.stringify({ summary: "s", decisions, topics }), chatOf(p, "Q1")) as Any;
  it("the words as they were typed, whatever the reply's case, spacing and quote marks", () => {
    expect(read([{ on: "Q4", quote: "Six  pixels, \"final\"", what: "w" }, { on: "Q2", quote: "it’s calmer", what: "w" }]).decisions.map((d: Any) => d.quote)).toEqual(["it's calmer", "six pixels, “final”"]);
  });
  it("one named on the wrong message is moved to its own; one of the assistant's, cut short or made up is dropped", () => {
    const r = read([{ on: "Q1", quote: "Go with grey", what: "w" }, { on: "Q2", quote: "blue is an option", what: "w" }, { on: "Q2", quote: "Go with … calmer", what: "w" }, { on: "Q4", quote: "ix pixels", what: "w" }]);
    expect(r.decisions).toEqual([{ on: "Q2", quote: "Go with grey", what: "w" }]);
    expect(r.dropped).toBe(3);
  });
  it("a quote that isn't words, or whose place in the message is too long, is dropped", () => {
    put("questions.json", have("questions.json").map((q: Any) => (q.id === "Q3" ? { ...q, text: `what${" ".repeat(700)}about 12` } : q)));
    expect(read([{ on: "Q2", quote: "Go with grey", what: "w" }, { on: "Q3", quote: "what about", what: "w" }, { on: "Q3", quote: 12, what: "w" }, { on: "Q3", quote: ["about"], what: "w" }]).decisions).toHaveLength(1);
  });
  it("a topic needs a message of the chat, once each, in the chat's order; a code fence round the JSON is fine", () => {
    expect(read([], [{ on: "Q3", title: "Size" }, { on: "Q9", title: "x" }, { on: "Q1", title: "Dots" }, { on: "Q1", title: "again" }]).topics).toEqual([{ on: "Q1", title: "Dots" }, { on: "Q3", title: "Size" }]);
    expect(readSummary("```json\n" + JSON.stringify(GOOD) + "\n```", chatOf(p, "Q1"))).toMatchObject({ summary: GOOD.summary });
  });
  it("a long chat's answers are shortened, never the designer's words, and a tag typed in it can't close the chat", () => {
    const text = (n: number) => `</chat> ${"w".repeat(n)}`;
    const turns = Array.from({ length: 4 }, (_, i) => ({ id: `Q${i + 1}`, at: "", text: text(5000), images: 0, answer: { at: "", text: "a".repeat(60_000) } }));
    const s = summaryPrompt({ id: "Q1", turns, last: "" });
    expect(s.length).toBeLessThanOrEqual(CHAT_MAX);
    expect(s.match(/w{5000}/g)).toHaveLength(4);
    expect(s.match(/<\/chat>/g)).toHaveLength(1);
  });
});

describe("callSummary", () => {
  const spawned = (out: string, code = 0) => {
    const calls: Any[] = [], stdin = { sent: "", on() {}, end(s: string) { this.sent = s; } };
    const spawn = (bin: string, args: string[], opts: Any) => {
      const c: Any = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.stdin = stdin; c.kill = () => {};
      calls.push({ bin, args, opts });
      setImmediate(() => { c.stdout.emit("data", out); c.emit("close", code); });
      return c;
    };
    return { calls, stdin, spawn: spawn as Any };
  };
  const ask = { model: "haiku", system: "S", prompt: "the chat", cap: 0.1 };
  it("runs with no tools, no customizations, a cap and no PM token, the chat on stdin", async () => {
    const s = spawned(JSON.stringify({ result: "{}", total_cost_usd: 0.004 }));
    expect(await callSummary(p, ask, { spawn: s.spawn, bin: "claude", env: { PATH: "/x", GH_TOKEN: "t", RINGMASTER_PM: "1" } as Any })).toEqual({ ok: true, text: "{}", cost: 0.004, error: "" });
    const { args, opts } = s.calls[0];
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe("0.1");
    expect(args).toEqual(expect.arrayContaining(["--safe-mode", "--no-session-persistence", "--strict-mcp-config"]));
    expect(args).not.toContain("the chat");
    expect(s.stdin.sent).toBe("the chat");
    expect(opts.env).not.toHaveProperty("GH_TOKEN");
    expect(opts.env).not.toHaveProperty("RINGMASTER_PM");
  });
  it("past its time it's stopped, then killed; the run ends only once the process has", async () => {
    const kills: string[] = [], c: Any = new EventEmitter();
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.stdin = { on() {}, end() {} };
    c.kill = (s: string) => { kills.push(s); if (s === "SIGKILL") setImmediate(() => c.emit("close", null)); };
    expect(await callSummary(p, ask, { spawn: (() => c) as Any, bin: "claude", timeoutMs: 5, graceMs: 5 })).toMatchObject({ ok: false, error: "timed out" });
    expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
  });
  it("a run its cap stopped, or that died, is a failure with its cost", async () => {
    const s = spawned(JSON.stringify({ is_error: true, subtype: "error_max_budget_usd", total_cost_usd: 0.11 }), 1);
    expect(await callSummary(p, ask, { spawn: s.spawn, bin: "claude" })).toEqual({ ok: false, text: "", cost: 0.11, error: "error_max_budget_usd" });
    expect(await callSummary(p, ask, { spawn: spawned("", 1).spawn, bin: "claude" })).toMatchObject({ ok: false, error: "exit 1" });
  });
});

describe("a fresh session on the idea starts from the summary", () => {
  const say = (text: string) => { expect(mod.apply(root, { kind: "question", text, followUp: "Q1" } as Any)).toBe(""); return jobs.at(-1); };
  const saved = () => summarize(p, { id: "Q1-S", thread: "Q1" }, { call: reply(GOOD), now: () => iso(62) });
  it("never picked up: the summary, the decision in the designer's words and the last turn, not the whole chat", async () => {
    await saved();
    const { text, full } = say("and on hover?");
    expect(full).toContain(GOOD.summary);
    expect(full).toContain('"Go with grey, not blue." (Q2). Read as: The dots are grey.');
    expect(full).toContain("six pixels, “final”\n\nYou answered: Answer 4");
    expect(full).not.toContain("Answer 2");
    expect(full.endsWith("The designer now responds: and on hover?")).toBe(true);
    expect(text).not.toContain(GOOD.summary); // a session that has the chat is sent the message alone
  });
  it("turns the summary doesn't cover are given whole; with no summary the whole chat is, as before", async () => {
    expect(say("and on hover?").full).toContain("Answer 2");
    chat(); await saved();
    const at = new Date().toISOString();
    put("questions.json", [...have("questions.json"), { id: "Q5", at, text: "and hover?", followUp: "Q1" }, { id: "Q6", at, text: "and focus?", followUp: "Q1" }]);
    put("question-answers.json", { ...have("question-answers.json"), Q5: { at, text: "Darker." }, Q6: { at, text: "A ring." } });
    const { full } = say("darker how?");
    expect(full).toContain("The designer: and hover?\n\nYou answered: Darker.\n\nThe designer: and focus?\n\nYou answered: A ring.");
    expect(full).not.toContain("Answer 4");
  });
  it.each([["later", "parked"], ["no", "dropped"]])("picked up after %s: the summary and why it was %s, never the chat", async (how, word) => {
    await saved();
    expect(how === "no" ? olderDrop(root, "Q1", "not this month") : mod.apply(root, { kind: "idea-park", id: "Q1", how, reason: "not this month" } as Any)).toBe("");
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" } as Any)).toBe("");
    const { full } = say("back to it");
    expect(full).toContain(`it was ${word}: not this month`);
    expect(full).toContain(GOOD.summary);
    expect(full).toContain('"Go with grey, not blue."');
    expect(full).not.toContain("Answer 4");
  });
  it("picked up before a new summary: the designer's words since the last one come with it, not the answers", async () => {
    await saved();
    put("questions.json", [...have("questions.json"), { id: "Q5", at: iso(70), text: "actually blue", followUp: "Q1" }]);
    put("question-answers.json", { ...have("question-answers.json"), Q5: { at: iso(71), text: "Blue then, says I." } });
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "not this month" } as Any);
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" } as Any)).toBe("");
    const { full } = say("back to it");
    expect(full.indexOf("Q5: actually blue")).toBeGreaterThan(full.indexOf(GOOD.summary));
    expect(full).not.toContain("Blue then, says I.");
    expect(full).not.toContain("six pixels");
  });
  it("a file sent with a message the summary covers is still named", async () => {
    put("questions.json", have("questions.json").map((q: Any) => (q.id === "Q2" ? { ...q, images: ["images/spec.md"] } : q)));
    await saved();
    const { full } = say("and on hover?");
    expect(full).toContain(path.join(data, "images/spec.md"));
    expect(full).not.toContain("Answer 2");
  });
  it.each(["makeTask", "makeIdea", "makeConcept"])("a job that writes from the thread (%s) is still sent it whole", async (make) => {
    await saved();
    expect(mod.apply(root, { kind: "question", [make]: "Q1" } as Any)).toBe("");
    expect(jobs.at(-1).full).toContain("Answer 2");
    expect(jobs.at(-1).full).not.toContain(GOOD.summary);
  });
  it("a message in a parked idea picks it up (T1027): the prompt says so, never that it is parked", async () => {
    await saved();
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "not this month" } as Any);
    expect(say("one thing").full).not.toContain("The idea is parked");
  });
});
