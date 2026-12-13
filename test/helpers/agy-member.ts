// The setup shared by the agy member tests (test/agy-member*.test.ts, T335 split agy-member.test.ts in two): a scratch
// project per test (the beforeEach below; `dir`, `repo`, `state`, `tree` and `fake` are live bindings to it), the agy
// stand-in (AGY_BIN) that runs the worktree's .agents/hooks.json as agy does and logs how it was run, and ways to call
// core/agy-member.mjs's hooks and commands.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

export const ROOT = path.resolve(__dirname, "../..");
export const CORE = ROOT + "/core";
export let dir: string, repo: string, state: string, tree: string, fake: string;

export function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("GIT_") && !k.startsWith("AGY") && k !== "REPORT_NAME") e[k] = v;
  // Keep the ordinary "claude" command in slot assertions, independent of the host installation.
  e.PATH = dir + "/claude-bin" + path.delimiter + e.PATH;
  delete e.CLAUDE_BIN;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", AGY_BIN: fake, FAKE_DIR: dir, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
export const data = (rel: string) => path.join(repo, ".ringmaster", rel);
export function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
export const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
export const lines = (file: string) => { try { return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
export const inbox = () => lines(data("inbox/eng2.jsonl"));
export const say = (kind: string, text: string, more: Record<string, unknown> = {}) => fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind, text, ...more }) + "\n");
export const transcript = () => dir + "/t.jsonl";
/** The transcript's newest model call at `tokens` of context, as agy writes it. */
export const step = (tokens: number, type = "PLANNER_RESPONSE") => fs.appendFileSync(transcript(), JSON.stringify({ step_index: lines(transcript()).length, type, input_tokens: 1000, cache_read_tokens: tokens - 1000, output_tokens: 10 }) + "\n");

/** One agy hook, as agy runs it: the event's input on stdin, in the worktree. */
export function hook(event: string, input: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const r = spawnSync("node", [CORE + "/agy-member.mjs", "hook", event], { env: env(extra), cwd: tree, encoding: "utf8", input: JSON.stringify({ hookEventName: event, conversationId: "conv-1", cwd: tree, transcriptPath: transcript(), workspacePaths: [tree], ...input }) });
  return JSON.parse(r.stdout || "null");
}
/** One launcher run, as the slot runs it. */
export function run(args: string[], extra: Record<string, string> = {}) {
  return spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng2", "--branch", "feature/t235-x", "--task", "tasks/T235-x.md", ...args], { env: env(extra), cwd: tree, encoding: "utf8", timeout: 30_000 });
}
export const agyRuns = () => lines(dir + "/agy-args.jsonl");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t235-"));
  repo = dir + "/proj"; state = dir + "/state"; fake = dir + "/bin/agy";
  write(dir + "/claude-bin/claude", "#!/bin/sh\nexit 1\n");
  fs.chmodSync(dir + "/claude-bin/claude", 0o755);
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
if (a[0] === "models") { console.log(fs.existsSync(D + "/models.txt") ? fs.readFileSync(D + "/models.txt", "utf8") : "Fetching available models...\\ngemini-4-hydrogen-high\\tH\\ngemini-4-hydrogen-xhigh\\tX\\ngemini-3.8-flash-low\\tL\\nclaude-opus-4-6-thinking\\tO"); process.exit(0); }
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
