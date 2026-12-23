// T371: a brief whose Touches names a check file asks for the D-dryall dry run (or says why it needs none), and a
// project with no typecheck says so in its briefs. core/brief-checks.mjs, used by core/team.sh and core/new-task.mjs.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, BIN, dir, repo, env, teamEnv, PM, data, write, git } from "./helpers/harness";
import { CHECK_FILES, DRYALL_LINE, NO_TYPECHECK, STEP_TEST_LINE, asksDryRun, checkTouches, doneSection, dryallProblem, notNeeded, portProblem, stepsIn, stepsProblem } from "../core/brief-checks.mjs";

const brief = (touches: string, done: string, extra = "") =>
  `# T9: x\n\nTarget: the tests\n\nTouches: ${touches}\n\nDone = ${done}\n${extra}\n## Steps\n1. do it\n\nStop if: it doesn't\n\nSettled: none\n`;

describe("the check files a brief's Touches names", () => {
  it("names the guards, the merge, heavy, the push check and settings, as files, folders inside or globs", () => {
    expect(CHECK_FILES).toEqual(expect.arrayContaining(["core/merge.mjs", "core/tool-guard.mjs", "core/pm-guard.mjs", "core/heavy.mjs", "core/pre-push.mjs", "core/private-check.mjs", "core/settings/"]));
    expect(checkTouches(brief("core/merge.mjs, core/next.mjs, `core/heavy.mjs` (lines 20-40)", "x"))).toEqual(["core/merge.mjs", "core/heavy.mjs"]);
    expect(checkTouches(brief("core/settings/pm-settings.json, core/settings/*.json, core/pre-push.mjs", "x"))).toEqual(["core/settings/pm-settings.json", "core/settings/*.json", "core/pre-push.mjs"]);
    expect(checkTouches(brief("core/settings", "x"))).toEqual(["core/settings"]);
  });

  it("counts a glob that covers a check file", () => {
    expect(checkTouches(brief("core/*.mjs", "x"))).toEqual(["core/*.mjs"]);
    expect(checkTouches(brief("core/*", "x"))).toEqual(["core/*"]);
    expect(checkTouches(brief("core/**", "x"))).toEqual(["core/**"]);
    expect(checkTouches(brief("core/*-guard.mjs", "x"))).toEqual(["core/*-guard.mjs"]);
    expect(checkTouches(brief("core/board/*.mjs, board/**", "x"))).toEqual([]);
  });

  it("doesn't count a folder that only holds check files, or other files", () => {
    expect(checkTouches(brief("core/, board/src/, core/merge-heads.mjs, test/merge.test.ts", "x"))).toEqual([]);
  });

  it("takes the config's checkFiles in place of the list", () => {
    const own = ["src/gate.ts"];
    expect(checkTouches(brief("src/gate.ts, core/merge.mjs", "x"), own)).toEqual(["src/gate.ts"]);
  });
});

describe("the Done = that asks for the dry run", () => {
  it("passes T371's own wording, the template's and the line the refusal offers", () => {
    expect(asksDryRun("- This check refuses work, so D-dryall applies: run the new brief check against every brief in each board project's tasks folder, and report a table per project: briefs checked, would refuse, false refusals.")).toBe(true);
    expect(asksDryRun("a dry run on every project the board knows, each hit listed per project in the report (D-dryall)")).toBe(true);
    expect(asksDryRun(DRYALL_LINE)).toBe(true);
    expect(asksDryRun("dry-run it on all projects, with\na table of the hits")).toBe(true);
  });

  it("refuses one that skips the dry run, every project or the per-project table", () => {
    expect(asksDryRun("the tests pass")).toBe(false);
    expect(asksDryRun("a dry run on demo-game, with a table")).toBe(false);
    expect(asksDryRun("a dry run on every project the board knows")).toBe(false);
    expect(asksDryRun("a table per project of what it changes")).toBe(false);
  });

  it("reads the Done = section up to the next field, bullets included", () => {
    const t = brief("core/merge.mjs", "\n- the tests pass\n- a table per project", "Stop if: never\n- dry run on every project");
    expect(doneSection(t)).toBe("Done = \n- the tests pass\n- a table per project");
    expect(dryallProblem(t)).toContain("doesn't ask for the dry run");
  });
});

describe("dryallProblem", () => {
  it("passes a brief that names no check file, or asks for the dry run", () => {
    expect(dryallProblem(brief("core/next.mjs", "the tests pass"))).toBeNull();
    expect(dryallProblem(brief("core/merge.mjs", "the tests pass\n" + DRYALL_LINE))).toBeNull();
  });

  it("refuses one that doesn't, naming the files and offering both lines", () => {
    const why = dryallProblem(brief("core/tool-guard.mjs, core/heavy.mjs", "the tests pass"));
    expect(why).toContain("(core/tool-guard.mjs, core/heavy.mjs)");
    expect(why).toContain("Add this line under Done =:\n" + DRYALL_LINE);
    expect(why).toContain("Dry run: not needed: <why");
  });

  it("passes a 'Dry run: not needed' line with a why; refuses a bare one or the placeholder", () => {
    const t = (line: string) => brief("core/merge.mjs", "the tests pass", line + "\n");
    expect(dryallProblem(t("Dry run: not needed: only renames a variable, no new refusal"))).toBeNull();
    expect(dryallProblem(t("**Dry run:** not needed — words only"))).toBeNull();
    expect(notNeeded(t("Dry run: not needed: words only"))).toEqual({ why: "words only" });
    for (const bare of ["Dry run: not needed", "Dry run: not needed:", "Dry run: not needed: <why: the change adds no refusal>"]) {
      const why = dryallProblem(t(bare));
      expect(why, bare).toContain(`its "Dry run: not needed" line gives no why`);
    }
    // below Settled: it's a ledger line, not the brief's
    expect(dryallProblem(brief("core/merge.mjs", "the tests pass") + "- Dry run: not needed: x\nDry run: not needed: x\n")).toContain("doesn't ask");
  });
});

// T770: two warnings, never refusals: more than 5 steps, and a port or removal without its tests after each step
const card = ({ title = "a new panel", target = "the panel opens", head = "## Steps (20 minutes or less each)", steps = 3, extra = "" } = {}) =>
  `# T9: ${title}\n\nTarget: ${target}\n\nTouches: src/a.ts\n\nDone = the touched tests pass\n\n${head}\n${Array.from({ length: steps }, (_, i) => `${i + 1}. do part ${i + 1}`).join("\n")}\n${extra}\nStop if: it doesn't\n\nSettled: none\n1. an old line\n`;

describe("a brief with more than 5 steps (T770)", () => {
  it("warns above 5, naming the count and suggesting a split; 5 is fine", () => {
    expect(stepsProblem(card({ steps: 5 }))).toBeNull();
    const why = stepsProblem(card({ steps: 6 }));
    expect(why).toContain("6 steps");
    expect(why).toContain("split");
  });

  it("counts every way briefs write their steps", () => {
    for (const head of ["Steps:", "**Steps** (each under 20 minutes):", "Steps (each ≤ 20 min, touched test after each):", "## Steps", "**Steps:**", "**Steps** — each under 20 min:"])
      expect(stepsIn(card({ head, steps: 7 })), head).toBe(7);
    expect(stepsIn("Target: t\n\nSteps (each about 20 minutes): 1. failing tests; 2. the check in 3.5 files; 3. the dry run.\n\nWatch: back\n")).toBe(3);
    // blank lines, sub-points and wrapped lines between steps
    expect(stepsIn("Steps:\n1. a\n   1. a sub-step\n   - a point\n\n2. b\nmore of b\n\nStop if: x\n1. no step\n")).toBe(2);
    // steps in parts, and a range of steps written "3–N" (another project's T652)
    expect(stepsIn("## Steps\n### Part A\n1. a\n2. b\n### Part B\n3. c\n\n## Notes\n1. no step\n")).toBe(3);
    expect(stepsIn("Steps:\n1. a\n2. b\n3–N. one family each\nN+1. c\nN+2. d\nN+3. e\n\nDone = x\n")).toBe(6);
    // a numbered list elsewhere is no step, nor is anything from Settled: on
    expect(stepsIn("Build:\n1. a\n2. b\n\nStop if: x\n\nSettled:\nSteps:\n1. a\n")).toBe(0);
  });
});

describe("a port or removal brief without its per-step test line (T770)", () => {
  it("warns on a title or Target whose job is a port, move, removal, deletion or replacement, naming the line", () => {
    for (const title of ["Port the light solver", "Move the queue code to core/queue", "Remove the leftovers", "Delete the old surface", "Replace the dialog", "Old board: removal", "Porting the tests", "Removes the old board", "Add the new dialog and remove the old one"])
      expect(portProblem(card({ title })), title).toContain(STEP_TEST_LINE);
    for (const target of ["remove the old renderer and its flags", "the designer: \"Delete both from the game\"", "The old default goes. Port the tests to the one ruleset.", "one ruleset\n- the bot tests are ported to it", "the old dialog is replaced by the new one", "Removes the old renderer"])
      expect(portProblem(card({ target })), target).toContain(STEP_TEST_LINE);
  });

  it("leaves an ordinary brief alone, even when its words include move or remove", () => {
    expect(portProblem(card())).toBeNull();
    for (const target of ["every move of main sends the notice again", "the command moves the card from todo.json to next.json", "picking an idea replaces the greeting with its chat", "a find with `-delete` is refused", "the PC port is shown on the card", "an important report", "nothing is removed from the ledger", "the card is moved to Done when it lands"])
      expect(portProblem(card({ target })), target).toBeNull();
    for (const title of ["A deleted base no longer slips into a merge", "Phone menu rows move in with character", "Flow map: cards move along their lanes"])
      expect(portProblem(card({ title })), title).toBeNull();
  });

  it("is satisfied by a line that runs tests after each step, not by one that only checks types or by a placeholder", () => {
    const port = (o = {}) => portProblem(card({ title: "Port the solver", ...o }));
    for (const extra of [STEP_TEST_LINE, "Run the touched tests after every step.", "**Test each step** on the touched files."]) expect(port({ extra }), extra).toBeNull();
    for (const head of ["Steps (each ≤ 20 min, touched test after each):", "Steps (20 minutes each; each step ends with that step's touched tests):", "Steps (each with its touched tests, run on the PC):"]) expect(port({ head }), head).toBeNull();
    for (const extra of ["Typecheck after each step.", "Run the touched tests at the end.", "Commit after each step. Run the tests at the end.", `<${STEP_TEST_LINE}>`]) expect(port({ extra }), extra).not.toBeNull();
    expect(port({ head: "Steps (each about 20 minutes; typecheck and touched tests on the PC):" })).not.toBeNull();
  });
});

describe("ringmaster team and new-task", () => {
  let rec: string;
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("decided.md"), "# Decided\n");
    git("add", "-A"); git("commit", "-q", "-m", "x");
    const term = dir + "/term"; rec = dir + "/term.args";
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
  });
  const team = (file: string, branch = "feature/t9") => spawnSync(BIN, ["team", "lev", branch, file], { env: teamEnv(PM), encoding: "utf8" });

  it("team refuses a brief touching a check file without the dry run, before any worktree, naming the line", () => {
    write(data("tasks/T9-x.md"), brief("core/merge.mjs", "the tests pass"));
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ringmaster team: .ringmaster/tasks/T9-x.md: its Touches names a check that can refuse work (core/merge.mjs)");
    expect(r.stderr).toContain(DRYALL_LINE);
    expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
  });

  it("team reads checkFiles from the project's config, in place of the list", { timeout: 30_000 }, () => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", checkFiles: ["src/gate.ts"] });
    write(data("tasks/T9-x.md"), brief("src/gate.ts", "the tests pass"));
    write(data("tasks/T8-y.md"), brief("core/merge.mjs", "the tests pass"));
    git("add", "-A"); git("commit", "-q", "-m", "config");
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("its Touches names a check that can refuse work (src/gate.ts)");
    // core/merge.mjs isn't on this project's list: no D-dryall refusal (it opens)
    const r2 = team(".ringmaster/tasks/T8-y.md", "feature/t8");
    expect(r2.stderr).not.toContain("D-dryall");
    expect(r2.status, r2.stderr).toBe(0);
  });

  it("team refuses a bare 'Dry run: not needed'", () => {
    write(data("tasks/T9-x.md"), brief("core/heavy.mjs", "the tests pass", "Dry run: not needed\n"));
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("gives no why");
  });

  it("team takes a brief with the dry run, and one with a why", { timeout: 30_000 }, () => {
    write(data("tasks/T9-x.md"), brief("core/merge.mjs", "the tests pass\n" + DRYALL_LINE));
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.status, r.stderr).toBe(0);
    spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
    write(data("tasks/T8-y.md"), brief("core/merge.mjs", "the tests pass", "Dry run: not needed: a comment only\n"));
    const r2 = team(".ringmaster/tasks/T8-y.md", "feature/t8");
    expect(r2.status, r2.stderr).toBe(0);
  });

  it("team doesn't check an S card's brief", { timeout: 30_000 }, () => {
    write(data("taken.json"), [{ id: "T9", text: "x", at: "t", tier: "S" }]);
    write(data("tasks/T9-small.md"), "# T9: x\n\nFix it in core/merge.mjs. Done = the test passes. Touches: core/merge.mjs\n");
    const r = team(".ringmaster/tasks/T9-small.md", "fix/t9");
    expect(r.stderr).not.toContain("D-dryall");
    expect(r.status, r.stderr).toBe(0);
  });

  const newTask = (body: string, id = "T9") =>
    spawnSync("node", [CORE + "/new-task.mjs", id, "x", "X", "--body", "-"], { env: env(), encoding: "utf8", input: body });
  const body = (touches: string, done: string, extra = "") => `Target: t\n\nTouches: ${touches}\n\nDone = ${done}\n${extra}\nStop if: s\n`;

  it("new-task writes the brief and warns when team would refuse it; no warning when it asks for the dry run", () => {
    const r = newTask(body("core/pm-guard.mjs", "the tests pass"));
    expect(r.status).toBe(0);
    expect(fs.existsSync(data("tasks/T9-x.md"))).toBe(true);
    expect(r.stderr).toContain(`warning: ringmaster team will refuse ${data("tasks/T9-x.md")} as it is: its Touches names a check that can refuse work (core/pm-guard.mjs)`);
    expect(r.stderr).toContain(DRYALL_LINE);
    expect(newTask(body("core/pm-guard.mjs", "the tests pass\n" + DRYALL_LINE + "\nWatch: refused"), "T10").stderr).toBe("");
    expect(newTask(body("core/next.mjs", "the tests pass\nWatch: back"), "T11").stderr).toBe("");
  });

  it("new-task warns on more than 5 steps and on a port without its per-step tests, and writes the brief (T770)", () => {
    const steps = (n: number) => `Steps:\n${Array.from({ length: n }, (_, i) => `${i + 1}. part ${i + 1}`).join("\n")}\n`;
    const make = (id: string, title: string, extra: string) => spawnSync("node", [CORE + "/new-task.mjs", id, "x", title, "--body", "-"], { env: env(), encoding: "utf8", input: body("src/a.ts", "x", extra) });
    const both = make("T9", "Remove the old board", steps(6));
    expect(both.status).toBe(0);
    expect(fs.existsSync(data("tasks/T9-x.md"))).toBe(true);
    expect(both.stderr).toContain(`warning: ${data("tasks/T9-x.md")}: it has 6 steps`);
    expect(both.stderr).toContain(STEP_TEST_LINE);
    expect(make("T10", "Remove the old board", steps(5) + STEP_TEST_LINE + "\n").stderr).toBe("");
    expect(make("T11", "A new panel", steps(5)).stderr).toBe("");
    // an S card's brief keeps its own rules (T372)
    write(data("taken.json"), [{ id: "T12", text: "x", at: "t", tier: "S" }]);
    expect(make("T12", "Remove the old board", steps(6)).stderr).toBe("");
  });

  it("team starts a brief with more than 5 steps, and a port without its per-step tests (T770)", { timeout: 30_000 }, () => {
    write(data("tasks/T9-x.md"), card({ title: "Remove the old board", steps: 7 }));
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.status, r.stderr).toBe(0);
  });

  it("new-task writes 'Typecheck: none' above Settled: when the project has no typecheck script and no tsconfig", () => {
    expect(newTask(body("core/next.mjs", "x")).status).toBe(0);
    expect(fs.readFileSync(data("tasks/T9-x.md"), "utf8")).toContain(`Stop if: s\n\n${NO_TYPECHECK}\n\nSettled:`);
    // from the template too
    const r = spawnSync("node", [CORE + "/new-task.mjs", "T12", "t", "From the template"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(fs.readFileSync(data("tasks/T12-t.md"), "utf8")).toMatch(new RegExp(`${NO_TYPECHECK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n\\nSettled:`));
  });

  it("new-task leaves it out when main's package.json has a typecheck script, or there is a tsconfig", () => {
    write(repo + "/package.json", { scripts: { typecheck: "tsc --noEmit" } });
    git("add", "-A"); git("commit", "-q", "-m", "pkg");
    expect(newTask(body("core/next.mjs", "x")).status).toBe(0);
    expect(fs.readFileSync(data("tasks/T9-x.md"), "utf8")).not.toContain("Typecheck:");
    write(repo + "/package.json", { scripts: { test: "vitest run" } });
    write(repo + "/tsconfig.json", {});
    git("add", "-A"); git("commit", "-q", "-m", "tsconfig");
    expect(newTask(body("core/next.mjs", "x"), "T10").status).toBe(0);
    expect(fs.readFileSync(data("tasks/T10-x.md"), "utf8")).not.toContain("Typecheck:");
  });
});
