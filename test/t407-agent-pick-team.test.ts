// T407: `ringmaster team` (core/team.sh) and a card's agent, the designer's Claude / Gemini pick on New task, read from
// taken.json: a Gemini card opens on agy with no AGENT=, and AGENT= overrides it (a stale taken.json entry too);
// CONTINUE=1 carries on in the agent its conversation was recorded with; WAIT=1, a role-named member and a Claude MODEL
// are refused on a Gemini card, with guidance for that worker. The setup is test/helpers/agy-member.ts's.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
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
const card = (agent?: "agy") => write(data("taken.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "feature", ...(agent ? { agent, agentBy: "designer" } : {}) }]);
const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;
/** eng1's recorded conversation on T236's branch. */
const recorded = (more: Record<string, unknown>) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "conv-9", branch: "feature/t236-y", task: "tasks/T236-y.md", at: 1, ...more } } });

describe("a fresh start's inbox line (T433)", () => {
  it("names the card's branch, so a designer's stop on that branch before it no longer holds; CONTINUE writes none", () => {
    card();
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    const lines = () => fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines().filter(l => l.text === "T236 started")).toEqual([expect.objectContaining({ kind: "progress", branch: "feature/t236-y" })]);
    recorded({});
    expect(team("eng1", { CONTINUE: "1" }).status).toBe(0);
    expect(lines().filter(l => / started$/.test(l.text))).toHaveLength(1);
  });
});

describe("a card's agent in ringmaster team (T407)", () => {
  it("a Gemini card opens on agy with no AGENT=; AGENT=claude overrides it, a stale entry included", () => {
    card("agy");
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(cmd()).not.toContain("--model"); // the launcher picks the strongest Gemini
    // the taken.json entry still says agy (a stale one, or the designer's pick overruled): AGENT= wins
    expect(team("eng1", { AGENT: "claude" }).status).toBe(0);
    expect(cmd()[0]).toBe("claude");
    // A plain card stays on the Claude default.
    card();
    expect(team("eng1").status).toBe(0);
    expect(cmd()[0]).toBe("claude");
    const refused = team("eng1", { AGENT: "agy" });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("The board default is Claude");
    expect(fs.existsSync(state + "/slots/eng1.json")).toBe(false);
  });

  it("CONTINUE=1 carries on in the recorded agent, on its model: never claude --resume with agy's conversation", () => {
    card(); // the card says nothing: the conversation decides
    recorded({ agent: "agy", model: "gemini-3.8-flash-high" });
    const r = team("eng1", { CONTINUE: "1" });
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a[1]).toBe(`${CORE}/agy-member.mjs`);
    expect(a.slice(a.indexOf("--conversation"), a.indexOf("--conversation") + 4)).toEqual(["--conversation", "conv-9", "--model", "gemini-3.8-flash-high"]);
    // RESUME= by its id finds the same record
    recorded({ agent: "agy" });
    expect(team("eng1", { RESUME: "conv-9" }).status).toBe(0);
    expect(cmd()).toContain("--conversation");
    // a Claude conversation on a Gemini card resumes on Claude
    card("agy");
    recorded({});
    expect(team("eng1", { CONTINUE: "1" }).status).toBe(0);
    expect(cmd().slice(0, 3)).toEqual(["claude", "--resume", "conv-9"]);
  });

  it("WAIT=1 on a Gemini card is refused, naming AGENT=claude; with it, the member opens on Claude to wait", () => {
    card("agy");
    const r = team("eng1", { WAIT: "1" });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/the card asks for Gemini, and an agy member has no WAIT.*AGENT=claude WAIT=1/);
    expect(fs.existsSync(`${state}/slots/eng1.json`)).toBe(false);
    expect(team("eng1", { WAIT: "1", AGENT: "claude" }).status).toBe(0);
    expect(cmd()[0]).toBe("claude");
  });

  it("a Gemini card on a role-named member stops plainly: Gemini runs only on a pool member", () => {
    card("agy");
    const r = team("lev");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/the card asks for Gemini, which runs only on a pool member.*lev isn't one/);
    expect(r.stderr).not.toMatch(/AGENT=agy runs only/);
  });

  it("a Claude MODEL on a Gemini card with no AGENT is refused, suggesting the Gemini default; an agy model passes", () => {
    card("agy");
    for (const m of ["opus", "Sonnet", "claude-opus-5-5", "haiku"]) {
      const r = team("eng1", { MODEL: m });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`MODEL=${m} is a Claude model, but the card asks for Gemini: leave MODEL out`);
    }
    expect(team("eng1", { MODEL: "gemini-3.8-flash-high" }).status).toBe(0);
    expect(cmd()).toContain("gemini-3.8-flash-high");
    expect(team("eng1", { MODEL: "opus", AGENT: "claude" }).status).toBe(0);
    expect(cmd()).toContain("opus");
  });
});
