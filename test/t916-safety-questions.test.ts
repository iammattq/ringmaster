// T916 (D-rev067): the safety review's questions come only when they're needed. A made-up repo, the real commands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pmAsks } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string;
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function env(pm: boolean) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}) };
}
const cmd = (script: string, args: string[], pm = true) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(pm), encoding: "utf8", cwd: repo });
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const questions = () => json("decisions.json").decide;
const head = () => git("rev-parse", "HEAD");
const reads = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").trim().split("\n").length;
let work: number[];
/** Changes the lines given of the card's file, again if they were already, and commits it. */
function fix(...at: number[]) {
  work.push(...at);
  fs.writeFileSync(repo + "/core/permission.mjs", Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(work.filter(n => n === i + 1).length)}`).join("\n") + "\n");
  git("add", "."); git("commit", "-qm", `T1 line ${at.join(" ")}`);
}
/** One run of the review as the member, its stand-in reviewer reporting a finding at each place. */
function round(...places: string[]) {
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: places.map((p, i) => `# Finding ${i + 1}\n\n**Location:** ${p}\n\n**Impact:** Bad.\n`).join("\n") || "No findings." }));
  return pmAsks(cmd("security-review", ["T1"], false), data("."), item => cmd("ask", [item]));
}
const at = (n: number) => `core/permission.mjs:${n}`;
const verdict = (...a: string[]) => cmd("security-review", ["T1", "--verdict", head(), ...a]);
/** Three rounds with something new; the last one's findings are at `last`. */
function three(...last: string[]) {
  for (const n of [20, 40]) { round(at(n)); fix(n); }
  const r = round(...last);
  expect(r.status, r.stderr).toBe(0);
  expect(reads()).toBe(3);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t916-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }]);
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/claude", `#!/bin/sh\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "");
  fs.writeFileSync(repo + "/core/next.mjs", "line\n".repeat(50));
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  fix(1);
  git("checkout", "-qb", "t1-card");
  fix(10, 60, 80);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the rounds question", () => {
  it("isn't asked when the PM's verdict on the last round is clear: the new head is read, and says why", () => {
    three(at(60));
    const last = head();
    expect(verdict("clear", "Checked.").status).toBe(0);
    fix(60);
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`the PM's verdict on the last round, at ${last.slice(0, 10)}, is clear`);
    expect(questions()).toEqual([]);
    expect(reads()).toBe(4);
    // that round has no verdict yet and found something in the change: the cap asks as before
    fix(80);
    expect(round(at(100)).stderr).toContain("D-T1rounds4");
    expect(reads()).toBe(4);
  });

  it("isn't asked when every finding of the last round is outside the change", () => {
    three("core/next.mjs:5", "core/next.mjs:20-22");
    fix(60);
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("is outside this change (core/next.mjs:5; core/next.mjs:20-22)");
    expect(questions()).toEqual([]);
  });

  it("is asked when one finding of several is in the change", () => {
    three("core/next.mjs:5", at(10));
    fix(60);
    expect(round(at(80)).status).toBe(1);
    expect(questions()).toHaveLength(1);
  });

  it("is asked when the clear verdict was on an earlier read of that head", () => {
    three("core/next.mjs:5");
    verdict("clear", "Checked.");
    const file = data("security-reviews.jsonl"), rows = fs.readFileSync(file, "utf8").trim().split("\n");
    fs.writeFileSync(file, [...rows.slice(0, 2), JSON.stringify({ ...JSON.parse(rows[2]), digest: "another" })].join("\n") + "\n");
    fix(60);
    expect(round(at(80)).status).toBe(1);
    expect(questions()).toHaveLength(1);
  });

  for (const [how, spoil] of [["gone", (f: string) => fs.rmSync(f)], ["changed", (f: string) => fs.appendFileSync(f, "more\n")]] as const)
    it(`is asked when the cleared round's report is ${how}`, () => {
      three("core/next.mjs:5");
      expect(verdict("clear", "Checked.").status).toBe(0);
      spoil(data("tasks/reports/T1-security.md"));
      fix(60);
      expect(round(at(80)).status).toBe(1);
      expect(questions()).toHaveLength(1);
    });

  it("at the same head nothing is read again: the card goes on with that round", () => {
    three("core/next.mjs:5");
    const before = round(at(80));
    expect(before.status, before.stderr).toBe(0);
    expect(before.stdout).toContain("the PM records its verdict on that round");
    verdict("clear", "Checked.");
    const after = round(at(80));
    expect(after.status, after.stderr).toBe(0);
    expect(after.stdout).toContain("Next: report done.");
    expect(reads()).toBe(3);
    expect(questions()).toEqual([]);
  });

  it("already on the board when the PM clears the round, it no longer holds the card and is named to take off", () => {
    three(at(60));
    expect(round(at(80)).status).toBe(1);
    expect(verdict("clear", "Checked.").status).toBe(0);
    fix(60);
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("ringmaster withdraw D-T1rounds3");
  });

  it("answered Stop, it stands whatever the verdict", () => {
    three(at(60));
    round(at(80));
    put("decisions-answers.json", { "D-T1rounds3": "Stop" });
    verdict("clear", "Checked.");
    fix(60);
    expect(round(at(80)).stderr).toContain('the designer answered "Stop"');
    expect(reads()).toBe(3);
  });
});

describe("ringmaster answer on a rounds question", () => {
  beforeEach(() => put("decisions.json", { decide: [{ id: "D-T1rounds3", title: "What next? (T1)", q: "Which?", options: ["One more round", "Stop"] }], look: [] }));

  it("refuses until the designer has answered it, with or without the PM's own words", () => {
    for (const words of [[], ["One more round"]]) {
      const r = cmd("answer", ["D-T1rounds3", ...words]);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("only the designer answers");
      expect(questions()).toHaveLength(1);
    }
    expect(fs.existsSync(data("decided.md"))).toBe(false);
  });

  it("files the designer's own answer", () => {
    put("decisions-answers.json", { "D-T1rounds3": "One more round" });
    const r = cmd("answer", ["D-T1rounds3"]);
    expect(r.status, r.stderr).toBe(0);
    expect(questions()).toEqual([]);
  });
});

describe("--verdict confirmed on a point called minor", () => {
  beforeEach(() => { round(at(10)); });

  for (const why of ["Real but minor.", "A small gap.", "Harmless in practice.", "Real code with no harm."])
    it(`refuses "${why}", and takes it with --confirm-minor`, () => {
      const r = verdict("confirmed", why);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("disputed --rec dismiss");
      // nothing recorded: the same head still takes the verdict it should have had
      const again = verdict("confirmed", "--confirm-minor", why);
      expect(again.status, again.stderr).toBe(0);
      expect(verdict("clear", "Checked.").stderr).toContain("already has a confirmed finding");
    });

  it("leaves disputed open, and an earlier clear no longer in force", () => {
    verdict("clear", "Checked.");
    expect(verdict("confirmed", "Real but minor.").status).toBe(1);
    expect(cmd("reviewed", ["t1-card", head()]).stdout).toContain("--verdict");
    const r = verdict("disputed", "--rec", "dismiss", "Real but minor.");
    expect(r.status, r.stderr).toBe(0);
  });

  it("takes any other reason as before, and the flag only with confirmed", () => {
    expect(verdict("clear", "--confirm-minor", "Checked.").stderr).toContain("only with confirmed");
    expect(verdict("confirmed", "A member can write the ledger.").status).toBe(0);
  });
});

describe("ringmaster reviewed", () => {
  it("names the card's open safety dispute before its next step, until it is answered", () => {
    round(at(10));
    expect(verdict("disputed", "--rec", "fix", "The reviewers disagree.").status).toBe(0);
    const id = questions()[0].id;
    put("decisions.json", { decide: [...questions(), { ...questions()[0], id: "D-T12securityabc" }], look: [] });
    const said = () => cmd("reviewed", ["t1-card", head()]).stdout;
    expect(said()).toContain(`first the designer answers ${id}, the safety dispute`);
    put("decisions-answers.json", { [id]: "Dismiss the finding" });
    expect(said()).toContain("reviewed: t1-card");
    expect(said()).not.toContain("first the designer");
  });
});
