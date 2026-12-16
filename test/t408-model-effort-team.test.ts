// T408: `ringmaster team` (core/team.sh) and `core/tiers.mjs` routing for a card's model and effort:
// - Claude card with Opus · High passes `--model opus --effort high` to claude
// - Gemini card with Medium (or model + effort) resolves `<model>-<effort>` against `agy models`
// - EFFORT= and MODEL= env overrides beat the card's pick
// - Max effort on a Gemini card (from card or EFFORT=max) is refused; T407 refusals keep working
// - Batched cards mixing models or efforts are refused by tiers.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, env, data, write, read, state } from "./helpers/agy-member";

const LIVE_MODELS = [
  "Fetching available models...",
  "gemini-4-neon-high             Gemini 4 Neon (High)",
  "gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)",
  "gemini-4-neon-medium           Gemini 4 Neon (Medium)",
  "gemini-4-neon-low              Gemini 4 Neon (Low)",
  "gemini-4-carbon-medium         Gemini 4 Carbon (Medium)",
  "gemini-4-carbon-high           Gemini 4 Carbon (High)",
  "gemini-4-carbon-low            Gemini 4 Carbon (Low)",
  "gemini-4-hydrogen-high         Gemini 4 Hydrogen (High)",
  "gemini-4-hydrogen-xhigh        Gemini 4 Hydrogen (XHigh)",
  "gemini-4-hydrogen-medium       Gemini 4 Hydrogen (Medium)",
  "gemini-4-hydrogen-low          Gemini 4 Hydrogen (Low)",
  "claude-opus-5-5-high           Claude Opus 5.5 (High)",
].join("\n");

function team(name: string, extra: Record<string, string> = {}) {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T408-x.md"), "# T408: x\n\nTarget: x\nDone = x\nStop if: x\nSettled: x\n");
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t408-x", "tasks/T408-x.md"], { env: env(extra), encoding: "utf8" });
}
const card = (pick: { agent?: "agy"; model?: string; effort?: string; tier?: string } = {}) =>
  write(data("taken.json"), [{ id: "T408", text: "x", at: "2026-12-01T10:00:00Z", category: "feature", ...(pick.agent ? { agentBy: "designer" } : {}), ...pick }]);
const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;

beforeEach(() => {
  write(dir + "/models.txt", LIVE_MODELS);
});

describe("a card's model and effort in ringmaster team (T408)", () => {
  it("a card with no pick passes --model opus (T562) and no --effort on Claude, and no --model on agy", () => {
    card({});
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(cmd()).not.toContain("--effort");

    // Same card with AGENT=agy gets no --model (agy-member.mjs picks its default at runtime)
    const rAgy = team("eng1", { AGENT: "agy", RINGMASTER_PM_HARNESS: "agy" });
    expect(rAgy.status, rAgy.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(cmd()).not.toContain("--model");

    // Gemini card with no model/effort pick also omits --model
    card({ agent: "agy" });
    const rAgyCard = team("eng1");
    expect(rAgyCard.status, rAgyCard.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(cmd()).not.toContain("--model");
  });

  it("Claude card with Opus · High passes --model opus and --effort high; MODEL= and EFFORT= override", () => {
    card({ model: "opus", effort: "high" });
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a[0]).toBe("claude");
    expect(a.slice(a.indexOf("--model"), a.indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(a.slice(a.indexOf("--effort"), a.indexOf("--effort") + 2)).toEqual(["--effort", "high"]);

    // EFFORT= and MODEL= override the card
    expect(team("eng1", { EFFORT: "low" }).status).toBe(0);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(cmd().slice(cmd().indexOf("--effort"), cmd().indexOf("--effort") + 2)).toEqual(["--effort", "low"]);

    expect(team("eng1", { MODEL: "sonnet", EFFORT: "max" }).status).toBe(0);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "sonnet"]);
    expect(cmd().slice(cmd().indexOf("--effort"), cmd().indexOf("--effort") + 2)).toEqual(["--effort", "max"]);
  });

  it("Gemini card with Medium (or model + effort) resolves <model>-<effort> against agy models; EFFORT= and MODEL= override", () => {
    card({ agent: "agy", model: "gemini-4-neon", effort: "medium" });
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "gemini-4-neon-medium"]);

    // Gemini card with effort only (no model) resolves default Gemini at that effort
    card({ agent: "agy", effort: "medium" });
    expect(team("eng1").status).toBe(0);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "gemini-4-neon-medium"]);

    // EFFORT= overrides the card on Gemini
    expect(team("eng1", { EFFORT: "xhigh" }).status).toBe(0);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "gemini-4-neon-xhigh"]);

    // MODEL= overrides the card on Gemini
    expect(team("eng1", { MODEL: "gemini-4-carbon", EFFORT: "high" }).status).toBe(0);
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "gemini-4-carbon-high"]);

    // Unsupported <model>-<effort> (carbon has no xhigh in LIVE_MODELS) is refused
    const bad = team("eng1", { MODEL: "gemini-4-carbon", EFFORT: "xhigh" });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/no gemini-4-carbon-xhigh/i);
  });

  it("Max effort on a Gemini card (from card or EFFORT=max) is refused; AGENT=claude overrides cleanly", () => {
    card({ agent: "agy", model: "gemini-4-neon", effort: "max" });
    const r = team("eng1");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Max effort on Gemini/i);

    card({ agent: "agy", model: "gemini-4-neon", effort: "medium" });
    const r2 = team("eng1", { EFFORT: "max" });
    expect(r2.status).toBe(2);
    expect(r2.stderr).toMatch(/EFFORT=max isn't offered for Gemini/i);

    // Unknown effort is refused
    const r3 = team("eng1", { EFFORT: "ludicrous" });
    expect(r3.status).toBe(2);
    expect(r3.stderr).toMatch(/isn't a valid effort/i);

    // AGENT=claude drops the Gemini card's gemini model and runs on Claude, on Opus (T562)
    const r4 = team("eng1", { AGENT: "claude" });
    expect(r4.status, r4.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");
    expect(cmd().slice(cmd().indexOf("--model"), cmd().indexOf("--model") + 2)).toEqual(["--model", "opus"]);
    expect(cmd()).not.toContain("--effort");
  });

  it("tiers.mjs pick refuses batched cards with different models or efforts", () => {
    write(data("taken.json"), [
      { id: "T1", text: "a", at: "t", category: "fix", tier: "S", model: "opus", effort: "high" },
      { id: "T2", text: "b", at: "t", category: "fix", tier: "S", model: "sonnet", effort: "high" },
      { id: "T3", text: "c", at: "t", category: "fix", tier: "S", model: "opus", effort: "low" },
    ]);
    const diffModel = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "fix/t1-t2", "T1: a", "T2: b"], { env: env(), encoding: "utf8" });
    expect(diffModel.status).toBe(1);
    expect(diffModel.stderr).toMatch(/different models/);

    const diffEffort = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "fix/t1-t3", "T1: a", "T3: c"], { env: env(), encoding: "utf8" });
    expect(diffEffort.status).toBe(1);
    expect(diffEffort.stderr).toMatch(/different efforts/);
  });
});
