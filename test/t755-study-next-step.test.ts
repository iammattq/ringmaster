import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("both PM guides distinguish a study Good from authority to start work", () => {
  for (const page of ["board", "looks"]) {
    const guide = readFileSync(`playbook/pm/${page}.md`, "utf8");
    const rule = guide.split("\n").find(line => line.includes("standalone study look") && line.includes("Good"));
    expect(rule).toBeDefined();
    const section = guide.slice(guide.indexOf(rule!)).split("\n## ")[0];
    expect(section).toMatch(/ask once.*non-merge decide/i);
    expect(section).toMatch(/make a task.*save an idea.*leave it there/i);
    expect(section).toContain("no implementation");
  }
});

test("repeat delivery, explicit instructions and all three outcomes are covered", () => {
  const looks = readFileSync("playbook/pm/looks.md", "utf8");
  expect(looks).toMatch(/queue, ledger.*repeat delivery.*pending question.*explicit next step/);
  expect(looks).toContain("one linked task");
  expect(looks).toContain("only a linked idea");
  expect(looks).toContain("creates nothing and does not archive");
});
