// T512: report.sh done refused until the card's report has a filled `## Self-review` (core/self-review.mjs); S cards,
// batches and paragraph briefs go through; progress, question, blocked and rebased never look.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, env, data, write, git } from "./helpers/harness";
import { selfReviewText, doneCard, tasksDirs } from "../core/self-review.mjs";
import { AGY_NOTE } from "../core/agy-member.mjs";

const REPORT = (body: string) => `# T7 report\n\n## What landed\nThe thing.\n\n${body}`;
const FILLED = "## Self-review\n1. Brief: all met (core/x.mjs:4).\n2. Claims: true.\n3. Pictures: no pictures.\nFixed: none. Unchecked: none.\n";

describe("report.sh done: the Self-review gate", () => {
  let tree: string;
  const run = (kind: string, text: string, cwd = tree) => spawnSync("bash", [CORE + "/report.sh", kind, text], { cwd, env: env(), encoding: "utf8" });
  const inbox = () => fs.existsSync(data("inbox/eng1.jsonl")) ? fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l).kind) : [];
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "x");
    tree = dir + "/team/eng1";
    git("worktree", "add", "-q", tree, "-b", "t7-the-thing");
    write(data("tasks/T7-the-thing.md"), "# T7: the thing\n\nDone = it works.\n");
  });

  it("refuses with no report, names the fix, and writes nothing", () => {
    const r = run("done", "T7 landed");
    expect(r.status).not.toBe(0);
    // the worktree has no tasks folder (it's ignored, like ringmaster's private/): the main checkout's path is named
    expect(r.stderr).toContain(`T7 has no report at ${data("tasks/reports/T7.md")}.`);
    expect(r.stderr).toContain("## Self-review");
    expect(r.stderr).toContain("playbook/MEMBER.md, Reporting, step 2");
    // the whole step, for a project whose members read their own role file
    for (const w of ["fresh-context, read-only reviewer subagent", "on agy (no subagents), answer the questions yourself", "(1) is every brief item", "(2) is every claim in the report true", "(3) does every capture show", "what you fixed, what stays unchecked"]) expect(r.stderr).toContain(w);
    expect(r.stdout).not.toContain("send the PM");
    expect(inbox()).toEqual([]);
  });

  it("refuses a report with no section, and one with an empty heading; passes once it's filled", () => {
    write(data("tasks/reports/T7.md"), REPORT(""));
    let r = run("done", "T7 landed");
    expect([r.status, r.stderr]).toEqual([1, expect.stringContaining(`has no "## Self-review" section. Before done`)]);
    write(data("tasks/reports/T7.md"), REPORT("## Self-review\n\n   \n## Deviations\nNone.\n"));
    r = run("done", "T7 landed");
    expect([r.status, r.stderr]).toEqual([1, expect.stringContaining(`has an empty "## Self-review" section. Before done`)]);
    expect(inbox()).toEqual([]);
    write(data("tasks/reports/T7.md"), REPORT(FILLED));
    r = run("done", "T7 landed");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("send the PM one line");
    expect(inbox()).toEqual(["done"]);
  });

  it("finds the card from the branch when the done line names none", () => {
    expect(run("done", "it landed").stderr).toContain("T7 has no report");
  });

  it("reads the report from the member's worktree first: a project that commits reports on the branch", () => {
    // the main checkout's copy has no section; the branch's copy (the tasks folder inside the repo) is the one that counts
    write(data("tasks/reports/T7.md"), REPORT(""));
    write(tree + "/.ringmaster/tasks/reports/T7.md", REPORT(FILLED));
    expect(run("done", "T7 landed").status).toBe(0);
    // the branch's copy alone, no main-checkout report at all
    fs.rmSync(data("tasks/reports/T7.md"));
    expect(run("done", "T7 landed").status).toBe(0);
    // a worktree that holds the tasks folder but no report: its path is the one named
    fs.rmSync(tree + "/.ringmaster/tasks/reports/T7.md");
    expect(run("done", "T7 landed").stderr).toContain(`T7 has no report at ${tree}/.ringmaster/tasks/reports/T7.md.`);
    // the branch's copy without a section is refused, naming that file
    write(tree + "/.ringmaster/tasks/reports/T7.md", REPORT(""));
    const r = run("done", "T7 landed");
    expect([r.status, r.stderr]).toEqual([1, expect.stringContaining(`(${tree}/.ringmaster/tasks/reports/T7.md) has no "## Self-review"`)]);
    expect(inbox()).toEqual(["done", "done"]);
  });

  it("lets an S card, a batch of S cards and a paragraph brief through; a stacked V or H branch is still checked", () => {
    write(data("taken.json"), [{ id: "T7", tier: "S" }]);
    expect(run("done", "T7 landed").status).toBe(0);
    write(data("taken.json"), [{ id: "T7", tier: "H" }]);
    expect(run("done", "T7 landed").status).toBe(1);
    // a batch: its branch names two fixes, both S
    write(data("taken.json"), [{ id: "T7", tier: "S" }, { id: "T8", tier: "S" }]);
    git("-C", tree, "checkout", "-q", "-b", "fix/t7-t8");
    expect(run("done", "T7 and T8 landed").status).toBe(0);
    // a batch by its commits: the branch names one, a second S fix's commit leads with its own code
    git("-C", tree, "checkout", "-q", "-b", "fix/t7");
    git("-C", tree, "commit", "-q", "--allow-empty", "-m", "T8: the other fix");
    expect(run("done", "T7 landed").status).toBe(0);
    // stacked (D-T130): a V or H card on a branch carrying its base card's commits is no batch, and is refused
    for (const tier of ["V", "H"]) {
      write(data("taken.json"), [{ id: "T7", tier }, { id: "T8", tier: "H" }]);
      const r = run("done", "T7 landed");
      expect([tier, r.status, r.stderr]).toEqual([tier, 1, expect.stringContaining("T7 has no report")]);
    }
    // one S code among non-S ones isn't a batch either
    write(data("taken.json"), [{ id: "T7", tier: "V" }, { id: "T8", tier: "S" }]);
    expect(run("done", "T7 landed").status).toBe(1);
    // a card with no brief file (a paragraph brief)
    git("-C", tree, "checkout", "-q", "-b", "t9-small", "main");
    expect(run("done", "T9 landed").status).toBe(0);
    expect(inbox()).toEqual(["done", "done", "done", "done"]);
  });

  it("never looks on progress, question, blocked or rebased", () => {
    for (const k of ["progress", "question", "blocked", "rebased"]) expect(run(k, "T7 something").status, k).toBe(0);
    expect(inbox()).toEqual(["progress", "question", "blocked", "rebased"]);
  });

  it("check <ID> reads one card's report without writing (the dry run)", () => {
    const check = (id: string, ...t: string[]) => execFileSync("node", [CORE + "/self-review.mjs", "check", id, ...t], { env: env(), encoding: "utf8" });
    expect(check("T7")).toMatch(/^refuse: T7 has no report/);
    write(data("tasks/reports/T7.md"), REPORT(FILLED));
    expect(check("T7")).toMatch(/^pass: /);
    expect(check("T99")).toMatch(/^skip: T99 has no brief/);
    // with a worktree: its copy first
    write(tree + "/.ringmaster/tasks/reports/T7.md", REPORT(""));
    expect(check("T7", tree)).toMatch(/^refuse: .*eng1\/\.ringmaster\/tasks\/reports\/T7\.md\) has no/);
  });
});

describe("selfReviewText and doneCard", () => {
  it("reads the section up to the next top heading; ### subsections count as its text", () => {
    expect(selfReviewText("# R\n## What\nx\n")).toBeNull();
    expect(selfReviewText("## Self-review\n## Next\nx")).toBe("");
    expect(selfReviewText("## Self-review\n### Brief\nmet\n## Next")).toBe("### Brief\nmet");
    expect(selfReviewText("## self-review (Sonnet reviewer)\nok")).toBe("ok");
    // a heading inside a fenced code block is neither the section nor its end
    expect(selfReviewText("```md\n## Self-review\nquoted\n```\n")).toBeNull();
    expect(selfReviewText("## Self-review\nok\n~~~\n## Example\n~~~\nmore\n## Next")).toBe("ok\n~~~\n## Example\n~~~\nmore");
    // an indented heading (up to three spaces) still starts and ends the section; four spaces is code
    expect(selfReviewText("  ## Self-review\nok\n   ## Next\nx")).toBe("ok");
    expect(selfReviewText("    ## Self-review\nok")).toBeNull();
  });
  it("takes the line's leading code, then the branch's, then any in the line", () => {
    expect(doneCard("t512-x", "T9 landed")).toBe("T9");
    expect(doneCard("t512-x", "it landed")).toBe("T512");
    expect(doneCard("feature/x", "landed for T4")).toBe("T4");
    expect(doneCard("feature/x", "landed")).toBeNull();
  });
  it("reads the worktree's tasks folder first only when the folder is inside the project", () => {
    expect(tasksDirs("/p/team/eng1", "/p/proj/docs/tasks", "/p/proj")).toEqual(["/p/team/eng1/docs/tasks", "/p/proj/docs/tasks"]);
    expect(tasksDirs("/p/team/eng1", "/p/data/tasks", "/p/proj")).toEqual(["/p/data/tasks"]);
    expect(tasksDirs("/p/proj", "/p/proj/docs/tasks", "/p/proj")).toEqual(["/p/proj/docs/tasks"]);
    expect(tasksDirs("", "/p/proj/docs/tasks", "/p/proj")).toEqual(["/p/proj/docs/tasks"]);
  });
  it("tells an agy member to answer the three questions itself (it can't start a subagent)", () => {
    expect(AGY_NOTE).toContain("answer its three questions yourself, say so in the report's ## Self-review");
  });
});
