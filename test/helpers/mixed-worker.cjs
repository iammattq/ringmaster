// The client side of T678. Loaded inside the Codex double after its first tool,
// or run as the Claude double, which runs its own hook and heavy command.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { FAKE_DIR: dir, FAKE_SESSION: session, FAKE_CORE: core, FAKE_TIME: timestamp } = process.env;
const codex = require.main !== module;
const cwd = process.cwd();
const input = Number(process.env.FAKE_INPUT);
const file = codex ? path.join(process.env.CODEX_HOME, "sessions", session + ".jsonl")
  : path.join(process.env.HOME, ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"), session + ".jsonl");
const usage = { input_tokens: input, cached_input_tokens: 9000, output_tokens: 10 };
const event = { type: "event_msg", payload: { type: "token_count", info: { last_token_usage: usage, total_token_usage: usage } } };
const records = codex ? [
  { type: "session_meta", payload: { id: session, cwd } }, event, event, // replayed event
] : [
  { type: "assistant", message: { role: "assistant", id: session, model: "claude-opus-5-5",
    usage: { input_tokens: input - 9000, cache_read_input_tokens: 9000, output_tokens: 10 } } },
];
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, records.map(r => JSON.stringify({ timestamp, ...r }) + "\n").join(""));
if (codex) fs.symlinkSync(file, dir + "/rollout.jsonl");

const hook = () => execFileSync("node", [core + "/member-notes.mjs"], {
  input: JSON.stringify({ hook_event_name: "PostToolUse", cwd, session_id: session }),
});
if (!codex) {
  execFileSync("node", [core + "/sessions.mjs", "started"], { input: JSON.stringify({ cwd, session_id: session }) });
  hook();
}
fs.writeFileSync(dir + "/ready", "");
const until = Date.now() + 60000;
while (!fs.existsSync(dir + "/go")) {
  if (!fs.existsSync(dir)) process.exit(1);
  if (Date.now() > until) throw Error("mixed worker timed out waiting for notes");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
}
if (!codex) {
  fs.writeFileSync(dir + "/notes", hook());
  fs.writeFileSync(dir + "/result", execFileSync("node", [core + "/heavy.mjs", "mixed", "--kind", "suite", "--on", "pc", "sh", "job.sh"]));
}
