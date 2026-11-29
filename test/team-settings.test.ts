// The members' allow list (HF8, D345): core/settings/team-settings.json permissions.allow.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const settings = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../core/settings/team-settings.json"), "utf8"));
const allow: string[] = settings.permissions.allow;

describe("team-settings.json allow list", () => {
  it("has every listed rule", () => {
    for (const r of [
      "Bash(pnpm exec vitest run --maxWorkers=2 *)", "Bash(pnpm exec tsc --noEmit)", "Bash(pnpm typecheck)",
      "Bash(ringmaster report *)", "Bash(echo *)", "Bash(uptime)", "Bash(nproc)", "Bash(which *)", "Bash(pgrep *)",
      "Bash(du *)", "Bash(diff *)", "Bash(file *)",
    ]) expect(allow).toContain(r);
  });

  it("sort is exactly the four bare forms (a trailing * would let -o through)", () => {
    expect(allow.filter((r) => /^Bash\(sort\b/.test(r)).sort()).toEqual(["Bash(sort -n)", "Bash(sort -rn)", "Bash(sort -u)", "Bash(sort)"]);
  });

  it("leaves out npx, ringmaster heavy, identify, and any prefix rule of another sort", () => {
    for (const r of allow) {
      expect(r).not.toMatch(/\bnpx\b/);
      expect(r).not.toMatch(/ringmaster heavy/);
      expect(r).not.toMatch(/\bidentify\b/);
    }
    expect(allow).not.toContain("Bash(ringmaster *)");
    // ringmaster codex is the one other ringmaster subcommand allowed (T313): its own gate and budget refuse it
    expect(allow.filter((r) => r.startsWith("Bash(ringmaster ")).sort()).toEqual(["Bash(ringmaster codex *)", "Bash(ringmaster report *)"]);
    expect(allow.some((r) => /^Bash\(ringmaster:?\*?\)?$/.test(r))).toBe(false);
  });

  it("lets members run ringmaster codex without a prompt (T313, D-codexallow)", () => {
    expect(allow).toContain("Bash(ringmaster codex *)");
  });

  it("is exactly the 17 rules, and keeps the hooks", () => {
    expect(allow).toHaveLength(17);
    expect(settings.hooks.PermissionRequest).toBeDefined();
  });
});
