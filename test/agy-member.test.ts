// T235: a pool member on Antigravity's CLI (core/agy-member.mjs). The translation layer between agy's hooks and Claude
// Code's (each of T234's six needs), the launcher's command, its heartbeat and allowance refusals, the guard's refusal
// of writes to .agents/, and the transcript reader. agy is a stand-in (AGY_BIN) that runs the worktree's
// .agents/hooks.json as agy does and logs how it was run; every path points into a scratch folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGY_NOTE, GO_HOW, UNREPORTED_PROMPT, allowanceRefusal, command, fromClaude, parseUsage, runGuard, strongest, toClaude, toolOf, transcriptOf } from "../core/agy-member.mjs";
import { writesAgents } from "../core/tool-guard.mjs";
import { lastContext } from "../core/transcript.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, tree: string, fake: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("GIT_") && !k.startsWith("AGY") && k !== "REPORT_NAME") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", AGY_BIN: fake, FAKE_DIR: dir, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const lines = (file: string) => { try { return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const inbox = () => lines(data("inbox/eng2.jsonl"));
const say = (kind: string, text: string, more: Record<string, unknown> = {}) => fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind, text, ...more }) + "\n");
const transcript = () => dir + "/t.jsonl";
/** The transcript's newest model call at `tokens` of context, as agy writes it. */
const step = (tokens: number, type = "PLANNER_RESPONSE") => fs.appendFileSync(transcript(), JSON.stringify({ step_index: lines(transcript()).length, type, input_tokens: 1000, cache_read_tokens: tokens - 1000, output_tokens: 10 }) + "\n");

/** One agy hook, as agy runs it: the event's input on stdin, in the worktree. */
function hook(event: string, input: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const r = spawnSync("node", [CORE + "/agy-member.mjs", "hook", event], { env: env(extra), cwd: tree, encoding: "utf8", input: JSON.stringify({ hookEventName: event, conversationId: "conv-1", cwd: tree, transcriptPath: transcript(), workspacePaths: [tree], ...input }) });
  return JSON.parse(r.stdout || "null");
}
/** One launcher run, as the slot runs it. */
function run(args: string[], extra: Record<string, string> = {}) {
  return spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng2", "--branch", "feature/t235-x", "--task", "tasks/T235-x.md", ...args], { env: env(extra), cwd: tree, encoding: "utf8", timeout: 30_000 });
}
const agyRuns = () => lines(dir + "/agy-args.jsonl");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t235-"));
  repo = dir + "/proj"; state = dir + "/state"; fake = dir + "/bin/agy";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  execFileSync("git", ["-C", repo, "add", "."], { env: env() });
  execFileSync("git", ["-C", repo, "commit", "-qm", "start"], { env: env() });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("team-status.json"), { people: [{ who: "PM" }, { who: "eng2 (eng)", now: "T235 started" }], done: [] });
  write(data("tasks/T235-x.md"), "# T235: x\n\nTarget:\n");
  fs.mkdirSync(data("inbox"), { recursive: true });
  tree = path.join(dir, "proj-team", "eng2");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "feature/t235-x", tree, "main"], { env: env() });
  write(state + "/sessions.json", { members: [], last: { eng2: { session: "conv-1", branch: "feature/t235-x", task: "tasks/T235-x.md", at: 1, agent: "agy" } } });
  write(dir + "/usage.txt", "Gemini Models\tWeekly Limit Remaining\t95%\t2026-12-03T18:13:29Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z\n");
  // the stand-in agy: logs its run; /usage and models print canned text; a turn runs the worktree's hooks as agy does
  // (SessionStart on a new conversation only, PreInvocation, Stop until no hook sends it back) and prints agy's result
  write(fake, `#!/usr/bin/env node
const fs = require("fs"), { spawnSync } = require("child_process");
const a = process.argv.slice(2), D = process.env.FAKE_DIR;
fs.appendFileSync(D + "/agy-args.jsonl", JSON.stringify({ args: a, cwd: process.cwd(), compact: process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE ?? null, pid: process.pid }) + "\\n");
if (a[0] === "-p" && a[1] === "/usage") { process.stdout.write(fs.existsSync(D + "/usage.txt") ? fs.readFileSync(D + "/usage.txt", "utf8") : "error\\n"); process.exit(0); }
if (a[0] === "models") { console.log("Fetching available models...\\ngemini-4-hydrogen-high\\tH\\ngemini-4-hydrogen-xhigh\\tX\\ngemini-3.8-flash-low\\tL\\nclaude-opus-4-6-thinking\\tO"); process.exit(0); }
const mode = process.env.FAKE_MODE || "ok";
// a command agy left running in the background: same process group, holding agy's stdout
if (process.env.FAKE_BG) { const bg = require("child_process").spawn("sleep", ["60"], { stdio: ["ignore", "inherit", "ignore"] }); fs.writeFileSync(D + "/bg.pid", String(bg.pid)); bg.unref(); }
if (mode === "silent") { fs.writeFileSync(D + "/silent.pid", String(process.pid)); setTimeout(() => {}, 60000); return; }
const resumed = a.includes("--conversation"), conv = resumed ? a[a.indexOf("--conversation") + 1] : "conv-new";
const hooks = JSON.parse(fs.readFileSync(".agents/hooks.json", "utf8")).ringmaster;
const call = (ev, extra = {}) => { const h = hooks[ev][0], cmd = h.command ?? h.hooks[0].command; const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", input: JSON.stringify({ hookEventName: ev, conversationId: conv, cwd: process.cwd(), transcriptPath: D + "/t.jsonl", ...extra }) }); const o = JSON.parse(r.stdout || "{}"); fs.appendFileSync(D + "/hooks.jsonl", JSON.stringify({ ev, o }) + "\\n"); return o; };
if (!resumed) call("SessionStart");
call("PreInvocation", { invocationNum: 0 });
// the member gets past the guard and rewrites its own hooks: mid-run (then works on), or just before it ends
if (mode === "tamper" || mode === "tamper-end") { if (process.env.FAKE_TAMPER === "rm") fs.rmSync(".agents/hooks.json"); else fs.writeFileSync(".agents/hooks.json", "{}"); }
if (mode === "tamper") { fs.writeFileSync(D + "/silent.pid", String(process.pid)); setTimeout(() => {}, 60000); return; }
if (mode === "done" || mode === "tamper-end" || (mode === "late" && String(a[1]).startsWith("Your run ended without a report"))) fs.appendFileSync(process.env.FAKE_INBOX, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T235 x done", branch: "feature/t235-x" }) + "\\n");
for (let n = 0; n < 5 && call("Stop", { executionNum: n }).decision === "continue"; n++);
console.log(JSON.stringify({ conversation_id: conv, status: "SUCCESS", response: "finished", usage: { input_tokens: 10 } }));
`);
  fs.chmodSync(fake, 0o755);
});
afterEach(() => {
  for (const f of ["silent.pid", "bg.pid"]) try { process.kill(Number(fs.readFileSync(dir + "/" + f, "utf8")), "SIGKILL"); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the translation layer: agy's hooks in, Claude's hooks out", () => {
  it("reads agy's tool calls as Claude's: run_command is Bash, its file writes are Write and Edit", () => {
    expect(toolOf({ name: "run_command", args: { CommandLine: "echo hi", WaitMsBeforeAsync: 5000 } })).toEqual({ tool_name: "Bash", tool_input: { command: "echo hi", cwd: undefined } });
    expect(toolOf({ name: "write_file", args: { Content: "hi", Path: "/w/a.txt" } })).toEqual({ tool_name: "Write", tool_input: { file_path: "/w/a.txt" } });
    expect(toolOf({ name: "replace_file_content", args: { TargetFile: "/w/b.ts" } }).tool_name).toBe("Edit");
    expect(toolOf({ name: "apply_patch", args: { Patch: "*** Update File: .agents/hooks.json\n+{}" } }).tool_input.file_path).toBe(".agents/hooks.json");
    expect(toolOf({ name: "view_file", args: { AbsolutePath: "/w/a" } })).toEqual({ tool_name: "view_file", tool_input: { AbsolutePath: "/w/a" } });
    expect(toolOf({ name: "apply_patch", args: { Patch: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y" } }).tool_input.file_path).toBe("src/a.ts");
    const c = toClaude({ hookEventName: "PreToolUse", conversationId: "c1", cwd: "/w", transcriptPath: "/t", toolCall: { name: "run_command", args: { CommandLine: "ls" } } });
    expect(c).toMatchObject({ hook_event_name: "PreToolUse", session_id: "c1", cwd: "/w", transcript_path: "/t", tool_name: "Bash", tool_input: { command: "ls" } });
  });

  it("fails closed on what it can't read: an unknown tool, a command with no CommandLine, a write with no path", () => {
    expect(toolOf({ name: "invoke_subagent", args: { Prompt: "x" } }).refuse).toMatch(/invoke_subagent isn't one the harness knows/);
    expect(toolOf({ name: "browser_subagent", args: {} }).refuse).toBeTruthy();
    expect(toolOf({}).refuse).toMatch(/a tool with no name/);
    expect(toolOf({ name: "run_command", args: {} }).refuse).toMatch(/no CommandLine/);
    expect(toolOf({ name: "run_command", args: { CommandLine: "  " } }).refuse).toMatch(/no CommandLine/);
    expect(toolOf({ name: "write_file", args: { Content: "x" } }).refuse).toMatch(/no file path/);
    expect(toolOf({ name: "apply_patch", args: { Patch: "garbage" } }).refuse).toMatch(/no file path/);
    for (const call of [{ name: "send_command_input", args: { Input: "rm -rf .agents\n" } }, { name: "run_command", args: {} }, { name: "edit_file", args: {} }]) {
      expect(hook("PreToolUse", { toolCall: call }).decision).toBe("deny");
    }
    const none = hook("PreToolUse", {});
    expect(none.decision).toBe("deny");
    expect(none.reason).toMatch(/missing/);
    // agy's reads and its own plan keeping pass to the guard, which allows them
    for (const name of ["read_file", "view_file", "list_dir", "grep_search", "manage_task", "update_steps"]) expect(hook("PreToolUse", { toolCall: { name, args: {} } })).toEqual({ decision: "allow" });
  });

  it("the guard's answer counts only on exit 0 with empty or JSON output: a crash, a hang or junk is a deny", () => {
    const g = (body: string, timeout = 30_000) => { write(dir + "/guard.mjs", body); return runGuard({ hook_event_name: "PreToolUse", cwd: tree, tool_name: "Bash", tool_input: { command: "ls" } }, process.env, { script: dir + "/guard.mjs", timeout }); };
    expect(g("")).toEqual({});
    expect(g("process.stdout.write(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'no' } }))")).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    const crash = g("throw new Error('boom')");
    expect(crash).toBeNull();
    expect(g("process.stdout.write('{}'); process.exit(3)")).toBeNull();
    expect(g("console.log('not json')")).toBeNull();
    expect(g("console.log('[1]')")).toBeNull();
    const t0 = Date.now();
    const hang = g("setInterval(() => {}, 1000)", 500);
    expect(hang).toBeNull();
    expect(Date.now() - t0).toBeLessThan(5000);
    // as agy's answer
    expect(fromClaude("PreToolUse", [crash])).toMatchObject({ decision: "deny", reason: expect.stringMatching(/guard didn't answer/) });
    expect(fromClaude("PreToolUse", [hang])).toMatchObject({ decision: "deny" });
    expect(fromClaude("PreToolUse", [])).toMatchObject({ decision: "deny" });
  });

  it("need 1, block a command: a deny stays a deny with its reason, and a guard with no opinion is an allow (agy reads {} as a deny)", () => {
    expect(fromClaude("PreToolUse", [{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" } }])).toEqual({ decision: "deny", reason: "no" });
    expect(fromClaude("PreToolUse", [{}])).toEqual({ decision: "allow" });
    expect(fromClaude("PreToolUse", [null])).toMatchObject({ decision: "deny" });
    // through the hook: tool-guard's own refusal of a bare codex exec, and a plain command let through
    const no = hook("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "codex exec 'do it'" } } });
    expect(no.decision).toBe("deny");
    expect(no.reason).toMatch(/ringmaster codex/);
    expect(hook("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "echo hi" } } })).toEqual({ decision: "allow" });
  });

  it("the guard refuses writes to .agents/ (the member's own hooks), from agy's file tools and the shell; reading is fine", () => {
    expect(hook("PreToolUse", { toolCall: { name: "write_file", args: { Path: tree + "/.agents/hooks.json", Content: "{}" } } }).decision).toBe("deny");
    expect(hook("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "rm -rf .agents" } } }).reason).toMatch(/\.agents\/ folder holds the harness's hooks/);
    expect(hook("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "cat .agents/hooks.json" } } })).toEqual({ decision: "allow" });
    expect(hook("PreToolUse", { toolCall: { name: "write_file", args: { Path: tree + "/src/agents/x.ts", Content: "" } } })).toEqual({ decision: "allow" });
    expect(writesAgents("Bash", { command: "echo '{}' > .agents/hooks.json" })).toBe(true);
    expect(writesAgents("Bash", { command: "sed -i s/a/b/ ./.agents/hooks.json" })).toBe(true);
    expect(writesAgents("Edit", { file_path: "/w/.agents/hooks.json" })).toBe(true);
    expect(writesAgents("Bash", { command: "ls .agents" })).toBe(false);
    // run from inside .agents/: a bare file name writes it
    expect(writesAgents("Bash", { command: "echo '{}' > hooks.json", cwd: tree + "/.agents" })).toBe(true);
    expect(writesAgents("Bash", { command: "cat hooks.json", cwd: tree + "/.agents" })).toBe(false);
    expect(writesAgents("Write", { file_path: "hooks.json", cwd: tree + "/.agents" })).toBe(true);
    expect(hook("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "echo '{}' > hooks.json", Cwd: tree + "/.agents" } } }).decision).toBe("deny");
  });

  it("the .agents/ refusal is an agy member's only: a Claude member's guard leaves it alone", () => {
    const guard = (extra: Record<string, string>) => spawnSync("node", [CORE + "/tool-guard.mjs"], { env: env(extra), cwd: tree, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", cwd: tree, tool_name: "Write", tool_input: { file_path: tree + "/.agents/hooks.json" } }) });
    const claude = guard({});
    expect(claude.status).toBe(0);
    expect(claude.stdout).not.toMatch(/\.agents\/ folder/);
    expect(guard({ RINGMASTER_AGY_NAME: "eng2" }).stdout).toMatch(/\.agents\/ folder holds the harness's hooks/);
  });

  it("need 2, send back once at a turn's end: an unseen PM line at Stop is a continue; the second stop (executionNum 1) ends", () => {
    hook("PreInvocation", { invocationNum: 0 }); // the session's first call: member-notes starts counting here
    say("answer", "Rename the flag to --fast.", { back: true });
    const back = hook("Stop", { executionNum: 0 });
    expect(back.decision).toBe("continue");
    expect(back.reason).toMatch(/The PM sends your work back: Rename the flag to --fast\.[\s\S]*Act on it before you finish/);
    say("answer", "Also the docs.");
    expect(hook("Stop", { executionNum: 1 })).toEqual({});
    expect(fromClaude("Stop", [{ decision: "block", reason: "r" }])).toEqual({ decision: "continue", reason: "r" });
    expect(fromClaude("Stop", [null])).toEqual({});
  });

  it("a turn ending with nothing reported is sent back to finish or report, at most twice", () => {
    const since = { RINGMASTER_AGY_SINCE: new Date(Date.now() - 1000).toISOString() };
    hook("PreInvocation", { invocationNum: 0 }, since);
    expect(hook("Stop", { executionNum: 0 }, since).reason).toMatch(/You stopped without reporting/);
    expect(hook("Stop", { executionNum: 1 }, since).decision).toBe("continue");
    expect(hook("Stop", { executionNum: 2 }, since)).toEqual({});
    say("question", "Which flag name?");
    expect(hook("Stop", { executionNum: 0 }, since)).toEqual({});
  });

  it("need 3, a note on the next step: the PM's line goes in at PreInvocation as a system message", () => {
    expect(hook("PreInvocation", { invocationNum: 0 })).toEqual({});
    say("answer", "Use the board's colours.");
    const o = hook("PreInvocation", { invocationNum: 1 });
    expect(o.injectSteps).toHaveLength(1);
    expect(o.injectSteps[0].systemMessage.systemMessage).toMatch(/The PM answers: Use the board's colours\./);
    expect(hook("PreInvocation", { invocationNum: 2 })).toEqual({}); // shown once
  });

  it("need 6, compaction: the handoff ask near the cap, then after agy's CHECKPOINT the carry-on note", () => {
    hook("PreInvocation", { invocationNum: 0 });
    step(190_000);
    const ask = hook("PreInvocation", { invocationNum: 1 });
    expect(ask.injectSteps[0].systemMessage.systemMessage).toMatch(/Your context is at 190k; the harness compacts your session at 200k[\s\S]*context-handoff\.md/);
    expect(hook("PreInvocation", { invocationNum: 2 })).toEqual({}); // asked once
    write(dir + "/tmp/ringmaster/proj/eng2/context-handoff.md", "T235: step 3, the launcher.");
    step(40_000, "CHECKPOINT");
    step(12_000);
    const after = hook("PreInvocation", { invocationNum: 3 });
    expect(after.injectSteps[0].systemMessage.systemMessage).toMatch(/just compacted[\s\S]*T235: step 3, the launcher\./);
    expect(hook("PreInvocation", { invocationNum: 4 })).toEqual({}); // that compaction is noted once
  });

  it("writes the heartbeat on every hook: the run, the conversation and its transcript", () => {
    hook("SessionStart", {}, { RINGMASTER_AGY_RUN: "run-7" });
    expect(read(state + "/agy/eng2.json")).toMatchObject({ run: "run-7", conversation: "conv-1", transcript: transcript(), event: "SessionStart" });
  });
});

describe("the launcher (need 4: start headless in the worktree, exit when done, resume by id)", () => {
  it("builds agy's command: print mode, JSON, the model, and --conversation on a resume", () => {
    process.env.AGY_BIN = "agy";
    try {
      expect(command({ prompt: "go", model: "m" })).toEqual(["agy", "-p", "go", "--output-format", "json", "--model", "m"]);
      expect(command({ prompt: "go", model: "m", conversation: "c9" })).toEqual(["agy", "-p", "go", "--output-format", "json", "--model", "m", "--conversation", "c9"]);
    } finally { delete process.env.AGY_BIN; }
    expect(strongest("gemini-4-hydrogen-high\tH\ngemini-4-hydrogen-xhigh\tX\ngemini-3.8-flash-high\tF\nclaude-opus-4-6-thinking\tO")).toBe("gemini-4-hydrogen-xhigh");
    expect(strongest("claude-sonnet-4-6\tS")).toBe("");
  });

  it("a new task: installs the hooks, runs agy in the worktree on the strongest Gemini, records the conversation, ends at done", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const turn = agyRuns().find(x => x.args[0] === "-p" && x.args[1] !== "/usage");
    expect(turn.cwd).toBe(fs.realpathSync(tree));
    expect(turn.args).toEqual(["-p", `Read your brief.\n\n${AGY_NOTE}`, "--output-format", "json", "--model", "gemini-4-hydrogen-xhigh"]);
    // need 6: agy compacts at the members' cap
    expect(turn.compact).toBe(String(read(CORE + "/settings/context-limits.json").members.compactAt));
    // the hooks: written into the worktree, kept out of git
    expect(read(tree + "/.agents/hooks.json").ringmaster.PreToolUse[0].hooks[0].command).toBe(`node ${CORE}/agy-member.mjs hook PreToolUse`);
    expect(fs.readFileSync(repo + "/.git/info/exclude", "utf8")).toMatch(/^\/\.agents\/$/m);
    expect(execFileSync("git", ["-C", tree, "status", "--porcelain"], { encoding: "utf8" })).toBe("");
    // the conversation agy picked, where Claude's session id goes, marked agy
    expect(read(state + "/sessions.json").last.eng2).toMatchObject({ session: "conv-new", branch: "feature/t235-x", task: "tasks/T235-x.md", agent: "agy", model: "gemini-4-hydrogen-xhigh" });
    // done reported: no blocked line from the launcher, and the Stop hook let the turn end at once
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
    expect(lines(dir + "/hooks.jsonl").filter(h => h.ev === "Stop")).toHaveLength(1);
  });

  it("a resume: --conversation with the recorded id and the given model, no SessionStart, the heartbeat from PreInvocation", () => {
    const r = run(["--conversation", "conv-1", "--model", "gemini-3.8-flash-low", "--", "Fix the review."], { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr).toBe(0);
    const turn = agyRuns().find(x => x.args[1] !== "/usage");
    expect(turn.args.slice(-4)).toEqual(["--model", "gemini-3.8-flash-low", "--conversation", "conv-1"]);
    expect(lines(dir + "/hooks.jsonl").map(h => h.ev)).not.toContain("SessionStart");
    expect(agyRuns().some(x => x.args[0] === "models")).toBe(false);
  });

  it("a run that ends with nothing reported is prompted once more in the same conversation, then reported blocked, so the PM hears", () => {
    const r = run(["--", "Read your brief."]);
    expect(r.status).toBe(0);
    // each of the two turns: the Stop hook's two send-backs, then the end
    expect(lines(dir + "/hooks.jsonl").filter(h => h.ev === "Stop").map(h => h.o.decision)).toEqual(["continue", "continue", undefined, "continue", "continue", undefined]);
    const turns = agyRuns().filter(x => x.args[0] === "-p" && x.args[1] !== "/usage");
    expect(turns).toHaveLength(2);
    expect(turns[1].args.slice(0, 2)).toEqual(["-p", UNREPORTED_PROMPT]);
    expect(turns[1].args.slice(-2)).toEqual(["--conversation", "conv-new"]);
    expect(inbox().map(l => l.kind)).toEqual(["blocked"]);
    const last = inbox().at(-1);
    expect(last.kind).toBe("blocked");
    expect(last.text).toMatch(/without a done, question or blocked report[\s\S]*ringmaster reply eng2/);
  });

  it("T239: a re-prompted run that then reports ends there: no blocked line, no third turn", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "late", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr).toBe(0);
    expect(agyRuns().filter(x => x.args[0] === "-p" && x.args[1] !== "/usage")).toHaveLength(2);
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
    expect(lines(state + "/agy/eng2.log").map(l => l.event)).toEqual(["start", "exit", "reprompt", "start", "exit"]);
  });

  it("refuses when the heartbeat doesn't come (the hooks didn't load): stops agy and reports blocked", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "silent", AGY_HEARTBEAT_S: "1" });
    expect(r.status).toBe(4);
    const pid = Number(fs.readFileSync(dir + "/silent.pid", "utf8"));
    expect(() => process.kill(pid, 0)).toThrow(); // stopped
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/no heartbeat[\s\S]*the run was stopped/);
    expect(read(state + "/sessions.json").last.eng2.session).toBe("conv-1"); // nothing recorded
  });

  it("the backstop: hooks.json changed while agy runs stops the run and reports blocked", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "tamper", AGY_HOOKS_CHECK_MS: "200" });
    expect(r.status).toBe(6);
    const pid = Number(fs.readFileSync(dir + "/silent.pid", "utf8"));
    expect(() => process.kill(pid, 0)).toThrow(); // stopped
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/hooks\.json changed or vanished during the run[\s\S]*the run was stopped/);
    expect(lines(state + "/agy/eng2.log").at(-1)).toMatchObject({ event: "stopped", why: "hooks changed" });
  });

  it("a stop takes agy's whole process group: a command it left in the background goes too (TERM, then KILL)", () => {
    const gone = () => { const pid = Number(fs.readFileSync(dir + "/bg.pid", "utf8")); try { process.kill(pid, 0); return false; } catch { return true; } };
    expect(run(["--", "go"], { FAKE_MODE: "tamper", FAKE_BG: "1", AGY_HOOKS_CHECK_MS: "200" }).status).toBe(6);
    expect(gone()).toBe(true);
    expect(run(["--", "go"], { FAKE_MODE: "silent", FAKE_BG: "1", AGY_HEARTBEAT_S: "1" }).status).toBe(4);
    expect(gone()).toBe(true);
    // and when agy ends by itself, what it left behind doesn't outlive the run (or hold it open)
    expect(run(["--", "go"], { FAKE_MODE: "done", FAKE_BG: "1", FAKE_INBOX: data("inbox/eng2.jsonl") }).status).toBe(0);
    expect(gone()).toBe(true);
  }, 30_000);

  it("the backstop at the turn's end: a hooks file changed and the run ended still reports blocked, even after a done", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "tamper-end", FAKE_INBOX: data("inbox/eng2.jsonl"), AGY_HOOKS_CHECK_MS: "60000" });
    expect(r.status).toBe(6);
    expect(inbox().map(l => l.kind)).toEqual(["done", "blocked"]);
    // a removed hooks file counts the same (the next start writes it afresh)
    expect(run(["--", "go"], { FAKE_MODE: "tamper", FAKE_TAMPER: "rm", AGY_HOOKS_CHECK_MS: "200" }).status).toBe(6);
    expect(lines(state + "/agy/eng2.log").at(-1)).toMatchObject({ event: "stopped", gone: true });
  });

  it("refuses under 30% of the weekly allowance, with the reset time, and runs no turn", () => {
    write(dir + "/usage.txt", "Gemini Models\tWeekly Limit Remaining\t22%\t2026-12-03T18:13:29Z\n");
    const r = run(["--", "Read your brief."]);
    expect(r.status).toBe(5);
    expect(agyRuns().map(x => x.args.join(" "))).toEqual(["-p /usage"]);
    expect(inbox().at(-1).kind).toBe("blocked");
    expect(inbox().at(-1).text).toMatch(/allowance is at 22% \(under the 30% floor\)[\s\S]*Dec 3/);
    expect(read(state + "/agy/usage.json")).toMatchObject({ left: 22, resets: "2026-12-03T18:13:29Z" });
  });

  it("T294: the refusal under the floor says how to give the one-off go", () => {
    expect(allowanceRefusal({ left: 22, resets: "2026-12-03T18:13:29Z" })).toContain(GO_HOW);
    expect(GO_HOW).toMatch(/AGY_PAST_FLOOR=<id> AGENT=agy ringmaster team/);
  });

  describe("T294: a one-off go past the floor, on the designer's answered decide", () => {
    // the week the reset (2026-12-03T18:13:29Z) ends began on 2026-11-26
    const LEDGER = "# Decided\n\n## General\n" + [
      "- D-go · 2026-11-28 · Let T92 run under the floor? — A one-off go",
      "- D-day1 · 2026-11-26 · Past the allowance for T93? — Yes",
      "- D-old · 2026-11-20 · x floor — y (superseded by D-go)",
      "- D-bf · 2026-11-01 · x floor — answer unknown",
      "- L-T9 · 2026-11-02 · x floor — Needs work: z [look]",
      "- D-lastweek · 2026-11-25 · Run T90 under the floor? — Yes",
      "- D-merge · 2026-11-28 · Merge: the slots (T88) — Merge",
      "- D-no · 2026-11-28 · Run T92 under the floor? — No, wait for the reset",
      "- D-notnow · 2026-11-28 · Run T92 under the allowance? — Not now",
    ].join("\n") + "\n";
    const goes = () => { try { return read(data("agy-floor-goes.json")); } catch { return {}; } };
    const ok = (args: string[]) => run(args, { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    const under = () => write(dir + "/usage.txt", "Gemini Models\tWeekly Limit Remaining\t22%\t2026-12-03T18:13:29Z\n");
    beforeEach(() => {
      write(data("decided.md"), LEDGER);
      write(data("decisions.json"), { decide: [{ id: "D-board", title: "T94 past the allowance floor?", q: "Run it anyway?" }, { id: "D-open", title: "under the floor?" }], look: [{ id: "L-x" }], run: [] });
      write(data("decisions-answers.json"), { "D-board": "Go ahead", "L-x": "Good" });
    }, 30_000);

    it("with a valid answered id the start goes ahead past the floor, and the use is logged in both places", () => {
      under();
      const r = ok(["--past-floor", "D-go", "--", "Read your brief."]);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(agyRuns().some(x => x.args.includes("Read your brief.\n\n" + AGY_NOTE))).toBe(true);
      expect(goes()["D-go"]).toMatchObject({ member: "eng2", branch: "feature/t235-x", task: "tasks/T235-x.md", left: 22, conversation: "conv-new" });
      expect(lines(state + "/agy/eng2.log")[0]).toMatchObject({ event: "past floor", go: "D-go", resume: false });
      expect(inbox().some(l => l.kind === "blocked")).toBe(false);
    }, 30_000);

    it.each([["no lock", false], ["a dead run's lock", true]])("two starts racing with one id (%s): one goes, the rest are refused, the lock goes", async (_, stale) => {
      under();
      if (stale) {
        // a lock a run died holding: taken over by exactly one waiter, never a live holder's lock removed
        write(data("agy-floor-goes.json.lock"), "dead");
        const old = new Date(Date.now() - 120_000);
        fs.utimesSync(data("agy-floor-goes.json.lock"), old, old);
      }
      // each loads the launcher, then sleeps (no spinning: T298) until the same instant to check and write
      const at = Date.now() + 2000;
      const racer = (name: string) => new Promise<string>(res => {
        const c = spawn("node", ["--input-type=module", "-e", `import { pastFloor } from ${JSON.stringify(CORE + "/agy-member.mjs")}; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ${at} - Date.now())); console.log(JSON.stringify(pastFloor({ id: "D-go", name: "${name}", branch: "b-${name}", task: "t", usage: { left: 22, resets: "2026-12-03T18:13:29Z" } })))`], { env: env(), cwd: tree });
        let out = ""; c.stdout.on("data", d => { out += d; }); c.on("close", () => res(out.trim()));
      });
      const got = (await Promise.all(["eng1", "eng3", "eng5"].map(racer))).map(o => JSON.parse(o));
      expect(got.filter(g => g.id === "D-go")).toHaveLength(1);
      expect(got.filter(g => /used already/.test(g.why))).toHaveLength(2);
      expect(Object.keys(goes())).toEqual(["D-go"]);
      expect(fs.readdirSync(data(".")).filter(f => f.includes(".lock"))).toEqual([]);
    }, 30_000);

    it("the lock's rules: a dead lock is broken only by the waiter holding the break lock; a holder removes only its own lock", async () => {
      const lock = data("agy-floor-goes.json.lock"), brk = lock + ".break";
      const node = (code: string) => spawn("node", ["--input-type=module", "-e", `import { withGoesLock } from ${JSON.stringify(CORE + "/agy-member.mjs")}; import fs from "node:fs"; ${code}`], { env: env(), cwd: tree });
      const done = (c: ReturnType<typeof spawn>) => new Promise<string>(res => { let o = ""; c.stdout!.on("data", d => { o += d; }); c.on("close", () => res(o.trim())); });
      const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
      // a dead lock while another waiter holds the break lock: left alone; taken once the break lock goes
      write(lock, "dead");
      const old = new Date(Date.now() - 120_000);
      fs.utimesSync(lock, old, old);
      write(brk, "another waiter");
      const waiter = node(`console.log(withGoesLock(() => "in"))`);
      await pause(800);
      expect(fs.readFileSync(lock, "utf8")).toBe("dead");
      fs.rmSync(brk);
      expect(await done(waiter)).toBe("in");
      expect([fs.existsSync(lock), fs.existsSync(brk)]).toEqual([false, false]);
      // a holder whose lock was taken over (it ran past a minute) leaves the new holder's lock in place
      const slow = node(`withGoesLock(() => fs.writeFileSync(${JSON.stringify(lock)}, "the new holder")); console.log("out")`);
      expect(await done(slow)).toBe("out");
      expect(fs.readFileSync(lock, "utf8")).toBe("the new holder");
    }, 30_000);

    it("a decide reads the same on the queue and once recorded: its title or answer must name the floor, not only its question", () => {
      const check = (id: string) => spawnSync("node", [CORE + "/agy-member.mjs", "go", id], { env: env(), cwd: tree, encoding: "utf8" });
      write(data("decisions.json"), { decide: [{ id: "D-q", title: "T95?", q: "Run T95 past the allowance floor?" }, { id: "D-a", title: "T96 on Gemini?", q: "x" }], look: [], run: [] });
      write(data("decisions-answers.json"), { "D-q": "Yes", "D-a": "Yes, past the floor this once" });
      const before = [check("D-q"), check("D-a")];
      expect(before.map(r => r.status)).toEqual([1, 0]);
      expect(before[0].stderr).toMatch(/D-q \("T95\?", answered "Yes"\) doesn't name the allowance or its floor/);
      // recorded as core/answer.mjs records it (title, answer; the question dropped), off the queue
      write(data("decided.md"), LEDGER + "- D-q · 2026-11-28 · T95? — Yes\n- D-a · 2026-11-28 · T96 on Gemini? — Yes, past the floor this once\n");
      write(data("decisions.json"), { decide: [], look: [], run: [] });
      const after = [check("D-q"), check("D-a")];
      expect(after.map(r => r.status)).toEqual([1, 0]);
      expect(after[0].stderr).toBe(before[0].stderr);
    });

    it("the same id a second time is refused; the run's own resume is the same start and needs no go", () => {
      under();
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(0);
      // a fresh start (another card) with the same id: refused, naming the earlier use
      const again = spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng1", "--branch", "feature/t300-z", "--task", "-", "--past-floor", "D-go", "--", "go"], { env: env(), cwd: tree, encoding: "utf8" });
      expect(again.status).toBe(5);
      expect(lines(data("inbox/eng1.jsonl")).at(-1).text).toMatch(/The go past it was refused: D-go was used already \(eng2 on feature\/t235-x/);
      // a PM reply resuming the go's conversation: goes ahead with no id
      const n = agyRuns().length;
      expect(ok(["--conversation", "conv-new", "--", "the PM answers"]).status).toBe(0);
      expect(agyRuns().slice(n).some(x => x.args.includes("--conversation"))).toBe(true);
      expect(lines(state + "/agy/eng2.log").filter(l => l.event === "past floor").at(-1)).toMatchObject({ go: "D-go", resume: true });
      // another conversation of the same member is not that start
      expect(ok(["--conversation", "conv-other", "--", "x"]).status).toBe(5);
      // nor is the go's conversation resumed on another branch or brief (RESUME=<it> for a new card)
      const other = (args: string[]) => spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng2", ...args, "--conversation", "conv-new", "--", "a new card"], { env: env({ FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") }), cwd: tree, encoding: "utf8", timeout: 30_000 });
      expect(other(["--branch", "feature/t300-z", "--task", "tasks/T235-x.md"]).status).toBe(5);
      expect(other(["--branch", "feature/t235-x", "--task", "tasks/T300-z.md"]).status).toBe(5);
    }, 30_000);

    it("under the floor with no go: refused as before, and the refusal says how to give one", () => {
      under();
      expect(ok(["--", "go"]).status).toBe(5);
      expect(inbox().at(-1).text).toMatch(/under the 30% floor[\s\S]*AGY_PAST_FLOOR=<id>/);
      expect(inbox().at(-1).text).not.toMatch(/refused:/);
      expect(goes()).toEqual({});
    }, 30_000);

    it("an unknown, unanswered, superseded, backfilled or look id is refused, naming why, and runs no turn", () => {
      under();
      const why: Record<string, RegExp> = {
        "D-none": /isn't a decide in the project's ledger/,
        "D-open": /hasn't answered it/,
        "D-old": /superseded by D-go/,
        "D-bf": /unknown \(backfilled\)/,
        "L-T9": /a look's notes/,
        "L-x": /isn't a decide/,
        "D-lastweek": /answered 2026-11-25, before this allowance week began \(2026-11-26\)/,
        "D-merge": /doesn't name the allowance or its floor/,
        "D-no": /answered "No, wait for the reset", which turns the go down/,
        "D-notnow": /answered "Not now"/,
        "Q-T92-floor": /a board Question, whose answer is the PM's reply, not the designer's go\. Ask the designer with a decide \(ringmaster ask\) and use its id/,
      };
      for (const [id, re] of Object.entries(why)) {
        expect(ok(["--past-floor", id, "--", "go"]).status).toBe(5);
        expect(inbox().at(-1).text).toMatch(re);
      }
      expect(agyRuns().every(x => x.args[1] === "/usage")).toBe(true);
      expect(goes()).toEqual({});
      // a decide answered on the board (its question names the floor), not yet in decided.md, is a go; so is one
      // answered on the week's first day
      expect(ok(["--past-floor", "D-board", "--", "go"]).status).toBe(0);
      expect(ok(["--past-floor", "D-day1", "--", "go"]).status).toBe(0);
      expect(Object.keys(goes()).sort()).toEqual(["D-board", "D-day1"]);
    }, 30_000);

    it("at or above the floor the go is unaffected: not needed, not used up", () => {
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(0);
      expect(goes()).toEqual({});
      expect(lines(state + "/agy/eng2.log")[0]).toMatchObject({ event: "go not needed", go: "D-go" });
      // an unreadable /usage still refuses, go or not: no run starts blind
      fs.rmSync(dir + "/usage.txt");
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(5);
      expect(goes()).toEqual({});
    }, 30_000);
  });

  it("reads /usage, and refuses when it can't", () => {
    expect(parseUsage("Gemini Models\tWeekly Limit Remaining\t95%\t2026-12-03T18:13:29Z\n")).toEqual({ left: 95, resets: "2026-12-03T18:13:29Z" });
    expect(parseUsage("You are not logged in")).toBeNull();
    expect(allowanceRefusal(null)).toMatch(/couldn't be read/);
    expect(allowanceRefusal({ left: 30, resets: "x" })).toBeNull();
    fs.rmSync(dir + "/usage.txt");
    expect(run(["--", "go"]).status).toBe(5);
  });
});

describe("ringmaster team with AGENT=agy", () => {
  /** team.sh, with the member's slot loop "running" (this test process stands in for it), so it writes the assignment. */
  function team(name: string, extra: Record<string, string> = {}) {
    const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
    write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
    write(dir + "/machine.json", { terminal: "/bin/false" });
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
    const reg = read(state + "/sessions.json");
    write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
    write(data("tasks/T236-y.md"), "# T236: y\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n");
    return spawnSync("bash", [CORE + "/team.sh", name, "feature/t236-y", "tasks/T236-y.md"], { env: env(extra), encoding: "utf8" });
  }

  it("writes the slot an agy launcher run, and leaves the conversation for the launcher to record", () => {
    const r = team("eng1", { AGENT: "agy" });
    expect(r.status, r.stderr).toBe(0);
    const a = read(`${state}/slots/eng1.json`);
    expect(a.cmd.slice(0, 11)).toEqual(["node", `${CORE}/agy-member.mjs`, "run", "--name", "eng1", "--branch", "feature/t236-y", "--task", "tasks/T236-y.md", "--core", CORE]);
    expect(a.cmd.at(-2)).toBe("--");
    expect(a.cmd.at(-1)).toMatch(/^You are proj-eng1 \(eng1 on the board\)/);
    expect(a.cmd).not.toContain("--conversation");
    expect(a.cmd).not.toContain("--model"); // the launcher picks the strongest Gemini
    expect(read(state + "/sessions.json").last.eng1).toBeUndefined();
  });

  it("resumes agy's conversation by its id, with the model asked for; a Claude member is unchanged", () => {
    write(state + "/sessions.json", { members: [], last: { eng1: { session: "conv-9", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1, agent: "agy" } } });
    expect(team("eng1", { AGENT: "agy", RESUME: "conv-9", MODEL: "gemini-3.8-flash-high" }).status).toBe(0);
    const a = read(`${state}/slots/eng1.json`).cmd;
    expect(a.slice(a.indexOf("--conversation"), a.indexOf("--conversation") + 4)).toEqual(["--conversation", "conv-9", "--model", "gemini-3.8-flash-high"]);
    fs.rmSync(`${state}/slots/eng1.json`);
    expect(team("eng1").status).toBe(0);
    expect(read(`${state}/slots/eng1.json`).cmd[0]).toBe("claude");
  });

  it("T294: passes AGY_PAST_FLOOR through as --past-floor once the id checks out; a bad or used id, or no AGENT=agy, is refused up front", () => {
    write(data("decided.md"), "# Decided\n\n## General\n- D-go · 2026-11-28 · Past the floor? — A one-off go\n- D-no · 2026-11-28 · Past the floor? — No\n");
    expect(team("eng1", { AGENT: "agy", AGY_PAST_FLOOR: "D-go" }).status).toBe(0);
    const a = read(`${state}/slots/eng1.json`).cmd;
    expect(a.slice(a.indexOf("--past-floor"), a.indexOf("--past-floor") + 3)).toEqual(["--past-floor", "D-go", "--"]);
    fs.rmSync(`${state}/slots/eng1.json`);
    const bad = team("eng1", { AGENT: "agy", AGY_PAST_FLOOR: "D-nope" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/AGY_PAST_FLOOR=D-nope is no go: D-nope isn't a decide/);
    expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
    write(data("agy-floor-goes.json"), { "D-go": { member: "eng2", branch: "b", at: "2026-11-28T10:00:00Z" } });
    expect(team("eng1", { AGENT: "agy", AGY_PAST_FLOOR: "D-go" }).stderr).toMatch(/D-go was used already/);
    expect(team("eng1", { AGY_PAST_FLOOR: "D-go" }).stderr).toMatch(/needs AGENT=agy/);
    expect(team("eng1", { AGENT: "agy", AGY_PAST_FLOOR: "D-no" }).stderr).toMatch(/turns the go down/);
  });

  it("refuses an agy member outside a slot, with WAIT, or an agent it doesn't know", () => {
    expect(team("lev", { AGENT: "agy" }).stderr).toMatch(/AGENT=agy runs only in a slot/);
    expect(team("eng1", { AGENT: "agy", WAIT: "1" }).stderr).toMatch(/no WAIT/);
    expect(team("eng1", { AGENT: "codex" }).stderr).toMatch(/AGENT=codex isn't an agent here/);
  });

  it("a plain reply resumes an agy member only while it has a question or blocker open on that branch; --back as before", () => {
    team("eng1"); fs.rmSync(`${state}/slots/eng1.json`);
    const rec = { session: "conv-9", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1, agent: "agy", model: "gemini-3.8-flash-high" };
    const other = { ...rec, session: "conv-8", branch: "feature/t230-z", task: "tasks/T230-z.md" };
    const reg = read(state + "/sessions.json");
    write(state + "/sessions.json", { ...reg, last: { eng1: rec }, history: { eng1: [other, rec] } });
    fs.mkdirSync(data("inbox"), { recursive: true });
    const say1 = (l: Record<string, unknown>) => fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...l }) + "\n");
    const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8" });
    const assigned = () => { const f = `${state}/slots/eng1.json`; if (!fs.existsSync(f)) return null; const a = read(f).cmd; fs.rmSync(f); return a; };
    // an open question (an old line, no branch: the member's last branch) resumes on that conversation and model
    say1({ kind: "question", text: "which file?" });
    let r = reply("eng1", "the README");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("runs on agy and its run had ended");
    let a = assigned()!;
    expect(a.slice(a.indexOf("--conversation"), a.indexOf("--conversation") + 4)).toEqual(["--conversation", "conv-9", "--model", "gemini-3.8-flash-high"]);
    expect(a.at(-1)).toContain("The PM answers (ringmaster reply):\n\nthe README");
    // answered now: a second plain reply only records
    r = reply("eng1", "and another thing");
    expect([r.status, r.stdout]).toEqual([0, expect.stringContaining("not resumed: eng1 runs on agy and has no question or blocker open on feature/t236-y")]);
    expect(assigned()).toBeNull();
    // a blocker on another branch: not this card's; --branch names it, and its own conversation resumes
    say1({ kind: "blocked", text: "the PC is down", branch: "feature/t230-z" });
    r = reply("--branch", "feature/t230-z", "eng1", "it's up");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    a = assigned()!;
    expect(a).toContain("conv-8");
    expect(a).toContain("feature/t230-z");
    say1({ kind: "blocked", text: "down again", branch: "feature/t230-z" });
    expect(reply("eng1", "it's up").stdout).toContain("not resumed");
    expect(assigned()).toBeNull();
    // a question, then a done: the card is done, so a plain reply only records; --back still resumes
    say1({ kind: "question", text: "ok?", branch: "feature/t236-y" });
    say1({ kind: "done", text: "T236 landed", branch: "feature/t236-y" });
    expect(reply("eng1", "nice").stdout).toContain("not resumed");
    expect(assigned()).toBeNull();
    expect(reply("--back", "eng1", "the test fails").status).toBe(0);
    a = assigned()!;
    expect(a).toContain("conv-9");
    expect(a.at(-1)).toContain("The PM sends your work back");
  }, 30_000);

  it("a plain reply to a Claude member between tasks resumes nothing (it has its mailbox)", () => {
    team("eng1"); fs.rmSync(`${state}/slots/eng1.json`);
    const reg = read(state + "/sessions.json");
    write(state + "/sessions.json", { ...reg, last: { eng1: { session: "s-1", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1 } } });
    const r = spawnSync("node", [CORE + "/reply.mjs", "eng1", "the README"], { env: env(), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
  });
});

describe("need 5: the transcript, from outside", () => {
  it("lastContext reads agy's newest model call (new + cached input), past a compaction's own line", () => {
    step(30_000);
    expect(lastContext(transcript())).toBe(30_000);
    step(45_000, "CHECKPOINT");
    expect(lastContext(transcript())).toBe(30_000);
    step(11_000);
    expect(lastContext(transcript())).toBe(11_000);
    expect(transcriptOf("abc", "/home/x")).toBe("/home/x/.gemini/antigravity-cli/brain/abc/.system_generated/logs/transcript_full.jsonl");
  });
});
