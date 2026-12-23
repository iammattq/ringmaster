// T785: `ringmaster team` (core/team.sh) refuses a fresh Codex or Gemini start on a branch whose name carries no card
// code, naming one that does: Codex's finish (core/codex-member.mjs) refuses that branch's commits. A Claude member and
// a resume start as before. The setup is test/helpers/agy-member.ts's.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { branchCodes } from "../core/board/origins.mjs";
import { CORE, dir, data, write, read, repo, state } from "./helpers/agy-member";
import { cenv } from "./helpers/codex-member";

const BRIEF = "tasks/T813-app-store.md";
/** team.sh for eng1 on `branch`, with its slot loop "running" (this test process stands in for it). */
function team(branch: string, agent: "claude" | "codex" | "agy", extra: Record<string, string> = {}, brief = BRIEF) {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/eng1.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  write(data("taken.json"), [{ id: "T813", text: "app store", at: "2026-12-01T10:00:00Z", category: "feature", agent, agentBy: "designer" }]);
  write(data("settings.json"), { workerHarness: agent });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name: "eng1", unit: "u", tree: path.join(dir, "proj-team", "eng1"), slot: true, started: 1 }] });
  const title = brief === BRIEF ? "T813: App Store" : "App Store";
  if (brief !== "-") write(data(brief), `# ${title}\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n`);
  fs.rmSync(`${state}/slots/eng1.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", "eng1", branch, brief], { env: cenv(extra), encoding: "utf8" });
}
const assigned = () => fs.existsSync(`${state}/slots/eng1.json`);
const cmd = (): string[] => read(`${state}/slots/eng1.json`).cmd;
const hasBranch = (b: string) => spawnSync("git", ["-C", repo, "show-ref", "--quiet", `refs/heads/${b}`]).status === 0;

describe("a card code in a Codex or Gemini member's branch (T785)", () => {
  it.each([["codex", "a Codex member's commits need one"], ["agy", "an agy member's branch needs one"]] as const)("%s on study/app-store is refused before anything starts, with a name that works", (agent, needs) => {
    const r = team("study/app-store", agent);
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain(`ringmaster team: study/app-store carries no card code, and ${needs}: use e.g. study/t813-app-store\n`);
    expect(branchCodes("study/t813-app-store")).toEqual(["T813"]);
    expect(assigned()).toBe(false);
    expect(hasBranch("study/app-store")).toBe(false);
    expect(fs.existsSync(path.join(dir, "proj-team", "eng1"))).toBe(false);
  });

  it("a branch that exists already is renamed, not replaced: the refusal gives the command", () => {
    execFileSync("git", ["-C", repo, "branch", "study/app-store", "main"]);
    const r = team("study/app-store", "codex");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("use e.g. study/t813-app-store (study/app-store exists: rename it first, git branch -m -- study/app-store study/t813-app-store)");
    expect(hasBranch("study/app-store")).toBe(true);
    expect(hasBranch("study/t813-app-store")).toBe(false);
  });

  it("the rename command is quoted for a shell and does the rename; with no card there is no command", () => {
    const odd = "study/app;touch$IFS'x'";
    execFileSync("git", ["-C", repo, "branch", odd, "main"]);
    const line = /git branch -m -- .*(?=\)\n)/.exec(team(odd, "codex").stderr)?.[0] ?? "";
    expect(spawnSync("bash", ["-c", line], { cwd: repo }).status).toBe(0);
    expect(hasBranch("study/t813-app;touch$IFS'x'")).toBe(true);
    expect(fs.existsSync(repo + "/x")).toBe(false);
    execFileSync("git", ["-C", repo, "branch", "study/app-store", "main"]);
    const r = team("study/app-store", "codex", {}, "tasks/app-store.md");
    expect(r.stderr).toContain("use e.g. study/<card>-app-store (study/app-store exists: rename it first)\n");
  });

  it("on main it names a new branch, and never says to rename main", () => {
    const r = team("main", "codex");
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("use e.g. feature/t813-main\n");
    expect(r.stderr).not.toContain("rename");
  });

  it.each(["codex", "agy"] as const)("%s with CONTINUE=0 isn't a resume: refused", agent => {
    const r = team("study/app-store", agent, { CONTINUE: "0" });
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("use e.g. study/t813-app-store\n");
    expect(assigned()).toBe(false);
  });

  it.each(["codex", "agy"] as const)("%s with no brief (\"-\") is a new conversation too: refused", agent => {
    const r = team("study/app-store", agent, { AGENT: agent }, "-");
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("use e.g. study/<card>-app-store\n");
    expect(assigned()).toBe(false);
  });

  it("a branch with no prefix gets feature/; a brief with no card leaves its place to fill in", () => {
    expect(team("app-store", "codex").stderr).toContain("use e.g. feature/t813-app-store\n");
    const r = team("study/app-store", "codex", {}, "tasks/app-store.md");
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("use e.g. study/<card>-app-store\n");
  });

  it("Codex on feature/t813-app-store starts", () => {
    const r = team("feature/t813-app-store", "codex");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[1]).toBe(`${CORE}/codex-member.mjs`);
  });

  it("Claude on study/app-store starts", () => {
    const r = team("study/app-store", "claude");
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[0]).toBe("claude");
  });

  it.each(["CONTINUE", "RESUME"])("a Codex resume on study/app-store is not refused (%s)", how => {
    execFileSync("git", ["-C", repo, "branch", "study/app-store", "main"]);
    write(state + "/sessions.json", { members: [], last: { eng1: { session: "th-9", branch: "study/app-store", task: BRIEF, at: 1, agent: "codex" } } });
    const r = team("study/app-store", "codex", { [how]: how === "RESUME" ? "th-9" : "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(cmd()[1]).toBe(`${CORE}/codex-member.mjs`);
    expect(cmd()).toContain("th-9");
  });
});
