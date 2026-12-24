// T899: what the model is doing while a chat waits. The asker reads it from claude's stream (core/asker.mjs streamParser,
// activityOf), a question's turn writes it to its stream file (callClaude), and the board's state carries it on the turn
// that waits (core/board/questions.mjs questionsFor). The line itself: t899-waiting-line.test.ts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityOf, answer, callClaude, CALL_MS, streamParser } from "../core/asker.mjs";
import { questionsFor } from "../core/board/questions.mjs";
import { streamFile } from "../core/card-chat.mjs";

let dir: string, p: any, was: string | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t899-")));
  was = process.env.RINGMASTER_STATE_ROOT; process.env.RINGMASTER_STATE_ROOT = path.join(dir, "state");
  const data = path.join(dir, "proj", "private");
  fs.mkdirSync(data, { recursive: true });
  p = { name: "t899-test", project: path.join(dir, "proj"), data, config: {}, questionAnswers: path.join(data, "question-answers.json"), questions: path.join(data, "questions.json") };
  ask({ id: "Q3", at: "2026-12-23T10:00:00.000Z", text: "why?" });
});
afterEach(() => { if (was === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = was; fs.rmSync(dir, { recursive: true, force: true }); });

const ask = (...l: object[]) => fs.writeFileSync(p.questions, JSON.stringify(l));
const ev = (o: unknown) => JSON.stringify(o) + "\n";
const block = (content_block: object) => ev({ type: "stream_event", event: { type: "content_block_start", content_block } });
const text = (t: string) => ev({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });
const used = (name: string, input: object) => ev({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
const RESULT = ev({ type: "result", is_error: false, result: "Because.", session_id: "u1", total_cost_usd: 0.01 });

describe("a tool call in plain words (activityOf)", () => {
  it("a file read, by its path from the project's root", () => {
    expect(activityOf(p, "Read", { file_path: path.join(p.project, "knowledge/feats.md") })).toBe("reading knowledge/feats.md");
    expect(activityOf(p, "Read")).toBe("reading a file");
  });
  it("a path outside the project, in the data folder or under the home folder is its file name alone", () => {
    for (const f of [path.join(p.data, "tasks/T1.md"), "/home/someone/.config/T1.md", "~/notes/T1.md", path.join(dir, "previews/x/T1.md"), path.join(p.project, "../T1.md")])
      expect(activityOf(p, "Read", { file_path: f }), f).toBe("reading T1.md");
    // a data folder with two spaces in its name is still the data folder; one with a space before it is still absolute
    const spaced = { project: p.project, data: path.join(p.project, "my  data") };
    expect(activityOf(spaced, "Read", { file_path: path.join(spaced.data, "customer/T1.md") })).toBe("reading T1.md");
    expect(activityOf(spaced, "Grep", { pattern: "my  data/customer" })).toBe("searching the project");
    expect(activityOf(p, "Read", { file_path: " /home/someone/T1.md" })).toBe("reading T1.md");
    // a project that is its own data folder still shows its paths
    expect(activityOf({ project: p.project, data: p.project }, "Read", { file_path: path.join(p.project, "a/b.md") })).toBe("reading a/b.md");
  });
  it("a search, by what it looks for", () => {
    expect(activityOf(p, "Grep", { pattern: "feat" })).toBe("searching for “feat”");
    expect(activityOf(p, "Grep", { pattern: "two\n  lines" })).toBe("searching for “two lines”");
    expect(activityOf(p, "Glob", { pattern: "core/**/*.mjs" })).toBe("searching for “core/**/*.mjs”");
    expect(activityOf(p, "Glob", { pattern: "**/*.md", path: p.data })).toBe("searching for “*.md”");
    for (const t of ["Grep", "Glob"]) expect(activityOf(p, t)).toBe("searching the project");
  });
  it("a search for a place on this machine doesn't name it (security review)", () => {
    for (const pattern of ["/home/someone/x", "\\/home\\/someone", ".*/home/someone", "/home", "~/x", "/Users/someone/x", "/srv/private-project/tasks/T1.md", "a|\\/srv\\/x", "file:///srv/x", ".*/srv/x", "[^a]/srv/x", "/Volumes/Private Drive/x", "/My Drive/customer/files", "../other/x", "/srv", "src/.*/x", p.data, "private/tasks/T1", path.join(p.project, "a.md")])
      expect(activityOf(p, "Grep", { pattern }), pattern).toBe("searching the project");
    expect(activityOf(p, "Glob", { pattern: "{/srv/x,core}/*.md" })).toBe("searching the project");
    expect(activityOf(p, "WebSearch", { query: "what is /srv/private/x" })).toBe("looking something up");
    // the project's own places, and a slash that is no path, are still said
    for (const pattern of ["core/board/server", "core/.*\\.mjs", "^import", "and/or"]) expect(activityOf(p, "Grep", { pattern }), pattern).toBe(`searching for “${pattern}”`);
  });
  it("an escape right before a path is a break, not a letter of it (security review)", () => {
    for (const pattern of ["\\s/opt/client/acme", "\\s/home/someone/x", "\\bhome/someone", "\\w\\/srv\\/acme", "\\s+/opt/client", "\\\\s/opt/client", "(\\d)/etc/acme", "\\x20/opt/client", "\\u0020/opt/client", "\\x2fopt\\x2fclient", "\\040/opt/client", "\\cJ/opt/client", "\\p{Zs}/opt/client"])
      expect(activityOf(p, "Grep", { pattern }), pattern).toBe("searching the project");
    expect(activityOf(p, "WebSearch", { query: "\\s/opt/client/acme" })).toBe("looking something up");
    // an escape away from any path, and an escaped slash inside a relative one, are still said
    for (const pattern of ["\\bfeat\\b", "feat\\s+run", "core\\/board"]) expect(activityOf(p, "Grep", { pattern }), pattern).toBe(`searching for “${pattern}”`);
  });
  it("a ** before a longer path is a break too; inside a relative one, or before a lone name, it is said (security review)", () => {
    for (const pattern of ["**/opt/client/acme", "**/opt/client/acme**", "x**/opt/client", "**/**/opt/client", "\\s**/opt/client", "\\**/opt/client", "**/home/someone"]) {
      expect(activityOf(p, "Grep", { pattern }), pattern).toBe("searching the project");
      expect(activityOf(p, "WebSearch", { query: pattern }), pattern).toBe("looking something up");
    }
    // a file search too: a harmless **/e2e/a.mjs can't be told from a private path, so it isn't named either
    for (const pattern of ["**/opt/client/acme", "**/e2e/a.mjs"]) expect(activityOf(p, "Glob", { pattern }), pattern).toBe("searching the project");
    for (const pattern of ["src/**/x.ts", "src/**", "**/*.md"]) for (const tool of ["Glob", "Grep"]) expect(activityOf(p, tool, { pattern }), pattern).toBe(`searching for “${pattern}”`);
  });
  it("the web, and any other tool by its name", () => {
    expect(activityOf(p, "WebFetch", { url: "https://example.com/a?k=1" })).toBe("looking up example.com");
    expect(activityOf(p, "WebSearch", { query: "wire pitch" })).toBe("looking up wire pitch");
    expect(activityOf(p, "WebFetch", {})).toBe("looking something up");
    expect(activityOf(p, "Task", {})).toBe("using Task");
  });
  it("a very long one is cut; an input that isn't words is left out", () => {
    const long = activityOf(p, "Grep", { pattern: "x".repeat(900) });
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
    expect(activityOf(p, "Read", { file_path: 7 } as object)).toBe("reading a file");
    expect(activityOf(p, "Read", null as unknown as object)).toBe("reading a file");
  });
});

describe("the stream (streamParser's onActivity)", () => {
  const run = (chunks: string[]) => { const seen: string[] = []; const s = streamParser({ p, onActivity: a => { seen.push(a); } }); for (const c of chunks) s.push(c); return { seen, ...s.end() }; };
  it("thinking, a tool as it starts and once its input is whole, then writing; each said once", () => {
    const r = run([block({ type: "thinking" }), block({ type: "tool_use", name: "Read", input: {} }), used("Read", { file_path: path.join(p.project, "a.md") }),
      block({ type: "tool_use", name: "Grep", input: {} }), used("Grep", { pattern: "feat" }), block({ type: "text", text: "" }), text("Be"), text("cause."), RESULT]);
    expect(r.seen).toEqual(["thinking", "reading a file", "reading a.md", "searching the project", "searching for “feat”", "writing"]);
    expect(r).toMatchObject({ text: "Because.", result: { result: "Because." } });
  });
  it("a chunk that ends mid-line waits for the rest; a line cut off at the end is skipped", () => {
    const l = used("Read", { file_path: path.join(p.project, "a.md") });
    expect(run([l.slice(0, 40), l.slice(40)]).seen).toEqual(["reading a.md"]);
    expect(run([text("Hi"), l.slice(0, 40)]).seen).toEqual(["writing"]);
  });
  it("an event it doesn't know, or a message with no blocks, says nothing", () => {
    expect(run([ev({ type: "system" }), ev({ type: "assistant", message: { content: "x" } }), ev({ type: "assistant" }), ev(null), block({ type: "other" })]).seen).toEqual([]);
  });
});

/** a claude that prints `chunks` one by one */
function fake(chunks: string[], { pauseMs = 60, exit = 0 } = {}) {
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconst c = ${JSON.stringify(chunks)}; let i = 0;\nconst next = () => { if (i < c.length) { process.stdout.write(c[i++]); setTimeout(next, ${pauseMs}); } else process.exitCode = ${exit}; };\nnext();\n`, { mode: 0o755 });
  return bin;
}
const file = () => streamFile(p, "Q3");
const held = () => { try { return JSON.parse(fs.readFileSync(file(), "utf8")).text as string; } catch { return null; } };
const opts = (bin: string) => ({ bin, previews: path.join(dir, "previews"), harness: "", streamMs: 0 });
const TURN = [used("Read", { file_path: "SRC" }), used("Grep", { pattern: "feat" }), text("Because."), RESULT];

describe("a question's turn (callClaude, answer)", () => {
  const turn = () => TURN.map(c => c.replace("SRC", path.join(p.project, "a.md")));
  it("writes each thing it does to its stream file; its result is as before", async () => {
    const seen: (string | null)[] = [], watch = setInterval(() => { const t = held(); if (seen.at(-1) !== t) seen.push(t); }, 4);
    const r = await callClaude(p, { session: "u1", model: "sonnet", prompt: "why?", turn: "Q3" }, opts(fake(turn())));
    clearInterval(watch);
    expect(r).toEqual({ ok: true, text: "Because.", session: "u1", error: "", cost: 0.01 });
    expect(seen.filter(Boolean)).toEqual(["reading a.md", "searching for “feat”", "writing"]);
    expect(held()).toBe("writing"); // until the answer is saved
  });
  it("a call that fails leaves nothing said", async () => {
    expect((await callClaude(p, { session: "u1", model: "sonnet", prompt: "x", turn: "Q3" }, opts(fake(turn().slice(0, 2), { exit: 1 })))).ok).toBe(false);
    expect(held()).toBe("");
    expect(questionsFor(p)[0]).not.toHaveProperty("activity");
  });
  it("no turn, or an id that isn't a question's, writes no file", async () => {
    for (const id of [undefined, "../Q3", "T7"]) await callClaude(p, { session: "u1", model: "sonnet", prompt: "x", ...(id ? { turn: id } : {}) }, opts(fake(turn(), { pauseMs: 0 })));
    expect(fs.existsSync(path.dirname(file()))).toBe(false);
  });
  it("the file goes once the answer is saved", async () => {
    const put = () => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify({ id: "Q3", text: "writing", at: new Date().toISOString() })); };
    const job = { id: "Q3", at: "2026-12-23T10:00:00.000Z", text: "why?", thread: "Q3" };
    const deps = (r: object) => ({ call: async () => { put(); return r; }, ring: async () => {}, sleep: async () => {} });
    await answer(p, job as never, deps({ ok: true, text: "Because.", session: "u1", error: "" }) as never);
    expect(JSON.parse(fs.readFileSync(p.questionAnswers, "utf8")).Q3.text).toBe("Because.");
    expect(fs.existsSync(file())).toBe(false);
  });
  it("a turn that failed for good leaves its file empty, so an open page is told (self-review)", async () => {
    const call = async () => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify({ id: "Q3", text: "writing", at: new Date().toISOString() })); return { ok: false, text: "", error: "overloaded" }; };
    await answer(p, { id: "Q3", at: "2026-12-23T10:00:00.000Z", text: "why?", thread: "Q3" } as never, { call, ring: async () => {}, sleep: async () => {} } as never);
    expect(fs.existsSync(p.questionAnswers)).toBe(false);
    expect(held()).toBe("");
  });
});

describe("the board's state (questionsFor)", () => {
  const put = (s: unknown) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), typeof s === "string" ? s : JSON.stringify(s)); };
  const NOW = Date.parse("2026-12-23T10:01:00.000Z"), at = "2026-12-23T10:00:30.000Z";
  it("a waiting turn carries what its model is doing; an answered one never does", () => {
    put({ id: "Q3", text: "reading a.md", at });
    expect(questionsFor(p, NOW)[0]).toMatchObject({ id: "Q3", activity: "reading a.md" });
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q3: { at, text: "Because." } }));
    expect(questionsFor(p, NOW)[0]).not.toHaveProperty("activity");
  });
  it("a response's turn, under its own id", () => {
    ask({ id: "Q3", at, text: "why?" }, { id: "Q4", at, text: "and?", followUp: "Q3" });
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q3: { at, text: "Because." } }));
    fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(streamFile(p, "Q4"), JSON.stringify({ id: "Q4", text: "writing", at }));
    expect(questionsFor(p, NOW)[0]!.thread).toMatchObject([{ id: "Q4", activity: "writing" }]);
  });
  it("none before the first event, from a dead job's old file, or from a file that isn't whole", () => {
    expect(questionsFor(p, NOW)[0]).not.toHaveProperty("activity");
    for (const s of [{ id: "Q3", text: "", at }, { id: "Q3", text: "writing", at: new Date(NOW - CALL_MS - 1).toISOString() }, { id: "Q3", text: "writing" }, '{"id":"Q3","te']) {
      put(s);
      expect(questionsFor(p, NOW)[0], JSON.stringify(s)).not.toHaveProperty("activity");
    }
  });
});
