// T437 (D-T262fixes, fix 1): a brief the designer judges by ear or eye (`Judged: by ear|eye`) has Done = "published,
// the PM opened it, every option plays/shows", not an instrument bar. A tolerance in its Done = that isn't in the
// designer's own words (a quote in Target:, a Designer: line) warns when a member starts; it never refuses.
// core/brief-checks.mjs judged, used by core/team.sh.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { BIN, dir, env, teamEnv, PM, data, write, git } from "./helpers/harness";
import { designerWords, judgedBy, judgedProblem, tolerances } from "../core/brief-checks.mjs";

const brief = ({ target = "the sound page", judged = "Judged: by ear\n\n", done = "the page is published, the PM opened it, and every option plays", extra = "" } = {}) =>
  `# T9: x\n\nTarget: ${target}\n\nTouches: src/sound.ts\n\n${judged}Done = ${done}\n${extra}\n## Steps\n1. do it\n\nStop if: it doesn't\n\nSettled: none\n`;

describe("a judged brief's numbers", () => {
  it("reads the Judged: line, not a placeholder or another word, and not below Settled:", () => {
    expect(judgedBy(brief())).toBe("ear");
    expect(judgedBy(brief({ judged: "**Judged:** by eye\n\n" }))).toBe("eye");
    expect(judgedBy(brief({ judged: "Judged: <optional: by ear or by eye>\n\n" }))).toBeNull();
    expect(judgedBy(brief({ judged: "Judged: by tests\n\n" }))).toBeNull();
    expect(judgedBy(brief({ judged: "" }) + "- Judged: by ear\n")).toBeNull();
  });

  it("warns on a Judged brief with \"within 50 ms\" in Done =, naming the number", () => {
    const why = judgedProblem(brief({ done: "every hit lands within 50 ms of the beat" }));
    expect(why).toContain('"50 ms"');
    expect(why).toContain("the page is published, the PM opened it, and every option plays");
  });

  it("doesn't warn when the designer's quote in Target: or a Designer: line gives the number", () => {
    expect(judgedProblem(brief({ target: 'the card: "hits should land within 50ms, they feel late"', done: "every hit lands within 50 ms" }))).toBeNull();
    expect(judgedProblem(brief({ target: "the card “within 50 milliseconds”", done: "within 50 ms" }))).toBeNull();
    expect(judgedProblem(brief({ done: "within 50 ms", extra: "Designer: keep it under 50 ms, I can hear more\n" }))).toBeNull();
    // the quote's number has to be the same one
    expect(judgedProblem(brief({ target: 'the card "within 80 ms"', done: "within 50 ms" }))).toContain('"50 ms"');
    // a number in Target: outside a quote isn't the designer's words
    expect(judgedProblem(brief({ target: "the hits, within 50 ms", done: "within 50 ms" }))).toContain('"50 ms"');
  });

  it("doesn't warn without a Judged line", () => {
    expect(judgedProblem(brief({ judged: "", done: "every hit lands within 50 ms" }))).toBeNull();
  });

  it("catches px and dB, and names each number once", () => {
    const why = judgedProblem(brief({ judged: "Judged: by eye\n\n", done: "the rim is 2px wider and 3 dB quieter, 2px at most" }))!;
    expect(why).toContain('"2px"');
    expect(why).toContain('"3 dB"');
    expect(why).toContain("every option shows");
    expect(why.match(/"2px"/g)).toHaveLength(1);
    expect(tolerances("±3dB, 60 fps, 10%, 440 Hz, 5 runs, 20 minutes")).toEqual(["±3dB", "60 fps", "10%", "440 Hz"]);
  });

  it("sees Judged: mid-line in an S paragraph brief (one line, as tiers.mjs writes it)", () => {
    const s = "# T9: x\n\nMake the hit land sooner in src/sound.ts. Judged: by ear. Done = every hit lands within 50 ms. Touches: src/sound.ts\n";
    expect(judgedBy(s)).toBe("ear");
    expect(judgedProblem(s)).toContain('"50 ms"');
    expect(judgedBy("# T9: x\n\nFix the Unjudged: by ear label. Done = it reads right.\n")).toBeNull();
  });

  it("names one number written two ways once, as first written", () => {
    const why = judgedProblem(brief({ done: "within 50 ms (50ms at worst), and 50 milliseconds after a seek" }))!;
    expect(why).toContain('"50 ms"');
    expect(why).not.toContain('"50ms"');
    expect(why).not.toContain("milliseconds\"");
  });

  it("reads only the Done = section, not Steps", () => {
    expect(judgedProblem(brief({ extra: "\nNot this: a 50 ms bar\n" }))).toBeNull();
  });

  it("takes the designer's words from quotes in a Target: paragraph that runs on", () => {
    expect(designerWords('Target: the card\n"fade over 200 ms"\n\nDesigner: softer\n')).toEqual(["fade over 200 ms", "softer"]);
  });
});

describe("ringmaster team", () => {
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("decided.md"), "# Decided\n");
    git("add", "-A"); git("commit", "-q", "-m", "x");
    const term = dir + "/term"; const rec = dir + "/term.args";
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
  });
  const team = (file: string) => spawnSync(BIN, ["team", "lev", "feature/t9", file], { env: teamEnv(PM), encoding: "utf8" });

  it("warns on a judged brief's number and starts the member anyway", { timeout: 30_000 }, () => {
    write(data("tasks/T9-x.md"), brief({ done: "every hit lands within 50 ms" }));
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.stderr).toContain('ringmaster team: warning: .ringmaster/tasks/T9-x.md: it\'s judged by ear (its Judged: line) and its Done = sets "50 ms"');
    expect(r.status, r.stderr).toBe(0);
    spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
  });

  it("says nothing for a judged brief without a number", { timeout: 30_000 }, () => {
    write(data("tasks/T9-x.md"), brief());
    const r = team(".ringmaster/tasks/T9-x.md");
    expect(r.stderr).not.toContain("judged by");
    expect(r.status, r.stderr).toBe(0);
    spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
  });
});
