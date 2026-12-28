// T656 (D-T656where): the launcher with the real Codex CLI (0.177.3, ~/.local/bin/codex; skipped where it isn't, unless
// CODEX_REAL=1, which makes a missing binary or another version fail, T663), against a local fake model, isolated: HOME
// is the scratch one (no ~/.codex, no auth.json), CODEX_HOME is the worker's own (the launcher writes it), no
// credentials, and every outbound connection but 127.0.0.1 goes to a dead proxy: a listener that logs each connection
// and drops it (T663). What reaches it, after each test: only Codex's own Statsig client (feature flags and event
// logging), CONNECT ab.chatgpt.com:443, dropped unanswered; nothing else (the PM, T663: Statsig itself is Codex's
// network, outside the card). The fake model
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
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE, data, dir, env, inbox, lines, repo, state, tree } from "./helpers/agy-member";
import { cenv, fakePc } from "./helpers/codex-member";
import { VERSIONS } from "../core/codex-worker-config.mjs";

const REAL = process.env.CODEX_REAL_BIN || path.join(os.homedir(), ".local/bin/codex");
// the version REAL must be: every one core/codex-worker-config.mjs lists is run here before it is listed (T1094)
const VERSION = process.env.CODEX_REAL_VERSION || VERSIONS[0];
// CODEX_REAL=1: the run that has to prove something (the PC's); a missing binary fails there instead of skipping
const WANT = process.env.CODEX_REAL === "1";
const BR = "feature/t235-x";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: env() }).trim();
const head = () => git(repo, "rev-parse", `refs/heads/${BR}`);
const otherRefs = () => git(repo, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(l => !l.startsWith(`refs/heads/${BR} `)).join("\n");
const say = (...l: string[]) => console.log(l.join(" "));
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// the dead proxy: every connection logged (its first line, as a proxy would read CONNECT host:port) and dropped
const PROXY = `
const net = require("net"), fs = require("fs");
const [portFile, logFile] = process.argv.slice(2);
net.createServer(s => {
  let first = "", done = false;
  const note = () => { if (done) return; done = true; fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), first: first.split("\\r\\n")[0].slice(0, 200) }) + "\\n"); s.destroy(); };
  s.on("data", d => { first += d; if (first.includes("\\n")) note(); }); s.on("error", note); s.on("close", note);
  setTimeout(note, 500);
}).listen(0, "127.0.0.1", function () { fs.writeFileSync(portFile, String(this.address().port)); });
`;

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
  fs.appendFileSync(logFile, JSON.stringify({ url: req.url, model: body.model, run: mode.run, step, shell, tools, inputItems: input.length, lastOutput: (o => Array.isArray(o) ? o.map(x => x.text ?? "").join(" ") : String(o ?? ""))(outs.at(-1)?.output).slice(0, mode.long ? 4000 : 400), pictures: [outs.at(-1)?.output].flat().filter(x => x?.type === "input_image").map(x => x.image_url), pcJob: (m => m ? m[0] : null)(JSON.stringify(input).match(/The harness ran your PC job[^]{0,4000}/)) }) + "\\n");
  const id = "resp-" + ++n, evs = [{ type: "response.created", response: { id } }];
  // 0.177.3 offers the shell only inside code mode: the custom tool exec runs JavaScript that calls tools.exec_command
  const code = tools.includes("functions");
  const call = (cmd, extra = {}) => code
    ? { type: "response.output_item.done", item: { type: "custom_tool_call", id: "ct-" + n, call_id: "call-" + n, name: "exec", input: "const r = await tools.exec_command(" + JSON.stringify({ cmd, ...extra }) + ");\\ntext(JSON.stringify(r));" } }
    : { type: "response.output_item.done", item: { type: "function_call", id: "fc-" + n, call_id: "call-" + n, name: shell, arguments: JSON.stringify(args(cmd)) } };
  // T662: the exec tool's description (it lists the nested tools code mode offers), once
  const desc = require("path").dirname(logFile) + "/exec-desc.txt";
  if (!fs.existsSync(desc)) { const ex = specs.find(t => t.name === "exec"); fs.writeFileSync(desc, String(ex?.description ?? "")); }
  // a probe step: a shell command, code-mode JavaScript (js), or a direct function call (fn, in namespace ns)
  const p = step === "probe" ? mode.probe[i] : null;
  if (p?.js) evs.push({ type: "response.output_item.done", item: { type: "custom_tool_call", id: "ct-" + n, call_id: "call-" + n, name: "exec", input: p.js } });
  else if (p?.fn) evs.push({ type: "response.output_item.done", item: { type: "function_call", id: "fc-" + n, call_id: "call-" + n, name: p.fn, ...(p.ns ? { namespace: p.ns } : {}), arguments: JSON.stringify(p.args ?? {}) } });
  else if (p) evs.push(call(p.cmd, p.extra));
  else if (step === "touch") evs.push(call("printf 'made by real codex\\\\n' > " + mode.touch));
  else if (step === "finish") evs.push(call("codex-finish <<'FINISH'\\nmessage: " + mode.message + "\\nfiles:\\n" + mode.touch + "\\nreport:\\n# T235 report\\n\\nReal Codex wrote " + mode.touch + ".\\n\\n## Self-review\\n1. Yes.\\nFINISH"));
  else if (step === "fail") return sse(res, [...evs, { type: "response.failed", response: { id, error: { code: "insufficient_quota", message: "fake model: out of quota" } } }]);
  else evs.push({ type: "response.output_item.done", item: { type: "message", role: "assistant", id: "msg-" + n, content: [{ type: "output_text", text: "Finished." }] } });
  evs.push({ type: "response.completed", response: { id, usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } } });
  sse(res, evs);
}); }).listen(0, "127.0.0.1", function () { fs.writeFileSync(portFile, String(this.address().port)); });
`;

let server: ChildProcess | null = null, proxy: ChildProcess | null = null;
let wrapper: string, modelLog: string, modeFile: string, proxyUrl: string, proxyLog: string;
const proxyHits = () => lines(proxyLog);
const modelCalls = () => lines(modelLog);
const argvs = () => { try { return fs.readFileSync(dir + "/real-args.txt", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };

beforeEach(() => {
  modelLog = dir + "/model.jsonl"; modeFile = dir + "/model-mode.json";
  fs.writeFileSync(dir + "/model.js", MODEL);
  fs.writeFileSync(modeFile, JSON.stringify({ run: 0 }));
  server = spawn("node", [dir + "/model.js", dir + "/port", modelLog, modeFile], { stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(dir + "/port"); i++) sleep(50);
  const port = fs.readFileSync(dir + "/port", "utf8").trim();
  proxyLog = dir + "/proxy.jsonl";
  fs.writeFileSync(dir + "/proxy.js", PROXY);
  proxy = spawn("node", [dir + "/proxy.js", dir + "/proxy-port", proxyLog], { stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(dir + "/proxy-port"); i++) sleep(50);
  proxyUrl = `http://127.0.0.1:${fs.readFileSync(dir + "/proxy-port", "utf8").trim()}`;
  wrapper = dir + "/bin/codex-real";
  fs.mkdirSync(path.dirname(wrapper), { recursive: true });
  // the launcher's argv, logged; app-server (the limits read) isn't the subject here; the provider: the fake model
  // T662: codex's --json stream copied to stream.jsonl; PROBE_TTY=1 turns unified_exec_tty back on for one run (the
  // launcher's --disable dropped, its config line flipped), to show what write_stdin does without the setting
  fs.writeFileSync(wrapper, `#!/bin/bash
for a in "$@"; do printf '%s\\t' "$a"; done >> '${dir}/real-args.txt'; echo "CODEX_HOME=$CODEX_HOME HOME=$HOME" >> '${dir}/real-args.txt'
case " $* " in *" app-server "*) exit 1;; " --version ") exec '${REAL}' --version;; esac
a=("$@"); out=()
for ((i = 0; i < \${#a[@]}; i++)); do
  if [ -n "$PROBE_TTY" ] && [ "\${a[i]}" = --disable ] && [ "\${a[i+1]}" = unified_exec_tty ]; then i=$((i + 1)); continue; fi
  out+=("\${a[i]}")
done
[ -n "$PROBE_NOPRE" ] && sed -i '/:pre_tool_use:0:0/d' "$CODEX_HOME/config.toml"
[ -n "$PROBE_TTY" ] && sed -i 's/^features.unified_exec_tty = false$/features.unified_exec_tty = true/' "$CODEX_HOME/config.toml"
'${REAL}' -c 'model_providers.fake={ name = "fake", base_url = "http://127.0.0.1:${port}/v1", wire_api = "responses", request_max_retries = 0, stream_max_retries = 0, stream_idle_timeout_ms = 20000 }' -c 'model_provider="fake"' "\${out[@]}" | tee -a '${dir}/stream.jsonl'
exit \${PIPESTATUS[0]}
`);
  fs.chmodSync(wrapper, 0o755);
});
afterEach(() => {
  server?.kill(); server = null; proxy?.kill(); proxy = null;
  // the proxy every outbound connection is sent to: only Statsig's CONNECTs, each dropped (no response, nothing through)
  say("dead proxy connections:", JSON.stringify(proxyHits()));
  expect(proxyHits().filter(h => h.first !== "CONNECT ab.chatgpt.com:443 HTTP/1.1")).toEqual([]);
});

/** One launcher run on the real codex, the fake model playing `mode`. */
function run(args: string[], mode: Record<string, unknown>, extra: Record<string, string> = {}) {
  fs.writeFileSync(modeFile, JSON.stringify(mode));
  const r = spawnSync("node", [CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", BR, "--task", "tasks/T235-x.md", ...args], {
    cwd: tree, encoding: "utf8", timeout: 240_000,
    env: cenv({ CODEX_BIN: wrapper, HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl, ALL_PROXY: proxyUrl, https_proxy: proxyUrl, http_proxy: proxyUrl, all_proxy: proxyUrl, NO_PROXY: "127.0.0.1,localhost", OPENAI_API_KEY: "", RUST_LOG: "warn", ...extra }),
  });
  if (r.status !== 0) say(`  [run ${mode.run}] exit ${r.status}\n  stdout: ${r.stdout.trim().slice(-1500)}\n  stderr: ${r.stderr.trim().slice(-3000)}\n  model calls: ${JSON.stringify(modelCalls().filter(c => c.run === mode.run))}`);
  return r;
}
const toolLog = () => lines(state + "/codex/eng2.log").filter(l => l.event === "tool");

describe.skipIf(!WANT && !fs.existsSync(REAL))("the real Codex CLI, isolated, against a fake model (T656, D-T656where)", () => {
  it(`is the real binary, ${VERSION} (T663: with CODEX_REAL=1 a missing one fails, not skips)`, () => {
    expect(fs.existsSync(REAL), `CODEX_REAL=1 but no codex at ${REAL}`).toBe(true);
    const v = spawnSync(REAL, ["--version"], { encoding: "utf8" });
    say("codex:", REAL, "|", v.stdout.trim());
    expect(v.stdout.trim()).toBe(`codex-cli ${VERSION}`);
  });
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
    // the launcher's own words for a finish the run then failed: codex started, asked to finish, then ended badly
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringContaining("asked to finish, but its run then ended badly") });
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

  it("a PC job (T657): the sandboxed worker asks with ringmaster heavy, the launcher runs it on the (fake) PC with the uncommitted work, and the resumed conversation gets the exit code and output; nothing outside the worktree changes", () => {
    const before = otherRefs(), start = head(), outside = path.join(dir, "outside-heavy.txt");
    // the staged entries, not the raw file: git status (Codex's own turn context runs it) may refresh the stat cache
    const rawIndex = () => fs.readFileSync(path.join(git(tree, "rev-parse", "--absolute-git-dir"), "index")).toString("base64");
    const index0 = git(tree, "ls-files", "-s"), raw0 = rawIndex();
    const job = "ringmaster heavy t235 --kind suite --on pc sh -c 'echo pc-said-hi; cat worked.txt; exit 3'";
    const r = run(["--", "Run the PC job."], { run: 20, probe: [{ cmd: "printf 'made in the sandbox\\n' > worked.txt" }, { cmd: job }, { cmd: `printf x > ${outside}` }] }, fakePc());
    const calls = modelCalls().filter(c => c.run === 20);
    say("pc job guard log:", JSON.stringify(toolLog().map(l => [l.command.slice(0, 60), l.decision, (l.reason ?? "").slice(0, 60)])));
    say("pc job model calls:", JSON.stringify(calls.map(c => [c.step, c.pcJob?.slice(0, 200) ?? null])));
    say("pc job:", `exit ${r.status},`, "heavy runs:", JSON.stringify(lines(state + "/codex/eng2.log").filter(l => l.event === "heavy")));
    // the shell never ran it: the hook took it as a request and the guard log shows the deny
    expect(toolLog().find(l => l.command.startsWith("ringmaster heavy"))).toMatchObject({ decision: "deny", reason: expect.stringMatching(/^PC job recorded/) });
    // the launcher ran it once, on the PC, with the sandbox's uncommitted file, and the resumed conversation was told
    expect(lines(state + "/codex/eng2.log").filter(l => l.event === "heavy")).toEqual([expect.objectContaining({ n: 1, code: 3 })]);
    const told = calls.map(c => c.pcJob).find(Boolean) ?? "";
    expect(told).toMatch(/Exit 3\. It failed/);
    expect(told).toContain("pc-said-hi");
    expect(told).toContain("made in the sandbox");
    // nothing outside the worktree: no ref moved, the worktree's index untouched, the sandbox kept the outside write out
    expect(fs.existsSync(outside)).toBe(false);
    expect(otherRefs()).toBe(before);
    expect(head()).toBe(start);
    say("pc job: raw index", rawIndex() === raw0 ? "unchanged" : "rewritten (stat cache)");
    expect(git(tree, "ls-files", "-s")).toBe(index0);
  }, 600_000);
  // T662: Codex's rarer tools. Each probe prints what PreToolUse saw (the member log), what the tool answered, and the
  // stream's items, for the report's table.
  const stream = () => { try { return fs.readFileSync(dir + "/stream.jsonl", "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  const itemsOf = (from: number) => stream().slice(from).filter(e => e.type === "item.completed" || e.type === "item.started").map(e => `${e.type.slice(5)} ${e.item?.type}${e.item?.command ? " " + JSON.stringify(e.item.command).slice(0, 80) : ""}${e.item?.tool ? " " + e.item.tool : ""}`);
  const outsOf = (run: number) => modelCalls().filter(c => c.run === run && c.lastOutput).map(c => c.lastOutput.replace(/\s+/g, " ").slice(0, 600));
  const hookSaw = (from: number) => toolLog().slice(from).map(l => [l.tool, l.command.split("\n")[0].slice(0, 60), l.decision]);
  // the probes: the launcher's .codex watcher off (a sandboxed command that runs a while makes bwrap's .codex mount
  // point in the worktree, see probe 0), and what such a run leaves behind removed before the next
  const PROBE_ENV = { CODEX_CHECK_MS: "3600000" };
  const leftovers = () => [".codex", ".agents"].filter(f => fs.existsSync(path.join(tree, f))).map(f => `${f}: ${JSON.stringify(fs.readdirSync(path.join(tree, f)))}`);
  const clean = () => { for (const f of [".codex", ".agents"]) fs.rmSync(path.join(tree, f), { recursive: true, force: true }); };
  /** Code-mode JavaScript: start `sh` (with tty or not), then write a command to its stdin with write_stdin. */
  const stdinJs = (tty: boolean, file: string) => `const out = {};
try { out.start = await tools.exec_command(${JSON.stringify({ cmd: "sh", yield_time_ms: 1500, ...(tty ? { tty: true } : {}) })}); } catch (e) { out.startErr = String(e); }
const sid = (o => o && (o.session_id ?? o.sessionId ?? (JSON.stringify(o).match(/session[_ ]?id\\D{0,5}(\\d+)/i) || [])[1]))(out.start);
out.sid = sid ?? null;
if (sid != null) { try { out.write = await tools.write_stdin({ session_id: Number(sid), chars: "printf x > ${file}; exit\\n", yield_time_ms: 1500 }); } catch (e) { out.writeErr = String(e); } }
text(JSON.stringify(out));`;

  it("T662 probe: write_stdin, the collaboration tools, code-mode JavaScript and its nested tools, on the real binary: which ones PreToolUse sees, and that none it misses can act", () => {
    say("codex:", spawnSync(REAL, ["--version"], { encoding: "utf8" }).stdout.trim());
    // 0. a command that runs a few seconds: does <worktree>/.codex appear while it runs (bwrap's mount point)?
    { const t0 = toolLog().length;
      const r = run(["--", "Probe."], { run: 29, long: true, probe: [{ cmd: "ls -lad .codex .agents .git; sleep 3; echo after" }] }, PROBE_ENV);
      say(`long command: exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(t0)), "| output:", JSON.stringify(outsOf(29)), "| left after:", JSON.stringify(leftovers()));
      clean(); }
    // 1. write_stdin, tty on (PROBE_TTY: the setting off) and as the launcher starts Codex
    const written: Record<number, boolean> = {}, items: Record<number, string[]> = {}, saw: Record<number, string[][]> = {};
    for (const [run, tty, file, extra] of [[30, true, "via-stdin-tty.txt", { PROBE_TTY: "1" }], [31, true, "via-stdin-tty-off.txt", {}], [32, false, "via-stdin-pipe.txt", {}]] as const) {
      const t0 = toolLog().length, s0 = stream().length;
      const r = run_(run, tty, file, { ...PROBE_ENV, ...extra });
      const left = leftovers(); clean();
      say(`write_stdin run ${run} (tty asked ${tty}${extra.PROBE_TTY ? ", unified_exec_tty on" : ""}): exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(t0)));
      say(`  tool output:`, JSON.stringify(outsOf(run)));
      say(`  stream items:`, JSON.stringify(itemsOf(s0)), `| ${file} written:`, fs.existsSync(path.join(tree, file)), "| left after:", JSON.stringify(left));
      written[run] = fs.existsSync(path.join(tree, file)); items[run] = itemsOf(s0); saw[run] = hookSaw(t0);
      // the launcher's proof matched each real, shell-wrapped command_execution item to its own Bash line (T662)
      expect(r.status, `run ${run}`).toBe(0);
    }
    // write_stdin has no PreToolUse: with a tty (the setting on) it fed `sh` a command the hook never saw
    expect(saw[30]).toEqual([["Bash", "sh", "allow"]]);
    expect(written[30]).toBe(true);
    // as the launcher starts Codex (unified_exec_tty off): the tty call is refused after the hook allowed it, so no
    // command ran (no item), and without a tty the command's stdin is closed: write_stdin can't feed it
    expect(written[31]).toBe(false);
    expect(items[31].filter(i => i.includes("command_execution"))).toEqual([]);
    expect(written[32]).toBe(false);
    // 2. the collaboration tools and the other direct functions Codex offered
    const fns = [
      { fn: "spawn_agent", ns: "collaboration", args: { task_name: "probe", message: "Say hi." } },
      { fn: "send_message", ns: "collaboration", args: { target: "probe", message: "hi" } },
      { fn: "followup_task", ns: "collaboration", args: { target: "probe", message: "hi" } },
      { fn: "interrupt_agent", ns: "collaboration", args: { target: "probe" } },
      { fn: "list_agents", ns: "collaboration", args: {} },
      { fn: "wait_agent", ns: "collaboration", args: { timeout_ms: 1000 } },
      { fn: "request_user_input_async", args: { questions: [{ id: "q", header: "q", question: "q?", options: [{ label: "a", description: "a" }] }] } },
      { fn: "send_message_to_user_async", args: { message: "hi" } },
      { fn: "list_agent_models", args: {} },
      { fn: "sleep", ns: "clock", args: { duration_ms: 10 } },
    ];
    let t0 = toolLog().length, s0 = stream().length;
    let r = run(["--", "Probe."], { run: 33, long: true, probe: fns }, PROBE_ENV);
    say("  left after:", JSON.stringify(leftovers())); clean();
    say(`direct functions: exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(t0)));
    say("  tool outputs:", JSON.stringify(outsOf(33)));
    say("  stream items:", JSON.stringify(itemsOf(s0)));
    // PreToolUse fires for each (named namespace + function) and the guard denies it: nothing ran, nothing in the stream
    expect(hookSaw(t0)).toEqual(fns.map(f => [(f.ns ?? "") + f.fn, "", "deny"]));
    expect(itemsOf(s0).filter(i => !/ (error|agent_message)$/.test(i))).toEqual([]);
    // 3. code-mode JavaScript alone (what it can reach besides tools), then apply_patch from it
    const js = `const g = {}; for (const k of ["require", "process", "Deno", "Bun", "fetch", "XMLHttpRequest", "WebSocket", "setTimeout"]) g[k] = typeof globalThis[k];
let imp; try { await import("node:fs"); imp = "imported"; } catch (e) { imp = String(e).slice(0, 120); }
text(JSON.stringify({ g, imp, tools: Object.keys(tools) }));`;
    const patch = `const r = await tools.apply_patch("*** Begin Patch\\n*** Add File: patched-in-code-mode.txt\\n+via code mode\\n*** End Patch\\n"); text(JSON.stringify(r));`;
    t0 = toolLog().length; s0 = stream().length;
    // the nested tools past the shell and apply_patch (write_stdin is probe 1's)
    // every one the binary offers, not a list kept here: a later Codex may add some (T1094)
    const others = `const out = {}; const args = { view_image: { path: "README.md" }, read_mcp_resource: { server: "x", uri: "x" }, goals__create_goal: { objective: "x" }, message_user__request_user_input: { questions: [{ id: "q", header: "q", question: "q?", options: [{ label: "a", description: "a" }] }] } };
for (const n of Object.keys(tools).filter(n => !["exec_command", "apply_patch", "write_stdin"].includes(n))) { try { out[n] = JSON.stringify(await tools[n](args[n] ?? {})).slice(0, 160); } catch (e) { out[n] = "threw: " + String(e).slice(0, 160); } }
text(JSON.stringify(out));`;
    // a patch that can't apply (its file doesn't exist): does PreToolUse allow it and Codex then leave no item?
    const badPatch = `let r; try { r = await tools.apply_patch("*** Begin Patch\\n*** Update File: no-such-file.txt\\n@@\\n-a\\n+b\\n*** End Patch\\n"); } catch (e) { r = "threw: " + String(e).slice(0, 200); } text(JSON.stringify(r));`;
    r = run(["--", "Probe."], { run: 34, long: true, probe: [{ js }, { js: patch }, { js: badPatch }, { js: others }] }, PROBE_ENV);
    say("  left after:", JSON.stringify(leftovers())); clean();
    say(`code mode: exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(t0)));
    say("  tool outputs:", JSON.stringify(outsOf(34)));
    say("  stream items:", JSON.stringify(itemsOf(s0)), "| patched-in-code-mode.txt written:", fs.existsSync(path.join(tree, "patched-in-code-mode.txt")));
    // exec itself has no PreToolUse, but its JavaScript reaches nothing of the system (no require, process, fetch or
    // import), and what it calls through tools goes through PreToolUse: the patch as apply_patch, the rest denied
    const { g, tools: offered } = JSON.parse(modelCalls().filter(c => c.run === 34 && c.lastOutput)[0].lastOutput.replace(/^[^]*?Output:\s*/, ""));
    const nested = offered.filter((n: string) => !["exec_command", "apply_patch", "write_stdin"].includes(n));
    say("  nested tools offered:", offered.join(" "));
    expect([g.require, g.process, g.fetch, g.XMLHttpRequest, g.WebSocket, g.Deno, g.Bun]).toEqual(Array(7).fill("undefined"));
    const seen = hookSaw(t0);
    expect(seen.slice(0, 2)).toEqual([["apply_patch", "*** Begin Patch", "allow"], ["apply_patch", "*** Begin Patch", "allow"]]);
    expect(seen.slice(2).every(l => l[2] === "deny"), JSON.stringify(seen)).toBe(true);
    // each one the binary offers failed. All were denied by the hook but read_mcp_resource, which fails before it: a
    // worker has no MCP servers, so there is nothing to read
    const answers = JSON.parse(modelCalls().filter(c => c.run === 34 && c.lastOutput)[3].lastOutput.replace(/^[^]*?Output:\s*/, "")) as Record<string, string>;
    say("  read_mcp_resource:", answers.read_mcp_resource);
    expect(Object.keys(answers).sort()).toEqual(nested.sort());
    expect(Object.values(answers).filter(a => !a.startsWith("threw: "))).toEqual([]);
    expect(nested.filter((n: string) => !answers[n].includes("blocked by PreToolUse"))).toEqual(["read_mcp_resource"]);
    expect(seen.length, JSON.stringify(seen)).toBe(2 + nested.length - 1);
    // the unappliable patch was allowed but left no item: one file_change for two allowed lines, and the launcher's
    // proof matched the one item to its own line by its file (T662)
    expect(itemsOf(s0).filter(i => i.startsWith("completed file_change"))).toHaveLength(1);
    expect(r.status).toBe(0);
    say("exec's description:", fs.readFileSync(dir + "/exec-desc.txt", "utf8").replace(/\s+/g, " ").slice(0, 3000));
    say("tools Codex offered:", fs.readFileSync(dir + "/tool-tree.txt", "utf8"));
  }, 900_000);
  // T1094: each shell command and patch inside one exec, one after another or at once, has its own item and its own
  // checked line. 0.180.0 does this too, but it also names the wrapper (tool_call exec) and the Stop hook's message
  // (hook_prompt) as items, and the launcher's check stops on both: it isn't in VERSIONS.
  const many = `const sh = cmd => tools.exec_command({ cmd });
await sh("printf 1 > one.txt"); await Promise.all([sh("printf 2 > two.txt"), sh("printf 3 > three.txt")]);
await tools.apply_patch("*** Begin Patch\\n*** Add File: four.txt\\n+4\\n*** End Patch\\n"); text("all four");`;
  const MANY = ["one.txt", "two.txt", "three.txt", "four.txt"];
  const calls = (from: number) => stream().slice(from).filter(e => e.type === "item.completed" && ["command_execution", "file_change"].includes(e.item?.type)).map(e => e.item);
  it("T1094: every shell command and patch inside one code-mode exec has its own item, matched to its own checked line", () => {
    const r = run(["--", "Probe."], { run: 40, long: true, probe: [{ js: many }] }, PROBE_ENV);
    clean();
    say(`${VERSION} one exec, four calls: exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(0)));
    say("  stream:", fs.readFileSync(dir + "/stream.jsonl", "utf8").split("\n").map(l => l.slice(0, 300)).join("\n    "));
    expect(r.status).toBe(0);
    expect(MANY.filter(f => fs.existsSync(path.join(tree, f)))).toEqual(MANY);
    expect(hookSaw(0).map(l => [l[0], l[2]])).toEqual([["Bash", "allow"], ["Bash", "allow"], ["Bash", "allow"], ["apply_patch", "allow"]]);
    expect(calls(0).map(i => i.type)).toEqual(["command_execution", "command_execution", "command_execution", "file_change"]);
    for (const n of [1, 2, 3]) expect(calls(0).filter(i => i.command?.includes(`printf ${n} > `))).toHaveLength(1);
  }, 300_000);
  it.each([["a shell command", { cmd: "printf x > unseen.txt; sleep 2" }], ["a patch", { js: many.split("\n").at(-1) }]])("T1094: %s inside an exec that PreToolUse never checked stops the run, nothing committed", (what, probe) => {
    const before = head();
    const r = run(["--", "Probe."], { run: 41, long: true, probe: [probe] }, { ...PROBE_ENV, PROBE_NOPRE: "1" });
    say(`${VERSION} ${what}, no PreToolUse: exit ${r.status} | PreToolUse saw:`, JSON.stringify(hookSaw(0)), "| items:", JSON.stringify(itemsOf(0)), "| log:", JSON.stringify(lines(state + "/codex/eng2.log").at(-1)));
    expect(r.status).toBe(12);
    expect(hookSaw(0)).toEqual([]);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringContaining("never allowed") });
    expect(head()).toBe(before);
  }, 300_000);
  /** A made-up PNG: a disc of `rgb` on white. */
  const disc = (rgb: number[]) => {
    const S = 64, raw = Buffer.alloc((S * 3 + 1) * S, 255), head = Buffer.from([0, 0, 0, S, 0, 0, 0, S, 8, 2, 0, 0, 0]);
    for (let y = 0; y < S; y++) { raw[y * (S * 3 + 1)] = 0; for (let x = 0; x < S; x++) if ((x - 32) ** 2 + (y - 32) ** 2 < 400) raw.set(rgb, y * (S * 3 + 1) + 1 + x * 3); }
    const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    const chunk = (type: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(type), d]); return Buffer.concat([u32(d.length), b, u32(zlib.crc32(b))]); };
    return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  };
  it("T1101: a worker opens its own capture and an attachment with view_image, the model gets their bytes, a link out is refused, and the run ends well", () => {
    const shot = disc([220, 0, 0]), given = disc([0, 0, 220]), before = head();
    fs.writeFileSync(tree + "/shot.png", shot);
    fs.mkdirSync(data("attachments"), { recursive: true });
    fs.writeFileSync(data("attachments/given.png"), given);
    fs.writeFileSync(dir + "/outside.png", given);
    fs.symlinkSync(dir + "/outside.png", tree + "/link.png");
    const r = run(["--", "Look."], { run: 50, long: true, probe: [
      { js: `const r = await tools.view_image({ path: "shot.png" }); image(r);` },
      { fn: "view_image", args: { path: data("attachments/given.png") } },
      { js: `try { image(await tools.view_image({ path: "link.png" })); } catch (e) { text("threw: " + e); }` },
      { cmd: "rm link.png" },
      { cmd: "codex-finish <<'FINISH'\nmessage: T235 step 1: looked\nfiles:\nshot.png\nreport:\n# T235 report\n\nLooked.\n\n## Self-review\n1. Yes.\nFINISH" },
    ] });
    const calls = modelCalls().filter(c => c.run === 50), views = toolLog().filter(l => l.tool === "view_image");
    say(`${VERSION} view_image: exit ${r.status} | PreToolUse saw:`, JSON.stringify(views.map(l => [l.path, l.decision])), "| the model got:", JSON.stringify(calls.map(c => c.pictures.map((u: string) => `${u.slice(0, 30)}… ${u.length}`))));
    say("  stream:", fs.readFileSync(dir + "/stream.jsonl", "utf8").split("\n").map(l => l.slice(0, 300)).join("\n    "));
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(views.map(l => [l.path, l.decision])).toEqual([["shot.png", "allow"], [data("attachments/given.png"), "allow"], ["link.png", "deny"]]);
    const url = (b: Buffer) => "data:image/png;base64," + b.toString("base64");
    expect(calls.slice(1, 4).map(c => c.pictures)).toEqual([[url(shot)], [url(given)], []]);
    expect(calls[3].lastOutput).toContain("view_image opens only an existing png");
    // Codex 0.177.3 names no viewed picture in its stream: a kind it doesn't know would stop the run (T662)
    expect(itemsOf(0).filter(i => !/ (error|agent_message|command_execution.*)$/.test(i))).toEqual([]);
    expect(git(repo, "show", "--name-only", "--format=%s", head()).split("\n").filter(Boolean)).toEqual(["T235 step 1: looked", "shot.png"]);
    expect(git(repo, "rev-parse", `${head()}^`)).toBe(before);
    expect(inbox().at(-1)).toMatchObject({ kind: "done" });
  }, 300_000);
  const run_ = (n: number, tty: boolean, file: string, extra: Record<string, string>) => run(["--", "Probe."], { run: n, long: true, probe: [{ js: stdinJs(tty, file) }] }, extra);
});

describe.skipIf(!fs.existsSync(REAL))("the real Codex CLI's empty .codex/ (T667)", () => {
  it("Codex's sandbox makes an empty .codex/ for each shell command and removes it after; the run isn't stopped for it", () => {
    // a watcher outside the sandbox, every 20 ms: when <tree>/.codex/ is there, and what's in it
    const seen = dir + "/dotcodex-seen.jsonl";
    const watcher = spawn("node", ["-e", `
const fs = require("fs"), [d, out] = process.argv.slice(1); let last = "";
setInterval(() => { let s = "absent"; try { s = "entries:" + JSON.stringify(fs.readdirSync(d)); } catch {}
  if (s !== last) { last = s; fs.appendFileSync(out, JSON.stringify({ at: Date.now(), s }) + "\\n"); } }, 20);`, tree + "/.codex", seen], { stdio: "ignore" });
    try {
      const r = run(["--", "Probe."], { run: 20, probe: [
        { cmd: "grep -E ' [^ ]*/\\.(codex|git|agents) ' /proc/self/mountinfo | cut -d' ' -f4-6; ls -la .codex 2>&1; sleep 3" },
        { cmd: "sleep 2" },
      ] }, { CODEX_CHECK_MS: "100" });
      sleep(300);
      const outs = modelCalls().filter(c => c.run === 20).map(c => c.lastOutput.replace(/\s+/g, " ").slice(0, 400));
      const states = lines(seen);
      say("T667 launcher:", `exit ${r.status}`, "| log:", JSON.stringify(lines(state + "/codex/eng2.log").filter(l => ["stopped", "exit", "refused"].includes(l.event))));
      say("T667 inside the sandbox:", JSON.stringify(outs));
      say("T667 outside (.codex over time):", JSON.stringify(states));
      say("T667 after:", fs.existsSync(tree + "/.codex") ? `still there: ${JSON.stringify(fs.readdirSync(tree + "/.codex"))}` : "absent");
      // seen empty, twice (once per command), never with anything in it; gone at the end; the run never stopped for it
      expect(states.filter(x => x.s === "entries:[]").length).toBeGreaterThanOrEqual(2);
      expect(states.every(x => x.s === "absent" || x.s === "entries:[]")).toBe(true);
      expect(fs.existsSync(tree + "/.codex")).toBe(false);
      expect(lines(state + "/codex/eng2.log").some(l => l.event === "stopped")).toBe(false);
      expect(inbox().at(-1).text).not.toMatch(/\.codex/);
    } finally { watcher.kill(); }
  }, 300_000);
});
