// The harness core, run as the hooks and the CLI run it, against a scratch project: the shared setup of the
// test/harness-*.test.ts files (T126 split harness.test.ts into them). Every call gets its own env (see env()): nothing
// from the session running the tests (RINGMASTER_PM above all) reaches the scripts. Each file that imports this gets
// a fresh scratch project per test (the beforeEach below); `dir`, `repo` and `state` are live bindings to it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach } from "vitest";
import { teamPath } from "./fake-claude";

export const ROOT = path.resolve(__dirname, "../..");
export const CORE = ROOT + "/core";
export const BIN = ROOT + "/bin/ringmaster";
export let dir: string, repo: string, state: string;

/** A clean environment for a script: the scratch project, state, harness and machine config, and only `extra` on top. */
export function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  // nor the systemd unit the tests may run under (T327: GitHub's runner is a service, so its INVOCATION_ID read as the
  // watchdog's timer to a sync); a test that wants a unit sets it
  delete e.INVOCATION_ID; delete e.JOURNAL_STREAM;
  // the session and /tmp clean-up (sessions.mjs) the watchdog and team run look only at scratch copies, never the live ones
  // and the watchdog reads a quiet laptop (T298: the machine running the tests may be busy), unless a test says otherwise
  // and a sync here never reads or marks this machine's own feedback reports (T822)
  // a guard run here stands in for a real hook's, whose command sets this (T887): its refusals are logged
  const safe = { RINGMASTER_HOOK: "1", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", WATCHDOG_LOAD: "0 0 8", RINGMASTER_SORTER: "off", RINGMASTER_STATE_ROOT: dir + "/state-root" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", ...extra };
}
export const PM = { RINGMASTER_PM: "1" };
export function teamEnv(extra: Record<string, string> = {}) {
  return env({ PATH: teamPath(dir), CLAUDE_BIN: "claude", ...extra });
}
let fakeSession = 9_000_000;
/** A member's Claude running (T428: reply reads whether it runs from its process, not watch.json): a live Claude Code
 *  session file (this test's own process, by its start time) whose folder is the member's worktree. Linux /proc only. */
export function claudeRuns(member: string) {
  const start = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
  write(`${dir}/sessions/${fakeSession++}.json`, { pid: process.pid, cwd: `${repo}-team/${member}`, procStart: start });
}
/** A file in the project's data folder (.ringmaster/). */
export const data = (rel: string) => path.join(repo, ".ringmaster", rel);
export function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
export const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
export const config = (extra: Record<string, unknown> = {}) => write(path.join(repo, ".ringmaster/config.json"), { name: "proj", dataDir: ".ringmaster", ...extra });
/** Runs the Stop guard with a hook input; returns its block reason, or "" if it lets the turn end. */
export function guard(input: Record<string, unknown>, extra: Record<string, string> = PM) {
  const out = execFileSync("node", [CORE + "/pm-guard.mjs"], { input: JSON.stringify(input), env: env(extra), encoding: "utf8" });
  return out ? (JSON.parse(out).reason as string) : "";
}
/** A transcript whose last reply used `tokens` of context. */
export function transcript(tokens: number) {
  const f = path.join(dir, "t.jsonl");
  const line = (n: number) => JSON.stringify({ isSidechain: false, message: { role: "assistant", usage: { input_tokens: 4, cache_read_input_tokens: n - 1004, cache_creation_input_tokens: 1000 } } });
  fs.writeFileSync(f, [line(1000), JSON.stringify({ type: "user" }), line(tokens)].join("\n") + "\n");
  return f;
}
export const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" });

/** Every scratch project this file made: removed after each test (pass or fail), and again after the file, since a
 *  script's background job (a page build, a prune) can write into one after its test ended. A run killed before
 *  this teardown leaves its folder to the /tmp sweep (core/sessions.mjs, TEST_PREFIX). */
export const made: string[] = [];
const remove = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-"));
  made.push(dir);
  repo = dir + "/proj";
  state = dir + "/state";
  config();
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [], done: [] });
});
afterEach(() => remove(dir));
afterAll(() => made.forEach(remove));
