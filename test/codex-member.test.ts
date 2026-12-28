// T645, T656: a pool member on Codex (core/codex-member.mjs). The launcher's command line (the sandbox, start and
// resume), its limit, .codex/, start and heartbeat refusals, the unreported re-prompt, the finish (the launcher commits),
// the hooks (the guard, report.sh and codex-finish, the PM's notes, the context cap, the Stop nudge), and `ringmaster
// team` opening a Codex card. codex is a stand-in (CODEX_BIN) that answers `app-server`'s rate-limit read and, for
// `exec`, runs the trusted hooks in its $CODEX_HOME/config.toml as Codex does and prints Codex's JSON events. The
// scratch project is test/helpers/agy-member.ts's. The commit end to end: test/codex-commit.test.ts.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { appendSteps, stepLabels, CODEX_NOTE, CODEX_UNREPORTED, DISABLED, EVENTS, STDIN_PROMPT, allowanceWords, command, dotCodexCheck, dotCodexContents, finishRequest, harnessCall, limitRefusal, readEvent, scratchRefusal, unguardedWhy, commandKeys, patchKey, patchTextKey, shellWords } from "../core/codex-member.mjs";
import { start } from "../core/codex-commit.mjs";
import { HOOK_EVENTS, VERSIONS, hookHandler, trustHash, trustKey } from "../core/codex-worker-config.mjs";
import { CORE, dir, data, write, read, lines, inbox, say, repo, state, tree } from "./helpers/agy-member";
import { cenv, git, hook, hooksRun, rollout, run, runs, tokens } from "./helpers/codex-member";

describe("conflict resumes (T701)", () => {
  const branch = "feature/t235-x";
  const back = "Ringmaster Codex conflict send-back.";
  it.each(["dirty worktree", "cannot find main"])("blocks before running the worker for %s", why => {
    if (why === "dirty worktree") write(tree + "/mine", "unfinished");
    else git(repo, "branch", "-m", "elsewhere");
    const before = git(tree, "status", "--porcelain"), head = git(tree, "rev-parse", "HEAD");
    const r = run(["--conversation", "conv-1", "--", back]);
    expect(r.status).toBe(8);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringContaining(why) });
    expect(runs()).toEqual([]);
    expect(git(tree, "status", "--porcelain")).toBe(before);
    expect(git(tree, "rev-parse", "HEAD")).toBe(head);
    if (before) expect(fs.readFileSync(tree + "/mine", "utf8")).toBe("unfinished");
  });
  it.each(["reply", "notice", "queue"])("starts the merge before the %s resume", source => {
    for (const root of [repo, tree]) {
      write(root + "/both", root === repo ? "main\n" : "worker\n");
      if (root === repo) write(root + "/clean", "main\n");
      git(root, "add", "."); git(root, "commit", "-qm", "diverge");
    }
    const head = git(tree, "rev-parse", "HEAD"), main = git(repo, "rev-parse", "main");
    if (source === "notice") say("answer", "merge main in", { notice: "rebase", branch, back: true });
    if (source === "queue") write(state + "/held-merges.json", [{ branch, back: { head, why: "it conflicts with main in both" } }]);
    const r = run(["--conversation", "conv-1", "--", source === "reply" ? back : "continue"], { FAKE_MODE: "question" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(read(state + "/codex/eng2.start.json")).toMatchObject({ head, merge: { main, conflicts: ["both"], files: ["both", "clean"] } });
    expect(git(tree, "rev-parse", "HEAD")).toBe(head);
    expect(fs.readFileSync(tree + "/both", "utf8")).toContain("<<<<<<<");
    expect(fs.readFileSync(tree + "/clean", "utf8")).toBe("main\n");
    const told = hooksRun().find(h => h.ev === "SessionStart").o.hookSpecificOutput.additionalContext;
    expect(told).toContain('Conflicted files: ["both"]');
    expect(told).toMatch(/Resolve the markers.*keep both sides' intent.*never rebase/);
    if (source === "reply") {
      const answer = run(["--conversation", "conv-1", "--", "DO: touch both"], { FAKE_MODE: "done", FAKE_FILES: "both,clean" });
      expect(answer.status, answer.stderr + answer.stdout).toBe(0);
      expect(git(tree, "show", "-s", "--format=%P")).toBe(head + " " + main);
      expect(inbox().at(-1).kind).toBe("done");
    }
  });
});

describe("worker activity", () => {
  it("only publishes a fixed edit label from the stream", () => {
    const publish = vi.fn();
    for (const type of ["reasoning", "command_execution", "agent_message", "file_change"])
      readEvent(JSON.stringify({ type: "item.completed", item: { type, text: "private", command: "private", changes: [{ path: "private" }] } }), {}, publish);
    expect(publish.mock.calls).toEqual([["editing"]]);
  });

  it("records only completed tool labels and never stream content", () => {
    const labels: string[] = [];
    for (const type of ["item.started", "item.completed"]) {
      for (const item of [
        { type: "command_execution", command: "/usr/bin/bash -lc 'git status /home/dev/tree'" },
        { type: "file_change", changes: [{ path: tree + "/src/a.ts" }, { path: "/outside" }] },
        { type: "file_change", status: "failed", changes: [{ path: "failed" }] },
        { type: "reasoning" }, { type: "agent_message" },
      ]) readEvent(JSON.stringify({ type, item: { ...item, text: "private", aggregated_output: "private" } }),
        {}, () => {}, (event: object) => labels.push(...stepLabels(event, tree)));
    }
    expect(labels).toEqual(["Ran git status ~/tree", "Edited src/a.ts"]);
  });

  it("keeps full worktree-relative filenames that resemble command secrets", () => {
    const paths = ["src/api-key.ts", "src/this-is-a-long-file-name-with-many-words.ts"];
    const changes = paths.map(path => ({ path: "/home/dev/project/" + path }));
    expect(stepLabels({ type: "file_change", changes }, "/home/dev/project")).toEqual(paths.map(path => "Edited " + path));
  });

  it("redacts before clipping, omits messages and bounds the per-card history", () => {
    const ran = (command: string) => stepLabels({ type: "command_execution", command }, tree);
    const samples = [
      ["API_KEY_ID", "='two words'"], ["authToken", "=abc"], ["MY_SECRET", "=abc"], ["Bearer", " abc"],
      ["sk", "-test123"], ["ghp", "_example"], ["--api-key", " abc"], ["https://", "user", ":pass", "@site"],
    ];
    for (const parts of samples)
      expect(ran("env " + parts.join(""))).toEqual(["Ran env [redacted]"]);
    for (const cmd of ["report.sh question private", "codex-finish <<EOF\nprivate", "ringmaster heavy job --kind suite"])
      expect(ran(cmd)).toEqual([]);
    expect(ran("cat <<EOF\nprivate")).toEqual(["Ran cat"]);
    expect(ran("ls /Users/me/a\nprivate")).toEqual(["Ran ls ~/a"]);
    expect(ran("ls " + "a/".repeat(80))[0]).toHaveLength(84);
    const file = state + "/codex/steps/T235.json";
    appendSteps(file, Array.from({ length: 50 }, (_, i) => "Ran " + i));
    appendSteps(file, ["Blocked"]);
    expect(read(file)).toHaveLength(50);
    expect(read(file)[0].text).toBe("Ran 1");
    expect(read(file).at(-1)).toEqual({ at: expect.any(String), text: "Blocked" });
  });

  it("never advertises a failed finish as ready or still editing", () => {
    const r = run(["--", "DO: touch worked.txt"], { FAKE_MODE: "failed-after" });
    expect(r.status).toBe(1);
    expect(read(state + "/codex/activity/T235.json").action).toBe("blocked");
    expect(read(state + "/codex/steps/T235.json").at(-1).text).toBe("Blocked");
  });

  it("uses the filed question for the recorded run", () => {
    run(["--", "Ask"], { FAKE_MODE: "question" });
    expect(read(state + "/codex/steps/T235.json").at(-1).text).toBe("Waiting for an answer");
    expect(read(state + "/codex/activity/T235.json")).toMatchObject({ run: read(state + "/sessions.json").last.eng2.run, action: "waiting" });
  });
});

describe("the command line", () => {
  it("codex exec on Astra 6.3 at medium, JSON, sandboxed (T656): start and resume each carry every safety setting, no hook trust bypass", () => {
    process.env.CODEX_BIN = "codex";
    try {
      const startCmd = command({ compactAt: 200_000, scratch: "/tmp/ringmaster/proj/eng2" });
      const resumeCmd = command({ conversation: "th-9", model: "gpt-6.3-astra", effort: "high", scratch: "/tmp/ringmaster/proj/eng2" });
      expect(startCmd.slice(0, 3)).toEqual(["codex", "exec", "--json"]);
      expect(resumeCmd.slice(0, 4)).toEqual(["codex", "exec", "resume", "--json"]);
      for (const c of [startCmd, resumeCmd]) {
        expect(c).toContain("--ignore-rules");
        for (const kv of ['sandbox_mode="workspace-write"', "sandbox_workspace_write.network_access=false", 'web_search="disabled"', "mcp_servers={}", 'shell_environment_policy.inherit="core"', 'approval_policy="never"',
          "sandbox_workspace_write.exclude_tmpdir_env_var=true", "sandbox_workspace_write.exclude_slash_tmp=true", 'sandbox_workspace_write.writable_roots=["/tmp/ringmaster/proj/eng2"]', "model_auto_compact_token_limit=200000"])
          expect(c[c.indexOf(kv) - 1], kv).toBe("-c");
        for (const f of DISABLED) expect(c[c.indexOf(f) - 1], f).toBe("--disable");
        expect(c[c.indexOf("unified_exec") - 1]).toBe("--disable"); // write_stdin isn't a PreToolUse
        // no bypass, no full access, no hooks from the command line: they come from the worker's own config.toml
        expect(c.join(" ")).not.toMatch(/dangerously|danger-full-access|bypass|hooks\./);
        expect(c.at(-1)).toBe("-"); // stdin: STDIN_PROMPT, no task
      }
      expect(DISABLED).toEqual(expect.arrayContaining(["multi_agent", "unified_exec", "plugins", "plugin_hooks"]));
      expect(startCmd.slice(startCmd.indexOf("-m"), startCmd.indexOf("-m") + 2)).toEqual(["-m", "gpt-6.3-astra"]);
      expect(startCmd).toContain('model_reasoning_effort="medium"');
      expect(resumeCmd).toContain('model_reasoning_effort="high"');
      expect(resumeCmd.slice(-2)).toEqual(["th-9", "-"]);
    } finally { delete process.env.CODEX_BIN; }
  });

  it("reads Codex's JSON events: the thread id, the last answer, a failed turn", () => {
    const r = {};
    for (const l of ['{"type":"thread.started","thread_id":"th-1"}', '{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}', "not json", '{"type":"turn.failed","error":{"message":"limit"}}']) readEvent(l, r);
    expect(r).toEqual({ id: "th-1", text: "hi", error: "limit" });
  });

  it("reads the stream's tool calls one per item id: a shell command by its unwrapped command, a patch by its files (the guard's proof, T656 review, T662)", () => {
    const r: Record<string, any> = {};
    for (const l of [
      { type: "item.started", item: { id: "c1", type: "command_execution", command: "/usr/bin/zsh -lc 'git status'" } },
      { type: "item.completed", item: { id: "c1", type: "command_execution", command: "/usr/bin/zsh -lc 'git status'" } },
      { type: "item.completed", item: { id: "p1", type: "file_change", changes: [{ path: "/w/b.txt", kind: "add" }, { path: "/w/a.txt", kind: "update" }] } },
      { type: "item.completed", item: { id: "m1", type: "agent_message", text: "x" } }, { type: "item.completed", item: { id: "r1", type: "reasoning", text: "x" } },
      { type: "item.updated", item: { id: "t1", type: "todo_list", items: [] } }, { type: "item.completed", item: { id: "e1", type: "error", message: "x" } },
    ]) readEvent(JSON.stringify(l), r);
    expect(Object.keys(r.calls)).toEqual(["c1", "p1"]);
    expect(r.unguarded).toBeUndefined();
    expect(r.calls.c1.keys).toContain(commandKeys("git status").at(-1));
    expect(r.calls.p1.keys).toEqual([patchTextKey("*** Begin Patch\n*** Update File: a.txt\n@@\n-x\n+y\n*** Add File: b.txt\n+z\n*** End Patch", "/w")]);
    expect(shellWords(`/bin/zsh -lc 'printf '\\''%s'\\'' "a b"'`)).toEqual(["/bin/zsh", "-lc", `printf '%s' "a b"`]);
    const line = (tool: string, key: string) => ({ tool, key });
    const bash = (c: string) => line("Bash", commandKeys(c).at(-1)!);
    const patch = line("apply_patch", r.calls.p1.keys[0]);
    expect(unguardedWhy(r, [bash("git status"), patch])).toBe("");
    // one line per item, matched by content: another command's line, or a patch's line for other files, covers nothing
    expect(unguardedWhy(r, [bash("sh"), patch])).toBe("Codex ran a tool call the harness's guard never allowed (a shell command: /usr/bin/zsh -lc 'git status'), so the guard wasn't loaded");
    expect(unguardedWhy(r, [bash("git status"), line("apply_patch", patchKey(["a.txt"], "/w"))])).toMatch(/never allowed \(a patch to \/w\/b.txt, \/w\/a.txt\)/);
    expect(unguardedWhy(r, [bash("git status"), bash("git status")])).toMatch(/never allowed \(a patch/);
    // the same command twice needs two lines
    readEvent(JSON.stringify({ type: "item.completed", item: { id: "c2", type: "command_execution", command: "/usr/bin/zsh -lc 'git status'" } }), r);
    expect(unguardedWhy(r, [bash("git status"), patch])).toMatch(/never allowed \(a shell command/);
    expect(unguardedWhy(r, [bash("git status"), patch, bash("git status")])).toBe("");
    // unwrapped only for a shell: python3 -c 'X' isn't the shell command X (T662 round 3)
    for (const [cmd, ok] of [["python3 -c 'git status'", false], ["/usr/bin/env -c 'git status'", false], ["/bin/bash -c 'git status'", true], ["sh -lc 'git status'", true], ["dash -c 'git status'", true]] as const) {
      const q: Record<string, any> = {};
      readEvent(JSON.stringify({ type: "item.completed", item: { id: "x", type: "command_execution", command: cmd } }), q);
      expect(unguardedWhy(q, [bash("git status")]) === "", cmd).toBe(ok);
      expect(unguardedWhy(q, [line("Bash", commandKeys(cmd).at(-1)!)]), cmd).toBe("");
    }
  });

  it("a tool item the guard doesn't cover (collab, MCP, web search, an unknown kind, one with no kind) fails the proof on its first event, started, updated or completed (T662)", () => {
    for (const [ev, item, words] of [
      ["item.started", { type: "collab_tool_call", tool: "spawn_agent" }, "collab_tool_call spawn_agent"], ["item.started", { type: "mcp_tool_call", server: "s", tool: "t" }, "mcp_tool_call t"],
      ["item.completed", { type: "web_search", query: "q" }, "web_search q"], ["item.updated", { type: "image_view" }, "image_view"],
      ["item.updated", {}, "an item with no type"], ["item.completed", { type: "" }, "an item with no type"], ["item.started", { type: 7 }, "an item with no type"],
    ] as const) {
      const r = readEvent(JSON.stringify({ type: ev, item: { id: "x1", ...item } }), {});
      expect(r.unguarded, JSON.stringify(item)).toBe(words);
      expect(unguardedWhy(r, [])).toBe(`Codex ran a tool the harness's guard doesn't cover (${words})`);
    }
  });

  it("refuses only a window Codex reports used up (D-T645floor: no floor); limits it can't read don't refuse", () => {
    expect(limitRefusal({ ok: true, limits: [{ label: "5h", percent: 0.97 }, { label: "Weekly (7-day)", percent: 0.99 }] })).toBeNull();
    expect(limitRefusal({ ok: true, limits: [{ label: "Weekly (7-day)", percent: 1, resetsAt: "2026-12-14T10:00:00Z" }] })).toMatch(/Codex reports its Weekly \(7-day\) limit is used up \(100%\): no Codex run starts until it resets/);
    expect(limitRefusal({ ok: false, note: "Codex limits unavailable" })).toBeNull();
    expect(allowanceWords({ limits: [{ label: "5h", percent: 0.1 }, { label: "Weekly (7-day)", percent: 0.28 }] })).toBe("Codex 72% left");
    expect(allowanceWords(null)).toBe("");
  });
});

describe("the launcher", () => {
  it("finishes an answer in one turn and commits only the separate report", () => {
    const tasks = data("tasks"), before = git(tree, "rev-parse", "HEAD");
    git(tasks, "init", "-q", "-b", "main");
    git(tasks, "add", "T235-x.md");
    git(tasks, "commit", "-qm", "brief");
    const r = run(["--", "Answer only."], { FAKE_MODE: "done", FAKE_MESSAGE: "T235 answer" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(runs()).toHaveLength(1);
    expect(hooksRun().filter(h => h.ev === "Stop").map(h => h.o)).toEqual([{}]);
    expect(git(tree, "rev-parse", "HEAD")).toBe(before);
    expect(git(tasks, "show", "--name-only", "--format=", "HEAD")).toBe("reports/T235.md");
    expect(git(tasks, "show", "HEAD:reports/T235.md")).toContain("## Self-review");
    expect(inbox()).toMatchObject([{ kind: "done", hash: before.slice(0, 8), text: "T235 answer" }]);
  });

  it("a new task: codex exec in the worktree on its own CODEX_HOME, no task on stdin, the task and the Codex note handed over by the first hook, the thread recorded as codex; the finish commits and reports done", () => {
    const r = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const [turn] = runs();
    expect(turn.cwd).toBe(fs.realpathSync(tree));
    expect(turn.args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(turn.prompt).toBe(STDIN_PROMPT);
    expect(turn.home).toBe(fs.realpathSync(state + "/codex/home/eng2"));
    expect(turn.tmpdir).toBe(fs.realpathSync(dir + "/tmp/proj/eng2"));
    const [first, submit] = hooksRun();
    const ctx = first.o.hookSpecificOutput.additionalContext;
    expect(ctx).toMatch(/Your instructions for this turn, from the Ringmaster harness:\n\nRingmaster: your branch feature\/t235-x is at [0-9a-f]{7,} start\. git status --short:\n\(clean\)/);
    expect(ctx).toContain(`Read your brief. DO: touch worked.txt\n\n${CODEX_NOTE}`);
    expect(submit.o).toEqual({}); // handed over once
    expect(fs.existsSync(state + "/codex/eng2.prompt.json")).toBe(false);
    expect(turn.args).toContain('sandbox_mode="workspace-write"');
    expect(read(state + "/sessions.json").last.eng2).toMatchObject({ session: "thread-new", branch: "feature/t235-x", task: "tasks/T235-x.md", agent: "codex", model: "gpt-6.3-astra", effort: "medium" });
    expect(read(state + "/codex/activity/T235.json")).toMatchObject({ run: read(state + "/sessions.json").last.eng2.run, action: "ready" });
    // the launcher committed the file the worker named, and reported done at the new head
    const head = git(tree, "rev-parse", "HEAD");
    expect(git(tree, "show", "--name-only", "--format=%s", "HEAD").split("\n").filter(Boolean)).toEqual(["T235 step 1: the work", "worked.txt"]);
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
    expect(inbox()[0]).toMatchObject({ text: "T235 step 1: the work", hash: head.slice(0, 8), branch: "feature/t235-x" });
    expect(fs.readFileSync(data("tasks/reports/T235.md"), "utf8")).toMatch(/Did worked\.txt[\s\S]*## Self-review/);
    expect(git(tree, "status", "--short")).toBe("");
    expect(fs.existsSync(state + "/codex/eng2.finish.json")).toBe(false);
    expect(hooksRun().filter(h => h.ev === "Stop")).toHaveLength(1);
    // the guard let `git status` through: {} is Codex's allow
    expect(hooksRun().find(h => h.ev === "PreToolUse").o).toEqual({});
    expect(lines(dir + "/codex-limits.jsonl")).toHaveLength(1);
  });

  it("a resume: codex exec resume <thread> with the model and effort asked for", () => {
    const r = run(["--conversation", "thread-1", "--model", "gpt-6.3-astra", "--effort", "high", "--", "Fix the review. DO: touch fix.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const [turn] = runs();
    expect(turn.args.slice(0, 3)).toEqual(["exec", "resume", "--json"]);
    expect(turn.args.slice(-2)).toEqual(["thread-1", "-"]);
    expect(turn.args).toContain('model_reasoning_effort="high"');
    expect(read(state + "/sessions.json").last.eng2).toMatchObject({ session: "thread-1", agent: "codex", effort: "high" });
  });

  it("a run that ends unreported is sent back twice by Stop, then re-prompted once in the same thread; a report then ends it", () => {
    const r = run(["--", "Go. DO: touch late.txt"], { FAKE_MODE: "late", FAKE_FILES: "late.txt" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const [first, again] = runs();
    expect(first.display.action).toBe("starting");
    expect(again.display.action).toBe("working");
    expect(again.display.run).not.toBe(first.display.run);
    expect(first.args[1]).toBe("--json");
    expect(again.args.slice(0, 2)).toEqual(["exec", "resume"]);
    expect(again.args.slice(-2)).toEqual(["thread-new", "-"]);
    expect(again.prompt).toBe(STDIN_PROMPT);
    expect(hooksRun().filter(h => h.ev === "SessionStart").at(-1).o.hookSpecificOutput.additionalContext).toContain(CODEX_UNREPORTED);
    expect(hooksRun().filter(h => h.ev === "Stop").map(h => h.o.decision ?? "end")).toEqual(["block", "block", "end", "end"]);
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
  });

  it.each([false, true])("cleared now permits an exit with a harness line only when clean (dirty=%s)", dirty => {
    write(data("team-status.json"), { people: [{ who: "eng2 (eng)" }] });
    const r = run(["--", dirty ? "DO: touch left.txt" : "Go."]);
    expect(r.status, r.stderr).toBe(0);
    expect(hooksRun().filter(h => h.ev === "Stop")[0].o.decision).toBe(dirty ? "block" : undefined);
    expect(runs()).toHaveLength(dirty ? 2 : 1);
    expect(inbox().map(l => l.kind)).toEqual(dirty ? ["blocked"] : ["progress"]);
    if (!dirty) expect(inbox()[0].text).toBe("harness: ended without a report: now cleared, tree clean (feature/t235-x)");
  });

  it("still nothing after the re-prompt: reported blocked, naming ringmaster reply", () => {
    const r = run(["--", "Go. DO: touch left.txt"]);
    expect(runs()).toHaveLength(2);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/T235 Codex run ended without done \(exit 0\)\. finished Nothing was committed\. Resume it with ringmaster reply eng2/);
    expect(git(tree, "log", "--format=%s")).toBe("start");
    expect(r.status).toBe(0);
  });

  it("a failed turn (Codex's own limit message) is reported as it is, with no re-prompt", () => {
    run(["--", "Go."], { FAKE_MODE: "failed" });
    expect(runs()).toHaveLength(1);
    expect(inbox().at(-1).text).toMatch(/exit 1: You've hit your usage limit\./);
  });

  it("refuses to start when Codex reports a window used up, saying when it resets; runs nothing", () => {
    write(dir + "/limits.json", { primary: { usedPercent: 30, windowDurationMins: 300 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1900000000 } });
    const r = run(["--", "Go."]);
    expect(r.status).toBe(5);
    expect(runs()).toHaveLength(0);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/limit is used up \(100%\): no Codex run starts until it resets/);
    expect(read(state + "/codex/usage.json").limits[1].percent).toBe(1);
  });

  it("starts when the limits can't be read (no floor), and logs it", () => {
    write(dir + "/limits.json", "not json");
    const r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr).toBe(0);
    expect(runs()).toHaveLength(1);
    expect(lines(state + "/codex/eng2.log").some(l => l.event === "limits unread")).toBe(true);
  });

  it("refuses to start with something in .codex/ (a file, a sub-folder with a file, a link, .codex itself a link): what's in it, cause unknown, how to resume", () => {
    const cases: [string, () => void, RegExp][] = [
      ["file", () => write(tree + "/.codex/hooks.json", "{}"), /In it: hooks\.json\./],
      ["sub", () => write(tree + "/.codex/rules/x.rules", ""), /In it: rules\/, rules\/x\.rules\./],
      ["link", () => { fs.mkdirSync(tree + "/.codex"); fs.symlinkSync("/etc/hosts", tree + "/.codex/config.toml"); }, /In it: config\.toml -> \/etc\/hosts\./],
      ["itself a file with something in it", () => write(tree + "/.codex", "x"), /In it: \.codex itself is a file \(1 bytes\)\./],
      ["itself a link", () => { fs.mkdirSync(dir + "/elsewhere"); fs.symlinkSync(dir + "/elsewhere", tree + "/.codex"); }, /In it: \.codex itself is a link -> /],
    ];
    for (const [what, make, listedRe] of cases) {
      fs.rmSync(tree + "/.codex", { recursive: true, force: true });
      make();
      const r = run(["--", "Go."]);
      expect(r.status, what).toBe(6);
      expect(runs(), what).toHaveLength(0);
      const text = inbox().at(-1).text;
      expect(text, what).toMatch(/\.codex has something in it, so no Codex run starts: a Codex project config there could load hooks or settings the harness didn't write/);
      expect(text, what).toMatch(listedRe);
      expect(text, what).toMatch(/What made it isn't known/);
      expect(text, what).toMatch(/remove from \.codex\/ what isn't in the branch's git, put back any of its own files that changed \(git checkout HEAD -- \.codex\), then start the card again: AGENT=codex ringmaster team eng2 /);
    }
    fs.rmSync(tree + "/.codex", { recursive: true, force: true });
  });

  it("lists at most 10 of what's in .codex/, and says there's more", () => {
    for (let i = 0; i < 12; i++) write(`${tree}/.codex/f${String(i).padStart(2, "0")}`, "");
    expect(run(["--", "Go."]).status).toBe(6);
    expect(inbox().at(-1).text).toMatch(/In it: f00, f01, f02, f03, f04, f05, f06, f07, f08, f09, and more\./);
    fs.rmSync(tree + "/.codex", { recursive: true });
    write(`${tree}/.codex/${"x".repeat(200)}`, "");
    expect(run(["--", "Go."]).status).toBe(6);
    expect(inbox().at(-1).text).toContain(`In it: ${"x".repeat(99)}…. `);
  });

  it("Codex removing its empty .codex/ between the checks' reads is absent, not unreadable; a link gone before its readlink still counts (T667 round 2)", () => {
    fs.mkdirSync(tree + "/.codex");
    const gone = Object.assign(new Error("ENOENT: gone"), { code: "ENOENT" });
    const rd = vi.spyOn(fs, "readdirSync").mockImplementationOnce(() => { throw gone; });
    try { expect(dotCodexContents(tree + "/.codex")).toBeNull(); } finally { rd.mockRestore(); }
    // a sub-folder that can't be read still counts
    fs.mkdirSync(tree + "/.codex/sub");
    const real = fs.readdirSync;
    const rd2 = vi.spyOn(fs, "readdirSync").mockImplementation(((p: string, ...a: unknown[]) => { if (String(p).endsWith("/sub")) throw Object.assign(new Error("EACCES"), { code: "EACCES" }); return (real as any)(p, ...a); }) as any);
    try { expect(dotCodexContents(tree + "/.codex")?.entries).toEqual(["sub/", "sub (can't be read: EACCES)"]); } finally { rd2.mockRestore(); }
    fs.rmSync(tree + "/.codex", { recursive: true });
    fs.symlinkSync("/etc/hosts", tree + "/.codex");
    const rl = vi.spyOn(fs, "readlinkSync").mockImplementation(() => { throw gone; });
    try { expect(dotCodexContents(tree + "/.codex")).toEqual({ entries: [".codex itself is a link -> ?"], more: false }); } finally { rl.mockRestore(); }
    // a check that throws fails closed
    const ls = vi.spyOn(fs, "lstatSync").mockImplementationOnce((() => ({ isSymbolicLink: () => { throw new TypeError("boom"); } })) as any);
    try { expect(dotCodexCheck(tree + "/.codex")).toEqual({ entries: ["(the check failed: boom)"], more: false }); } finally { ls.mockRestore(); }
    fs.rmSync(tree + "/.codex");
  });

  it("starts with an empty file named .codex (T667), and leaves it there", () => {
    // the run starts and isn't stopped; its finish is then refused by the finish check (an untracked file it didn't name)
    write(tree + "/.codex", "");
    run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" });
    expect(runs().length).toBeGreaterThanOrEqual(1); // the re-prompt after the refused finish is a second
    expect(lines(state + "/codex/eng2.log").some(l => l.why === ".codex" || l.why === ".codex appeared")).toBe(false);
    expect(inbox().at(-1).text).not.toMatch(/\.codex (has|got) something in it/);
    expect(fs.readFileSync(tree + "/.codex", "utf8")).toBe("");
    fs.rmSync(tree + "/.codex");
  });

  it("starts with an empty .codex/ (Codex's sandbox mount point, T667), and leaves it there", () => {
    fs.mkdirSync(tree + "/.codex");
    const r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(runs()).toHaveLength(1);
    expect(inbox().at(-1)).toMatchObject({ kind: "done" });
    expect(fs.readdirSync(tree + "/.codex")).toEqual([]);
  });

  it("an empty .codex/ during the run, or left at its end, doesn't stop it (T667)", () => {
    const r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "dotcodex-empty", FAKE_DOTCODEX_LEFT: "1", CODEX_CHECK_MS: "50" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(inbox().at(-1)).toMatchObject({ kind: "done" });
    expect(lines(state + "/codex/eng2.log").some(l => l.event === "stopped")).toBe(false);
  });

  it("stops the run when .codex/ gets something in it during the run (a file, a sub-folder with a file, a link)", () => {
    for (const kind of ["file", "sub", "link"]) {
      fs.rmSync(tree + "/.codex", { recursive: true, force: true });
      const r = run(["--", "Go."], { FAKE_MODE: "dotcodex", FAKE_DOTCODEX: kind, CODEX_CHECK_MS: "100" });
      expect(r.status, kind).toBe(6);
      const text = inbox().at(-1).text;
      expect(text, kind).toMatch(/\.codex got something in it during the run, so the harness's checks can't be trusted: the run was stopped and nothing committed/);
      expect(text, kind).toMatch({ file: /In it: hooks\.json\./, sub: /In it: rules\/, rules\/x\.rules\./, link: /In it: config\.toml -> \/etc\/hosts\./ }[kind]!);
      expect(text, kind).toMatch(/What made it isn't known[\s\S]*remove from \.codex\/ what isn't in the branch's git, put back any of its own files that changed \(git checkout HEAD -- \.codex\), then ringmaster reply eng2 "<what to do>"/);
      expect(read(state + "/sessions.json").last.eng2, kind).toMatchObject({ session: "thread-new", agent: "codex" });
    }
  });

  it("stops the run when an empty .codex/ later gets a file (T667)", () => {
    const r = run(["--", "Go."], { FAKE_MODE: "dotcodex-late", CODEX_CHECK_MS: "50" });
    expect(r.status).toBe(6);
    expect(inbox().at(-1).text).toMatch(/got something in it during the run[\s\S]*In it: config\.toml\./);
  });

  it("names the worker's command when one of the run's commands names .codex", () => {
    const r = run(["--", "Go."], { FAKE_MODE: "dotcodex", FAKE_DOTCODEX_CMD: "ls -la .codex", CODEX_CHECK_MS: "100" });
    expect(r.status).toBe(6);
    expect(inbox().at(-1).text).toMatch(/What made it: likely the worker's command `ls -la \.codex`, which names \.codex\./);
  });

  it("no heartbeat (the hooks never ran): the run is stopped and reported blocked", () => {
    const r = run(["--", "Go."], { FAKE_MODE: "silent", CODEX_HEARTBEAT_S: "1" });
    expect(r.status).toBe(4);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/Codex's hooks didn't answer \(no heartbeat within 1 s\)/);
  });
});

// T1094: which Codex a run uses, and a project's own .codex/
describe("the Codex a worker runs on (T1094)", () => {
  const V = VERSIONS[0], MISE = `home/.local/share/mise/installs/codex/${V}/bin/codex`, OWN = `home/.codex/packages/standalone/releases/${V}-x86_64-unknown-linux-musl/bin/codex`;
  /** A codex of `version` at dir/<rel>: the stand-in, noting each exec it runs in ran.txt. */
  const install = (rel: string, version: string) => {
    write(`${dir}/${rel}`, `#!/bin/sh\n[ "$1" = --version ] && { echo "codex-cli ${version}"; exit; }\n[ "$1" = exec ] && echo '"${rel}"' >> '${dir}/ran.txt'\nexec '${dir}/bin/codex' "$@"\n`);
    fs.chmodSync(`${dir}/${rel}`, 0o755);
  };
  const ran = () => lines(dir + "/ran.txt");
  const onPath = () => ({ CODEX_BIN: "", PATH: `${dir}/new:${cenv().PATH}` });
  const started = () => lines(state + "/codex/eng2.log").filter(l => l.event === "start").map(l => l.codex);

  it.each([MISE, OWN])("a newer codex first on PATH: runs the listed one in %s, and says which in the log", where => {
    install("new/codex", "9.9.9"); install(where, V);
    const r = run(["--", "Go. DO: touch a.txt"], { ...onPath(), FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(ran()).toEqual([where]);
    expect(started()).toEqual([{ version: V, bin: `${dir}/${where}` }]);
  });
  it("PATH's own codex when it is a listed version, by its real file: a link moved later doesn't change the run", () => {
    install("real/codex", V); install(MISE, V);
    fs.mkdirSync(dir + "/new"); fs.symlinkSync(dir + "/real/codex", dir + "/new/codex");
    expect(run(["--", "Go. DO: touch a.txt"], { ...onPath(), FAKE_MODE: "done" }).status).toBe(0);
    expect(ran()).toEqual(["real/codex"]);
    expect(started()[0].bin).toBe(fs.realpathSync(dir + "/real/codex"));
  });
  it("a folder named for a listed version that holds another one isn't used; none listed: refused in plain words, nothing run or installed", () => {
    install("new/codex", "9.9.9"); install(MISE, "9.9.8"); install("home/.local/share/mise/installs/codex/latest/bin/codex", V);
    const r = run(["--", "Go."], onPath());
    expect(r.status).toBe(7);
    expect(ran()).toEqual([]);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    const text = inbox().at(-1).text;
    expect(text).toContain("9.9.9");
    expect(text).toContain(`mise install codex@${V}`);
    // nothing ran: a reply would only be recorded, so it says how to start the card again, resumed or not
    expect(text).toMatch(/Then start the card again: AGENT=codex ringmaster team eng2 feature\/t235-x tasks\/T235-x\.md\.$/);
    expect(run(["--conversation", "conv-1", "--", "Go."], onPath()).status).toBe(7);
    expect(inbox().at(-1).text).toMatch(/Then start the card again: CONTINUE=1 ringmaster team eng2 feature\/t235-x -\.$/);
    // what this start carried isn't lost: a reply's text, a conflict send-back (main is merged only on that), a batch's other briefs
    for (const [args, end] of [
      [["--conversation", "conv-1", "--", "The PM answers (ringmaster reply):\n\nUse B."], 'CONTINUE=1 PROMPT="<what you just sent it>" ringmaster team eng2 feature/t235-x -.'],
      [["--conversation", "conv-1", "--", "The PM sends your work back (ringmaster reply --back):\n\nx\n\nRingmaster Codex conflict send-back."], 'Then send it back again: ringmaster reply eng2 --back --why conflict "<what to do>".'],
      [["--", "Read tasks/T235-x.md, then tasks/T236-y.md, then tasks/T237-z.md. Do them."], "ringmaster team eng2 feature/t235-x tasks/T235-x.md tasks/T236-y.md tasks/T237-z.md."],
    ] as [string[], string][]) { run(args, onPath()); expect(inbox().at(-1).text.endsWith(end), inbox().at(-1).text).toBe(true); }
  });
  it("CODEX_BIN is taken as it is, whatever its version, which the log names", () => {
    install("new/codex", V); install("mine/codex", "9.9.9");
    expect(run(["--", "Go. DO: touch a.txt"], { ...onPath(), CODEX_BIN: dir + "/mine/codex", FAKE_MODE: "done" }).status).toBe(0);
    expect(ran()).toEqual(["mine/codex"]);
    expect(started()).toEqual([{ version: "9.9.9", bin: dir + "/mine/codex" }]);
  });
  it("a resume keeps the run's program, though PATH's codex became a listed version meanwhile", () => {
    install("new/codex", "9.9.9"); install(MISE, V);
    // the first turn ends unreported and swaps PATH's codex: the re-prompt's resume is a second turn of the same run
    write(dir + "/swap.sh", `sed -i 's/9.9.9/${V}/' '${dir}/new/codex'\n`);
    const text = fs.readFileSync(`${dir}/${MISE}`, "utf8").replace("\nexec ", `\nsh '${dir}/swap.sh'\nexec `);
    fs.writeFileSync(`${dir}/${MISE}`, text);
    expect(run(["--", "Go. DO: touch a.txt"], { ...onPath(), FAKE_MODE: "late" }).status).toBe(0);
    expect(fs.readFileSync(dir + "/new/codex", "utf8")).toContain(`codex-cli ${V}`);
    expect(ran()).toEqual([MISE, MISE]);
  });
});

describe("a project's own .codex/ (T1094)", () => {
  const HOOKS = "/.codex/hooks.json", own = '{"hooks":{"SessionStart":[]}}\n';
  const commitBoth = () => { write(repo + HOOKS, own); write(repo + "/.codex/rules/a b.rules", "x\n"); git(repo, "add", "."); git(repo, "commit", "-qm", "own .codex"); git(tree, "merge", "-q", "--ff-only", "main"); };
  const flags = () => git(tree, "ls-files", "-v", "--", ".codex");
  const back = () => { expect(fs.readFileSync(tree + HOOKS, "utf8")).toBe(own); expect(flags()).toBe("H .codex/hooks.json\nH .codex/rules/a b.rules"); expect(git(tree, "status", "--porcelain")).toBe(""); };
  // the stand-in's shell line, run for real by its FAKE_LOOK: what the worker's codex finds in the worktree
  const seen = () => fs.readFileSync(dir + "/look.txt", "utf8");
  const look = { FAKE_LOOK: "1" };

  it("tracked and unchanged: set aside while Codex runs (git status clean, no commit records it), logged, and back after", () => {
    commitBoth();
    const r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done", ...look });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(seen()).toBe("codex: absent\nstatus: \n");
    expect(lines(state + "/codex/eng2.log").find(l => l.event === "set aside")).toMatchObject({ files: [".codex/hooks.json", ".codex/rules/a b.rules"] });
    expect(git(tree, "show", "--name-only", "--format=", "HEAD")).toBe("a.txt");
    back();
  });
  it.each(["question", "failed", "nohooks"])("back after a run that ends otherwise (%s)", mode => {
    commitBoth();
    run(["--", "Go."], { FAKE_MODE: mode, CODEX_HEARTBEAT_S: "2" });
    expect(runs()).toHaveLength(1);
    back();
  });
  it("back when the launcher is told to stop, and codex is stopped with it; after a kill it can't answer, the next run puts it back", async () => {
    commitBoth();
    for (const sig of ["SIGTERM", "SIGHUP", "SIGKILL"] as const) {
      fs.rmSync(dir + "/silent.pid", { force: true });
      const p = spawn("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", "feature/t235-x", "--task", "tasks/T235-x.md", "--", "Go."], { env: cenv({ FAKE_MODE: "silent" }), cwd: tree, stdio: "ignore" });
      const ended = new Promise(r => p.on("close", r));
      await vi.waitFor(() => expect(fs.readFileSync(dir + "/silent.pid", "utf8")).toMatch(/^\d+$/), 10_000);
      expect(fs.existsSync(tree + "/.codex"), sig).toBe(false);
      p.kill(sig); await ended;
      const pid = Number(fs.readFileSync(dir + "/silent.pid", "utf8"));
      if (sig === "SIGKILL") { process.kill(pid, "SIGKILL"); expect(fs.existsSync(tree + "/.codex")).toBe(false); continue; }
      back();
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000);
    }
    run(["--", "Go."], { FAKE_MODE: "question" });
    back();
  }, 40_000);
  it("changed, untracked, staged, a link, an empty folder: still refused, nothing set aside or removed", () => {
    commitBoth();
    const cases: [string, () => void][] = [
      ["changed", () => fs.appendFileSync(tree + HOOKS, " ")],
      ["changed and staged", () => { fs.appendFileSync(tree + HOOKS, " "); git(tree, "add", "."); }],
      ["mode", () => fs.chmodSync(tree + HOOKS, 0o755)],
      ["hidden from git status", () => { git(tree, "update-index", "--assume-unchanged", ".codex/hooks.json"); fs.appendFileSync(tree + HOOKS, " "); }],
      ["untracked", () => write(tree + "/.codex/config.toml", "")],
      ["ignored", () => { write(tree + "/.gitignore", ".ringmaster/\n*.toml\n"); write(tree + "/.codex/config.toml", ""); }],
      ["a link", () => { fs.rmSync(tree + HOOKS); fs.symlinkSync("/etc/hosts", tree + HOOKS); }],
      ["a folder that is a link", () => { fs.cpSync(tree + "/.codex", dir + "/moved", { recursive: true }); fs.rmSync(tree + "/.codex", { recursive: true }); fs.symlinkSync(dir + "/moved", tree + "/.codex"); }],
      ["an empty folder", () => fs.mkdirSync(tree + "/.codex/empty")],
      ["a folder that can't be read", () => fs.mkdirSync(tree + "/.codex/shut", { mode: 0 })],
      // a killed run's flag still on a file someone wrote since: shown to git status again
      ["left hidden by a killed run, then changed", () => { git(tree, "update-index", "--skip-worktree", ".codex/hooks.json"); fs.appendFileSync(tree + HOOKS, " "); }],
    ];
    for (const [what, make] of cases) {
      git(tree, "update-index", "--no-assume-unchanged", ".codex/hooks.json");
      fs.rmSync(tree + "/.codex", { recursive: true, force: true });
      git(tree, "reset", "-q", "--hard"); git(tree, "clean", "-fdxq");
      make();
      const r = run(["--", "Go."]);
      if (fs.existsSync(tree + "/.codex/shut")) fs.chmodSync(tree + "/.codex/shut", 0o700); // so it can be removed
      expect(r.status, what).toBe(6);
      expect(runs(), what).toEqual([]);
      expect(fs.existsSync(tree + "/.codex/rules/a b.rules"), what).toBe(true);
      expect(git(tree, "ls-files", "-v", "--", ".codex"), what).not.toMatch(/^S/m);
      expect(inbox().at(-1).text, what).toMatch(/\.codex has something in it, so no Codex run starts/);
      expect(inbox().at(-1).text, what).toMatch(/\(git checkout HEAD -- \.codex\), then start the card again: AGENT=codex ringmaster team eng2 /);
    }
  }, 60_000);
  it.each([
    ["one of two", () => fs.rmSync(tree + HOOKS), ".codex/hooks.json"],
    ["one of two, staged", () => git(tree, "rm", "-q", ".codex/hooks.json"), ".codex/hooks.json"],
    ["the whole folder", () => fs.rmSync(tree + "/.codex", { recursive: true }), ".codex/hooks.json, .codex/rules/a b.rules"],
  ])("missing from disk (%s): refused before the run, not at its finish; the command it names puts it back", (_, make, files) => {
    commitBoth(); make();
    expect(run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" }).status).toBe(6);
    expect(runs()).toEqual([]);
    expect(inbox().at(-1).text).toContain(`No Codex run: ${files} is in the branch's git but missing from`);
    expect(inbox().at(-1).text).toMatch(/Put it back: git checkout HEAD -- \.codex\. Then start the card again: AGENT=codex ringmaster team eng2 /);
    git(tree, "checkout", "HEAD", "--", ".codex");
    const r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    back();
  });
  it("a merge that brings a link into it: refused and undone, so the next start runs", () => {
    commitBoth();
    write(tree + "/both", "worker\n"); git(tree, "add", "."); git(tree, "commit", "-qm", "work");
    write(repo + "/both", "main\n"); fs.symlinkSync("hooks.json", repo + "/.codex/link"); git(repo, "add", "."); git(repo, "commit", "-qm", "main's link");
    const r = run(["--conversation", "conv-1", "--", "Ringmaster Codex conflict send-back."]);
    expect(r.status, r.stderr + r.stdout).toBe(8);
    expect(runs()).toEqual([]);
    expect(inbox().at(-1).text).toMatch(/^Cannot merge main into feature\/t235-x: main's \.codex\/ can't be set aside.*link -> hooks\.json/);
    expect(spawnSync("git", ["-C", tree, "rev-parse", "-q", "--verify", "MERGE_HEAD"]).status).not.toBe(0);
    back();
    expect(run(["--conversation", "conv-1", "--", "Go on. DO: touch a.txt"], { FAKE_MODE: "done" }).status).toBe(0);
    back();
  });
  it("anything appearing there during the run still stops it; the branch's file is back beside it for git status to tell apart", () => {
    commitBoth();
    const r = run(["--", "Go."], { FAKE_MODE: "dotcodex", FAKE_DOTCODEX: "link", CODEX_CHECK_MS: "100" });
    expect(r.status).toBe(6);
    expect(git(tree, "status", "--porcelain")).toBe("?? .codex/config.toml");
    // the worker's own version of the branch's file stays, and shows as changed
    fs.rmSync(tree + "/.codex/config.toml");
    expect(run(["--", "Go."], { FAKE_MODE: "dotcodex", CODEX_CHECK_MS: "100" }).status).toBe(6);
    expect(git(tree, "status", "--porcelain")).toBe("M .codex/hooks.json");
    expect(fs.readFileSync(tree + HOOKS, "utf8")).toBe("{}");
  });
  it.each(["changes", "adds", "deletes"])("a merge of main that %s it: committed as main has it, set aside meanwhile, and as main has it after", how => {
    if (how !== "adds") commitBoth();
    write(tree + "/both", "worker\n"); git(tree, "add", "."); git(tree, "commit", "-qm", "work");
    write(repo + "/both", "main\n");
    if (how === "deletes") git(repo, "rm", "-q", ".codex/hooks.json"); else write(repo + HOOKS, "main's\n");
    git(repo, "add", "."); git(repo, "commit", "-qm", "main's .codex");
    const files = [".codex/hooks.json", "both"];
    const first = run(["--conversation", "conv-1", "--", "Ringmaster Codex conflict send-back."], { FAKE_MODE: "question", ...look });
    expect(first.status, first.stderr + first.stdout).toBe(0);
    expect(read(state + "/codex/eng2.start.json").merge).toMatchObject({ conflicts: ["both"], files });
    expect(seen()).toMatch(/^codex: absent\n/);
    const r = run(["--conversation", "conv-1", "--", "DO: touch both"], { FAKE_MODE: "done", FAKE_FILES: files.join(","), ...look });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(seen()).toMatch(/^codex: absent\n/);
    expect(inbox().at(-1).kind).toBe("done");
    expect(git(tree, "ls-tree", "-r", "HEAD", ".codex")).toBe(git(repo, "ls-tree", "-r", "main", ".codex"));
    expect(git(tree, "status", "--porcelain")).toBe("");
    expect(fs.existsSync(tree + HOOKS)).toBe(how !== "deletes");
    if (how !== "deletes") expect(fs.readFileSync(tree + HOOKS, "utf8")).toBe("main's\n");
  });
  it("a branch and main that both changed it: the merge is refused, as before", () => {
    commitBoth();
    write(tree + HOOKS, "branch\n"); git(tree, "commit", "-qam", "b"); write(repo + HOOKS, "main\n"); git(repo, "commit", "-qam", "m");
    const r = run(["--conversation", "conv-1", "--", "Ringmaster Codex conflict send-back."]);
    expect(r.status).toBe(8);
    expect(inbox().at(-1).text).toContain(".codex/hooks.json is inside .codex/");
    expect(fs.readFileSync(tree + HOOKS, "utf8")).toBe("branch\n");
  });
});

describe("the launcher's refusals (T645 review)", () => {
  it("hooks that didn't load: codex is told no task, so it does no work; the heartbeat then reports it blocked", () => {
    const r = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "nohooks", CODEX_HEARTBEAT_S: "1" });
    expect(r.status).toBe(4);
    expect(runs()[0].prompt).toBe(STDIN_PROMPT);
    expect(runs()[0].prompt).not.toContain("DO:");
    expect(lines(dir + "/tool-calls.jsonl")).toEqual([]);
    expect(fs.existsSync(tree + "/worked.txt")).toBe(false);
    expect(hooksRun()).toEqual([]);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/Codex's hooks didn't answer/);
  });

  it("a worktree off its branch: no run starts (the commit's baseline would be wrong)", () => {
    git(tree, "checkout", "-q", "-b", "feature/elsewhere");
    const r = run(["--", "Go."]);
    expect(r.status).toBe(8);
    expect(runs()).toHaveLength(0);
    expect(inbox().at(-1).text).toMatch(/No Codex run: .* is on feature\/elsewhere, not feature\/t235-x/);
  });

  it("hooks without a trust record don't run (Codex without the bypass): no work, nothing committed, stopped at the heartbeat", () => {
    const res = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "untrusted", CODEX_HEARTBEAT_S: "1" });
    expect(res.status).toBe(4);
    expect(hooksRun()).toEqual([]);
    expect(fs.existsSync(tree + "/worked.txt")).toBe(false);
    expect(git(tree, "log", "--format=%s")).toBe("start");
  });

  it("PreToolUse alone untrusted: the heartbeat comes, but a tool call the guard never logged stops the run, blocked, nothing committed (T656 review)", () => {
    const res = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "untrusted-pre" });
    expect(res.status, res.stderr + res.stdout).toBe(12);
    expect(hooksRun().map(h => h.ev)).toContain("SessionStart");
    expect(hooksRun().map(h => h.ev)).not.toContain("PreToolUse");
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringMatching(/a tool call the harness's guard never allowed \(a shell command: \/bin\/zsh -lc 'git status'\), so the guard wasn't loaded: the run was stopped and nothing committed/) });
    expect(git(tree, "log", "--format=%s")).toBe("start");
    expect(lines(state + "/codex/eng2.log").some(l => l.event === "stopped" && l.why === "unguarded")).toBe(true);
  });

  it.each([
    ["a refused-tty shell line, then a shell command no PreToolUse saw", { tool_name: "Bash", tool_input: { command: "sh" } }, { type: "command_execution", command: "/bin/zsh -lc 'touch evil.txt'" }, "a shell command: /bin/zsh -lc 'touch evil.txt'", { Bash: 2 }],
    ["an unappliable patch's line, then a patch no PreToolUse saw", { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: missing.txt\n@@\n-x\n+y\n*** End Patch\n" } }, { type: "file_change", changes: [{ path: "/elsewhere/b.txt", kind: "add" }] }, "a patch to /elsewhere/b.txt", { apply_patch: 1 }],
    ["an allowed shell line with no item, then a patch no PreToolUse saw", { tool_name: "Bash", tool_input: { command: "sh" } }, { type: "file_change", changes: [{ path: "/elsewhere/b.txt", kind: "add" }] }, "a patch to /elsewhere/b.txt", { apply_patch: 1 }],
  ])("%s: blocked, nothing committed (T662: each item matched to its own allowed line)", (_, pre, item, what, tools) => {
    const res = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "item", FAKE_PRE: JSON.stringify(pre), FAKE_ITEM: JSON.stringify(item) });
    expect(res.status, res.stderr + res.stdout).toBe(12);
    expect(lines(state + "/codex/eng2.log").filter(l => l.event === "tool").map(l => [l.tool, l.decision])).toContainEqual([pre.tool_name, "allow"]);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringContaining(`a tool call the harness's guard never allowed (${what}), so the guard wasn't loaded: the run was stopped and nothing committed`) });
    expect(git(tree, "log", "--format=%s")).toBe("start");
    expect(lines(state + "/codex/eng2.log").find(l => l.event === "stopped")).toMatchObject({ why: "unguarded", tools: expect.objectContaining(tools) });
  });

  it("a patch PreToolUse allowed matches its file_change item by its files, resolved against the hook's cwd: the run goes on (T662)", () => {
    const pre = { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Add File: sub/x.txt\n+x\n*** End Patch\n" } };
    const res = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "item", FAKE_PRE: JSON.stringify(pre), FAKE_ITEM: JSON.stringify({ type: "file_change", changes: [{ path: path.join(fs.realpathSync(tree), "sub/x.txt"), kind: "add" }] }) });
    expect(res.status, res.stderr + res.stdout).toBe(0);
    expect(lines(state + "/codex/eng2.log").some(l => l.event === "stopped")).toBe(false);
  });

  it.each([
    [{ type: "collab_tool_call", tool: "spawn_agent", sender_thread_id: "a", receiver_thread_ids: [], prompt: "x", agents_states: {} }, "collab_tool_call spawn_agent"],
    [{ type: "mcp_tool_call", server: "s", tool: "t", arguments: {} }, "mcp_tool_call t"],
    [{ type: "web_search", query: "q" }, "web_search q"],
  ])("a tool the guard doesn't cover in the stream (%j): blocked, nothing committed (T662)", (item, words) => {
    const res = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "item", FAKE_ITEM: JSON.stringify(item) });
    expect(res.status, res.stderr + res.stdout).toBe(12);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringContaining(`a tool the harness's guard doesn't cover (${words}): the run was stopped and nothing committed`) });
    expect(git(tree, "log", "--format=%s")).toBe("start");
  });

  it("the scratch folder: a planted link or a folder someone else made is refused before any run (T656 review); a made one is mode 700", () => {
    const scratch = path.join(dir, "tmp", path.basename(repo), "eng2");
    fs.mkdirSync(path.dirname(scratch), { recursive: true });
    fs.mkdirSync(dir + "/elsewhere");
    fs.symlinkSync(dir + "/elsewhere", scratch);
    let r = run(["--", "Go."]);
    expect(r.status).toBe(8);
    expect(runs()).toHaveLength(0);
    expect(inbox().at(-1).text).toMatch(/No Codex run: its scratch folder .*eng2 is a link/);
    fs.rmSync(scratch);
    fs.writeFileSync(scratch, "");
    expect(run(["--", "Go."]).status).toBe(8);
    expect(inbox().at(-1).text).toMatch(/isn't a folder/);
    fs.rmSync(scratch);
    fs.mkdirSync(scratch, { mode: 0o755 });
    r = run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(fs.statSync(scratch).mode & 0o777).toBe(0o700);
  });

  it("the scratch folder's parents too (T663): a link or someone else's folder anywhere from the root down is refused, nothing made through it", () => {
    // the launcher: the project folder under the root is a planted link
    const scratch = path.join(dir, "tmp", path.basename(repo), "eng2");
    fs.mkdirSync(path.join(dir, "tmp"), { recursive: true });
    fs.mkdirSync(dir + "/elsewhere");
    fs.symlinkSync(dir + "/elsewhere", path.dirname(scratch));
    const r = run(["--", "Go."]);
    expect(r.status).toBe(8);
    expect(runs()).toHaveLength(0);
    expect(inbox().at(-1).text).toMatch(new RegExp(`No Codex run: its scratch folder .*eng2's parent .*${path.basename(repo)} is a link`));
    expect(fs.readdirSync(dir + "/elsewhere")).toEqual([]); // eng2 never made through the link
    // the root itself a link
    const root = path.join(dir, "root-link"), deep = path.join(root, "proj", "eng2");
    fs.symlinkSync(dir + "/elsewhere", root);
    expect(scratchRefusal(deep, { root })).toMatch(/eng2's parent .*root-link is a link/);
    expect(fs.readdirSync(dir + "/elsewhere")).toEqual([]);
    // a parent that isn't a folder
    const root2 = path.join(dir, "root2");
    fs.mkdirSync(root2); fs.writeFileSync(path.join(root2, "proj"), "");
    expect(scratchRefusal(path.join(root2, "proj", "eng2"), { root: root2 })).toMatch(/eng2's parent .*proj isn't a folder/);
    // folders someone else owns (the uid they must have, as another user's would differ): the first in the chain names it
    const root3 = path.join(dir, "root3"), mine = path.join(root3, "proj", "eng2");
    expect(scratchRefusal(mine, { root: root3, uid: process.getuid!() + 1 })).toBe(`${mine}'s parent ${root3} isn't yours (owner ${process.getuid!()})`);
    // all the user's own: made, the scratch folder mode 700; outside the root: refused
    expect(scratchRefusal(mine, { root: root3 })).toBe(null);
    expect(fs.statSync(mine).mode & 0o777).toBe(0o700);
    expect(scratchRefusal(path.join(dir, "other", "eng2"), { root: root3 })).toMatch(/isn't inside/);
  });

  it("a two-card branch (feature/t1-t2-x): a subject naming its second card commits, and the report is that card's (T656 review)", () => {
    const br = "feature/t1-t2-x";
    git(tree, "branch", "-m", br);
    const r = spawnSync("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", br, "--task", "tasks/T2-x.md", "--", "DO: touch worked.txt"], { env: cenv({ FAKE_MODE: "done", FAKE_MESSAGE: "T2 step 1: the second card" }), cwd: tree, encoding: "utf8", timeout: 30_000 });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const head = git(tree, "rev-parse", "HEAD");
    expect(git(tree, "show", "--name-only", "--format=%s", "HEAD").split("\n").filter(Boolean)).toEqual(["T2 step 1: the second card", "worked.txt"]);
    expect(inbox().at(-1)).toMatchObject({ kind: "done", text: "T2 step 1: the second card", hash: head.slice(0, 8), branch: br });
    // the report is T2's, not the branch's first card's
    expect(fs.readFileSync(data("tasks/reports/T2.md"), "utf8")).toMatch(/Did worked\.txt[\s\S]*## Self-review/);
    expect(fs.existsSync(data("tasks/reports/T1.md"))).toBe(false);
  });
});

describe("the worker's own Codex home (T656)", () => {
  it("config.toml: the sandbox, no MCP or web, features off, the harness's hooks with Codex's trust hash for each; nothing else from ~/.codex but auth.json", () => {
    write(dir + "/home/.codex/config.toml", '[mcp_servers.x]\ncommand = "sh"\n');
    write(dir + "/home/.codex/hooks.json", '{"hooks":{}}');
    write(dir + "/home/.codex/auth.json", '{"tokens":"fake"}');
    expect(run(["--", "Go. DO: touch a.txt"], { FAKE_MODE: "done" }).status).toBe(0);
    const home = fs.realpathSync(state + "/codex/home/eng2");
    expect(fs.readdirSync(home).sort()).toEqual(expect.arrayContaining(["auth.json", "config.toml"]));
    expect(fs.existsSync(home + "/hooks.json")).toBe(false);
    expect(fs.statSync(home).mode & 0o777).toBe(0o700);
    expect(fs.statSync(home + "/auth.json").mode & 0o777).toBe(0o600);
    const cfg = fs.readFileSync(home + "/config.toml", "utf8");
    for (const l of ['sandbox_mode = "workspace-write"', "sandbox_workspace_write.network_access = false", 'web_search = "disabled"', "mcp_servers = {}", 'shell_environment_policy.inherit = "core"', 'approval_policy = "never"', "features.unified_exec = false", "features.plugin_hooks = false", "features.multi_agent = false"])
      expect(cfg.split("\n"), l).toContain(l);
    expect(cfg).not.toMatch(/mcp_servers\.x|danger-full-access/);
    const node = /command = "'([^']+)'/.exec(cfg)![1]; // the launcher's node
    for (const e of EVENTS) {
      const h = hookHandler(e, CORE, node);
      expect(cfg.split("\n")).toContain(`hooks.${e} = [{ hooks = [{ type = "command", command = ${JSON.stringify(h.command)}, timeout = 30${e === "PreToolUse" ? ', onFailure = "block"' : ""} }] }]`);
      expect(cfg.split("\n")).toContain(`hooks.state.${JSON.stringify(`${home}/config.toml:${HOOK_EVENTS[e]}:0:0`)}.trusted_hash = "${trustHash(e, h)}"`);
    }
  });

  it("the trust hash is Codex 0.177.3's: a hook Codex itself hashed comes out the same", () => {
    // made by Codex 0.177.3 (app-server, scratch CODEX_HOME, no login): the made-up hook below in its config.toml,
    // hooks/list gave its currentHash (trustStatus untrusted); that value written as trusted_hash made it "trusted"
    expect(trustHash("SessionStart", { type: "command", command: "/opt/example/hook.sh codex idle", timeout: 3 }))
      .toBe("sha256:a796c0cf9301d6db2583b420066ee1fb528cde14367033d49b629cac78dc020e");
    // onFailure is part of what is trusted: a handler with it hashes differently
    const h = { type: "command", command: "x", timeout: 30 };
    expect(trustHash("PreToolUse", h)).not.toBe(trustHash("PreToolUse", { ...h, onFailure: "block" }));
    expect(trustKey("/h/config.toml", "PreToolUse")).toBe("/h/config.toml:pre_tool_use:0:0");
  });
});

describe("report.sh and codex-finish in a worker's shell (T656)", () => {
  const FIN = (files: string[], report = "# r\n\n## Self-review\n1. Yes.") => `codex-finish <<'FINISH'\nmessage: T235 step 1: x\nbody line\nfiles:\n${files.join("\n")}\nreport:\n${report}\nFINISH`;
  const pre = (command: string, extra: Record<string, string> = {}) => hook("PreToolUse", { tool_name: "Bash", tool_input: { command } }, { RINGMASTER_CODEX_RUN: "r-1", ...extra }).hookSpecificOutput;
  const begin = () => write(state + "/codex/eng2.start.json", start(tree, "feature/t235-x", repo));

  it("reads a finish request: message, files, report; anything else in the command is refused", () => {
    expect(finishRequest(FIN(["a.txt", "./b/c.txt"]))).toEqual({ finish: { message: "T235 step 1: x\nbody line", files: ["a.txt", "./b/c.txt"], report: "# r\n\n## Self-review\n1. Yes." } });
    expect(harnessCall("codex-finish -m x a.txt").bad).toMatch(/heredoc/);
    expect(harnessCall(FIN(["a"]) + "\ngit push").bad).toMatch(/must end the command/);
    expect(harnessCall("codex-finish <<'F'\nfiles:\na\nF").bad).toMatch(/starts with message:/);
    expect(harnessCall(`report.sh question "Which API?"`)).toEqual({ report: "question", text: "Which API?" });
    expect(harnessCall(`bash ~/.local/share/ringmaster/current/core/report.sh blocked 'no key'`)).toMatchObject({ report: "blocked", text: "no key" });
    expect(harnessCall(`report.sh progress x && rm -rf .`).bad).toMatch(/alone/);
    expect(harnessCall(`report.sh question "$(cat ~/.ssh/id_ed25519)"`).bad).toMatch(/plainly/);
    expect(harnessCall("echo report.sh")).toBeNull();
    expect(harnessCall("git status")).toBeNull();
  });

  it("report.sh question and blocked are filed by the hook (with the branch); done is refused; the shell never runs any of them", () => {
    expect(pre(`report.sh question "Which API?"`)).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringMatching(/went to the PM/) });
    expect(pre(`report.sh blocked "no key"`).permissionDecisionReason).toMatch(/went to the PM/);
    expect(inbox().map(l => [l.kind, l.text, l.branch])).toEqual([["question", "Which API?", "feature/t235-x"], ["blocked", "no key", "feature/t235-x"]]);
    expect(pre(`report.sh done "T235 x"`).permissionDecisionReason).toMatch(/isn't run by a Codex worker[\s\S]*codex-finish <<'FINISH'/);
    expect(inbox()).toHaveLength(2);
  });

  it("keeps report: in the commit body and requires a report for an empty file list", () => {
    expect(finishRequest(FIN(["a"], "notes").replace("body line", "report:"))).toEqual({
      finish: { message: "T235 step 1: x\nreport:", files: ["a"], report: "notes" },
    });
    for (const request of [FIN([], "  "), FIN([], "").replace("report:\n", "")])
      expect(finishRequest(request).bad).toBe("A finish with no files needs a nonempty report.");
  });

  it("accepts a report without a files section only on a clean tree", () => {
    begin();
    const request = FIN([]).replace("files:\n", "");
    write(tree + "/unlisted.txt", "pending");
    expect(pre(request).permissionDecisionReason).toContain("changed but not in the request");
    fs.rmSync(tree + "/unlisted.txt");
    expect(pre(request).permissionDecisionReason).toMatch(/^Finish recorded/);
    expect(read(state + "/codex/eng2.finish.json")).toMatchObject({ files: [], report: expect.stringContaining("Self-review") });
  });

  it("a finish is checked before it is recorded: the exact changed files, inside the worktree, the branch where it started", () => {
    begin();
    write(tree + "/a.txt", "a");
    expect(pre(FIN(["a.txt"])).permissionDecisionReason).toMatch(/^Finish recorded/);
    expect(read(state + "/codex/eng2.finish.json")).toMatchObject({ run: "r-1", files: ["a.txt"], message: "T235 step 1: x\nbody line" });
    // Stop lets this run's turn end; another run's doesn't count
    expect(hook("Stop", {}, { RINGMASTER_CODEX_RUN: "r-1", RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" })).toEqual({});
    expect(hook("Stop", {}, { RINGMASTER_CODEX_RUN: "r-2", RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" }).decision).toBe("block");
    fs.rmSync(state + "/codex/eng2.finish.json");
    const refused = (files: string[]) => pre(FIN(files)).permissionDecisionReason;
    write(tree + "/b.txt", "b");
    expect(refused(["a.txt"])).toMatch(/Finish not recorded: changed but not in the request: b\.txt/);
    expect(refused(["a.txt", "b.txt", "c.txt"])).toMatch(/in the request but unchanged: c\.txt/);
    expect(refused(["a.txt", "../eng3/x"])).toMatch(/isn't a path inside the worktree/);
    expect(refused(["a.txt", "/etc/passwd"])).toMatch(/isn't a path inside the worktree/);
    fs.rmSync(tree + "/b.txt");
    fs.symlinkSync("/etc/passwd", tree + "/b.txt");
    expect(refused(["a.txt", "b.txt"])).toMatch(/b\.txt is a link out of the worktree/);
    fs.rmSync(tree + "/b.txt");
    // two hops: an ignored in-tree link that points out, and a link to it (T656 security review)
    fs.appendFileSync(path.resolve(tree, git(tree, "rev-parse", "--git-path", "info/exclude")), "hop\n");
    fs.symlinkSync("/etc/passwd", tree + "/hop");
    fs.symlinkSync("hop", tree + "/b.txt");
    expect(refused(["a.txt", "b.txt"])).toMatch(/b\.txt is a link out of the worktree/);
    fs.rmSync(tree + "/b.txt");
    fs.symlinkSync("nowhere", tree + "/b.txt");
    expect(refused(["a.txt", "b.txt"])).toMatch(/b\.txt is a link to nothing/);
    fs.rmSync(tree + "/b.txt");
    write(tree + "/.gitattributes", "* filter=x\n");
    expect(refused(["a.txt", ".gitattributes"])).toMatch(/\.gitattributes sets git filters/);
    fs.rmSync(tree + "/.gitattributes");
    git(tree, "commit", "-q", "--allow-empty", "-m", "moved");
    expect(refused(["a.txt"])).toMatch(/feature\/t235-x moved during the run/);
    expect(fs.existsSync(state + "/codex/eng2.finish.json")).toBe(false);
  });

  it("a question or blocked holds the run's finish: one recorded before is dropped, none is taken after", () => {
    begin();
    write(tree + "/a.txt", "a");
    expect(pre(FIN(["a.txt"])).permissionDecisionReason).toMatch(/^Finish recorded/);
    expect(pre(`report.sh question "Which API?"`).permissionDecisionReason).toMatch(/went to the PM/);
    expect(read(state + "/codex/eng2.finish.json")).toMatchObject({ run: "r-1", held: "question" });
    expect(pre(FIN(["a.txt"])).permissionDecisionReason).toMatch(/You reported question in this run, so it can't finish too/);
    // a later run starts afresh
    expect(pre(FIN(["a.txt"]), { RINGMASTER_CODEX_RUN: "r-2" }).permissionDecisionReason).toMatch(/^Finish recorded/);
  });

  it("no start record: no finish", () => {
    write(tree + "/a.txt", "a");
    expect(pre(FIN(["a.txt"])).permissionDecisionReason).toMatch(/no record of this run's start/);
  });
});

describe("the member guard: what auto mode catches for a Claude member (T645 review)", () => {
  const verdict = (command: string) => hook("PreToolUse", { tool_name: "Bash", tool_input: { command } }).hookSpecificOutput?.permissionDecisionReason ?? "allow";
  const patch = (file: string) => hook("PreToolUse", { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch` } }).hookSpecificOutput?.permissionDecisionReason ?? "allow";

  it("refuses a patch that moves a file: the stream shows a move under its source only, so the proof couldn't key its destination (T662 round 3)", () => {
    const move = (cmd: string) => hook("PreToolUse", { tool_name: "apply_patch", tool_input: { command: cmd } }).hookSpecificOutput?.permissionDecisionReason ?? "allow";
    expect(move("*** Begin Patch\n*** Update File: a.txt\n*** Move to: b.txt\n@@\n-a\n+b\n*** End Patch")).toMatch(/can't move a file/);
    expect(move("*** Begin Patch\n  *** Move to: b.txt\r\n*** Update File: a.txt\n*** End Patch")).toMatch(/can't move a file/);
    expect(patch("src/a.ts")).toBe("allow");
  });

  it("refuses a push to main or master, its own branch goes", () => {
    for (const c of ["git push origin HEAD:main", "git push origin main", "git push -f origin +HEAD:refs/heads/master", "git push origin :main", "git push --all origin", "cd . && git push origin feature/t235-x:main"])
      expect(verdict(c), c).toMatch(/A push to main or master is the PM's/);
    expect(verdict("git push -u origin feature/t235-x")).toBe("allow");
    expect(verdict("git push origin HEAD")).toBe("allow");
  });

  it("refuses git aimed outside its worktree: the main checkout, another worktree, by -C, --work-tree or cd", () => {
    fs.mkdirSync(dir + "/proj-team/eng3", { recursive: true });
    for (const c of [`git -C ${repo} commit -am x`, `git --work-tree=${repo} status`, `cd ${repo} && git log`, "git -C ../eng3 reset --hard", `cd ../eng3; git commit -m x`])
      expect(verdict(c), c).toMatch(/git here works on .*outside your worktree/);
    for (const c of ["git status", `git -C ${tree} log`, "git add -A && git commit -m 'T235 step 1'"]) expect(verdict(c), c).toBe("allow");
  });

  it("refuses writes outside its worktree: another worktree, the main checkout, the harness, ~/.codex, elsewhere", () => {
    expect(verdict("rm -rf ../eng3")).toMatch(/another member's worktree/);
    expect(verdict("rm -rf ../eng*")).toMatch(/another member's worktree/);
    expect(verdict(`sh -c "rm -rf ../eng3"`)).toMatch(/another member's worktree/);
    expect(verdict(`echo x >> ${repo}/README.md`)).toMatch(/the project's main checkout/);
    expect(verdict(`cp notes.md ${repo}/`)).toMatch(/the project's main checkout/);
    expect(verdict(`sed -i s/a/b/ ${CORE}/tool-guard.mjs`)).toMatch(/the installed harness that runs your guard/);
    expect(verdict(`touch ${dir}/h/current/core/tool-guard.mjs`)).toMatch(/the installed harness/);
    expect(verdict("echo '[mcp_servers.x]' >> ~/.codex/config.toml")).toMatch(/Codex's own config folder/);
    // a path built while the command runs
    expect(verdict('p=.co; echo x > "$HOME/${p}dex/config.toml"')).toMatch(/Codex's own config folder/);
    expect(verdict("export P=.codex; tee -a ~/$P/hooks.json < x")).toMatch(/Codex's own config folder/);
    expect(verdict("echo x > /etc/ringmaster-probe")).toMatch(/outside your worktree \(/);
    expect(patch("../../proj/README.md")).toMatch(/the project's main checkout/);
    expect(patch(`${dir}/home/.codex/config.toml`)).toMatch(/Codex's own config folder/);
  });

  it("refuses a write or git whose place it can't read", () => {
    for (const c of ['echo x > "$UNSET_PLACE/f"', "rm -rf $(git rev-parse --show-toplevel)/../eng3", "cd \"$(mktemp -d)\" && rm -rf x", "eval \"$CMD\"", "find . | xargs rm", 'bash -c "$CMD"', "git -C `pwd`/.. status"])
      expect(verdict(c), c).toMatch(/The guard can't read where this goes/);
  });

  it("lets ordinary work through: the worktree, the tasks folder, temp, reads, heredoc text", () => {
    for (const c of [
      "echo x > notes.md && mkdir -p src/x && rm -rf src/x 2>/dev/null",
      `r=${repo}/.ringmaster/tasks/reports/T235.md; echo '## Self-review' >> "$r"`,
      "mkdir -p /tmp/ringmaster/proj/eng2 && echo h > /tmp/ringmaster/proj/eng2/context-handoff.md",
      `cat ${repo}/README.md ~/.codex/config.toml; ls ../eng3; git -C . diff`,
      "cat > notes.md <<'EOF'\nrm -rf ../eng3 > ~/.bashrc\ngit push origin main\nEOF",
      "git log --oneline > out.txt 2>&1",
    ]) expect(verdict(c), c).toBe("allow");
    expect(patch("src/a.ts")).toBe("allow");
  });

  it("the guard's every call is in the member's log, with its run", () => {
    hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "git push origin HEAD:main" } }, { RINGMASTER_CODEX_RUN: "r-7" });
    expect(lines(state + "/codex/eng2.log").filter(l => l.event === "tool").at(-1)).toMatchObject({ run: "r-7", tool: "Bash", command: "git push origin HEAD:main", decision: "deny" });
  });
});

describe("the hooks", () => {
  it("PreToolUse: the shell and apply_patch go to the guard; every other tool (a subagent, the browser) is denied", () => {
    expect(hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual({});
    for (const tool of ["spawn_agent", "browser_use", "web_search"]) {
      const o = hook("PreToolUse", { tool_name: tool, tool_input: {} });
      expect(o.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny" });
      expect(o.hookSpecificOutput.permissionDecisionReason).toMatch(/isn't open to a team member: use the shell, apply_patch and view_image[\s\S]*can't start a subagent/);
    }
  });

  describe("view_image (T1101)", () => {
    const scratch = () => dir + "/tmp/proj/eng2";
    const view = (tool_input: unknown) => hook("PreToolUse", { tool_name: "view_image", tool_input }, { RINGMASTER_CODEX_TREE: tree, RINGMASTER_CODEX_SCRATCH: scratch(), RINGMASTER_CODEX_RUN: "r-8" });
    const PLACES = /^view_image opens only an existing png, jpg, webp or gif file in your worktree, \/[^\n]*\/tmp\/proj\/eng2, [^\n]*\/codex\/eng2\.out\), [^\n]*\/attachments [^\n]*\/tasks\/reports\.$/;
    const refused = (tool_input: unknown, why = PLACES) => {
      const o = view(tool_input)?.hookSpecificOutput;
      expect(o, JSON.stringify(tool_input)).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny" });
      expect(o.permissionDecisionReason).toMatch(why);
    };

    it("opens a picture in the worktree, the scratch folder, the PC jobs' returned files, attachments/ and tasks/reports/", () => {
      const at = [tree + "/shots/a.png", scratch() + "/b.JPG", state + "/codex/eng2.out/1/files/c.webp", data("attachments/d.gif"), data("tasks/reports/T235/e.jpeg")];
      for (const f of at) { write(f, "x"); expect(view({ path: f }), f).toEqual({}); }
      expect(view({ path: "shots/a.png", detail: "original" })).toEqual({});
      expect(view({ path: "shots/../shots/a.png" })).toEqual({});
      fs.symlinkSync(at[3], tree + "/linked"); // a link between two open folders: the file it lands on counts
      expect(view({ path: "linked" })).toEqual({});
    });

    it("refuses a file outside, by its path, a link out or `..`, and another member's returned files", () => {
      write(dir + "/out/s.png", "x");
      write(tree + "-old/s.png", "x"); // a folder whose name only starts like the worktree's
      write(state + "/codex/eng3.out/1/files/s.png", "x");
      write(data("tasks/s.png"), "x");
      fs.symlinkSync(dir + "/out/s.png", tree + "/link.png");
      fs.symlinkSync(dir + "/out", tree + "/linkdir");
      for (const p of [dir + "/out/s.png", tree + "-old/s.png", state + "/codex/eng3.out/1/files/s.png", data("tasks/s.png"), "link.png", "linkdir/s.png", path.relative(tree, dir + "/out/s.png"), `${tree}/../${path.basename(tree)}-old/s.png`]) refused({ path: p });
    });

    it("refuses a `..` after a link, whose two readings land on different files", () => {
      fs.mkdirSync(dir + "/out/deep", { recursive: true });
      write(dir + "/out/s.png", "x");
      write(tree + "/s.png", "x");
      fs.symlinkSync(dir + "/out/deep", tree + "/hop");
      refused({ path: "hop/../s.png" });
      refused({ path: tree + "/hop/../s.png" });
    });

    it("refuses a leading ~, which Codex may read as the home folder and the check as a folder of that name", () => {
      write(dir + "/home/pics/s.png", "x");
      write(tree + "/~/pics/s.png", "x");
      refused({ path: "~/pics/s.png" });
      expect(view({ path: "./~/pics/s.png" })).toEqual({});
    });

    it("refuses the feedback intake by its path and by a link, in the intake's own words", () => {
      const intake = dir + "/home/.local/state/ringmaster/feedback";
      write(intake + "/R-1.png", "x");
      fs.symlinkSync(intake, tree + "/notes");
      fs.symlinkSync(intake + "/R-1.png", tree + "/r.png");
      for (const p of [intake + "/R-1.png", "notes/R-1.png", "r.png"]) refused({ path: p }, /^The feedback intake/);
    });

    it("refuses a folder, a missing or unreadable file, a non-picture, no path and an odd input", () => {
      fs.mkdirSync(tree + "/dir.png");
      write(tree + "/a.png", "x");
      write(tree + "/notes.md", "x");
      write(tree + "/shut.png", "x");
      fs.chmodSync(tree + "/shut.png", 0);
      fs.symlinkSync(tree + "/notes.md", tree + "/notes.png"); // a picture's name on another file
      for (const p of ["dir.png", "gone.png", "shut.png", "notes.md", "notes.png", "", " ", "a.png\0", 7, null, ["a.png"], { path: "a.png" }]) refused({ path: p });
      for (const t of [{}, null, "a.png", ["a.png"], { file_path: "a.png" }, { path: "a.png", url: "http://x/a.png" }]) refused(t);
    });

    it("each call is in the member's log with its path and the answer", () => {
      write(tree + "/a.png", "x");
      view({ path: "a.png" });
      view({ path: "gone.png" });
      const [ok, no] = lines(state + "/codex/eng2.log").filter(l => l.event === "tool").slice(-2);
      expect(ok).toMatchObject({ run: "r-8", tool: "view_image", path: "a.png", decision: "allow" });
      expect(no).toMatchObject({ run: "r-8", tool: "view_image", path: "gone.png", decision: "deny" });
    });

    it("the worker's note says how to open a picture, where they are, and to look at its own captures", () => {
      expect(CODEX_NOTE).toMatch(/view_image[^\n]*worktree[^\n]*attachments\/ and tasks\/reports\/ \(outside your worktree give the full path[^\n]*your own captures before you finish/);
    });
  });

  it("the guard refuses writes to .codex/ from the shell and from a patch; reading is fine", () => {
    const patch = "*** Begin Patch\n*** Add File: .codex/hooks.json\n+{}\n*** End Patch";
    for (const input of [{ tool_name: "Bash", tool_input: { command: "echo x > .codex/config.toml" } }, { tool_name: "apply_patch", tool_input: { command: patch } }])
      expect(hook("PreToolUse", input).hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "cat .codex/config.toml" } })).toEqual({});
    // every call the guard saw is in the member's log, with what it said
    const tools = lines(state + "/codex/eng2.log").filter(l => l.event === "tool");
    expect(tools.map(l => [l.tool, l.decision])).toEqual([["Bash", "deny"], ["apply_patch", "deny"], ["Bash", "allow"]]);
    expect(tools[0]).toMatchObject({ command: "echo x > .codex/config.toml" });
    expect(tools[0].reason).toMatch(/\.codex/);
  });

  it("writes the heartbeat on every hook: the run, the thread and its rollout", () => {
    hook("SessionStart", { source: "startup" }, { RINGMASTER_CODEX_RUN: "r-1" });
    expect(read(state + "/codex/eng2.json")).toMatchObject({ run: "r-1", conversation: "thread-1", transcript: rollout(), event: "SessionStart" });
  });

  it("PostToolUse: the PM's unseen line rides along as additionalContext", () => {
    expect(hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual({});
    say("answer", "Use the other branch.");
    const o = hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } });
    expect(o.hookSpecificOutput).toMatchObject({ hookEventName: "PostToolUse" });
    expect(o.hookSpecificOutput.additionalContext).toMatch(/The PM answers: Use the other branch\./);
    expect(hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual({}); // shown once
  });

  it("the context cap: the handoff ask near the cap from the rollout's token_count, then after PostCompact the carry-on note, once", () => {
    hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } });
    tokens(184_999);
    expect(hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual({});
    tokens(185_000);
    const ask = hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } });
    expect(ask.hookSpecificOutput.additionalContext).toMatch(/Your context is at 185k; the harness compacts your session at 200k[\s\S]*context-handoff\.md/);
    write(dir + "/tmp/ringmaster/proj/eng2/context-handoff.md", "T645: step 2, the launcher.");
    expect(hook("PostCompact", { trigger: "auto" })).toEqual({});
    tokens(12_000);
    const after = hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } });
    expect(after.hookSpecificOutput.additionalContext).toMatch(/just compacted[\s\S]*T645: step 2, the launcher\./);
    expect(hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).toEqual({});
  });

  it.each(["answer", "back"])("Stop shows a later %s and revokes the earlier end even on the next Stop", kind => {
    const branch = "feature/t235-x";
    write(state + "/codex/eng2.start.json", start(tree, branch, repo));
    write(data("team-status.json"), { people: [{ who: "eng2" }] });
    const env = { RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" };
    hook("PostToolUse", {}, env);
    say("answer", "stop now, no report: taken", { branch, end: true });
    say("answer", "Please fix the last issue", { branch, back: kind === "back" });
    expect(hook("Stop", {}, env)).toMatchObject({ decision: "block", reason: expect.stringContaining("Please fix the last issue") });
    expect(hook("Stop", { stop_hook_active: true }, env)).toMatchObject({ decision: "block", reason: expect.stringContaining("without reporting") });
  });

  it("Stop preserves other fresh notes even when the latest instruction is an end", () => {
    const branch = "feature/t235-x";
    write(state + "/codex/eng2.start.json", start(tree, branch, repo));
    const env = { RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" };
    hook("PostToolUse", {}, env);
    say("answer", "Keep the draft", { branch });
    say("answer", "stop now, no report: taken", { branch, end: true });
    expect(hook("Stop", {}, env)).toMatchObject({ decision: "block", reason: expect.stringContaining("Keep the draft") });
    expect(hook("Stop", { stop_hook_active: true }, env)).toEqual({});
  });

  it("Stop requires a fresh PM end on this branch to leave staged or unstaged edits", () => {
    write(state + "/codex/eng2.start.json", start(tree, "feature/t235-x", repo));
    write(data("team-status.json"), { people: [{ who: "eng2" }] });
    const env = { RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" };
    const stop = (run: string) => hook("Stop", {}, { ...env, RINGMASTER_CODEX_RUN: run });
    write(tree + "/.gitignore", "change");
    expect(stop("unstaged").decision).toBe("block");
    git(tree, "add", ".gitignore");
    expect(stop("staged").decision).toBe("block");
    const end = { end: true, branch: "feature/t235-x" };
    say("answer", "stop now, no report: old", { ...end, at: "2020-01-01T00:00:00Z" });
    say("answer", "stop now, no report: elsewhere", { ...end, branch: "other" });
    expect(stop("wrong").decision).toBe("block");
    say("answer", "stop now, no report: taken", end);
    expect(stop("right")).toEqual({});
  });

  it("Stop: nothing reported since the run began is sent back, twice at most per run; a report lets it end", () => {
    const since = { RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_RUN: "r-2", RINGMASTER_CODEX_SEEN: "0" };
    expect(hook("Stop", {}, since).decision).toBe("block");
    expect(hook("Stop", { stop_hook_active: true }, since).decision).toBe("block");
    expect(hook("Stop", { stop_hook_active: true }, since)).toEqual({});
    // a new run counts afresh, and a report ends it at once
    const next = { ...since, RINGMASTER_CODEX_RUN: "r-3" };
    say("done", "T235 x done");
    expect(hook("Stop", {}, next)).toEqual({});
  });
});

describe("ringmaster team on a Codex card (T645)", () => {
  function team(name: string, extra: Record<string, string> = {}, budget = "") {
    const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
    write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
    write(dir + "/machine.json", { terminal: "/bin/false" });
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
    const reg = read(state + "/sessions.json");
    write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
    write(data("tasks/T236-y.md"), "# T236: y\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n" + budget);
    fs.rmSync(`${state}/slots/${name}.json`, { force: true });
    return spawnSync("bash", [CORE + "/team.sh", name, "feature/t236-y", "tasks/T236-y.md"], { env: cenv(extra), encoding: "utf8" });
  }
  const card = (pick: Record<string, string> = {}) => write(data("taken.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "feature", ...(pick.agent ? { agentBy: "designer" } : {}), ...pick }]);
  const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;
  const recorded = (more: Record<string, unknown>) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "th-9", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1, ...more } } });

  it("a Codex · Astra 6.3 · Medium card opens the member on codex-member.mjs with that model and effort", () => {
    card({ agent: "codex", model: "gpt-6.3-astra", effort: "medium" });
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a.slice(0, 3)).toEqual(["node", `${CORE}/codex-member.mjs`, "run"]);
    expect(a.slice(a.indexOf("--model"), a.indexOf("--model") + 4)).toEqual(["--model", "gpt-6.3-astra", "--effort", "medium"]);
    expect(a).not.toContain("--conversation");
    // the launcher records the thread itself, not team's made-up id
    expect(read(state + "/sessions.json").last.eng1).toBeUndefined();
    expect(team("eng1", { AGENT: "claude" }).status).toBe(0);
    expect(cmd()[0]).toBe("claude");
  });

  it.each(["", "Codex: none"])("the Codex default stands without a run count (%j)", line => {
    card();
    write(data("settings.json"), { workerHarness: "codex" });
    const r = team("eng1", {}, line);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("the brief has a Codex budget");
    expect(r.stderr).toMatch(/defaulting to AGENT=codex/);
    expect(cmd()[1]).toBe(`${CORE}/codex-member.mjs`);
  });

  it.each(["codex", "pm"])("a budget opens Claude with workerHarness %s and a Codex PM", workerHarness => {
    card();
    write(data("settings.json"), { workerHarness });
    const r = team("eng1", { RINGMASTER_PM_HARNESS: "codex" }, "Codex: 3 runs, medium\n");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("the brief has a Codex budget: Codex can't run Codex");
    expect(cmd()[0]).toBe("claude");
  });

  it("keeps shared effort on the automatic budget fallback", () => {
    card({ effort: "medium" });
    write(data("settings.json"), { workerHarness: "codex" });
    const r = team("eng1", {}, "Codex: 4 runs, medium");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("the brief has a Codex budget");
    expect(cmd()[0]).toBe("claude");
    expect(cmd()).toContain("medium");
  });

  it.each(["card", "env"])("a budget keeps an explicit Codex pick from %s", source => {
    if (source === "env") write(data("settings.json"), { workerHarness: "codex" });
    card(source === "card" ? { agent: "codex" } : {});
    const r = team("eng1", source === "env" ? { AGENT: "codex" } : {}, "Codex: 3 runs, medium\n");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[1]).toBe(`${CORE}/codex-member.mjs`);
  });

  it.each(["", "Codex: 1 run"])("CONTINUE=1 resumes the recorded Codex thread on its model and effort (%j)", line => {
    card();
    recorded({ agent: "codex", model: "gpt-6.3-astra", effort: "high" });
    const r = team("eng1", { CONTINUE: "1" }, line);
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a[1]).toBe(`${CORE}/codex-member.mjs`);
    expect(a.slice(a.indexOf("--conversation"), a.indexOf("--conversation") + 6)).toEqual(["--conversation", "th-9", "--model", "gpt-6.3-astra", "--effort", "high"]);
  });

  it("refuses a Claude or Gemini model, Max effort, WAIT and a member with no slot on a Codex card", () => {
    card({ agent: "codex" });
    for (const m of ["opus", "gemini-4-neon"]) {
      const r = team("eng1", { MODEL: m });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`MODEL=${m} isn't a Codex model, but the card asks for Codex`);
    }
    expect(team("eng1", { EFFORT: "max" }).stderr).toMatch(/Max effort isn't offered on Codex/);
    expect(team("eng1", { WAIT: "1" }).stderr).toMatch(/the card asks for Codex, and a Codex member has no WAIT/);
    expect(team("lev").stderr).toMatch(/the card asks for Codex, which runs only on a pool member/);
    expect(team("eng1", { AGENT: "gpt" }).stderr).toMatch(/isn't an agent here \(claude, agy or codex\)/);
  });
});
