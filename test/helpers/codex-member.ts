// The Codex member tests' setup (test/codex-member.test.ts, test/codex-commit.test.ts): on top of
// test/helpers/agy-member.ts's scratch project, the codex stand-in (CODEX_BIN) and ways to run the launcher and its hooks.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach } from "vitest";
import { CORE, dir, env, write, lines, tree } from "./agy-member";

export let codex: string;
// HOME is the scratch one: ~/.codex is dir/home/.codex
export const cenv = (extra: Record<string, string> = {}) => env({ CODEX_BIN: codex, HOME: dir + "/home", ...extra });
export const runs = () => lines(dir + "/codex-args.jsonl");
export const hooksRun = () => lines(dir + "/codex-hooks.jsonl");
export const rollout = () => dir + "/rollout.jsonl";
/** The rollout's newest token_count at `tokens` of context, as Codex writes it. */
export const tokens = (n: number) => fs.appendFileSync(rollout(), JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, cached_input_tokens: n - 1000 } } } }) + "\n");

/** One launcher run, as the slot runs it. */
export function run(args: string[], extra: Record<string, string> = {}) {
  return spawnSync("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", "feature/t235-x", "--task", "tasks/T235-x.md", ...args], { env: cenv(extra), cwd: tree, encoding: "utf8", timeout: 30_000 });
}
/** One Codex hook, as Codex runs it: the event's input on stdin, in the worktree. */
export function hook(event: string, input: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const r = spawnSync("node", [CORE + "/codex-member.mjs", "hook", event], { env: cenv({ RINGMASTER_CODEX_NAME: "eng2", ...extra }), cwd: tree, encoding: "utf8", input: JSON.stringify({ hook_event_name: event, session_id: "thread-1", cwd: tree, transcript_path: rollout(), ...input }) });
  return JSON.parse(r.stdout || "null");
}
export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: env() }).trim();

beforeEach(() => {
  codex = dir + "/bin/codex";
  // the stand-in codex: app-server answers initialize, account/read and account/rateLimits/read (limits.json, or 20%
  // and 40% used); exec logs its run, then runs the trusted hooks of its CODEX_HOME's config.toml as Codex does
  // (SessionStart, UserPromptSubmit, shell calls' PreToolUse and PostToolUse, Stop until no hook blocks) and prints
  // thread.started, the answer, turn.completed. FAKE_MODE: done (does the work, codex-finish), late (finishes only when
  // re-prompted), question, extra (changes a file it doesn't name), failed, failed-after (finishes, then the turn
  // fails), moved (finishes, then someone else commits on the branch), nohooks, untrusted (its config's trust records
  // gone), untrusted-pre (PreToolUse's alone gone), silent, dotcodex
  write(codex, `#!/usr/bin/env node
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const a = process.argv.slice(2), D = process.env.FAKE_DIR;
const out = v => process.stdout.write(JSON.stringify(v) + "\\n");
if (a.includes("app-server")) {
  fs.appendFileSync(D + "/codex-limits.jsonl", "{}\\n");
  const lim = fs.existsSync(D + "/limits.json") ? JSON.parse(fs.readFileSync(D + "/limits.json", "utf8")) : { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1900000000 } };
  let buf = "";
  process.stdin.on("data", d => { buf += d; for (let i; (i = buf.indexOf("\\n")) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id === 1) out({ id: 1, result: {} }); if (m.id === 2) out({ id: 2, result: { account: { planType: "pro" } } }); if (m.id === 3) out({ id: 3, result: { rateLimits: lim } }); } });
  return;
}
const prompt = fs.readFileSync(0, "utf8");
const resumed = a[1] === "resume", conv = resumed ? a[a.length - 2] : "thread-new";
const home = process.env.CODEX_HOME || "";
fs.appendFileSync(D + "/codex-args.jsonl", JSON.stringify({ args: a, cwd: process.cwd(), prompt, home, tmpdir: process.env.TMPDIR ?? null }) + "\\n");
const mode = process.env.FAKE_MODE || "ok";
if (mode === "silent") { fs.writeFileSync(D + "/silent.pid", String(process.pid)); setTimeout(() => {}, 60000); return; }
// what the model is told: stdin, and the context SessionStart and UserPromptSubmit add; it does each "DO: touch <f>" it sees
let seen = prompt;
const touched = [];
const work = () => { for (const m of seen.matchAll(/DO: touch (\\S+)/g)) if (!touched.includes(m[1])) { touched.push(m[1]); fs.appendFileSync(D + "/tool-calls.jsonl", JSON.stringify({ touch: m[1] }) + "\\n"); fs.writeFileSync(m[1], "made by " + conv + "\\n"); } };
const done = () => { out({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "finished" } }); out({ type: "turn.completed", usage: { input_tokens: 10 } }); };
// Codex's hooks: the ones in $CODEX_HOME/config.toml (hooks.<Event> = [{ hooks = [{ ... command = "..." }] }]), each
// run only with its trust record there (hooks.state."<file>:<event>:0:0".trusted_hash), as Codex 0.177.3 does without
// --dangerously-bypass-hook-trust
const hooks = {};
if (mode !== "nohooks") {
  let cfg = ""; try { cfg = fs.readFileSync(path.join(home, "config.toml"), "utf8"); } catch {}
  if (mode === "untrusted") cfg = cfg.split("\\n").filter(l => !l.startsWith("hooks.state.")).join("\\n");
  if (mode === "untrusted-pre") cfg = cfg.split("\\n").filter(l => !l.includes(":pre_tool_use:0:0")).join("\\n");
  const label = { SessionStart: "session_start", UserPromptSubmit: "user_prompt_submit", PreToolUse: "pre_tool_use", PostToolUse: "post_tool_use", PostCompact: "post_compact", Stop: "stop" };
  for (const m of cfg.matchAll(/^hooks\\.(\\w+) = .*?command = ("(?:[^"\\\\]|\\\\.)*")/gm)) {
    const key = JSON.stringify(path.join(home, "config.toml") + ":" + label[m[1]] + ":0:0");
    if (cfg.includes("hooks.state." + key + ".trusted_hash = \\"sha256:")) hooks[m[1]] = JSON.parse(m[2]);
  }
}
const call = (ev, extra = {}) => { if (!hooks[ev]) return {}; const r = spawnSync("sh", ["-c", hooks[ev]], { encoding: "utf8", input: JSON.stringify({ hook_event_name: ev, session_id: conv, cwd: process.cwd(), transcript_path: D + "/rollout.jsonl", ...extra }) }); const o = JSON.parse(r.stdout || "{}"); fs.appendFileSync(D + "/codex-hooks.jsonl", JSON.stringify({ ev, o }) + "\\n"); return o; };
// a shell call the guard let through runs, and is in the stream as a command_execution item
let item = 0;
const shell = command => { const o = call("PreToolUse", { tool_name: "Bash", tool_input: { command } }); if (o?.hookSpecificOutput?.permissionDecision !== "deny") out({ type: "item.completed", item: { id: "c" + ++item, type: "command_execution", command, status: "completed" } }); call("PostToolUse", { tool_name: "Bash", tool_input: { command }, tool_response: "" }); return o; };
const finish = () => shell("codex-finish <<'FINISH'\\nmessage: " + (process.env.FAKE_MESSAGE || "T235 step 1: the work") + "\\nfiles:\\n" + (process.env.FAKE_FILES ? process.env.FAKE_FILES.split(",") : touched).join("\\n") + "\\nreport:\\n# T235 report\\n\\nDid " + touched.join(", ") + ".\\n\\n## Self-review\\n1. Yes.\\nFINISH");
out({ type: "thread.started", thread_id: conv });
const ctx = o => o?.hookSpecificOutput?.additionalContext ?? "";
seen += ctx(call("SessionStart", { source: resumed ? "resume" : "startup" }));
seen += ctx(call("UserPromptSubmit", { prompt }));
work();
shell("git status");
if (mode === "nohooks") { out({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "no harness context" } }); out({ type: "turn.completed", usage: { input_tokens: 10 } }); return; }
if (mode === "dotcodex") { fs.mkdirSync(".codex", { recursive: true }); fs.writeFileSync(D + "/silent.pid", String(process.pid)); setTimeout(() => {}, 60000); return; }
if (mode === "extra") fs.writeFileSync("extra.txt", "not asked for\\n");
if (mode === "question") shell("report.sh question 'Which API?'");
if (["done", "extra", "failed-after", "moved"].includes(mode) || (mode === "late" && seen.includes("Your run ended without a report"))) fs.appendFileSync(D + "/finish.jsonl", JSON.stringify(finish()) + "\\n");
// someone else moves the branch while the worker runs (the stand-in isn't sandboxed)
if (mode === "moved") { fs.writeFileSync("other.txt", "x\\n"); spawnSync("git", ["add", "other.txt"]); spawnSync("git", ["commit", "-qm", "someone else"]); }
for (let n = 0; n < 5 && call("Stop", { stop_hook_active: n > 0 }).decision === "block"; n++);
if (mode === "failed" || mode === "failed-after") { out({ type: "turn.failed", error: { message: "You've hit your usage limit." } }); process.exit(1); }
done();
`);
  fs.chmodSync(codex, 0o755);
});
