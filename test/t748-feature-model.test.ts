// Exercise the real board action, job and launcher with local CLI doubles.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apply, setAskerStarter } from "../core/board/actions.mjs";
import { readState } from "../core/board/state.mjs";
import { answer, rekeySession, threadSession } from "../core/asker.mjs";
import { clearHarnessCache, featureDefault } from "../core/pm-config.mjs";
import { projectPaths } from "../core/paths.mjs";

let dir: string, root: string, p: ReturnType<typeof projectPaths>;
const jobs: Record<string, unknown>[] = [];
const log = () => fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n").map(l => JSON.parse(l));
const settings = (pm: object) => fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ pm, workerHarness: "agy" }));
const start = (featurePick: unknown = {}) => apply(root, { kind: "question", text: "idea", brainstorm: true, featurePick }, { designer: true });
const run = () => answer(p, jobs.at(-1), { sleep: async () => {} });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t748-"));
  root = path.join(dir, "feature-project");
  fs.mkdirSync(path.join(root, ".ringmaster"), { recursive: true });
  p = projectPaths(root);
  jobs.length = 0;
  setAskerStarter((_p: unknown, job: Record<string, unknown>) => jobs.push(job));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  vi.stubEnv("CODEX_HOME", dir);
  vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
  vi.stubEnv("ANTHROPIC_MODEL", "");
  vi.stubEnv("CLAUDE_CODE_EFFORT_LEVEL", "");
  for (const agent of ["codex", "claude"]) {
    const file = path.join(dir, agent);
    fs.writeFileSync(file, `#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2), agent = "${agent}";
const stdin = agent === "codex" ? fs.readFileSync(0, "utf8") : "";
const home = process.env.CODEX_HOME;
const config = home ? fs.readFileSync(home + "/config.toml", "utf8") : "";
fs.appendFileSync(__dirname + "/calls", JSON.stringify({args, agent, stdin, home, config}) + "\\n");
if (fs.existsSync(__dirname + "/fail")) { fs.unlinkSync(__dirname + "/fail"); process.exit(1); }
if (agent === "claude") console.log(JSON.stringify({type:"result",result:"Answer",session_id:"claude-thread",total_cost_usd:1}));
else for (const e of [{type:"thread.started",thread_id:"codex-thread"}, {type:"item.completed",item:{type:"agent_message",text:"Answer"}}, {type:"turn.completed"}]) console.log(JSON.stringify(e));
`, { mode: 0o755 });
    vi.stubEnv(agent.toUpperCase() + "_BIN", file);
  }
  clearHarnessCache();
});
afterEach(() => {
  clearHarnessCache();
  setAskerStarter(null);
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("uses the PM and never worker defaults, resumes Codex with its saved effort and checked images after a settings change", async () => {
  settings({ harness: "codex", model: "gpt-6.3-astra", effort: "xhigh" });
  expect(start()).toBe("");
  const image = path.join(p.data, "image.png");
  fs.writeFileSync(image, "fixture");
  jobs[0].images = [image];
  fs.writeFileSync(path.join(dir, "fail"), "");
  expect(await run()).toBe("Answer");
  settings({ harness: "claude", model: "sonnet" });
  expect(apply(root, { kind: "question", followUp: "Q1", text: "more" })).toBe("");
  expect(jobs.at(-1)?.featurePick).toEqual(jobs[0].featurePick);
  expect(await run()).toBe("Answer");
  const calls = log();
  expect(calls).toHaveLength(3);
  for (const c of calls) {
    expect(c.agent).toBe("codex");
    expect(c.args).toEqual(expect.arrayContaining(["--model", "gpt-6.3-astra", 'model_reasoning_effort="xhigh"', 'sandbox_mode="read-only"', 'approval_policy="never"', "mcp_servers={}"]));
    expect(c.config).toContain("hooks.PreToolUse");
    expect(c.config).toContain("permissionDecision");
    expect(c.config).toContain('onFailure = "block"');
    expect(c.home).toBe(calls[0].home);
    expect(c.home).not.toBe(dir);
  }
  expect(calls[0].args).toContain(image);
  expect(calls[2].args.slice(0, 2)).toEqual(["exec", "resume"]);
  expect(calls[2].args.at(-2)).toBe("codex-thread");
  expect(calls[2].stdin).toContain("more");
  vi.stubEnv("RINGMASTER_ASKER", "off");
  expect(apply(root, { kind: "question", followUp: "Q2", text: "no fallback" })).toContain("read-only asker");
  expect(rekeySession(p, "Q1", "T1")).toBe(false);
  expect(threadSession(p, "Q1").featurePick).toEqual(jobs[0].featurePick);
});

it("pins implicit Codex CLI settings without importing other configuration and isolates threads", async () => {
  fs.writeFileSync(path.join(dir, "config.toml"), 'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "low"\n[other]\nmodel = "opus"');
  settings({ harness: "codex" });
  const state = readState(root, { readOnly: true });
  expect(state.pmConfig).toEqual({ harness: "codex" });
  expect(state.workerHarness).toBe("agy");
  expect(state.featureDefault).toEqual({ agent: "codex", model: "gpt-6.3-astra", effort: "low" });
  expect(start()).toBe("");
  expect(jobs[0].featurePick).toEqual(state.featureDefault);
  expect(await run()).toBe("Answer");
  expect(start({ agent: "codex", model: "gpt-6.3-astra", effort: "high" })).toBe("");
  expect(await run()).toBe("Answer");
  const [a, b] = log();
  expect(a.args).toContain('model_reasoning_effort="low"');
  expect(a.args).toContain("gpt-6.3-astra");
  expect(a.config).not.toContain("[other]");
  expect(b.args).toContain('model_reasoning_effort="high"');
  expect(a.home).not.toBe(b.home);
  expect(start({ agent: "codex", effort: "medium" })).toBe("");
  expect(jobs.at(-1)?.featurePick).toEqual({ agent: "codex", model: "gpt-6.3-astra", effort: "medium" });
  expect(featureDefault({ harness: "claude" }, { harness: "codex", effort: "high" })).toEqual({ agent: "claude" });
});

it("supports Claude CLI defaults and an explicit Claude override on a Codex PM including resume", async () => {
  settings({ harness: "claude" });
  expect(start()).toBe("");
  expect(await run()).toBe("Answer");
  expect(log()[0].args).not.toContain("--model");
  settings({ harness: "codex" });
  expect(start({ agent: "claude", model: "sonnet", effort: "high" })).toBe("");
  expect(await run()).toBe("Answer");
  expect(apply(root, { kind: "question", followUp: "Q2", text: "continue" })).toBe("");
  expect(await run()).toBe("Answer");
  for (const c of log().slice(1)) {
    expect(c.agent).toBe("claude");
    expect(c.args).toEqual(expect.arrayContaining(["--model", "sonnet", "--effort", "high", "--strict-mcp-config", "Read,Grep,Glob"]));
  }
  expect(log()[2].args.slice(1, 3)).toEqual(["--resume", "claude-thread"]);
});

it("rejects unsafe or unsupported Feature choices before writing, leaving unmarked brainstorm and Ask unchanged", () => {
  settings({ harness: "agy" });
  expect(start()).toContain("Gemini");
  for (const pick of [null, [], { agent: "unknown" }, { agent: "codex", model: "opus" }, { agent: "codex", effort: "max" }, { agent: "agy" }])
    expect(start(pick)).toBeTruthy();
  expect(apply(root, { kind: "question", brainstorm: true, text: "no key", featurePick: { agent: "claude", model: "fable" } })).toBeTruthy();
  expect(jobs).toHaveLength(0);
  expect(apply(root, { kind: "question", brainstorm: true, text: "legacy" })).toBe("");
  expect(apply(root, { kind: "question", text: "ask" })).toBe("");
  expect(jobs.map(j => j.featurePick)).toEqual([undefined, undefined]);
  expect(start({ agent: "claude", model: "opus" })).toBe("");
});

it("does not launch Codex for an attachment outside the asker roots", async () => {
  settings({ harness: "codex" });
  expect(start()).toBe("");
  jobs[0].images = [path.join(dir, "claude")];
  expect(await run()).toBe("");
  expect(fs.existsSync(path.join(dir, "calls"))).toBe(false);
});


it("publishes only the effective Claude CLI choices and pins them on the job", async () => {
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ model: "sonnet", effortLevel: "high", extra: "private" }));
  settings({ harness: "claude" });
  const state = readState(root, { readOnly: true });
  expect(state.featureDefault).toEqual({ agent: "claude", model: "sonnet", effort: "high" });
  expect(start()).toBe("");
  expect(jobs[0].featurePick).toEqual(state.featureDefault);
  expect(await run()).toBe("Answer");
  expect(log()[0].args).toEqual(expect.arrayContaining(["--model", "sonnet", "--effort", "high"]));
  settings({ harness: "claude", model: "opus", effort: "low" });
  expect(readState(root, { readOnly: true }).featureDefault).toEqual({ agent: "claude", model: "opus", effort: "low" });
});
