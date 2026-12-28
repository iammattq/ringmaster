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
export const tokens = (n: number) => fs.appendFileSync(rollout(), JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: n, cached_input_tokens: n - 1000 } } } }) + "\n");

/** One launcher run, as the slot runs it. */
export function run(args: string[], extra: Record<string, string> = {}) {
  return spawnSync("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", "feature/t235-x", "--task", "tasks/T235-x.md", ...args], { env: cenv(extra), cwd: tree, encoding: "utf8", timeout: 30_000 });
}
/** One Codex hook, as Codex runs it: the event's input on stdin, in the worktree. */
export function hook(event: string, input: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const r = spawnSync("node", [CORE + "/codex-member.mjs", "hook", event], { env: cenv({ RINGMASTER_CODEX_NAME: "eng2", ...extra }), cwd: tree, encoding: "utf8", input: JSON.stringify({ hook_event_name: event, session_id: "thread-1", cwd: tree, transcript_path: rollout(), ...input }) });
  return JSON.parse(r.stdout || "null");
}
/** A fake PC for `ringmaster heavy` (T657): an ssh stand-in that runs the "remote" command in dir/pc (its home); the
 *  env that points heavy at it. STUB_PC=off: it doesn't answer. */
export function fakePc(): Record<string, string> {
  write(dir + "/bin/ssh", `#!/usr/bin/env bash
G=
while [ $# -gt 0 ]; do case "$1" in -o|-E|-p|-l) shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname 10.9.9.9"; exit 0; fi
if [ "$STUB_PC" = off ]; then echo "ssh: connect to host 10.9.9.9 port 22: Connection timed out" >&2; exit 255; fi
# as real ssh: none of the laptop side's GIT_ settings reach the PC (the launcher pins GIT_DIR for heavy's own git)
for v in $(compgen -e | grep '^GIT_'); do unset "$v"; done
cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*"
`);
  fs.chmodSync(dir + "/bin/ssh", 0o755);
  write(dir + "/pc/.ringmaster-pc.json", { gpu: "hardware", renderer: "Stub GPU", slots: 2 }); // provisioned
  return { HEAVY_SSH: dir + "/bin/ssh", RINGMASTER_PC: "pc-host", STUB_HOME: dir + "/pc", HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/heavy-state" };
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
  // gone), untrusted-pre (PreToolUse's alone gone), silent, dotcodex, dotcodex-late, dotcodex-empty; heavy (T657: does the work, asks for the PC job
  // FAKE_HEAVY; resumed with its result, keeps what it was told in heavy-seen.txt, then finishes, or reports blocked on
  // exit 75; FAKE_GITFILE: first points the worktree's .git file elsewhere; FAKE_BG: a shell line it leaves running), heavy-loop (asks for a PC job every turn);
  // T662: item (FAKE_PRE first, a call PreToolUse sees that leaves no item, as real Codex's refused tty command or
  // unappliable patch does; then FAKE_ITEM, started and completed, which no PreToolUse saw; then finishes). Its shell
  // items show the command wrapped in a shell, quoted, as real Codex's do
  write(codex, `#!/usr/bin/env node
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const a = process.argv.slice(2), D = process.env.FAKE_DIR;
const out = v => process.stdout.write(JSON.stringify(v) + "\\n");
if (a[0] === "--version") { console.log("codex-cli 0.0.1"); return; }
if (a.includes("app-server")) {
  fs.appendFileSync(D + "/codex-limits.jsonl", "{}\\n");
  const lim = fs.existsSync(D + "/limits.json") ? JSON.parse(fs.readFileSync(D + "/limits.json", "utf8")) : { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1900000000 } };
  let buf = "";
  process.stdin.on("data", d => { buf += d; for (let i; (i = buf.indexOf("\\n")) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id === 1) out({ id: 1, result: {} }); if (m.id === 2) out({ id: 2, result: { account: { planType: "pro" } } }); if (m.id === 3) out({ id: 3, result: { rateLimits: lim } }); } });
  return;
}
const prompt = fs.readFileSync(0, "utf8");
const resumed = a[1] === "resume", conv = resumed ? a[a.length - 2] : process.env.FAKE_SESSION || "thread-new";
const home = process.env.CODEX_HOME || "";
const displayFile = D + "/state/codex/activity/T235.json";
const display = fs.existsSync(displayFile) ? JSON.parse(fs.readFileSync(displayFile, "utf8")) : null;
fs.appendFileSync(D + "/codex-args.jsonl", JSON.stringify({ display, args: a, cwd: process.cwd(), prompt, home, tmpdir: process.env.TMPDIR ?? null, heavyLeft: process.env.RINGMASTER_CODEX_HEAVY_LEFT ?? null }) + "\\n");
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
const sq = s => "'" + s.split("'").join("'\\\\''") + "'";
const shell = command => { const o = call("PreToolUse", { tool_name: "Bash", tool_input: { command } }); if (o?.hookSpecificOutput?.permissionDecision !== "deny") out({ type: "item.completed", item: { id: "c" + ++item, type: "command_execution", command: "/bin/zsh -lc " + sq(command), status: "completed" } }); call("PostToolUse", { tool_name: "Bash", tool_input: { command }, tool_response: "" }); return o; };
const finish = () => shell("codex-finish <<'FINISH'\\nmessage: " + (process.env.FAKE_MESSAGE || "T235 step 1: the work") + "\\nfiles:\\n" + (process.env.FAKE_FILES ? process.env.FAKE_FILES.split(",") : touched).join("\\n") + "\\nreport:\\n# T235 report\\n\\nDid " + touched.join(", ") + ".\\n\\n## Self-review\\n1. Yes.\\nFINISH");
out({ type: "thread.started", thread_id: conv });
const ctx = o => o?.hookSpecificOutput?.additionalContext ?? "";
seen += ctx(call("SessionStart", { source: resumed ? "resume" : "startup" }));
seen += ctx(call("UserPromptSubmit", { prompt }));
work();
shell("git status");
if (process.env.FAKE_LOOK) fs.writeFileSync(D + "/look.txt", "codex: " + (fs.existsSync(".codex") ? "there" : "absent") + "\\nstatus: " + spawnSync("git", ["status", "--porcelain", "--", ".codex"], { encoding: "utf8" }).stdout + "\\n");
// T678 holds the first turn open until all the mixed project's notes are queued.
if (!resumed && process.env.FAKE_MIXED === "1") require(${JSON.stringify(__dirname + "/mixed-worker.cjs")});
if (mode === "nohooks") { out({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "no harness context" } }); out({ type: "turn.completed", usage: { input_tokens: 10 } }); return; }
// .codex/ during the run (T667): dotcodex makes one with something in it (FAKE_DOTCODEX: file, sub, link) and hangs;
// dotcodex-late an empty one that gets a file 400 ms later; dotcodex-empty is Codex's sandbox: an empty one while a
// shell command runs (400 ms), gone after, then the work as done does, with one left behind (FAKE_DOTCODEX_LEFT=1)
const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const hang = () => { fs.writeFileSync(D + "/silent.pid", String(process.pid)); setTimeout(() => {}, 60000); };
if (process.env.FAKE_DOTCODEX_CMD) shell(process.env.FAKE_DOTCODEX_CMD);
if (mode === "dotcodex") {
  const kind = process.env.FAKE_DOTCODEX || "file";
  fs.mkdirSync(kind === "sub" ? ".codex/rules" : ".codex", { recursive: true });
  if (kind === "file") fs.writeFileSync(".codex/hooks.json", "{}");
  if (kind === "sub") fs.writeFileSync(".codex/rules/x.rules", "");
  if (kind === "link") fs.symlinkSync("/etc/hosts", ".codex/config.toml");
  return hang();
}
if (mode === "dotcodex-late") { fs.mkdirSync(".codex"); nap(400); fs.writeFileSync(".codex/config.toml", ""); return hang(); }
if (mode === "dotcodex-empty") { fs.mkdirSync(".codex"); nap(400); fs.rmdirSync(".codex"); if (process.env.FAKE_DOTCODEX_LEFT) fs.mkdirSync(".codex"); }
if (mode === "extra") fs.writeFileSync("extra.txt", "not asked for\\n");
const heavyCmd = process.env.FAKE_HEAVY || "ringmaster heavy t235 --kind suite --on pc sh job.sh";
if (mode === "heavy-loop") fs.appendFileSync(D + "/heavy-asks.jsonl", JSON.stringify(shell(heavyCmd)) + "\\n");
if (mode === "heavy" && !seen.includes("The harness ran your PC job")) {
  if (process.env.FAKE_GITFILE) fs.writeFileSync(".git", "gitdir: " + process.env.FAKE_GITFILE + "\\n");
  fs.appendFileSync(D + "/heavy-asks.jsonl", JSON.stringify(shell(heavyCmd)) + "\\n");
  // something the turn leaves running (FAKE_BG, a shell line): in its process group, or out of it with setsid
  if (process.env.FAKE_BG) require("child_process").spawn("sh", ["-c", process.env.FAKE_BG], { stdio: "ignore" }).unref();
} else if (mode === "heavy") {
  fs.appendFileSync(D + "/heavy-seen.txt", seen);
  if (/Exit 75\\b/.test(seen)) shell("report.sh blocked 'PC down: the T235 tests'");
  else fs.appendFileSync(D + "/finish.jsonl", JSON.stringify(finish()) + "\\n");
}
if (mode === "item") { if (process.env.FAKE_PRE) call("PreToolUse", JSON.parse(process.env.FAKE_PRE)); const it = { id: "x1", ...JSON.parse(process.env.FAKE_ITEM) }; out({ type: "item.started", item: { ...it, status: "in_progress" } }); out({ type: "item.completed", item: { ...it, status: "completed" } }); fs.appendFileSync(D + "/finish.jsonl", JSON.stringify(finish()) + "\\n"); }
if (mode === "question") shell("report.sh question 'Which API?'");
if (["done", "dotcodex-empty", "extra", "failed-after", "moved"].includes(mode) || (mode === "late" && seen.includes("Your run ended without a report"))) fs.appendFileSync(D + "/finish.jsonl", JSON.stringify(finish()) + "\\n");
// someone else moves the branch while the worker runs (the stand-in isn't sandboxed)
if (mode === "moved") { fs.writeFileSync("other.txt", "x\\n"); spawnSync("git", ["add", "other.txt"]); spawnSync("git", ["commit", "-qm", "someone else"]); }
for (let n = 0; n < 5 && call("Stop", { stop_hook_active: n > 0 }).decision === "block"; n++);
if (mode === "failed" || mode === "failed-after") { out({ type: "turn.failed", error: { message: "You've hit your usage limit." } }); process.exit(1); }
done();
`);
  fs.chmodSync(codex, 0o755);
});
