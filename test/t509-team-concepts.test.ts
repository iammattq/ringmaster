// T509 step 1: `ringmaster team` hands a brief's concepts (its Concepts: line) to the member in its first prompt, read
// from the member's worktree; a fourth concept, or one not saved, refuses the start.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, dir, env, data, repo, write, read, state } from "./helpers/agy-member";

const CONCEPT = "---\ntype: mechanic\n---\n\n# Light\n\n## What it is\n\nLight pushes the dark back.\n\n## Why\n\nw\n\n## Still open\n\n- n\n\n## Changes\n\n- 2026-12-01 · Q9 · created from the Brainstorm\n";

function team(concepts: string) {
  const name = "eng1";
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T509-x.md"), `# T509: x\n\nTarget: x\nDone = x\nStop if: x\n${concepts ? `Concepts: ${concepts}\n` : ""}Settled: x\n`);
  write(data("taken.json"), [{ id: "T509", text: "x", at: "2026-12-01T10:00:00Z", category: "feature" }]);
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t509-x", "tasks/T509-x.md"], { env: env(), encoding: "utf8" });
}
const prompt = (): string => { const c: string[] = read(`${state}/slots/eng1.json`).cmd; return c[c.length - 1]; };
const commitConcept = () => {
  write(path.join(repo, "knowledge/light.md"), CONCEPT);
  execFileSync("git", ["-C", repo, "add", "knowledge"], { env: env() });
  execFileSync("git", ["-C", repo, "commit", "-qm", "concept"], { env: env() });
};

describe("ringmaster team and a brief's concepts (T509)", () => {
  it("the concept's text goes in the member's first prompt, under its heading", () => {
    commitConcept();
    const r = team("knowledge/light.md");
    expect(r.status, r.stderr).toBe(0);
    const p = prompt();
    expect(p).toContain("Concepts (the designer's words; keep them true)");
    expect(p).toContain("### knowledge/light.md");
    expect(p).toContain("Light pushes the dark back.");
  });

  it("a brief with no Concepts: line: the prompt has no block", () => {
    const r = team("");
    expect(r.status, r.stderr).toBe(0);
    expect(prompt()).not.toContain("Concepts (the designer's words");
  });

  it("a fourth concept, or one not saved, refuses the start", () => {
    commitConcept();
    const four = team("knowledge/light.md, knowledge/a.md, knowledge/b.md, knowledge/c.md");
    expect(four.status).toBe(1);
    expect(four.stderr).toMatch(/tasks\/T509-x.md: its Concepts: line: .*names 4 concepts; a card takes at most 3/);
    const gone = team("knowledge/none.md");
    expect(gone.status).toBe(1);
    expect(gone.stderr).toMatch(/knowledge\/none.md isn't there/);
  });
});
