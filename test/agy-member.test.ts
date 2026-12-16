// T235: a pool member on Antigravity's CLI (core/agy-member.mjs). The translation layer between agy's hooks and Claude
// Code's (each of T234's six needs), the launcher's command, its heartbeat and allowance refusals, the guard's refusal
// of writes to .agents/, and the transcript reader. agy is a stand-in (AGY_BIN) that runs the worktree's
// .agents/hooks.json as agy does and logs how it was run; every path points into a scratch folder.
// T335 split the file in two: agy-member.test.ts (the translation layer, ringmaster team, the transcript) and
// agy-member-launcher.test.ts (the launcher); the setup is test/helpers/agy-member.ts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fromClaude, runGuard, toClaude, toolOf, transcriptOf } from "../core/agy-member.mjs";
import { writesAgents } from "../core/tool-guard.mjs";
import { lastContext } from "../core/transcript.mjs";
import { CORE, dir, env, data, write, read, say, transcript, step, hook, state, tree } from "./helpers/agy-member";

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

  it("a report counts by the inbox lines since the run began, not by their clock: a wall clock stepped back doesn't hide it", () => {
    const since = { RINGMASTER_AGY_SINCE: new Date(Date.now() + 60_000).toISOString() }; // the run "began" after the line's `at`
    hook("PreInvocation", { invocationNum: 0 }, since);
    say("question", "Which flag name?");
    expect(hook("Stop", { executionNum: 0 }, { ...since, RINGMASTER_AGY_SEEN: "0" })).toEqual({});
    expect(hook("Stop", { executionNum: 0 }, { ...since, RINGMASTER_AGY_SEEN: "1" }).decision).toBe("continue");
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
    return spawnSync("bash", [CORE + "/team.sh", name, "feature/t236-y", "tasks/T236-y.md"], { env: env({ RINGMASTER_PM_HARNESS: extra.AGENT === "agy" ? "agy" : "claude", ...extra }), encoding: "utf8" });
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
    expect(team("eng1", { AGENT: "gpt" }).stderr).toMatch(/AGENT=gpt isn't an agent here/);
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
    // A designer stop also resumes the exited worker on its open question.
    say1({ kind: "question", text: "which section?", branch: rec.branch });
    const words = "Stop editing the README.";
    r = reply("--stop", "eng1", words);
    expect(r.status, r.stderr).toBe(0);
    a = assigned()!;
    expect(a).toContain(rec.session);
    expect(a.at(-1)).toContain(words);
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
    const back = reply("--back", "--why", "review", "--class", "requirement", "eng1", "the test fails");
    expect(back.status).toBe(0);
    a = assigned()!;
    expect(a).toContain("conv-9");
    expect(a.at(-1)).toContain("The PM sends your work back");
    // T467: the resume is stamped with agy's recorded model, not as a PM override with no PICK_WHY
    const ev = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(ev.filter(e => e.kind === "launched").at(-1)).toMatchObject({ agent: "agy", model: "gemini-3.8-flash-high", modelFrom: "recorded", resume: true });
    expect(ev.filter(e => e.kind === "launched").at(-1)).not.toHaveProperty("why");
    expect(back.stderr).not.toMatch(/PICK_WHY/);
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
