#!/usr/bin/env node
// Interactive PM runtime on Google's Antigravity CLI (`agy`).
//
// Launched by `bin/ringmaster pm` when the project's PM harness is `agy`:
//   node core/pm-agy.mjs run [--model <m>] [--effort <e>] [--] [extra agy args...]
//
// How it works:
//   1. Installs the `"ringmaster-pm"` hook group into `<project>/.agents/hooks.json` (preserving any other hooks,
//      keeping `/.agents/` out of git via `.git/info/exclude`, and removing `"ringmaster-pm"` on exit).
//   2. Starts an in-process external doorbell loop (polling `<data>/bell.jsonl`, running 10-min `checkin --ring`,
//      stamping `<state>/doorbell.json`, and handling board-initiated `pm-restart.json` handoffs). When the PM is
//      idle (per `<state>/pm.json`), it injects prompts into the PM's interactive tmux pane via `tmux load-buffer`
//      + `paste-buffer` + `send-keys Enter`.
//   3. Spawns `agy` interactively (`stdio: "inherit"`) inside the tmux pane with `AGY_CLI_AUTO_COMPACT_OVERRIDE`
//      and resolved `--model`, so the designer can type directly into the PM terminal at any time.
//
// Hook translation (`node core/pm-agy.mjs hook <Event>`):
//   - Guards against non-PM agy sessions in the same repo (`RINGMASTER_PM !== "1"` -> allow/noop).
//   - SessionStart: records conversation/transcript in `<state>/pm.json`, injects `playbook/PM.md` + `AGY_PM_NOTE`
//     + `core/session-context.mjs` output as a systemMessage.
//   - PreToolUse: maps `run_command` -> `Bash` and file writes/edits -> `Write`/`Edit`, passes through
//     `core/tool-guard.mjs` with `RINGMASTER_PM=1` (translating `updatedInput` -> `overwrite`), and allows
//     PM read/subagent/planning tools explicitly.
//   - PreInvocation: marks `<state>/pm.json` working, records compactions via `pm-compactions.mjs`, injects
//     any pending `bell-digest.json` lines.
//   - Stop: extracts the last `PLANNER_RESPONSE` text, runs `core/pm-guard.mjs` (translating `block` -> `continue`),
//     and marks `<state>/pm.json` idle when the turn completes.
import { spawnSync } from "node:child_process";
import { patchPmState, runInteractivePm } from "./pm-interactive.mjs";
export { patchPmState, startDoorbell, formatBellLine, sendToTmux, sanitizeTmuxPrompt } from "./pm-interactive.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agyBin, lastCheckpoint, resolveAgyModel, runClaudeHook, runGuard, transcriptOf } from "./agy-member.mjs";
import { DATA, FEEDBACK, HARNESS, MACHINE_FILE, PROJECT, STATE, TEAM } from "./paths.mjs";
import { pmFile } from "./pm-restart.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { readsFeedback } from "./tool-guard.mjs";

const CORE = path.dirname(fileURLToPath(import.meta.url));
const PLAYBOOK = path.resolve(CORE, "..", "playbook", "PM.md");
export const PM_SETTINGS_FILE = path.join(CORE, "settings", "agy-pm-settings.json");
const HOOK_KEY = "ringmaster-pm";

/** Extra guidance appended to PM.md when running on agy instead of Claude Code. */
export const AGY_PM_NOTE = `
## Running as PM on Antigravity CLI (agy)

You are running as Ringmaster's PM on **Antigravity CLI (\`agy\`)**, not Claude Code. Apply these harness adjustments:
- **No \`SendMessage\` / \`ListAgents\`**: Never call Claude's cross-session messaging tools. Reply to members with \`ringmaster reply <who> "<answer>"\` (or \`--back --why <review|conflict|pictures|designer|checks>\` for send-backs). Members' questions, blockers, and completions arrive automatically via the doorbell and \`ringmaster checkin\`.
- **Sub-agents**: Use \`invoke_subagent\` (with \`TypeName: "research"\` for read-only exploration and code review) instead of Claude's \`Agent\` tool. Use \`Model: "flash"\` for lightweight checks (Decide Reviewer, small follow-up reviews) and \`Model: "inherit"\` for full code/visual reviews.
- **No \`/clear\` or \`CronCreate\`**: Compaction is automatic (controlled by \`AGY_CLI_AUTO_COMPACT_OVERRIDE\`), and the 10-minute check-in runs automatically via Ringmaster's external doorbell. For a fresh restart, update \`PM-HANDOFF.md\` when asked and let the doorbell restart the session.
- **Never edit \`.agents/hooks.json\`**: Ringmaster manages the \`ringmaster-pm\` hook entry automatically.
- **Keep context lean**: Always \`tail -n 10\` on \`private/inbox/<member>.jsonl\` and PC suite logs instead of reading whole files.
- **CLI quick reference** (state, harness, and team dirs are added to the sandbox automatically; only network commands like \`gh\`/\`ringmaster pr\` or \`tmux\` need \`BypassSandbox: true\` if blocked by the terminal sandbox):
  - \`ringmaster status '{"pm":"<text>","eng1":"<text>"|null}'\` (values must be strings or \`null\`)
  - \`ringmaster ask '<json>'\` (single JSON argument, not stdin)
  - \`ringmaster answer <id>\` · \`ringmaster reviewed <branch> <head>\` · \`ringmaster pr open <branch>\` · \`ringmaster pr status <branch>\`
  - \`ringmaster merge <branch> <id> --feature|--fix --member <who> --done '<text>'\`
  - \`ringmaster team auto <branch> <brief>\` (start briefs with \`ringmaster new-task\` so \`Target:\`, \`Done =\`, \`Stop if:\`, \`Settled:\` are present)
`.trim();

/** Tools the PM is allowed to invoke directly (read, search, subagents, planning, web).
 *  Note: `ask_question` is intentionally NOT here — it maps to `AskUserQuestion` so tool-guard enforces ASK_ON_BOARD. */
const PM_ALLOW_TOOLS = new Set([
  "view_file", "read_file", "list_dir", "grep_search", "find_by_name", "codebase_search",
  "view_file_outline", "view_code_item", "search_web", "read_url_content",
  "command_status", "read_terminal", "trajectory_search", "read_resource", "list_resources",
  "manage_task", "update_steps", "task_boundary", "notify_user",
  "invoke_subagent", "define_subagent", "manage_subagents", "send_message", "schedule",
]);
const AGENTS_PATH_RE = /(^|\/)\.agents(\/|$)/;
const AGENTS_BASH_WRITE_RE = /(?:^|[;&|]\s*)(?:rm|mv|cp|tee|touch|mkdir|chmod|chown|ln|python3?|node|sed\s+-i|perl|ruby)\b[^;&|\n]*\.agents\b|(?:>{1,2})\s*["']?[^\s;&|"']*\.agents\b/;
const WRITE_TOOLS = ["write_file", "write_to_file", "create_file"];
const EDIT_TOOLS = ["edit_file", "replace_file_content", "multi_replace_file_content", "apply_patch", "delete_file", "move_file"];
const PATH_KEYS = ["Path", "TargetFile", "AbsolutePath", "FilePath", "File", "file_path", "path", "Destination", "Source"];

/** Every file a writing tool's call names, a patch's too: its header's whole path, up to a tab (diff's timestamp). `patch`
 *  false: the text is a file's own words, where a header is only a mention. */
function editedPaths(args, patch = true) {
  const text = !patch ? "" : Object.values(args).filter(v => typeof v === "string").join("\n");
  const patched = [...text.matchAll(/^(?:\*\*\* (?:Add|Update|Delete) File:|\*\*\* Move to:|\+\+\+ (?:b\/)?|--- (?:a\/)?)[^\S\n]*(\S[^\t\n]*)/gm)].map(m => m[1].trim()).filter(f => f !== "/dev/null");
  return [...PATH_KEYS.map(k => args[k]).filter(v => typeof v === "string" && v.trim()), ...patched];
}

// agy's own reading tools, as the Claude tool the feedback-read rule knows (T817)
const READERS = { view_file: "Read", read_file: "Read", view_file_outline: "Read", view_code_item: "Read", list_dir: "Read", find_by_name: "Glob", read_resource: "Read", read_url_content: "Read", grep_search: "Grep", codebase_search: "Grep" };
/** A file: address as the path it opens (its %-escapes read); anything else, and one that can't be read, as it is. */
const localPath = (v) => { try { return /^file:/i.test(v) ? fileURLToPath(v) : v; } catch { return v.replace(/^file:\/\//i, ""); } };
/** Every path a call names, each as a Claude tool call: a writing tool's files; a reading tool's arguments whose key says
 *  so or whose value is a path. find_by_name looks in every folder below its own. */
export function looksOf(name, args) {
  if (WRITE_TOOLS.includes(name) || EDIT_TOOLS.includes(name)) return editedPaths(args, name === "apply_patch").map(p => ({ tool_name: "Edit", tool_input: { file_path: p } }));
  const as = READERS[name], out = [];
  if (!as) return out;
  const walk = (v, key) => {
    if (typeof v === "string") { if (/path|file|dir|uri/i.test(key) || (/^(\/|~|file:)/i.test(v) && !/query|pattern/i.test(key))) out.push(localPath(v)); }
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
  };
  walk(args, "");
  return (as !== "Read" && !out.length ? ["."] : out).map(p => ({ tool_name: as, tool_input: as === "Read" ? { file_path: p } : { path: p, pattern: "**" } }));
}

/** Maps an agy tool call to Claude's `{ tool_name, tool_input }` for `core/tool-guard.mjs` (PM mode). */
export function toolOfPm(call = {}) {
  const name = String(call.name ?? ""), args = call.args ?? {};
  if (name === "run_command") {
    const command = args.CommandLine ?? args.command;
    if (typeof command !== "string" || !command.trim()) return { refuse: "run_command came with no CommandLine" };
    if (AGENTS_BASH_WRITE_RE.test(command)) return { refuse: "modifying .agents/ is not allowed (it holds Ringmaster's PM hooks)" };
    return { tool_name: "Bash", tool_input: { command, cwd: typeof args.Cwd === "string" ? args.Cwd : undefined } };
  }
  if (WRITE_TOOLS.includes(name) || EDIT_TOOLS.includes(name)) {
    const text = Object.values(args).filter(v => typeof v === "string").join("\n");
    const all = editedPaths(args);
    if (!all.length) return { refuse: `${name} came with no file path the guard can read` };
    if (all.some(p => AGENTS_PATH_RE.test(p)) || AGENTS_PATH_RE.test(text)) {
      return { refuse: "modifying .agents/ is not allowed (it holds Ringmaster's PM hooks)" };
    }
    return { tool_name: WRITE_TOOLS.includes(name) ? "Write" : "Edit", tool_input: { file_path: all[0] } };
  }
  if (name === "ask_question") return { tool_name: "AskUserQuestion", tool_input: args };
  if (PM_ALLOW_TOOLS.has(name)) return { tool_name: name, tool_input: args, allowDirect: true };
  return { refuse: `${name || "a tool with no name"} isn't on the PM's allowlist` };
}

/** Extracts the last assistant text from an agy `transcript_full.jsonl` file. */
export function lastAgyAssistantText(file) {
  if (!file) return "";
  let lines;
  try { lines = fs.readFileSync(file, "utf8").split("\n"); } catch { return ""; }
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l || !l.includes("PLANNER_RESPONSE")) continue;
    try {
      const j = JSON.parse(l);
      if (j.type !== "PLANNER_RESPONSE") continue;
      const pr = j.plannerResponse ?? j.planner_response ?? j;
      const text = pr.response ?? pr.modifiedResponse ?? pr.text ?? j.text ?? "";
      if (typeof text === "string" && text.trim()) return text;
    } catch {}
  }
  return "";
}

/** Shell-quotes a path for `sh -c` hook commands so spaces/metacharacters cannot break or inject. */
const shQuote = (p) => `'${String(p).replace(/'/g, `'\\''`)}'`;

/** Reads the PM's hook template (`core/settings/agy-pm-hooks.json`) with `{{core}}` shell-quoted. */
export function pmHooksFor(core = CORE) {
  const raw = fs.readFileSync(`${CORE}/settings/agy-pm-hooks.json`, "utf8");
  const parsed = JSON.parse(raw);
  const replaceCmd = (cmd) => cmd.replace("{{core}}/pm-agy.mjs", shQuote(`${core}/pm-agy.mjs`));
  for (const group of Object.values(parsed)) {
    for (const handlers of Object.values(group)) {
      if (!Array.isArray(handlers)) continue;
      for (const h of handlers) {
        if (typeof h.command === "string") h.command = replaceCmd(h.command);
        if (Array.isArray(h.hooks)) {
          for (const sub of h.hooks) if (typeof sub.command === "string") sub.command = replaceCmd(sub.command);
        }
      }
    }
  }
  return parsed;
}

/** Installs the `"ringmaster-pm"` hook entry into `<project>/.agents/hooks.json` without clobbering other hooks. */
export function installPmHooks(project = PROJECT, core = CORE) {
  const dir = path.join(project, ".agents");
  const file = path.join(dir, "hooks.json");
  fs.mkdirSync(dir, { recursive: true });
  const existing = readJson(file, {});
  const merged = { ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}), ...pmHooksFor(core) };
  fs.writeFileSync(file, JSON.stringify(merged, null, 2) + "\n");
  // Keep .agents/ out of git status via .git/info/exclude
  const r = spawnSync("git", ["-C", project, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], { encoding: "utf8" });
  if (r.status === 0) {
    const ex = r.stdout.trim();
    let cur = "";
    try { cur = fs.readFileSync(ex, "utf8"); } catch {}
    if (!cur.split("\n").some(l => l.trim() === "/.agents/")) {
      fs.mkdirSync(path.dirname(ex), { recursive: true });
      fs.appendFileSync(ex, `${cur && !cur.endsWith("\n") ? "\n" : ""}# agy hooks (ringmaster)\n/.agents/\n`);
    }
  }
}

/** Removes the `"ringmaster-pm"` entry from `<project>/.agents/hooks.json` on clean exit. */
export function removePmHooks(project = PROJECT) {
  const file = path.join(project, ".agents", "hooks.json");
  const existing = readJson(file, null);
  if (!existing || typeof existing !== "object" || !(HOOK_KEY in existing)) return;
  delete existing[HOOK_KEY];
  if (Object.keys(existing).length === 0) {
    try { fs.unlinkSync(file); } catch {}
  } else {
    try { fs.writeFileSync(file, JSON.stringify(existing, null, 2) + "\n"); } catch {}
  }
}

/** Translates a single agy lifecycle hook event for the PM. */
export function pmHook(event, input = {}, env = process.env) {
  // Safety guard: never interfere with non-PM agy sessions running in the same repository
  if (env.RINGMASTER_PM !== "1") return event === "PreToolUse" ? { decision: "allow" } : {};

  const state = env.RINGMASTER_STATE || STATE;
  const conv = input.conversationId || "";
  const transcript = input.transcriptPath || (conv ? transcriptOf(conv) : "");
  const model = input.modelName || undefined;
  const cwd = input.cwd || input.workspacePaths?.[0] || env.RINGMASTER_PROJECT || PROJECT;
  const now = Date.now();

  if (event === "SessionStart") {
    patchPmState(state, {
      harness: "agy",
      ...(model ? { model } : {}),
      ...(conv ? { conversationId: conv } : {}),
      ...(transcript ? { transcriptPath: transcript } : {}),
      state: "idle",
      since: now,
    });
    const parts = [];
    try { parts.push(fs.readFileSync(PLAYBOOK, "utf8").trim()); } catch {}
    parts.push(AGY_PM_NOTE);
    const ctx = runClaudeHook("session-context.mjs", { hook_event_name: "SessionStart", session_id: conv, source: "startup", cwd }, env);
    const extra = ctx?.hookSpecificOutput?.additionalContext;
    if (typeof extra === "string" && extra.trim()) parts.push(extra.trim());
    return { injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n---\n\n") } }] };
  }

  if (event === "PreToolUse") {
    const mapped = toolOfPm(input.toolCall);
    if (mapped.refuse) return { decision: "deny", reason: mapped.refuse };
    // a reading tool goes ahead without the guard's process, unless it reaches the feedback intake (T817): then the guard
    // refuses it and counts it. So it does for any file a writing tool names, and for a command by the folder it runs in
    const at = path.resolve(cwd || ".", mapped.tool_name === "Bash" && mapped.tool_input.cwd || ".");
    let intake;
    try {
      const looks = mapped.tool_name === "Bash" ? [mapped] : looksOf(String(input.toolCall?.name ?? ""), input.toolCall?.args ?? {});
      intake = looks.find(l => readsFeedback(l.tool_name, l.tool_input, at));
    } catch { return { decision: "deny", reason: "the feedback intake's check failed on this call" }; }
    if (mapped.allowDirect && !intake) return { decision: "allow" };
    // as the members' hooks hand it on: a Read of the intake, whatever folder the call named (T883)
    if (intake) Object.assign(mapped, { tool_name: "Read", tool_input: { file_path: FEEDBACK } });
    const claudeIn = {
      hook_event_name: "PreToolUse",
      session_id: conv,
      cwd,
      transcript_path: transcript,
      tool_name: mapped.tool_name,
      tool_input: mapped.tool_input,
    };
    const res = runGuard(claudeIn, env);
    if (!res) return { decision: "deny", reason: "tool-guard failed or timed out" };
    const h = res.hookSpecificOutput;
    if (h?.permissionDecision === "deny" || res.decision === "block" || res.decision === "deny") {
      return { decision: "deny", reason: h?.permissionDecisionReason ?? res.reason ?? "refused by tool-guard" };
    }
    if (h?.updatedInput?.command && input.toolCall?.name === "run_command") {
      return { decision: "allow", overwrite: { CommandLine: h.updatedInput.command } };
    }
    return { decision: "allow" };
  }

  if (event === "PreInvocation") {
    const cur = readJson(pmFile(state), {});
    const patch = {
      harness: "agy",
      ...(model ? { model } : {}),
      ...(conv ? { conversationId: conv } : {}),
      ...(transcript ? { transcriptPath: transcript } : {}),
    };
    if (cur?.state !== "working") {
      patch.state = "working";
      patch.since = now;
    }
    const cp = lastCheckpoint(transcript);
    if (cp >= 0 && cp !== cur?.checkpoint) {
      patch.checkpoint = cp;
      runClaudeHook("session-context.mjs", { hook_event_name: "SessionStart", session_id: conv, source: "compact", cwd }, env);
    }
    patchPmState(state, patch);

    // Inject any pending digest lines accumulated while idle
    const digestFile = path.join(state, "bell-digest.json");
    const digest = readJson(digestFile, null);
    if (Array.isArray(digest) && digest.length) {
      try { fs.unlinkSync(digestFile); } catch {}
      return { injectSteps: [{ systemMessage: { systemMessage: `Since your last turn:\n- ${digest.join("\n- ")}` } }] };
    }
    return {};
  }

  if (event === "Stop") {
    const stopIn = {
      hook_event_name: "Stop",
      session_id: conv,
      cwd,
      transcript_path: transcript,
      stop_hook_active: Number(input.executionNum ?? 0) > 0 || input.continuationActive === true,
      last_assistant_message: lastAgyAssistantText(transcript),
    };
    const res = runClaudeHook("pm-guard.mjs", stopIn, env);
    if (res?.decision === "block" || res?.decision === "continue") {
      return { decision: "continue", reason: res.reason ?? "" };
    }
    patchPmState(state, {
      harness: "agy",
      ...(conv ? { conversationId: conv } : {}),
      ...(transcript ? { transcriptPath: transcript } : {}),
      state: "idle",
      since: now,
    });
    return {};
  }

  return {};
}

function isInside(root, target) {
  if (!root || !target) return false;
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/** Directories to add to agy's workspace sandbox via `--add-dir` for an interactive PM session:
 *  state (`dirname(STATE)` when under `.../ringmaster/<project>`, else `STATE`), harness (`RINGMASTER_HARNESS`),
 *  machine config dir (`dirname(MACHINE_FILE)`), and `DATA`/`TEAM` when outside `project`. */
export function pmAddDirs({
  project = PROJECT,
  state = STATE,
  harness = HARNESS,
  data = DATA,
  team = TEAM,
  machineFile = MACHINE_FILE,
  exists = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
} = {}) {
  const home = path.resolve(os.homedir());
  const tmp = path.resolve(os.tmpdir());
  const stateDir = state && path.basename(path.dirname(path.resolve(state))) === "ringmaster"
    ? path.dirname(path.resolve(state))
    : state;
  const configDir = machineFile ? path.dirname(path.resolve(machineFile)) : "";
  const candidates = [stateDir, harness, configDir, data, team];
  const out = [];
  const seen = new Set();
  for (const raw of candidates) {
    if (!raw) continue;
    const abs = path.resolve(raw);
    if (abs === "/" || abs === home || abs === tmp || abs === "/tmp") continue;
    if (project && (isInside(project, abs) || isInside(abs, project))) continue;
    if (seen.has(abs)) continue;
    if (!exists(abs)) continue;
    seen.add(abs);
    out.push(abs);
  }
  return out;
}

const hasFlag = (args, name) => args.some(a => a === name || a.startsWith(`${name}=`));
const existingAddDirs = (args) => {
  const dirs = new Set();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--add-dir" && args[i + 1]) dirs.add(path.resolve(args[++i]));
    else if (args[i].startsWith("--add-dir=")) dirs.add(path.resolve(args[i].slice("--add-dir=".length)));
  }
  return dirs;
};

/** Builds the `agy` CLI argument list for an interactive PM session, preserving any user overrides in `extraArgs`. */
export function pmAgyArgs({
  model = "",
  extraArgs = [],
  settingsFile = PM_SETTINGS_FILE,
  addDirs = [],
  hasSettings = (f) => Boolean(f) && fs.existsSync(f),
} = {}) {
  const args = [];
  if (!hasFlag(extraArgs, "--mode")) args.push("--mode", "auto");
  if (!hasFlag(extraArgs, "--settings") && hasSettings(settingsFile)) args.push("--settings", settingsFile);
  if (model && !hasFlag(extraArgs, "--model")) args.push("--model", model);
  const already = existingAddDirs(extraArgs);
  for (const d of addDirs) {
    if (!already.has(path.resolve(d))) args.push("--add-dir", d);
  }
  args.push(...extraArgs);
  return args;
}

/** Resolves the PM's agy model + effort against `agy models`. */
export function resolvePmAgyModel({ model = "", effort = "", listing = null } = {}) {
  const rawListing = listing ?? (() => {
    const r = spawnSync(agyBin(), ["models"], { encoding: "utf8", timeout: 60_000 });
    return r.status === 0 ? r.stdout : "";
  })();
  const res = resolveAgyModel(rawListing, { model, effort });
  return res.model || model || "";
}

export function runPm({ model = "", effort = "", extraArgs = [] } = {}) {
  const state = STATE;
  const project = PROJECT;
  const limits = readJson(`${CORE}/settings/context-limits.json`, {});
  const compactAt = Number(limits?.compactAt) || 120_000;

  let resolvedModel = "";
  try { resolvedModel = resolvePmAgyModel({ model, effort }); } catch { resolvedModel = model; }

  installPmHooks(project, CORE);
  const pmRec = readJson(pmFile(state), {});
  const tmux = pmRec?.tmux ?? null;
  patchPmState(state, { harness: "agy", ...(resolvedModel ? { model: resolvedModel } : {}), state: "idle", since: Date.now() });

  const addDirs = pmAddDirs({ project, state });
  const args = pmAgyArgs({ model: resolvedModel, extraArgs, addDirs });

  runInteractivePm({ bin: agyBin(), args, harness: "agy", state, project, tmux,
    extraEnv: { AGY_CLI_AUTO_COMPACT_OVERRIDE: String(compactAt) }, onCleanup: () => removePmHooks(project) });
}

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "hook") {
    const event = rest[0] || "";
    let raw = "";
    try { raw = fs.readFileSync(0, "utf8"); } catch {}
    let input = {};
    try { input = raw.trim() ? JSON.parse(raw) : {}; } catch {}
    const out = pmHook(event, input, process.env);
    process.stdout.write(JSON.stringify(out) + "\n");
  } else if (cmd === "run") {
    let model = "", effort = "";
    const extraArgs = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--model" && rest[i + 1]) { model = rest[++i]; }
      else if (rest[i] === "--effort" && rest[i + 1]) { effort = rest[++i]; }
      else if (rest[i] === "--") { extraArgs.push(...rest.slice(i + 1)); break; }
      else extraArgs.push(rest[i]);
    }
    runPm({ model, effort, extraArgs });
  } else {
    console.error("usage: pm-agy.mjs run [--model <m>] [--effort <e>] [-- <agy args>] | hook <Event>");
    process.exit(2);
  }
}
