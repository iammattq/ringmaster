// T927: what T920's last safety round left. A ruling taken back, or a point reopened later, reaches the verdicts that went
// by it: at the merge of an older head, before another round, and in --accept. T920's set-up: a made-up repo, the real
// commands, a stand-in Codex.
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
type Found = [place: string, tag?: string];
const report = (found: Found[]) => found.map(([p, tag], i) => `# Finding ${i + 1}\n\n${tag ? `**Repeat of:** ${tag}\n\n` : ""}**Location:** ${p}\n\n**Impact:** The cache serves a stale look.\n`).join("\n") || "No findings";
/** One run of the review as the member, Codex reporting these findings. */
function round(...found: Found[]) {
  fs.writeFileSync(dir + "/out.md", report(found));
  const r = cmd(["T1"]);
  expect(r.status, r.stderr).toBe(0);
  return r;
}
/** A run at the round limit; the PM posts the rounds question it is refused with. */
const refused = () => pmAsks(cmd(["T1"]), data("."), item => cmd([item], PM, "ask"));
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t927-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "claude" }]);
  put("settings.json", { pm: { harness: "codex" } }); // whose reviewer is Codex (T970)
  put("decisions.json", { decide: [], look: [] });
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

describe("a point reopened in a later round", () => {
  let older: string, read: string;
  const md = () => data("tasks/reports/T1-security.md");
  /** Round 2 repeats the dismissed point and is cleared, so its head can merge. */
  beforeEach(() => {
    dismissed();
    round([at(60), REPEAT]);
    ok(verdict("clear", "Dismissed before."));
    expect(merges()).toBe("ok");
    [older, read] = [head(), fs.readFileSync(md(), "utf8")];
    fix(60);
  });
  /** The branch goes back to round 2's head, with the report that round wrote. */
  const goBack = () => { git("reset", "-q", "--hard", older); fs.writeFileSync(md(), read); };

  for (const tag of [REPEAT, "round 2, finding 1"])
    it(`holds the merge at the older head whose clear verdict left it out (reopened as "${tag}")`, () => {
      round([at(100), tag], [at(120)]);
      ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
      goBack();
      expect(merges()).toContain("left out Finding 1 as a repeat");
      // the way out at that head: the PM reads it again
      ok(verdict("clear", "Harmless at this head."));
      expect(merges()).toBe("ok");
    });

  it("is asked about when the older head gets its verdict again as a dispute", () => {
    round([at(100), REPEAT], [at(120)]);
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    goBack();
    ok(verdict("disputed", "--rec", "fix", "The reviewers disagree."));
    expect(questions().at(-1).q).toContain("Finding 1 is in this change");
  });

  it("stays reopened when the round it was reopened through is cleared again: another repeat of it is still held", () => {
    round([at(100), REPEAT]);
    ok(verdict("clear", "Dismissed before."));
    const [other, otherRead] = [head(), fs.readFileSync(md(), "utf8")];
    fix(100);
    round([at(120), "round 2, finding 1"], [at(140)]);
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    goBack();
    ok(verdict("clear", "Harmless at this head."));
    git("reset", "-q", "--hard", other); fs.writeFileSync(md(), otherRead);
    expect(merges()).toContain("left out Finding 1 as a repeat");
  });

  it("clearing the older head again lets that head merge, but settles nothing for a later round that names its finding", () => {
    round([at(100), REPEAT], [at(120)]);
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    goBack();
    ok(verdict("clear", "Harmless at this head."));
    ok(verdict("clear", "Harmless at this head, said twice."));
    expect(merges()).toBe("ok");
    expect(accept(older, "1", "Fine.").stderr).toContain("goes by the ruling of round 1's finding 1");
    fix(60);
    expect(refused().stderr).toContain("D-T1rounds3");
    answered("D-T1rounds3", "One more round");
    round([at(140), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });

  it("isn't one when the PM overruled the tag: the older head still merges", () => {
    round([at(100), REPEAT], [at(120)]);
    ok(verdict("confirmed", "--not-repeat", "1", "Another hole."));
    goBack();
    expect(merges()).toBe("ok");
  });
});

it("a finding stays tied to the reopened point though that point was dismissed only after the round was read", () => {
  round([at(20)]);
  ok(verdict("disputed", "--rec", "fix", "Real but minor."));
  fix(20);
  round([at(60), REPEAT]);
  expect(last().places[0]).not.toHaveProperty("repeat");
  put("decisions-answers.json", { [questions()[0].id]: "Dismiss the finding" });
  ok(verdict("clear", "Dismissed now."));
  const [older, read] = [head(), fs.readFileSync(data("tasks/reports/T1-security.md"), "utf8")];
  fix(60);
  round([at(100), REPEAT], [at(120)]);
  ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
  git("reset", "-q", "--hard", older); fs.writeFileSync(data("tasks/reports/T1-security.md"), read);
  ok(verdict("clear", "Harmless at this head."));
  expect(merges()).toBe("ok");
  expect(accept(older, "1", "Fine.").stderr).toContain("goes by the ruling of round 1's finding 1");
});

describe("a clear verdict whose repeat's ruling was taken back", () => {
  /** Three rounds, the last a repeat the PM cleared; then the designer wants the point fixed, so all three count. */
  beforeEach(() => {
    dismissed();
    round([at(40)]); fix(40);
    round([at(60), REPEAT]);
    ok(verdict("clear", "Dismissed before."));
    answered(questions()[0].id, "Require a fix");
  });

  it("lets no other round run without the designer", () => {
    fix(60);
    const r = refused();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T1rounds3");
    expect(rounds()).toHaveLength(3);
    expect(questions().at(-1).q).toContain(`The last one: Finding 1 at ${at(60)}`);
  });

  it("holds no round back once the designer dismisses the point again", () => {
    expect(refused().stderr).toContain("D-T1rounds3");
    answered(questions()[0].id, "Dismiss the finding");
    fix(60);
    round();
    expect(rounds()).toHaveLength(4);
  });

  it("goes on with that round once the PM gives the verdict again", () => {
    expect(refused().stderr).toContain("D-T1rounds3");
    ok(verdict("clear", "Harmless here."));
    expect(ok(cmd(["T1"])).stdout).toContain("the PM's verdict on the last round");
    expect(rounds()).toHaveLength(3);
  });
});

describe("--accept on a reopened point", () => {
  it("refuses the finding the round's own verdict reopened, so a later repeat of it still counts", () => {
    dismissed();
    round([at(60), REPEAT], [at(80)]);
    const h = head();
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    const r = accept(h, "1", "Fine.");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("reopened by the PM's verdict on round 2");
    fix(60);
    round([at(100), "round 2, finding 1"]);
    expect(last().new).toBe(1);
    // the verdict's other finding is still the PM's to accept
    ok(accept(h, "2", "By design."));
  });

  it("refuses the earlier point a later verdict reopened", () => {
    round([at(20)]);
    const h = head();
    ok(verdict("clear", "Fine as it is."));
    fix(20);
    round([at(60), REPEAT], [at(80)]);
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    const r = accept(h, "1", "Fine.");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("reopened by the PM's verdict on round 2");
  });

  it("an accept given before the verdict that reopens the finding no longer stands", () => {
    round([at(20)]);
    ok(verdict("disputed", "--rec", "fix", "Real but minor."));
    fix(20);
    round([at(60), REPEAT], [at(80)]); // the question is open, so the tag isn't taken yet
    ok(accept(head(), "1", "Fine."));
    put("decisions-answers.json", { [questions()[0].id]: "Dismiss the finding" });
    ok(verdict("confirmed", "--reopen", "1", "It lets a member through."));
    // it still is the one to fix, so the round's other finding is the PM's to accept
    ok(accept(head(), "2", "By design."));
    fix(60);
    round([at(100), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(prompt()).toContain("- round 2, finding 2 (accepted)");
    expect(last().new).toBe(1);
  });
});
