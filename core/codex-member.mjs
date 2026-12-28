#!/usr/bin/env node
// A pool member on OpenAI's Codex CLI (`codex exec`) instead of Claude Code (T645), in Codex's sandbox, the launcher
// doing the commit (T656, Option A of private/tasks/reports/T645-codex-options.md):
//   node core/codex-member.mjs run --name <n> --branch <b> --task <brief> [--conversation <id>] [--model <id>]
//        [--effort <e>] -- <prompt>      one turn, the command a slot runs (core/team.sh writes it with AGENT=codex)
//   node core/codex-member.mjs hook <Event>      Codex's hooks (input in Claude Code's shape), run outside the sandbox. PreToolUse takes report.sh and
//        codex-finish itself, sends the shell and apply_patch to the guards, opens view_image for pictures in the worker's
//        folders (T1101) and denies every other tool; Stop sends back a turn with nothing reported, twice at most
//   node core/codex-member.mjs usage     the allowance, as the board reads it
// A run's steps are each explained where they are done below. A question, blocked, a failed or stopped run never commits.
// State: STATE/codex/<name>.json { run, conversation, transcript, event, at, compacted, stops } (the heartbeat),
// <name>.finish.json (the finish request), <name>.log (one line per run event), usage.json { limits, at } (the last read).
// CODEX_BIN names the codex program (tests use a stand-in); CODEX_HEARTBEAT_S overrides the heartbeat wait.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOARD, DATA, INBOX, PROJECT, STATE, TASKS } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { entries, recordedFor, remember } from "./sessions.mjs";
import { SLOTS } from "./slots.mjs";
import { resetWords, runClaudeHook, runGuard } from "./agy-member.mjs";
import { codexGuard, patchFiles } from "./pm-codex.mjs";
import { FEEDBACK_READ, readsFeedback } from "./tool-guard.mjs";
import { lex, memberGuard } from "./codex-guard.mjs";
import { DISABLED, HOOK_EVENTS, VERSIONS, findProgram, safety, toml, writeHome } from "./codex-worker-config.mjs";
import { cleanPath, commitFiles, finishRefusal, git, gitAt, snapshotCommit, startMerge, start as startOf } from "./codex-commit.mjs";
import { staleWhy } from "./notices.mjs";
import { impliedOut, parseArgs as heavyArgs } from "./heavy.mjs";
import { proc } from "./proc.mjs";
import { branchCodes } from "./board/origins.mjs";
import { leadingId } from "./stats.mjs";
import { codexLimits, findCodex, machine } from "./board/usage-collect.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
const CORE = path.dirname(SCRIPT);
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
/** What codex reads on stdin: no task (it comes as the hooks' context), so a run whose hooks didn't load has nothing to do. */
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
export const scratchRootOf = (env = process.env) => env.RINGMASTER_TMP || "/tmp/ringmaster";
export const scratchOf = (name, env = process.env) => path.join(scratchRootOf(env), path.basename(PROJECT), name);
/** The worktree as the run started (the commit's baseline) and the run's finish request. */
export const startFile = (name) => `${DIR()}/${name}.start.json`;
export const finishFile = (name) => `${DIR()}/${name}.finish.json`;
/** The run's PC job request (T657): { run, args, env, cwd, at }. */
export const heavyFile = (name) => `${DIR()}/${name}.heavy.json`;
/** A worker's PC jobs' output and returned files (T657), <n>/{output.log,files}: the worker can read it but not write it. */
export const heavyOutOf = (name) => `${DIR()}/${name}.out`;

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
export const FINISH_HOW = `For an answer-only round or work already committed, leave the files list empty and include your report. The harness reports done at the existing head when the report lives separately.
Finish with codex-finish, run alone, its request in a heredoc:
codex-finish <<'FINISH'
message: <the commit's subject line>
<the rest of the commit message, if any>
files:
<each path you changed, added or deleted, one per line, relative to the worktree>
report:
<Markdown task report with ## Self-review unless tier S>
FINISH`;

/** A word's text when it is plain text, else null. */
const literal = w => w?.parts?.every(p => p.s !== undefined) ? w.parts.map(p => p.s).join("") : null;
const BAD_FINISH = (why) => ({ bad: `${why}\n${FINISH_HOW}` });

/** A codex-finish request's { message, files, report }, or { bad }. */
export function finishRequest(src) {
  const lines = String(src).replace(/\r/g, "").split("\n");
  const m = /^\s*codex-finish\s*<<-?\s*(['"]?)([A-Za-z_]\w*)\1\s*$/.exec(lines[0]);
  if (!m) return BAD_FINISH("codex-finish takes its request as a heredoc, alone in the command.");
  const end = lines.findIndex((l, i) => i > 0 && l.replace(/^\t+/, "") === m[2]);
  if (end < 0 || lines.slice(end + 1).some(l => l.trim())) return BAD_FINISH("codex-finish's heredoc must end the command.");
  const body = lines.slice(1, end);
  const files = body.indexOf("files:"), rep = body.indexOf("report:", files + 1);
  // A report-only answer may go straight from the message to the report.
  const reportOnly = rep > 0 && files < 0;
  if (!/^message:/.test(body[0] ?? "") || (files < 0 && !reportOnly)) return BAD_FINISH("The request starts with message: and has a files: or report: line.");
  const message = [body[0].slice(8), ...body.slice(1, reportOnly ? rep : files)].join("\n").trim();
  if (!message) return BAD_FINISH("The commit message is empty.");
  const paths = reportOnly ? [] : body.slice(files + 1, rep < 0 ? undefined : rep).map(l => l.trim()).filter(Boolean);
  const report = rep < 0 ? "" : body.slice(rep + 1).join("\n").trim();
  if (!paths.length && !report) return { bad: "A finish with no files needs a nonempty report." };
  return { finish: { message, files: paths, report } };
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
  // `[NAME=value …] ringmaster heavy …` (T657): a PC job request, run by the launcher after the turn
  const heavyAt = segs.findIndex(seg => seg.some((x, i) => !x.op && tail(x) === "ringmaster" && literal(seg[i + 1]) === "heavy"));
  if (heavyAt >= 0) return heavyCall(segs);
  const at = segs.findIndex(seg => { const { w, k } = first(seg); return tail(w[k]) === "report.sh"; });
  if (at < 0) return null;
  if (segs.length !== 1) return { bad: "Run report.sh alone, as the whole command (no ;, &&, | or second line)." };
  const { w, k } = first(segs[0]);
  const words = w.map((x, i) => i === k ? "report.sh" : literal(x));
  if (words.some(x => x === null) || segs[0].some(x => x.op)) return { bad: "Give report.sh its text plainly, in quotes: no variables, command output or redirections." };
  return { report: words[k + 1] ?? "", text: words.slice(k + 2).join(" ").trim() };
}

// ---- a worker's PC jobs (T657): `ringmaster heavy` as a request, run by the launcher outside the sandbox ----

/** Requests per launcher run (the PM's T657 answer). */
export const HEAVY_MAX = 10;
/** What a request may set before `ringmaster heavy`: heavy's own (HEAVY_COMMIT, CAPDIR) and what it forwards to the PC. */
export const HEAVY_VARS = ["HEAVY_COMMIT", "CAPDIR", "TEST_ALL", "TEST_WORKERS"];
/** How a worker asks for a PC job, in the words its note and refusals give. */
export const HEAVY_HOW = "Ask for a PC job with ringmaster heavy <label> --kind suite|repeat|capture|build --on pc <command…>, run alone as the whole command, in plain words (no variables or command output; HEAVY_COMMIT=, CAPDIR=, TEST_ALL= or TEST_WORKERS= before it are taken). The harness runs it on the PC after your turn ends, your uncommitted changes included, and resumes you with its exit code and output.";
const BAD_HEAVY = (why) => ({ bad: `${why} ${HEAVY_HOW}` });

/** A `ringmaster heavy` command's { heavy: { args, env } }, or { bad }. */
function heavyCall(segs) {
  if (segs.length !== 1) return BAD_HEAVY("Run ringmaster heavy alone, as the whole command (no cd, ;, &&, | or second line).");
  const seg = segs[0];
  if (seg.some(x => x.op)) return BAD_HEAVY("No redirections on ringmaster heavy: its output comes back to you.");
  const i = seg.findIndex((x, j) => path.basename(x.parts?.at(-1)?.s ?? "") === "ringmaster" && literal(seg[j + 1]) === "heavy");
  const env = {};
  for (const w of seg.slice(0, i)) {
    const t = literal(w), m = t === null ? null : /^([A-Za-z_]\w*)=(.*)$/s.exec(t);
    if (!m || !HEAVY_VARS.includes(m[1])) return BAD_HEAVY(`${t ?? "That word"} before ringmaster heavy isn't taken.`);
    env[m[1]] = m[2];
  }
  const args = seg.slice(i + 2).map(literal);
  if (args.some(x => x === null)) return BAD_HEAVY("Give ringmaster heavy its words plainly: no variables or command output.");
  return { heavy: { args, env } };
}

const inside = (p, root) => p === root || p.startsWith(root + "/");
/** `p` as it resolves on disk: its deepest existing folder's real path plus the rest (links followed, as rsync would). */
function landing(p) {
  let head = path.resolve(p), rest = "";
  for (;;) {
    try { return path.join(fs.realpathSync(head), rest); } catch {}
    const up = path.dirname(head);
    if (up === head) return path.resolve(p);
    rest = path.join(path.basename(head), rest); head = up;
  }
}

/** Why a PC job can't run, or null (the hook asks, then the launcher): only on the PC, files back only to `tree` or `scratch` (real paths). */
export function heavyRefusal(req, { tree, scratch, cwd = tree }) {
  let o;
  try { o = heavyArgs(req.args); } catch (e) { return e.message.replace(/^ringmaster heavy: /, ""); }
  if (!o.cmd.length) return "it names no command to run";
  if (o.later) return "a --later bench isn't open to a Codex worker yet: ask the PM (report.sh question)";
  if (o.kind === "bench") return "a bench isn't open to a Codex worker yet (heavy tags its --out folder on the laptop side): ask the PM (report.sh question)";
  if (o.on !== "pc") return "a Codex worker's job runs on the PC only (--on pc): on the laptop it would run outside your sandbox";
  const c = req.env?.HEAVY_COMMIT;
  if (c !== undefined && !/^[\w][\w./@{}^~-]*$/.test(c)) return `HEAVY_COMMIT=${c} isn't a commit or branch name`;
  const home = process.env.HOME || "";
  const outs = [o.out && path.resolve(cwd, o.out), impliedOut(o.cmd, req.env?.CAPDIR !== undefined ? { CAPDIR: path.resolve(cwd, req.env.CAPDIR.replace(/^~(?=\/)/, home)) } : {}, home)].filter(Boolean);
  for (const out of outs) {
    const to = landing(out);
    if (!inside(to, tree) && !(scratch && inside(to, scratch))) return `files come back to ${out}${to !== out ? ` (${to})` : ""}, outside your worktree and scratch folder: put --out (or CAPDIR) inside one of them`;
  }
  return null;
}

// Inbox order: a PM answer can arrive before report.sh returns. A note, a notice or another card's answer can't release this hold.
function latestReport(name, since, seen) {
  let lines;
  try { lines = fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n").filter(Boolean); }
  catch { return null; }
  let report = null;
  for (const line of lines.slice(seen ?? 0)) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (seen == null && !(Date.parse(entry?.at) >= since)) continue;
    if (["done", "question", "blocked"].includes(entry?.kind)) report = entry;
    else if (report?.branch && report.kind !== "done" && entry?.branch === report.branch &&
        entry.kind === "answer" && !entry.notice && !entry.cardNote && !entry.wake && !entry.stop && !entry.end)
      report = { ...report, answered: true };
  }
  return report;
}

function reportedSince(name, since, seen) {
  const last = latestReport(name, since, seen);
  return last?.answered ? null : last;
}

function currentFinish(name) {
  const f = readJson(finishFile(name), null);
  if (!f?.held || !Number.isInteger(f.seen)) return f;
  const latest = latestReport(name, 0, f.seen);
  return latest?.answered && latest.kind === f.held ? null : f;
}

/** The answer to a PC job request: checked, recorded for this run, and always a deny: the shell never runs it. */
function heavyAnswer(call, input, name, run, env, guard) {
  if (Number(env.RINGMASTER_CODEX_HEAVY_LEFT ?? HEAVY_MAX) <= 0) return deny(`That's ${HEAVY_MAX} PC jobs in this run, the most one takes. Finish (codex-finish) or report.sh question with what you need.`);
  const held = currentFinish(name);
  if (held?.run === run) return deny(held.held ? `You reported ${held.held} in this run: end your turn and wait for the PM's answer.` : "You've asked to finish in this run: end your turn.");
  if (readJson(heavyFile(name), null)?.run === run) return deny("One PC job per turn, and you've asked for one: end your turn now. You'll be resumed with its output.");
  const tree = env.RINGMASTER_CODEX_TREE || process.cwd(), scratch = env.RINGMASTER_CODEX_SCRATCH || "";
  const cwd = path.resolve(input.tool_input?.workdir || input.cwd || tree);
  // the role's guards as for any shell call; an allow ({} from the tool guard) goes on to the request's own checks
  const no = memberGuard(input, env) ?? codexGuard(input, env, guard);
  if (no?.hookSpecificOutput?.permissionDecision === "deny") return no;
  const why = heavyRefusal(call.heavy, { tree, scratch, cwd });
  if (why) return deny(`Not run: ${why}. ${HEAVY_HOW}`);
  writeJson(heavyFile(name), { run, ...call.heavy, cwd, at: new Date().toISOString() });
  return deny("PC job recorded (the shell didn't run it). End your turn now and change nothing more: the harness snapshots your worktree as it is then, runs the job on the PC and resumes this conversation with its exit code and output.");
}

/** The answer to report.sh (filed for the worker) or codex-finish (checked, recorded for this run): always a deny, the shell never runs it. */
function harnessAnswer(call, name, run, env) {
  if (call.bad) return deny(call.bad);
  if (call.finish) {
    if (readJson(heavyFile(name), null)?.run === run) return deny("You've asked for a PC job in this run: end your turn first. You'll be resumed with its output, and can finish then.");
    const held = currentFinish(name);
    if (held?.run === run && held.held) return deny(`You reported ${held.held} in this run, so it can't finish too: end your turn and wait for the PM's answer, which resumes this conversation.`);
    const at = readJson(startFile(name), null);
    if (!at?.tree) return deny("The harness has no record of this run's start, so it can't take a finish. report.sh blocked \"no start record\".");
    const why = finishRefusal(at, call.finish.files);
    if (why) return deny(`Finish not recorded: ${why}. Fix that (or name the right files) and run codex-finish again.`);
    writeJson(finishFile(name), { run, ...call.finish, at: new Date().toISOString() });
    if (!call.finish.files.length) return deny("Finish recorded. End your turn now. The harness will check the clean worktree, file the report and report done.");
    return deny("Finish recorded. End your turn now and change nothing more: once you stop, the harness checks the worktree, commits these files, commits your report and reports done. You'll be told the new commit if you're resumed.");
  }
  if (call.report === "done") return deny(`report.sh done isn't run by a Codex worker: the harness commits and reports done after you finish. ${FINISH_HOW}`);
  if (!["progress", "question", "blocked"].includes(call.report)) return deny(`report.sh ${call.report} isn't open to a Codex worker: report.sh progress, question or blocked "<text>", or codex-finish to finish.`);
  if (!call.text) return deny(`Say what happened: report.sh ${call.report} "<text>".`);
  const seen = call.report === "progress" ? undefined : inboxCount(name);
  const r = reportSh(env.RINGMASTER_CODEX_TREE || process.cwd(), name, call.report, call.text);
  if (r.status !== 0) return deny(`report.sh ${call.report} failed: ${String(r.stderr || r.stdout).trim().slice(0, 300)}`);
  // A question or blocker replaces any previous finish until the PM answers.
  if (call.report !== "progress") writeJson(finishFile(name), { run, held: call.report, seen, at: new Date().toISOString() });
  return deny(call.report === "progress" ? "Progress line filed for you (the shell didn't run it). Carry on." : `Your ${call.report} went to the PM (the harness filed it; the shell didn't run it). End your turn now: the PM's answer resumes this conversation.`);
}

// A queued merge can clear the slot's now after reassignment. Only a PM end on
// this run's branch may leave edits behind. Missing state is never permission.
function endReason(name, at, since, seen) {
  if (!at?.branch || !since) return false;
  try {
    const lines = fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n").filter(Boolean);
    // Inbox order decides whether a later instruction supersedes --end.
    let end;
    for (let i = seen ?? 0; i < lines.length; i++) {
      let l;
      try { l = JSON.parse(lines[i]); } catch { continue; }
      if (l?.kind !== "answer" || l.branch !== at.branch) continue;
      if (l.end === true && Date.parse(l.at) >= since) end = { index: i };
      else if (end) end = { superseded: true };
    }
    if (end) return end.superseded ? false : end;
  } catch { /* no inbox yet */ }
  const people = readJson(BOARD, null)?.people;
  const rows = Array.isArray(people) ? people.filter(p => String(p?.who).split(" ")[0] === name) : [];
  if (rows.length !== 1 || ![undefined, null, ""].includes(rows[0].now) || !at.tree || !at.gitDir) return false;
  const status = gitAt(at, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"]);
  return status.ok && !status.out && { cleared: true };
}

/** view_image's answer (T1101): one existing picture file whose real path is in a folder open to the worker. A `..` after
 *  a link reads two ways (the words', the disk's): both must land on the same file, and a leading `~` (Codex may expand it) is refused, as is anything that throws. */
function pictureAnswer(t, cwd, name, env) {
  const p = t?.path, real = (f) => { try { return fs.realpathSync(f); } catch { return null; } };
  if (typeof p === "string" && readsFeedback("Read", { file_path: p }, cwd)) return deny(FEEDBACK_READ);
  const open = [env.RINGMASTER_CODEX_TREE, env.RINGMASTER_CODEX_SCRATCH, heavyOutOf(name), `${DATA}/attachments`, `${TASKS}/reports`];
  try {
    const at = fs.realpathSync(path.resolve(cwd, p));
    fs.accessSync(at, fs.constants.R_OK);
    if (!p.startsWith("~") && Object.keys(t).every(k => k === "path" || k === "detail") && at === fs.realpathSync.native(path.isAbsolute(p) ? p : `${cwd}/${p}`)
      && /\.(png|jpe?g|webp|gif)$/i.test(at) && fs.statSync(at).isFile() && open.some(d => d && real(d) && inside(at, real(d)))) return {};
  } catch {}
  return deny(`view_image opens only an existing png, jpg, webp or gif file in your worktree, ${env.RINGMASTER_CODEX_SCRATCH || "$TMPDIR"}, your PC jobs' returned files (${heavyOutOf(name)}), ${DATA}/attachments or ${TASKS}/reports.`);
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
    const out = call?.heavy ? heavyAnswer(call, input, name, run, genv, guard)
      : call ? harnessAnswer(call, name, run, genv)
      : input.tool_name === "view_image" ? pictureAnswer(input.tool_input, input.cwd || process.cwd(), name, env)
      : !["Bash", "apply_patch"].includes(input.tool_name)
      ? deny(`${input.tool_name || "That tool"} isn't open to a team member: use the shell, apply_patch and view_image. You can't start a subagent or browse; for the role's self-review, answer its four questions yourself.`)
      : input.tool_name === "apply_patch" && movesFile(input.tool_input?.command) ? deny(MOVE_REFUSAL)
      : memberGuard(input, genv) ?? codexGuard(input, genv, guard);
    // the guard's every call in the member's log (T645): what it saw and what it said
    const d = out?.hookSpecificOutput;
    const cmd = String(input.tool_input?.command ?? "");
    // its key, for the launcher's one-by-one proof: the shell command's hash, or the files the patch changes
    const key = input.tool_name === "Bash" ? hash(cmd) : input.tool_name === "apply_patch" ? patchTextKey(cmd, input.cwd || "/") : undefined;
    log(name, { event: "tool", run, turn: input.turn_id, use: input.tool_use_id, tool: input.tool_name ?? null, command: cmd.slice(0, 160), ...(input.tool_name === "view_image" ? { path: String(input.tool_input?.path ?? "").slice(0, 300) } : {}), ...(key !== undefined ? { key } : {}), decision: d?.permissionDecision ?? "allow", ...(d?.permissionDecisionReason ? { reason: d.permissionDecisionReason.slice(0, 200) } : {}) });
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
    const since = Date.parse(env.RINGMASTER_CODEX_SINCE ?? "") || 0, stops = beat.stops ?? 0;
    const end = endReason(name, readJson(startFile(name), null), since, seenFrom(env));
    if (sent?.decision === "block" && !(end && Number.isInteger(sent.onlyEnd) && sent.onlyEnd === end.index))
      return { decision: "block", reason: sent.reason ?? "" };
    if (end) return {};
    const f = currentFinish(name);
    if (run && f?.run === run && !f.held) return {};
    // a PC job asked for: the turn ends for the launcher to run it (T657)
    if (run && readJson(heavyFile(name), null)?.run === run && !f?.held) return {};
    // a turn that ends with nothing reported: the slot would read free with the PM never told; send it back to finish
    if (since && stops < UNREPORTED_MAX && !reportedSince(name, since, seenFrom(env))) {
      writeJson(stateOf(name), { ...beat, stops: stops + 1 });
      return { decision: "block", reason: `You stopped without reporting. Your run ends when you stop, and nobody can message you until you report. Finish the task (codex-finish: the harness commits and reports done), or report.sh question or report.sh blocked with what you need. ${FINISH_HOW}` };
    }
    return {};
  }
  return {};
}

// ---- the launcher ----

/** The codex command for one turn (the prompt goes on stdin). The safety settings are here as well as in config.toml. */
export function command({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, conversation = "", compactAt = 200_000, scratch = "", bin = "codex" }) {
  return [
    bin, "exec", ...(conversation ? ["resume"] : []),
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

/** Why no run may start, or null: only a window Codex reports used up refuses (D-T645floor), not unread limits. */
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

/** The stream's items the guard sees, each with the PreToolUse tool name that must have allowed it (code mode's too). */
const GUARDED_ITEMS = { command_execution: "Bash", file_change: "apply_patch" };
/** The stream's items that aren't tool calls. Any other kind is a tool the guard doesn't cover: it stops the run (T662). */
const PLAIN_ITEMS = ["agent_message", "reasoning", "todo_list", "error"];
const ITEM_EVENTS = ["item.started", "item.updated", "item.completed"];
const hash = s => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 32);
/** A shell line split into words as a POSIX shell would (no expansion), or null when its quotes don't close. */
export function shellWords(s) {
  const w = []; let cur = null;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return null; cur = (cur ?? "") + s.slice(i + 1, j); i = j + 1; }
    else if (c === '"') {
      cur ??= ""; i++;
      for (; i < s.length && s[i] !== '"'; i++) cur += s[i] === "\\" && '"\\$`\n'.includes(s[i + 1] ?? "") ? s[++i] : s[i];
      if (i >= s.length) return null; i++;
    } else if (c === "\\" && i + 1 < s.length) { cur = (cur ?? "") + s[i + 1]; i += 2; }
    else if (/\s/.test(c)) { if (cur !== null) { w.push(cur); cur = null; } i++; }
    else { cur = (cur ?? "") + c; i++; }
  }
  if (cur !== null) w.push(cur);
  return w;
}
/** The keys a shell command's PreToolUse line may carry for its item: Codex 0.177.3 shows it wrapped in the user's shell
 *  and quoted (`/usr/bin/zsh -lc 'git status'`), so the unwrapped command's hash, and the whole text's. Unwrapped only
 *  for a shell by name: `python3 -c 'X'` is not the command X. Redactions need the execution record below. */
export function commandKeys(text) {
  const w = shellWords(String(text ?? "")) ?? [];
  const wrapped = w.length === 3 && SHELLS.includes(path.basename(w[0])) && /^-l?c$/.test(w[1]);
  return [...new Set([...(wrapped ? [hash(w[2])] : []), hash(text ?? "")])];
}
const SHELLS = ["sh", "bash", "zsh", "dash"];
/** A patch's key: the files it changes, absolute and sorted, as a file_change item lists them. */
export function patchKey(files, cwd = "/") { return [...new Set(files.map(f => path.resolve(cwd, f)))].sort().join("\n"); }
/** A patch's key from its text: every path its headers name, against the hook's cwd (a move is refused: MOVE_REFUSAL). */
export const patchTextKey = (text, cwd) => patchKey((patchFiles(String(text ?? "")) ?? []).map(f => f.path), cwd);
/** A patch with a Move to is refused to a Codex member: Codex's --json stream shows a moved file under its source path
 *  only (codex exec drops move_path), so the launcher's proof couldn't match the destination the guard checked (T662). */
const MOVE_REFUSAL = "A patch can't move a file (*** Move to) here: delete it and add it at the new path in one patch.";
const movesFile = text => (patchFiles(String(text ?? "")) ?? []).some(f => f.kind === "Move to");
// Only these short labels go to Watch. Never serialize a stream item, tool output or message.
// Stop at the first sensitive field, before clipping (quoted values can contain spaces).
function commandLabel(value) {
  const text = value.replace(/\/(?:home|Users)\/[^/\s'"]+|\/root(?=\/)/g, "~").replace(/\s+/g, " ").trim();
  const sensitive = /[\w.-]*(?:key|token|secret|password|passwd|authorization|credential|prompt)[\w.-]*["']?\s*[:=]|--?[\w-]*(?:key|token|secret|password|prompt)\b|\b(?:bearer|basic)\s|\w+:\/\/[^\s/]+@|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[\w.-]+|[a-z0-9_+-]{28,}|-----BEGIN/i;
  const i = text.search(sensitive);
  return (i < 0 ? text : text.slice(0, i) + "[redacted]").slice(0, 80);
}

export function stepLabels(item, tree) {
  if (item.type === "file_change" && item.status !== "failed") {
    return (item.changes ?? []).slice(-50).flatMap(c => {
      if (typeof c?.path !== "string" || !c.path) return [];
      const rel = path.relative(tree, path.resolve(tree, c.path));
      // Making the path worktree-relative already removes the home directory.
      return rel.startsWith("../") ? [] : ["Edited " + rel.replace(/[\r\n]/g, " ")];
    });
  }
  if (item.type !== "command_execution" || typeof item.command !== "string") return [];
  const w = shellWords(item.command);
  const cmd = w?.length === 3 && SHELLS.includes(path.basename(w[0])) && /^-l?c$/.test(w[1]) ? w[2] : item.command;
  // Harness requests contain human messages. PC jobs get their own label when actually dispatched.
  if (/report\.sh|codex-finish|ringmaster\s+heavy/.test(cmd)) return [];
  const line = cmd.trim().split(/[\r\n]|<<|\s#|\s-(?:[lec]*[ec]|Command)\s|\s(?:echo|printf)\s/i)[0];
  if (!line || /^(?:echo|printf)\s/.test(line)) return [];
  return ["Ran " + commandLabel(line)];
}

export function appendSteps(file, labels) {
  if (!labels.length) return;
  const at = new Date().toISOString();
  const old = readJson(file, []);
  writeJson(file, [...(Array.isArray(old) ? old : []), ...labels.map(text => ({ at, text }))].slice(-50));
}

/** One line of `codex exec --json`'s output folded into a turn's result { id, text, error, usage, calls, unguarded }
 *  (calls: per item id, { tool, keys, what }; unguarded: the first item of a tool the guard doesn't cover, in words). */
export function readEvent(line, r = {}, activity = () => {}, completed = () => {}) {
  let e; try { e = JSON.parse(line); } catch { return r; }
  const t = e.item?.type, item = ITEM_EVENTS.includes(e.type);
  if (e.type === "thread.started" && e.thread_id) r.id = e.thread_id;
  else if (e.type === "item.completed" && t === "agent_message" && typeof e.item.text === "string") r.text = e.item.text;
  else if (item && Object.hasOwn(GUARDED_ITEMS, t)) {
    if (t === "file_change" && e.item.status !== "failed") activity("editing");
    if (e.type === "item.completed") completed(e.item);
    const id = String(e.item.id ?? `n${Object.keys(r.calls ?? {}).length}`);
    (r.calls ??= {})[id] ??= t === "command_execution"
      ? { tool: "Bash", keys: commandKeys(e.item.command), redacted: String(e.item.command).includes("[REDACTED_SECRET]"), what: `a shell command: ${String(e.item.command ?? "").slice(0, 80)}` }
      : { tool: "apply_patch", keys: [patchKey((e.item.changes ?? []).map(c => String(c?.path ?? "")))], what: `a patch to ${(e.item.changes ?? []).map(c => c?.path).join(", ").slice(0, 80)}` };
    if (e.type === "item.completed" && r.calls[id].redacted) r.calls[id].completedAt ??= performance.now();
  }
  else if (item && !PLAIN_ITEMS.includes(t)) r.unguarded ??= typeof t === "string" && t ? [t, e.item.tool ?? e.item.query ?? ""].filter(Boolean).join(" ").slice(0, 80) : "an item with no type";
  else if (e.type === "turn.completed") r.usage = e.usage ?? null;
  else if (e.type === "turn.failed") r.error = e.error?.message ?? "the turn failed";
  else if (e.type === "error" && e.message) r.error = e.message;
  return r;
}

const log = (name, entry) => { fs.mkdirSync(DIR(), { recursive: true }); fs.appendFileSync(`${DIR()}/${name}.log`, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); };
/** report.sh as the member (its inbox; blocked rings the PM's doorbell): spawnSync's result. */
function reportSh(tree, name, kind, text, refused = false) {
  return spawnSync("bash", [`${CORE}/report.sh`, kind, text], { cwd: tree, env: { ...process.env, REPORT_NAME: name, RINGMASTER_CODEX_NAME: name, RINGMASTER_CODEX_REFUSED: refused ? "1" : "" }, encoding: "utf8" });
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
/** This run's allowed PreToolUse lines of the shell and apply_patch, [{ tool, key }]. The stream's calls match them by
 *  content, not count: Codex can refuse a call after the hook allowed it, and that spare line would cover an unguarded one (T662). */
function guardedCalls(name, run) { return allowedCalls(name, run).filter(e => Object.hasOwn(GUARDED_ITEMS_BY_TOOL, e.tool) && e.key); }
/** This run's tool calls the guard let through, oldest first: their log entries. */
function allowedCalls(name, run) {
  const out = [];
  try { for (const l of fs.readFileSync(`${DIR()}/${name}.log`, "utf8").split("\n")) if (l.includes(`"run":${JSON.stringify(run)}`)) { try { const e = JSON.parse(l); if (e.event === "tool" && e.run === run && e.decision === "allow") out.push(e); } catch {} } } catch {}
  return out;
}

/** What's in <tree>/.codex/ (T667): null when absent or empty (Codex's sandbox makes and removes an empty one as a mount
 *  point), else up to `max` of its entries (any depth; a folder ends in /, a link shows its target; a link or an unreadable entry counts) and whether there are more. */
export function dotCodexContents(dir, max = 10) {
  let st;
  try { st = fs.lstatSync(dir); } catch (e) { return e.code === "ENOENT" ? null : { entries: [`(can't be read: ${e.code})`], more: false }; }
  if (st.isSymbolicLink()) { let t = "?"; try { t = fs.readlinkSync(dir); } catch {} return { entries: [`.codex itself is a link -> ${t}`], more: false }; }
  if (!st.isDirectory()) return st.isFile() && st.size === 0 ? null : { entries: [`.codex itself is a ${st.isFile() ? "file" : "special file"} (${st.size} bytes)`], more: false };
  const entries = [], queue = [""];
  while (queue.length && entries.length <= max) {
    const rel = queue.shift();
    let names;
    try { names = fs.readdirSync(path.join(dir, rel)).sort(); } catch (e) {
      // Codex removes its empty mount point between the lstat and here: absent, not unreadable (T667 round 2)
      if (!rel && e.code === "ENOENT") return null;
      entries.push(`${rel || "."} (can't be read: ${e.code})`); continue;
    }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n, p = path.join(dir, r);
      let s; try { s = fs.lstatSync(p); } catch { entries.push(r); continue; }
      if (s.isSymbolicLink()) { let t = "?"; try { t = fs.readlinkSync(p); } catch {} entries.push(`${r} -> ${t}`); }
      else if (s.isDirectory()) { entries.push(`${r}/`); queue.push(r); }
      else entries.push(r);
    }
  }
  return entries.length ? { entries: entries.slice(0, max), more: entries.length > max } : null;
}
/** dotCodexContents, failing closed: a check that throws counts as something in it (T667 round 2). */
export function dotCodexCheck(dir) {
  try { return dotCodexContents(dir); } catch (e) { return { entries: [`(the check failed: ${e.code ?? e.message})`], more: false }; }
}
/** The newest allowed call that names the worktree's .codex (bare or ./.codex, not ~/.codex and the like), or null. */
export function madeBy(calls) {
  const c = [...calls].reverse().find(e => /(^|[\s"'=>(;&|]|\.\/)\.codex(\/|\b)/.test(e.command ?? ""));
  return c ? `likely the worker's command \`${String(c.command).split("\n")[0].replace(/\s+/g, " ").slice(0, 200)}\`, which names .codex` : null;
}
// names and link targets are the worker's choosing: each cut to 100 characters, one line, in the PM's Blocked text
const listed = (c) => c.entries.map(e => { const l = e.replace(/\s+/g, " "); return l.length > 100 ? l.slice(0, 99) + "…" : l; }).join(", ") + (c.more ? ", and more" : "");
/** The Blocked text for a .codex/ with something in it (T667, T668): what's in it, what made it if known, how to resume. */
export function dotCodexBlocked({ dotCodex, contents, name, when, made, again = `ringmaster reply ${name} "<what to do>"` }) {
  const cause = made
    ? `What made it: ${made}.`
    : "What made it isn't known: a member never makes .codex/, and Codex's own sandbox only makes an empty one, which doesn't count.";
  const what = when === "start"
    ? `${dotCodex} has something in it, so no Codex run starts: a Codex project config there could load hooks or settings the harness didn't write.`
    : when === "resume"
      ? `${dotCodex} got something in it between Codex's turns (after a PC job), so the harness's checks can't be trusted: the run was stopped before resuming, and nothing committed.`
      : `${dotCodex} got something in it during the run, so the harness's checks can't be trusted: the run was stopped and nothing committed.`;
  return `${what} In it: ${listed(contents)}. ${cause} To resume: look at those files (and, for a stopped run, git status and the run's last commands in ${DIR()}/${name}.log), remove from .codex/ what isn't in the branch's git, put back any of its own files that changed (git checkout HEAD -- .codex), then ${again}.`;
}
const listAt = (at, args) => gitAt(at, args).out.split("\0").filter(Boolean);
/** The files in the worktree's .codex/ when every one is a regular file in git as the branch (or the main being merged
 *  in) has it, by its bytes and mode, not git status's word; else null, one that can't be read too (T1094). */
function ownDotCodex(at) {
  const modes = {}, top = path.join(at.tree, ".codex");
  const walk = dir => {
    const es = fs.readdirSync(path.join(at.tree, dir), { withFileTypes: true });
    return es.length > 0 && es.every(e => { const p = `${dir}/${e.name}`; return e.isDirectory() ? walk(p) : e.isFile() && (modes[p] = fs.statSync(path.join(at.tree, p)).mode) > 0; });
  };
  try { if (!fs.lstatSync(top).isDirectory() || !walk(".codex")) return null; } catch { return null; }
  const index = new Set(listAt(at, ["ls-files", "-s", "-z", "--", ".codex"]));
  const kept = new Set(["HEAD", "MERGE_HEAD"].flatMap(c => listAt(at, ["ls-tree", "-r", "-z", c, "--", ".codex"])));
  return Object.keys(modes).every(p => {
    const mode = modes[p] & 0o111 ? "100755" : "100644", blob = gitAt(at, ["hash-object", "--no-filters", "--", p]).out;
    return index.has(`${mode} ${blob} 0\t${p}`) && kept.has(`${mode} blob ${blob}\t${p}`);
  }) ? Object.keys(modes).sort() : null;
}
const paths = files => ({ input: files.join("\0") + "\0" });
/** Sets those files aside in this worktree alone (skip-worktree: git status clean, every commit unchanged), or false. */
function setAside(at, files) {
  if (!gitAt(at, ["update-index", "--skip-worktree", "-z", "--stdin"], paths(files)).ok) return false;
  for (const p of files) {
    fs.rmSync(path.join(at.tree, p));
    // its folders once empty; one with anything else in it stays, and the check after refuses the run
    try { for (let d = path.dirname(p); d !== "."; d = path.dirname(d)) fs.rmdirSync(path.join(at.tree, d)); } catch {}
  }
  return true;
}
/** Puts them back as git has them. What came there meanwhile stays (git won't write over it or through a link), for git status to show. */
function putBack(at, files) {
  gitAt(at, ["update-index", "--no-skip-worktree", "-z", "--stdin"], paths(files));
  const top = path.join(at.tree, ".codex");
  if (!dotCodexCheck(top)) fs.rmSync(top, { recursive: true, force: true }); // the sandbox's empty mount point
  gitAt(at, ["checkout-index", "-q", "-z", "--stdin"], paths(files));
}
const GUARDED_ITEMS_BY_TOOL = { Bash: "command_execution", apply_patch: "file_change" };
/** Why this turn's stream fails the guard's proof, or "": each call takes its tool's first unused allowed line whose key matches. */
export function unguardedWhy(result, allowed) {
  if (result.unguarded) return `Codex ran a tool the harness's guard doesn't cover (${result.unguarded})`;
  const left = [...allowed];
  for (const c of Object.values(result.calls ?? {})) {
    const i = c.redacted ? -1 : left.findIndex(l => l.tool === c.tool && c.keys.includes(l.key));
    if (i < 0) return `Codex ran a tool call the harness's guard never allowed (${c.what}), so the guard wasn't loaded`;
    left.splice(i, 1);
  }
  return "";
}
// Codex 0.177.3 masks even JS expressions after "token:" in --json. The protected rollout keeps argv and PreToolUse's execution ID. Use the
// same position among this turn's shell calls, checking the preceding too. Never match masked text as a wildcard or count an unused allow as proof.
export function verifyRedactions(result, allowed, transcript) {
  const calls = Object.values(result.calls ?? {}).filter(c => c.tool === "Bash");
  const last = calls.findLastIndex(c => c.redacted);
  if (last < 0 || !result.id) return false;
  const turn = allowed.find(a => a.tool === "Bash")?.turn;
  if (!turn) return false;
  let index = 0;
  const ids = new Set();
  for (const line of transcript.split("\n")) {
    if (!line.includes(turn)) continue;
    let row;
    try { row = JSON.parse(line); } catch { return false; }
    const p = row?.payload, item = p?.item;
    if (row?.type !== "event_msg" || p?.type !== "item_completed" || p.turn_id !== turn ||
        p.thread_id !== result.id || item?.type !== "CommandExecution") continue;
    const argv = item.command;
    if (!item.id || ids.has(item.id) || !Array.isArray(argv) || argv.length !== 3 ||
        !argv.every(x => typeof x === "string") || !SHELLS.includes(path.basename(argv[0])) || !/^-l?c$/.test(argv[1])) return false;
    ids.add(item.id);
    const key = hash(argv[2]), call = calls[index++];
    if (!allowed.some(a => a.decision === "allow" && a.tool === "Bash" && a.turn === turn && a.use === item.id && a.key === key)) return false;
    if (!call.redacted && !call.keys.includes(key)) return false;
    // Finish each proven call even if a later masked command is still running.
    call.keys = [key];
    call.redacted = false;
    if (index > last) return true;
  }
  return false;
}

const toolCounts = r => Object.values(r.calls ?? {}).reduce((n, c) => ({ ...n, [c.tool]: (n[c.tool] ?? 0) + 1 }), {});
export const CODEX_CHECK_MS = () => Number(process.env.CODEX_CHECK_MS ?? 2000);

/** The same worker protocol on every turn, including PC results and retries. */
export const CODEX_NOTE = `You run on Codex. Use the role's shared task guidance and these Codex worker procedures on every turn.
Work only in your worktree and $TMPDIR using the shell and apply_patch, and view_image for pictures. No network, subagents or Git writes. Leave .codex/ alone. The harness owns commits, the report file and the final inbox entry.
Open a png, jpg, webp or gif with view_image from your worktree, $TMPDIR, your PC jobs' returned files or the project data folder's attachments/ and tasks/reports/ (outside your worktree give the full path, no variables), and look at your own captures before you finish.
Run report.sh progress "<step>" (for a finished step of the brief's list, start its line "<ID> step <n>:"), report.sh question "<question>" or report.sh blocked "<reason>" alone in plain words. End your turn after a question or blocker. A PM reply resumes this thread.
Request only touched tests with ringmaster heavy <label> --kind suite --on pc <command>. Use --kind capture for browsers and --kind repeat for repeats. Never run the whole suite or local tests, builds or browsers. Ask the PM for benchmarks. Laptop typecheck and lint are unavailable. Record that in the report.
Run each PC request alone from the worktree root in plain words. End your turn when recorded. The harness stops remaining processes and returns the exit code and output here. One job per turn, at most ${HEAVY_MAX} per run. Set --out or CAPDIR inside the worktree or scratch. Read returned files in the harness folder named in the result. On exit 75 report.sh blocked "PC down" with the job needed.
After a cut-off capture, retry in this conversation with ringmaster heavy <label> --kind capture --on pc --out <same-dir> --resume <command>. Use the same card, branch, resolved output folder and HEAVY_COMMIT setting. The script can skip completed shots in HEAVY_OUT. A fresh capture at that destination starts over.
Before finishing, review your worktree changes yourself. Answer the role's four questions in ## Self-review, name unchecked items and state that no independent reviewer ran (tier S needs only a short report). For changes to containment files, flag the PM's post-commit security review as pending.
${FINISH_HOW}

After the harness accepts codex-finish, end your turn. It verifies the exact changed paths, branch and starting head, commits the work and report, then notifies the PM.`;
/** A Codex run's re-prompt when it ended with nothing reported. */
export const CODEX_UNREPORTED = "Your run ended without a report. Check git status and git log -1, complete any remaining work and finish, ask a question or report a blocker this turn.";

// Notices are delivered separately from the PM prompt. Only the current card's outstanding notice counts.
function conflictBack(name, at, prompt) {
  if (prompt.endsWith("Ringmaster Codex conflict send-back.")) return true;
  const held = readJson(`${STATE}/held-merges.json`, []);
  if (Array.isArray(held) && held.some(h => h.branch === at.branch && h.back?.head === at.head &&
      h.back.why?.startsWith("it conflicts with main"))) return true;
  let lines;
  try { lines = fs.readFileSync(`${INBOX}/${name}.jsonl`, "utf8").split("\n"); } catch { return false; }
  for (const line of lines.reverse()) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.branch !== at.branch) continue;
    if (entry.kind === "done" || entry.stop) break;
    if (entry.kind === "answer" && entry.notice === "rebase" && !staleWhy(entry)) return true;
  }
  return false;
}

/** Where the branch is, for the top of every prompt: its head and git status. */
export function whereYouAre(at) {
  const head = gitAt(at, ["log", "-1", "--format=%h %s"]).out;
  const st = gitAt(at, ["status", "--short", "--untracked-files=all"]).out;
  return `Ringmaster: your branch ${at.branch} is at ${head}. git status --short:\n${st || "(clean)"}`;
}

/** Where a card's report goes: { file, repo, rel, onBranch } (onBranch: the tasks folder is in the project's repo, so the report goes in the branch's commit, in the worktree's copy). */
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

/** Commits one file on a repo's current branch through a temporary index, retried when someone else commits first. */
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

/** A run that asked to finish, after a clean exit: every check, the commit, the report, report.sh done. The exit code. */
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
  // Keep the approved report when it lives on the branch. Adding it to the merge would invalidate the go.
  const onBranch = place?.onBranch && !at.merge ? [{ path: place.rel, content: fin.report + "\n" }] : [];
  if (onBranch.length && files.includes(place.rel)) return stop(9, `No commit: ${place.rel} is the report's place; the report goes in codex-finish's report:, not its files:.`);
  let hash = at.head;
  try {
    // the report on the branch from the request's text, never written through the worktree's path (T656 security)
    if (at.merge || files.length || onBranch.length) hash = commitFiles({ at, files, message: fin.message, add: onBranch });
  } catch (e) { return stop(9, `No commit: ${e.message}. ${at.branch} is still at ${at.head.slice(0, 8)}.`); }
  const committed = hash !== at.head;
  const result = committed ? `Committed ${hash.slice(0, 8)} on ${at.branch}` : `${at.branch} stayed at ${hash.slice(0, 8)}`;
  log(name, { event: committed ? "commit" : "report only", hash, files });
  if (place && !place.onBranch) {
    try {
      fs.mkdirSync(path.dirname(place.file), { recursive: true });
      fs.writeFileSync(place.file, fin.report + "\n");
      const r = place.repo ? commitOne(place.repo, place.rel, `${id} report (${name}, Codex)`) : null;
      log(name, { event: "report", file: place.file, hash: r });
    } catch (e) { return stop(10, `${result}, but the report (${place.file}) couldn't be committed: ${e.message}.`); }
  }
  fs.rmSync(finishFile(name), { force: true });
  const d = reportSh(tree, name, "done", subject);
  if (d.status !== 0) return stop(11, `${result}, but report.sh done refused it: ${String(d.stderr || d.stdout).trim().slice(-400)}`);
  console.log(`${name}: ${subject} (${hash.slice(0, 8)})`);
  return 0;
}

/** heavy's environment, less what a request sets and every GIT_ setting but the author: git uses only the recorded git dir. */
const HEAVY_DROP = ["HEAVY_COMMIT", "HEAVY_ENV", "HEAVY_RESULT", "HEAVY_BRANCH", "HEAVY_LATER", "HEAVY_OUT_LOCAL", ...HEAVY_VARS];
const HEAVY_TAIL = { lines: 120, chars: 12_000 };
/** What heavy's exit code means for the worker. */
export function heavyMeaning(code) {
  if (code === 0) return "It passed.";
  if (code === 75) return "The PC didn't take it (off, not answering, or not set up): nothing ran. Don't retry in a loop: report.sh blocked \"PC down: <the job you need>\" and end your turn.";
  if (code === 76) return "The link to the PC dropped: its result is unknown. Ask for it once more; if that drops too, report.sh blocked.";
  if (code === 124) return "It was stopped: far past its usual length, or a test job that printed nothing for minutes (the output says which, and names the file still running). Look at why before asking again (--limit <min> if it truly needs longer).";
  if (code === 2) return "heavy refused the job (its reason is in the output).";
  return code === null ? "It didn't run." : "It failed: read the output.";
}

/** True once process group `g` is empty: SIGKILL, then a wait (3 s at most) for its last process to go. */
export async function reaped(g) {
  if (!g) return true;
  const gone = () => { try { process.kill(-g, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
  try { process.kill(-g, "SIGKILL"); } catch {}
  for (let i = 0; i < 60 && !gone(); i++) await new Promise(r => setTimeout(r, 50));
  return gone();
}

// Only the launcher writes this pointer. Never seed from the worker's --out path. Copy before startCapture takes its
// baseline so unchanged files cost nothing on retry, and rsync cannot change an earlier job's files or metadata.
function seedCapture(pointer, dir) {
  const job = readJson(pointer, null);
  if (typeof job !== "string" || !/^\d+-\d+-\d+$/.test(job)) return;
  const previous = path.join(path.dirname(dir), job);
  if (!fs.lstatSync(previous, { throwIfNoEntry: false })?.isDirectory()) return;
  const stage = path.join(dir, "seed");
  fs.cpSync(path.join(previous, "files"), stage, {
    recursive: true,
    filter(source) {
      const st = fs.lstatSync(source);
      return st.isDirectory() || st.isFile();
    },
  });
  fs.renameSync(stage, path.join(dir, "files"));
}

/** Runs a worker's PC job (T657) after its turn has ended: checked again, the worktree snapshotted with the trusted git
 *  calls or HEAVY_COMMIT resolved there, and heavy.mjs given that commit, so its git never reads the worktree's .git file.
 *  Output and returned files go to the launcher's own folder (heavyOutOf), where the worker can't swap in a link before
 *  the rsync. Returns { code, tail, file, text } (text: the prompt that hands it back) or { error }. */
export async function runHeavy({ name, at, scratch, req, n, conversation, activity = () => {}, core = CORE, outRoot = heavyOutOf(name) }) {
  // the worker's folder, only to read its relative --out and CAPDIR by; heavy itself runs from the worktree's root
  let cwd; try { cwd = fs.realpathSync(req.cwd || at.tree); } catch { cwd = at.tree; }
  if (!inside(cwd, at.tree)) cwd = at.tree;
  // the output and the returned files go to a new folder of the launcher's own, never into space the worker can write
  const dir = path.join(outRoot, `${req.run}-${n}`), file = path.join(dir, "output.log"), files = path.join(dir, "files");
  let fd;
  try {
    fs.mkdirSync(outRoot, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(outRoot);
    if (!st.isDirectory()) throw new Error(`${outRoot} isn't a folder`);
    fs.chmodSync(outRoot, 0o700);
    // Job numbers restart after a reply. Keep every earlier run intact, even on a collision.
    fs.mkdirSync(dir, { mode: 0o700 });
    fd = fs.openSync(file, "wx", 0o600);
  } catch (e) { log(name, { event: "heavy failed", n, error: e.message }); return { error: `its output folder couldn't be made (${e.message})` }; }
  const shown = `ringmaster heavy ${req.args.join(" ")}`;
  const result = path.join(dir, "result.json");
  let brought = null;
  const done = (code, tail) => {
    fs.closeSync(fd);
    log(name, { event: "heavy", n, args: req.args.slice(0, 12), code });
    const back = !brought ? "" : readJson(result, null)?.filesReturned && fs.existsSync(brought) ? `\nThe files it brought back (read them there; they aren't in your worktree): ${brought}` : "\nThe files did not come back.";
    return { code, tail, file, text: `${whereYouAre(at)}\n\nThe harness ran your PC job: ${Object.entries(req.env ?? {}).map(([k, v]) => `${k}=${v} `).join("")}${shown}\nExit ${code ?? "none"}. ${heavyMeaning(code)}\nIts whole output: ${file}.${back} Its last lines:\n${tail.trim() || "(no output)"}\n\nCarry on with your task: fix what failed and ask again, or finish (codex-finish) or report.sh question or blocked.` };
  };
  const refused = (why) => { fs.writeSync(fd, `Not run: ${why}\n`); return done(null, `Not run: ${why}`); };
  const why = heavyRefusal(req, { tree: at.tree, scratch, cwd });
  if (why) return refused(why);
  let commit;
  if (req.env?.HEAVY_COMMIT !== undefined) {
    const r = gitAt(at, ["rev-parse", "--verify", "--end-of-options", `${req.env.HEAVY_COMMIT}^{commit}`]);
    if (!r.ok) return refused(`HEAVY_COMMIT=${req.env.HEAVY_COMMIT} isn't a commit here`);
    commit = r.out;
  } else {
    try { commit = snapshotCommit(at).commit; } catch (e) { return refused(`your worktree couldn't be snapshotted: ${e.message}`); }
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !HEAVY_DROP.includes(k) && (!k.startsWith("GIT_") || /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL)$/.test(k))));
  for (const k of ["TEST_ALL", "TEST_WORKERS"]) if (req.env?.[k] !== undefined) env[k] = req.env[k];
  if (req.env?.CAPDIR !== undefined) {
    const cap = landing(path.resolve(cwd, req.env.CAPDIR.replace(/^~(?=\/)/, process.env.HOME || "")));
    // The PC starts at its slot's checkout root. Only scratch paths stay absolute.
    env.CAPDIR = inside(cap, at.tree) ? path.relative(at.tree, cap) || "." : cap;
  }
  // --out as an absolute path (heavy runs from the root, not the worker's folder); what it names comes back to `files`
  const args = [...req.args];
  for (let i = 1; i < args.length;) {
    if (args[i] === "--resume" || args[i] === "--later" || args[i] === "--close-pc") { i++; continue; }
    if (!["--kind", "--on", "--out", "--limit", "--timing", "--card"].includes(args[i])) break;
    if (args[i] === "--out") args[i + 1] = landing(path.resolve(cwd, args[i + 1]));
    i += 2;
  }
  const o = heavyArgs(args);
  let pointer;
  if (conversation && o.kind === "capture" && o.out) {
    try {
      const { captureCard } = await import("./capture-limit.mjs");
      const card = captureCard({ ...o, branch: at.branch, top: at.tree });
      const key = [PROJECT, at.tree, at.branch, card, conversation, o.out, req.env?.HEAVY_COMMIT];
      const hash = crypto.createHash("sha256").update(JSON.stringify(key)).digest("hex");
      pointer = path.join(outRoot, "resume-" + hash + ".json");
      if (o.resume) seedCapture(pointer, dir);
      else fs.rmSync(pointer, { force: true });
    } catch (e) {
      // heavy owns card validation and the empty-folder warning.
      log(name, { event: "capture seed unavailable", n, error: e.message });
    }
  }
  if (o.out || impliedOut(o.cmd, env.CAPDIR !== undefined ? { CAPDIR: env.CAPDIR } : {}, process.env.HOME || "")) { env.HEAVY_OUT_LOCAL = files; env.HEAVY_RESULT = result; brought = files; }
  Object.assign(env, {
    HEAVY_COMMIT: commit, GIT_DIR: at.gitDir, GIT_WORK_TREE: at.tree, GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0",
    // as the trusted git (codex-commit.mjs): no hooks (the worker can write a relative core.hooksPath's hooks, and a
    // main checkout's hook may run worktree scripts), no fsmonitor, and heavy's push doesn't walk into submodules
    GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null", GIT_CONFIG_KEY_2: "push.recurseSubmodules", GIT_CONFIG_VALUE_2: "no",
    RINGMASTER_CODEX_NAME: name,
  });
  if (!brought) delete env.HEAVY_OUT_LOCAL;
  log(name, { event: "heavy start", n, args: req.args.slice(0, 12), commit });
  activity(o.kind === "capture" ? "capture" : o.kind === "build" ? "build" : "testing", o.kind);
  console.log(`${name}: ${shown}`);
  let tail = "";
  const code = await new Promise(resolve => {
    const child = spawn(process.execPath, [`${core}/heavy.mjs`, ...args], { cwd: at.tree, env, stdio: ["ignore", "pipe", "pipe"] });
    const take = d => {
      fs.writeSync(fd, d);
      tail += d;
      if (tail.length > HEAVY_TAIL.chars * 2) tail = tail.slice(-HEAVY_TAIL.chars);
    };
    child.stdout.on("data", take); child.stderr.on("data", take);
    child.on("error", e => take(`heavy couldn't start: ${e.message}\n`));
    child.on("close", (c, sig) => resolve(c ?? (sig ? 128 : 1)));
  });
  if (pointer) {
    const returned = readJson(result, null);
    // A failed transfer cannot replace the last complete recovery.
    if (returned?.filesReturned) {
      try {
        if (returned.ran === false) writeJson(pointer, path.basename(dir));
        else fs.rmSync(pointer, { force: true });
      } catch (e) { log(name, { event: "capture state unavailable", n, error: e.message }); }
    }
  }
  activity(code === 75 ? "offline" : "working");
  return done(code, tail.split("\n").slice(-HEAVY_TAIL.lines).join("\n").slice(-HEAVY_TAIL.chars));
}

/** The scratch folder made (mode 700) and checked before the sandbox may write to it: why it can't be, or null. Each
 *  folder from `root` (/tmp/ringmaster) down must be a real folder of `uid`'s own, or its owner could swap in a link later (T663). */
export function scratchRefusal(scratch, { root = scratchRootOf(), uid = process.getuid?.() } = {}) {
  const rel = path.relative(root, scratch);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return `${scratch} isn't inside ${root}`;
  fs.mkdirSync(path.dirname(root), { recursive: true });
  const chain = [root];
  for (const part of rel.split(path.sep)) chain.push(path.join(chain.at(-1), part));
  for (const f of chain) {
    const leaf = f === scratch, what = leaf ? scratch : `${scratch}'s parent ${f}`;
    try { fs.mkdirSync(f, leaf ? { mode: 0o700 } : {}); } catch (e) { if (e.code !== "EEXIST") return `${what} can't be made (${e.message})`; }
    const st = fs.lstatSync(f);
    if (st.isSymbolicLink()) return `${what} is a link (to ${fs.readlinkSync(f)})`;
    if (!st.isDirectory()) return `${what} isn't a folder`;
    if (uid !== undefined && st.uid !== uid) return `${what} isn't yours (owner ${st.uid})`;
  }
  fs.chmodSync(scratch, 0o700);
  return null;
}

/** One run: a turn, and once more if it ends with nothing reported. Returns the exit code. */
export async function run({ name, branch, task, conversation = "", model = "", effort = "", prompt, tree = process.cwd(), core = CORE }) {
  model ||= DEFAULT_MODEL; effort ||= DEFAULT_EFFORT;
  // Display only. Keep it separate from the hook heartbeat (which proves the guard loaded).
  // A slot can move on while its previous card is still in review.
  const cards = branchCodes(branch);
  const launch = { who: name, branch, model, effort, at: Date.now(), pid: process.pid, start: proc.start(process.pid) };
  let action, lastRun = null;
  const steps = labels => {
    for (const card of cards) {
      try { appendSteps(`${DIR()}/steps/${card}.json`, labels); } catch {} // display failures never stop work
    }
  };
  const publish = () => {
    for (const card of cards) {
      try { writeJson(`${DIR()}/activity/${card}.json`, { ...launch, run: lastRun ?? firstRun, action }); } catch {} // never interrupt a guard or finish
    }
  };
  const activity = (next, kind) => {
    if (["suite", "capture", "build", "repeat"].includes(kind)) steps(["Ran tests on PC: " + kind]);
    if (next === action) return;
    action = next;
    if (next === "waiting") steps(["Waiting for an answer"]);
    if (next === "blocked" || next === "offline") steps(["Blocked"]);
    publish();
  };
  const firstRun = `${process.pid}-${launch.at}`;
  activity("starting");
  const refused = text => {
    activity("blocked");
    reportSh(tree, name, "blocked", text, true);
    console.log(`${name}: ${text}`);
  };
  // nothing ran, so a plain reply is only recorded (core/reply.mjs): this starts it again with what it carried, a reply's text or an S batch's briefs
  const sent = prompt.includes("(ringmaster reply") ? 'PROMPT="<what you just sent it>" ' : "", more = !conversation && prompt.split(`${task}, then `)[1]?.match(/^\S+?\.md(, then \S+?\.md)*/)?.[0].replaceAll(", then", "");
  const again = prompt.endsWith("Ringmaster Codex conflict send-back.") ? `send it back again: ringmaster reply ${name} --back --why conflict "<what to do>"` : `start the card again: ${conversation ? `CONTINUE=1 ${sent}ringmaster team ${name} ${branch} -` : `AGENT=codex ringmaster team ${name} ${branch} ${task}${more ? ` ${more}` : ""}`}`;
  const usage = await readUsage();
  const no = limitRefusal(usage);
  if (no) { log(name, { event: "refused", why: "limit", usage }); refused(no); return 5; }
  if (!usage?.ok) log(name, { event: "limits unread", help: usage?.help ?? usage?.note ?? "" });
  // the codex every turn of this run uses (T1094)
  const codex = findProgram({ onPath: findCodex(machine()), home: machine().home });
  if (!codex.bin) {
    log(name, { event: "refused", why: "codex version", codex });
    refused(`No Codex run: ${codex.version ? `this computer's codex is ${codex.version}` : "no codex that answers is on PATH"}, a Codex worker runs only on a version the harness's checks were tested on (${VERSIONS.join(", ")}), and none is installed beside it. To add one and leave the newer codex as it is: mise install codex@${VERSIONS[0]}. Then ${again}.`);
    return 7;
  }
  // the commit's baseline: the worktree on its branch, its head (core/codex-commit.mjs)
  const at = startOf(tree, branch, PROJECT);
  if (at.error) { log(name, { event: "refused", why: "start", error: at.error }); refused(`No Codex run: ${at.error}.`); return 8; }
  // the branch's own .codex/, still set aside by a run that was killed: back first (T1094)
  const left = listAt(at, ["ls-files", "-v", "-z", "--", ".codex"]).filter(l => /^s /i.test(l)).map(l => l.slice(2));
  if (left.length) putBack(at, left);
  const dotCodex = `${tree}/.codex`;
  const dotCodexRefused = contents => {
    log(name, { event: "refused", why: ".codex", entries: contents.entries });
    refused(dotCodexBlocked({ dotCodex, contents, name, when: "start", again }));
    return 6;
  };
  const atStart = dotCodexCheck(dotCodex);
  if (atStart && !ownDotCodex(at)) return dotCodexRefused(atStart);
  // one of the branch's own gone from disk: the finish would refuse that change, after the whole run
  const merging = gitAt(at, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).ok;
  const gone = listAt(at, [...(merging ? ["ls-files", "-d", "-z"] : ["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", "HEAD"]), "--", ".codex"]);
  if (gone.length) {
    log(name, { event: "refused", why: ".codex missing", files: gone });
    refused(`No Codex run: ${listed({ entries: gone.slice(0, 10), more: gone.length > 10 })} is in the branch's git but missing from ${tree}, and a Codex run can't commit a change to .codex/. Put it back: git checkout ${merging ? "" : "HEAD "}-- .codex. Then ${again}.`);
    return 6;
  }
  fs.rmSync(finishFile(name), { force: true });
  fs.rmSync(heavyFile(name), { force: true });
  // the worker's own Codex home and scratch folder (core/codex-worker-config.mjs)
  const scratch = scratchOf(name);
  const bad = scratchRefusal(scratch);
  if (bad) { log(name, { event: "refused", why: "scratch", error: bad }); refused(`No Codex run: its scratch folder ${bad}. Look at it, remove it, and start again.`); return 8; }
  const previous = readJson(startFile(name), null);
  if (conversation && (conflictBack(name, at, prompt) || (previous?.merge && merging))) {
    // main's .codex/ with a link in it, say, can't be set aside: the new merge is undone, or it'd block every later start
    const check = () => { const c = dotCodexCheck(dotCodex); if (c && !ownDotCodex(at)) throw new Error(`main's .codex/ can't be set aside, it isn't all plain files as git has them (${listed(c)})`); };
    try { at.merge = startMerge(at, previous, check); }
    catch (e) { activity("blocked"); report(tree, name, "blocked", `Cannot merge main into ${branch}: ${e.message}`); return 8; }
    prompt += `\n\nRingmaster started the merge of main (${at.merge.main}) into your branch. Conflicted files: ${JSON.stringify(at.merge.conflicts)}. Resolve the markers only in those files and keep both sides' intent. Merge main in, never rebase. Ignore any request to run git merge or report.sh rebased. No Git writes. Rerun touched tests and use codex-finish with all merge files including clean changes: ${JSON.stringify(at.merge.files)}.`;
  }
  writeJson(startFile(name), { ...at, at: new Date().toISOString() });
  // the branch's own .codex/ (or main's, just merged in) goes aside until this process ends, however it ends (T1094)
  let running = 0;
  const own = dotCodexCheck(dotCodex) && ownDotCodex(at);
  if (own) {
    process.once("exit", () => { if (running) try { process.kill(-running, "SIGKILL"); } catch {} putBack(at, own); if (!own.every(p => fs.existsSync(path.join(tree, p)))) log(name, { event: "not put back", files: own }); });
    for (const [sig, n] of [["SIGHUP", 1], ["SIGINT", 2], ["SIGTERM", 15]]) process.once(sig, () => process.exit(128 + n));
    log(name, !setAside(at, own) ? { event: "not set aside", files: own } : { event: "set aside", files: own, why: "in the branch's git, unchanged: Codex can't load it, and it's back when this run ends" });
  }
  const still = dotCodexCheck(dotCodex);
  if (still) return dotCodexRefused(still);
  const home = writeHome({ home: homeOf(name), core, scratch: fs.realpathSync(scratch) });
  const blocked = message => {
    activity("blocked");
    report(tree, name, "blocked", message);
  };
  let limits = {};
  try { limits = JSON.parse(fs.readFileSync(`${CORE}/settings/context-limits.json`, "utf8")).members ?? {}; } catch {}
  const compactAt = limits.compactAt ?? 200_000;
  const since = new Date().toISOString(), seen = inboxCount(name);
  let heavyLeft = HEAVY_MAX;
  /** One codex process: `text` into the conversation `conv` (a new one when empty). { end } when the run was stopped
   *  (its exit code, already reported), else { code, result, id }. */
  const turn = async (text, conv) => {
    // every resume after the first turn (a PC job's result, the re-prompt): .codex checked again first (T667 round 2)
    const before = lastRun ? dotCodexCheck(dotCodex) : null;
    if (before) {
      log(name, { event: "stopped", why: ".codex before resume", entries: before.entries });
      blocked(dotCodexBlocked({ dotCodex, contents: before, name, when: "resume", made: madeBy(allowedCalls(name, lastRun)) }));
      return { end: 6 };
    }
    const runId = lastRun = lastRun ? `${process.pid}-${Date.now()}` : firstRun;
    // A PC result or re-prompt continues this launch. Carry its action to the new turn ID.
    if (runId !== firstRun) publish();
    const cmd = command({ model, effort, conversation: conv, compactAt, scratch: fs.realpathSync(scratch), bin: codex.bin });
    log(name, { event: "start", codex, conversation: conv || null, model, effort, branch });
    writeJson(promptFile(name), { run: runId, text: `${text}\n\n${CODEX_NOTE}` });
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd: tree, stdio: ["pipe", "pipe", "inherit"], detached: true, // its own process group, so a stop reaches what codex started
      env: { ...process.env, CODEX_HOME: home, TMPDIR: fs.realpathSync(scratch), RINGMASTER_CODEX_NAME: name, RINGMASTER_CODEX_RUN: runId, RINGMASTER_CODEX_TREE: at.tree, RINGMASTER_CODEX_SINCE: since, RINGMASTER_CODEX_SEEN: String(seen), RINGMASTER_CODEX_SCRATCH: fs.realpathSync(scratch), RINGMASTER_CODEX_HEAVY_LEFT: String(heavyLeft) },
    });
    running = child.pid;
    child.stdin.on("error", () => {});
    child.stdin.end(STDIN_PROMPT);
    const result = {};
    let buf = "", recorded = "";
    const record = id => {
      if (!id || id === recorded) return;
      recorded = id;
      remember(name, id, branch, task, { agent: "codex", model, effort, run: runId });
    };
    // a shell command or patch without this run's PreToolUse log line: the guard didn't load, and the run is stopped
    let unguarded = false;
    // The rollout records execution at completion. Allow one second from each item.completed for the write, never past exit.
    let pending;
    const checkGuard = (final = false) => {
      clearTimeout(pending);
      if (unguarded) return;
      const allowed = guardedCalls(name, runId);
      const calls = Object.values(result.calls ?? {});
      if (calls.some(c => c.redacted)) {
        const st = readJson(stateOf(name), null);
        try {
          if (st?.run === runId && st.conversation === result.id)
            verifyRedactions(result, allowed, fs.readFileSync(st.transcript, "utf8"));
        } catch { /* missing proof fails below */ }
        if (!final && calls.some(c => c.redacted) && allowed.some(a => a.tool === "Bash" && a.use && a.turn) &&
            allowed.filter(a => a.tool === "Bash").length >= calls.filter(c => c.tool === "Bash").length &&
            !unguardedWhy({ ...result, calls: calls.filter(c => !c.redacted) }, allowed)) {
          let deadline = Infinity;
          for (const c of calls) {
            if (c.redacted && c.completedAt !== undefined) deadline = Math.min(deadline, c.completedAt + 1000);
          }
          if (deadline === Infinity) return;
          const left = deadline - performance.now();
          if (left > 0) {
            pending = setTimeout(checkGuard, Math.ceil(left));
            return;
          }
        }
      }
      if (unguardedWhy(result, allowed)) { unguarded = true; stop(); }
    };
    const consume = line => {
      if (action === "starting") activity("working");
      readEvent(line, result, activity, item => {
        try { steps(stepLabels(item, tree)); } catch {} // optional display only
      });
    };
    child.stdout.on("data", d => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0;) { consume(buf.slice(0, i)); buf = buf.slice(i + 1); record(result.id); checkGuard(); }
    });
    const group = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const stop = () => { group("SIGTERM"); setTimeout(() => group("SIGKILL"), 5000).unref(); };
    child.on("exit", stop);
    const exited = new Promise(r => child.on("close", (code, sig) => { running = 0; if (buf) consume(buf); r(code ?? (sig ? 128 : 1)); }));
    // the backstop behind the guard's .codex/ refusal (a regex can be got past); the sandbox's empty one doesn't count
    let tampered = null;
    // a check that throws counts as something in it (fails closed): a throw here would end the launcher, codex unwatched
    const check = () => dotCodexCheck(dotCodex);
    const watch = setInterval(() => { if (!tampered && (tampered = check())) stop(); }, CODEX_CHECK_MS());
    exited.then(() => { clearInterval(watch); clearTimeout(pending); });
    const tamperedEnd = async () => {
      await exited;
      record(result.id || readJson(stateOf(name), {})?.conversation);
      const contents = check() ?? tampered; // as it is now; as it was seen if it's gone since
      log(name, { event: "stopped", why: ".codex appeared", entries: contents.entries });
      blocked(dotCodexBlocked({ dotCodex, contents, name, when: "run", made: madeBy(allowedCalls(name, runId)) }));
      return { end: 6 };
    };
    const unguardedEnd = async () => {
      await exited;
      record(result.id || readJson(stateOf(name), {})?.conversation);
      const allowed = guardedCalls(name, runId);
      log(name, { event: "stopped", why: "unguarded", tools: toolCounts(result), guarded: allowed.length, ...(result.unguarded ? { item: result.unguarded } : {}) });
      blocked(`${unguardedWhy(result, allowed)}: the run was stopped and nothing committed. Look at the worktree (git status, the run's commands) and check \`codex\`'s hooks by hand in ${tree}.`);
      return { end: 12 };
    };
    const beat = await heartbeat(name, runId, child, HEARTBEAT_S());
    if (tampered) return tamperedEnd();
    if (beat !== "beat") {
      stop();
      await exited;
      log(name, { event: "refused", why: "no heartbeat", exited: beat === "exit", error: result.error ?? null });
      blocked(`Codex's hooks didn't answer (no heartbeat within ${HEARTBEAT_S()} s), so the harness's checks weren't running: the run was stopped${beat === "exit" ? ` (codex had already exited${result.error ? `: ${result.error}` : ""})` : ""}. Check \`codex\` by hand in ${tree}.`);
      return { end: 4 };
    }
    if (unguarded) return unguardedEnd();
    record(result.id || readJson(stateOf(name), {})?.conversation);
    const code = await exited;
    clearInterval(watch);
    if (tampered || (tampered = check())) return tamperedEnd();
    checkGuard(true);
    if (unguarded) return unguardedEnd();
    const id = result.id || readJson(stateOf(name), {})?.conversation || conv;
    record(id);
    log(name, { event: "exit", code, conversation: id, error: result.error ?? null, usage: result.usage ?? null, tools: toolCounts(result) });
    if (result.text) console.log(result.text);
    return { code, result, id, runId, group: child.pid };
  };
  /** This turn's finish request (the hook recorded it for this turn's run id), or null. */
  const finishOf = (t) => { const f = readJson(finishFile(name), null); return f?.run === t.runId && !f.held ? f : null; };
  /** This turn's PC job request, or null; taken (the file removed) either way. One from a turn that ended badly is dropped. */
  const heavyOf = (t) => {
    const h = readJson(heavyFile(name), null);
    fs.rmSync(heavyFile(name), { force: true });
    const held = currentFinish(name);
    return h?.run === t.runId && !(held?.run === t.runId) && t.code === 0 && !t.result.error && t.id ? h : null;
  };
  let t = await turn(`${whereYouAre(at)}\n\n${prompt}`, conversation);
  if (t.end !== undefined) return t.end;
  for (let reprompted = false; ;) {
    // a PC job asked for (T657): run it, then resume the conversation with its result
    const h = heavyOf(t);
    if (h && heavyLeft > 0) {
      const n = HEAVY_MAX - heavyLeft-- + 1;
      // nothing the turn started may still run while the job does: its process group killed and seen empty
      const gone = await reaped(t.group);
      log(name, { event: "reaped", n, group: t.group ?? null, gone });
      if (!gone) {
        log(name, { event: "heavy failed", n, error: "the turn's processes outlived SIGKILL" });
        blocked(`Codex's processes from the last turn wouldn't stop, so its PC job didn't run. Look at the run (ps -g ${t.group}) before resuming it.`);
        return 9;
      }
      const r = await runHeavy({ name, at, scratch: fs.realpathSync(scratch), req: h, n, conversation: t.id, activity });
      if (r.error) {
        blocked(`Codex's PC job didn't run: ${r.error}. Nothing was committed. Fix it and resume with ringmaster reply ${name} "<what to do>".`);
        return 9;
      }
      t = await turn(r.text, t.id);
      if (t.end !== undefined) return t.end;
      continue;
    }
    // Check again after each turn, before retrying or filing a synthetic blocker.
    const unreported = !finishOf(t) && !reportedSince(name, Date.parse(since), seen);
    const end = unreported && endReason(name, at, Date.parse(since), seen);
    if (end) {
      if (end.cleared) report(tree, name, "progress", `harness: ended without a report: now cleared, tree clean (${branch})`);
      activity("ready");
      return t.code;
    }
    if (!reprompted && unreported && t.id && !t.result.error) {
      reprompted = true;
      log(name, { event: "reprompt", conversation: t.id });
      t = await turn(`${whereYouAre(at)}\n\n${CODEX_UNREPORTED}`, t.id);
      if (t.end !== undefined) return t.end;
      continue;
    }
    break;
  }
  const { code, result } = t;
  const fin = finishOf(t);
  if (fin) {
    // a finish counts only from a run that ended cleanly: a crash or failed turn after it commits nothing
    if (code !== 0 || result.error) {
      fs.rmSync(finishFile(name), { force: true });
      blocked(`Codex asked to finish, but its run then ended badly (exit ${code}${result.error ? `: ${result.error}` : ""}), so nothing was committed. The worktree is as it left it. Resume it with ringmaster reply ${name} "<what to do>".`);
      return code || 1;
    }
    const status = finishRun({ name, branch, tree, at, fin });
    activity(status === 0 ? "ready" : "blocked");
    return status;
  }
  const held = currentFinish(name);
  if (held?.run === t.runId && held.held === "question") activity("waiting");
  else if (action !== "offline") activity("blocked");
  if (!reportedSince(name, Date.parse(since), seen)) {
    report(tree, name, "blocked", `${cards.join(", ") || branch} Codex run ended without done (exit ${code}${result.error ? `: ${result.error}` : ""}). ${String(result.text ?? "").trim().slice(-300) || "No answer."} Nothing was committed. Resume it with ringmaster reply ${name} "<what to do>".`);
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
