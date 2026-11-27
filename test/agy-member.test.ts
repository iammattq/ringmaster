// T235: a pool member on Antigravity's CLI (core/agy-member.mjs). The translation layer between agy's hooks and Claude
// Code's (each of T234's six needs), the launcher's command, its heartbeat and allowance refusals, the guard's refusal
// of writes to .agents/, and the transcript reader. agy is a stand-in (AGY_BIN) that runs the worktree's
// .agents/hooks.json as agy does and logs how it was run; every path points into a scratch folder.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGY_NOTE, UNREPORTED_PROMPT, allowanceRefusal, command, fromClaude, parseUsage, runGuard, strongest, toClaude, toolOf, transcriptOf } from "../core/agy-member.mjs";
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
