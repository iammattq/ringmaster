import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe.each(["pm/review.md"])("review send-backs in %s", (file) => {
  const guide = readFileSync(new URL(`../playbook/${file}`, import.meta.url), "utf8")
    .replace(/\s+/g, " ");

  it("requires a focused reviewer check of a PM suspicion", () => {
    expect(guide).toContain("send back only findings that hold");
    expect(guide).toContain("If you suspect another defect, have the reviewer check that one point first");
  });

  it("keeps failing checks together with defects and limits further rounds", () => {
    expect(guide).toContain("defects and any failing check go together in one");
    expect(guide).toMatch(/minors \(naming, wording, small cleanups\) never make another round/i);
  });
});
