// T473 (E5): a Claude member launches lean: `--strict-mcp-config --no-chrome`, so no MCP servers (the claude.ai
// connectors included) and no Claude in Chrome. The mailbox (--plugin-dir) and the team hooks (--settings) still go on
// the launch line; an agy member's launch takes neither flag (it isn't claude).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, dir, env, data, write, read, state } from "./helpers/agy-member";

function team(name: string, extra: Record<string, string> = {}, conf: Record<string, unknown> = {}) {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2, ...conf });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T473-x.md"), "# T473: x\n\nTarget: x\nDone = x\nStop if: x\nSettled: x\n");
  write(data("taken.json"), [{ id: "T473", text: "x", at: "2026-12-01T10:00:00Z", category: "feature" }]);
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t473-x", "tasks/T473-x.md"], { env: env(extra), encoding: "utf8" });
}
const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;

describe("a lean member launch (T473)", () => {
  it("a Claude member launches with --strict-mcp-config and --no-chrome, before the prompt", () => {
    const r = team("eng1");
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a[0]).toBe("claude");
    const end = a.indexOf("--");
    expect(a.indexOf("--strict-mcp-config")).toBeGreaterThan(0);
    expect(a.indexOf("--strict-mcp-config")).toBeLessThan(end);
    expect(a.indexOf("--no-chrome")).toBeGreaterThan(0);
    expect(a.indexOf("--no-chrome")).toBeLessThan(end);
    expect(a).not.toContain("--mcp-config");
    expect(a).not.toContain("--chrome");
  });

  it("the mailbox and the hooks still go on the line beside the lean flags", () => {
    const h = dir + "/h/current";
    const hs = h + "/core/settings/team-settings.json";
    write(hs, { hooks: {} });
    fs.mkdirSync(h + "/mailbox", { recursive: true });
    try {
      const r = team("eng1");
      expect(r.status, r.stderr).toBe(0);
      const a = cmd();
      expect(a.slice(a.indexOf("--settings"), a.indexOf("--settings") + 2)).toEqual(["--settings", hs]);
      expect(a.slice(a.indexOf("--plugin-dir"), a.indexOf("--plugin-dir") + 2)).toEqual(["--plugin-dir", h + "/mailbox"]);
      expect(a).toContain("--strict-mcp-config");
      expect(a).toContain("--no-chrome");
    } finally {
      fs.rmSync(hs, { force: true });
      fs.rmSync(h + "/mailbox", { recursive: true, force: true });
    }
  });

  it("memberMcp: true keeps the project's MCP servers: --no-chrome only (D-T473mcp2)", () => {
    const r = team("eng1", {}, { memberMcp: true });
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a).not.toContain("--strict-mcp-config");
    expect(a.indexOf("--no-chrome")).toBeGreaterThan(0);
    expect(a.indexOf("--no-chrome")).toBeLessThan(a.indexOf("--"));
  });

  it("memberMcp off, or set to anything but true, launches lean as before", () => {
    for (const memberMcp of [false, "true", 1]) {
      const r = team("eng1", {}, { memberMcp });
      expect(r.status, r.stderr).toBe(0);
      const a = cmd();
      expect(a, String(memberMcp)).toContain("--strict-mcp-config");
      expect(a, String(memberMcp)).toContain("--no-chrome");
    }
  });

  it("an agy member's launch takes neither flag", () => {
    const r = team("eng1", { AGENT: "agy", RINGMASTER_PM_HARNESS: "agy" });
    expect(r.status, r.stderr).toBe(0);
    const a = cmd();
    expect(a.slice(0, 3)).toEqual(["node", `${CORE}/agy-member.mjs`, "run"]);
    expect(a).not.toContain("--strict-mcp-config");
    expect(a).not.toContain("--no-chrome");
  });
});
