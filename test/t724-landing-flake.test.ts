import { expect, it } from "vitest";
import { RERUN_MAX, rerunFiles } from "../core/pr.mjs";

// T722 landing.log, 02:18 UTC. The summary was on stdout and the FAIL on stderr.
const passed = "     \x1b[33m\x1b[2m✓\x1b[22m\x1b[39m no rerun when the suite also had unhandled errors\x1b[33m 322\x1b[2mms\x1b[22m\x1b[39m";
const summary = "\x1b[2m Test Files \x1b[22m \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m\x1b[2m | \x1b[22m\x1b[1m\x1b[32m443 passed\x1b[39m\x1b[22m\x1b[90m (444)\x1b[39m";
const failure = "\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m test/t669-response-paste-dom.test.ts\x1b[2m > \x1b[22ma long paste in the Respond box (T669)\x1b[2m > \x1b[22mbecomes a chip, not the cap's error; Send sends the typed words with it, and both leave the box";
const file = "test/t669-response-paste-dom.test.ts";

it("reruns the one failed file even with the slow passing test title in the output", () => {
  expect(rerunFiles([summary, failure].join("\n"), 1)).toEqual([file]);
  expect(rerunFiles([passed, summary, failure].join("\n"), 1)).toEqual([file]);
});

it("still refuses other failures, inconsistent counts, unrun exits and too many files", () => {
  const output = [passed, summary, failure].join("\n");
  for (const diagnostic of ["⎯ Unhandled Errors ⎯", "Unhandled Rejection", "Coverage threshold missed",
    "ERROR: Coverage for lines does not meet the global threshold"]) {
    expect(rerunFiles(output + "\n" + diagnostic, 1)).toEqual([]);
  }
  expect(rerunFiles(output.replace("1 failed", "2 failed"), 1)).toEqual([]);
  for (const code of [0, 76, 124, 126, 127, 130, null]) expect(rerunFiles(output, code)).toEqual([]);
  const many = Array.from({ length: RERUN_MAX + 1 }, (_, i) => ` FAIL test/f${i}.test.ts`);
  expect(rerunFiles(many.join("\n"), 1)).toEqual([]);
});
