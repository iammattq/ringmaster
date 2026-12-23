import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { STEP_TEST_LINE } from "../core/brief-checks.mjs";

it.each(["PM.md", "pm/team.md"])("resolves checkable stop conditions before queuing work in %s", (file) => {
  const guide = readFileSync(new URL(`../playbook/${file}`, import.meta.url), "utf8")
    .replace(/\s+/g, " ");

  expect(guide).toContain("Before queuing work, verify every fact in `Stop if:` that you can check while writing the brief");
  expect(guide).toContain("Use the answer to revise the brief and remove the resolved condition");
  expect(guide).toContain("Keep `Stop if:` for unknowns and decisions the member must report during implementation");
});

// T770: a port or removal tests as it goes, and a long brief is split
it.each(["brief-template.md", "pm/team.md"])("tells a port or removal card to test after each step, and splits a long brief, in %s", (file) => {
  const guide = readFileSync(new URL(`../playbook/${file}`, import.meta.url), "utf8")
    .replace(/\s+/g, " ");

  expect(guide).toContain(STEP_TEST_LINE);
  expect(guide).toContain("the red count jumps");
  expect(guide).toMatch(/more than 5 steps/i);
});
