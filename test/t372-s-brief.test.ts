// T372: a small-fix (S) brief can't ask for what the S tier skips, a whole test suite (v0.28.0: T355-small.md asked for
// "the whole suite once on the PC", the guard refused it and the member stalled). The typecheck stays allowed: S runs
// it in the laptop's slot. core/brief-checks.mjs (smallDone, suiteAsks, smallProblem), used by core/team.sh.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BIN, dir, teamEnv, PM, data, write, git } from "./helpers/harness";
import { smallDone, smallProblem, suiteAsks } from "../core/brief-checks.mjs";

// T355-small.md as it was written (its Done = asks for the whole suite)
const T355 = "# T355: small fix\n\ntwo tests fail at random on the busy PC. Done = both changes, each test run 20 times on the PC through ringmaster heavy --kind suite --on pc, all passing, and the whole suite once on the PC; report the run labels and counts. Touches: test/open-window.test.ts, test/harness-pc-start-1.test.ts. Stop if: either failure turns out to be a real bug in core/ rather than the test; report it instead of changing core/.\n";

describe("an S brief's Done =", () => {
  it("runs from its marker to the next field on the same line, or to a later field line", () => {
    expect(smallDone(T355)).toBe("Done = both changes, each test run 20 times on the PC through ringmaster heavy --kind suite --on pc, all passing, and the whole suite once on the PC; report the run labels and counts.");
    expect(smallDone("# T9\n\nfix it.\nDone =\n- the test passes\n- the whole suite\nTouches: a.ts\n")).toBe("Done =\n- the test passes\n- the whole suite");
    expect(smallDone("# T9\n\nfix it. Touches: a.ts")).toBe("");
  });

  it("asks for a whole suite in so many words, or as a test command with no file", () => {
    expect(suiteAsks("the whole suite once on the PC")).toEqual(["whole suite"]);
    expect(suiteAsks("the full test suite passes")).toEqual(["full test suite"]);
    expect(suiteAsks("the entire suite, then a full test run")).toEqual(["entire suite", "full test run"]);
    expect(suiteAsks("all the tests pass")).toEqual(["all the tests"]);
    expect(suiteAsks("ringmaster heavy x --kind suite --on pc pnpm test")).toEqual(["pnpm test"]);
    expect(suiteAsks("ringmaster heavy x --kind suite --on pc pnpm exec vitest run --maxWorkers=2, green")).toEqual(["pnpm exec vitest run"]);
    expect(suiteAsks("pnpm test:all passes")).toEqual(["pnpm test:all"]);
    // demo-game's T40 and levain-ds's T56
    expect(suiteAsks("Done = a green PC suite.")).toEqual(["a green PC suite"]);
    expect(suiteAsks("passes 20 times in a row locally (jest --maxWorkers=2 that file, -t that test, a loop), the PC suite green")).toEqual(["the PC suite"]);
  });

  it("doesn't count the touched tests, --kind suite booking them, a jest test, or the typecheck", () => {
    for (const ok of [
      "the touched tests pass on the PC (ringmaster heavy t1 --kind suite --on pc pnpm exec vitest run test/a.test.ts)",
      "the test passes in the PC suite (ringmaster heavy t266-suite --kind suite --on pc) with its time shown",
      "both tests pass 20 runs in a row on the PC (ringmaster heavy --kind suite --on pc with vitest --repeat or a loop)",
      "the file passes on the laptop (vitest run --maxWorkers=2 test/board-video-upload.test.ts) and the typecheck is clean",
      "a jest test that the panel renders; typecheck through ringmaster laptop",
      "all tests in test/x.test.ts pass",
      "npx jest -t 'the rim'",
      "pnpm exec vitest run --maxWorkers=2 that file, 20 times",
      "pnpm test:doorbell passes",
      // negated: the house wording (team.sh's S prompt, the board projects' briefs)
      "touched tests on the PC, no whole suite",
      "not the full test suite",
      "a.test.ts passes, not the hour-long whole suite",
      "without pnpm test",
    ]) expect(suiteAsks(ok), ok).toEqual([]);
  });

  it("still refuses an ask beside a negation that doesn't rule it out", () => {
    for (const [ask, words] of [
      ["run the whole suite, not just touched tests", ["whole suite"]],
      ["not only the file but the whole suite", ["whole suite"]],
      ["no flaky reruns; run pnpm test", ["pnpm test"]],
      ["never skip the whole suite", ["whole suite"]],
      ["no X but the whole suite", ["whole suite"]],
      ["don't skip pnpm test", ["pnpm test"]],
    ] as const) expect(suiteAsks(ask), ask).toEqual(words);
  });
});

describe("smallProblem", () => {
  it("refuses T355's brief, naming the words and saying S runs the touched tests on the PC only", () => {
    const why = smallProblem(T355);
    expect(why).toContain(`asks for "whole suite"`);
    expect(why).toContain("the S tier runs the touched tests on the PC only");
  });

  it("passes a good S brief (touched tests and the typecheck), and one whose Stop if: mentions the suite", () => {
    expect(smallProblem("# T9: x\n\nFix a.ts. Done = the touched tests pass on the PC and the typecheck is clean. Touches: a.ts\n")).toBeNull();
    expect(smallProblem("# T9: x\n\nFix a.ts. Done = a.test.ts passes. Touches: a.ts. Stop if: the whole suite goes red.\n")).toBeNull();
  });
});

describe("ringmaster team on an S card", () => {
  let rec: string;
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("decided.md"), "# Decided\n");
    git("add", "-A"); git("commit", "-q", "-m", "x");
    const term = dir + "/term"; rec = dir + "/term.args";
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
    write(data("taken.json"), [{ id: "T9", text: "x", at: "t", tier: "S" }, { id: "T8", text: "y", at: "t", tier: "S" }]);
  });
  const team = (branch: string, ...tasks: string[]) => spawnSync(BIN, ["team", "lev", branch, ...tasks], { env: teamEnv(PM), encoding: "utf8" });

  it("refuses a brief file whose Done = asks for the whole suite, before any worktree", () => {
    write(data("tasks/T9-small.md"), T355.replace(/T355/g, "T9"));
    const r = team("fix/t9", ".ringmaster/tasks/T9-small.md");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`T9-small.md: it's a small fix (tier S) and its Done = asks for "whole suite": the S tier runs the touched tests on the PC only`);
    expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
  });

  it("refuses a paragraph, and a batch where one fix asks for it", () => {
    const r = team("fix/t9", "T9: fix a.ts. Done = it passes, and the full test suite. Touches: a.ts");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`asks for "full test suite"`);
    const b = team("fix/t8-t9", "T8: fix b.ts. Done = b.test.ts passes. Touches: b.ts", "T9: fix a.ts. Done = pnpm test is green. Touches: a.ts");
    expect(b.status).toBe(1);
    expect(b.stderr).toContain(`T9-small.md: it's a small fix (tier S) and its Done = asks for "pnpm test"`);
  });

  it("opens a good S brief, with report.sh's full path in the prompt", { timeout: 30_000 }, async () => {
    const r = team("fix/t9", "T9: fix a.ts. Done = the touched tests pass on the PC and the typecheck is clean. Touches: a.ts");
    expect(r.status, r.stderr).toBe(0);
    for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100));
    expect(fs.readFileSync(rec, "utf8")).toMatch(/Log each finished step with \S+\/current\/core\/report\.sh progress "<what>"/);
  });
});
