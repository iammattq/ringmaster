// T451: the card chat engine. Each card has a chat with its host (core/card-chat.mjs): a read-only Sonnet that answers
// from a card sheet built by script just before each turn (the asker on a job with `card` set, core/asker.mjs), its
// reply streamed (stream-json) to <state>/asker/stream/<ID>.json and saved on the card's thread. Claude is stubbed
// throughout: a stubbed call, or a fake binary that prints a stream.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, callClaude, claudeArgs, CARD_PROMPT_FILE, KIND_ASK, PROMPT_FILE, pendingTasks, replyAsk, sessionsFile, streamParser, threadSession } from "../core/asker.mjs";
import { CAPS, FAILED_TEXT, SHEET_MAX, WAIT_MS, appendLine, cap, cardChats, cardHistory, cardJob, conversationLines, conversationOf, idsOf, parsedLines, say, threadOf, cardSheet, changedParts, chatFile, keepSent, memberOf, send, sentFile, sentParts, settle, sheetParts, streamFile, thread } from "../core/card-chat.mjs";
import { projectPaths } from "../core/paths.mjs";

let dir: string, root: string;
let p: ReturnType<typeof projectPaths>;
const NOW = "2026-12-05T15:00:00.000Z";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const lines = (f: string, l: unknown[]) => put(f, l.map(x => JSON.stringify(x)).join("\n") + "\n");
const data = (rel: string) => path.join(p.data, rel);
const g = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t451-"));
  root = path.join(dir, "proj");
  put(path.join(root, ".ringmaster/config.json"), { name: "t451-proj" });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  p = projectPaths(root);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

/** A building card: T7 taken, briefed, eng2 on t7-rim with two commits, its inbox, a transcript, a decide naming it. */
function building() {
  g("init", "-q", "-b", "main");
  g("commit", "-q", "--allow-empty", "-m", "start");
  g("checkout", "-q", "-b", "t7-rim");
  put(path.join(root, "rim.css"), ".rim { color: white }\n");
  g("add", "rim.css"); g("commit", "-q", "-m", "T7 step 1: the rim");
  g("checkout", "-q", "main");
  put(data("taken.json"), [{ id: "T7", text: "the rim should glow", at: "2026-12-05T10:00:00.000Z", category: "feature" }]);
  put(data("tasks/T7-rim.md"), "# T7: The rim glows\n\nTarget: a white rim.\n");
  lines(data("inbox/eng2.jsonl"), [
    { at: "2026-12-04T09:00:00.000Z", kind: "progress", text: "T3 step 1: an older card" },
    { at: "2026-12-05T10:01:00.000Z", kind: "progress", text: "T7 started", branch: "t7-rim" },
    ...[1, 2, 3, 4, 5, 6].map(n => ({ at: `2026-12-05T10:0${n + 1}:00.000Z`, kind: "progress", text: `T7 step ${n}: part ${n}`, commit: "abc" })),
    { at: "2026-12-05T10:09:00.000Z", kind: "question", text: "T7: white or cream?" },
    { at: "2026-12-05T10:10:00.000Z", kind: "done", text: "T7: the rim glows", branch: "t7-rim" },
    { at: "2026-12-05T10:11:00.000Z", kind: "answer", text: "T7 review round 1: thicker", back: true, branch: "t7-rim" },
  ]);
  lines(data("inbox/eng3.jsonl"), [{ at: "2026-12-05T10:05:00.000Z", kind: "progress", text: "T8 step 1: not ours" }]);
  put(data("decided.md"), "# Decided\n\n- D-T7 · 2026-12-05 · The rim: white? — White\n- D-T70 · 2026-12-05 · Another card — no\n");
  put(data("decisions.json"), { decide: [{ id: "D-T7b", title: "Cream for T7?", q: "Cream?" }, { id: "D-T8", title: "T8's", q: "x" }], look: [], run: [] });
  const tree = path.join(dir, "proj-team/eng2");
  put(path.join(dir, "state/t451-proj/sessions.json"), {
    members: [{ name: "eng2", tree, slot: true }],
    history: { eng2: [{ session: "old", branch: "t3-old", task: "private/tasks/T3-old.md", at: Date.parse("2026-12-04T09:00:00Z") },
      { session: "s-7", branch: "t7-rim", task: "private/tasks/T7-rim.md", at: Date.parse("2026-12-05T10:11:00Z") }] },
  });
  const projects = path.join(dir, "claude-projects");
  lines(path.join(projects, tree.replace(/[^A-Za-z0-9]/g, "-"), "s-7.jsonl"), [
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Making the rim thicker." }, { type: "tool_use", name: "Bash", input: { command: "x", description: "Run the rim tests" } }] } },
    { type: "assistant", isSidechain: true, message: { role: "assistant", content: [{ type: "text", text: "a sub-agent's words" }] } },
  ]);
  return { projects };
}

describe("the card sheet (step 2)", () => {
  it("an idea: the card and its images, every other part none yet", () => {
    put(data("todo.json"), [{ id: "T5", text: "the ask is useless", at: "2026-12-05T03:24:00.000Z", images: ["attachments/a.png"] }]);
    const s = cardSheet(p, "T5");
    expect(s).toContain("## The card\nT5 · To do (an idea)\nthe ask is useless\nimages: " + data("attachments/a.png"));
    expect(s).toContain("## The brief\nnone yet");
    expect(s).toContain("## Timeline\n2026-12-05 03:24 made as an idea in To do");
    expect(s).toContain("## The builder: none yet. Its last 5 progress lines\nnone yet");
    expect(s).toMatch(/transcript[^\n]*\nnone yet/);
    expect(s).toMatch(/git diff --stat main\.\.\.<branch>\)\nnone yet/);
    expect(s).toContain("## Open decides and looks\nnone yet");
  });
  it("a queued card: Queued, its hold in the timeline, its brief", () => {
    put(data("next.json"), [{ id: "T6", text: "a queued card", at: "2026-12-05T11:00:00.000Z", hold: { reason: "after T5", at: NOW } }]);
    put(data("tasks/T6-queued.md"), "# T6: Queued\n");
    const s = cardSheet(p, "T6");
    expect(s).toContain("T6 · Queued");
    expect(s).toContain("## The brief (tasks/T6-queued.md)\n# T6: Queued");
    expect(s).toContain("queued (held: after T5)");
  });
  it("a building card: timeline, the member's last 5 progress lines, its transcript's end, the diff stat, its open decide", () => {
    const { projects } = building();
    const s = cardSheet(p, "T7", { projects });
    expect(s).toContain("T7 · taken into work");
    expect(s).toContain("# T7: The rim glows");
    const tl = s.slice(s.indexOf("## Timeline"), s.indexOf("## The builder"));
    expect(tl).toContain("taken into work by the PM");
    expect(tl).toContain("eng2 T7 started");
    expect(tl).toContain("eng2 question: T7: white or cream?");
    expect(tl).toContain("eng2 done: T7: the rim glows");
    expect(tl).toContain("eng2 sent back: T7 review round 1: thicker");
    expect(tl).toContain("decided: D-T7 · 2026-12-05 · The rim: white? — White");
    expect(tl).not.toContain("D-T70");
    expect(tl).not.toContain("T8");
    // the member is found from the registry; its progress since the card was taken, the last 5
    expect(s).toContain("## The builder: eng2 on t7-rim, since 2026-12-05 10:00");
    const prog = s.slice(s.indexOf("Its last 5 progress lines"), s.indexOf("## The end"));
    expect(prog).toContain("T7 step 6: part 6");
    expect(prog).toContain("T7 step 2: part 2");
    expect(prog).not.toContain("T7 step 1:");
    expect(prog).not.toContain("an older card");
    expect(s).toContain("said: Making the rim thicker.\nran Bash: Run the rim tests");
    expect(s).not.toContain("a sub-agent's words");
    expect(s).toMatch(/git diff --stat main\.\.\.t7-rim\)\n rim\.css \| 1 \+/);
    expect(s).toContain("## Open decides and looks\ndecide D-T7b: Cream for T7?");
    expect(s).not.toContain("D-T8");
  });
  it("a merged branch's card says its branch is gone", () => {
    building();
    g("branch", "-q", "-D", "t7-rim");
    expect(cardSheet(p, "T7")).toContain("none: the branch t7-rim is gone");
  });
  it("stays under 20K characters with a huge brief, the brief's head kept, every part still there", () => {
    const { projects } = building();
    put(data("tasks/T7-rim.md"), "# T7: The rim glows\n" + "a long line of brief text\n".repeat(5000));
    lines(data("inbox/eng2.jsonl"), Array.from({ length: 500 }, (_, i) => ({ at: new Date(Date.parse("2026-12-05T10:01:00Z") + i * 1000).toISOString(), kind: "progress", text: `T7 step ${i}: ` + "x".repeat(300) })));
    const s = cardSheet(p, "T7", { projects });
    expect(s.length).toBeLessThanOrEqual(SHEET_MAX);
    expect(s).toContain("# T7: The rim glows");
    expect(s).toContain("characters cut]");
    for (const h of ["## The card", "## The brief", "## Timeline", "## The builder", "## The end of the builder's transcript", "## What its branch changed", "## Open decides and looks"]) expect(s).toContain(h);
    // the timeline keeps its newest lines
    expect(s).toContain("T7 step 499:");
    expect(Object.values(CAPS).reduce((a, b) => a + b, 0)).toBeLessThan(SHEET_MAX);
  });
  it("cap keeps the head, or the end", () => {
    expect(cap("abcdef", 10)).toBe("abcdef");
    const head = cap("x".repeat(100) + "END", 60), end = cap("START" + "x".repeat(100), 60, true);
    expect(head.length).toBeLessThanOrEqual(60);
    expect(head.startsWith("xxx")).toBe(true);
    expect(end.endsWith("xxx")).toBe(true);
    expect(end.length).toBeLessThanOrEqual(60);
  });
  it("a card with no registry record has no member", () => {
    put(data("taken.json"), [{ id: "T9", text: "x", at: NOW }]);
    expect(memberOf(p, "T9")).toBeNull();
  });
});

describe("the thread store (step 1)", () => {
  it("lines appended to <data>/card-chats/<ID>.jsonl; the state's brief counts and says whether it waits", () => {
    appendLine(p, "T7", { at: "a", from: "you", text: "how far?" });
    expect(cardChats(p)).toEqual({ T7: { n: 1, lastAt: "a", waiting: true } });
    appendLine(p, "T7", { at: "b", from: "host", text: "step 3 of 5", model: "sonnet", cost: 0.09, ms: 9000, first: 2000 });
    expect(thread(p, "T7").map(l => l.from)).toEqual(["you", "host"]);
    expect(fs.existsSync(chatFile(p, "T7"))).toBe(true);
    expect(cardChats(p)).toEqual({ T7: { n: 2, lastAt: "b", waiting: false } });
  });
  // T444: a card turn's ask of the PM carries the card's id; open (no reply, under ASK_WAIT_MS), the brief says asking
  it("the brief says asking while the host's ask of the PM is open", () => {
    appendLine(p, "T7", { at: "a", from: "you", text: "how far?" });
    appendLine(p, "T8", { at: "a", from: "you", text: "and this?" });
    const at = new Date().toISOString();
    put(data("asker-asks.jsonl"), JSON.stringify({ at, kind: "ask", id: "T7", thread: "T7", text: "is eng5 on it?" }) + "\n");
    expect(cardChats(p)).toEqual({ T7: { n: 1, lastAt: "a", waiting: true, asking: true }, T8: { n: 1, lastAt: "a", waiting: true } });
    fs.appendFileSync(data("asker-asks.jsonl"), JSON.stringify({ at, kind: "reply", id: "T7", text: "yes" }) + "\n");
    expect(cardChats(p).T7).toEqual({ n: 1, lastAt: "a", waiting: true });
  });
  it("a fresh session's job carries the chat so far, its failed lines left out", () => {
    expect(cardJob("T7", "and now?")).toEqual({ id: "T7", thread: "T7", card: "T7", text: "The designer says: and now?" });
    const j = cardJob("T7", "and now?", [{ at: "a", from: "you", text: "how far?" }, { at: "b", from: "host", text: "oops", failed: true }, { at: "c", from: "host", text: "step 3" }]);
    expect(j.full).toBe("The chat on T7 so far:\n\nThe designer: how far?\n\nYou: step 3\n\nThe designer says: and now?");
  });
});

/** A stubbed call: replies in turn, with a card call's spend: 3¢ a call, reported as claude does, the session's
 *  running total. */
function stub(...replies: (string | null)[]) {
  const calls: any[] = [];
  const totals: Record<string, number> = {};
  let n = 0, ids = 0;
  const call = async (a: any) => {
    calls.push(a);
    const t = replies[Math.min(n++, replies.length - 1)];
    if (t === null) return { ok: false, text: "", error: "boom", cost: 0.01, ms: 1000, first: 0 };
    const session = a.resume ?? a.session;
    totals[session] = Math.round(((totals[session] ?? 0) + 0.03) * 100) / 100;
    return { ok: true, text: t, session, cost: totals[session], ms: 6000, first: 2000 };
  };
  return { calls, deps: { call, sleep: async () => {}, uuid: () => `s${++ids}`, now: () => NOW } };
}

describe("a card job in the asker (step 3)", () => {
  beforeEach(() => { p = { ...p, questionAnswers: data("question-answers.json") } as typeof p; });
  it("turn 1 starts the card's session on Sonnet, no Kind tag; turn 2 resumes it; lines saved with their spend; never question-answers.json", async () => {
    const s = stub("It's on step 3.", "Then the review.");
    expect(await answer(p, cardJob("T7", "how far?"), s.deps)).toBe("It's on step 3.");
    expect(s.calls[0]).toEqual({ session: "s1", model: "sonnet", prompt: "The designer says: how far?", card: "T7" });
    expect(threadSession(p, "T7")).toEqual({ session: "s1", model: "sonnet", at: NOW, total: 0.03 });
    await answer(p, cardJob("T7", "and then?", thread(p, "T7")), s.deps);
    expect(s.calls[1]).toEqual({ resume: "s1", model: "sonnet", prompt: "The designer says: and then?", card: "T7" });
    // the resumed call reports the session's running total (6¢): its line keeps its own 3¢
    expect(thread(p, "T7")).toEqual([
      { at: NOW, from: "host", text: "It's on step 3.", model: "sonnet", cost: 0.03, ms: 6000, first: 2000, fresh: true },
      { at: NOW, from: "host", text: "Then the review.", model: "sonnet", cost: 0.03, ms: 6000, first: 2000 },
    ]);
    expect(threadSession(p, "T7")).toMatchObject({ total: 0.06 });
    expect(fs.existsSync(p.questionAnswers)).toBe(false);
    expect(s.calls.some(c => c.prompt.includes(KIND_ASK))).toBe(false);
  });
  it("a failed paid call on the kept session has its running total kept, so the next job's line isn't charged for it", async () => {
    put(sessionsFile(p), { T7: { session: "s1", model: "sonnet", at: NOW, total: 0.03 } });
    const totals = [0.05, 0, 0.08];
    let n = 0;
    const call = async (a: any) => { const t = totals[n++]; return t === 0.08 ? { ok: true, text: "ok", session: a.resume, cost: t, ms: 1000, first: 500 } : { ok: false, text: "", error: "boom", cost: t, ms: 1000, first: 0 }; };
    const deps = { call, sleep: async () => {}, uuid: () => "x", now: () => NOW };
    appendLine(p, "T7", { at: NOW, from: "you", text: "hi" });
    await answer(p, cardJob("T7", "hi"), deps);
    expect(thread(p, "T7").at(-1)).toMatchObject({ failed: true, cost: 0.02 });
    expect(threadSession(p, "T7")).toMatchObject({ session: "s1", total: 0.05 });
    await answer(p, cardJob("T7", "again"), deps);
    expect(thread(p, "T7").at(-1)).toMatchObject({ text: "ok", cost: 0.03 });
  });
  it("stays on Sonnet even when the job says brainstorm or the kept session says Opus", async () => {
    put(sessionsFile(p), { T7: { session: "x", model: "opus", at: NOW } });
    const s = stub("ok");
    await answer(p, { ...cardJob("T7", "hm"), brainstorm: true }, s.deps);
    expect(s.calls[0]).toMatchObject({ resume: "x", model: "sonnet" });
  });
  it("no answer after two tries: a failed host line, so the chat doesn't wait for good", async () => {
    const s = stub(null, null);
    appendLine(p, "T7", { at: NOW, from: "you", text: "how far?" });
    expect(await answer(p, cardJob("T7", "how far?"), s.deps)).toBe("");
    expect(thread(p, "T7")[1]).toEqual({ at: NOW, from: "host", text: FAILED_TEXT, model: "sonnet", cost: 0.02, ms: 2000, first: 0, failed: true });
    expect(fs.existsSync(p.questionAnswers)).toBe(false);
  });
  it("keeps the Ask the PM round: the PM's reply resumes it; both calls' spend on the line", async () => {
    // the ask is filed at the stub's NOW, and an ask past ASK_WAIT_MS is closed: the clock reads NOW too (T452 round 2:
    // on the real clock this failed from 30 minutes past NOW on)
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    const s = stub("Ask the PM: is T7 still on?", "Yes, still on.");
    let replied = false;
    const sleep = async () => { if (!replied) { replied = true; expect(replyAsk(p, "Yes.", "T7")).toBe(""); } };
    expect(await answer(p, cardJob("T7", "still on?"), { ...s.deps, sleep })).toBe("Yes, still on.");
    // the PM round is sent no sheet (bare)
    expect(s.calls[1]).toMatchObject({ resume: "s1", card: "T7", bare: true });
    expect(s.calls[0].bare).toBeUndefined();
    expect(thread(p, "T7")[0]).toMatchObject({ text: "Yes, still on.", cost: 0.06, ms: 12000, first: 2000 });
    vi.useRealTimers();
  });
});

/** A fake claude that prints a stream (its chunks with pauses), recording its arguments; `deaf` ignores SIGTERM. */
function fakeClaude(events: string[], { exit = 0, pauseMs = 0, deaf = false } = {}) {
  const bin = path.join(dir, "claude"), log = path.join(dir, "args.json");
  fs.writeFileSync(bin, `#!/usr/bin/env node
${deaf ? 'process.on("SIGTERM", () => {});' : ""}
require("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));
const chunks = ${JSON.stringify(events)};
let i = 0;
const next = () => { if (i < chunks.length) { process.stdout.write(chunks[i++]); setTimeout(next, ${pauseMs}); } else process.exitCode = ${exit}; };
next();
`, { mode: 0o755 });
  return { bin, args: () => JSON.parse(fs.readFileSync(log, "utf8")) as string[] };
}
const ev = (o: unknown) => JSON.stringify(o) + "\n";
const delta = (text: string) => ev({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } }, session_id: "u1" });
const RESULT = ev({ type: "result", subtype: "success", is_error: false, result: "Hello there.", session_id: "u1", total_cost_usd: 0.0912, duration_ms: 8000 });

describe("a card turn's Make a task (T442)", () => {
  beforeEach(() => { p = { ...p, questionAnswers: data("question-answers.json") } as typeof p; });
  it("the line is taken off, the builder's note still drafted, the task recorded for the card and said as added", async () => {
    const s = stub("A follow-up fits better than a note: T7 has merged.\n\nMake a task: Make the rim glow on the dark theme too.");
    await answer(p, cardJob("T7", "make a follow-up for the dark theme"), s.deps);
    expect(thread(p, "T7").at(-1)).toMatchObject({ from: "host", task: "Make the rim glow on the dark theme too.",
      text: "A follow-up fits better than a note: T7 has merged.\n\nAdded to your To do: Make the rim glow on the dark theme too." });
    expect(pendingTasks(p)).toEqual([{ at: NOW, text: "Make the rim glow on the dark theme too.", thread: "T7", card: "T7" }]);
    const n = stub("Noted.\n\nNote for the builder: thicker rim\nMake a task: Check the rim on phones.");
    await answer(p, cardJob("T7", "thicker, and a task for phones", thread(p, "T7")), n.deps);
    expect(thread(p, "T7").at(-1)).toMatchObject({ draft: "thicker rim", text: "Noted.\n\nAdded to your To do: Check the rim on phones." });
  });
});

describe("streaming (step 4)", () => {
  it("parses text deltas across chunk boundaries, a later message after a blank line, and skips a cut-off line", () => {
    const seen: string[] = [];
    const s = streamParser({ onText: t => seen.push(t) });
    const all = ev({ type: "system", subtype: "init", session_id: "u1" }) + ev({ type: "stream_event", event: { type: "message_start" } }) + delta("Hel") + delta("lo.")
      + ev({ type: "assistant", message: {} }) + ev({ type: "stream_event", event: { type: "message_start" } }) + delta("More.") + RESULT + '{"type":"stream_event","event":{"type":"content_block_del';
    for (let i = 0; i < all.length; i += 37) s.push(all.slice(i, i + 37));
    const r = s.end();
    expect(seen).toEqual(["Hel", "Hello.", "Hello.\n\nMore."]);
    expect(r.text).toBe("Hello.\n\nMore.");
    expect(r.session).toBe("u1");
    expect(r.result).toMatchObject({ result: "Hello there.", total_cost_usd: 0.0912 });
  });
  it("a stream cut off before its result is no answer", () => {
    const s = streamParser();
    s.push(delta("Hel") + '{"type":"result","result":"Hel');
    expect(s.end().result).toBeNull();
  });
  it("a card call: stream-json, CARD-HOST.md, the sheet first; the text so far written to the stream file; cost, time and first words read", async () => {
    const f = fakeClaude([ev({ type: "system", subtype: "init", session_id: "u1" }), delta("Hello"), delta(" there."), RESULT], { pauseMs: 30 });
    const writes: string[] = [];
    const watcher = setInterval(() => { try { const t = JSON.parse(fs.readFileSync(streamFile(p, "T7"), "utf8")).text; if (writes.at(-1) !== t) writes.push(t); } catch {} }, 5);
    const r = await callClaude(p, { session: "u1", model: "sonnet", prompt: "The designer says: hi", card: "T7" }, { bin: f.bin, previews: path.join(dir, "previews"), sheet: () => "THE SHEET", streamMs: 0 });
    clearInterval(watcher);
    expect(r).toMatchObject({ ok: true, text: "Hello there.", session: "u1", cost: 0.0912, error: "" });
    expect(r.first).toBeGreaterThan(0);
    expect(r.ms).toBeGreaterThanOrEqual(r.first);
    const args = f.args();
    expect(args.join(" ")).toContain("--output-format stream-json --verbose --include-partial-messages");
    expect(args[args.indexOf("--append-system-prompt-file") + 1]).toBe(CARD_PROMPT_FILE);
    expect(args.at(-1)).toMatch(/^The project is at [^\n]+\n\nTHE SHEET\n\n(Git[\s\S]*\n\n)?The designer says: hi$/);
    expect(args.at(-1)).not.toContain("Studies, read just now");
    expect(writes).toContain("Hello there.");
    expect(JSON.parse(fs.readFileSync(streamFile(p, "T7"), "utf8"))).toMatchObject({ id: "T7", text: "Hello there." });
  });
  it("question calls keep ASKER.md; they stream too (T899: what the model is doing)", () => {
    const a = claudeArgs({ session: "u1", model: "sonnet", prompt: "why?" });
    expect(a.join(" ")).toContain("--output-format stream-json --verbose --include-partial-messages");
    expect(a).toContain(PROMPT_FILE);
  });
  it("a stream with no result is a failure", async () => {
    const f = fakeClaude([delta("Hel")]);
    const r = await callClaude(p, { session: "u1", model: "sonnet", prompt: "x", card: "T7" }, { bin: f.bin, previews: path.join(dir, "previews"), sheet: () => "S" });
    expect(r).toMatchObject({ ok: false, error: "no result in the stream" });
  });
  it("the host's line saved takes the stream file away", async () => {
    put(streamFile(p, "T7"), { id: "T7", text: "Hel" });
    await answer({ ...p, questionAnswers: data("question-answers.json") } as typeof p, cardJob("T7", "hi"), stub("Hello.").deps);
    expect(fs.existsSync(streamFile(p, "T7"))).toBe(false);
  });
  it("a timeout mid-stream: late output never brings back the stream file once the host's line took it", async () => {
    const f = fakeClaude([delta("Hel"), delta("lo"), delta(" late"), delta(" later"), RESULT], { pauseMs: 150, deaf: true });
    const r = await callClaude(p, { session: "u1", model: "sonnet", prompt: "x", card: "T7" }, { bin: f.bin, previews: path.join(dir, "previews"), sheet: () => "S", streamMs: 0, timeoutMs: 200 });
    expect(r).toMatchObject({ ok: false, error: "timed out" });
    fs.rmSync(streamFile(p, "T7"), { force: true });
    await new Promise(res => setTimeout(res, 700));
    expect(fs.existsSync(streamFile(p, "T7"))).toBe(false);
  });
  it("a resumed call is sent only the sheet's parts that changed since its session's last turn; nothing when none did", async () => {
    const SHEET = (b: string) => `The card sheet for T7, built by the harness just now:\n\n## The card\nT7\n\n## Progress\n${b}`;
    const run = (a: object, s: string) => callClaude(p, { model: "sonnet", prompt: "The designer says: hi", card: "T7", ...a }, { bin: fakeClaude([RESULT]).bin, previews: path.join(dir, "previews"), harness: "", sheet: () => s });
    const prompt = () => JSON.parse(fs.readFileSync(path.join(dir, "args.json"), "utf8")).at(-1) as string;
    expect((await run({ session: "u1" }, SHEET("step 1"))).ok).toBe(true);
    expect(prompt()).toContain(SHEET("step 1"));
    expect(sentParts(p, "T7", "u1")).toEqual({ card: "## The card\nT7", "## Progress": "## Progress\nstep 1" });
    await run({ resume: "u1" }, SHEET("step 1"));
    expect(prompt()).toBe("The designer says: hi");
    await run({ resume: "u1" }, SHEET("step 2"));
    expect(prompt()).toBe("The card's sheet, read just now: only the parts that changed since your last turn (the rest is as you were sent it):\n\n## Progress\nstep 2\n\nThe designer says: hi");
    // the Ask the PM round: none; another session's record: the whole sheet
    await run({ resume: "u1", bare: true }, SHEET("step 3"));
    expect(prompt()).toBe("The designer says: hi");
    await run({ resume: "other" }, SHEET("step 3"));
    expect(prompt()).toContain(SHEET("step 3"));
  });
  it("sheetParts keys the parts by fixed names: a heading that changes (a time, a branch) replaces its part, never adds one", () => {
    const a = sheetParts("head\n\n## The card\nT7\n\n## The builder: eng2 on t7-a, since 10:00. Its last 5 progress lines\nx\n\n## What its branch changed (git diff --stat main...t7-a)\nd");
    const b = sheetParts("head\n\n## The card\nT7\n\n## The builder: eng3 on t7-b, since 11:00. Its last 5 progress lines\ny\n\n## What its branch changed (git diff --stat main...t7-b)\nd");
    expect(Object.keys(a)).toEqual(["card", "builder", "diff"]);
    expect(Object.keys({ ...a, ...b })).toEqual(["card", "builder", "diff"]);
    expect(changedParts(a, b)).not.toContain("## The card");
  });
  it("sheetParts and changedParts: the git context is a part of its own", () => {
    const a = sheetParts("head\n\n## A\na", "Git, read just now: x"), b = sheetParts("head\n\n## A\na", "Git, read just now: y");
    expect(a).toEqual({ "## A": "## A\na", git: "Git, read just now: x" });
    expect(changedParts(a, a)).toBe("");
    expect(changedParts(a, b)).toMatch(/\n\nGit, read just now: y$/);
    keepSent(p, "T7", "s1", a);
    expect(sentParts(p, "T7", "s2")).toBeNull();
    expect(fs.existsSync(sentFile(p, "T7"))).toBe(true);
  });
  it("CARD-HOST.md: the card's host, sheet first, can't see the builder's reasoning, never acts", () => {
    const t = fs.readFileSync(CARD_PROMPT_FILE, "utf8");
    expect(t).toMatch(/not the PM and not the builder/);
    expect(t).toMatch(/## Read the sheet first/);
    expect(t).toMatch(/can't see that/);
    expect(t).toMatch(/## Never act/);
    expect(t).toMatch(/Ask the PM: <your question, one line>/);
  });
});

// T503: one thread that follows the card: its history read by script from the records that already exist
describe("the card's history (T503)", () => {
  const kinds = (id: string) => cardHistory(p, id).map(e => e.kind);
  it("an idea: its filed words and images, alone", () => {
    put(data("todo.json"), [{ id: "T5", text: "the ask is useless", at: "2026-12-05T03:24:00.000Z", images: ["attachments/a.png"] }]);
    expect(cardHistory(p, "T5")).toEqual([{ at: "2026-12-05T03:24:00.000Z", kind: "filed", text: "the ask is useless", images: ["attachments/a.png"] }]);
  });
  it("a queued card: filed at its bell line's time, then the designer's answer to its decide and an open look", () => {
    put(data("next.json"), [{ id: "T9", text: "drag between columns", at: "2026-12-05T09:00:30.000Z" }]);
    lines(data("bell.jsonl"), [
      { v: 1, at: "2026-12-05T09:00:00.000Z", kind: "next", text: "drag between columns", id: "T9" },
      { v: 1, at: "2026-12-05T09:30:00.000Z", kind: "answer", id: "D-T9hold", text: "Yes, hold it" },
      { v: 1, at: "2026-12-05T09:31:00.000Z", kind: "answer", id: "D-T90", text: "another card's" },
      { v: 1, at: "2026-12-05T09:32:00.000Z", kind: "answer", id: "D-T9x", text: "" },
    ]);
    put(data("decided.md"), "- D-T9hold · 2026-12-05 · Hold T9 behind T8? — Yes, hold it\n");
    put(data("decisions.json"), { decide: [], look: [{ id: "L-T9", title: "T9's drag, a look", asked: "2026-12-05T10:00:00.000Z", q: "the whole ask" }], run: [] });
    expect(cardHistory(p, "T9")).toEqual([
      { at: "2026-12-05T09:00:00.000Z", kind: "filed", text: "drag between columns" },
      { at: "2026-12-05T09:30:00.000Z", kind: "decide", text: "Hold T9 behind T8? Yes, hold it", id: "D-T9hold" },
      { at: "2026-12-05T10:00:00.000Z", kind: "asked", text: "a look: T9's drag, a look", id: "L-T9", full: "the whole ask" },
    ]);
  });
  it("a card in progress with a send-back: taken, started, its question, the PM's answer, done, sent back; others' lines left out", () => {
    building();
    lines(data("inbox/eng4.jsonl"), [
      { at: "2026-12-05T10:12:00.000Z", kind: "rebased", text: "T8 rebased onto main (T7 merged), checks green" },
      { at: "2026-12-05T10:13:00.000Z", kind: "progress", text: "harness: T7 rebased in passing" },
    ]);
    const h = cardHistory(p, "T7");
    expect(h.map(e => e.kind)).toEqual(["filed", "taken", "started", "question", "done", "back", "asked"]);
    expect(h.find(e => e.kind === "back")).toMatchObject({ text: "to eng2: T7 review round 1: thicker", who: "eng2" });
    expect(h.find(e => e.kind === "started")?.text).toBe("eng2");
    // eng2's plain progress steps, T3's line and eng4's lines about T8 aren't the card's events
    expect(h.some(e => /step|T3|T8/.test(e.text))).toBe(false);
    // the open decide naming T7 in its title; D-T7's answer isn't in the bell, so no decide line
    expect(h.find(e => e.kind === "asked")).toMatchObject({ id: "D-T7b", text: "Cream for T7?", full: "Cream?" });
  });
  it("a done card: its look, the merge, one line each and the whole text a tap away when cut", () => {
    const long = "T7 round 2: " + "the rim is thicker and whiter ".repeat(10);
    put(data("taken.json"), [{ id: "T7", text: "the rim", at: "2026-12-05T10:00:00.000Z", finished: { by: "merge", at: "2026-12-05T12:00:00.000Z" } }]);
    lines(data("inbox/eng2.jsonl"), [{ at: "2026-12-05T11:00:00.000Z", kind: "done", text: long + "\nand a second line", branch: "t7-rim" }]);
    lines(data("bell.jsonl"), [{ v: 1, at: "2026-12-05T11:50:00.000Z", kind: "answer", id: "L-T7", text: "Good" }]);
    const h = cardHistory(p, "T7");
    expect(h.map(e => e.kind)).toEqual(["filed", "taken", "done", "look", "merged"]);
    const done = h.find(e => e.kind === "done")!;
    expect(done.text.length).toBeLessThanOrEqual(160);
    expect(done.full).toBe("eng2: " + long + "\nand a second line");
    expect(h.find(e => e.kind === "look")).toEqual({ at: "2026-12-05T11:50:00.000Z", kind: "look", text: "Good", id: "L-T7" });
    expect(h.at(-1)).toEqual({ at: "2026-12-05T12:00:00.000Z", kind: "merged", text: "" });
  });
  it("the designer's notes and stops relayed to the member aren't PM answers: they're on the thread as its note lines", () => {
    lines(data("inbox/eng2.jsonl"), [
      { at: "2026-12-05T10:01:00.000Z", kind: "progress", text: "T7 started", branch: "t7-rim" },
      { at: "2026-12-05T10:02:00.000Z", kind: "answer", text: "The designer, in T7's card chat: thicker", cardNote: true, branch: "t7-rim" },
      { at: "2026-12-05T10:03:00.000Z", kind: "answer", text: "held notes", wake: true, cardNote: true, branch: "t7-rim" },
      { at: "2026-12-05T10:04:00.000Z", kind: "answer", text: "stop", stop: true, branch: "t7-rim" },
      { at: "2026-12-05T10:05:00.000Z", kind: "answer", text: "rebase onto main", notice: "rebase", branch: "t7-rim" },
      { at: "2026-12-05T10:06:00.000Z", kind: "answer", text: "T7: white", branch: "t7-rim" },
    ]);
    expect(cardHistory(p, "T7").filter(e => e.kind === "answer").map(e => e.text)).toEqual(["to eng2: T7: white"]);
  });
  it("a closed card says why; a card nowhere has none", () => {
    put(data("taken.json"), [{ id: "T7", text: "the rim", at: "2026-12-05T10:00:00.000Z", closed: { why: "folded into T8", at: "2026-12-05T11:00:00.000Z" } }]);
    expect(cardHistory(p, "T7").at(-1)).toMatchObject({ kind: "closed", text: "folded into T8" });
    expect(cardHistory(p, "T99")).toEqual([]);
  });
  it("the same thread before and after the card moves from Queued to In progress: its words, its chat, a PM reply", () => {
    put(data("next.json"), [{ id: "T9", text: "drag between columns", at: "2026-12-05T09:00:00.000Z" }]);
    lines(data("bell.jsonl"), [{ v: 1, at: "2026-12-05T09:00:00.000Z", kind: "next", text: "drag between columns", id: "T9" }]);
    appendLine(p, "T9", { at: "2026-12-05T09:10:00.000Z", from: "you", text: "is this held?" });
    appendLine(p, "T9", { at: "2026-12-05T09:10:05.000Z", from: "host", text: "No, it waits its turn." });
    expect(say(p, "T9", "I'll start it next.", "2026-12-05T09:20:00.000Z")).toBe("");
    const before = { lines: threadOf(p, "T9"), history: cardHistory(p, "T9") };
    // ringmaster next take T9: off next.json, onto taken.json; the member starts
    put(data("next.json"), []);
    put(data("taken.json"), [{ id: "T9", text: "drag between columns", at: "2026-12-05T09:30:00.000Z", category: "feature" }]);
    lines(data("inbox/eng1.jsonl"), [{ at: "2026-12-05T09:31:00.000Z", kind: "progress", text: "T9 started", branch: "t9-drag" }]);
    const after = { lines: threadOf(p, "T9"), history: cardHistory(p, "T9") };
    expect(after.lines).toEqual(before.lines);
    expect(after.lines.map(l => l.from)).toEqual(["you", "host", "pm"]);
    expect(after.history[0]).toEqual(before.history[0]);
    expect(after.history.slice(1).map(e => e.kind)).toEqual(["taken", "started"]);
  });
  it("a card renamed at take (--as) keeps its old thread: both ids read, oldest first, the old id's lines marked was", () => {
    lines(data("bell.jsonl"), [{ v: 1, at: "2026-12-05T09:00:00.000Z", kind: "next", text: "drag between columns", id: "T9" }]);
    put(data("taken.json"), [{ id: "T12", text: "drag between columns", at: "2026-12-05T09:30:00.000Z", was: "T9" }]);
    appendLine(p, "T9", { at: "2026-12-05T09:10:00.000Z", from: "you", text: "while queued" });
    appendLine(p, "T12", { at: "2026-12-05T09:40:00.000Z", from: "you", text: "once taken" });
    appendLine(p, "T9", { at: "2026-12-05T09:11:00.000Z", from: "host", text: "queued answer" });
    expect(idsOf(p, "T12")).toEqual(["T12", "T9"]);
    expect(threadOf(p, "T12").map(l => l.text)).toEqual(["while queued", "queued answer", "once taken"]);
    expect(threadOf(p, "T12").map(l => l.was)).toEqual(["T9", "T9", undefined]);
    expect(cardHistory(p, "T12").slice(0, 2)).toEqual([
      { at: "2026-12-05T09:00:00.000Z", kind: "filed", text: "drag between columns" },
      { at: "2026-12-05T09:30:00.000Z", kind: "taken", text: "as T12 (was T9)" },
    ]);
  });
  it("equal words never link two cards: only taken.json's was does", () => {
    lines(data("bell.jsonl"), [
      { v: 1, at: "2026-12-05T09:00:00.000Z", kind: "next", text: "fix the rim", id: "T9" },
      { v: 1, at: "2026-12-05T09:05:00.000Z", kind: "edit", text: "fix the rim", id: "T10" },
    ]);
    put(data("next.json"), [{ id: "T10", text: "fix the rim", at: "2026-12-05T09:01:00.000Z" }]);
    put(data("taken.json"), [{ id: "T9", text: "fix the rim", at: "2026-12-05T09:30:00.000Z" }]);
    appendLine(p, "T10", { at: "2026-12-05T09:10:00.000Z", from: "you", text: "the other card's" });
    expect(idsOf(p, "T9")).toEqual(["T9"]);
    expect(idsOf(p, "T10")).toEqual(["T10"]);
    expect(threadOf(p, "T9")).toEqual([]);
    expect(cardHistory(p, "T9").find(e => e.kind === "taken")?.text).toBe("");
  });
  it("an idea queued keeps the time it was filed, not the queue's", () => {
    put(data("next.json"), [{ id: "T9", text: "an idea", at: "2026-12-01T08:00:00.000Z" }]);
    lines(data("bell.jsonl"), [{ v: 1, at: "2026-12-05T09:00:00.000Z", kind: "next", text: "an idea", id: "T9" }]);
    expect(cardHistory(p, "T9")[0]).toMatchObject({ kind: "filed", at: "2026-12-01T08:00:00.000Z" });
    put(data("next.json"), []);
    put(data("todo.json"), [{ id: "T9", text: "an idea", at: "2026-12-01T08:00:00.000Z" }]);
    expect(cardHistory(p, "T9")[0]).toMatchObject({ kind: "filed", at: "2026-12-01T08:00:00.000Z" });
  });
  it("the bell and inboxes are parsed once per version of each file: the same lines until it changes", () => {
    const f = data("inbox/eng9.jsonl");
    lines(f, [{ at: "2026-12-05T10:00:00.000Z", kind: "progress", text: "T7 started" }]);
    const one = parsedLines(f);
    expect(parsedLines(f)).toBe(one);
    fs.appendFileSync(f, JSON.stringify({ at: "2026-12-05T10:01:00.000Z", kind: "done", text: "T7: done" }) + "\n");
    const two = parsedLines(f);
    expect(two).not.toBe(one);
    expect(two).toHaveLength(2);
    fs.rmSync(f);
    expect(parsedLines(f)).toEqual([]);
  });
  it("ringmaster say: the PM's reply appended as its own line; it answers nothing, so no host turn waits", () => {
    put(data("next.json"), [{ id: "T9", text: "drag", at: NOW }]);
    expect(say(p, "T9", "  I'll start it next.  ", NOW)).toBe("");
    expect(thread(p, "T9")).toEqual([{ at: NOW, from: "pm", text: "I'll start it next." }]);
    expect(cardChats(p).T9).toMatchObject({ n: 1, waiting: false });
    expect(say(p, "T9", " ")).toMatch(/empty/);
    expect(say(p, "T99", "x")).toMatch(/isn't a card/);
    expect(say(p, "T9", "x".repeat(4001))).toMatch(/4000/);
    expect(thread(p, "T9")).toHaveLength(1);
  });
  it("ringmaster say from the command line", () => {
    put(data("next.json"), [{ id: "T9", text: "drag", at: NOW }]);
    const run = (...a: string[]) => execFileSync(path.resolve(__dirname, "..", "bin/ringmaster"), ["say", ...a], { cwd: root, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: root } });
    expect(run("T9", "Starting it next.")).toContain("Said on T9's thread");
    expect(thread(p, "T9").map(l => [l.from, l.text])).toEqual([["pm", "Starting it next."]]);
  });
});

describe("the board's card-chat action (step 5)", () => {
  type Job = { id: string; thread: string; card: string; text: string; full?: string };
  let jobs: Job[];
  let mod: typeof import("../core/board/actions.mjs");
  beforeEach(async () => {
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_ASKER", "");
    mod = await import("../core/board/actions.mjs");
    jobs = [];
    mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
    put(data("taken.json"), [{ id: "T7", text: "the rim", at: NOW }]);
  });
  afterEach(() => mod.setAskerStarter(null));
  it("keeps the designer's line and starts a card job; no bell", () => {
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "  how far?  " })).toBe("");
    expect(thread(p, "T7")).toEqual([{ at: expect.any(String), from: "you", text: "how far?" }]);
    expect(jobs).toEqual([{ id: "T7", thread: "T7", card: "T7", text: "The designer says: how far?" }]);
    expect(fs.existsSync(path.join(dir, "state/t451-proj/bell.jsonl")) || fs.existsSync(data("bell.jsonl"))).toBe(false);
    expect(cardChats(p).T7).toMatchObject({ n: 1, waiting: true });
    appendLine(p, "T7", { at: NOW, from: "host", text: "step 3" });
    mod.apply(root, { kind: "card-chat", id: "T7", text: "and then?" });
    expect(jobs[1]!.full).toContain("The designer: how far?\n\nYou: step 3\n\nThe designer says: and then?");
  });
  it("one message at a time: a second quick send is refused while the first waits, its line not kept; a dead job's old line doesn't block", () => {
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "one" })).toBe("");
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "two" })).toMatch(/still answering your last message on T7/);
    expect(thread(p, "T7").map(l => l.text)).toEqual(["one"]);
    expect(jobs).toHaveLength(1);
    expect(cardChats(p).T7).toMatchObject({ n: 1, waiting: true });
    appendLine(p, "T7", { at: NOW, from: "host", text: "ok" });
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "two" })).toBe("");
    // a "you" line older than the asker's whole job is a dead job's: not waiting, and a send goes through
    lines(chatFile(p, "T8"), [{ at: new Date(Date.now() - WAIT_MS - 1000).toISOString(), from: "you", text: "lost" }]);
    expect(cardChats(p).T8.waiting).toBe(false);
    expect(send(p, "T8", { at: NOW, from: "you", text: "again" })).toMatchObject({ before: [{ text: "lost" }] });
  });
  it("T452: a note sent while the host answers lets no second message through, and settle still leaves the failed line", () => {
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "one" })).toBe("");
    expect(mod.apply(root, { kind: "card-note", id: "T7", text: "for the builder" })).toBe("");
    expect(thread(p, "T7").at(-1)).toMatchObject({ from: "note", text: "for the builder", status: "card" });
    expect(cardChats(p).T7.waiting).toBe(true);
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "two" })).toMatch(/still answering your last message on T7/);
    expect(jobs).toHaveLength(1);
    expect(settle(p, "T7", {}, NOW)).toBe(true);
    expect(thread(p, "T7").at(-1)).toMatchObject({ from: "host", failed: true });
    expect(settle(p, "T7")).toBe(false);
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "two" })).toBe("");
  });
  it("T452: the card-note, card-wake and card-stop actions, with no builder on the card", () => {
    expect(mod.apply(root, { kind: "card-note", id: "T7", text: "  later: cream " })).toBe("");
    expect(thread(p, "T7")).toEqual([{ at: expect.any(String), from: "note", text: "later: cream", status: "card" }]);
    const bells = fs.readFileSync(path.join(dir, "state/t451-proj/bell.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(bells.at(-1)).toMatchObject({ kind: "card-note", id: "T7", member: null, text: "later: cream", scope: false, delivered: "card" });
    expect(mod.apply(root, { kind: "card-note", id: "T7", text: "x".repeat(4001) })).toMatch(/the most is 4,000/);
    expect(mod.apply(root, { kind: "card-note", id: "../x", text: "hi" })).toMatch(/isn't a card on the board/);
    expect(mod.apply(root, { kind: "card-wake", id: "T7" })).toMatch(/T7 has no builder to wake/);
    expect(mod.apply(root, { kind: "card-stop", id: "T7", words: "stop" })).toMatch(/nothing to stop on T7: no one is building it/);
    expect(mod.apply(root, { kind: "card-stop", id: "T7" })).toBe("a stop needs your words");
    expect(thread(p, "T7")).toHaveLength(1);
  });
  it("settle: a job that ends with the designer's line unanswered leaves a failed host line and takes the stream file; else nothing", () => {
    put(streamFile(p, "T7"), { id: "T7", text: "Hel" });
    appendLine(p, "T7", { at: NOW, from: "you", text: "hi" });
    expect(settle(p, "T7", { model: "sonnet" }, NOW)).toBe(true);
    expect(thread(p, "T7").at(-1)).toEqual({ at: NOW, from: "host", text: FAILED_TEXT, model: "sonnet", failed: true });
    expect(fs.existsSync(streamFile(p, "T7"))).toBe(false);
    expect(settle(p, "T7")).toBe(false);
    expect(cardChats(p).T7.waiting).toBe(false);
  });
  it("refuses an empty message, one over 4,000 characters, a card not on the board, and a project without the asker", () => {
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "  " })).toBe("an empty message");
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "x".repeat(4001) })).toMatch(/4,001 characters; the most is 4,000/);
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "x".repeat(4000) })).toBe("");
    expect(mod.apply(root, { kind: "card-chat", id: "T99", text: "hi" })).toMatch(/T99 isn't a card on the board/);
    expect(mod.apply(root, { kind: "card-chat", id: "../x", text: "hi" })).toMatch(/isn't a card on the board/);
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "card-chat", id: "T7", text: "hi" })).toMatch(/needs the asker/);
    expect(jobs).toHaveLength(1);
  });
});

describe("the board server (step 5)", () => {
  const ROOT = path.resolve(__dirname, "..");
  let sdir: string, repo: string, child: ChildProcess | null = null, port = 0;
  const get = (url: string) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: url, headers: { host: `localhost:${port}` } }, res => {
      let t = ""; res.on("data", d => (t += d)); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    }).on("error", reject);
  });
  beforeAll(async () => {
    sdir = fs.mkdtempSync(path.join(os.tmpdir(), "t451-server-"));
    repo = sdir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "t451srv" });
    put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/taken.json", [{ id: "T7", text: "the rim", at: NOW }]);
    put(sdir + "/machine.json", { projects: [repo] });
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs"], { stdio: ["ignore", "pipe", "inherit"], env: { ...e, RINGMASTER_CONFIG: sdir + "/machine.json", RINGMASTER_HARNESS: sdir + "/h", RINGMASTER_STATE: sdir + "/state/t451srv", RINGMASTER_STATE_ROOT: sdir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: sdir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" } });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
  });
  afterAll(() => { child?.kill(); fs.rmSync(sdir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });
  it("GET /api/card-chat returns a card's thread; a bad id is refused", async () => {
    lines(repo + "/.ringmaster/card-chats/T7.jsonl", [{ at: NOW, from: "you", text: "how far?" }]);
    // T503: its history beside it, read from the card's own entry
    expect((await get("/api/card-chat?id=T7")).json).toEqual({ ok: true, id: "T7", lines: [{ at: NOW, from: "you", text: "how far?" }],
      history: [{ at: NOW, kind: "filed", text: "the rim" }, { at: NOW, kind: "taken", text: "" }] });
    expect((await get("/api/card-chat?id=T8")).json).toEqual({ ok: true, id: "T8", lines: [], history: [] });
    expect((await get("/api/card-chat?id=..%2Fx")).status).toBe(400);
  });
  it("GET /api/said-elsewhere returns what was said about an idea outside its chat (T1030); one the board hasn't got has none", async () => {
    expect((await get("/api/said-elsewhere?id=Q404")).json).toEqual({ ok: true, id: "Q404", rows: [] });
  });
  it("GET /api/find-cards finds a card and its chat by a word in them (T1031)", async () => {
    expect((await get("/api/find-cards?q=far")).json).toEqual({ ok: true, tasks: [], chats: [{ id: "T7", title: "the rim", n: 0, who: "you", before: "how ", match: "far", after: "?" }] });
    expect((await get("/api/find-cards?q=rim")).json.tasks).toEqual([{ id: "T7", title: "the rim" }]);
    expect((await get("/api/find-cards")).json).toEqual({ ok: true, tasks: [], chats: [] });
  });
  it("the state carries only each chat's brief; a streamed reply goes out as card-chat-delta; a saved line pushes a state", async () => {
    // the server reads the real clock: a "you" line at the fixed NOW reads as a dead job's once WAIT_MS has passed
    // since (waits), so the line is stamped now
    const at = new Date().toISOString();
    lines(repo + "/.ringmaster/card-chats/T7.jsonl", [{ at, from: "you", text: "how far?" }]);
    const ws = new WebSocket(`ws://localhost:${port}/api/live`);
    const got: any[] = [];
    ws.onmessage = e => got.push(JSON.parse(String(e.data)));
    const until = async (f: () => boolean) => { for (let i = 0; i < 50 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };
    await until(() => got.some(m => m.type === "state"));
    expect(got.find(m => m.type === "state").state.cardChats.T7).toEqual({ n: 1, lastAt: at, waiting: true, member: null, state: "none", onCard: false, price: null, held: 0 }); // T452: the builder
    const stream = sdir + "/state/t451srv/asker/stream";
    const tmp = stream + "/T7.json.1.tmp";
    put(tmp, { id: "T7", text: "Step 3 of", at: NOW });
    fs.renameSync(tmp, stream + "/T7.json");
    await until(() => got.some(m => m.type === "card-chat-delta" && m.id === "T7" && m.text === "Step 3 of"));
    const n = got.length;
    fs.appendFileSync(repo + "/.ringmaster/card-chats/T7.jsonl", JSON.stringify({ at: "2026-12-05T15:01:00.000Z", from: "host", text: "Step 3 of 5." }) + "\n");
    await until(() => got.slice(n).some(m => m.type === "state" && m.state.cardChats.T7?.waiting === false));
    ws.close();
  });
});

// T506: a card made from a + conversation keeps it: found by the card's own `question`, else questions.json's reverse
// link, and shown in its history right after the filed words
describe("the card's conversation (T506)", () => {
  const ask = [
    { id: "Q3", at: "2026-12-01T10:00:00.000Z", text: "what should we measure?", brainstorm: true, conclusion: { text: "status questions first", at: "2026-12-01T10:30:00.000Z" } },
    { id: "Q4", at: "2026-12-01T10:05:00.000Z", text: "and alarms?", followUp: "Q3" },
    { id: "Q5", at: "2026-12-01T10:06:00.000Z", text: "Make an idea from Q3", makeIdea: "Q3", idea: "T40" },
    { id: "Q6", at: "2026-12-01T11:00:00.000Z", text: "another thread", tasks: ["T41"] },
    { id: "Q7", at: "2026-12-01T11:05:00.000Z", text: "picked", followUp: "Q6", ideas: ["T42"] },
  ];
  const answers = {
    Q3: { at: "2026-12-01T10:01:00.000Z", text: "Five numbers. " + "Refusals by rule, send-back causes. ".repeat(8) },
    Q4: { at: "2026-12-01T10:07:00.000Z", text: "Their outcomes." },
    Q5: { at: "2026-12-01T10:08:00.000Z", text: "the idea's words" },
  };
  beforeEach(() => { put(data("questions.json"), ask); put(data("question-answers.json"), answers); });

  it("conversationOf: the card's own question first, on To do, Queued or taken", () => {
    put(data("todo.json"), [{ id: "T1", text: "a", at: "t", question: "Q6" }]);
    put(data("taken.json"), [{ id: "T2", text: "b", at: "t", question: "Q3" }]);
    expect(conversationOf(p, "T1")).toBe("Q6");
    expect(conversationOf(p, "T2")).toBe("Q3");
  });
  it("conversationOf: else the reverse link, by a Make turn's idea, a root's tasks, a response's ideas, or an old id", () => {
    put(data("taken.json"), [{ id: "T40", text: "a", at: "t" }, { id: "T50", text: "c", at: "t", was: "T41" }]);
    expect(conversationOf(p, "T40")).toBe("Q3");
    expect(conversationOf(p, "T41")).toBe("Q6");
    expect(conversationOf(p, "T42")).toBe("Q6");
    expect(conversationOf(p, "T50")).toBe("Q6");
  });
  it("conversationOf: a card with none has null", () => {
    put(data("taken.json"), [{ id: "T9", text: "a", at: "t" }]);
    expect(conversationOf(p, "T9")).toBeNull();
    put(data("questions.json"), []);
    expect(conversationOf(p, "T40")).toBeNull();
  });
  it("conversationLines: the question, its answer, each response and its answer, the conclusion last; Make turns left out", () => {
    const c = conversationLines(p, "Q3");
    expect(c.map(e => [e.kind, e.who, e.text.slice(0, 15)])).toEqual([
      ["talk", "you", "what should we "], ["talk", "pm", "Five numbers. R"], ["talk", "you", "and alarms?"], ["talk", "pm", "Their outcomes."], ["talk", "conclusion", "status question"],
    ]);
    expect(c[1].text.length).toBeLessThanOrEqual(160);
    expect(c[1].full).toBe(answers.Q3.text.trim());
    expect(c.every(e => e.id === "Q3")).toBe(true);
    expect(conversationLines(p, "Q99")).toEqual([]);
    // a response's id is not a conversation
    expect(conversationLines(p, "Q4")).toEqual([]);
  });
  it("cardHistory: the conversation right after the filed words, before the take, whatever its times", () => {
    put(data("taken.json"), [{ id: "T40", text: "record status questions", at: "2026-11-30T09:00:00.000Z", category: "feature" }]);
    lines(data("inbox/eng1.jsonl"), [{ at: "2026-12-02T09:01:00.000Z", kind: "progress", text: "T40 started", branch: "t40-x" }]);
    const h = cardHistory(p, "T40");
    expect(h.map(e => e.kind)).toEqual(["filed", "talk", "talk", "talk", "talk", "talk", "taken", "started"]);
    expect(h.filter(e => e.kind === "talk").map(e => e.who)).toEqual(["you", "pm", "you", "pm", "conclusion"]);
  });
  it("cardHistory: a card with no conversation has no talk", () => {
    put(data("taken.json"), [{ id: "T9", text: "a", at: "2026-12-01T09:00:00.000Z" }]);
    expect(cardHistory(p, "T9").some(e => e.kind === "talk")).toBe(false);
  });
});
