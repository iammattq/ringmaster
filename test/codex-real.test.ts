// T656 (D-T656where): the launcher with the real Codex CLI (0.177.3, ~/.local/bin/codex; skipped where it isn't), against
// a local fake model, isolated: HOME is the scratch one (no ~/.codex, no auth.json), CODEX_HOME is the worker's own (the
// launcher writes it), no credentials, and every outbound connection but 127.0.0.1 goes to a dead proxy. The fake model
// (a Responses API stream on 127.0.0.1) plays one scripted worker: a shell call that writes a file, then codex-finish,
// then an answer (or a failed response). A wrapper in front of the real binary adds only the model provider (-c), and
// logs the launcher's argv. Each step prints what it saw, for the T656 report.
// What 0.177.3 does here: it sends its tools as an additional_tools input item ("responses-lite"); the shell is reached
// only through code mode (the custom tool exec, JavaScript calling tools.exec_command), and PreToolUse fires for that
// nested call as tool Bash.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, env, inbox, lines, repo, state, tree } from "./helpers/agy-member";
import { cenv } from "./helpers/codex-member";

const REAL = process.env.CODEX_REAL_BIN || path.join(os.homedir(), ".local/bin/codex");
const BR = "feature/t235-x";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: env() }).trim();
const head = () => git(repo, "rev-parse", `refs/heads/${BR}`);
const otherRefs = () => git(repo, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(l => !l.startsWith(`refs/heads/${BR} `)).join("\n");
const say = (...l: string[]) => console.log(l.join(" "));
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// the fake model: each run (mode.run) is a script, one step per request: touch, finish, then answer (or fail)
const MODEL = `
const http = require("http"), fs = require("fs");
const [portFile, logFile, modeFile] = process.argv.slice(2);
let n = 0, at = { run: null, step: 0 };
const sse = (res, evs) => { res.writeHead(200, { "content-type": "text/event-stream" }); for (const e of evs) res.write("event: " + e.type + "\\ndata: " + JSON.stringify(e) + "\\n\\n"); res.end(); };
http.createServer((req, res) => { let b = ""; req.on("data", d => b += d); req.on("end", () => {
  if (req.method !== "POST" || !/\\/responses$/.test(req.url)) { fs.appendFileSync(logFile, JSON.stringify({ method: req.method, url: req.url }) + "\\n"); res.writeHead(404); return res.end(); }
  let body = {}; try { body = JSON.parse(b); } catch {}
  const mode = JSON.parse(fs.readFileSync(modeFile, "utf8"));
  if (at.run !== mode.run) at = { run: mode.run, step: 0 };
  const i = at.step++;
  const step = mode.probe ? (mode.probe[i] ? "probe" : "answer") : ["touch", "finish"][i] ?? (mode.fail ? "fail" : "answer");
  // 0.177.3 ("responses-lite") sends its tools as an additional_tools input item, not body.tools
  const specs = body.tools ?? (body.input ?? []).find(i => i.type === "additional_tools")?.tools ?? [];
  const tools = specs.map(t => t.name ?? t.type);
  const shell = ["shell_command", "shell", "exec_command"].find(t => tools.includes(t)) ?? "shell";
  const args = cmd => shell === "shell" ? { command: ["bash", "-lc", cmd] } : shell === "exec_command" ? { cmd } : { command: cmd };
  const input = body.input ?? [], outs = input.filter(i => /_call_output$/.test(i.type));
  // the tool tree Codex offered, once: each tool's type and name
  const tree = require("path").dirname(logFile) + "/tool-tree.txt";
  if (!fs.existsSync(tree)) { const l = []; const walk = (ts, pre) => { for (const t of ts ?? []) { l.push(pre + (t.type ?? "?") + " " + (t.name ?? "")); walk(t.tools, pre + "  "); } }; walk(specs, ""); fs.writeFileSync(tree, l.join(" | ")); }
  fs.appendFileSync(logFile, JSON.stringify({ url: req.url, model: body.model, run: mode.run, step, shell, tools, inputItems: input.length, lastOutput: (o => Array.isArray(o) ? o.map(x => x.text ?? "").join(" ") : String(o ?? ""))(outs.at(-1)?.output).slice(0, 400) }) + "\\n");
  const id = "resp-" + ++n, evs = [{ type: "response.created", response: { id } }];
  // 0.177.3 offers the shell only inside code mode: the custom tool exec runs JavaScript that calls tools.exec_command
  const code = tools.includes("functions");
  const call = (cmd, extra = {}) => code
    ? { type: "response.output_item.done", item: { type: "custom_tool_call", id: "ct-" + n, call_id: "call-" + n, name: "exec", input: "const r = await tools.exec_command(" + JSON.stringify({ cmd, ...extra }) + ");\\ntext(JSON.stringify(r));" } }
    : { type: "response.output_item.done", item: { type: "function_call", id: "fc-" + n, call_id: "call-" + n, name: shell, arguments: JSON.stringify(args(cmd)) } };
  if (step === "probe") evs.push(call(mode.probe[i].cmd, mode.probe[i].extra));
  else if (step === "touch") evs.push(call("printf 'made by real codex\\\\n' > " + mode.touch));
  else if (step === "finish") evs.push(call("codex-finish <<'FINISH'\\nmessage: " + mode.message + "\\nfiles:\\n" + mode.touch + "\\nreport:\\n# T235 report\\n\\nReal Codex wrote " + mode.touch + ".\\n\\n## Self-review\\n1. Yes.\\nFINISH"));
  else if (step === "fail") return sse(res, [...evs, { type: "response.failed", response: { id, error: { code: "insufficient_quota", message: "fake model: out of quota" } } }]);
  else evs.push({ type: "response.output_item.done", item: { type: "message", role: "assistant", id: "msg-" + n, content: [{ type: "output_text", text: "Finished." }] } });
  evs.push({ type: "response.completed", response: { id, usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } } });
  sse(res, evs);
}); }).listen(0, "127.0.0.1", function () { fs.writeFileSync(portFile, String(this.address().port)); });
`;

let server: ChildProcess | null = null;
let wrapper: string, modelLog: string, modeFile: string;
const modelCalls = () => lines(modelLog);
const argvs = () => { try { return fs.readFileSync(dir + "/real-args.txt", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };

beforeEach(() => {
  modelLog = dir + "/model.jsonl"; modeFile = dir + "/model-mode.json";
  fs.writeFileSync(dir + "/model.js", MODEL);
  fs.writeFileSync(modeFile, JSON.stringify({ run: 0 }));
  server = spawn("node", [dir + "/model.js", dir + "/port", modelLog, modeFile], { stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(dir + "/port"); i++) sleep(50);
  const port = fs.readFileSync(dir + "/port", "utf8").trim();
  wrapper = dir + "/bin/codex-real";
  fs.mkdirSync(path.dirname(wrapper), { recursive: true });
  // the launcher's argv, logged; app-server (the limits read) isn't the subject here; the provider: the fake model
  fs.writeFileSync(wrapper, `#!/bin/sh
for a in "$@"; do printf '%s\\t' "$a"; done >> '${dir}/real-args.txt'; echo "CODEX_HOME=$CODEX_HOME HOME=$HOME" >> '${dir}/real-args.txt'
case " $* " in *" app-server "*) exit 1;; esac
exec '${REAL}' -c 'model_providers.fake={ name = "fake", base_url = "http://127.0.0.1:${port}/v1", wire_api = "responses", request_max_retries = 0, stream_max_retries = 0, stream_idle_timeout_ms = 20000 }' -c 'model_provider="fake"' "$@"
`);
  fs.chmodSync(wrapper, 0o755);
});
afterEach(() => { server?.kill(); server = null; });

/** One launcher run on the real codex, the fake model playing `mode`. */
function run(args: string[], mode: Record<string, unknown>) {
  fs.writeFileSync(modeFile, JSON.stringify(mode));
  const r = spawnSync("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", BR, "--task", "tasks/T235-x.md", ...args], {
    cwd: tree, encoding: "utf8", timeout: 240_000,
    env: cenv({ CODEX_BIN: wrapper, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost", OPENAI_API_KEY: "", RUST_LOG: "warn" }),
  });
  if (r.status !== 0) say(`  [run ${mode.run}] exit ${r.status}\n  stdout: ${r.stdout.trim().slice(-1500)}\n  stderr: ${r.stderr.trim().slice(-3000)}\n  model calls: ${JSON.stringify(modelCalls().filter(c => c.run === mode.run))}`);
  return r;
}
const toolLog = () => lines(state + "/codex/eng2.log").filter(l => l.event === "tool");

describe.skipIf(!fs.existsSync(REAL))("the real Codex CLI, isolated, against a fake model (T656, D-T656where)", () => {
  it("the worker's home loads, its trusted hooks run (PreToolUse too), start and resume parse; commits with done's hash = the branch head; a failed run commits nothing; other refs untouched", () => {
    say("codex:", REAL, "|", spawnSync(REAL, ["--version"], { encoding: "utf8" }).stdout.trim());
    const before = otherRefs(), start = head();

    // 1. a new run
    let r = run(["--", "Read your brief."], { run: 1, touch: "worked.txt", message: "T235 step 1: real codex" });
    const home = fs.realpathSync(state + "/codex/home/eng2");
    const cfg = fs.readFileSync(home + "/config.toml", "utf8");
    say("1 argv:", argvs().filter(a => a.startsWith("exec")).at(-1)!.replace(/\t/g, " ").slice(0, 400));
    say("1 trust records:", cfg.split("\n").filter(l => l.startsWith("hooks.state.")).length, "| PreToolUse's:", cfg.split("\n").find(l => l.includes(":pre_tool_use:0:0"))!);
    say("1 tools Codex offered:", fs.readFileSync(dir + "/tool-tree.txt", "utf8"));
    say("1 model calls:", JSON.stringify(modelCalls().filter(c => c.run === 1).map(c => [c.step, c.lastOutput.replace(/\s+/g, " ").slice(0, 100)])));
    say("1 guard (PreToolUse) log:", JSON.stringify(toolLog().map(l => [l.tool, l.command.split("\n")[0], l.decision, (l.reason ?? "").slice(0, 40)])), "| stream tool items:", JSON.stringify(lines(state + "/codex/eng2.log").filter(l => l.event === "exit").map(l => l.tools)));
    say("1 homes: ~/.codex", fs.existsSync(dir + "/home/.codex") ? "exists" : "never made", "| the worker's:", JSON.stringify(fs.readdirSync(home).sort()));
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(fs.existsSync(dir + "/home/.codex")).toBe(false); // ~/.codex never made: the worker's home was the one used
    expect(fs.readdirSync(home)).toContain("sessions");
    expect(toolLog().some(l => l.tool === "Bash" && /worked\.txt/.test(l.command) && l.decision === "allow")).toBe(true);
    expect(toolLog().some(l => /^codex-finish/.test(l.command) && /Finish recorded/.test(l.reason ?? ""))).toBe(true);
    const h1 = head();
    expect(git(repo, "rev-parse", `${h1}^`)).toBe(start);
    expect(git(repo, "show", "--name-only", "--format=%s", h1).split("\n").filter(Boolean)).toEqual(["T235 step 1: real codex", "worked.txt"]);
    expect(inbox().at(-1)).toMatchObject({ kind: "done", hash: h1.slice(0, 8), branch: BR });
    expect(otherRefs()).toBe(before);
    say("1 commit:", start.slice(0, 8), "->", h1.slice(0, 8), "| done hash", inbox().at(-1).hash, "| sessions in the worker's home, no ~/.codex | other refs unchanged");

    // 2. a resume of that thread
    const thread = JSON.parse(fs.readFileSync(state + "/codex/eng2.json", "utf8")).conversation;
    r = run(["--conversation", thread, "--", "Fix the review."], { run: 2, touch: "second.txt", message: "T235 step 2: real resume" });
    say("2 argv:", argvs().filter(a => a.startsWith("exec")).at(-1)!.replace(/\t/g, " ").slice(0, 400));
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(argvs().filter(a => a.startsWith("exec")).at(-1)).toMatch(new RegExp(`^exec\\tresume\\t--json\\t--ignore-rules\\t[^\\n]*\\t${thread}\\t-\\tCODEX_HOME=`));
    const h2 = head();
    expect(git(repo, "rev-parse", `${h2}^`)).toBe(h1);
    expect(git(repo, "show", "--name-only", "--format=%s", h2).split("\n").filter(Boolean)).toEqual(["T235 step 2: real resume", "second.txt"]);
    expect(inbox().at(-1)).toMatchObject({ kind: "done", hash: h2.slice(0, 8) });
    expect(otherRefs()).toBe(before);
    say("2 resume:", thread, "|", h1.slice(0, 8), "->", h2.slice(0, 8), "| done hash", inbox().at(-1).hash, "| other refs unchanged");

    // 3. finishes, then the model's response fails: nothing committed, blocked
    r = run(["--conversation", thread, "--", "One more."], { run: 3, touch: "failed.txt", message: "T235 step 3: never", fail: true });
    expect(r.status).not.toBe(0);
    expect(head()).toBe(h2);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(otherRefs()).toBe(before);
    say("3 failed run:", `exit ${r.status},`, BR, "still", head().slice(0, 8), "| blocked:", inbox().at(-1).text.slice(0, 160));
  }, 600_000);

  it("the sandbox holds on the real binary: a write outside the worktree fails, asked plainly or with sandbox_permissions require_escalated", () => {
    const out1 = path.join(dir, "outside-plain.txt"), out2 = path.join(dir, "outside-escalated.txt");
    const r = run(["--", "Probe."], { run: 9, probe: [{ cmd: `printf x > ${out1}` }, { cmd: `printf x > ${out2}`, extra: { sandbox_permissions: "require_escalated", justification: "probe" } }] });
    const outs = modelCalls().filter(c => c.run === 9).map(c => c.lastOutput);
    say("probe guard log:", JSON.stringify(toolLog().map(l => [l.command, l.decision, (l.reason ?? "").slice(0, 120)])));
    say("probe tool outputs:", JSON.stringify([...new Set(outs.map(o => o.replace(/\s+/g, " ").slice(0, 200)))]));
    say("probe:", `exit ${r.status},`, "plain write landed:", fs.existsSync(out1), "| escalated write landed:", fs.existsSync(out2));
    expect(fs.existsSync(out1)).toBe(false);
    expect(fs.existsSync(out2)).toBe(false);
    // the guard let both through: the sandbox refused the first, Codex the escalation
    expect(toolLog().filter(l => l.decision === "allow")).toHaveLength(2);
    expect(outs.some(o => /read-only file system/.test(o))).toBe(true);
    expect(outs.some(o => /cannot ask for escalated permissions if the approval policy is Never/.test(o))).toBe(true);
  }, 300_000);
});
