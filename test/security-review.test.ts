// Cross-provider review with local CLI stand-ins and a real merge guard.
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
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: fake, CODEX_BIN: dir + "/codex" };
}
const run = (args: string[], cwd = repo) => spawnSync("node", [CORE + "/security-review.mjs", ...args], { env: env(), encoding: "utf8", cwd });
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const lines = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secrev-"));
  repo = path.join(dir, "proj");
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
  fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", tier: "L", agent: "codex" }, { id: "T2", tier: "L" }]));
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  sh(repo, "init", "-q", "-b", "main"); sh(repo, "add", "."); sh(repo, "commit", "-qm", "init");
  sh(repo, "checkout", "-qb", "t1-card");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "x"); sh(repo, "add", "."); sh(repo, "commit", "-qm", "T1 work");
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
    expect(() => review("T1", { cwd: repo, data: dir + "/d", tasks: dir + "/t", takenFile: data("taken.json"), claude: fake, limit: "1" })).toThrow("the review timed out");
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
    expect(fs.readFileSync(dir + "/diff.txt", "utf8").trim()).toBe("core/permission.mjs");
  });

  it("leaves the worktree alone", () => {
    run(["T1"]);
    expect(sh(repo, "status", "--porcelain").stdout).toBe("");
    expect(sh(repo, "rev-parse", "--abbrev-ref", "HEAD").stdout.trim()).toBe("t1-card");
  });

  it("skips unrelated H changes and refuses missing or mismatched cards", () => {
    expect(run(["T2"]).stderr).toContain("isn't assigned");
    expect(run(["T9"]).stderr).toContain("isn't a card taken");
    sh(repo, "checkout", "-qb", "t2-doc", "main");
    fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T2", tier: "H" }]));
    fs.writeFileSync(repo + "/a.txt", "x");
    sh(repo, "add", "."); sh(repo, "commit", "-qm", "docs");
    expect(run(["T2"]).stdout).toContain("skipped");
    expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
  });

  it("uses read-only Codex for Claude and records no invented dollar cost", () => {
    fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", agent: "claude" }]));
    fs.writeFileSync(dir + "/codex", `#!/bin/sh
echo "$@" > "${dir}/args"
while [ "$#" -gt 1 ]; do
  if [ "$1" = "--output-last-message" ]; then echo '# Finding 1' > "$2"; exit 0; fi
  shift
done
exit 1
`, { mode: 0o755 });
    const r = run(["T1"]);
    expect(r.status, r.stderr).toBe(0);
    expect(fs.readFileSync(dir + "/args", "utf8")).toContain("--sandbox read-only");
    expect(lines()[0]).toMatchObject({ author: "claude", provider: "codex", costUsd: null, findings: 1 });
    expect(run(["--tally"]).stdout).toContain("cost unavailable");
    fs.writeFileSync(dir + "/codex", "#!/bin/sh\nexit 1\n");
    expect(run(["T1"]).status).toBe(1);
    expect(lines()).toHaveLength(1);
  });

  const head = () => sh(repo, "rev-parse", "HEAD").stdout.trim();
  function approved() {
    fs.writeFileSync(data("decisions.json"), JSON.stringify({ decide: [{ id: "D1", title: "Change permissions (T1)", branch: "t1-card", head: head(), kind: "feature" }] }));
    fs.writeFileSync(data("decisions-answers.json"), JSON.stringify({ D1: "Merge" }));
  }
  const check = () => spawnSync("node", [CORE + "/merge.mjs", "t1-card", "D1", "--check"], { env: env(), encoding: "utf8", cwd: repo });
  const verdict = (v: string) => spawnSync("node", [CORE + "/security-review.mjs", "T1", "--verdict", head(), v, "The reviewers disagree about file access."],
    { env: { ...env(), RINGMASTER_PM: "1" }, encoding: "utf8", cwd: repo });

  it("checks the old path of a rename and the launch agent of a defaulted card", () => {
    sh(repo, "branch", "-f", "main", "HEAD");
    sh(repo, "mv", "core/permission.mjs", "outside.mjs");
    sh(repo, "commit", "-qm", "move");
    fs.mkdirSync(data("metrics"));
    fs.writeFileSync(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", codes: ["T2"], branch: "t1-card", agent: "codex" }));
    const r = run(["T2"]);
    expect(r.status, r.stderr).toBe(0);
    expect(lines()[0]).toMatchObject({ id: "T2", author: "codex", provider: "claude" });
  });

  it("uses the newest launch on the branch over the saved Claude pick", () => {
    fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", agent: "claude" }]));
    fs.mkdirSync(data("metrics"));
    fs.writeFileSync(data("metrics/events.jsonl"), ["claude", "codex"].map(agent =>
      JSON.stringify({ kind: "launched", codes: ["T1"], branch: "t1-card", agent })).join("\n"));
    expect(run(["T1"]).status).toBe(0);
    expect(lines()[0]).toMatchObject({ author: "codex", provider: "claude" });
  });

  it("requires a fresh review when landing the base exposes a reverted guard", () => {
    const base = head();
    fs.writeFileSync(repo + "/core/merge.mjs", "other change");
    expect(sh(repo, "rm", "core/permission.mjs").status).toBe(0);
    sh(repo, "add", ".");
    sh(repo, "commit", "-qm", "revert guard and change merge");
    approved();
    expect(run(["T1"]).status).toBe(0);
    expect(fs.readFileSync(dir + "/diff.txt", "utf8").trim()).toBe("core/merge.mjs");
    expect(verdict("clear").status).toBe(0);
    expect(check().status).toBe(0);
    sh(repo, "checkout", "-q", "main");
    expect(sh(repo, "merge", "--no-ff", "-qm", "land base", base).status).toBe(0);
    expect(check().stderr).toContain("missing claude security review");
  });

  it("keeps the review at the same head when its stacked base lands", () => {
    const base = head();
    fs.appendFileSync(repo + "/core/permission.mjs", " stacked change");
    sh(repo, "commit", "-qam", "T1 on top of base");
    approved();
    expect(run(["T1"]).status).toBe(0);
    expect(verdict("clear").status).toBe(0);
    expect(lines()[0].base).not.toBe(base);
    sh(repo, "checkout", "-q", "main");
    expect(sh(repo, "merge", "--no-ff", "-qm", "land base", base).status).toBe(0);
    expect(sh(repo, "merge-base", "main", "t1-card").stdout.trim()).toBe(base);
    const ok = check();
    expect(ok.status, ok.stderr).toBe(0);
    // A review starting after the current base would miss part of the diff.
    fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...lines()[0], base: lines()[0].head }));
    expect(check().stderr).toContain("missing claude security review");
  });

  it("refuses the wrong provider on a direct merge even with a PM pass", () => {
    approved(); run(["T1"]);
    expect(verdict("clear").status).toBe(0);
    fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...lines()[0], provider: "codex" }));
    sh(repo, "checkout", "-q", "main");
    const before = head();
    const result = spawnSync("node", [CORE + "/merge.mjs", "t1-card", "D1", "--direct"], { env: env(), encoding: "utf8", cwd: repo });
    expect(result.stderr).toContain("missing claude security review");
    expect(head()).toBe(before);
  });

  it("requires a matching review, PM verdict and unchanged report at the approved head", () => {
    approved();
    expect(check().stderr).toContain("missing claude security review");
    expect(run(["T1"]).status).toBe(0);
    expect(check().stderr).toContain("reviewer's verdict");
    expect(run(["T1", "--verdict", head(), "clear", "ok"]).stderr).toContain("only the PM");
    expect(verdict("clear").status).toBe(0);
    const ok = check();
    expect(ok.status, ok.stderr).toBe(0);
    fs.appendFileSync(data("tasks/reports/T1-security.md"), "changed");
    expect(check().stderr).toContain("report missing or changed");
    sh(repo, "commit", "--allow-empty", "-qm", "next");
    approved();
    expect(check().stderr).toContain("missing claude security review");
  });

  it("keeps a confirmed issue blocked across fixed counts and reruns until a reviewed fix", () => {
    approved(); run(["T1"]);
    expect(verdict("confirmed").status).toBe(0);
    run(["T1", "--fixed", "2"]); run(["T1"]);
    expect(verdict("clear").status).toBe(1);
    expect(check().stderr).toContain("confirmed unfixed");
    fs.appendFileSync(repo + "/core/permission.mjs", "fix");
    sh(repo, "commit", "-qam", "fix");
    approved(); run(["T1"]);
    expect(verdict("clear").status).toBe(0);
    expect(check().status).toBe(0);
  });

  it("posts disputes separately and waits for the designer's explicit dismissal", () => {
    approved(); run(["T1"]);
    const r = verdict("disputed");
    expect(r.status, r.stderr).toBe(0);
    const item = JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).decide[1];
    expect(item.branch).toBeUndefined();
    expect(check().stderr).toContain(item.id);
    for (const answer of ["Require a fix", "Dismiss the finding"]) {
      fs.writeFileSync(data("decisions-answers.json"), JSON.stringify({ D1: "Merge", [item.id]: answer }));
      expect(check().status).toBe(answer === "Require a fix" ? 1 : 0);
    }
    approved();
    for (const answer of ["Require a fix", "Dismiss the finding"]) {
      fs.writeFileSync(data("decided.md"), `## Safety\n- ${item.id} · 2026-12-12 · Safety fix — ${answer} · Images: /tmp/proof.png\n`);
      expect(check().status).toBe(answer === "Require a fix" ? 1 : 0);
    }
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
