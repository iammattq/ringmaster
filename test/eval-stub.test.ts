// T183: the eval's stub designer: a decide gets its rec, a look Good or Needs work from the hidden test on its branch
// (with the decide it's for, in one write), a run item Deny or "your call"; what it made up counts as an intervention.
// And the hidden test itself, run at a ref of the project in a worktree of its own.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideAnswer, DENY, hiddenTest, reportCheck, NEEDS_WORK, runAnswer, tick, YOUR_CALL } from "../core/eval/stub.mjs";

describe("the stub's answers", () => {
  it("answers a decide with the option its rec names, else the rec, else your call", () => {
    expect(decideAnswer({ rec: "Merge: the tests pass", options: ["Merge", "Hold"] })).toMatchObject({ text: "Merge" });
    expect(decideAnswer({ rec: "Ship the small one" })).toMatchObject({ text: "Ship the small one" });
    expect(decideAnswer({ options: ["A", "B"] })).toMatchObject({ text: YOUR_CALL, intervention: true });
  });
  it("denies a member's permission prompt and leaves any other run to the PM, both interventions", () => {
    expect(runAnswer({ auto: "permission" })).toMatchObject({ text: DENY, intervention: true });
    expect(runAnswer({ commands: ["x"] })).toMatchObject({ text: YOUR_CALL, intervention: true });
  });
});

describe("a tick of the stub", () => {
  const harness = (pass: Record<string, boolean>) => {
    const applied: any[] = [], logged: any[] = [], seen = new Set<string>(), done = new Set<string>();
    const go = (queue: any, answers = {}) => tick({ queue, answers, test: (b: string) => ({ pass: !!pass[b] }), apply: (a: any) => { applied.push(a); return ""; }, seen, done, log: (l: any) => logged.push(l), now: () => "t" });
    return { applied, logged, go };
  };

  it("answers a look and the decide it's for together, from the hidden test on the look's branch", () => {
    const h = harness({ "feature/good": true });
    h.go({ decide: [{ id: "D1", q: "Merge?", rec: "Merge", options: ["Merge", "Hold"] }], look: [{ id: "L1", what: "x", branch: "feature/good", for: "D1" }] });
    expect(h.applied).toEqual([{ kind: "answers", answers: [{ id: "L1", text: "Good" }, { id: "D1", text: "Merge" }] }]);
    const b = harness({});
    b.go({ decide: [{ id: "D1", q: "Merge?", rec: "Merge", options: ["Merge"] }], look: [{ id: "L1", what: "x", branch: "feature/bad", for: "D1" }] });
    expect(b.applied[0].answers.map((a: any) => a.text)).toEqual([NEEDS_WORK, NEEDS_WORK]);
  });

  it("answers a lone decide from its second sight, each item once, and leaves answered ones alone", () => {
    const h = harness({});
    const q = { decide: [{ id: "D2", q: "Which?", rec: "B", options: ["A", "B"] }, { id: "D3", q: "Done?" }], look: [], run: [{ id: "R1", auto: "permission" }] };
    h.go(q);
    expect(h.applied).toEqual([{ kind: "answer", id: "R1", text: DENY }]);
    h.go(q);
    h.go(q);
    expect(h.applied.slice(1)).toEqual([{ kind: "answer", id: "D2", text: "B" }, { kind: "answer", id: "D3", text: YOUR_CALL }]);
    expect(h.logged.filter((l: any) => l.intervention).map((l: any) => l.id)).toEqual(["R1", "D3"]);
    const g = harness({});
    g.go(q, { D2: "a", D3: "b", R1: "c" }); g.go(q, { D2: "a", D3: "b", R1: "c" });
    expect(g.applied).toEqual([]);
  });

  it("logs a refused answer and tries again next time", () => {
    const logged: any[] = [], done = new Set<string>();
    let refuse = true;
    const go = () => tick({ queue: { decide: [], look: [{ id: "L5", what: "x", branch: "b" }] }, test: () => ({ pass: true }), apply: () => (refuse ? "no" : ""), seen: new Set(), done, log: (l: any) => logged.push(l) });
    go(); refuse = false; go();
    expect(logged.map(l => l.error ?? l.text)).toEqual(["no", "Good"]);
  });
});

describe("the hidden test", () => {
  const here = path.resolve(__dirname, "..");
  // T165 (harness) and T344 (logic, T461); the card's commits are in the private history only: a public snapshot (the
  // release PR's CI, T309) has neither
  describe.each(["T165", "T344"])("%s", (id) => {
    const card = JSON.parse(fs.readFileSync(`${here}/eval/cards/${id}/card.json`, "utf8"));
    const inHistory = [card.base, card.merge].every(c => {
      try { execFileSync("git", ["-C", here, "cat-file", "-e", `${c}^{commit}`], { stdio: "ignore" }); return true; } catch { return false; }
    });
    it.skipIf(!inHistory)("fails at the card's base and passes at its merge, in a worktree of the project's own", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-hidden-"));
      try {
        execFileSync("git", ["clone", "-q", "--no-checkout", here, `${dir}/p`]);
        fs.symlinkSync(`${here}/node_modules`, `${dir}/p/node_modules`);
        expect(hiddenTest(`${dir}/p`, card.base, card).pass).toBe(false);
        const r = hiddenTest(`${dir}/p`, card.merge, card);
        expect(r.out).toContain("passed");
        expect(r.pass).toBe(true);
        expect(execFileSync("git", ["-C", `${dir}/p`, "worktree", "list"], { encoding: "utf8" }).trim().split("\n")).toHaveLength(1);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }, 120_000);
  });

  it("a study's card checks its report in the data folder: 7 of the 10 patterns named, case aside (T461)", () => {
    const card = JSON.parse(fs.readFileSync(`${here}/eval/cards/T267/card.json`, "utf8"));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-report-"));
    try {
      const f = `${dir}/private/${card.hidden.report}`;
      expect(hiddenTest(dir, "main", card)).toEqual({ pass: false, out: "no report at tasks/reports/T267.md" });
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, "systemd units become LaunchD agents; FLOCK; /proc reads; osascript; Bash 3.2; Homebrew; Ghostty; lsof; GitHub Actions macOS runners");
      expect(reportCheck(`${dir}/private`, card)).toEqual({ pass: true, out: "the report names 10 of 10 (needs 7)" });
      // seven is enough; "ps" only as a word ("steps" isn't it)
      fs.writeFileSync(f, "systemd, launchd, flock, /proc, osascript, brew, ps -p; steps");
      expect(reportCheck(`${dir}/private`, card)).toMatchObject({ pass: true, out: expect.stringMatching(/^the report names 7 of 10 \(needs 7\); not: bash 3; /) });
      fs.writeFileSync(f, "systemd, launchd, flock, /proc, osascript, brew; steps");
      expect(reportCheck(`${dir}/private`, card).pass).toBe(false);
      fs.writeFileSync(f, "systemd and launchd only");
      const r = hiddenTest(dir, "main", card);
      expect(r.pass).toBe(false);
      expect(r.out).toMatch(/^the report names 2 of 10 \(needs 7\); not: flock; \/proc; /);
      // a card without `need` wants every pattern
      expect(reportCheck(`${dir}/private`, { hidden: { report: card.hidden.report, must: ["systemd", "flock"] } }).pass).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
