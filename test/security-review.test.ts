// The safety review with local CLI stand-ins and a real merge guard. The PM is Claude unless a test says Codex (T970).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { countFindings, failWords, review, rows, tally } from "../core/security-review.mjs";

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
const codexPm = () => fs.writeFileSync(data("settings.json"), JSON.stringify({ pm: { harness: "codex" } }));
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

  it("uses read-only Codex under a Codex PM and records no invented dollar cost", () => {
    codexPm();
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

  // T764: a used-up Codex window refused before any run, naming its reset; a failure shows its reason, not the banner
  it("refuses a codex review when Codex reports a window used up, and spawns nothing", () => {
    codexPm();
    fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", agent: "claude" }]));
    fs.writeFileSync(dir + "/codex", `#!/bin/sh\ntouch "${dir}/spawned"\nexit 0\n`, { mode: 0o755 });
    fs.mkdirSync(dir + "/state/codex", { recursive: true });
    const soon = new Date(Date.now() + 3 * 86400_000);
    fs.writeFileSync(dir + "/state/codex/usage.json", JSON.stringify({ limits: [{ label: "5h", percent: 0.4 }, { label: "weekly", percent: 1, resetsAt: soon.toISOString() }], at: "2026-12-18T10:00:00Z" }));
    const r = run(["T1"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("T1's codex security review didn't start: Codex reports its weekly limit is used up (100%)");
    expect(r.stderr).toContain(`until it resets, ${soon.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" })}`);
    expect(fs.existsSync(dir + "/spawned")).toBe(false);
    expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
    // a resetsAt that won't parse counts as none: still refused, naming no reset
    fs.writeFileSync(dir + "/state/codex/usage.json", JSON.stringify({ limits: [{ label: "weekly", percent: 1, resetsAt: "soon-ish" }] }));
    const bad = run(["T1"]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("no Codex run starts until it resets. Give the task");
    expect(bad.stderr).not.toContain("soon-ish");
    expect(fs.existsSync(dir + "/spawned")).toBe(false);
    // a reading from before the window reset doesn't refuse: the run starts
    fs.writeFileSync(dir + "/state/codex/usage.json", JSON.stringify({ limits: [{ label: "weekly", percent: 1, resetsAt: "2026-01-01T00:00:00Z" }] }));
    run(["T1"]);
    expect(fs.existsSync(dir + "/spawned")).toBe(true);
  });

  it("shows the reason a failing codex gives after a long banner", () => {
    codexPm();
    fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", agent: "claude" }]));
    const banner = Array.from({ length: 40 }, (_, i) => `banner line ${i}: workdir /tmp/x model gpt sandbox read-only`).join("\n");
    fs.writeFileSync(dir + "/banner", banner + "\nERROR: You've hit your usage limit. Try again at Dec 21st, 2026 9:00 AM.\n");
    fs.writeFileSync(dir + "/codex", `#!/bin/sh\ncat "${dir}/banner" >&2\nexit 1\n`, { mode: 0o755 });
    const r = run(["T1"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("codex review failed (exit 1): ERROR: You've hit your usage limit. Try again at Dec 21st, 2026 9:00 AM.");
    expect(r.stderr).not.toContain("banner line 0");
  });

  it("keeps a failure's words bounded: the named line, else the tail", () => {
    expect(failWords("a\nb\nc")).toBe("a\nb\nc");
    expect(failWords("x".repeat(1000) + "\nthe end", 50)).toBe("…" + ("x".repeat(1000) + "\nthe end").slice(-49));
    expect(failWords("start\nerror: " + "y".repeat(500) + "\nbye", 40)).toHaveLength(40);
    expect(failWords("start\nerror: " + "y".repeat(500) + "\nbye", 40)).toMatch(/^error: y+…$/);
  });

  const head = () => sh(repo, "rev-parse", "HEAD").stdout.trim();
  function approved() {
    fs.writeFileSync(data("decisions.json"), JSON.stringify({ decide: [{ id: "D1", title: "Change permissions (T1)", branch: "t1-card", head: head(), kind: "feature" }] }));
    fs.writeFileSync(data("decisions-answers.json"), JSON.stringify({ D1: "Merge" }));
  }
  const check = () => spawnSync("node", [CORE + "/merge.mjs", "t1-card", "D1", "--check"], { env: env(), encoding: "utf8", cwd: repo });
  const verdict = (v: string) => spawnSync("node", [CORE + "/security-review.mjs", "T1", "--verdict", head(), v, ...(v === "disputed" ? ["--rec", "fix"] : []), "The reviewers disagree about file access."],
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
    const waits = check(); // T1080: started again by itself, and the card keeps its place (exit 4)
    expect(waits.status, waits.stderr).toBe(4);
    expect(waits.stderr).toContain("T1's safety review is being read again, since its base landed");
    for (let i = 0; i < 200 && lines().length < 2; i++) spawnSync("sleep", ["0.1"]);
    expect(lines()[1]).toMatchObject({ head: lines()[0].head, base });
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

  describe("a reviewer the designer names (T763)", () => {
    const named = (args: string[], pm = true, extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/security-review.mjs", "T1", ...args],
      { env: { ...env(), ...(pm ? { RINGMASTER_PM: "1" } : {}), ...extra }, encoding: "utf8", cwd: repo });
    const ledger = (line = "- D-T1sec · 2026-12-18 · T1's review: Codex is out — Reviewed with Claude Opus (the PM's words)") =>
      fs.writeFileSync(data("decided.md"), `# Decided\n\n## Landing\n${line}\n`);
    const bell = (text = "Review it with Claude Opus in a fresh session instead, this once", extra: Record<string, unknown> = {}) =>
      fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ v: 1, at: "2026-12-18T22:44:25Z", kind: "answer", id: "D-T1sec", text, designer: true, ...extra }) + "\n");
    const opus = ["--reviewer", "claude:opus", "--decide", "D-T1sec"];
    beforeEach(() => {
      // a Codex PM: the default reviewer is Codex, which the designer passed over for Claude Opus
      codexPm();
      fs.writeFileSync(data("taken.json"), JSON.stringify([{ id: "T1", agent: "claude" }]));
      fs.writeFileSync(fake, `#!/bin/sh\necho "$@" > "${dir}/claude-args"\ncat "${dir}/out.json"\n`, { mode: 0o755 });
      fs.writeFileSync(dir + "/codex", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    });

    it("refuses a non-PM, a missing --decide and a decide that isn't the designer's standing answer", () => {
      ledger(); bell();
      expect(named(opus, false).stderr).toContain("only the PM");
      // a member's session, RINGMASTER_PM or not
      expect(named(opus, true, { RINGMASTER_SLOT: "eng1" }).stderr).toContain("only the PM");
      expect(named(["--reviewer", "claude:opus"]).stderr).toContain("needs --decide");
      expect(named(["--reviewer", "agy", "--decide", "D-T1sec"]).stderr).toContain("--reviewer takes claude or codex");
      expect(named(["--reviewer", "claude:opus", "--decide", "D-nope"]).stderr).toContain("isn't an answered decide");
      // asked but not answered: on the queue, not in the ledger
      fs.writeFileSync(data("decisions.json"), JSON.stringify({ decide: [{ id: "D-T1q", title: "Which reviewer?" }] }));
      expect(named(["--reviewer", "claude:opus", "--decide", "D-T1q"]).stderr).toContain("isn't an answered decide");
      ledger("- D-T1sec · 2026-12-18 · T1's review — Claude Opus (superseded by D-T1later)");
      expect(named(opus).stderr).toContain("superseded by D-T1later");
      ledger("- D-T1sec · 2026-12-18 · T1's review — answer unknown");
      expect(named(opus).stderr).toContain("unknown");
      expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
    });

    it("refuses a ledger answer the designer never gave on the board", () => {
      ledger();
      expect(named(opus).stderr).toContain("no answer from the designer on the board");
      // a withdrawn answer (empty) is no answer
      bell(); bell("");
      expect(named(opus).stderr).toContain("no answer from the designer on the board");
      // under another id, or another kind of line, it isn't this decide's answer
      fs.rmSync(data("bell.jsonl"));
      bell(undefined, { id: "D-other" }); bell(undefined, { kind: "member" });
      expect(named(opus).stderr).toContain("no answer from the designer on the board");
      // a scripted POST's answer line: no designer stamp (only the page's key sets it)
      bell(undefined, { designer: undefined });
      expect(named(opus).stderr).toContain("no designer stamp");
      expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
    });

    it("refuses a decide about another card, and words naming another reviewer", () => {
      bell();
      ledger("- D-T9sec · 2026-12-18 · T9's review: Codex is out — Claude Opus");
      expect(named(["--reviewer", "claude:opus", "--decide", "D-T9sec"]).stderr).toContain("isn't about T1");
      // a plain Merge decide, not about the card by id or title
      ledger("- D-merge · 2026-12-18 · Land the queue — Merge");
      expect(named(["--reviewer", "claude", "--decide", "D-merge"]).stderr).toContain("isn't about T1");
      // T10 isn't T1
      ledger("- D-x · 2026-12-18 · T10 review — Claude");
      expect(named(["--reviewer", "claude", "--decide", "D-x"]).stderr).toContain("isn't about T1");
      ledger();
      expect(named(["--reviewer", "codex", "--decide", "D-T1sec"]).stderr).toContain("doesn't name codex");
      fs.rmSync(data("bell.jsonl")); bell("Use Codex once it's back");
      expect(named(opus).stderr).toContain("doesn't name claude");
      // an answer naming both reviewers is ambiguous, for either --reviewer
      for (const words of ["Use Claude instead of Codex", "Not Claude, Codex"]) {
        fs.rmSync(data("bell.jsonl")); bell(words);
        expect(named(opus).stderr).toContain("is ambiguous");
        expect(named(["--reviewer", "codex", "--decide", "D-T1sec"]).stderr).toContain("is ambiguous");
      }
      expect(fs.existsSync(data("security-reviews.jsonl"))).toBe(false);
      // the title names the card when the id doesn't
      ledger("- D-reviewer · 2026-12-18 · Who reviews T1? — Sonnet"); fs.rmSync(data("bell.jsonl"));
      fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ kind: "answer", id: "D-reviewer", text: "sonnet please", designer: true }) + "\n");
      expect(named(["--reviewer", "claude:sonnet", "--decide", "D-reviewer"]).status).toBe(0);
    });

    it("runs the named reviewer, records it truthfully and passes the merge check with a verdict while the decide stands", () => {
      ledger(); bell();
      approved();
      const r = named(opus);
      expect(r.status, r.stderr).toBe(0);
      expect(fs.readFileSync(dir + "/claude-args", "utf8")).toContain("/security-review --output-format json --model opus");
      expect(lines()[0]).toMatchObject({ author: "claude", provider: "claude", model: "opus", decide: "D-T1sec",
        designerAnswer: "Review it with Claude Opus in a fresh session instead, this once", defaultProvider: "codex" });
      const md = fs.readFileSync(data("tasks/reports/T1-security.md"), "utf8").split("\n")[0];
      expect(md).toBe('# T1 security review by claude (opus), named by the designer on D-T1sec ("Review it with Claude Opus in a fresh session instead, this once"); the default reviewer was codex, and claude also wrote the change');
      expect(check().stderr).toContain("reviewer's verdict");
      expect(verdict("clear").status).toBe(0);
      const ok = check();
      expect(ok.status, ok.stderr).toBe(0);
      // the decide superseded, or its board answer gone: the review no longer counts
      ledger("- D-T1sec · 2026-12-18 · T1's review — Claude Opus (superseded by D-T1later)");
      expect(check().stderr).toContain("named on D-T1sec, which no longer counts");
      ledger(); fs.rmSync(data("bell.jsonl"));
      expect(check().stderr).toContain("no answer from the designer on the board");
      bell();
      expect(check().status).toBe(0);
      // a non-default row with no decide is still refused
      fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...lines()[0], decide: undefined }));
      expect(check().stderr).toContain("missing codex security review");
    });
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
