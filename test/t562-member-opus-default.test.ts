// T562 (D-membermodel, D259): a Claude member never opens on the designer's own Claude Code default. With no model from
// MODEL=, the card, the S tier or a recorded conversation, core/team.sh passes --model opus, stamped default-opus; an agy
// member gets no Claude model. Fable only when the designer says: a Fable MODEL= (or a recorded one) is refused, a card
// whose model is Fable opens on it. The setup is test/helpers/agy-member.ts's, as T407/T408's.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, dir, env, data, write, read, state } from "./helpers/agy-member";

const SMALL = "# T562: x\n\nWhat: x\n\nDone = x\n\nTouches: core/x.mjs\n";
const FULL = "# T562: x\n\nTarget: x\nDone = x\nStop if: x\nSettled: x\n";
function team(name: string, extra: Record<string, string> = {}, brief = FULL, task = "tasks/T562-x.md") {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T562-x.md"), brief);
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t562-x", task], { env: env(extra), encoding: "utf8" });
}
const card = (pick: Record<string, string> = {}) => write(data("taken.json"), [{ id: "T562", text: "x", at: "2026-12-01T10:00:00Z", category: "feature", ...pick }]);
const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;
const modelOf = (a: string[]) => (a.includes("--model") ? a[a.indexOf("--model") + 1] : null);
const launches = () => fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "launched");
const recorded = (more: Record<string, unknown> = {}) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "conv-9", branch: "feature/t562-x", task: "tasks/T562-x.md", at: 1, ...more } } });

describe("a Claude member with no model named opens on Opus (T562)", () => {
  it("a card with no model opens with --model opus, stamped default-opus", () => {
    card();
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");
    expect(modelOf(cmd())).toBe("opus");
    expect(launches().at(-1)).toMatchObject({ agent: "claude", model: "opus", modelFrom: "default-opus" });
  });

  it("MODEL=, the card's model and the S tier's Sonnet still win", () => {
    card({ model: "sonnet" });
    expect(team("eng1").status).toBe(0);
    expect(modelOf(cmd())).toBe("sonnet");
    expect(launches().at(-1)).toMatchObject({ model: "sonnet", modelFrom: "card" });
    card();
    expect(team("eng1", { MODEL: "haiku", PICK_WHY: "x" }).status).toBe(0);
    expect(modelOf(cmd())).toBe("haiku");
    expect(launches().at(-1)).toMatchObject({ model: "haiku", modelFrom: "pm" });
    card({ tier: "S" });
    const s = team("eng1", {}, SMALL);
    expect(s.status, s.stderr).toBe(0);
    expect(modelOf(cmd())).toBe("sonnet");
    expect(launches().at(-1)).toMatchObject({ model: "sonnet", modelFrom: "tier" });
  });

  it("a resume keeps a recorded model; a Claude conversation with none resumes on Opus", () => {
    card();
    recorded();
    expect(team("eng1", { CONTINUE: "1" }).status).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["claude", "--resume", "conv-9"]);
    expect(modelOf(cmd())).toBe("opus");
    expect(launches().at(-1)).toMatchObject({ resume: true, model: "opus", modelFrom: "default-opus" });
    // a recorded model handed over as reply --back does (MODEL_FROM=recorded) wins
    expect(team("eng1", { RESUME: "conv-9", MODEL: "sonnet", MODEL_FROM: "recorded" }).status).toBe(0);
    expect(modelOf(cmd())).toBe("sonnet");
    expect(launches().at(-1)).toMatchObject({ resume: true, model: "sonnet", modelFrom: "recorded" });
    // an agy conversation keeps its recorded Gemini
    recorded({ agent: "agy", model: "gemini-3.8-flash-high" });
    expect(team("eng1", { CONTINUE: "1" }).status).toBe(0);
    expect(cmd()[1]).toBe(`${CORE}/agy-member.mjs`);
    expect(modelOf(cmd())).toBe("gemini-3.8-flash-high");
  });

  it("WAIT=1 opens on Opus too", () => {
    card();
    expect(team("eng1", { WAIT: "1" }).status).toBe(0);
    expect(modelOf(cmd())).toBe("opus");
  });

  it("an agy member gets no Claude model", () => {
    card();
    expect(team("eng1", { AGENT: "agy", RINGMASTER_PM_HARNESS: "agy" }).status).toBe(0);
    expect(cmd()[1]).toBe(`${CORE}/agy-member.mjs`);
    expect(cmd()).not.toContain("--model");
    write(data("settings.json"), { workerHarness: "agy" });
    card({ agent: "agy" });
    expect(team("eng1").status).toBe(0);
    expect(cmd()).not.toContain("--model");
  });
});

describe("Fable only when the designer says (T562, D259)", () => {
  it("MODEL=fable or claude-fable-* is refused, naming the card's model on the board; no launch", () => {
    card();
    for (const m of ["fable", "claude-fable-5-2", "Fable"]) {
      const r = team("eng1", { MODEL: m, PICK_WHY: "x" });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/Fable.*set the card's model to Fable on the board/);
      expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
    }
  });

  it("the aliases default and best are refused from MODEL= and from the card: they can resolve to Fable", () => {
    card();
    for (const m of ["default", "best", "Best"]) {
      const r = team("eng1", { MODEL: m, PICK_WHY: "x" });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/can resolve to Fable/);
      expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
    }
    card({ model: "best" });
    const r = team("eng1");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/the model best \(card\) can resolve to Fable/);
    expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
  });

  it("a resume with no recorded model takes the card's model (a send-back keeps the designer's pick)", () => {
    for (const model of ["fable", "sonnet"]) {
      card({ model, modelBy: "designer" });
      recorded();
      const r = team("eng1", { CONTINUE: "1" });
      expect(r.status, r.stderr).toBe(0);
      expect(cmd().slice(0, 3)).toEqual(["claude", "--resume", "conv-9"]);
      expect(modelOf(cmd())).toBe(model);
      expect(launches().at(-1)).toMatchObject({ resume: true, model, modelFrom: "card" });
    }
    // as reply --back sends it: RESUME=<id> and the task "-" (the card from the branch)
    card({ model: "sonnet" });
    recorded();
    const r = team("eng1", { RESUME: "conv-9" }, FULL, "-");
    expect(r.status, r.stderr).toBe(0);
    expect(modelOf(cmd())).toBe("sonnet");
    // MODEL= still wins over the card on a resume
    card({ model: "sonnet" });
    recorded();
    expect(team("eng1", { CONTINUE: "1", MODEL: "haiku", PICK_WHY: "x" }).status).toBe(0);
    expect(modelOf(cmd())).toBe("haiku");
  });

  it("a recorded Fable model on a resume is refused too", () => {
    card();
    recorded();
    const r = team("eng1", { RESUME: "conv-9", MODEL: "claude-fable-5-2", MODEL_FROM: "recorded" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/card's model to Fable/);
  });

  it("a card whose model is Fable opens on it when the card records the designer's board pick", () => {
    card({ model: "fable", modelBy: "designer" });
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(modelOf(cmd())).toBe("fable");
    expect(launches().at(-1)).toMatchObject({ model: "fable", modelFrom: "card" });
  });

  it("a Fable card without modelBy: designer is refused with a plain line, fresh or resumed; no launch", () => {
    for (const pick of [{ model: "fable" }, { model: "claude-fable-5-2", modelBy: "pm" }]) {
      card(pick);
      const r = team("eng1");
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/the designer didn't pick it on the board \(no modelBy: designer/);
      expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
    }
    card({ model: "fable" });
    recorded();
    const r = team("eng1", { CONTINUE: "1" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/didn't pick it on the board/);
    // a card's other model needs no modelBy
    card({ model: "sonnet" });
    expect(team("eng1").status).toBe(0);
  });

  it("MODEL is trimmed: spaces around best are still best, a MODEL of spaces is none (Opus)", () => {
    card();
    const r = team("eng1", { MODEL: " best ", PICK_WHY: "x" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/can resolve to Fable/);
    expect(team("eng1", { MODEL: "  " }).status).toBe(0);
    expect(modelOf(cmd())).toBe("opus");
    expect(launches().at(-1)).toMatchObject({ model: "opus", modelFrom: "default-opus" });
    expect(team("eng1", { MODEL: " sonnet ", PICK_WHY: "x" }).status).toBe(0);
    expect(modelOf(cmd())).toBe("sonnet");
  });
});
