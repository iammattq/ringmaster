#!/usr/bin/env node
// A pool member on OpenAI's Codex CLI (`codex exec`) instead of Claude Code (T645), on core/agy-member.mjs's shape, run
// in Codex's sandbox with the launcher doing the commit (T656, Option A of private/tasks/reports/T645-codex-options.md):
//
//   node core/codex-member.mjs run --name <n> --branch <b> --task <brief> [--conversation <id>] [--model <id>]
//        [--effort <e>] -- <prompt>
//        one turn, the command a slot runs (core/team.sh writes it into the assignment with AGENT=codex):
//        1. the allowance (D-T645floor: no floor): `codex app-server`'s rate limits; a start is refused only when Codex
//           itself reports a window used up (100%), with its reset; limits that can't be read don't stop a start;
//        2. no <worktree>/.codex/: a project config there could load hooks or settings of the member's own;
//        3. the worktree on its branch: its real path, branch and head recorded (STATE/codex/<name>.start.json), the
//           commit's baseline;
//        4. the worker's own CODEX_HOME (STATE/codex/home/<name>, core/codex-worker-config.mjs), rewritten: the sandbox
//           (workspace-write, network off, only the worktree and the member's scratch folder writable), approvals
//           never, web search off, no MCP servers, features off, and the harness's hooks, trusted by their hash, with no
//           --dangerously-bypass-hook-trust; nothing of ~/.codex loads but a copy of auth.json;
//        5. `codex exec [resume <id>] --json --ignore-rules -` in the worktree with the safety settings again as -c, and
//           no task on stdin (STDIN_PROMPT): the task waits in STATE/codex/<name>.prompt.json for this run's first
//           SessionStart or UserPromptSubmit hook, which hands it over as context, so a run whose hooks didn't load has
//           nothing to do; the prompt starts with where the branch is (its head and git status);
//        6. the heartbeat: a hook of this run must answer within HEARTBEAT_S seconds, else the checks didn't load: the
//           run is stopped and reported blocked;
//        7. the conversation id (thread.started's thread_id, or the hooks' session_id), recorded in the sessions registry
//           with agent "codex", its model and effort: `ringmaster reply` resumes it (`codex exec resume <id>`);
//        8. while it runs, a <worktree>/.codex/ appearing stops it;
//        9. a finish: the worker's codex-finish (a commit message, its files, its report), recorded by the PreToolUse hook
//           for this run. Once codex has exited cleanly, the launcher checks the worktree against the start (same branch
//           and head, the changed files exactly those asked for, all inside the worktree), commits them
//           (core/codex-commit.mjs: git update-ref with the old head), writes and commits the report in the tasks
//           folder's repo, then report.sh done, so the board gets the new hash. A question, blocked, a failed or stopped
//           run, a crash and the re-prompt never commit;
//       10. at the end: a run that ended with no done, question, blocked or finish since it started is prompted once
//           more, in the same conversation; still nothing, it is reported blocked.
//   node core/codex-member.mjs hook <Event>
//        Codex's hook input is Claude Code's shape already (session_id, transcript_path, cwd, tool_name, tool_input), so
//        Claude's hooks run nearly as they are. Codex runs hooks outside the sandbox, so they can write the inbox:
//          PreToolUse    report.sh (progress, question, blocked: filed for the worker; done: refused, use codex-finish) and
//                        codex-finish (checked against the worktree, then recorded) are the harness's; the shell and
//                        apply_patch go to core/codex-guard.mjs, then core/tool-guard.mjs (pm-codex's codexGuard: a
//                        patch's files are checked as Write/Edit); every other tool is denied
//          PostToolUse   member-notes and member-cap (its context ask reads the rollout's token_count); after a compaction
//                        (PostCompact, which can't add context itself), member-cap's after-compaction note
//          SessionStart  the heartbeat; member-notes's stop relay; a compact start gives member-cap's note
//          Stop          member-notes's send-back; then, twice at most per run, a turn ending with nothing reported is sent
//                        back to finish or report
//   node core/codex-member.mjs usage       the allowance, as the board reads it
//
// State: STATE/codex/<name>.json { run, conversation, transcript, event, at, compacted, stops } (the heartbeat),
// STATE/codex/<name>.finish.json (the run's finish request), STATE/codex/usage.json { limits, at } (the last read),
// STATE/codex/<name>.log (one line per run event).
// CODEX_BIN names the codex program (tests use a stand-in); CODEX_HEARTBEAT_S overrides the heartbeat wait.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INBOX, PROJECT, STATE, TASKS } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { entries, recordedFor, remember } from "./sessions.mjs";
import { SLOTS } from "./slots.mjs";
import { reportedSince, resetWords, runClaudeHook, runGuard } from "./agy-member.mjs";
import { codexGuard } from "./pm-codex.mjs";
import { lex, memberGuard } from "./codex-guard.mjs";
import { DISABLED, HOOK_EVENTS, safety, toml, writeHome } from "./codex-worker-config.mjs";
import { cleanPath, commitFiles, finishRefusal, git, gitAt, start as startOf } from "./codex-commit.mjs";
import { branchCodes } from "./board/origins.mjs";
import { leadingId } from "./stats.mjs";
import { codexLimits, findCodex, machine } from "./board/usage-collect.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
const CORE = path.dirname(SCRIPT);
export const codexBin = () => process.env.CODEX_BIN || "codex";
export const HEARTBEAT_S = () => Number(process.env.CODEX_HEARTBEAT_S ?? 60);
export const DEFAULT_MODEL = "gpt-6.3-astra";
export const DEFAULT_EFFORT = "medium";
export const EFFORTS = ["low", "medium", "high", "xhigh"];
export { DISABLED };
export const EVENTS = Object.keys(HOOK_EVENTS);
const UNREPORTED_MAX = 2;
const DIR = () => `${STATE}/codex`;
export const stateOf = (name) => `${DIR()}/${name}.json`;
export const usageFile = () => `${DIR()}/usage.json`;
/** This run's instructions, kept for its hooks to hand over (the prompt on stdin carries none). */
const promptFile = (name) => `${DIR()}/${name}.prompt.json`;
/** What codex reads on stdin: no task. The task comes only as the hooks' context, so a run whose hooks didn't load has
 *  nothing to do (and the heartbeat stops it). */
export const STDIN_PROMPT = "Ringmaster runs you. This turn's instructions come in the Ringmaster harness's context with this message, not here. If you see no instructions from the Ringmaster harness, its hooks didn't load: make no tool calls, change nothing, and answer only: no harness context.";
/** The instructions for run `run`, once: the first of SessionStart and UserPromptSubmit takes them. */
function takePrompt(name, run) {
  const p = readJson(promptFile(name), null);
  if (!run || p?.run !== run) return null;
  fs.rmSync(promptFile(name), { force: true });
  return { hookSpecificOutput: { additionalContext: `Your instructions for this turn, from the Ringmaster harness:\n\n${p.text}` } };
}

/** The worker's own CODEX_HOME and its scratch folder (the one writable place besides the worktree). */
export const homeOf = (name) => `${DIR()}/home/${name}`;
export const scratchOf = (name, env = process.env) => path.join(env.RINGMASTER_TMP || "/tmp/ringmaster", path.basename(PROJECT), name);
/** The worktree as the run started (the commit's baseline) and the run's finish request. */
export const startFile = (name) => `${DIR()}/${name}.start.json`;
export const finishFile = (name) => `${DIR()}/${name}.finish.json`;

/** A member running on Codex: its recorded conversation, transcript and model, or null (as agy-member's agyOf). */
export function codexOf(name) {
  const st = readJson(stateOf(name), {}) ?? {};
  const transcriptFor = (id) => (id && st.conversation === id ? st.transcript ?? "" : "");
  const run = readJson(`${SLOTS}/${name}.run.json`, null);
  if (run) {
    if (!(run.cmd ?? []).some(c => String(c).includes("codex-member.mjs"))) return null;
    const r = recordedFor(name, run.branch);
    const sid = r?.agent === "codex" ? r.session ?? "" : "";
    return { conversation: sid, transcript: transcriptFor(sid), model: run.model || (r?.agent === "codex" ? r.model ?? "" : "") };
  }
  const branch = entries().find(e => e.name === name && e.slot)?.branch;
  const r = branch ? recordedFor(name, branch) : null;
  if (r?.agent !== "codex" || !r.session) return null;
  return { conversation: r.session, transcript: transcriptFor(r.session), model: r.model ?? "" };
}

// ---- the hooks ----

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
const inboxCount = (name) => { try { return fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
const seenFrom = env => { const n = Number(env.RINGMASTER_CODEX_SEEN); return env.RINGMASTER_CODEX_SEEN !== undefined && Number.isInteger(n) ? n : undefined; };

/** Claude hooks' additionalContext, joined, as Codex's answer to `event` ({} when none). */
export function context(event, outs) {
  const notes = outs.filter(Boolean).map(o => o.hookSpecificOutput?.additionalContext).filter(t => typeof t === "string" && t);
  return notes.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: notes.join("\n\n") } } : {};
}

// ---- the harness's own commands in a worker's shell: report.sh and codex-finish ----

/** How a worker finishes, in the words its refusals and its note give. */
export const FINISH_HOW = `Finish with codex-finish, run alone, its request in a heredoc:
codex-finish <<'FINISH'
message: <the commit's subject line>
<the rest of the commit message, if any>
files:
<each path you changed, added or deleted, one per line, relative to the worktree>
report:
<your task report, Markdown, as the role describes it, with its ## Self-review>
FINISH`;

/** A word's text when it is plain text, else null. */
const literal = w => (w?.parts ?? []).every(p => p.s !== undefined) ? w.parts.map(p => p.s).join("") : null;
const BAD_FINISH = (why) => ({ bad: `${why}\n${FINISH_HOW}` });

/** A codex-finish request's { message, files, report }, or { bad }. */
export function finishRequest(src) {
  const lines = String(src).replace(/\r/g, "").split("\n");
  const m = /^\s*codex-finish\s*<<-?\s*(['"]?)([A-Za-z_]\w*)\1\s*$/.exec(lines[0]);
  if (!m) return BAD_FINISH("codex-finish takes its request as a heredoc, alone in the command.");
  const end = lines.findIndex((l, i) => i > 0 && l.replace(/^\t+/, "") === m[2]);
  if (end < 0 || lines.slice(end + 1).some(l => l.trim())) return BAD_FINISH("codex-finish's heredoc must end the command.");
  const body = lines.slice(1, end);
  const files = body.indexOf("files:"), rep = files < 0 ? -1 : body.indexOf("report:", files + 1);
  if (!/^message:/.test(body[0] ?? "") || files < 0) return BAD_FINISH("The request starts with message: and has a files: line.");
  const message = [body[0].slice(8), ...body.slice(1, files)].join("\n").trim();
  if (!message) return BAD_FINISH("The commit message is empty.");
  return { finish: { message, files: body.slice(files + 1, rep < 0 ? undefined : rep).map(l => l.trim()).filter(Boolean), report: rep < 0 ? "" : body.slice(rep + 1).join("\n").trim() } };
}

/** The harness's own command in a shell call: { report, text }, { finish }, { bad }, or null when it is neither. */
export function harnessCall(command) {
  const src = String(command ?? "");
  if (/(^|[\s;&|(])codex-finish(\s|$)/m.test(src)) return finishRequest(src);
  const segs = lex(src);
  const first = seg => { const w = seg.filter(x => !x.op); const k = ["bash", "sh"].includes(literal(w[0])) ? 1 : 0; return { w, k }; };
  // the command word by its file name only (~/.local/share/ringmaster/current/core/report.sh, as the role writes it, is
  // $HOME and a path to the lexer): the hook files the report itself, so the path is never run
  const tail = w => { const p = w?.parts?.at(-1); return p?.s !== undefined ? path.basename(p.s) : ""; };
  const at = segs.findIndex(seg => { const { w, k } = first(seg); return tail(w[k]) === "report.sh"; });
  if (at < 0) return null;
  if (segs.length !== 1) return { bad: "Run report.sh alone, as the whole command (no ;, &&, | or second line)." };
  const { w, k } = first(segs[0]);
  const words = w.map((x, i) => i === k ? "report.sh" : literal(x));
  if (words.some(x => x === null) || segs[0].some(x => x.op)) return { bad: "Give report.sh its text plainly, in quotes: no variables, command output or redirections." };
  return { report: words[k + 1] ?? "", text: words.slice(k + 2).join(" ").trim() };
}

/** The harness's answer to its own command: report.sh filed for the worker (Codex runs hooks outside the sandbox, so
 *  this one writes the inbox), codex-finish checked against the worktree and recorded for this run. Always a deny: the
 *  shell never runs it. */
function harnessAnswer(call, name, run, env) {
  if (call.bad) return deny(call.bad);
  if (call.finish) {
    const held = readJson(finishFile(name), null);
    if (held?.run === run && held.held) return deny(`You reported ${held.held} in this run, so it can't finish too: end your turn and wait for the PM's answer, which resumes this conversation.`);
    const at = readJson(startFile(name), null);
    if (!at?.tree) return deny("The harness has no record of this run's start, so it can't take a finish. report.sh blocked \"no start record\".");
    const why = finishRefusal(at, call.finish.files);
    if (why) return deny(`Finish not recorded: ${why}. Fix that (or name the right files) and run codex-finish again.`);
    writeJson(finishFile(name), { run, ...call.finish, at: new Date().toISOString() });
    return deny("Finish recorded. End your turn now and change nothing more: once you stop, the harness checks the worktree, commits these files, commits your report and reports done. You'll be told the new commit if you're resumed.");
  }
  if (call.report === "done") return deny(`report.sh done isn't run by a Codex worker: the harness commits and reports done after you finish. ${FINISH_HOW}`);
  if (!["progress", "question", "blocked"].includes(call.report)) return deny(`report.sh ${call.report} isn't open to a Codex worker: report.sh progress, question or blocked "<text>", or codex-finish to finish.`);
  if (!call.text) return deny(`Say what happened: report.sh ${call.report} "<text>".`);
  const r = reportSh(env.RINGMASTER_CODEX_TREE || process.cwd(), name, call.report, call.text);
  if (r.status !== 0) return deny(`report.sh ${call.report} failed: ${String(r.stderr || r.stdout).trim().slice(0, 300)}`);
  // a question or blocked holds this run's finish: one recorded before is dropped, and none is taken after
  if (call.report !== "progress") writeJson(finishFile(name), { run, held: call.report, at: new Date().toISOString() });
  return deny(call.report === "progress" ? "Progress line filed for you (the shell didn't run it). Carry on." : `Your ${call.report} went to the PM (the harness filed it; the shell didn't run it). End your turn now: the PM's answer resumes this conversation.`);
}

/** One Codex hook: the heartbeat, then the event's work. Returns Codex's answer. */
export function hook(event, input, env = process.env, { guard = runGuard, claudeHook = runClaudeHook } = {}) {
  const name = env.RINGMASTER_CODEX_NAME || path.basename(input.cwd || process.cwd());
  const st = readJson(stateOf(name), {}) ?? {};
  const run = env.RINGMASTER_CODEX_RUN ?? "";
  const beat = { ...st, run, conversation: input.session_id || st.conversation || "", transcript: input.transcript_path || st.transcript || "", event, at: new Date().toISOString() };
  if (st.run !== run) { delete beat.stops; delete beat.compacted; }
  writeJson(stateOf(name), beat);
  const genv = { ...env, RINGMASTER_CODEX_NAME: name };
  if (event === "PreToolUse") {
    const call = input.tool_name === "Bash" ? harnessCall(input.tool_input?.command) : null;
    const out = call ? harnessAnswer(call, name, run, genv)
      : !["Bash", "apply_patch"].includes(input.tool_name)
      ? deny(`${input.tool_name || "That tool"} isn't open to a team member: use the shell and apply_patch. You can't start a subagent or browse; for the role's self-review, answer its three questions yourself.`)
      : memberGuard(input, genv) ?? codexGuard(input, genv, guard);
    // the guard's every call in the member's log (T645): what it saw and what it said
    const d = out?.hookSpecificOutput;
    log(name, { event: "tool", run, tool: input.tool_name ?? null, command: String(input.tool_input?.command ?? "").slice(0, 160), decision: d?.permissionDecision ?? "allow", ...(d?.permissionDecisionReason ? { reason: d.permissionDecisionReason.slice(0, 200) } : {}) });
    return out;
  }
  if (event === "UserPromptSubmit") return context(event, [takePrompt(name, run)]);
  if (event === "PostCompact") { writeJson(stateOf(name), { ...beat, compacted: true }); return {}; }
  if (event === "SessionStart") {
    const outs = [takePrompt(name, run), claudeHook("member-notes.mjs", { ...input, hook_event_name: "SessionStart" }, genv)];
    if (input.source === "compact") { outs.push(claudeHook("member-cap.mjs", { ...input, hook_event_name: "SessionStart" }, genv)); writeJson(stateOf(name), { ...beat, compacted: false }); }
    return context(event, outs);
  }
  if (event === "PostToolUse") {
    const outs = [];
    // Codex compacted mid-turn: member-cap's note (the handoff, carry on), once
    if (beat.compacted) {
      writeJson(stateOf(name), { ...beat, compacted: false });
      outs.push(claudeHook("member-cap.mjs", { ...input, hook_event_name: "SessionStart", source: "compact" }, genv));
    }
    outs.push(claudeHook("member-notes.mjs", { ...input, hook_event_name: "PostToolUse" }, genv));
    outs.push(claudeHook("member-cap.mjs", { ...input, hook_event_name: "PostToolUse" }, genv));
    return context(event, outs);
  }
  if (event === "Stop") {
    const sent = claudeHook("member-notes.mjs", { ...input, hook_event_name: "Stop" }, genv);
    if (sent?.decision === "block") return { decision: "block", reason: sent.reason ?? "" };
    const f = readJson(finishFile(name), null);
    if (run && f?.run === run && !f.held) return {};
    // a turn that ends with nothing reported: the slot would read free with the PM never told; send it back to finish
    const since = Date.parse(env.RINGMASTER_CODEX_SINCE ?? "") || 0, stops = beat.stops ?? 0;
    if (since && stops < UNREPORTED_MAX && !reportedSince(name, since, seenFrom(env))) {
      writeJson(stateOf(name), { ...beat, stops: stops + 1 });
      return { decision: "block", reason: `You stopped without reporting. Your run ends when you stop, and nobody can message you until you report. Finish the task (codex-finish: the harness commits and reports done), or report.sh question or report.sh blocked with what you need. ${FINISH_HOW}` };
    }
    return {};
  }
  return {};
}

// ---- the launcher ----

/** The codex command for one turn (the prompt goes on stdin; CODEX_HOME is the worker's own, set by the launcher).
 *  The safety settings ride on the command line as well as in that home's config.toml, start and resume alike. */
export function command({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, conversation = "", compactAt = 200_000, scratch = "" }) {
  return [
    codexBin(), "exec", ...(conversation ? ["resume"] : []),
    "--json", "--ignore-rules", // saved allow rules could run a matching command outside the sandbox
    "-m", model || DEFAULT_MODEL,
    ...safety({ scratch }).filter(([k]) => !k.startsWith("features.")).flatMap(([k, v]) => ["-c", `${k}=${toml(v)}`]),
    "-c", `model_reasoning_effort=${toml(effort || DEFAULT_EFFORT)}`,
    "-c", `model_auto_compact_token_limit=${Number(compactAt)}`,
    ...DISABLED.flatMap(f => ["--disable", f]),
    ...(conversation ? [conversation] : []),
    "-",
  ];
}

/** Why no run may start: a sentence for the PM, or null. Only a window Codex itself reports used up refuses
 *  (D-T645floor); limits that can't be read don't. */
export function limitRefusal(usage) {
  const full = (usage?.ok ? usage.limits ?? [] : []).find(l => Number(l.percent) >= 1);
  return full ? `Codex reports its ${full.label || "usage"} limit is used up (100%): no Codex run starts until it resets${full.resetsAt ? `, ${resetWords(full.resetsAt)}` : ""}. Give the task to a Claude member, or wait for the reset.` : null;
}

/** Reads Codex's limits (`codex app-server`, no model call) and keeps them for the board. */
export async function readUsage(read = () => codexLimits(machine(), { find: m => process.env.CODEX_BIN || findCodex(m) })) {
  let u;
  try { u = await read(); } catch (e) { u = { ok: false, help: e.message }; }
  if (u?.ok) writeJson(usageFile(), { limits: u.limits, at: new Date().toISOString() });
  return u;
}

/** The board's words for the allowance ("Codex 72% left", the weekly window's), or "" when it was never read. */
export function allowanceWords(u = readJson(usageFile(), null)) {
  const l = u?.limits ?? [];
  const w = l.find(x => /week/i.test(x.label ?? "")) ?? l.at(-1);
  return w && Number.isFinite(Number(w.percent)) ? `Codex ${Math.max(0, Math.round(100 - Number(w.percent) * 100))}% left` : "";
}

/** The stream's items that are tool calls the guard sees: shell commands and patches. */
const TOOL_ITEMS = ["command_execution", "file_change"];
/** One line of `codex exec --json`'s output folded into a turn's result { id, text, error, usage, tools } (tools: the
 *  ids of the shell commands and patches that ran). */
export function readEvent(line, r = {}) {
  let e; try { e = JSON.parse(line); } catch { return r; }
  if (e.type === "thread.started" && e.thread_id) r.id = e.thread_id;
  else if (e.type === "item.completed" && e.item?.type === "agent_message" && typeof e.item.text === "string") r.text = e.item.text;
  else if (e.type === "item.completed" && TOOL_ITEMS.includes(e.item?.type)) (r.tools ??= new Set()).add(e.item.id ?? `n${r.tools?.size ?? 0}`);
  else if (e.type === "turn.completed") r.usage = e.usage ?? null;
  else if (e.type === "turn.failed") r.error = e.error?.message ?? "the turn failed";
  else if (e.type === "error" && e.message) r.error = e.message;
  return r;
}

const log = (name, entry) => { fs.mkdirSync(DIR(), { recursive: true }); fs.appendFileSync(`${DIR()}/${name}.log`, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); };
/** report.sh as the member (its inbox; blocked rings the PM's doorbell): spawnSync's result. */
function reportSh(tree, name, kind, text) {
  return spawnSync("bash", [`${CORE}/report.sh`, kind, text], { cwd: tree, env: { ...process.env, REPORT_NAME: name, RINGMASTER_CODEX_NAME: name }, encoding: "utf8" });
}
function report(tree, name, kind, text) { reportSh(tree, name, kind, text); console.log(`${name}: ${text}`); }

/** Waits for this run's heartbeat, the codex process's exit, or the deadline. "beat" | "exit" | "none". */
async function heartbeat(name, run, child, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
    if (readJson(stateOf(name), {})?.run === run) return "beat";
    if (child.exitCode !== null || child.signalCode !== null) return readJson(stateOf(name), {})?.run === run ? "beat" : "exit";
  }
  return readJson(stateOf(name), {})?.run === run ? "beat" : "none";
}
/** How many tool calls this run's PreToolUse allowed: every shell command or patch in the stream must have one, or the
 *  guard didn't load (the heartbeat proves only that some hook did). Allowed only: a denied call puts no item in the
 *  stream (real Codex 0.177.3), so counting it would let it cover an unguarded one. */
function guardedCalls(name, run) {
  let n = 0;
  try { for (const l of fs.readFileSync(`${DIR()}/${name}.log`, "utf8").split("\n")) if (l.includes(`"run":${JSON.stringify(run)}`)) { try { const e = JSON.parse(l); if (e.event === "tool" && e.run === run && e.decision === "allow") n++; } catch {} } } catch {}
  return n;
}
export const CODEX_CHECK_MS = () => Number(process.env.CODEX_CHECK_MS ?? 2000);

/** Text every Codex member's prompt ends with: what is different from the role file. */
export const CODEX_NOTE = `You run on Codex, headless, one run at a time, in Codex's sandbox: you can write only your worktree and your scratch folder ($TMPDIR), with no network. Your worktree's git metadata is read-only: don't git add, commit, stash, merge or switch branches (they fail); the harness commits for you. You have no SendMessage: report.sh progress, question and blocked "<text>" (run alone) are how the PM hears; the harness files them for you, so skip the role's "send the PM one line". Never run report.sh done. A PM reply resumes this same conversation. Your tests can't run on the PC yet (ringmaster heavy needs the network and git writes; T657 brings that): say in your report which tests you'd run, and don't run whole suites, builds or browsers here. Never create or edit .codex/ (it would stop your run). Use the shell and apply_patch; other tools are refused. You can't start a subagent: for the role's self-review, answer its three questions yourself, say so in the report's ## Self-review, and list what that leaves unchecked. Your report goes in codex-finish, not in a file: the harness writes it to the tasks folder and commits it.

${FINISH_HOW}

After codex-finish, end your turn. The harness checks that the changed files are exactly the ones you named, all in your worktree, on the branch and head you started from; then it commits them, commits your report and reports done.`;
/** A Codex run's re-prompt when it ended with nothing reported. */
export const CODEX_UNREPORTED = `Your run ended without a report, so the PM hasn't heard from you and your slot reads free. Report now, in this run: if the task is finished, finish with codex-finish; if you need something, report.sh question or report.sh blocked "<text>"; if work is left, do it first. git status and git log -1 show where you were.

${FINISH_HOW}`;

/** Where the branch is, for the top of every prompt: its head and git status. */
export function whereYouAre(at) {
  const head = gitAt(at, ["log", "-1", "--format=%h %s"]).out;
  const st = gitAt(at, ["status", "--short", "--untracked-files=all"]).out;
  return `Ringmaster: your branch ${at.branch} is at ${head}. git status --short:\n${st || "(clean)"}`;
}

/** Where a card's report goes: { file, repo, rel, onBranch } (onBranch: the tasks folder is in the project's repo, so the
 *  report goes in the branch's commit, in the worktree's copy). */
function reportPlace(at, id) {
  const top = git(TASKS, ["rev-parse", "--show-toplevel"]).out, common = d => git(d, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out;
  const plain = { file: path.join(TASKS, "reports", `${id}.md`), repo: "", rel: "", onBranch: false };
  if (top && common(top) === gitAt(at, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).out) {
    const rel = path.join(path.relative(top, TASKS), "reports", `${id}.md`);
    // an ignored data folder in the project's repo (.ringmaster/ in .gitignore): the file is written, not committed
    if (gitAt(at, ["check-ignore", "-q", "--", rel]).ok) return plain;
    return { file: path.join(at.tree, rel), repo: at.tree, rel, onBranch: true };
  }
  if (!top) return plain;
  const repo = fs.realpathSync(top);
  return { file: path.join(TASKS, "reports", `${id}.md`), repo, rel: path.relative(repo, path.join(fs.realpathSync(TASKS), "reports", `${id}.md`)), onBranch: false };
}

/** Commits one file on a repo's current branch through a temporary index (the repo's own index and other files left
 *  alone), retried when someone else commits there first. Returns the hash. */
function commitOne(repo, rel, message) {
  const branch = git(repo, ["symbolic-ref", "-q", "--short", "HEAD"]).out;
  if (!branch) throw new Error(`${repo} isn't on a branch`);
  const gitDir = git(repo, ["rev-parse", "--absolute-git-dir"]).out;
  for (let i = 0; ; i++) {
    const head = git(repo, ["rev-parse", "--verify", "HEAD"]).out;
    try { return commitFiles({ at: { tree: repo, gitDir, branch, head }, files: [rel], message }); }
    catch (e) { if (i >= 2 || !/update-ref/.test(e.message)) throw e; }
  }
}

/** A run that asked to finish, after codex exited cleanly: the checks, the commit, the report, then report.sh done.
 *  Returns the exit code. Nothing is committed unless every check passes. */
export function finishRun({ name, branch, tree, at, fin }) {
  const stop = (code, text) => { log(name, { event: "finish refused", why: text }); report(tree, name, "blocked", text); return code; };
  const why = finishRefusal(at, fin.files);
  if (why) return stop(9, `No commit: ${why}. The worktree is as the worker left it, on ${at.branch} at ${at.head.slice(0, 8)}. Resume it with ringmaster reply ${name} "<what to do>".`);
  const subject = fin.message.split("\n")[0].trim();
  // the report's card from the branch alone: the subject is the worker's, and the report is written outside the sandbox
  const codes = branchCodes(branch), said = leadingId(subject);
  if (said && !codes.includes(said)) return stop(9, `No commit: the subject starts with ${said}, which isn't ${branch}'s card (${codes.join(", ") || "none"}). Start it with the branch's card code.`);
  const id = said ?? codes[0] ?? null; // a two-card branch: the subject's card, as report.sh done reads it
  const place = fin.report ? (id ? reportPlace(at, id) : null) : null;
  if (fin.report && !place) return stop(9, "No commit: the report has nowhere to go (no card code in the branch).");
  const files = fin.files.map(cleanPath);
  const onBranch = place?.onBranch ? [{ path: place.rel, content: fin.report + "\n" }] : [];
  if (onBranch.length && files.includes(place.rel)) return stop(9, `No commit: ${place.rel} is the report's place; the report goes in codex-finish's report:, not its files:.`);
  let hash = at.head;
  try {
    // the report on the branch from the request's text, never written through the worktree's path (T656 security)
    if (files.length || onBranch.length) hash = commitFiles({ at, files, message: fin.message, add: onBranch });
  } catch (e) { return stop(9, `No commit: ${e.message}. ${at.branch} is still at ${at.head.slice(0, 8)}.`); }
  log(name, { event: "commit", hash, files });
  if (place && !place.onBranch) {
    try {
      fs.mkdirSync(path.dirname(place.file), { recursive: true });
      fs.writeFileSync(place.file, fin.report + "\n");
      const r = place.repo ? commitOne(place.repo, place.rel, `${id} report (${name}, Codex)`) : null;
      log(name, { event: "report", file: place.file, hash: r });
    } catch (e) { return stop(10, `Committed ${hash.slice(0, 8)} on ${at.branch}, but the report (${place.file}) couldn't be committed: ${e.message}.`); }
  }
  fs.rmSync(finishFile(name), { force: true });
  const d = reportSh(tree, name, "done", subject);
  if (d.status !== 0) return stop(11, `Committed ${hash.slice(0, 8)} on ${at.branch}, but report.sh done refused it: ${String(d.stderr || d.stdout).trim().slice(-400)}`);
  console.log(`${name}: ${subject} (${hash.slice(0, 8)})`);
  return 0;
}

/** The scratch folder made (mode 700) and checked before it becomes a writable root of the sandbox: why it can't be,
 *  or null. A link, a non-folder or a folder someone else owns is refused (another user could have planted it). */
export function scratchRefusal(scratch) {
  fs.mkdirSync(path.dirname(scratch), { recursive: true });
  try { fs.mkdirSync(scratch, { mode: 0o700 }); } catch (e) { if (e.code !== "EEXIST") return `${scratch} can't be made (${e.message})`; }
  const st = fs.lstatSync(scratch);
  if (st.isSymbolicLink()) return `${scratch} is a link (to ${fs.readlinkSync(scratch)})`;
  if (!st.isDirectory()) return `${scratch} isn't a folder`;
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) return `${scratch} isn't yours (owner ${st.uid})`;
  fs.chmodSync(scratch, 0o700);
  return null;
}

/** One run: a turn, and once more if it ends with nothing reported. Returns the exit code. */
export async function run({ name, branch, task, conversation = "", model = "", effort = "", prompt, tree = process.cwd(), core = CORE }) {
  model ||= DEFAULT_MODEL; effort ||= DEFAULT_EFFORT;
  const usage = await readUsage();
  const no = limitRefusal(usage);
  if (no) { log(name, { event: "refused", why: "limit", usage }); report(tree, name, "blocked", no); return 5; }
  if (!usage?.ok) log(name, { event: "limits unread", help: usage?.help ?? usage?.note ?? "" });
  const dotCodex = `${tree}/.codex`;
  if (fs.existsSync(dotCodex)) {
    log(name, { event: "refused", why: ".codex" });
    report(tree, name, "blocked", `${dotCodex} exists: a Codex project config there could load hooks or settings the harness didn't write, so no Codex run starts. Look at it and remove it (a member never makes one), then start again.`);
    return 6;
  }
  // the commit's baseline: the worktree on its branch, its head (core/codex-commit.mjs)
  const at = startOf(tree, branch, PROJECT);
  if (at.error) { log(name, { event: "refused", why: "start", error: at.error }); report(tree, name, "blocked", `No Codex run: ${at.error}.`); return 8; }
  writeJson(startFile(name), { ...at, at: new Date().toISOString() });
  fs.rmSync(finishFile(name), { force: true });
  // the worker's own Codex home and scratch folder (core/codex-worker-config.mjs)
  const scratch = scratchOf(name);
  const bad = scratchRefusal(scratch);
  if (bad) { log(name, { event: "refused", why: "scratch", error: bad }); report(tree, name, "blocked", `No Codex run: its scratch folder ${bad}. Look at it, remove it, and start again.`); return 8; }
  const home = writeHome({ home: homeOf(name), core, scratch: fs.realpathSync(scratch) });
  const keep = (conv) => remember(name, conv, branch, task, { agent: "codex", model, effort });
  let limits = {};
  try { limits = JSON.parse(fs.readFileSync(`${CORE}/settings/context-limits.json`, "utf8")).members ?? {}; } catch {}
  const compactAt = limits.compactAt ?? 200_000;
  const since = new Date().toISOString(), seen = inboxCount(name);
  /** One codex process: `text` into the conversation `conv` (a new one when empty). { end } when the run was stopped
   *  (its exit code, already reported), else { code, result, id }. */
  const turn = async (text, conv) => {
    const runId = `${process.pid}-${Date.now()}`;
    const cmd = command({ model, effort, conversation: conv, compactAt, scratch: fs.realpathSync(scratch) });
    log(name, { event: "start", conversation: conv || null, model, effort, branch });
    writeJson(promptFile(name), { run: runId, text });
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd: tree, stdio: ["pipe", "pipe", "inherit"], detached: true, // its own process group, so a stop reaches what codex started
      env: { ...process.env, CODEX_HOME: home, TMPDIR: fs.realpathSync(scratch), RINGMASTER_CODEX_NAME: name, RINGMASTER_CODEX_RUN: runId, RINGMASTER_CODEX_TREE: at.tree, RINGMASTER_CODEX_SINCE: since, RINGMASTER_CODEX_SEEN: String(seen) },
    });
    child.stdin.on("error", () => {});
    child.stdin.end(STDIN_PROMPT);
    const result = {};
    let buf = "", recorded = "";
    const record = (id) => { if (id && id !== recorded) { recorded = id; keep(id); } };
    // every shell command or patch in the stream needs this run's PreToolUse log line: a tool call the guard never saw
    // means the guard didn't load, whatever the heartbeat says, and the run is stopped
    let unguarded = false;
    const checkGuard = () => { if (!unguarded && (result.tools?.size ?? 0) > guardedCalls(name, runId)) { unguarded = true; stop(); } };
    child.stdout.on("data", d => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0;) { readEvent(buf.slice(0, i), result); buf = buf.slice(i + 1); record(result.id); checkGuard(); }
    });
    const group = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const stop = () => { group("SIGTERM"); setTimeout(() => group("SIGKILL"), 5000).unref(); };
    child.on("exit", stop);
    const exited = new Promise(r => child.on("close", (code, sig) => { if (buf) readEvent(buf, result); r(code ?? (sig ? 128 : 1)); }));
    // the backstop behind the guard's .codex/ refusal (a regex can be got past)
    let tampered = false;
    const watch = setInterval(() => { if (!tampered && fs.existsSync(dotCodex)) { tampered = true; stop(); } }, CODEX_CHECK_MS());
    exited.then(() => clearInterval(watch));
    const tamperedEnd = async () => {
      await exited;
      record(result.id || readJson(stateOf(name), {})?.conversation);
      log(name, { event: "stopped", why: ".codex appeared" });
      report(tree, name, "blocked", `${dotCodex} appeared during the run, so the harness's checks can't be trusted: the run was stopped. A member never makes .codex/. Look at the worktree (git status, the last commands in the run) and remove .codex/ before resuming.`);
      return { end: 6 };
    };
    const unguardedEnd = async () => {
      await exited;
      record(result.id || readJson(stateOf(name), {})?.conversation);
      log(name, { event: "stopped", why: "unguarded", tools: result.tools?.size ?? 0, guarded: guardedCalls(name, runId) });
      report(tree, name, "blocked", `Codex ran a tool call the harness's guard never saw (${result.tools?.size ?? 0} in its stream, ${guardedCalls(name, runId)} allowed through PreToolUse), so the guard wasn't loaded: the run was stopped and nothing committed. Look at the worktree (git status, the run's commands) and check \`codex\`'s hooks by hand in ${tree}.`);
      return { end: 12 };
    };
    const beat = await heartbeat(name, runId, child, HEARTBEAT_S());
    if (tampered) return tamperedEnd();
    if (beat !== "beat") {
      stop();
      await exited;
      log(name, { event: "refused", why: "no heartbeat", exited: beat === "exit", error: result.error ?? null });
      report(tree, name, "blocked", `Codex's hooks didn't answer (no heartbeat within ${HEARTBEAT_S()} s), so the harness's checks weren't running: the run was stopped${beat === "exit" ? ` (codex had already exited${result.error ? `: ${result.error}` : ""})` : ""}. Check \`codex\` by hand in ${tree}.`);
      return { end: 4 };
    }
    if (unguarded) return unguardedEnd();
    record(result.id || readJson(stateOf(name), {})?.conversation);
    const code = await exited;
    clearInterval(watch);
    if (tampered || fs.existsSync(dotCodex)) { tampered = true; return tamperedEnd(); }
    checkGuard();
    if (unguarded) return unguardedEnd();
    const id = result.id || readJson(stateOf(name), {})?.conversation || conv;
    record(id);
    log(name, { event: "exit", code, conversation: id, error: result.error ?? null, usage: result.usage ?? null, tools: result.tools?.size ?? 0 });
    if (result.text) console.log(result.text);
    return { code, result, id, runId };
  };
  /** This turn's finish request (the hook recorded it for this turn's run id), or null. */
  const finishOf = (t) => { const f = readJson(finishFile(name), null); return f?.run === t.runId && !f.held ? f : null; };
  let t = await turn(`${whereYouAre(at)}\n\n${prompt}\n\n${CODEX_NOTE}`, conversation);
  if (t.end !== undefined) return t.end;
  if (!finishOf(t) && !reportedSince(name, Date.parse(since), seen) && t.id && !t.result.error) {
    log(name, { event: "reprompt", conversation: t.id });
    t = await turn(`${whereYouAre(at)}\n\n${CODEX_UNREPORTED}`, t.id);
    if (t.end !== undefined) return t.end;
  }
  const { code, result } = t;
  const fin = finishOf(t);
  if (fin) {
    // a finish counts only from a run that ended cleanly: a crash or failed turn after it commits nothing
    if (code !== 0 || result.error) {
      fs.rmSync(finishFile(name), { force: true });
      report(tree, name, "blocked", `Codex asked to finish, but its run then ended badly (exit ${code}${result.error ? `: ${result.error}` : ""}), so nothing was committed. The worktree is as it left it. Resume it with ringmaster reply ${name} "<what to do>".`);
      return code || 1;
    }
    return finishRun({ name, branch, tree, at, fin });
  }
  if (!reportedSince(name, Date.parse(since), seen)) {
    report(tree, name, "blocked", `Codex's run ended (exit ${code}${result.error ? `: ${result.error}` : ""}) without a finish, question or blocked report. ${String(result.text ?? "").trim().slice(-300) || "No answer."} Nothing was committed. Resume it with ringmaster reply ${name} "<what to do>".`);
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
    // a broken hook must never become a silent allow: PreToolUse falls back to a deny
    try { out = hook(a[0] || input.hook_event_name, input); } catch (e) { out = a[0] === "PreToolUse" ? deny(`the harness's guard failed (${e.message}); report.sh blocked if this repeats`) : {}; }
    process.stdout.write(JSON.stringify(out));
  } else if (cmd === "run") {
    const o = flags(a);
    if (!o.name || !o.branch || !o.prompt) { console.error("usage: codex-member.mjs run --name <n> --branch <b> --task <brief> [--conversation <id>] [--model <id>] [--effort <e>] -- <prompt>"); process.exit(2); }
    if (o.effort && !EFFORTS.includes(o.effort)) { console.error(`--effort ${o.effort}: Codex takes ${EFFORTS.join(", ")}`); process.exit(2); }
    process.exitCode = await run({ name: o.name, branch: o.branch, task: o.task || "-", conversation: o.conversation || "", model: o.model || "", effort: o.effort || "", prompt: o.prompt, core: o.core || process.env.RINGMASTER_CODEX_CORE || CORE });
  } else if (cmd === "usage") {
    const u = await readUsage();
    console.log(u?.ok ? allowanceWords({ limits: u.limits }) || "Codex limits read" : `Codex's limits couldn't be read${u?.help ? ` (${u.help})` : ""}`);
    process.exit(u?.ok ? 0 : 1);
  } else { console.error("usage: codex-member.mjs run … | hook <Event> | usage"); process.exit(2); }
}
