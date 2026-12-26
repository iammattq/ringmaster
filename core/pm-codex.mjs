import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runGuard } from "./agy-member.mjs";
import { toml, trustHash, trustKey } from "./codex-worker-config.mjs";
import { DATA, FEEDBACK, MACHINE_FILE, PROJECT, STATE } from "./paths.mjs";
import { patchPmState, runInteractivePm } from "./pm-interactive.mjs";
import { pmFile } from "./pm-restart.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { readsFeedbackFrom } from "./tool-guard.mjs";

const script = fileURLToPath(import.meta.url);
const core = path.dirname(script);
const events = ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Stop", "PreToolUse"];
const deny = reason => ({ hookSpecificOutput: {
  hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason,
} });

/** A patch's files, [{ kind, path }], each line trimmed (indent, CRLF), or null when a *** line is anything but Begin
 *  Patch, End Patch, End of File or a file header: apply_patch may read a header the guard didn't, so it is never let by. */
export function patchFiles(command) {
  const files = [];
  for (const raw of command.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("***") || /^\*\*\* (Begin Patch|End Patch|End of File)$/.test(line)) continue;
    const m = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (!m) return null;
    files.push({ kind: m[1], path: m[2].trim() });
  }
  return files;
}

export function codexGuard(input, env, guard = runGuard) {
  const command = input.tool_input?.command;
  if (typeof command !== "string" || !command.trim()) return deny("Missing tool command.");
  let calls;
  if (input.tool_name === "Bash") {
    calls = [input];
  } else if (input.tool_name === "apply_patch") {
    const files = patchFiles(command);
    if (!files?.length) return deny("Unrecognized patch: every *** line must be Begin Patch, End Patch, End of File or a file header.");
    calls = files.map(f => ({ ...input, tool_name: ["Move to", "Add File"].includes(f.kind) ? "Write" : "Edit",
      tool_input: { file_path: f.path } }));
  } else {
    return deny("Use Ringmaster commands to coordinate the team.");
  }
  // a call that reaches the feedback intake from the command's own folder goes to the guard as a Read of the intake; the
  // guard keeps the session's folder, which its project and its other rules come from (T877)
  const own = input.tool_input.workdir;
  if (typeof own === "string" && own) calls = calls.map(c => readsFeedbackFrom(c.tool_name, c.tool_input, own, input.cwd) ? { ...c, tool_name: "Read", tool_input: { file_path: FEEDBACK } } : c);
  const deadline = Date.now() + 20_000;
  for (const call of calls) {
    const timeout = deadline - Date.now();
    if (timeout <= 0) return deny("Ringmaster guard timed out.");
    const result = guard(call, env, { timeout });
    if (!result) return deny("Ringmaster guard failed.");
    if (Object.keys(result).length === 0) continue;
    const out = result.hookSpecificOutput;
    if (out?.permissionDecision === "deny") return result;
    if (out?.updatedInput?.command) return deny(`Run the corrected command: ${out.updatedInput.command}`);
    return deny("Unexpected Ringmaster guard response.");
  }
  return {};
}

export function codexHook(event, input, env = process.env) {
  const state = env.RINGMASTER_STATE || STATE;
  const mark = status => patchPmState(state, { harness: "codex", state: status, since: Date.now(),
    conversationId: input.session_id, transcriptPath: input.transcript_path });
  if (env.RINGMASTER_CODEX_DATA && canonical(DATA) !== env.RINGMASTER_CODEX_DATA) {
    throw new Error("Project data directory changed during the Codex PM session. Restart the PM.");
  }
  if (event === "PreToolUse") return codexGuard(input, env);
  if (event === "SessionStart") {
    const ctx = runGuard(input, env, { script: path.join(core, "session-context.mjs"), timeout: 20_000 });
    if (!ctx) throw new Error("Could not load PM context");
    if (input.source !== "compact") mark("idle");
    return { hookSpecificOutput: { hookEventName: event, additionalContext:
      [ctx.hookSpecificOutput?.additionalContext, "Use ringmaster reply for member replies and ringmaster ask for designer decisions. Ringmaster delivers the doorbell and schedules check-ins. Use `tail -n 10` on inbox/log files instead of reading them whole, and use the mini/fast model tier for routine read-only review subagents."].filter(Boolean).join("\n") } };
  }
  if (event === "Stop") {
    const result = runGuard(input, { ...env, RINGMASTER_CODEX_STOP: "1" }, { script: path.join(core, "pm-guard.mjs"), timeout: 20_000 });
    if (!result) return { decision: "block", reason: "Ringmaster stop guard failed." };
    if (result.decision === "block") return result;
    mark("idle");
  }
  if (event === "UserPromptSubmit" || event === "PermissionRequest") mark("working");
  return {};
}

const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";

// Resolve existing ancestors too: the first launch can precede creation of state
// and data directories. A dangling symlink is ambiguous and must fail validation.
function canonical(location) {
  try { return fs.realpathSync(location); }
  catch (error) {
    if (error.code !== "ENOENT" || fs.lstatSync(location, { throwIfNoEntry: false })) throw error;
    return path.join(canonical(path.dirname(location)), path.basename(location));
  }
}

function contains(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

export function codexRoots(project = PROJECT, data = DATA, state = STATE, machineFile = MACHINE_FILE) {
  const root = canonical(path.resolve(project));
  const dest = canonical(path.resolve(data));
  const machine = canonical(path.resolve(machineFile));
  const protectedPaths = [canonical(path.resolve(state)), machine, canonical(path.dirname(core))];
  for (const writable of [root, dest]) {
    if (protectedPaths.some(p => contains(writable, p) || contains(p, writable))) {
      throw new Error("Codex writable directory overlaps Ringmaster state, machine settings or installed hook code.");
    }
  }
  if (contains(root, dest)) return [];
  const approved = readJson(machine, {})?.codexDataRoots?.[root];
  let isDir = false;
  try { isDir = fs.statSync(dest).isDirectory(); } catch {}
  if (approved !== dest || !isDir) {
    throw new Error(`External Codex data directory requires a machine codexDataRoots entry mapping ${root} to ${dest}.`);
  }
  return [dest];
}

// the file Codex names hooks from the command line (-c) by
const SESSION_FLAGS = "/<session-flags>/config.toml";

/** The PM's five hooks as launch options, each with its trust (T1016). A hook's command holds this release's own path, so
 *  every update makes the five new to Codex, which asked about them before its first turn. So each goes with Codex's own
 *  hash of it, for this launch alone: nothing is written to the designer's config.toml, and any other new or changed hook
 *  still gets Codex's question. A hash Codex reads differently brings the question back; the hooks are never skipped. */
export function hookArgs(file = script, node = process.execPath) {
  const args = [], state = {};
  for (const event of events) {
    const handler = { type: "command", command: [node, file, "hook", event].map(quote).join(" "), timeout: 30 };
    args.push("-c", `hooks.${event}=${toml([{ hooks: [handler] }])}`);
    state[trustKey(SESSION_FLAGS, event)] = { trusted_hash: trustHash(event, handler) };
  }
  // one table: -c splits its key at every dot, and these keys hold one
  return [...args, "-c", `hooks.state=${toml(state)}`];
}

export function codexArgs(model, effort, extra) {
  const args = ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true",
    "-c", "sandbox_workspace_write.exclude_slash_tmp=true"];
  for (const root of codexRoots()) args.push("--add-dir", root);
  if (model) args.push("--model", model);
  if (effort) args.push("-c", "model_reasoning_effort=" + JSON.stringify(effort));
  args.push("-c", "developer_instructions=" + JSON.stringify(fs.readFileSync(path.join(core, "../playbook/PM.md"), "utf8")));
  args.push(...hookArgs());
  // Codex starts its hook lifecycle on the first turn. Bootstrap the PM so a fresh
  // terminal can receive its first bell without waiting for the designer to type.
  return [...args, ...(extra.length ? extra : ["Read the Ringmaster handoff and check in as PM."])];
}

if (isMain(import.meta.url)) {
  const [action, ...rest] = process.argv.slice(2);
  if (action === "validate-roots") {
    codexRoots();
  } else if (action === "hook") {
    const [event] = rest;
    let result;
    try { result = codexHook(event, JSON.parse(fs.readFileSync(0, "utf8"))); }
    catch (err) {
      if (event === "PreToolUse") result = deny("Ringmaster guard failed.");
      else if (event === "Stop") result = { decision: "block", reason: err?.message || "Ringmaster stop guard failed." };
      else throw err;
    }
    process.stdout.write(JSON.stringify(result) + "\n");
  } else if (action === "run") {
    const [model, effort, ...extra] = rest;
    const tmux = readJson(pmFile(STATE), {})?.tmux;
    runInteractivePm({ bin: process.env.CODEX_BIN || "codex", args: codexArgs(model, effort, extra),
      harness: "codex", state: STATE, project: PROJECT, tmux,
      extraEnv: { RINGMASTER_STATE: STATE, RINGMASTER_CODEX_DATA: canonical(DATA) } });
  }
}
