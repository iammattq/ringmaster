// No two tracked paths differ only in case (T395): on a case-insensitive disk (a Mac) they are one file, and tsc and git break.
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("no two tracked files differ only in case", () => {
  // reads: .
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  const seen = new Map<string, string[]>();
  for (const f of files) seen.set(f.toLowerCase(), [...(seen.get(f.toLowerCase()) ?? []), f]);
  const clashes = [...seen.values()].filter((g) => g.length > 1);
  expect(clashes).toEqual([]);
});
