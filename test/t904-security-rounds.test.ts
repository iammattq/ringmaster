// T904 (D-rev065): the safety review stops after three rounds that each found something new, and the designer chooses.
// A made-up repo, the real commands.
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
/** A member's environment: no RINGMASTER_PM. */
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...extra };
}
const cmd = (script: string, args: string[], extra = {}) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const rounds = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
const questions = () => json("decisions.json").decide;
/** 200 numbered lines, those in `changed` marked once for each time they are named. */
const lines = (...changed: number[]) => Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(changed.filter(n => n === i + 1).length)}`).join("\n") + "\n";
let work: number[];
/** A commit that changes the lines given in the card's file. */
function fix(...at: number[]) {
  work.push(...at);
  fs.writeFileSync(repo + "/core/permission.mjs", lines(...work));
  git("add", "."); git("commit", "-qm", `T1 fix ${at.join(" ")}`);
}
const finding = (n: number, at: string) => `# Finding ${n}\n\n**Location:** ${at}\n\n**Impact:** Bad.\n`;
/** The review as the member; the PM posts the rounds question it is refused with. */
const review = (id: string) => pmAsks(cmd("security-review", [id]), data("."), item => cmd("ask", [item], { RINGMASTER_PM: "1" }));
/** One run of the review as the member, its stand-in reviewer reporting a finding at each place. */
function round(...places: string[]) {
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: places.map((p, i) => finding(i + 1, p)).join("\n") || "No findings." }));
  fs.rmSync(dir + "/spawned", { force: true });
  return review("T1");
}
const ran = () => fs.existsSync(dir + "/spawned");
const at = (n: number) => `core/permission.mjs:${n}`;
/** Three rounds, each with a finding at a new place and a fix after it. */
function three() {
  for (const n of [20, 40, 60]) { const r = round(at(n)); expect(r.status, r.stderr).toBe(0); fix(n); }
}
const answer = (id: string, text: string) => put("decisions-answers.json", { ...(fs.existsSync(data("decisions-answers.json")) ? json("decisions-answers.json") : {}), [id]: text });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secrounds-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }]);
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/claude", `#!/bin/sh\ntouch "${dir}/spawned"\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", lines());
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fix(10, 20, 40, 60, 80); // the places the rounds below find something at: a last round outside the change asks nothing (T916)
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("three rounds with new findings", () => {
  it("refuses the fourth run, and the PM has one question to ask, however often it is tried", () => {
    three();
    expect(questions()).toEqual([]);
    for (const _ of [1, 2]) {
      const r = round(at(80));
      expect(r.status).toBe(1);
      expect(ran()).toBe(false);
      expect(r.stderr).toContain("D-T1rounds3");
      expect(r.stderr).toContain("Stop here");
    }
    expect(rounds()).toHaveLength(3);
    expect(questions()).toHaveLength(1);
    expect(questions()[0]).toMatchObject({ id: "D-T1rounds3", options: ["Merge with the gaps", "One more round", "Stop"], wake: true });
    expect(questions()[0].q).toContain("Finding 1 at core/permission.mjs:60");
    expect(questions()[0].q).toContain("1 commit made since");
    expect(questions()[0].link).toBe(`file://${data("tasks/reports/T1-security.md")}`);
  });

  it("asks though the finding names a file by a word the board refuses", () => {
    round(at(20)); fix(20); round(at(40)); fix(40); round("trust.mjs");
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    expect(questions()).toHaveLength(1);
  });

  it("says at the third that the next one waits for the designer", () => {
    round(at(20)); fix(20);
    expect(round(at(40)).stdout).not.toContain("the designer");
    fix(40);
    expect(round(at(60)).stdout).toContain("the next run waits for the designer");
  });

  it("counts a card's rounds whichever of its branch's cards they ran under", () => {
    git("branch", "-m", "t1-t2-cards");
    put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }, { id: "T2", tier: "H", agent: "codex" }]);
    three();
    expect(review("T2").status).toBe(1);
    expect(rounds()).toHaveLength(3);
    // a round with nothing new under the other card leaves the same question, and its answer, in force
    answer("D-T1rounds3", "One more round");
    round();
    for (const id of ["T2", "T1"]) expect(review(id).status).toBe(0);
    expect(questions()).toHaveLength(1);
  });

  it("a card that leaves a shared branch keeps the rounds it had there", () => {
    git("branch", "-m", "t1-t2-cards");
    put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }, { id: "T2", tier: "H", agent: "codex" }]);
    three();
    git("checkout", "-qb", "t2-alone");
    expect(review("T2").status).toBe(1);
    expect(questions()[0].id).toBe("D-T2rounds3");
  });

  it("refuses when the record of the rounds can't be read", () => {
    three();
    fs.appendFileSync(data("security-reviews.jsonl"), "{half a li\n");
    const r = round(at(80));
    expect(r.status).toBe(1);
    expect(ran()).toBe(false);
    expect(r.stderr).toContain("can't be counted");
  });
});

describe("a round with no new findings doesn't count", () => {
  it("one that finds nothing", () => {
    round(at(20)); fix(20);
    round(); fix(21);
    round(at(40)); fix(40);
    expect(round(at(60)).status).toBe(0);
    fix(60);
    expect(round(at(80)).status).toBe(1);
    expect(rounds().map(r => r.new)).toEqual([1, 0, 1, 1]);
  });

  it("one that repeats an earlier finding, though a fix above it moved its lines; one that reaches past them is new", () => {
    round("core/permission.mjs:99-101", at(20));
    // two lines more above them: the same code is now at 101-103
    fs.writeFileSync(repo + "/core/permission.mjs", "a\nb\n" + lines(...work));
    git("add", "."); git("commit", "-qm", "T1 two lines above");
    round("core/permission.mjs:101-103");
    round("core/permission.mjs:103-130");
    expect(rounds().map(r => [r.findings, r.new])).toEqual([[2, 2], [1, 0], [1, 1]]);
  });

  it("but a finding in the lines a fix changed, or at a place that can't be read, is new", () => {
    round(at(20)); fix(20);
    round(at(20)); fix(30);
    round("somewhere in the parser");
    expect(rounds().map(r => r.new)).toEqual([1, 1, 1]);
    expect(round(at(80)).status).toBe(1);
  });

  it("nor is one a repeat when its file can't be compared: a name without its folder, or a binary file that changed", () => {
    const bin = (n: number) => { fs.writeFileSync(repo + "/core/blob.mjs", `a\0${n}\nb\n`); git("add", "."); git("commit", "-qm", `T1 blob ${n}`); };
    bin(1);
    round("permission.mjs:20", "core/blob.mjs:1"); fix(20); bin(2);
    round("permission.mjs:20", "core/blob.mjs:1");
    round("core/blob.mjs:1");
    expect(rounds().map(r => r.new)).toEqual([2, 2, 0]);
  });

  it("counts a round recorded before this as new when it had findings", () => {
    fs.writeFileSync(data("security-reviews.jsonl"), [3, 0, 2, 1].map(findings => JSON.stringify({ id: "T1", head: "gone", costUsd: null, findings })).join("\n") + "\n");
    expect(round(at(20)).status).toBe(1);
    expect(questions()[0].id).toBe("D-T1rounds3");
  });
});

describe("the designer's answer", () => {
  beforeEach(() => { three(); round(at(80)); });

  it("One more round allows one more; the next needs another", () => {
    answer("D-T1rounds3", "One more round");
    expect(round(at(80)).status).toBe(0);
    fix(80);
    const r = round(at(100));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T1rounds4");
    expect(rounds()).toHaveLength(4);
    expect(questions().map((q: any) => q.id)).toEqual(["D-T1rounds3", "D-T1rounds4"]);
  });

  for (const said of ["One more round: then we stop", "One more round (said in chat)"])
    it(`"${said}" allows one more too`, () => {
      answer("D-T1rounds3", said);
      expect(round(at(80)).status).toBe(0);
    });

  it("still counts once the PM has filed it", () => {
    answer("D-T1rounds3", "One more round");
    const r = cmd("answer", ["D-T1rounds3"], { RINGMASTER_PM: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(questions()).toEqual([]);
    expect(round(at(80)).status).toBe(0);
    fix(80);
    expect(round(at(100)).stderr).toContain("D-T1rounds4");
    expect(questions()).toHaveLength(1);
  });

  for (const said of ["Stop", "Merge with the gaps", "One more round? No, stop", "One more round isn't worth it"]) {
    it(`"${said}" leaves the card to the PM: no run, no second question`, () => {
      answer("D-T1rounds3", said);
      for (const file of [false, true]) {
        if (file) cmd("answer", ["D-T1rounds3"], { RINGMASTER_PM: "1" });
        const r = round(at(80));
        expect(r.status).toBe(1);
        expect(ran()).toBe(false);
        expect(r.stderr).toContain(`"${said}"`);
        expect(questions()).toHaveLength(file ? 0 : 1);
      }
      expect(json("taken.json")).toHaveLength(1);
    });
  }
});

it("the members' guide says what to do at the cap, the PM's what each answer means", () => {
  const read = (f: string) => fs.readFileSync(path.resolve(CORE, "../playbook", f), "utf8");
  expect(/three rounds with new findings.*report\.sh blocked.*rounds/.test(read("MEMBER.md"))).toBe(true);
  expect(/D-<ID>rounds<n>.*Merge with the gaps.*One more round.*Stop/s.test(read("pm/review.md"))).toBe(true);
});
