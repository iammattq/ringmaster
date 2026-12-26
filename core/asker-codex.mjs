// Codex Feature conversations. Never give the model a shell to read files:
// the harness supplies the allowed context, and denies every native tool.
// A private home per question root keeps resume away from PM and worker chats.
import fs from "node:fs";
import path from "node:path";
import { spawn as nodeSpawn } from "node:child_process";
import { DISABLED, toml, trustHash, trustKey, writeHome } from "./codex-worker-config.mjs";
import { augmentedPath } from "./pm-config.mjs";
import { codexHome, machine } from "./board/usage-collect.mjs";
import { askerDenies } from "./tool-guard.mjs";

const settings = [
  ["sandbox_mode", "read-only"], ["approval_policy", "never"], ["web_search", "disabled"],
  ["mcp_servers", {}], ["shell_environment_policy.inherit", "none"],
  ["features.shell_tool", false],
  ...DISABLED.map(name => ["features." + name, false]),
];

function configure(home, instructions) {
  const file = path.join(home, "config.toml");
  const deny = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "The Feature asker has no native tools. Use the supplied context." } };
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  const handler = { type: "command", command: "printf %s " + quote(JSON.stringify(deny)), timeout: 10, onFailure: "block" };
  const key = trustKey(file, "PreToolUse");
  fs.writeFileSync(file, [
    ...settings.map(([k, v]) => k + " = " + toml(v)),
    "developer_instructions = " + toml(instructions),
    "hooks.PreToolUse = " + toml([{ hooks: [handler] }]),
    "hooks.state." + toml(key) + ".trusted_hash = " + toml(trustHash("PreToolUse", handler)),
  ].join("\n") + "\n", { mode: 0o600 });
}

export function codexArgs({ resume, model, effort }, images) {
  if (resume && !/^[a-z0-9-]+$/i.test(resume)) throw new Error("Invalid Codex conversation");
  return ["exec", ...(resume ? ["resume"] : []), "--json", "--skip-git-repo-check", "--ignore-rules",
    ...settings.flatMap(([k, v]) => ["-c", k + "=" + toml(v)]),
    ...(model ? ["--model", model] : []),
    ...(effort ? ["-c", "model_reasoning_effort=" + toml(effort)] : []),
    ...images.flatMap(file => ["--image", file]), ...(resume ? [resume] : []), "-"];
}

export async function callCodex(p, a, { cwd, env, context, instructions, timeoutMs, spawn = nodeSpawn }) {
  let home;
  try {
    if (!/^Q\d+$/.test(a.thread)) throw new Error("Invalid Feature thread");
    const thread = path.join(cwd, "codex", a.thread);
    const work = path.join(thread, "work");
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    const images = [], parts = [context];
    const checked = file => {
      const real = fs.realpathSync(file);
      if (askerDenies("Read", { file_path: real }, { env }) || !fs.statSync(real).isFile())
        throw new Error("Outside the asker's permitted files");
      return real;
    };
    for (const name of ["team-status.json", "decisions.json", "next.json", "PM-HANDOFF.md"]) {
      const file = path.join(p.data, name);
      if (!fs.existsSync(file)) continue;
      const real = checked(file);
      if (fs.statSync(real).size <= 65536) parts.push(name + "\n" + fs.readFileSync(real, "utf8"));
    }
    for (const file of a.images ?? []) {
      const real = checked(file);
      if (/\.(txt|md)$/i.test(file)) parts.push("Designer paste:\n" + fs.readFileSync(real, "utf8"));
      else images.push(real);
    }
    parts.push(a.landing, a.prompt); // the live queue (T1008) after the files, so an older note in them never reads as newer
    home = writeHome({ home: path.join(thread, "home"), userCodex: codexHome(machine()), core: "" });
    configure(home, instructions + "\nYou have no tools. Use the supplied project context and attachments. Say what you cannot check.");
    const args = codexArgs(a, images);
    return await new Promise(resolve => {
      const child = spawn(process.env.CODEX_BIN || "codex", args, {
        cwd: work, stdio: ["pipe", "pipe", "pipe"],
        env: { HOME: env.HOME, PATH: augmentedPath(), LANG: env.LANG, CODEX_HOME: home },
      });
      let output = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      const end = result => { clearTimeout(timer); resolve(result); };
      child.once("error", e => end({ ok: false, error: e.message }));
      child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
      child.stderr.resume();
      child.stdin.on("error", () => {});
      child.stdin.end(parts.filter(Boolean).join("\n\n"));
      child.once("close", code => {
        let session = a.resume, text = "", complete = false, failed = false;
        for (const line of output.split("\n")) {
          if (!line.trim()) continue;
          let event;
          try { event = JSON.parse(line); } catch { failed = true; continue; }
          if (event.type === "thread.started") session = event.thread_id;
          if (event.type === "turn.failed") failed = true;
          if (event.type === "turn.completed") complete = true;
          if (event.type === "item.completed" && event.item?.type === "agent_message") text = String(event.item.text ?? "").trim();
        }
        if (code !== 0 || failed || !complete || !text || !session || (a.resume && a.resume !== session))
          return end({ ok: false, error: "Codex did not complete this Feature turn" });
        end({ ok: true, session, text });
      });
    });
  } catch (e) { return { ok: false, error: e.message }; }
  finally {
    // The conversation persists between turns. The login copy need not.
    if (home) fs.rmSync(path.join(home, "auth.json"), { force: true });
  }
}
