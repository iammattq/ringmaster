// A Codex worker's own Codex config (T656): a CODEX_HOME per member under STATE/codex/home/<name>, written before every
// start and resume, and which Codex it runs on (T1094). Nothing of the designer's ~/.codex loads but a copy of auth.json.
// The harness's hooks are in config.toml, each recorded as trusted by Codex's own hash of it (codex-rs version_for_toml and
// hook_hash, at rust-v0.177.3), with no --dangerously-bypass-hook-trust: a hash Codex reads differently leaves them
// untrusted, no heartbeat comes and the run is stopped. The safety settings also go on the command line (`-c`).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The Codex versions a worker may run on, newest first. One is added only once test/codex-real.test.ts passes on it. */
export const VERSIONS = ["0.177.3"];
/** The codex one launcher run uses, { bin, version } (T1094): CODEX_BIN as it is, else `onPath` when its version is
 *  listed, else the newest listed one mise or Codex's own installer keeps. { version } alone, PATH's, when none is. */
export function findProgram({ onPath, home, bin = process.env.CODEX_BIN }) {
  const versionOf = f => /^codex-cli (\S+)/m.exec(spawnSync(f, ["--version"], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }).stdout ?? "")?.[1] ?? "";
  if (bin) return { bin, version: versionOf(bin) };
  const releases = path.join(home, ".codex/packages/standalone/releases");
  let names = []; try { names = fs.readdirSync(releases); } catch {}
  const kept = v => [path.join(home, ".local/share/mise/installs/codex", v, "bin/codex"), ...names.filter(n => n.startsWith(`${v}-`)).map(n => path.join(releases, n, "bin/codex"))].find(f => versionOf(f) === v);
  const version = onPath ? versionOf(onPath) : "";
  if (VERSIONS.includes(version)) {
    // its real file, so an update that moves the link mid-run changes nothing (a mise shim's real file is mise itself)
    const real = fs.realpathSync(onPath);
    return { bin: path.basename(real) === "codex" ? real : kept(version) ?? onPath, version };
  }
  for (const v of VERSIONS) { const f = kept(v); if (f) return { bin: f, version: v }; }
  return { version };
}
/** Codex's hook events the harness answers, and each one's key label in Codex's trust records. */
export const HOOK_EVENTS = { SessionStart: "session_start", UserPromptSubmit: "user_prompt_submit", PreToolUse: "pre_tool_use", PostToolUse: "post_tool_use", PostCompact: "post_compact", Stop: "stop" };
/** Every hook event the harness gives any Codex session, for the trust records: the PM's PermissionRequest too, which no
 *  worker has (T1016). */
const EVENT_LABELS = { ...HOOK_EVENTS, PermissionRequest: "permission_request" };
/** Codex features a worker never uses: subagents (the role's self-review is done by hand), the tools past the shell,
 *  apply_patch and view_image, plugins and their hooks, memories, and unified exec (its write_stdin feeds a running command input no
 *  PreToolUse sees). Each a feature name in Codex 0.177.3's config schema. */
export const DISABLED = ["multi_agent", "browser_use", "computer_use", "image_generation", "apps", "plugins", "plugin_hooks", "memories", "unified_exec", "unified_exec_tty"];
export const HOOK_TIMEOUT_S = 30;

/** A value as TOML (strings, booleans, numbers, arrays, tables as inline tables). */
export function toml(v) {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return `[${v.map(toml).join(", ")}]`;
  const e = Object.entries(v ?? {});
  return e.length ? `{ ${e.map(([k, x]) => `${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${toml(x)}`).join(", ")} }` : "{}";
}

/** The safety settings, [key, value]: in the worker's config.toml and on every codex command line. */
export function safety({ scratch }) {
  return [
    ["sandbox_mode", "workspace-write"],
    ["sandbox_workspace_write.network_access", false],
    ["sandbox_workspace_write.exclude_tmpdir_env_var", true],
    ["sandbox_workspace_write.exclude_slash_tmp", true],
    ["sandbox_workspace_write.writable_roots", scratch ? [scratch] : []],
    ["approval_policy", "never"],
    ["web_search", "disabled"],
    ["mcp_servers", {}],
    // the shell gets only the core variables (HOME, PATH, TMPDIR and the like), none of the launcher's (T656 review)
    ["shell_environment_policy.inherit", "core"],
    ...DISABLED.map(f => [`features.${f}`, false]),
  ];
}

const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
/** The harness's hook for `event`, as Codex's config holds it. */
export function hookHandler(event, core, node = process.execPath) {
  return {
    type: "command",
    command: [node, `${core}/codex-member.mjs`, "hook", event].map(quote).join(" "),
    timeout: HOOK_TIMEOUT_S,
    ...(event === "PreToolUse" ? { onFailure: "block" } : {}),
  };
}

const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
/** Codex's trust hash for one hook (no matcher), as it computes it: sha256 over the sorted JSON of
 *  { event_name, hooks: [the normalized handler] }; the handler normalized with its timeout and async: false. */
export function trustHash(event, handler) {
  const identity = { event_name: EVENT_LABELS[event], hooks: [{ async: false, ...handler }] };
  return "sha256:" + crypto.createHash("sha256").update(JSON.stringify(sorted(identity))).digest("hex");
}

/** The key Codex keeps a hook's trust under: <source file>:<event label>:<group>:<handler>. */
export const trustKey = (file, event) => `${file}:${EVENT_LABELS[event]}:0:0`;

/** The worker's config.toml text. `home` is its CODEX_HOME (a real path: Codex names hooks by the file they came from). */
export function workerConfig({ home, core, scratch, node = process.execPath }) {
  const file = path.join(home, "config.toml");
  const lines = ["# Written by Ringmaster's core/codex-member.mjs before every Codex worker run (T656). Edits are overwritten.",
    ...safety({ scratch }).map(([k, v]) => `${k} = ${toml(v)}`)];
  for (const event of Object.keys(HOOK_EVENTS)) {
    const h = hookHandler(event, core, node);
    lines.push(`hooks.${event} = ${toml([{ hooks: [h] }])}`);
    lines.push(`hooks.state.${JSON.stringify(trustKey(file, event))}.trusted_hash = ${toml(trustHash(event, h))}`);
  }
  return lines.join("\n") + "\n";
}

/** Writes the worker's CODEX_HOME (mode 700): config.toml, and auth.json copied from the designer's Codex home (600).
 *  Returns the home's real path. */
export function writeHome({ home, core, scratch, userHome = process.env.HOME || os.homedir(), userCodex = process.env.RINGMASTER_USER_CODEX_HOME || path.join(userHome, ".codex") }) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.chmodSync(home, 0o700);
  const real = fs.realpathSync(home);
  fs.writeFileSync(path.join(real, "config.toml"), workerConfig({ home: real, core, scratch }), { mode: 0o600 });
  for (const f of ["hooks.json"]) fs.rmSync(path.join(real, f), { force: true });
  const auth = path.join(userCodex, "auth.json");
  if (fs.existsSync(auth)) { fs.copyFileSync(auth, path.join(real, "auth.json")); fs.chmodSync(path.join(real, "auth.json"), 0o600); }
  return real;
}
