#!/usr/bin/env node
// T528: what the tool guard costs a member per Write and per Edit. Since T518 the guard runs on every member file-tool
// call (core/settings/team-settings.json's PreToolUse matcher), a node start plus its checks each time. This times N
// hook calls of each, as the hook runs them (a new `node core/tool-guard.mjs`, the call's JSON on stdin), against a
// scratch project, beside two baselines that say where the time goes: a bare node start, and node loading the guard's
// modules without running a check. Prints at most 6 lines (a later bench's thread line keeps the last 6).
//
//   ringmaster heavy hook-timing --kind bench --on pc --later node scripts/hook-timing.mjs [N=50]
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const N = Number(process.argv[2]) || 50;
/** Over this median a call is slow enough to say so (the brief's line). */
const SLOW_MS = 150;
const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "core", "tool-guard.mjs");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hook-timing-"));
const repo = path.join(dir, "repo"), tasks = path.join(repo, ".ringmaster", "tasks");
fs.mkdirSync(path.join(repo, "src"), { recursive: true });
fs.mkdirSync(tasks, { recursive: true });
fs.writeFileSync(path.join(tasks, "T1-a-brief.md"), "# T1\n");
fs.writeFileSync(path.join(repo, "src", "a.ts"), "export const a = 1;\n");
const git = (...a) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("add", "-A"); git("commit", "-q", "-m", "a");

// a member's session and nothing of the session that runs this: no RINGMASTER_* of its own
// (so not RINGMASTER_HOOK either: the refusals it times aren't logged, T887)
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_")));
Object.assign(env, { RINGMASTER_PROJECT: repo, RINGMASTER_STATE: path.join(dir, "state"), RINGMASTER_HARNESS: path.join(dir, "h"), RINGMASTER_CONFIG: path.join(dir, "machine.json"), RINGMASTER_SLOT: "eng9" });

const file = path.join(repo, "src", "a.ts");
const call = (tool_name, tool_input) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd: repo });
const CASES = [
  ["Write", [GUARD], call("Write", { file_path: file, content: "export const a = 2;\n" })],
  ["Edit", [GUARD], call("Edit", { file_path: file, old_string: "1", new_string: "2" })],
  ["node start alone", ["-e", ""], ""],
  ["node + the guard's modules, no check", ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(GUARD).href)})`], ""],
];

/** One run's wall time in ms; throws if the guard refused or failed (a timing of the wrong path is no timing). */
function once([name, args, input]) {
  const t = process.hrtime.bigint();
  const r = spawnSync(process.execPath, args, { input, env, cwd: repo, encoding: "utf8" });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  if (r.status !== 0 || r.stdout.trim()) throw new Error(`${name}: exit ${r.status}, said ${JSON.stringify((r.stdout + r.stderr).slice(0, 300))}`);
  return ms;
}
const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

let code = 0;
try {
  for (const c of CASES) once(c); // one warm-up each: the first run reads everything from disk
  const med = {};
  for (const c of CASES) {
    const ms = Array.from({ length: N }, () => once(c)).sort((a, b) => a - b);
    med[c[0]] = at(ms, 0.5);
    console.log(`${c[0]}: median ${at(ms, 0.5).toFixed(0)} ms, p90 ${at(ms, 0.9).toFixed(0)} ms, min ${ms[0].toFixed(0)}, max ${ms.at(-1).toFixed(0)} (${N} calls)`);
  }
  const worst = Math.max(med.Write, med.Edit), start = med["node start alone"], load = med["node + the guard's modules, no check"];
  console.log(`${worst > SLOW_MS ? `OVER ${SLOW_MS} ms` : `under ${SLOW_MS} ms`}: of ${worst.toFixed(0)} ms, node's start ${start.toFixed(0)}, loading the guard ${Math.max(0, load - start).toFixed(0)}, its checks ${Math.max(0, worst - load).toFixed(0)}`);
} catch (e) { console.error(`hook-timing: ${e.message}`); code = 1; }
fs.rmSync(dir, { recursive: true, force: true });
process.exit(code);
