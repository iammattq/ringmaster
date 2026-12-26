#!/usr/bin/env node
// A pool member on Google's Antigravity CLI (`agy`) instead of Claude Code (T235; the wiring was proved in T234). Every
// agy-specific part of a member is here, so a member on another agent can follow the same shape:
//
//   node core/agy-member.mjs run --name <n> --branch <b> --task <brief> [--conversation <id>] [--model <id>]
//        [--past-floor <decide id>] -- <prompt>
//        one turn, the command a slot runs (core/team.sh writes it into the assignment with AGENT=agy):
//        1. the allowance: `agy -p /usage`; under MIN_LEFT % of the weekly Gemini allowance left it refuses, reporting
//           the reset time to the PM (report.sh blocked), and runs nothing; unless the designer gave a one-off go
//           (T294, D-agyfloor): --past-floor <decide id>, the designer's yes this allowance week to a decide about the
//           floor (answeredDecide), lets this one start past it, once per id (pastFloor, under a lock), and the run's
//           resumes of its conversation on the same branch and brief with it;
//        2. the hooks: <worktree>/.agents/hooks.json, from core/settings/agy-hooks.json, written fresh each turn (the
//           member could have edited it) and kept out of git through the repo's info/exclude;
//        3. `agy -p <prompt> --output-format json --model <m> [--conversation <id>]` in the worktree, with
//           AGY_CLI_AUTO_COMPACT_OVERRIDE at the members' compactAt; the model, left out, is the newest Gemini version
//           at medium (or the next effort up) from `agy models`;
//        4. the heartbeat: a hook of this run must answer within HEARTBEAT_S seconds (SessionStart on a new
//           conversation, PreInvocation on a resume, which fires no SessionStart), else the checks didn't load: the run
//           is stopped and reported blocked;
//        5. the conversation id (agy picks it; it can't be set up front), recorded in the sessions registry as Claude's
//           session id is, with agent "agy": `ringmaster reply` resumes it with --conversation;
//        6. at the end: a run that ended with no done, question or blocked since it started is prompted once more, in
//           the same conversation and run (UNREPORTED_PROMPT, T239); still nothing, it is reported blocked, so the PM
//           hears (agy has no SendMessage; report.sh rings the doorbell for blocked and questions, the check-in for done).
//   node core/agy-member.mjs hook <Event>
//        the translation layer, run by agy for each hook in .agents/hooks.json: agy's hook input becomes Claude Code's,
//        Claude's hooks run unchanged (core/tool-guard.mjs, core/member-notes.mjs, core/member-cap.mjs), and their
//        answers become agy's:
//          PreToolUse      tool-guard; a deny stays a deny, no opinion becomes allow (in agy `{}` denies)
//          PreInvocation   (before each model call, so after each tool result) member-notes and member-cap as Claude's
//                          PostToolUse: their additionalContext goes in as a system message (injectSteps); after a
//                          compaction (a new CHECKPOINT in the transcript), member-cap as SessionStart/compact
//          Stop            member-notes's send-back (`block` becomes `continue`; the loop guard reads executionNum, since
//                          agy's continuationActive stays false); then, once or twice, a turn ending with nothing reported
//                          is sent back to finish or report
//          SessionStart    the heartbeat only (every event writes it)
//   node core/agy-member.mjs usage         the allowance, as the board reads it
//   node core/agy-member.mjs go <id>       whether <id> can be a go past the floor (`ringmaster team` asks before it assigns)
//   node core/agy-member.mjs resolve [--model <m>] [--effort <e>]   resolves a Gemini model + effort against `agy models`
//
// State: STATE/agy/<name>.json { run, conversation, transcript, event, at, checkpoint } (the heartbeat, and the last
// compaction seen), STATE/agy/usage.json { left, resets, at } (the last /usage read), STATE/agy/<name>.log (one line per run),
// <data>/agy-floor-goes.json { <decide id>: { member, branch, task, at, left, resets, conversation } } (each go used, T294).
// AGY_BIN names the agy program (tests use a stand-in); AGY_HEARTBEAT_S overrides the heartbeat wait.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { looksOf } from "./pm-agy.mjs";
import { ANSWERS, DATA, FEEDBACK, HARNESS, INBOX, LEDGER, MACHINE_FILE, PROJECT, QUEUE, STATE } from "./paths.mjs";
import { isLookNote, isUnknown, readLedger } from "./ledger.mjs";
import { isMain, localIso, readJson, writeJson } from "./queue-lib.mjs";
import { checkPress, ledgerWords } from "./press-sign.mjs";
import { entries, recordedFor, remember } from "./sessions.mjs";
import { SLOTS } from "./slots.mjs";
import { readsFeedbackFrom } from "./tool-guard.mjs";

const CORE = path.dirname(fileURLToPath(import.meta.url));
export const agyBin = () => process.env.AGY_BIN || "agy";
/** Below this share of the weekly Gemini allowance left, no run starts. */
export const MIN_LEFT = 30;
export const HEARTBEAT_S = () => Number(process.env.AGY_HEARTBEAT_S ?? 60);
/** When `agy models` can't be read. */
export const FALLBACK_MODEL = "gemini-4-neon-medium";
/** Sent back at most this many times in one run for ending with nothing reported. */
const UNREPORTED_MAX = 2;
const DIR = () => `${STATE}/agy`;
export const stateOf = (name) => `${DIR()}/${name}.json`;
export const usageFile = () => `${DIR()}/usage.json`;

/** agy's own transcript for a conversation. */
export const transcriptOf = (id, home = os.homedir()) => `${home}/.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript_full.jsonl`;

/** A member running on agy: its recorded conversation and transcript, or null (a Claude member, or none recorded).
 *  T428 (T427 fix 5): the agent is its current run's, never `last`'s, which can hold an older agy task while it runs
 *  Claude: the slot's running assignment (run.json) says which, else the registry's slot entry names the branch, and the
 *  record for that branch gives the conversation. An agy run with none recorded yet still reads as agy. */
export function agyOf(name) {
  const run = readJson(`${SLOTS}/${name}.run.json`, null);
  if (run) {
    if (!(run.cmd ?? []).some(c => String(c).includes("agy-member.mjs"))) return null;
    const r = recordedFor(name, run.branch);
    const sid = r?.agent === "agy" ? r.session ?? "" : "";
    return { conversation: sid, transcript: sid ? transcriptOf(sid) : "", model: run.model || (r?.agent === "agy" ? r.model ?? "" : "") };
  }
  const branch = entries().find(e => e.name === name && e.slot)?.branch;
  const r = branch ? recordedFor(name, branch) : null;
  if (r?.agent !== "agy" || !r.session) return null;
  return { conversation: r.session, transcript: transcriptOf(r.session), model: r.model ?? "" };
}

// ---- the translation layer ----

/** agy's file tools that write, and the argument naming the file. */
const WRITE_TOOLS = ["write_file", "write_to_file", "create_file"];
const EDIT_TOOLS = ["edit_file", "replace_file_content", "multi_replace_file_content", "apply_patch", "delete_file", "move_file"];
const PATH_KEYS = ["Path", "TargetFile", "AbsolutePath", "FilePath", "File", "file_path", "path", "Destination", "Source"];
/** agy's tools that only read, or keep its own plan (manage_task, update_steps): let through to the guard as they are.
 *  Any other tool (invoke_subagent, browser_*, send_command_input, generate_image, …) is refused. */
const READ_TOOLS = ["view_file", "read_file", "list_dir", "grep_search", "find_by_name", "codebase_search", "view_file_outline", "view_code_item", "search_web", "read_url_content", "command_status", "read_terminal", "trajectory_search", "read_resource", "list_resources", "manage_task", "update_steps", "task_boundary", "notify_user"];
/** agy's tool call ({ name, args }) as Claude Code's tool_name and tool_input: run_command is Bash, its file writes
 *  are Write and Edit (a patch names the file it touches, the `.agents/` one first if it has one). */
export function toolOf(call = {}) {
  const name = String(call.name ?? ""), args = call.args ?? {};
  // fails closed (the review of T235): what can't be read as a command or a file write is refused, not passed through
  if (name === "run_command") {
    const command = args.CommandLine ?? args.command;
    if (typeof command !== "string" || !command.trim()) return { refuse: "run_command came with no CommandLine, so the guard can't check it" };
    return { tool_name: "Bash", tool_input: { command, cwd: typeof args.Cwd === "string" ? args.Cwd : undefined } };
  }
  if (WRITE_TOOLS.includes(name) || EDIT_TOOLS.includes(name)) {
    const paths = PATH_KEYS.map(k => args[k]).filter(v => typeof v === "string" && v.trim());
    const text = Object.values(args).filter(v => typeof v === "string").join("\n");
    // a patch names its files in its headers ("*** Update File: x", "+++ b/x")
    const patched = [...text.matchAll(/^(?:\*\*\* (?:Add|Update|Delete|Move to) File:|\+\+\+ (?:b\/)?|--- (?:a\/)?)\s*(\S+)/gm)].map(m => m[1]).filter(f => f !== "/dev/null");
    const named = /(?:^|[\s"'*:])((?:\/|\.\/)?[^\s"']*\.agents\/[^\s"']*)/m.exec(text)?.[1];
    const all = [...paths, ...patched, ...(named ? [named] : [])];
    if (!all.length) return { refuse: `${name} came with no file path the guard can read` };
    return { tool_name: WRITE_TOOLS.includes(name) ? "Write" : "Edit", tool_input: { file_path: all.find(p => /(^|\/)\.agents(\/|$)/.test(p)) ?? all[0] } };
  }
  if (READ_TOOLS.includes(name)) return { tool_name: name, tool_input: args };
  return { refuse: `${name || "a tool with no name"} isn't one the harness knows (agy's commands, file writes and reads are), so it's refused` };
}

/** agy's hook input as Claude Code's, for `as` (the Claude event the hook is run as; agy's own by default). */
export function toClaude(input = {}, as = input.hookEventName) {
  const out = {
    hook_event_name: as,
    session_id: input.conversationId ?? "",
    cwd: input.cwd ?? input.workspacePaths?.[0] ?? process.cwd(),
    transcript_path: input.transcriptPath ?? (input.conversationId ? transcriptOf(input.conversationId) : ""),
  };
  if (input.toolCall) Object.assign(out, toolOf(input.toolCall));
  else if (as === "PreToolUse") out.refuse = "the tool call is missing from agy's hook input";
  // the loop guard: agy's continuationActive stayed false on the second Stop (T234); executionNum counts the stops
  if (as === "Stop") out.stop_hook_active = Number(input.executionNum ?? 0) > 0 || input.continuationActive === true;
  return out;
}

/** What Claude's hooks answered (their parsed stdout, one per hook) as agy's answer to `event`. */
export function fromClaude(event, outs = []) {
  const hs = outs.filter(Boolean);
  if (event === "PreToolUse") {
    // null is a guard that failed (crashed, hung, printed something that isn't JSON): fail closed
    if (!outs.length || outs.some(o => !o)) return { decision: "deny", reason: "the harness's guard didn't answer (it failed or timed out), so the call is refused; report.sh blocked if this repeats" };
    const deny = hs.map(o => o.hookSpecificOutput).find(h => h?.permissionDecision === "deny") ?? hs.find(o => o.decision === "block" || o.decision === "deny");
    if (deny) return { decision: "deny", reason: deny.permissionDecisionReason ?? deny.reason ?? "refused by the harness" };
    // no opinion: agy reads {} as a deny (T234 run 2), so everything not refused is allowed outright
    return { decision: "allow" };
  }
  if (event === "Stop") {
    const block = hs.find(o => o.decision === "block" || o.decision === "continue");
    return block ? { decision: "continue", reason: block.reason ?? "" } : {};
  }
  const notes = hs.map(o => o.hookSpecificOutput?.additionalContext).filter(t => typeof t === "string" && t);
  return notes.length ? { injectSteps: notes.map(systemMessage => ({ systemMessage: { systemMessage } })) } : {};
}

/** Runs one of Claude's hooks with a Claude hook input; its parsed stdout, or null. RINGMASTER_SLOT is left out: in a
 *  Claude member it lets member-notes end the Claude at done, and here the run ends by itself (and the slot's pid is
 *  this launcher, which must live to record the run). A hook that prints plain text (member-cap's PreCompact) is null. */
export function runClaudeHook(script, input, env = process.env) {
  const { RINGMASTER_SLOT: _s, ...rest } = env;
  const r = spawnSync("node", [`${CORE}/${script}`], { input: JSON.stringify(input), env: rest, encoding: "utf8", cwd: input.cwd || process.cwd(), timeout: 60_000 });
  try { return r.stdout?.trim() ? JSON.parse(r.stdout) : null; } catch { return null; }
}

/** Runs the guard (core/tool-guard.mjs, or `script`, a path) on a Claude hook input: its parsed answer ({} for no
 *  opinion) only when it exits 0 with empty or JSON output; null otherwise (crashed, timed out, killed, not JSON).
 *  It is an agy or Codex hook that calls it, so the guard logs its refusals (RINGMASTER_HOOK, T887). */
export function runGuard(input, env = process.env, { script = `${CORE}/tool-guard.mjs`, timeout = 30_000 } = {}) {
  const { RINGMASTER_SLOT: _s, ...rest } = env;
  const r = spawnSync("node", [script], { input: JSON.stringify(input), env: { ...rest, RINGMASTER_HOOK: "1" }, encoding: "utf8", cwd: input.cwd && fs.existsSync(input.cwd) ? input.cwd : process.cwd(), timeout, killSignal: "SIGKILL" });
  if (r.error || r.signal || r.status !== 0) return null;
  const o = r.stdout.trim();
  if (!o) return {};
  try { const v = JSON.parse(o); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** The newest compaction (CHECKPOINT step) in an agy transcript: its step_index, or -1. */
export function lastCheckpoint(file) {
  let lines = [];
  try { lines = fs.readFileSync(file, "utf8").split("\n"); } catch { return -1; }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"CHECKPOINT"')) continue;
    try { const j = JSON.parse(lines[i]); if (j.type === "CHECKPOINT") return Number(j.step_index ?? i); } catch {}
  }
  return -1;
}

/** The member's inbox lines (parsed). */
const inboxOf = (name) => { try { return fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
/** The member's report since `since` (ms): its newest done, question or blocked line, or null. `seen`, when given, is
 *  how many inbox lines there were at the start: the lines after those are the run's, whatever the wall clock did
 *  meanwhile (a step back on a loaded machine put a fresh line's `at` before `since`). */
export function reportedSince(name, since, seen) {
  const all = inboxOf(name), mine = Number.isInteger(seen) ? all.slice(seen) : all.filter(l => Date.parse(l.at) >= since);
  return mine.findLast(l => ["done", "question", "blocked"].includes(l.kind)) ?? null;
}
const seenFrom = env => { const n = Number(env.RINGMASTER_AGY_SEEN); return env.RINGMASTER_AGY_SEEN !== undefined && Number.isInteger(n) ? n : undefined; };

/** The member a hook runs for: RINGMASTER_AGY_NAME (the launcher sets it), else its worktree's folder. */
function hookName(input) {
  if (process.env.RINGMASTER_AGY_NAME) return process.env.RINGMASTER_AGY_NAME;
  const r = spawnSync("git", ["-C", input.cwd || process.cwd(), "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return path.basename(r.status === 0 ? r.stdout.trim() : input.cwd || process.cwd());
}

/** One agy hook: the heartbeat, then the translation. Returns agy's answer. */
export function hook(event, input, env = process.env) {
  const name = hookName(input);
  const st = readJson(stateOf(name), {});
  const beat = { ...st, run: env.RINGMASTER_AGY_RUN ?? "", conversation: input.conversationId ?? st.conversation ?? "", transcript: input.transcriptPath ?? st.transcript ?? "", event, at: new Date().toISOString() };
  writeJson(stateOf(name), beat);
  if (event === "PreToolUse") {
    const c = toClaude(input, "PreToolUse");
    if (c.refuse) return { decision: "deny", reason: `${c.refuse}. Use run_command for shell work and agy's file tools with a path.` };
    // a call that reaches the feedback intake goes to the guard as a Read of it, by its own tool's name or a command's own folder (T877)
    const looks = c.tool_name === "Bash" ? [c] : looksOf(input.toolCall.name, input.toolCall.args ?? {});
    if (looks.some(l => readsFeedbackFrom(l.tool_name, l.tool_input, c.tool_name === "Bash" && c.tool_input.cwd || ".", c.cwd))) Object.assign(c, { tool_name: "Read", tool_input: { file_path: FEEDBACK } });
    // the guard knows it's an agy member (its .agents/ refusal is for agy members only)
    return fromClaude(event, [runGuard(c, { ...env, RINGMASTER_AGY_NAME: name })]);
  }
  if (event === "PreInvocation") {
    const outs = [];
    // a compaction since the last call: member-cap's after-compaction note (the handoff, carry on); agy has no hook for it
    const cp = lastCheckpoint(beat.transcript);
    if (cp >= 0 && cp !== st.checkpoint) {
      writeJson(stateOf(name), { ...beat, checkpoint: cp });
      outs.push(runClaudeHook("member-cap.mjs", { ...toClaude(input, "SessionStart"), source: "compact" }, env));
    }
    // the PM's notes and the context cap's handoff ask, as Claude's PostToolUse gives them
    outs.push(runClaudeHook("member-notes.mjs", toClaude(input, "PostToolUse"), env));
    outs.push(runClaudeHook("member-cap.mjs", toClaude(input, "PostToolUse"), env));
    return fromClaude(event, outs);
  }
  if (event === "Stop") {
    const sent = fromClaude(event, [runClaudeHook("member-notes.mjs", toClaude(input, "Stop"), env)]);
    if (sent.decision) return sent;
    // a turn that ends with nothing reported: the slot would read free with the PM never told; send it back to finish
    const since = Date.parse(env.RINGMASTER_AGY_SINCE ?? "") || 0;
    if (since && Number(input.executionNum ?? 0) < UNREPORTED_MAX && !reportedSince(name, since, seenFrom(env))) {
      return { decision: "continue", reason: `You stopped without reporting. Your run ends when you stop, and nobody can message you until you report. Finish the task and report done (the role's steps: commit, the report, then report.sh done), or report.sh question or report.sh blocked with what you need.` };
    }
    return {};
  }
  return {};
}

/** The hooks file for a worktree, from core/settings/agy-hooks.json, its {{core}} the harness's core folder. */
export function hooksFor(core) {
  const raw = fs.readFileSync(`${CORE}/settings/agy-hooks.json`, "utf8");
  return JSON.parse(raw.replaceAll("{{core}}", core));
}

/** Writes <tree>/.agents/hooks.json and keeps .agents/ out of git (the repo's info/exclude, which every worktree
 *  shares). */
export function installHooks(tree, core) {
  fs.mkdirSync(`${tree}/.agents`, { recursive: true });
  fs.writeFileSync(`${tree}/.agents/hooks.json`, JSON.stringify(hooksFor(core), null, 2) + "\n");
  const r = spawnSync("git", ["-C", tree, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], { encoding: "utf8" });
  if (r.status !== 0) return;
  const ex = r.stdout.trim();
  let cur = "";
  try { cur = fs.readFileSync(ex, "utf8"); } catch {}
  if (!cur.split("\n").some(l => l.trim() === "/.agents/")) {
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    fs.appendFileSync(ex, `${cur && !cur.endsWith("\n") ? "\n" : ""}# agy members' hooks (ringmaster, T235)\n/.agents/\n`);
  }
}

// ---- the launcher ----

const AGY_EFFORTS = ["low", "medium", "high", "xhigh"];
const EFFORT_PREF = ["medium", "high", "xhigh", "max", "low"];
const EFFORT_RE = /-(low|medium|high|xhigh|max)$/;
const PREFERRED_VARIANT = "neon";
const verOf = (id) => (/^gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? "0").split(".").map(Number);
const variantRank = (id) => (new RegExp(`^gemini-\\d+(?:\\.\\d+)?-${PREFERRED_VARIANT}(?:-|$)`).test(id) ? 0 : 1);
const effortRank = (id) => { const i = EFFORT_PREF.indexOf(id.split("-").at(-1)); return i < 0 ? EFFORT_PREF.length : i; };

/** Model IDs listed by `agy models` (first column of each model line, skipping headers like "Fetching available models..."). */
export function parseModels(listing) {
  return String(listing ?? "").split("\n").map(l => l.trim().split(/\s+/)[0]).filter(id => /^[a-z][a-z0-9._-]*-[a-z0-9._-]+$/i.test(id));
}

/** `agy models`' default Gemini model (T408): the newest version (preferring Neon among same-version variants) at medium
 *  (e.g. gemini-4-neon-medium), or the next effort up when that variant has no medium. "" if none is listed. */
export function strongest(listing) {
  const ids = parseModels(listing).filter(id => /^gemini-/.test(id));
  return [...ids].sort((a, b) => {
    const [x, y] = [verOf(a), verOf(b)];
    return (y[0] - x[0]) || ((y[1] ?? 0) - (x[1] ?? 0)) || (variantRank(a) - variantRank(b)) || (effortRank(a) - effortRank(b));
  })[0] ?? "";
}

/** Resolves an optional agy `model` (full id or base id like "gemini-4-neon") and `effort` ("low"|"medium"|"high"|"xhigh")
 *  against `agy models`' output. Returns `{ model }` or `{ why }` on an unsupported effort or unknown model. */
export function resolveAgyModel(listing, { model = "", effort = "" } = {}) {
  const m = String(model ?? "").trim();
  const e = String(effort ?? "").trim().toLowerCase();
  if (e && !AGY_EFFORTS.includes(e)) {
    return { why: e === "max" ? "agy doesn't offer Max effort (available: low, medium, high, xhigh)" : `unknown effort "${effort}" (expected low, medium, high, or xhigh)` };
  }
  const ids = parseModels(listing);
  const geminis = ids.filter(id => /^gemini-/.test(id));
  const variantsOf = (base) => ids.filter(id => id.startsWith(`${base}-`) && EFFORT_RE.test(id) && !id.slice(base.length + 1).includes("-"));
  if (!m && !e) return { model: strongest(listing) || FALLBACK_MODEL };
  if (m && !e) {
    if (!ids.length) return { model: m };
    if (ids.includes(m)) return { model: m };
    const variants = variantsOf(m).sort((a, b) => effortRank(a) - effortRank(b));
    if (variants.length) return { model: variants[0] };
    return { why: `agy models doesn't list "${m}"` };
  }
  if (!m && e) {
    if (!ids.length) return { model: `${FALLBACK_MODEL.replace(EFFORT_RE, "")}-${e}` };
    const def = strongest(listing);
    if (!def) return { why: "agy models lists no Gemini models" };
    const base = def.replace(EFFORT_RE, "");
    const exact = `${base}-${e}`;
    if (ids.includes(exact)) return { model: exact };
    const [maj, min = 0] = verOf(def);
    const sameVer = geminis
      .filter(id => { const v = verOf(id); return v[0] === maj && (v[1] ?? 0) === min && id.endsWith(`-${e}`); })
      .sort((a, b) => variantRank(a) - variantRank(b))[0];
    if (sameVer) return { model: sameVer };
    const avail = variantsOf(base).map(id => id.split("-").at(-1));
    return { why: avail.length ? `agy models has no ${exact} (available for ${base}: ${avail.join(", ")})` : `agy models has no ${exact}` };
  }
  const base = m.replace(EFFORT_RE, "");
  const exact = `${base}-${e}`;
  if (!ids.length) return { model: exact };
  if (ids.includes(exact)) return { model: exact };
  const avail = variantsOf(base).map(id => id.split("-").at(-1));
  return { why: avail.length ? `agy models has no ${exact} (available for ${base}: ${avail.join(", ")})` : `agy models doesn't list "${exact}"` };
}

/** Directories a headless agy worker in `tree` needs outside its worktree sandbox via `--add-dir`:
 *  the worktree's git common dir (`.git` in the main checkout, never the main working tree), project `DATA`
 *  (briefs, reports, inbox, bell), Ringmaster `STATE`, `HARNESS`, and machine config dir. */
export function memberAddDirs(tree = process.cwd(), {
  data = DATA,
  state = STATE,
  harness = HARNESS,
  machineFile = MACHINE_FILE,
  gitCommonDir = null,
  exists = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
} = {}) {
  let common = gitCommonDir;
  if (common === null && tree) {
    const r = spawnSync("git", ["-C", tree, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
    common = r.status === 0 ? r.stdout.trim() : "";
  }
  const home = path.resolve(os.homedir());
  const tmp = path.resolve(os.tmpdir());
  const stateDir = state && path.basename(path.dirname(path.resolve(state))) === "ringmaster"
    ? path.dirname(path.resolve(state))
    : state;
  const configDir = machineFile ? path.dirname(path.resolve(machineFile)) : "";
  const treeAbs = tree ? path.resolve(tree) : "";
  const isInside = (root, target) => {
    if (!root || !target) return false;
    const rel = path.relative(root, target);
    return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
  };
  const candidates = [common, data, stateDir, harness, configDir];
  const out = [];
  const seen = new Set();
  for (const raw of candidates) {
    if (!raw) continue;
    const abs = path.resolve(raw);
    if (abs === "/" || abs === home || abs === tmp || abs === "/tmp") continue;
    if (treeAbs && (isInside(treeAbs, abs) || isInside(abs, treeAbs))) continue;
    if (seen.has(abs)) continue;
    if (!exists(abs)) continue;
    seen.add(abs);
    out.push(abs);
  }
  return out;
}

/** The agy command for one turn. */
export function command({ prompt, model, conversation, addDirs = [] }) {
  return [
    agyBin(), "-p", prompt, "--output-format", "json",
    ...(model ? ["--model", model] : []),
    ...(conversation ? ["--conversation", conversation] : []),
    ...addDirs.flatMap(d => ["--add-dir", d]),
  ];
}

/** `agy -p /usage`'s Gemini line: { left (percent), resets (ISO) }, or null if it reads otherwise. */
export function parseUsage(text) {
  const m = /^Gemini Models\s+Weekly Limit Remaining\s+(\d+(?:\.\d+)?)%\s+(\S+)/m.exec(String(text ?? ""));
  return m ? { left: Number(m[1]), resets: m[2] } : null;
}

/** The local time a reset reads as ("Thu Dec 3, 1:13 pm"). */
export const resetWords = (iso) => { const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/ (AM|PM)$/, (_, x) => ` ${x.toLowerCase()}`); };

/** Why no run may start on this allowance: a sentence for the PM, or null. An unreadable /usage refuses too: the
 *  allowance is the designer's own Google account. */
export function allowanceRefusal(usage, min = MIN_LEFT) {
  if (!usage) return `agy's /usage couldn't be read, so its weekly Gemini allowance is unknown: no agy run starts blind. Check \`agy -p /usage\` on the laptop.`;
  if (usage.left < min) return `agy's weekly Gemini allowance is at ${usage.left}% (under the ${min}% floor): no agy run starts until it resets, ${resetWords(usage.resets)}. Give the task to a Claude member, or wait for the reset. ${GO_HOW}`;
  return null;
}

// ---- the one-off go past the floor (T294, D-agyfloor) ----

/** Each go used: { <decide id>: { member, branch, task, at, left, resets, conversation } }, in the project's data folder. */
export const goesFile = () => `${DATA}/agy-floor-goes.json`;
/** How the PM gives the go, as the refusal says it. */
export const GO_HOW = "To run one start past the floor on the designer's word, ask them with a decide about the floor (ringmaster ask, with \"touch\": \"allowance\"), then start it with the id of their yes, given this allowance week: AGY_PAST_FLOOR=<id> AGENT=agy ringmaster team <member> <branch> <brief>. One start per decide; that run's resumes (same branch and brief) count as the start.";

/** The local day the allowance week a reset ends began on (the reset less 7 days), "YYYY-MM-DD"; "" if unreadable. */
export function weekStart(resets) {
  const t = Date.parse(resets ?? "");
  return Number.isFinite(t) ? localIso(new Date(t - 7 * 86_400_000)).slice(0, 10) : "";
}
/** A decide asks for this go: its title or question names the floor or the allowance. */
const ASKS_GO = /\b(floor|allowance)\b/i;
/** An answer that turns the go down. */
const REFUSES = /^\s*(no|not now)\b/i;

/** Whether decide `id` is the designer's go past the floor this allowance week: { answer } or { why }. It must be a
 *  decide (decided.md's line: not a look's notes, not backfilled, not superseded; else on the queue with the designer's
 *  answer on the board, answered now as far as the ledger knows), answered on or after the week's first day
 *  (weekStart; decided.md keeps days, so that whole day counts), its title or answer naming the floor or the allowance,
 *  and not answered No or Not now, and pressed with the designer's signature (T803). A board Question (Q-…) is never one: its answer is the PM's reply. */
export function answeredDecide(id, { resets, ledger = LEDGER, queue = QUEUE, answers = ANSWERS } = {}) {
  if (/^Q-/i.test(id)) return { why: `${id} is a board Question, whose answer is the PM's reply, not the designer's go. Ask the designer with a decide (ringmaster ask) and use its id` };
  let item = readLedger(ledger).flatMap(s => s.entries).findLast(x => x.id === id), day = item?.date, answer = item?.answer, queued;
  if (item) {
    if (isLookNote(item)) return { why: `${id} is a look's notes in decided.md, not a decide` };
    if (isUnknown(item)) return { why: `${id}'s answer in decided.md is unknown (backfilled), so it's no go` };
    if (item.supersededBy) return { why: `${id} in decided.md was superseded by ${item.supersededBy}` };
  } else {
    item = queued = (readJson(queue, {})?.decide ?? []).find(x => x?.id === id);
    if (!item) return { why: `${id} isn't a decide in the project's ledger (decided.md) or on its queue` };
    answer = String((readJson(answers, {}) ?? {})[id] ?? "").trim();
    if (!answer) return { why: `${id} is on the queue but the designer hasn't answered it` };
    day = localIso().slice(0, 10);
  }
  const from = weekStart(resets);
  if (!from) return { why: `the allowance week's start can't be read (no reset time), so ${id} can't be checked as this week's go` };
  if (!(day >= from)) return { why: `${id} was answered ${day}, before this allowance week began (${from}): a go is for the week it was given` };
  // the title and the answer, the two things decided.md keeps (core/answer.mjs records title ?? q), so a decide reads
  // the same on the queue and once recorded; the queue's question is left out, as the ledger loses it
  const title = String(item.title ?? item.q ?? ""), words = ledgerWords(answer); // its images' paths are nobody's words
  if (![title, words].some(t => ASKS_GO.test(t))) return { why: `${id} ("${title}", answered "${answer}") doesn't name the allowance or its floor: the go is a decide whose title or answer does, as decided.md keeps only those` };
  if (REFUSES.test(words)) return { why: `${id} was answered "${answer}", which turns the go down` };
  const press = checkPress("agy-member", { project: PROJECT, data: DATA, state: STATE }, { id, words, ...(queued ? { item: queued } : { title }) });
  if (!press.ok) return { why: press.why };
  // the ledger's day is only written down; the signature's own is what the designer signed
  const signed = press.at && localIso(new Date(press.at)).slice(0, 10);
  if (signed && signed < from) return { why: `${id} was signed ${signed}, before this allowance week began (${from}): a go is for the week it was given` };
  return { answer };
}

/** Runs `fn` holding the goes file's lock: a lockfile made with O_EXCL holding this holder's token, removed by its
 *  holder only while it still holds that token. One older than a minute is a dead run's: a waiter takes it over only
 *  while holding the break lock (`.break`, O_EXCL too), and only if, re-read inside it, the lock is still the same
 *  stale one; so two waiters can't both break it, nor one remove the lock the other has just taken. So two starts
 *  can't both use one id, and one's write can't drop another's. */
export function withGoesLock(fn, file = goesFile()) {
  const lock = `${file}.lock`, brk = `${lock}.break`, token = `${process.pid}-${crypto.randomUUID()}`;
  const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
  const stale = f => { try { return Date.now() - fs.statSync(f).mtimeMs > 60_000; } catch { return false; } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const until = Date.now() + 10_000; ;) {
    try { fs.writeFileSync(lock, token, { flag: "wx" }); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const seen = read(lock);
      if (seen !== null && stale(lock)) {
        // a break lock a waiter died holding is itself a minute old
        if (stale(brk)) fs.rmSync(brk, { force: true });
        try {
          fs.writeFileSync(brk, token, { flag: "wx" });
          try { if (read(lock) === seen && stale(lock)) fs.rmSync(lock, { force: true }); }
          finally { if (read(brk) === token) fs.rmSync(brk, { force: true }); }
          continue;
        } catch (b) { if (b.code !== "EEXIST") throw b; }
      }
      if (Date.now() > until) throw new Error(`the go log is locked (${lock}); try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return fn(); } finally { if (read(lock) === token) fs.rmSync(lock, { force: true }); }
}

/** Whether `id` can be a go past the floor on the allowance `usage`: null if so, else why not (no answered go this week,
 *  or used already). */
export function goRefusal(id, usage, file = goesFile()) {
  if (!String(id ?? "").trim()) return "no decide id given";
  const used = readJson(file, {})?.[id];
  if (used) return `${id} was used already (${used.member} on ${used.branch}, ${String(used.at).slice(0, 16).replace("T", " ")}): each answered decide is one start's go`;
  return answeredDecide(id, { resets: usage?.resets }).why ?? null;
}

/** The go a run takes past the floor: { id, resume } or { why }. A resume (`conversation`) of a run that started on a go,
 *  by the same member on the same branch and brief, is that same start; otherwise `id` must be an unused go
 *  (goRefusal), and is then marked used. Checked and written under the lock. */
export function pastFloor({ id, name, branch, task, conversation, usage, file = goesFile() }) {
  return withGoesLock(() => {
    const goes = readJson(file, {}) ?? {};
    if (conversation) {
      const prior = Object.entries(goes).find(([, g]) => g.member === name && g.conversation === conversation && g.branch === branch && g.task === task);
      if (prior) return { id: prior[0], resume: true };
    }
    if (!id) return { why: "" };
    const no = goRefusal(id, usage, file);
    if (no) return { why: no };
    writeJson(file, { ...goes, [id]: { member: name, branch, task, at: new Date().toISOString(), left: usage?.left ?? null, resets: usage?.resets ?? null, conversation: conversation || null } });
    return { id, resume: false };
  }, file);
}

/** Keeps the conversation a go's run is in, so its resumes count as the same start. */
function goConversation(id, conversation, file = goesFile()) {
  withGoesLock(() => {
    const goes = readJson(file, {}) ?? {};
    if (goes[id] && goes[id].conversation !== conversation) writeJson(file, { ...goes, [id]: { ...goes[id], conversation } });
  }, file);
}

/** Reads the allowance (`agy -p /usage`, no model call) and keeps it for the board. */
export function readUsage() {
  const r = spawnSync(agyBin(), ["-p", "/usage"], { encoding: "utf8", timeout: 60_000 });
  const u = parseUsage(r.stdout);
  if (u) writeJson(usageFile(), { ...u, at: new Date().toISOString() });
  return u;
}

/** The board's words for the allowance ("Gemini 72% left"), or "" when it was never read. */
export function allowanceWords(u = readJson(usageFile(), null)) {
  return u && Number.isFinite(u.left) ? `Gemini ${u.left}% left` : "";
}

const log = (name, entry) => { fs.mkdirSync(DIR(), { recursive: true }); fs.appendFileSync(`${DIR()}/${name}.log`, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); };
/** report.sh as the member (its inbox; blocked rings the PM's doorbell). */
function report(tree, name, kind, text) {
  const r = spawnSync("bash", [`${CORE}/report.sh`, kind, text], { cwd: tree, env: { ...process.env, REPORT_NAME: name }, encoding: "utf8" });
  console.log(`${name}: ${text}`);
  return r.status === 0;
}

/** Waits for this run's heartbeat (a hook naming `run`), the agy process's exit, or the deadline. "beat" | "exit" | "none". */
async function heartbeat(name, run, child, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
    if (readJson(stateOf(name), {})?.run === run) return "beat";
    if (child.exitCode !== null || child.signalCode !== null) return readJson(stateOf(name), {})?.run === run ? "beat" : "exit";
  }
  return readJson(stateOf(name), {})?.run === run ? "beat" : "none";
}

/** The hooks file's fingerprint: a regular file's sha256, else null (gone, or swapped for a link or a folder). */
export function hooksSum(file) {
  try { return fs.lstatSync(file).isFile() ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null; } catch { return null; }
}
export const HOOKS_CHECK_MS = () => Number(process.env.AGY_HOOKS_CHECK_MS ?? 2000);

/** Text every agy member's prompt ends with: what is different from the role file. */
export const AGY_NOTE = "You run on Antigravity (agy), headless, one run at a time: your run ends when you stop. You have no SendMessage: report.sh done, question and blocked are how the PM hears (the harness passes them on), so skip the role's \"send the PM one line\". A PM reply resumes this same conversation. Don't edit .agents/ (the harness's hooks). You can't start a subagent: for the role's self-review before done, answer its three questions yourself, say so in the report's ## Self-review, and list what that leaves unchecked.";

/** The prompt a run that ended with nothing reported gets, once, in the same run (T239). */
export const UNREPORTED_PROMPT = "Your run ended without a report, so the PM hasn't heard from you and your slot reads free. Report now, in this run: if the task is finished, commit, write the report, then report.sh done; if you need something, report.sh question or report.sh blocked with what you need; if work is left, do it and then report. Read your last progress line first (git log -1, your inbox) to see where you were.";

/** One run: a turn, and once more if it ends with nothing reported. Returns the exit code. */
export async function run({ name, branch, task, conversation, model, prompt, pastFloorId = "", tree = process.cwd(), core = CORE }) {
  const usage = readUsage();
  let no = allowanceRefusal(usage), go = null;
  // under the floor (an unreadable /usage never is: no run starts blind), the designer's one-off go (T294)
  if (no && usage) {
    const g = pastFloor({ id: pastFloorId, name, branch, task, conversation, usage });
    if (g.id) { go = g; no = null; log(name, { event: "past floor", go: g.id, resume: g.resume, usage }); }
    else if (g.why) no = `${no.replace(` ${GO_HOW}`, "")} The go past it was refused: ${g.why}. ${GO_HOW}`;
  } else if (pastFloorId && usage) log(name, { event: "go not needed", go: pastFloorId, usage });
  if (no) { log(name, { event: "refused", why: "allowance", usage, ...(pastFloorId ? { go: pastFloorId } : {}) }); report(tree, name, "blocked", no); return 5; }
  /** The conversation as the sessions registry keeps it, and a go's record, so its resumes are the same start. */
  const keep = (conv) => { remember(name, conv, branch, task, { agent: "agy", model }); if (go && !go.resume) goConversation(go.id, conv); };
  installHooks(tree, core);
  // the backstop behind the guard's .agents/ refusal (a regex can be got past): the hooks file as written, checked
  // while agy runs and when it exits; changed or gone, the run is stopped
  const hooksFile = `${tree}/.agents/hooks.json`, sum = hooksSum(hooksFile);
  if (!model) { const r = spawnSync(agyBin(), ["models"], { encoding: "utf8", timeout: 60_000 }); model = strongest(r.stdout) || FALLBACK_MODEL; }
  let limits = {};
  try { limits = JSON.parse(fs.readFileSync(`${CORE}/settings/context-limits.json`, "utf8")).members ?? {}; } catch {}
  const compactAt = limits.compactAt ?? 200_000;
  const since = new Date().toISOString(), seen = inboxOf(name).length;
  const addDirs = memberAddDirs(tree);
  /** One agy process: a prompt into the conversation `conv` (a new one when empty). { end } when the run was stopped
   *  (its exit code, already reported), else { code, result, id }. */
  const turn = async (text, conv) => {
    const runId = `${process.pid}-${Date.now()}`;
    const cmd = command({ prompt: text, model, conversation: conv, addDirs });
    log(name, { event: "start", conversation: conv || null, model, branch, usage });
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd: tree, stdio: ["ignore", "pipe", "inherit"], detached: true, // its own process group, so a stop reaches what agy started
      env: { ...process.env, RINGMASTER_AGY_NAME: name, RINGMASTER_AGY_RUN: runId, RINGMASTER_AGY_SINCE: since, RINGMASTER_AGY_SEEN: String(seen), AGY_CLI_AUTO_COMPACT_OVERRIDE: String(compactAt) },
    });
    let out = "";
    child.stdout.on("data", d => { out += d; });
    // a stop is for agy's whole process group: a command it left running in the background (one rewriting .agents/,
    // say) would otherwise outlive it. TERM, then KILL for whatever is left
    const group = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const stop = () => { group("SIGTERM"); setTimeout(() => group("SIGKILL"), 5000).unref(); };
    // and when agy exits by itself, what it left behind goes too (it would also hold agy's stdout open, so close never came)
    child.on("exit", stop);
    const exited = new Promise(r => child.on("close", (code, sig) => r(code ?? (sig ? 128 : 1))));
    let tampered = false;
    const watch = setInterval(() => { if (!tampered && hooksSum(hooksFile) !== sum) { tampered = true; stop(); } }, HOOKS_CHECK_MS());
    exited.then(() => clearInterval(watch));
    const tamperedEnd = async () => {
      await exited;
      const hb = readJson(stateOf(name), {});
      if (hb.run === runId && hb.conversation) keep(hb.conversation);
      log(name, { event: "stopped", why: "hooks changed", gone: hooksSum(hooksFile) === null });
      report(tree, name, "blocked", `${hooksFile} changed or vanished during the run, so the harness's checks can't be trusted: the run was stopped. A member never edits .agents/. Look at the worktree (git status, the last commands in agy's transcript) before resuming; the next start writes the hooks afresh.`);
      return { end: 6 };
    };
    const beat = await heartbeat(name, runId, child, HEARTBEAT_S());
    if (tampered) return tamperedEnd();
    if (beat !== "beat") {
      stop();
      await exited;
      log(name, { event: "refused", why: "no heartbeat", exited: beat === "exit" });
      report(tree, name, "blocked", `agy's hooks didn't answer (no heartbeat from .agents/hooks.json within ${HEARTBEAT_S()} s), so the harness's checks weren't running: the run was stopped${beat === "exit" ? " (agy had already exited)" : ""}. Check \`agy\` by hand in ${tree}.`);
      return { end: 4 };
    }
    const hb = readJson(stateOf(name), {});
    if (hb.conversation) keep(hb.conversation);
    const code = await exited;
    clearInterval(watch);
    if (tampered || hooksSum(hooksFile) !== sum) { tampered = true; return tamperedEnd(); }
    let result = {};
    try { result = JSON.parse(out.trim().split("\n").filter(Boolean).at(-1) ?? "{}"); } catch {}
    const id = result.conversation_id || hb.conversation;
    if (id && id !== hb.conversation) keep(id);
    log(name, { event: "exit", code, conversation: id, status: result.status ?? null, usage: result.usage ?? null });
    if (result.response) console.log(result.response);
    return { code, result, out, id };
  };
  let t = await turn(`${prompt}\n\n${AGY_NOTE}`, conversation);
  if (t.end !== undefined) return t.end;
  // T239 (PM review v0.16.0, finding 4: three T236 runs ended without a report): one more prompt into the same
  // conversation, in this run; a second miss ends it as before, reported blocked
  if (!reportedSince(name, Date.parse(since), seen) && t.id) {
    log(name, { event: "reprompt", conversation: t.id });
    t = await turn(UNREPORTED_PROMPT, t.id);
    if (t.end !== undefined) return t.end;
  }
  const { code, result, out } = t;
  if (!reportedSince(name, Date.parse(since), seen)) {
    report(tree, name, "blocked", `agy's run ended (exit ${code}${result.status ? `, ${result.status}` : ""}) without a done, question or blocked report. ${String(result.response ?? out).trim().slice(-300) || "No answer."} Resume it with ringmaster reply ${name} "<what to do>".`);
  }
  return code;
}

// ---- the command line ----

function flags(a) {
  const dd = a.indexOf("--");
  const o = {}, head = dd < 0 ? a : a.slice(0, dd);
  for (let i = 0; i < head.length; i += 2) o[head[i].replace(/^--/, "")] = head[i + 1];
  o.prompt = dd < 0 ? "" : a.slice(dd + 1).join(" ");
  return o;
}

if (isMain(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "hook") {
    let input = {};
    try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
    let out = {};
    // a broken translation must never become a silent allow: PreToolUse falls back to a deny
    try { out = hook(a[0] || input.hookEventName, input); } catch (e) { out = a[0] === "PreToolUse" ? { decision: "deny", reason: `the harness's guard failed (${e.message}); report.sh blocked if this repeats` } : {}; }
    process.stdout.write(JSON.stringify(out));
  } else if (cmd === "run") {
    const o = flags(a);
    if (!o.name || !o.branch || !o.prompt) { console.error("usage: agy-member.mjs run --name <n> --branch <b> --task <brief> [--conversation <id>] [--model <id>] [--past-floor <decide id>] -- <prompt>"); process.exit(2); }
    process.exitCode = await run({ name: o.name, branch: o.branch, task: o.task || "-", conversation: o.conversation || "", model: o.model || "", prompt: o.prompt, pastFloorId: o["past-floor"] || "", core: o.core || process.env.RINGMASTER_AGY_CORE || CORE });
  } else if (cmd === "usage") {
    const u = readUsage();
    console.log(u ? `${allowanceWords(u)} (resets ${resetWords(u.resets)})` : "agy's /usage couldn't be read");
    process.exit(u ? 0 : 1);
  } else if (cmd === "go") {
    const u = readUsage();
    const no = u ? goRefusal(a[0], u) : "agy's /usage couldn't be read, so the allowance week is unknown";
    if (no) { console.error(`AGY_PAST_FLOOR=${a[0] ?? ""} is no go: ${no}.`); process.exit(1); }
  } else if (cmd === "resolve") {
    const o = flags(a);
    const r = spawnSync(agyBin(), ["models"], { encoding: "utf8", timeout: 60_000 });
    const res = resolveAgyModel(r.status === 0 ? r.stdout : "", { model: o.model || "", effort: o.effort || "" });
    if (res.why) { console.error(res.why); process.exit(2); }
    console.log(res.model);
  } else { console.error("usage: agy-member.mjs run … | hook <Event> | usage | go <id> | resolve [--model <m>] [--effort <e>]"); process.exit(2); }
}
