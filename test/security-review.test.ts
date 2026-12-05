// T450: ringmaster security-review (core/security-review.mjs) with `claude` stubbed: the report and jsonl line, the
// tally, the refusal off an H card.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { countFindings, review, rows, tally } from "../core/security-review.mjs";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, fake: string;

const sh = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "CLAUDE_BIN") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: fake };
}
const run = (args: string[], cwd = repo) => spawnSync("node", [CORE + "/security-review.mjs", ...args], { env: env(), encoding: "utf8", cwd });
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const lines = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secrev-"));
  repo = path.join(dir, "proj");
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
  fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", tier: "H" }, { id: "T2", tier: "L" }]));
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  sh(repo, "init", "-q", "-b", "main"); sh(repo, "add", "."); sh(repo, "commit", "-qm", "init");
  sh(repo, "checkout", "-qb", "t1-card");
  fs.writeFileSync(repo + "/a.txt", "x"); sh(repo, "add", "."); sh(repo, "commit", "-qm", "T1 work");
  // the stand-in logs the diff the built-in would read (origin/HEAD...HEAD) and prints claude's JSON
  fake = dir + "/claude";
  fs.writeFileSync(fake, `#!/bin/sh\ngit diff --name-only origin/HEAD... > "${dir}/diff.txt"\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1.25, duration_ms: 4000, result: "# Vuln 1: a\nbad\n# Vuln 2: b\nworse" }));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("security-review", () => {
  it("counts findings, 0 when none", () => {
    expect(countFindings("# Vuln 1: x\n# Vuln 2: y")).toBe(2);
    expect(countFindings("No high-confidence vulnerabilities found.")).toBe(0);
    expect(countFindings("## 1. Scope\n## 2. Method\nNo findings.")).toBe(0);
    expect(countFindings("## Finding 1: x\n## Issue: y")).toBe(2);
  });

  it("refuses a detached HEAD plainly", () => {
    sh(repo, "checkout", "-q", "--detach");
    const r = run(["T1"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("detached HEAD");
  });

  it("stops a claude that runs past the limit", () => {
    fs.writeFileSync(fake, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
    const t0 = Date.now();
    expect(() => review("T1", { cwd: repo, data: dir + "/d", tasks: dir + "/t", claude: fake, limit: "1" })).toThrow("the review timed out");
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(fs.existsSync(dir + "/d/security-reviews.jsonl")).toBe(false);
  });

  it("writes the report and a jsonl line, reviewing main...HEAD", () => {
    const r = run(["T1"]);
    expect(r.status, r.stderr).toBe(0);
    const md = fs.readFileSync(data("tasks/reports/T1-security.md"), "utf8");
    expect(md).toContain("# Vuln 2: b");
    const [l] = lines();
    expect(l).toMatchObject({ id: "T1", branch: "t1-card", costUsd: 1.25, ms: 4000, findings: 2 });
    expect(l.head).toMatch(/^[0-9a-f]{40}$/);
    expect(fs.readFileSync(dir + "/diff.txt", "utf8").trim()).toBe("a.txt");
  });

  it("leaves the worktree alone", () => {
    run(["T1"]);
    expect(sh(repo, "status", "--porcelain").stdout).toBe("");
    expect(sh(repo, "rev-parse", "--abbrev-ref", "HEAD").stdout.trim()).toBe("t1-card");
  });

  it("refuses a card that isn't H, or isn't taken", () => {
    expect(run(["T2"]).status).toBe(1);
    expect(run(["T2"]).stderr).toContain("harness (H) cards only");
    expect(run(["T9"]).stderr).toContain("isn't a card taken");
    expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
  });

  it("refuses a dirty worktree and a claude with no cost", () => {
    fs.writeFileSync(repo + "/b.txt", "y");
    expect(run(["T1"]).stderr).toContain("uncommitted");
    fs.rmSync(repo + "/b.txt");
    fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, result: "ok" }));
    expect(run(["T1"]).stderr).toContain("no total_cost_usd");
  });

  it("tallies cost, findings and fixed; too few under 10 cards", () => {
    run(["T1"]);
    expect(run(["T1", "--fixed", "1"]).status).toBe(0);
    const out = run(["--tally"]).stdout;
    expect(out).toContain("cards reviewed: 1");
    expect(out).toContain("$1.25 total, $1.25 median");
    expect(out).toContain("findings: 2");
    expect(out).toContain("fixed: 1");
    expect(out).toContain("too few to tell");
  });

  it("tally drops the too-few note at 10 cards and uses the median", () => {
    const ls = Array.from({ length: 10 }, (_, i) => ({ id: "T" + i, costUsd: i + 1, findings: 1 }));
    const t = tally(ls);
    expect(t).not.toContain("too few");
    expect(t).toContain("$55.00 total, $5.50 median");
    expect(rows([...ls, { id: "T0", costUsd: 9, findings: 0 }])).toHaveLength(10);
  });
});
