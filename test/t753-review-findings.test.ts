import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe.each(["PM.md", "pm/review.md"])("review send-backs in %s", (file) => {
  const guide = readFileSync(new URL(`../playbook/${file}`, import.meta.url), "utf8")
    .replace(/\s+/g, " ");

  it("requires a focused reviewer check before adding a PM suspicion", () => {
    expect(guide).toContain("first review and on rechecks, send back only review findings the reviewer confirms");
    expect(guide).toContain("ask the reviewer to check that specific concern against the brief and evidence before seeking approval or replying");
    expect(guide).toContain("Include confirmed additions in the same send-back");
    expect(guide).toContain("Omit anything the reviewer rejects or cannot verify");
  });

  it("keeps failing checks together with defects and limits further rounds", () => {
    expect(guide).toContain("the reviewer's defects and any failing check go back together");
    expect(guide).toMatch(/minors \(naming, wording, small cleanups\) never make another round/i);
    expect(guide).toContain("The recheck covers only the fixes");
  });
});
