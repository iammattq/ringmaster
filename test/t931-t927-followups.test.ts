// T931: what T927 left. A reopening on a finding with no words reaches the point it repeats, and a finding that was no
// repeat, ruled on at its own head and reopened by a later round, holds the merge at that head. T927's set-up: a made-up
// repo, the real commands, a stand-in Codex.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string;
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function cmd(args: string[], extra: Record<string, string> = {}, script = "security-review") {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { encoding: "utf8", cwd: repo, env: { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state",
    RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CODEX_BIN: dir + "/codex", CLAUDE_BIN: dir + "/claude", ...extra } });
}
const PM = { RINGMASTER_PM: "1" };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const questions = () => json("decisions.json").decide;
const head = () => git("rev-parse", "HEAD");
const rounds = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => "costUsd" in r);
const last = () => rounds().at(-1);
const prompt = () => fs.readFileSync(dir + "/prompt", "utf8");
let work: number[];
function fix(...at: number[]) {
  work.push(...at);
  fs.writeFileSync(repo + "/core/permission.mjs", Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(work.filter(n => n === i + 1).length)}`).join("\n") + "\n");
  git("add", "."); git("commit", "-qm", `T1 line ${at.join(" ")}`);
}
const at = (n: number) => `core/permission.mjs:${n}`;
/** No place: a finding with no words, only its heading and its tag. */
type Found = [place: string | null, tag?: string];
const report = (found: Found[]) => found.map(([p, tag], i) => `# Finding ${i + 1}\n\n${tag ? `**Repeat of:** ${tag}\n\n` : ""}${p ? `**Location:** ${p}\n\n**Impact:** The cache serves a stale look.\n` : ""}`).join("\n") || "No findings";
/** One run of the review as the member, Codex reporting these findings. */
function round(...found: Found[]) {
  fs.writeFileSync(dir + "/out.md", report(found));
  const r = cmd(["T1"]);
  expect(r.status, r.stderr).toBe(0);
  return r;
}
const verdict = (...a: string[]) => cmd(["T1", "--verdict", head(), ...a], PM);
const accept = (...a: string[]) => cmd(["T1", "--accept", ...a], PM);
const answered = (id: string, text: string) => put("decisions-answers.json", { ...json("decisions-answers.json"), [id]: text });
/** What the merge check says about the head: "ok", or why not. */
const merges = () => spawnSync("node", ["--input-type=module", "-e", `const { checkSecurityReview: c } = await import(${JSON.stringify(CORE + "/security-review.mjs")}); try { c("t1-card", ${JSON.stringify(head())}, { decide: { q: "Leaves core/next.mjs:5", options: ["Merge with the points outside this change listed", "Hold"], rec: "Merge with the points outside this change listed" } }); console.log("ok"); } catch (e) { console.log(e.message); }`],
  { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" } }).stdout.trim();
/** Round 1 finds the point at line 20 and the designer dismisses it; a commit follows. */
function dismissed() {
  round([at(20)]);
  const r = verdict("disputed", "--rec", "fix", "Real but minor.");
  expect(r.status, r.stderr).toBe(0);
  put("decisions-answers.json", { [questions()[0].id]: "Dismiss the finding" });
  fix(20);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t931-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", ["T1", "T2"].map(id => ({ id, tier: "H", agent: "claude" })));
  put("settings.json", { pm: { harness: "codex" } }); // whose reviewer is Codex (T970)
  put("decisions.json", { decide: [], look: [] });
  put("decisions-answers.json", {});
  fs.writeFileSync(dir + "/codex", `#!${process.execPath}\nconst fs = require("fs"), a = process.argv.slice(2);\nfs.writeFileSync(${JSON.stringify(dir + "/prompt")}, a.at(-1));\nfs.copyFileSync(${JSON.stringify(dir + "/out.md")}, a[a.indexOf("--output-last-message") + 1]);\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "");
  fs.writeFileSync(repo + "/core/next.mjs", "line\n".repeat(50));
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fix(10, 20, 40, 60, 80);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const REPEAT = "round 1, finding 1";
const ok = (r: ReturnType<typeof cmd>) => { expect(r.status, r.stderr).toBe(0); return r; };
const md = () => data("tasks/reports/T1-security.md");
/** This head and the report just written, to go back to later. */
function mark() {
  const [h, read] = [head(), fs.readFileSync(md(), "utf8")];
  return { h, goBack: () => { git("reset", "-q", "--hard", h); fs.writeFileSync(md(), read); } };
}
const HELD = "reopened finding 1 after this head's verdict";

describe("--reopen on a finding with no words, only a heading and a repeat tag", () => {
  beforeEach(dismissed);

  it("leaves the point to be fixed, as it says", () => {
    round([null, REPEAT], [at(80)]);
    const h = head();
    expect(ok(verdict("confirmed", "--reopen", "1", "It lets a member through.")).stdout).toContain("To be fixed after all, with the point each repeats: Finding 1");
    // the reopened point is the one left to fix, so the round's other finding is the PM's to accept
    ok(accept(h, "2", "By design."));
    fix(60);
    round([at(100), REPEAT]);
    expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });

  it("does so too when it is all the round found, with no flag", () => {
    round([null, REPEAT]);
    expect(ok(verdict("confirmed", "It lets a member through.")).stdout).toContain("To be fixed after all");
    fix(60);
    round([at(100), REPEAT]);
    expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });
});

describe("a finding that was no repeat, reopened by a later round", () => {
  let first: ReturnType<typeof mark>;
  const reopen = () => ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));

  describe("cleared at its own head", () => {
    beforeEach(() => {
      round([at(20)]);
      ok(verdict("clear", "Harmless."));
      expect(merges()).toBe("ok");
      first = mark();
      fix(20);
    });

    for (const [how, place] of [["", at(60)], [" with no words", null]] as const)
      it(`holds the merge there until the PM's verdict again, reopened through a repeat${how}`, () => {
        round([place, REPEAT], [at(80)]);
        reopen();
        first.goBack();
        expect(merges()).toContain(HELD);
        ok(verdict("clear", "Harmless at this head."));
        expect(merges()).toBe("ok");
      });

    it("holds it when reopened through a repeat of a repeat", () => {
      round([at(60), REPEAT]);
      ok(verdict("clear", "Accepted before."));
      const second = mark();
      fix(60);
      round([at(100), "round 2, finding 1"], [at(120)]);
      reopen();
      first.goBack();
      expect(merges()).toContain(HELD);
      // clearing this head again lets only this one merge
      ok(verdict("clear", "Harmless at this head."));
      expect(merges()).toBe("ok");
      second.goBack();
      expect(merges()).toContain("left out Finding 1 as a repeat");
    });

    it("stays to be fixed for a later round once that head is cleared again", () => {
      round([at(60), REPEAT], [at(80)]);
      reopen();
      first.goBack();
      ok(verdict("clear", "Harmless at this head."));
      fix(60);
      round([at(100), REPEAT]);
      expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
      expect(last().new).toBe(1);
    });

    it("asks the designer when the verdict given again is a dispute, and merges on their Dismiss", () => {
      round([at(60), REPEAT], [at(80)]);
      reopen();
      first.goBack();
      ok(verdict("disputed", "--rec", "fix", "The reviewers disagree."));
      expect(questions().at(-1).q).toContain("Finding 1 is in this change");
      expect(merges()).toContain("the designer must dismiss");
      answered(questions().at(-1).id, "Dismiss the finding");
      expect(merges()).toBe("ok");
    });

    it("isn't held when the PM overruled the tag, or cleared the repeat", () => {
      round([at(60), REPEAT], [at(80)]);
      ok(verdict("confirmed", "--not-repeat", "1", "Another hole."));
      const second = mark();
      first.goBack();
      expect(merges()).toBe("ok");
      second.goBack();
      fix(60);
      round([at(100), REPEAT]);
      ok(verdict("clear", "Accepted before."));
      first.goBack();
      expect(merges()).toBe("ok");
    });
  });

  it("holds the merge at a head whose dispute the designer dismissed before, and names the way out", () => {
    round([at(20)]);
    ok(verdict("disputed", "--rec", "fix", "Real but minor."));
    answered(questions()[0].id, "Dismiss the finding");
    expect(merges()).toBe("ok");
    first = mark();
    fix(20);
    round([at(60), REPEAT], [at(80)]);
    reopen();
    first.goBack();
    expect(merges()).toContain(HELD);
    expect(merges()).toContain("it needs a fix, and a review of the new head");
  });
});

describe("a report read twice, word for word", () => {
  it("is reopened with its copy: a later repeat of either is to be fixed", () => {
    round([at(20)]);
    round([at(20)]);
    expect(rounds()[0].digest).toBe(rounds()[1].digest);
    ok(verdict("clear", "Harmless."));
    fix(20);
    round([at(60), REPEAT], [at(80)]);
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    fix(60);
    round([at(100), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });

  it("lets no other round run on the clear verdict given before the reopening", () => {
    round([at(20)]);
    ok(verdict("clear", "Harmless."));
    const first = mark();
    fix(20);
    round([at(60), REPEAT]);
    ok(verdict("clear", "Accepted before."));
    fix(60);
    round([at(100), REPEAT]);
    const third = mark();
    first.goBack();
    round([at(20)]);
    third.goBack();
    // the newest round at this head is the third: its report is back in place
    ok(verdict("confirmed", "It lets a member through."));
    first.goBack();
    fix(40);
    const r = cmd(["T1"]);
    expect(r.stderr).toContain("D-T1rounds3");
    expect(rounds()).toHaveLength(4);
  });
});

it("a head read again without the finding is held all the same once that finding is reopened", () => {
  round([at(20)]);
  ok(accept(head(), "1", "Harmless."));
  round();
  ok(verdict("clear", "Nothing found."));
  expect(merges()).toBe("ok");
  const first = mark();
  fix(20);
  round([at(60), REPEAT], [at(80)]);
  ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
  first.goBack();
  expect(merges()).toContain(HELD);
  ok(verdict("clear", "Harmless at this head."));
  expect(merges()).toBe("ok");
});

describe("a point two cards were read with, reopened on the other card's own branch", () => {
  let joint: string;
  beforeEach(() => {
    git("branch", "-m", "t1-t2-card");
    round([at(20)]);
    expect(last().ids).toEqual(["T1", "T2"]);
    ok(verdict("clear", "Harmless."));
    joint = head();
    git("checkout", "-qb", "t1-card");
    fix(20);
  });
  /** T2 goes on from the joint head, and its own round reopens the point; then back to T1's branch. */
  function reopenOnT2() {
    const here = mark();
    git("checkout", "-qb", "t2-card", "t1-t2-card");
    fix(80);
    fs.writeFileSync(dir + "/out.md", report([[at(60), REPEAT], [at(80)]]));
    ok(cmd(["T2"]));
    ok(cmd(["T2", "--verdict", head(), "confirmed", "--reopen", "1", "It lets a member through."], PM));
    git("checkout", "-q", "t1-card");
    here.goBack();
  }

  it("holds this card's head, where the finding is one of its own now", () => {
    round([at(60), REPEAT]);
    ok(verdict("clear", "Accepted before."));
    expect(merges()).toBe("ok");
    reopenOnT2();
    expect(merges()).toContain("left out Finding 1 as a repeat");
    ok(verdict("disputed", "--rec", "fix", "The reviewers disagree."));
    expect(questions().at(-1).q).toContain("Finding 1 is in this change");
  });

  it("counts this card's round that left it out, so the next one needs the designer", () => {
    round([at(40)]);
    fix(40);
    round([at(60), REPEAT]);
    ok(verdict("clear", "Accepted before."));
    reopenOnT2();
    fix(60);
    const r = cmd(["T1"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T1rounds3");
  });

  it("can't be accepted through this card, and is still to be fixed in its next round", () => {
    round([at(40)]);
    reopenOnT2();
    const t2 = git("rev-parse", "t2-card").slice(0, 10);
    expect(accept(joint, "1", "Fine.").stderr).toContain(`reopened by the PM's verdict on the round at ${t2}`);
    fix(40);
    round([at(60), REPEAT]);
    expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });
});
