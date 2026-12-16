import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each(["PM.md", "pm/team.md"])("resolves checkable stop conditions before queuing work in %s", (file) => {
  const guide = readFileSync(new URL(`../playbook/${file}`, import.meta.url), "utf8")
    .replace(/\s+/g, " ");

  expect(guide).toContain("Before queuing work, verify every fact in `Stop if:` that you can check while writing the brief");
  expect(guide).toContain("Use the answer to revise the brief and remove the resolved condition");
  expect(guide).toContain("Keep `Stop if:` for unknowns and decisions the member must report during implementation");
});
