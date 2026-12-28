// T339: the asker, a read-only Claude of its own, answers the board's questions (core/asker.mjs): one session per thread,
// resumed on a Respond, Opus for a brainstorm, a failure tried once more, one ask of the PM; the tool guard refuses it
// any write (core/tool-guard.mjs askerDenies). Claude is stubbed throughout: a fake binary that records its arguments.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { answer, IDEA_ASK, KIND_ASK, NO_TASK, askerOn, askOf, ASK_WAIT_MS, CALL_MS, JOB_MS, LOCK_STALE_MS, RERING_MS, callClaude, claudeArgs, gitContext, studiesContext, openAsks, PROMPT_FILE, replyAsk, SETTINGS, sessionsFile, asksFile, threadSession, harnessDir, askerEnv, taskOf, tasksFile, pendingTasks } from "../core/asker.mjs";
import { askerDenies } from "../core/tool-guard.mjs";

let dir: string;
let p: Record<string, any>;
const NOW = new Date().toISOString();
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t339-"));
  p = { project: dir, data: path.join(dir, ".ringmaster"), name: "t339-test", config: {}, questionAnswers: path.join(dir, ".ringmaster", "question-answers.json") };
  fs.mkdirSync(p.data, { recursive: true });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

/** A stubbed call: replies in turn (a string is a good reply, null a failure), recording each call's arguments. */
function stub(...replies: (string | null)[]) {
  const calls: any[] = [];
  let n = 0;
  const call = async (a: any) => {
    calls.push(a);
    const t = replies[Math.min(n++, replies.length - 1)];
    return t === null ? { ok: false, text: "", error: "boom" } : { ok: true, text: t, session: a.resume ?? a.session };
  };
  let ids = 0;
  return { calls, deps: { call, sleep: async () => {}, uuid: () => `s${++ids}`, now: () => NOW } };
}

describe("the asker's answer", () => {
  it("answers a question in a new session on Sonnet, saved with that session; no PM turn", async () => {
    const s = stub("Because.");
    expect(await answer(p, { id: "Q1", thread: "Q1", text: "Q1, the designer asks: why?" }, s.deps)).toBe("Because.");
    expect(s.calls).toEqual([{ session: "s1", model: "sonnet", prompt: "Q1, the designer asks: why?" + KIND_ASK }]);
    expect(read(p.questionAnswers)).toEqual({ Q1: { at: NOW, text: "Because.", session: "s1" } });
    expect(threadSession(p, "Q1")).toEqual({ session: "s1", model: "sonnet", at: NOW });
  });
  it("a Respond resumes the thread's session, sent only the response", async () => {
    await answer(p, { id: "Q1", thread: "Q1", text: "why?" }, stub("Because.").deps);
    const s = stub("Then this.");
    await answer(p, { id: "Q2", thread: "Q1", text: "The designer responds on Q1: and then?", full: "the whole thread" }, s.deps);
    expect(s.calls).toEqual([{ resume: "s1", model: "sonnet", prompt: "The designer responds on Q1: and then?" + KIND_ASK }]);
    expect(read(p.questionAnswers).Q2).toMatchObject({ text: "Then this.", session: "s1" });
  });
  it("T535: a session kept before the job's `since` (a picked-up idea's old chat, put back by a turn still running at the pick-up) isn't resumed: a fresh one, sent `full`", async () => {
    await answer(p, { id: "Q1", thread: "Q1", text: "let's think", brainstorm: true }, stub("Old chat.").deps);
    const later = new Date(Date.parse(NOW) + 1000).toISOString();
    const s = stub("From the seed.");
    await answer(p, { id: "Q2", thread: "Q1", text: "and then?", full: "the seed", since: later, brainstorm: true }, { ...s.deps, uuid: () => "s9", now: () => later });
    expect(s.calls).toEqual([{ session: "s9", model: "opus", prompt: "the seed" + KIND_ASK }]);
    expect(threadSession(p, "Q1")).toMatchObject({ session: "s9", at: later });
    // a turn that began before the pick-up with no session, answered after it: its session is kept as of when the turn
    // began, so the next turn doesn't resume it either
    const [t0, t1, t2] = [0, 1000, 2000].map(ms => new Date(Date.parse(later) + 60_000 + ms).toISOString());
    fs.rmSync(sessionsFile(p));
    const times = [t0, t2];
    await answer(p, { id: "Q4", thread: "Q1", text: "Summarize", full: "the old chat", brainstorm: true }, { ...stub("A doc.").deps, uuid: () => "late", now: () => times.shift() ?? t2 });
    expect(threadSession(p, "Q1")).toMatchObject({ session: "late", at: t0 });
    const u = stub("Fresh again.");
    await answer(p, { id: "Q5", thread: "Q1", text: "hello", full: "the seed", since: t1, brainstorm: true }, { ...u.deps, uuid: () => "s9", now: () => t2 });
    expect(u.calls).toEqual([{ session: "s9", model: "opus", prompt: "the seed" + KIND_ASK }]);
    // a turn asked before the pick-up that only started after it (T549: it waited its thread's turn): its session is
    // kept as of when it was asked (`queued`), so the seeded turn after it doesn't resume the old chat either
    fs.rmSync(sessionsFile(p));
    await answer(p, { id: "Q6", thread: "Q1", text: "one more", full: "the old chat", queued: t0, brainstorm: true }, { ...stub("Old chat again.").deps, uuid: () => "waited", now: () => t2 });
    expect(threadSession(p, "Q1")).toMatchObject({ session: "waited", at: t0 });
    const w = stub("From the seed.");
    await answer(p, { id: "Q7", thread: "Q1", text: "hello", full: "the seed", since: t1, queued: t2, brainstorm: true }, { ...w.deps, uuid: () => "s9", now: () => t2 });
    expect(w.calls).toEqual([{ session: "s9", model: "opus", prompt: "the seed" + KIND_ASK }]);
    expect(threadSession(p, "Q1")).toMatchObject({ session: "s9", at: t2 });
    // the session begun after the pick-up is the idea's own: resumed, sent the turn alone
    const t = stub("Go on.");
    await answer(p, { id: "Q3", thread: "Q1", text: "more", full: "the seed again", since: NOW, brainstorm: true }, t.deps);
    expect(t.calls).toEqual([{ resume: "s9", model: "opus", prompt: "more" + KIND_ASK }]);
  });
  it("a thread with no session (answered by the PM before the asker) starts one, sent the whole thread", async () => {
    const s = stub("ok");
    await answer(p, { id: "Q2", thread: "Q1", text: "and then?", full: "the whole thread" }, s.deps);
    expect(s.calls[0]).toEqual({ session: "s1", model: "sonnet", prompt: "the whole thread" + KIND_ASK });
  });
  it("a brainstorm runs on Opus, and its Responds stay on Opus", async () => {
    const s = stub("Ideas.", "More.");
    await answer(p, { id: "Q1", thread: "Q1", text: "let's think", brainstorm: true }, s.deps);
    await answer(p, { id: "Q2", thread: "Q1", text: "go on" }, s.deps);
    expect(s.calls.map(c => c.model)).toEqual(["opus", "opus"]);
  });
  it("its images are named after the question", async () => {
    const s = stub("A rim.");
    await answer(p, { id: "Q1", thread: "Q1", text: "this?", images: ["/d/a.png", "/d/b.png"] }, s.deps);
    expect(s.calls[0].prompt).toBe("this?\n\nImages: /d/a.png, /d/b.png" + KIND_ASK);
  });
  it("a long paste kept as a file (T654) is named on a line of its own, to read whole", async () => {
    const s = stub("Read it.");
    await answer(p, { id: "Q1", thread: "Q1", text: "this report", images: ["/d/a.png", "/d/attachments/r-1.txt"] }, s.deps);
    expect(s.calls[0].prompt).toBe("this report\n\nImages: /d/a.png\n\nPasted text (the designer's words, read it whole): /d/attachments/r-1.txt" + KIND_ASK);
  });
  it("a failed or empty answer is tried once more; two failures leave it waiting", async () => {
    const s = stub(null, "Second time.");
    expect(await answer(p, { id: "Q1", thread: "Q1", text: "why?" }, s.deps)).toBe("Second time.");
    expect(s.calls).toHaveLength(2);
    const f = stub(null, null);
    expect(await answer(p, { id: "Q3", thread: "Q3", text: "why?" }, f.deps)).toBe("");
    expect(f.calls).toHaveLength(2);
    expect(read(p.questionAnswers).Q3).toBeUndefined();
  });
});

describe("asking the PM (step 4)", () => {
  it("an ask goes to asker-asks.jsonl; the PM's reply resumes the thread; one round", async () => {
    const s = stub("Ask the PM: is eng2's branch merged yet?", "Not yet: it lands today.");
    let replied = false;
    const sleep = async () => { if (!replied) { replied = true; expect(replyAsk(p, "No, after the review.")).toBe(""); } };
    expect(await answer(p, { id: "Q1", thread: "Q1", text: "when does it land?" }, { ...s.deps, sleep })).toBe("Not yet: it lands today.");
    const lines = fs.readFileSync(asksFile(p), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines.map(l => [l.kind, l.id, l.text])).toEqual([["ask", "Q1", "is eng2's branch merged yet?"], ["reply", "Q1", "No, after the review."]]);
    expect(s.calls[1]).toMatchObject({ resume: "s1" });
    expect(s.calls[1].prompt).toMatch(/The PM answers your question \("is eng2's branch merged yet\?"\): No, after the review\.[\s\S]*Don't ask the PM again/);
    expect(openAsks(p)).toEqual([]);
  });
  it("no reply in time: it answers with what it has; a second ask that persists is said plainly, not asked", async () => {
    const s = stub("Ask the PM: which one?", "Ask the PM: really?");
    let waited = 0;
    const text = await answer(p, { id: "Q1", thread: "Q1", text: "q" }, { ...s.deps, sleep: async (ms: number) => { waited += ms; } });
    expect(waited).toBeGreaterThanOrEqual(ASK_WAIT_MS);
    expect(s.calls[1].prompt).toMatch(/didn't answer/);
    expect(text).toBe("I couldn't check this with the PM: really?");
  });
  it("T442: one ask per question: the PM's reply comes back; a second ask is refused (never filed) and it answers with what it has", async () => {
    const s = stub("Ask the PM: why did you hold T12?", "Ask the PM: and T13?", "T12 waits on T9; I couldn't check T13.");
    let replied = false;
    const sleep = async () => { if (!replied) { replied = true; replyAsk(p, "It waits on T9."); } };
    const text = await answer(p, { id: "Q1", thread: "Q1", text: "why is T12 held?" }, { ...s.deps, sleep });
    expect(text).toBe("T12 waits on T9; I couldn't check T13.");
    expect(s.calls[1].prompt).toMatch(/The PM answers your question \("why did you hold T12\?"\): It waits on T9\./);
    expect(s.calls[2]).toMatchObject({ resume: "s1" });
    expect(s.calls[2].prompt).toMatch(/one ask of the PM; "and T13\?" can't be asked\. Answer the designer now with what you have/);
    // only the first ask reached the PM
    expect(fs.readFileSync(asksFile(p), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(l => l.kind === "ask").map(l => l.text)).toEqual(["why did you hold T12?"]);
    expect(read(p.questionAnswers).Q1.text).toBe("T12 waits on T9; I couldn't check T13.");
  });
  it("replyAsk names the open ask, or refuses when it can't tell which", () => {
    expect(replyAsk(p, "x")).toBe("the asker has nothing open");
    const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
    fs.writeFileSync(asksFile(p), [{ at: ago(60), kind: "ask", id: "Q1", text: "a" }, { at: ago(59), kind: "ask", id: "Q2", text: "b" }].map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(replyAsk(p, "x")).toMatch(/2 open asks \(Q1, Q2\)/);
    expect(replyAsk(p, "x", "Q9")).toMatch(/no open ask on Q9/);
    expect(replyAsk(p, "x", "Q2")).toBe("");
    expect(openAsks(p).map((a: any) => a.id)).toEqual(["Q1"]);
  });
  it("askOf reads the ask line only", () => {
    expect(askOf("Ask the PM: is it merged?")).toBe("is it merged?");
    expect(askOf("**Ask the PM:** is it merged?")).toBe("is it merged?");
    expect(askOf("It's merged. I didn't need to ask the PM.")).toBe("");
  });
  it("an ask is the whole reply, not a line of a longer answer (review 1)", () => {
    expect(askOf("  Ask the PM: is it merged?\n")).toBe("is it merged?");
    expect(askOf("It lands today.\n\nAsk the PM: is it merged?")).toBe("");
    expect(askOf("Ask the PM: is it merged?\nAlso, the board shows T5.")).toBe("");
  });
  it("an ask past ASK_WAIT_MS is closed: the asker answered without it (review 1)", () => {
    const now = Date.now();
    fs.writeFileSync(asksFile(p), [{ at: new Date(now - ASK_WAIT_MS - 1000).toISOString(), kind: "ask", id: "Q1", text: "old" },
      { at: new Date(now - 1000).toISOString(), kind: "ask", id: "Q2", text: "new" }].map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(openAsks(p, now).map((a: any) => a.id)).toEqual(["Q2"]);
    expect(replyAsk(p, "x")).toBe("");
    expect(openAsks(p)).toEqual([]);
  });
  it("the job keeps its thread's lock fresh: before every call and every poll (review 1)", async () => {
    const s = stub("Ask the PM: which one?", "This one.");
    let touched = 0, polls = 0;
    await answer(p, { id: "Q1", thread: "Q1", text: "q" }, { ...s.deps, touch: () => { touched++; }, sleep: async () => { polls++; } });
    expect(touched).toBe(2 + polls);
  });
  it("a live lock is never stale: the longest gap between touches is under the limit, and a waiter outwaits the longest job", () => {
    expect(LOCK_STALE_MS).toBeGreaterThan(CALL_MS + RERING_MS);
    expect(JOB_MS).toBeGreaterThanOrEqual(6 * CALL_MS + 3 * RERING_MS + ASK_WAIT_MS);
  });
});

describe("the claude call", () => {
  it("is headless, read-only and resumable: settings, system prompt, model, tools, session", () => {
    expect(claudeArgs({ session: "u1", model: "sonnet", prompt: "why?" })).toEqual(["-p", "--session-id", "u1", "--model", "sonnet", "--settings", SETTINGS, "--append-system-prompt-file", PROMPT_FILE, "--tools", "Read,Grep,Glob", "--strict-mcp-config", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--", "why?"]);
    expect(claudeArgs({ resume: "u1", model: "opus", prompt: "and?" }).slice(0, 5)).toEqual(["-p", "--resume", "u1", "--model", "opus"]);
    expect(fs.existsSync(SETTINGS) && fs.existsSync(PROMPT_FILE)).toBe(true);
    const settings = read(SETTINGS);
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(["Bash", "Edit", "Write", "Read(~/.ssh/**)", "Read(~/.config/**)", "Read(/proc/**)", "Read(**/.env)"]));
    expect(settings.permissions.allow ?? []).not.toContain("Bash");
    expect(JSON.stringify(settings.hooks.PreToolUse)).toMatch(/tool-guard\.mjs/);
  });
  it("runs the claude binary in the asker's own folder (not the project's, where the PM's sessions are), the project added, as the asker, never as the PM, and reads its reply", async () => {
    const bin = path.join(dir, "claude"), log = path.join(dir, "args.json");
    fs.writeFileSync(bin, `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), asker: process.env.RINGMASTER_ASKER, pm: process.env.RINGMASTER_PM ?? null, env: Object.keys(process.env), roots: process.env.RINGMASTER_ASKER_ROOTS }));\nconsole.log(JSON.stringify({ type: "result", result: " Because. ", session_id: "u1", is_error: false }));\n`, { mode: 0o755 });
    const previews = path.join(dir, "previews");
    const r = await callClaude(p, { session: "u1", model: "sonnet", prompt: "why?" }, { env: { ...process.env, RINGMASTER_PM: "1", GH_TOKEN: "gho_x", GITHUB_TOKEN: "x", AWS_SECRET_ACCESS_KEY: "x", ANTHROPIC_API_KEY: "sk" }, bin, previews, harness: "" });
    expect(r).toEqual({ ok: true, text: "Because.", session: "u1", error: "" });
    const seen = read(log);
    expect(seen).toMatchObject({ cwd: fs.realpathSync(path.join(dir, "state/t339-test/asker/work")), asker: "1", pm: null });
    expect(seen.args.slice(seen.args.indexOf("--add-dir"), seen.args.indexOf("--add-dir") + 2)).toEqual(["--add-dir", dir]);
    expect(seen.args.at(-1)).toBe(`The project is at ${dir}; its data folder is ${p.data}. Read them there, giving Read, Grep and Glob a full path. The studies' pages are in ${previews}, each as <name>/index.html.\n\nwhy?`);
    expect(seen.args.join(" ")).toContain(`--add-dir ${previews}`);
    // only what claude needs to run and sign in: no token of the PM's (review 2)
    for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "RINGMASTER_PM"]) expect(seen.env, k).not.toContain(k);
    for (const k of ["PATH", "HOME", "ANTHROPIC_API_KEY", "RINGMASTER_ASKER", "RINGMASTER_PROJECT"]) expect(seen.env, k).toContain(k);
    expect(seen.roots).toBe(`${dir}\n${p.data}\n${previews}`);
    // a resumed thread knows where it is already
    await callClaude(p, { resume: "u1", model: "sonnet", prompt: "and?" }, { bin, previews, harness: "" });
    expect(read(log).args.at(-1)).toBe("and?");
    fs.writeFileSync(bin, `#!/bin/sh\necho '{"type":"result","result":"overloaded","is_error":true}'\n`, { mode: 0o755 });
    expect(await callClaude(p, { session: "u2", model: "sonnet", prompt: "x" }, { bin })).toMatchObject({ ok: false, error: "overloaded" });
  });
  it("T442: Ringmaster's own code: the installed harness's real path is added (--add-dir and the guard's roots) and named on every turn", async () => {
    // the installed layout: <harness>/current a link to a release
    // outside the project (dir), so the project's root doesn't let its reads through
    const inst = fs.mkdtempSync(path.join(os.tmpdir(), "t442-inst-")), rel = path.join(inst, "releases", "abc");
    onTestFinished(() => fs.rmSync(inst, { recursive: true, force: true }));
    fs.mkdirSync(path.join(rel, "core"), { recursive: true });
    fs.writeFileSync(path.join(rel, "core", "permission.mjs"), "x");
    fs.writeFileSync(path.join(rel, ".env"), "K=1");
    fs.symlinkSync(rel, path.join(inst, "current"));
    const real = fs.realpathSync(rel);
    expect(harnessDir({ RINGMASTER_HARNESS: inst })).toBe(real);
    // unset: ~/.local/share/ringmaster/current
    const home = path.join(dir, "home");
    fs.mkdirSync(path.join(home, ".local", "share"), { recursive: true });
    fs.symlinkSync(inst, path.join(home, ".local", "share", "ringmaster"));
    expect(harnessDir({}, home)).toBe(real);
    expect(harnessDir({ RINGMASTER_HARNESS: path.join(dir, "nowhere") })).toBe("");
    expect(askerDenies("Read", { file_path: path.join(real, "core", "permission.mjs") }, { env: askerEnv(p, { RINGMASTER_HARNESS: path.join(dir, "nowhere") }, "") })).not.toBeNull();
    const bin = path.join(dir, "claude"), log = path.join(dir, "args.json");
    fs.writeFileSync(bin, `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), roots: process.env.RINGMASTER_ASKER_ROOTS }));\nconsole.log(JSON.stringify({ type: "result", result: "ok", session_id: "u1", is_error: false }));\n`, { mode: 0o755 });
    const previews = path.join(dir, "previews");
    await callClaude(p, { session: "u1", model: "sonnet", prompt: "why?" }, { env: { ...process.env, RINGMASTER_HARNESS: inst }, bin, previews });
    const seen = read(log);
    expect(seen.args.join(" ")).toContain(`--add-dir ${real}`);
    expect(seen.roots.split("\n")).toContain(real);
    expect(seen.args.at(-1)).toContain(`Ringmaster's own code (the harness this board runs on: core/, bin/, playbook/) is at ${real}.`);
    // a resumed turn is told again (a sync moves it); the bare Ask the PM round isn't
    expect(claudeArgs({ resume: "u1", model: "sonnet", prompt: "and?", harness: real }).at(-1)).toBe(`Ringmaster's own code (the harness this board runs on: core/, bin/, playbook/) is at ${real}.\n\nand?`);
    expect(claudeArgs({ resume: "u1", model: "sonnet", prompt: "and?", harness: real, bare: true }).at(-1)).toBe("and?");
    // the guard reads its code and still refuses its secrets
    const env = askerEnv(p, { RINGMASTER_HARNESS: inst }, previews);
    expect(askerDenies("Read", { file_path: path.join(inst, "current", "core", "permission.mjs") }, { env })).toBeNull();
    expect(askerDenies("Grep", { pattern: "prompt", path: real, glob: "**/*.mjs" }, { env })).toBeNull();
    expect(askerDenies("Read", { file_path: path.join(real, ".env") }, { env })).not.toBeNull();
    expect(askerDenies("Read", { file_path: path.join(inst, "releases") }, { env })).not.toBeNull();
  });
  it("is on unless the project says asker: false (or RINGMASTER_ASKER=off)", () => {
    expect(askerOn({ config: {} }, {})).toBe(true);
    expect(askerOn({ config: { asker: false } }, {})).toBe(false);
    expect(askerOn({ config: {} }, { RINGMASTER_ASKER: "off" })).toBe(false);
  });
  it("keeps its sessions in the data folder", () => expect(sessionsFile(p)).toBe(path.join(p.data, "asker-sessions.json")));
});

describe("the git history in the prompt (review 2: the asker has no shell)", () => {
  it("the default branch's last 30 commits and the branches, newest first; nothing outside a repo", () => {
    const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    expect(gitContext(dir)).toBe("");
    g("init", "-q", "-b", "main");
    for (let i = 1; i <= 32; i++) g("commit", "-q", "--allow-empty", "-m", `c${i}`);
    g("branch", "feature/t5-x");
    const text = gitContext(dir);
    expect(text).toMatch(/The last 30 commits on main:\n\w+ c32\n/);
    expect(text).toContain(" c3\n");
    expect(text).not.toMatch(/ c2\n/);
    expect(text).toMatch(/Branches, newest first:\n(feature\/t5-x|main) \(.*\): c32/);
    expect(claudeArgs({ resume: "u1", model: "sonnet", prompt: "and?", git: text }).at(-1)).toBe(`${text}\n\nand?`);
  });
});

// T399: the asker's prompt carries the studies index, and it may read a study's page (the guard still refuses writes).
describe("the studies in the prompt (T399)", () => {
  const page = (root: string, name: string, html: string, at: string, extra: Record<string, string> = {}) => {
    for (const [f, v] of Object.entries({ "index.html": html, ...extra })) { fs.mkdirSync(path.dirname(path.join(root, name, f)), { recursive: true }); fs.writeFileSync(path.join(root, name, f), v); }
    fs.utimesSync(path.join(root, name, "index.html"), new Date(at), new Date(at));
  };
  it("one line per study, newest first: title, project, date, its page on disk; the project's study look titles it; nothing with none", async () => {
    const previews = path.join(dir, "previews");
    expect(studiesContext(p, { dir: previews })).toBe("");
    page(previews, "t1-compare", "<title>Three directions</title>", "2026-11-10T10:00:00Z");
    page(previews, "t2-plan", "<title>Plan</title>", "2026-11-12T10:00:00Z");
    page(previews, "board-build", "<title>Board</title>", "2026-11-13T10:00:00Z", { "manifest.webmanifest": "{}" });
    const { recordPublish, previewUrl } = await import("../core/previews.mjs");
    recordPublish("t1-compare", { project: "sample-game", card: "T1", at: "2026-11-11T10:00:00.000Z", dir: previews });
    p.queue = path.join(p.data, "decisions.json");
    fs.writeFileSync(p.queue, JSON.stringify({ look: [{ id: "L9", title: "The plan, laid out", study: true, link: previewUrl("t2-plan") }] }));
    expect(studiesContext(p, { dir: previews })).toBe("Studies, read just now (the pages published with `ringmaster previews publish`, every project's, newest first: title (and what it found, when noted) · project · date · the page on disk; read a page when the question touches it):\n"
      + `- The plan, laid out · project not recorded · 2026-11-12 · ${previews}/t2-plan/index.html\n`
      + `- Three directions · sample-game T1 · 2026-11-11 · ${previews}/t1-compare/index.html`);
    expect(claudeArgs({ resume: "u1", model: "sonnet", prompt: "and?", git: "G", studies: "S" }).at(-1)).toBe("G\n\nS\n\nand?");
  });
  it("the guard lets it read a study's page, and still refuses writes there and reads beside the folder", () => {
    const proj = path.join(dir, "proj"), previews = path.join(dir, "previews");
    page(previews, "t1-compare", "<title>T</title>", "2026-11-10T10:00:00Z");
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(dir, "beside.txt"), "x");
    const env = { RINGMASTER_ASKER_ROOTS: `${proj}\n${p.data}\n${previews}` };
    const denied = (tool: string, input: Record<string, unknown>) => askerDenies(tool, input, { env }) !== null;
    expect(denied("Read", { file_path: path.join(previews, "t1-compare/index.html") })).toBe(false);
    expect(denied("Grep", { pattern: "x", path: previews, glob: "**/*.html" })).toBe(false);
    for (const tool of ["Write", "Edit", "Bash"]) expect(denied(tool, { file_path: path.join(previews, "t1-compare/index.html"), command: `rm -r ${previews}` }), tool).toBe(true);
    expect(denied("Read", { file_path: path.join(dir, "beside.txt") })).toBe(true);
    expect(denied("Read", { file_path: `${previews}/../beside.txt` })).toBe(true);
    // without the folder in its roots (an asker before T399), the page is refused
    expect(askerDenies("Read", { file_path: path.join(previews, "t1-compare/index.html") }, { env: { RINGMASTER_ASKER_ROOTS: `${proj}\n${p.data}` } })).not.toBeNull();
  });
});

describe("the guard: the asker reads the project and its data folder, nothing else (review 2)", () => {
  let proj: string, data: string, out: string, env: Record<string, string>;
  beforeEach(() => {
    proj = path.join(dir, "proj"); data = path.join(dir, "private"); out = path.join(dir, "home");
    for (const d of [path.join(proj, "core"), data, path.join(out, ".ssh")]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(proj, "core/x.mjs"), "x"); fs.writeFileSync(path.join(out, ".ssh/id_ed25519"), "k");
    fs.symlinkSync(path.join(out, ".ssh"), path.join(proj, "keys"));
    fs.symlinkSync(path.join(out, ".ssh/id_ed25519"), path.join(proj, "core/notes.md"));
    env = { RINGMASTER_ASKER_ROOTS: `${proj}\n${data}` };
  });
  const denied = (tool: string, input: Record<string, unknown>) => askerDenies(tool, input, { env, cwd: path.join(dir, "work") }) !== null;
  it("Bash is refused outright, quoted flags and all; so is every other tool but Read, Grep and Glob", () => {
    for (const command of ["git log --oneline -5", "cat README.md", "ls", "rg '--pre=bash' x", "git grep \"-Orm\" x", "echo $GH_TOKEN"]) expect(denied("Bash", { command }), command).toBe(true);
    for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit", "Agent", "SendMessage", "WebFetch", "mcp__x__read"]) expect(denied(tool, {}), tool).toBe(true);
  });
  it("Read, Grep and Glob go through under the two folders", () => {
    expect(denied("Read", { file_path: path.join(proj, "core/x.mjs") })).toBe(false);
    expect(denied("Read", { file_path: path.join(data, "next.json") })).toBe(false);
    expect(denied("Grep", { pattern: "asker", path: proj })).toBe(false);
    expect(denied("Grep", { pattern: "asker", path: path.join(proj, "core"), glob: "*.mjs" })).toBe(false);
    expect(denied("Glob", { pattern: "**/*.mjs", path: proj })).toBe(false);
    expect(denied("Glob", { pattern: `${proj}/core/*.mjs` })).toBe(false);
  });
  it("outside them is refused: home, ~/.config, /proc, ../ escapes, a symlink out, a relative path, no path at all", () => {
    for (const file_path of [path.join(out, ".ssh/id_ed25519"), "~/.config/gh/hosts.yml", "/proc/self/environ", "/etc/passwd", `${proj}/../home/.ssh/id_ed25519`,
      path.join(proj, "keys/id_ed25519"), path.join(proj, "core/notes.md"), "core/x.mjs"])
      expect(denied("Read", { file_path }), file_path).toBe(true);
    for (const p of [os.homedir(), path.join(os.homedir(), ".config"), path.join(os.homedir(), ".claude"), "/", path.join(proj, "keys"), `${proj}/..`])
      expect(denied("Grep", { pattern: "token", path: p }), p).toBe(true);
    expect(denied("Grep", { pattern: "token" })).toBe(true);
    expect(denied("Grep", { pattern: "token", path: proj, glob: "../**" })).toBe(true);
    expect(denied("Glob", { pattern: "**/*" })).toBe(true);
    expect(denied("Glob", { pattern: `${os.homedir()}/.ss?/id_*` })).toBe(true);
    expect(denied("Glob", { pattern: `${os.homedir()}/.claude/.cred*` })).toBe(true);
    expect(denied("Glob", { pattern: "../../**/*", path: proj })).toBe(true);
    expect(denied("Glob", { pattern: "*", path: path.join(proj, "keys") })).toBe(true);
    // no folders set: nothing is readable
    expect(askerDenies("Read", { file_path: path.join(proj, "core/x.mjs") }, { env: {} })).not.toBeNull();
  });
  it("a Grep glob only from the extension allow-list; .. nowhere in a pattern or glob (review 3)", () => {
    for (const glob of ["*.md", "**/*.ts", "core/**/*.mjs", "*.{ts,tsx}", "board/src/*.tsx"]) expect(denied("Grep", { pattern: "x", path: proj, glob }), glob).toBe(false);
    expect(denied("Grep", { pattern: "x", path: proj, type: "json" })).toBe(false);
    for (const glob of [".env*", "*.json", "**/*.yml", "*", "**/*", ".*", "**/.env", "*.{ts,env}", "credentials.json", "service-account*.json", "*.pem", "*.md,!x"])
      expect(denied("Grep", { pattern: ".", path: proj, glob, output_mode: "content" }), glob).toBe(true);
    for (const pattern of ["{..,.}/{..,.}/.ssh/*", "a/../../x", "..*"]) expect(denied("Glob", { pattern, path: proj }), pattern).toBe(true);
    expect(denied("Grep", { pattern: "x", path: proj, glob: "{..,.}/*.md" })).toBe(true);
  });
  it("another project's folder is refused, the review's exact call included", () => {
    const other = path.join(dir, "other");
    fs.mkdirSync(other); fs.writeFileSync(path.join(other, ".env"), "K=1");
    expect(denied("Grep", { pattern: ".", path: other, glob: ".env*", output_mode: "content" })).toBe(true);
    expect(denied("Grep", { pattern: ".", path: other })).toBe(true);
  });
  it("the settings allow nothing by themselves: a failed hook lets no read through (review 3)", () => {
    const perms = read(SETTINGS).permissions;
    expect(perms.allow ?? []).toEqual([]);
    expect(perms.deny).toEqual(expect.arrayContaining(["Read(**/.envrc)", "Read(**/.dev.vars*)", "Read(**/*.keystore)", "Read(**/credentials.json)", "Read(**/service-account*.json)"]));
  });
  it("the hook fails closed: a guard that can't run (moved, node gone) exits 2, which blocks the tool (review 3)", () => {
    const command: string = read(SETTINGS).hooks.PreToolUse[0].hooks[0].command;
    expect(command).toMatch(/ \|\| exit 2$/);
    const r = spawnSync("sh", ["-c", command], { input: "{}", env: { PATH: process.env.PATH!, HOME: dir, RINGMASTER_HARNESS: path.join(dir, "nowhere") } });
    expect(r.status).toBe(2);
  });
  it("secrets inside the two folders are refused too", () => {
    for (const f of [".env", ".env.local", "certs/server.pem", "deploy.key", ".npmrc", "id_rsa", ".envrc", ".dev.vars", "release.keystore", "credentials.json", "config/service-account-prod.json"]) expect(denied("Read", { file_path: path.join(proj, f) }), f).toBe(true);
    expect(denied("Read", { file_path: path.join(proj, "core/environment.mjs") })).toBe(false);
  });
  it("the hook denies it only in the asker's session", () => {
    const run = (env: Record<string, string>) => execFileSync("node", [path.resolve(__dirname, "../core/tool-guard.mjs")], {
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: path.join(dir, "x") }, cwd: dir }),
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, RINGMASTER_PROJECT: dir, RINGMASTER_STATE: path.join(dir, "state"), ...env }, encoding: "utf8" });
    expect(JSON.parse(run({ RINGMASTER_ASKER: "1" })).hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringMatching(/asker.*\(Write\)/) });
    expect(run({})).toBe("");
  });
});

// T442: the asker puts a task on the designer's To do list with a `Make a task:` line; the board's settle pass writes it.
describe("Make a task (T442)", () => {
  const qfile = () => path.join(p.data, "questions.json");
  beforeEach(() => { p.questions = qfile(); });
  it("taskOf takes the last line, or the only one; not one mid-reply", () => {
    expect(taskOf("Sure.\n\nMake a task: Add a Stop button to the card.")).toEqual({ text: "Sure.", task: "Add a Stop button to the card." });
    expect(taskOf("**Make a task:** Fix the rim.")).toEqual({ text: "", task: "Fix the rim." });
    expect(taskOf("Make a task: one\nThen more.")).toEqual({ text: "Make a task: one\nThen more.", task: "" });
    expect(taskOf("I'd make a task: later.")).toEqual({ text: "I'd make a task: later.", task: "" });
    const long = "Make a task: " + "x".repeat(2001);
    expect(taskOf(long)).toEqual({ text: long, task: "" });
  });
  it("a Make a task line is taken off the shown answer, said as added, and recorded with its question's thread", async () => {
    fs.writeFileSync(qfile(), JSON.stringify([{ id: "Q3", text: "can we?" }, { id: "Q4", text: "yes, do it", followUp: "Q3" }]));
    const s = stub("Done: it waits in To do until you start it.\n\nMake a task: Show the PC's load on the board.\nKind: other");
    const text = await answer(p, { id: "Q4", thread: "Q3", text: "yes, do it" }, s.deps);
    expect(text).toBe("Done: it waits in To do until you start it.\n\nAdded to your To do: Show the PC's load on the board.");
    expect(read(p.questionAnswers).Q4).toMatchObject({ text, kind: "other" });
    expect(pendingTasks(p)).toEqual([{ at: NOW, text: "Show the PC's load on the board.", thread: "Q3" }]);
  });
  it("in an idea's chat (T1030) its line makes nothing, and the answer says what does; each turn there says so first", async () => {
    fs.writeFileSync(qfile(), JSON.stringify([{ id: "Q3", text: "A rail?", brainstorm: true }, { id: "Q4", text: "yes, do it", followUp: "Q3" }]));
    const s = stub("Good.\n\nMake a task: Fold the rail.\nKind: other");
    expect(await answer(p, { id: "Q4", thread: "Q3", text: "yes, do it" }, s.deps)).toBe(`Good.\n\n${NO_TASK}`);
    expect(pendingTasks(p)).toEqual([]);
    expect(s.calls[0].prompt).toContain(IDEA_ASK);
    // T1107: Tell the PM is for a small change to what is there; a new feature goes by its guide (both places say so)
    expect(IDEA_ASK).toContain("Never offer it for a new feature, even a one-card one. A build guide is for a new feature");
    expect(fs.readFileSync(PROMPT_FILE, "utf8")).toContain("A new feature or screen is never small, even as one card");
  });
  it("a Kind line before the task line is still read", async () => {
    fs.writeFileSync(qfile(), JSON.stringify([{ id: "Q1", text: "make it" }]));
    const text = await answer(p, { id: "Q1", thread: "Q1", text: "make it" }, stub("Kind: other\nMake a task: Fix the rim.").deps);
    expect(text).toBe("Added to your To do: Fix the rim.");
    expect(read(p.questionAnswers).Q1.kind).toBe("other");
  });
  it("a Make an idea job's reply is left alone: its text is the idea, no task recorded", async () => {
    fs.writeFileSync(qfile(), JSON.stringify([{ id: "Q1", text: "q" }, { id: "Q2", text: "make an idea", makeIdea: "Q1" }]));
    const text = await answer(p, { id: "Q2", thread: "Q1", text: "make an idea" }, stub("Make a task: Fix the rim.").deps);
    expect(text).toBe("Make a task: Fix the rim.");
    expect(fs.existsSync(tasksFile(p))).toBe(false);
  });
});
