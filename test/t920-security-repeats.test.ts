// T920 (D-T912security2, D-T920scope): a safety point already dismissed or accepted doesn't come back as new when Codex
// tags it. A made-up repo, the real commands, a stand-in Codex.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codexPrompt, countFindings, findingsIn } from "../core/security-review.mjs";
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t920-"));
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

describe("the prompt", () => {
  it("is as it was in the first round, and then lists each earlier point with its words, places and ruling", () => {
    round([at(20)], [at(40)]);
    expect(prompt()).toBe(codexPrompt());
    expect(accept(head(), "2", "By design.").status).toBe(0);
    fix(20);
    round();
    expect(prompt().startsWith(codexPrompt())).toBe(true);
    expect(prompt()).toContain(`- round 1, finding 1 (no ruling yet) at ${at(20)}: "**Location:** ${at(20)} **Impact:** The cache serves a stale look."`);
    expect(prompt()).toContain(`- round 1, finding 2 (accepted) at ${at(40)}:`);
  });

  it("says dismissed for the designer's Dismiss, to be fixed for Require a fix or confirmed, accepted for clear", () => {
    for (const [i, [how, answer, ruling]] of ([["disputed", "Dismiss the finding", "dismissed"], ["disputed", "Require a fix", "to be fixed"], ["disputed", "", "no ruling yet"],
      ["confirmed", "", "to be fixed"], ["clear", "", "accepted"]] as const).entries()) {
      round([at(20)]);
      expect(verdict(how, ...(how === "disputed" ? ["--rec", "fix"] : []), "The reviewers read it.").status).toBe(0);
      if (answer) put("decisions-answers.json", { ...(i ? json("decisions-answers.json") : {}), [questions().at(-1).id]: answer });
      // a commit of its own, and no round left to count toward the limit
      const lines = fs.readFileSync(data("security-reviews.jsonl"), "utf8").trim().split("\n").map(l => JSON.stringify({ ...JSON.parse(l), new: 0, count: 0 }));
      fs.writeFileSync(data("security-reviews.jsonl"), lines.join("\n") + "\n");
      fix(20);
      fs.writeFileSync(dir + "/out.md", "No findings");
      expect(cmd(["T1"]).status).toBe(0);
      expect(prompt()).toContain(`- round ${i * 2 + 1}, finding 1 (${ruling})`);
      fix(20);
    }
  });

  it("shows a tag in the shape the harness reads", () => {
    const tag = /^\*\*Repeat of:\*\* (.+)$/m.exec(codexPrompt(undefined, [{ round: 1, finding: 2, head: "a", digest: "a", at: [], said: "x", ruling: "accepted" }]))![1];
    // before or after the Location, the tag takes no place from it
    for (const text of [report([[at(5), tag]]), `# Finding 1\n\n**Location:** ${at(5)}\n**Repeat of:** ${tag}\n`]) {
      expect(countFindings(text)).toBe(1);
      expect(findingsIn(text)[0].refs).toMatchObject([{ at: at(5) }]);
    }
  });
});

describe("a finding tagged as an earlier point", () => {
  beforeEach(dismissed);

  it("isn't new at other lines once that point is dismissed, and the round names what it repeats", () => {
    const first = rounds()[0].head, r = round([at(60), "round 1, finding 1"]);
    expect(last()).toMatchObject({ findings: 1, new: 0, places: [{ name: "Finding 1", repeat: { round: 1, finding: 1, head: first, ruling: "dismissed" } }] });
    expect(r.stdout).toContain(`Finding 1 is round 1's finding 1 (at ${first.slice(0, 10)}) again, already dismissed: not counted as new`);
  });

  it("untagged, keeps the line rule: the same unchanged lines aren't new, others are", () => {
    round([at(60)]);
    round([at(60)]);
    round([at(80)]);
    expect(rounds().map(r => r.new)).toEqual([1, 1, 0, 1]);
  });

  for (const tag of ["round 1, finding 9", "round 7, finding 1", "round 1", "finding 1", "round 1, finding 1 or finding 2"])
    it(`"${tag}" names no earlier point: the line rule`, () => {
      round([at(60), tag]);
      expect(last().new).toBe(1);
      expect(last().places[0]).not.toHaveProperty("repeat");
      round([at(60), tag]);
      expect(last().new).toBe(0);
    });

  it("a tag anywhere but right under the heading is a quote, and doesn't count", () => {
    for (const tags of ["```\nRepeat of: round 1, finding 1\n```", "**Repeat of:** round 1, finding 1"]) {
      fs.writeFileSync(dir + "/out.md", `# Finding 1\n\n**Location:** ${at(20)}\n\n**Impact:** Bad.\n\n${tags}\n`);
      expect(cmd(["T1"]).status).toBe(0);
      expect(last().new).toBe(1);
      fix(20);
    }
  });

  it("a repeat of the repeat keeps the ruling, though its round was sent back for another finding", () => {
    round([at(60), "round 1, finding 1"], [at(80)]);
    expect(verdict("confirmed", "Finding 2 is a real gap.").status).toBe(0);
    fix(60, 80);
    round([at(100), "round 2, finding 1"], [at(80), "round 2, finding 2"]);
    expect(last().new).toBe(1);
    expect(last().places.map((p: any) => p.repeat?.ruling)).toEqual(["dismissed", undefined]);
  });

  it("rounds of only repeats ask nothing and use no round", () => {
    for (const n of [60, 80, 100, 120]) { round([at(n), "round 1, finding 1"]); fix(n); }
    expect(rounds().map(r => r.new)).toEqual([1, 0, 0, 0, 0]);
    expect(questions()).toHaveLength(1); // the one the designer dismissed
  });
});

it("a tag to a point still to be fixed, or never ruled on, keeps the line rule: a failed fix uses a round", () => {
  round([at(20)]); fix(20);
  round([at(20), "round 1, finding 1"]);
  expect(verdict("confirmed", "Still there.").status).toBe(0);
  fix(20);
  round([at(20), "round 2, finding 1"]);
  expect(rounds().map(r => r.new)).toEqual([1, 1, 1]);
  fix(20);
  expect(refused().stderr).toContain("D-T1rounds3");
});

describe("the dispute question", () => {
  beforeEach(dismissed);

  it("isn't asked again for a repeat: the PM is told to record clear, which then goes through", () => {
    round([at(60), "round 1, finding 1"]);
    const r = verdict("disputed", "--rec", "fix", "Same point.");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Finding 1 is round 1's finding 1");
    expect(questions()).toHaveLength(1);
    expect(verdict("clear", "Dismissed before.").status).toBe(0);
  });

  it("asks only about the new finding beside a repeat", () => {
    round([at(60), "round 1, finding 1"], [at(80)]);
    const r = verdict("disputed", "--rec", "fix", "The reviewers disagree.");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Not asked again: Finding 1");
    expect(questions()).toHaveLength(2);
    expect(questions()[1].q).toContain("Finding 2 is in this change");
    expect(questions()[1].q).not.toContain("Finding 1");
  });

  it("asks nothing for a repeat beside a finding outside the change, which the merge question lists", () => {
    round([at(60), "round 1, finding 1"], ["core/next.mjs:5"]);
    const r = verdict("disputed", "The reviewers disagree.");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Outside this change");
    expect(questions()).toHaveLength(1);
  });
});

describe("a repeat that isn't settled after all", () => {
  beforeEach(dismissed);

  it("confirmed in a round of nothing else, it and the point it repeats are to be fixed: a failed fix uses a round", () => {
    round([at(60), "round 1, finding 1"]);
    expect(verdict("confirmed", "It does let a member through.").status).toBe(0);
    fix(60);
    round([at(100), "round 1, finding 1"], [at(120), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(last().new).toBe(2);
  });

  it("--not-repeat puts a wrongly tagged one in the question, and counts its round", () => {
    round([at(60), "round 1, finding 1"]);
    for (const n of ["2", "x"]) expect(verdict("disputed", "--rec", "fix", "--not-repeat", n, "Another hole.").stderr).toContain("here one of 1");
    expect(verdict("clear", "--not-repeat", "1", "Another hole.").stderr).toContain("with confirmed or disputed");
    const r = verdict("disputed", "--rec", "fix", "--not-repeat", "1", "Another hole.");
    expect(r.status, r.stderr).toBe(0);
    expect(questions()).toHaveLength(2);
    expect(questions()[1].q).toContain("Finding 1 is in this change");
    put("decisions-answers.json", { ...json("decisions-answers.json"), [questions()[1].id]: "Require a fix" });
    fix(60);
    round([at(100)]); fix(100);
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    // rounds 1, 2 (by the PM's word) and 3
    expect(refused().stderr).toContain("D-T1rounds3");
  });

  it("--not-repeat on the last round at the limit names the finding in the rounds question", () => {
    round([at(40)]); fix(40);
    round([at(60), "round 1, finding 1"]);
    expect(verdict("confirmed", "--not-repeat", "1", "Another hole.").status).toBe(0);
    fix(60);
    expect(refused().stderr).toContain("D-T1rounds3");
    expect(questions().at(-1).q).toContain(`The last one: Finding 1 at ${at(60)}`);
  });

  it("holds the merge when the ruling a repeat went by is taken back after the verdict", () => {
    round([at(60), "round 1, finding 1"], ["core/next.mjs:5"]);
    expect(verdict("disputed", "The reviewers disagree.").status).toBe(0);
    expect(merges()).toBe("ok");
    answered(questions()[0].id, "Require a fix");
    expect(merges()).toContain("left out Finding 1 as a repeat");
  });

  it("holds the merge on a clear verdict too, until the PM gives it again", () => {
    round([at(60), "round 1, finding 1"]);
    expect(verdict("clear", "Dismissed before.").status).toBe(0);
    expect(merges()).toBe("ok");
    answered(questions()[0].id, "Require a fix");
    expect(merges()).toContain("the PM's verdict again");
    expect(verdict("clear", "This one is harmless here.").status).toBe(0);
    expect(merges()).toBe("ok");
  });

  it("goes by the ruling as it stands: a dismissal the designer took back no longer settles it, whatever the round's row says", () => {
    round([at(60), "round 1, finding 1"]);
    put("decisions-answers.json", { [questions()[0].id]: "Require a fix" });
    const r = verdict("disputed", "--rec", "fix", "The reviewers disagree.");
    expect(r.status, r.stderr).toBe(0);
    expect(questions()).toHaveLength(2);
    fix(60);
    round([at(100), "round 2, finding 1"]);
    expect(last().new).toBe(1);
  });

  it("a repeat written into the round's row by hand hides nothing from the question", () => {
    round([at(60)]);
    const file = data("security-reviews.jsonl"), [a, b] = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l));
    b.places[0].repeat = { round: 1, finding: 1, head: a.head, digest: a.digest, ruling: "dismissed" };
    fs.writeFileSync(file, [a, b].map(x => JSON.stringify(x)).join("\n") + "\n");
    expect(verdict("disputed", "--rec", "fix", "The reviewers disagree.").status).toBe(0);
    expect(questions()).toHaveLength(2);
  });
});

describe("which ruling a tagged finding goes by", () => {
  beforeEach(dismissed);
  const first = () => questions()[0].id, second = () => questions()[1].id;
  /** Round 2 repeats round 1's point, whose dismissal is taken back, so the designer is asked about it again. */
  function askedAgain(answer: string) {
    round([at(60), "round 1, finding 1"]);
    answered(first(), "Require a fix");
    expect(verdict("disputed", "--rec", "fix", "The reviewers disagree.").status).toBe(0);
    answered(second(), answer);
    fix(60);
  }

  it("its own once the designer was asked about it: Dismiss sticks", () => {
    askedAgain("Dismiss the finding");
    round([at(100), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 1, finding 1 (to be fixed)");
    expect(prompt()).toContain("- round 2, finding 1 (dismissed)");
    expect(last().new).toBe(0);
  });

  it("its own once the designer was asked about it: Require a fix stays, though the older point is dismissed again", () => {
    askedAgain("Require a fix");
    answered(first(), "Dismiss the finding");
    round([at(100), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 1, finding 1 (dismissed)");
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });

  it("--reopen: confirmed because of the repeat, beside another finding, it and the older point are to be fixed", () => {
    round([at(60), "round 1, finding 1"], [at(80)]);
    expect(verdict("disputed", "--rec", "fix", "--reopen", "1", "It lets a member through.").stderr).toContain("with confirmed");
    expect(verdict("confirmed", "--reopen", "2", "It lets a member through.").stderr).toContain("here one of 1");
    expect(verdict("confirmed", "--reopen", "1", "--not-repeat", "1", "It lets a member through.").stderr).toContain("not both");
    const r = verdict("confirmed", "--reopen", "1", "It lets a member through.");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("To be fixed after all, with the point each repeats: Finding 1");
    fix(60);
    round([at(100), "round 1, finding 1"], [at(120), "round 2, finding 1"]);
    expect(last().new).toBe(2);
  });

  it("--not-repeat leaves the older point as it was ruled", () => {
    round([at(60), "round 1, finding 1"]);
    expect(verdict("confirmed", "--not-repeat", "1", "Another hole.").status).toBe(0);
    fix(60);
    round([at(100), "round 1, finding 1"], [at(120), "round 2, finding 1"]);
    expect(prompt()).toContain("- round 1, finding 1 (dismissed)");
    expect(prompt()).toContain("- round 2, finding 1 (to be fixed)");
    expect(last().new).toBe(1);
  });

  it("--not-repeat is taken again after a refused verdict, and is kept", () => {
    round([at(60), "round 1, finding 1"]);
    expect(verdict("disputed", "--not-repeat", "1", "Another hole.").stderr).toContain("needs --rec");
    const r = verdict("disputed", "--rec", "fix", "--not-repeat", "1", "Another hole.");
    expect(r.status, r.stderr).toBe(0);
    answered(second(), "Require a fix");
    fix(60);
    round([at(100), "round 2, finding 1"]);
    expect(last().new).toBe(1);
  });

  it("a confirmed round keeps a finding to fix: the PM can't accept the only one that is no repeat", () => {
    round([at(60), "round 1, finding 1"], [at(80)]);
    const h = head();
    expect(verdict("confirmed", "Finding 2 is a real gap.").status).toBe(0);
    expect(accept(h, "2", "Fine.").stderr).toContain("would leave nothing in it to fix");
    expect(accept(h, "1", "Fine.").stderr).toContain("goes by the ruling of round 1's finding 1");
    fix(80);
    round([at(100), "round 2, finding 2"]);
    expect(last().new).toBe(1);
  });

  it("an accept given before the verdict doesn't empty a confirmed round either", () => {
    round([at(60), "round 1, finding 1"], [at(80)]);
    expect(accept(head(), "2", "Fine.").status).toBe(0);
    expect(verdict("confirmed", "Finding 2 is a real gap.").status).toBe(0);
    fix(80);
    round([at(100), "round 2, finding 2"]);
    expect(last().new).toBe(1);
  });

  it("two findings of one number are never repeats: both count", () => {
    const one = `# Finding 1\n\n**Repeat of:** round 1, finding 1\n\n**Location:** `;
    fs.writeFileSync(dir + "/out.md", `${one}${at(60)}\n\n${one}${at(80)}\n`);
    expect(cmd(["T1"]).status).toBe(0);
    expect(last().new).toBe(2);
    expect(last().places.some((p: any) => p.repeat)).toBe(false);
  });

  it("rounds of repeats count once their ruling is taken back, but only those at lines no earlier round had", () => {
    round([at(60), "round 1, finding 1"]);
    round([at(60), "round 1, finding 1"]);
    expect(rounds().map(r => r.places[0].repeat?.fresh)).toEqual([undefined, true, false]);
    answered(first(), "Require a fix");
    round(); // two so far: the first, and the first of the repeats
    answered(first(), "Dismiss the finding");
    round([at(80), "round 1, finding 1"]);
    answered(first(), "Require a fix");
    expect(refused().stderr).toContain("D-T1rounds3");
  });

  it("a tag inside a quote, a list or code doesn't count; the ways to write it bold do", () => {
    const tagged = (line: string) => {
      fs.writeFileSync(dir + "/out.md", `# Finding 1\n\n${line}\n\n**Location:** ${at(20)}\n`);
      expect(cmd(["T1"]).status).toBe(0);
      fix(20);
      return Boolean(last().places[0].repeat);
    };
    for (const line of ["**Repeat of:** round 1, finding 1", "**Repeat of**: round 1, finding 1.", "Repeat of: round 1, finding 1"]) expect(tagged(line), line).toBe(true);
    for (const line of ["> **Repeat of:** round 1, finding 1", "- **Repeat of:** round 1, finding 1"]) expect(tagged(line), line).toBe(false);
  });

  it("a code-formatted or indented tag doesn't count", () => {
    for (const line of ["`Repeat of: round 1, finding 1`", "    **Repeat of:** round 1, finding 1"]) {
      fs.writeFileSync(dir + "/out.md", `# Finding 1\n\n${line}\n\n**Location:** ${at(20)}\n`);
      expect(cmd(["T1"]).status).toBe(0);
      expect(last().places[0].repeat, line).toBeUndefined();
      fix(20);
    }
  });
});

it("at the limit, a last round of only repeats the PM confirmed is named in the question", () => {
  dismissed();
  round([at(40)]); fix(40);
  round([at(60), "round 1, finding 1"]);
  expect(verdict("confirmed", "It must be fixed after all.").status).toBe(0);
  fix(60);
  expect(refused().stderr).toContain("D-T1rounds3");
  expect(questions().at(-1).q).toContain(`The last one: Finding 1 at ${at(60)}`);
});

it("at the limit, the question leaves out a repeat the PM didn't reopen", () => {
  dismissed();
  round([at(40)]); fix(40);
  round([at(60), "round 1, finding 1"], [at(80), "round 1, finding 1"]);
  expect(verdict("confirmed", "--reopen", "2", "It must be fixed after all.").status).toBe(0);
  fix(80);
  expect(refused().stderr).toContain("D-T1rounds3");
  expect(questions().at(-1).q).toContain(`The last one: Finding 2 at ${at(80)}.`);
});

it("an answered One more round isn't used twice when the count would fall back to it", () => {
  dismissed();
  for (const n of [60, 80]) { round([at(n), "round 1, finding 1"]); fix(n); }
  const first = questions()[0].id;
  answered(first, "Require a fix");
  expect(refused().stderr).toContain("D-T1rounds3");
  answered("D-T1rounds3", "One more round");
  round([at(100)]); fix(100);
  answered(first, "Dismiss the finding"); // the two rounds of repeats are covered again
  expect(refused().stderr).toContain("D-T1rounds4");
});

it("at the limit, a last round of only repeats asks nothing", () => {
  dismissed();
  round([at(40)]); fix(40);
  round([at(60)]);
  expect(verdict("clear", "Checked.").status).toBe(0);
  fix(60);
  round([at(80), "round 1, finding 1"]); fix(80);
  const r = round();
  expect(r.stdout).toContain("already ruled on (Finding 1 is round 1's finding 1");
  expect(questions()).toHaveLength(1);
});

it("a long history doesn't make the prompt too long to start: the newest points are listed", () => {
  const many = Array.from({ length: 400 }, (_, i) => ({ round: i + 1, finding: 1, head: "a", digest: "a", at: [at(1)], said: "é".repeat(500), ruling: "" }));
  const text = codexPrompt(undefined, many);
  expect(Buffer.byteLength(text)).toBeLessThan(100_000);
  expect(text).toContain("- round 400,");
  expect(text).not.toContain("- round 1, finding 1 (");
});

describe("--accept", () => {
  it("rules on one point of a round with no verdict, so its repeat isn't new", () => {
    round([at(20)], [at(40)]);
    const r = accept(head().slice(0, 10), "2", "Three seconds, as the brief asked.");
    expect(r.status, r.stderr).toBe(0);
    fix(20, 40);
    round([at(60), "round 1, finding 2"], [at(20), "round 1, finding 1"]);
    expect(last()).toMatchObject({ findings: 2, new: 1 });
    expect(last().places[0].repeat.ruling).toBe("accepted");
  });

  it("stands beside a confirmed verdict on the round's other finding, and clears no merge", () => {
    round([at(20)], [at(40)]);
    expect(accept(head(), "1", "By design.").status).toBe(0);
    expect(cmd(["t1-card", head()], PM, "reviewed").stdout).toContain("--verdict");
    expect(verdict("confirmed", "Finding 2 is a real gap.").status).toBe(0);
    fix(40);
    round([at(60), "round 1, finding 1"]);
    expect(last().new).toBe(0);
  });

  it("refuses a member, a point it can't find, and one that is the designer's to rule on", () => {
    round([at(20)]);
    const h = head();
    expect(cmd(["T1", "--accept", h, "1", "Fine."]).stderr).toContain("only the PM");
    expect(cmd(["T1", "--accept", h, "1", "Fine."], { ...PM, RINGMASTER_SLOT: "eng1" }).stderr).toContain("only the PM");
    expect(accept(h, "1").stderr).toContain("use --accept");
    expect(accept(h, "1", " ").stderr).toContain("use --accept");
    expect(accept(h, "2", "Fine.").stderr).toContain("no finding 2");
    expect(accept("abcdef1", "1", "Fine.").stderr).toContain("no round at abcdef1");
    expect(verdict("disputed", "--rec", "fix", "The reviewers disagree.").status).toBe(0);
    expect(accept(h, "1", "Fine.").stderr).toContain(`the designer's to rule on, on ${questions()[0].id}`);
    expect(fs.existsSync(dir + "/state/security-accepted")).toBe(false);
  });

  it("refuses the only finding of a confirmed round, and an earlier accept of it no longer stands", () => {
    round([at(20)]);
    const h = head();
    expect(accept(h, "1", "Fine.").stdout).toContain("The cache serves a stale look");
    expect(verdict("confirmed", "It must be fixed.").status).toBe(0);
    expect(accept(h, "1", "Fine.").stderr).toContain("would leave nothing in it to fix");
    fix(20);
    round([at(60), "round 1, finding 1"]);
    expect(last().new).toBe(1);
  });

  it("leaves a confirmed round of two a finding to fix", () => {
    round([at(20)], [at(40)]);
    const h = head();
    expect(verdict("confirmed", "Finding 2 is a real gap.").status).toBe(0);
    expect(accept(h, "1", "Fine.").status).toBe(0);
    expect(accept(h, "2", "Fine.").stderr).toContain("would leave nothing in it to fix");
  });

  it("refuses a point of a round read before its words were kept", () => {
    round([at(20)]);
    const row = last();
    fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...row, places: row.places.map(({ said, ...p }: any) => p) }) + "\n");
    expect(accept(head(), "1", "Fine.").stderr).toContain("before a finding's words were kept");
    fix(20);
    round();
    expect(prompt()).toBe(codexPrompt());
  });
});
