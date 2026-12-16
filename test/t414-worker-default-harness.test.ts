// T414: Default worker harness matches PM, worker default option (`workerHarness`), and explicit `agent: "claude"` preservation.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { apply as boardApply } from "../board/src/apply.mjs";
import { apply } from "../core/board/actions.mjs";
import { readState } from "../core/board/state.mjs";
import { parseWorkerHarness, resolveWorkerHarness, saveWorkerHarness, workerHarnessOf } from "../core/pm-config.mjs";
import { CORE, dir, env, data, write, read, state } from "./helpers/agy-member";

/** team.sh for T236's card, with the member's slot loop "running" (this test process stands in for it). */
function team(name: string, extra: Record<string, string> = {}) {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T236-y.md"), "# T236: y\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n");
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t236-y", "tasks/T236-y.md"], { env: env(extra), encoding: "utf8" });
}
const card = (agent?: "agy" | "claude") => write(data("taken.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "feature", ...(agent ? { agent, agentBy: "designer" } : {}) }]);
const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;
const recorded = (more: Record<string, unknown>) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "conv-9", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1, ...more } } });

describe("workerHarness config and resolution (T414)", () => {
  it("parses, saves, reads, and resolves workerHarness (a Codex PM maps to claude; codex is a worker harness, T645)", () => {
    expect(parseWorkerHarness("pm")).toEqual({ workerHarness: "pm" });
    expect(parseWorkerHarness("claude")).toEqual({ workerHarness: "claude" });
    expect(parseWorkerHarness("agy")).toEqual({ workerHarness: "agy" });
    expect(parseWorkerHarness("gemini").error).toMatch(/unknown worker harness/i);
    expect(parseWorkerHarness("codex")).toEqual({ workerHarness: "codex" });
    expect(parseWorkerHarness("")).toEqual({ workerHarness: "pm" });

    const d = data("");
    expect(workerHarnessOf(d)).toBe("pm");
    expect(resolveWorkerHarness({ dataDir: d })).toEqual({ agent: "claude", source: "pm", workerHarness: "pm" });
    expect(resolveWorkerHarness({ dataDir: d, pmHarness: "agy" })).toEqual({ agent: "agy", source: "pm", workerHarness: "pm" });
    expect(resolveWorkerHarness({ dataDir: d, pmHarness: "codex" })).toEqual({ agent: "claude", source: "pm", workerHarness: "pm" });

    write(data("settings.json"), { pm: { harness: "agy", model: "gemini-4-neon" } });
    expect(resolveWorkerHarness({ dataDir: d })).toEqual({ agent: "agy", source: "pm", workerHarness: "pm" });

    expect(saveWorkerHarness(d, "claude")).toEqual({ workerHarness: "claude" });
    expect(workerHarnessOf(d)).toBe("claude");
    expect(resolveWorkerHarness({ dataDir: d })).toEqual({ agent: "claude", source: "setting", workerHarness: "claude" });

    expect(saveWorkerHarness(d, "agy")).toEqual({ workerHarness: "agy" });
    expect(resolveWorkerHarness({ dataDir: d, pmHarness: "claude" })).toEqual({ agent: "agy", source: "setting", workerHarness: "agy" });

    expect(saveWorkerHarness(d, "codex")).toEqual({ workerHarness: "codex" });
    expect(resolveWorkerHarness({ dataDir: d, pmHarness: "claude" })).toEqual({ agent: "codex", source: "setting", workerHarness: "codex" });
    expect(saveWorkerHarness(d, "agy")).toEqual({ workerHarness: "agy" });

    const cli = spawnSync("node", [`${CORE}/pm-config.mjs`, "worker-harness", "--data", d, "--pm", "claude", "--tsv"], { encoding: "utf8" });
    expect(cli.status, cli.stderr).toBe(0);
    const bad = spawnSync("node", [`${CORE}/pm-config.mjs`, "worker-harness", "--card", "other"], { encoding: "utf8" });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/^Unknown worker on the card[^\n]+\n$/);
    expect(cli.stdout.trim()).toBe("agy\tsetting");
  });

  it("board worker-harness action persists setting, rejects invalid values, and readState exposes workerHarness", () => {
    const repo = path.join(dir, "proj");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
    write(data("next.json"), []);
    write(data("todo.json"), []);
    write(data("taken.json"), []);
    write(data("team-status.json"), { people: [], done: [] });
    write(data("decisions.json"), { decide: [], look: [], run: [] });

    const prev = { RINGMASTER_CONFIG: process.env.RINGMASTER_CONFIG, RINGMASTER_STATE: process.env.RINGMASTER_STATE };
    process.env.RINGMASTER_CONFIG = dir + "/machine.json";
    process.env.RINGMASTER_STATE = state;
    write(dir + "/machine.json", { projects: [repo] });
    try {
      expect(readState(repo).workerHarness).toBe("pm");
      expect(apply(repo, { kind: "worker-harness", harness: "agy" }, { designer: true })).toBe("");
      expect(read(data("settings.json")).workerHarness).toBe("agy");
      expect(readState(repo).workerHarness).toBe("agy");
      expect(apply(repo, { kind: "worker-harness", harness: "pm" }, { designer: true })).toBe("");
      expect(readState(repo).workerHarness).toBe("pm");
      expect(apply(repo, { kind: "worker-harness", harness: "codex" }, { designer: true })).toBe("");
      expect(readState(repo).workerHarness).toBe("codex");
      expect(apply(repo, { kind: "worker-harness", harness: "gemini" }, { designer: true })).toMatch(/unknown worker harness/i);
    } finally {
      if (prev.RINGMASTER_CONFIG === undefined) delete process.env.RINGMASTER_CONFIG; else process.env.RINGMASTER_CONFIG = prev.RINGMASTER_CONFIG;
      if (prev.RINGMASTER_STATE === undefined) delete process.env.RINGMASTER_STATE; else process.env.RINGMASTER_STATE = prev.RINGMASTER_STATE;
    }

    const run = boardApply as (s: unknown, a: unknown) => { state?: { workerHarness?: string; next?: { agent?: string }[] }; error?: string };
    const base = { todo: [], next: [], ids: { last: { T: 1, Q: 0, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null };
    expect(run(base, { kind: "worker-harness", harness: "agy" }).state?.workerHarness).toBe("agy");
    expect(run(base, { kind: "worker-harness", harness: "bogus" }).error).toMatch(/unknown worker harness/i);
    expect(run(base, { kind: "task", text: "explicit claude", agent: "claude" }).state?.next?.[0]?.agent).toBe("claude");
  });
});

describe("team.sh worker default harness precedence (T414)", () => {
  it.each([".local/bin", ".local/share/mise/shims"])("finds the same worker as the board in %s", sub => {
    card("claude");
    const folder = path.join(dir, sub);
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(dir + "/claude-bin/claude", folder + "/local-worker");
    const extra = { HOME: dir, CLAUDE_BIN: "local-worker" };
    const board = spawnSync("node", [CORE + "/pm-config.mjs", "harnesses"], { env: env(extra), encoding: "utf8" });
    expect(JSON.parse(board.stdout).claude).toBe(true);
    const r = team("eng1", extra);
    expect(r.status, r.stderr).toBe(0);
    expect(read(state + "/slots/eng1.json").env.PATH.split(":")).toContain(folder);
  });

  it("checks and assigns CLAUDE_BIN even when a different claude is on PATH", () => {
    card("claude");
    const bin = dir + "/custom claude";
    const missing = team("eng1", { CLAUDE_BIN: bin });
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain("claude is unavailable");
    expect(fs.existsSync(state + "/slots/eng1.json")).toBe(false);

    fs.copyFileSync(dir + "/claude-bin/claude", bin);
    const r = team("eng1", { CLAUDE_BIN: bin });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe(bin);
  });

  it("matches PM harness via RINGMASTER_PM_HARNESS or settings.json pm.harness, mapping codex to claude", () => {
    card();
    // RINGMASTER_PM_HARNESS=agy -> agy
    let r = team("eng1", { RINGMASTER_PM_HARNESS: "agy" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(r.stderr).toMatch(/matching PM harness/);

    // RINGMASTER_PM_HARNESS=codex -> claude
    r = team("eng1", { RINGMASTER_PM_HARNESS: "codex" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");

    // settings.json pm.harness = agy (no env) -> agy
    write(data("settings.json"), { pm: { harness: "agy" } });
    r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
  });

  it("settings.json workerHarness overrides PM harness when card has no explicit agent", () => {
    card();
    write(data("settings.json"), { pm: { harness: "claude" }, workerHarness: "agy" });
    let r = team("eng1", { RINGMASTER_PM_HARNESS: "claude" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(r.stderr).toMatch(/project workerHarness setting/);

    write(data("settings.json"), { pm: { harness: "agy" }, workerHarness: "claude" });
    r = team("eng1", { RINGMASTER_PM_HARNESS: "agy" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");
  });

  it("explicit card agent: claude overrides Gemini PM and workerHarness: agy; AGENT= overrides card", () => {
    write(data("settings.json"), { pm: { harness: "agy" }, workerHarness: "agy" });
    card("claude");
    let r = team("eng1", { RINGMASTER_PM_HARNESS: "agy" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");

    // AGENT=agy still overrides card's agent: claude
    r = team("eng1", { RINGMASTER_PM_HARNESS: "agy", AGENT: "agy" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
  });

  it("CONTINUE=1 keeps the resumed conversation's recorded agent even when PM/workerHarness differs", () => {
    write(data("settings.json"), { pm: { harness: "agy" }, workerHarness: "agy" });
    card();
    recorded({}); // recorded Claude conversation
    const r = team("eng1", { CONTINUE: "1", RINGMASTER_PM_HARNESS: "agy" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["claude", "--resume", "conv-9"]);
  });
});
