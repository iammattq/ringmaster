// T511 (D-macfix2): no two tracked files in one folder may differ only in capitals. A Mac's disk ignores case, so an
// import of './Month' found board/src/metrics/month.ts before Month.tsx (TypeScript tries .ts first) and v0.37.0's Mac
// check failed: "Module './Month' has no exported member 'Month'". Linux never sees it, so this runs in the suite, on
// every pull request.
//
// A pair counts when both are code a bare import resolves (their stems differ only in capitals: month.ts, Month.tsx),
// or when their whole names differ only in capitals (README.md, readme.md: one file on a Mac). A stylesheet beside its
// component (Board.tsx, board.css) is imported with its extension, and a folder beside a file (PM.md, pm/) is no clash.
// Folders count too (review r1): two whose names differ only in capitals (src/Metrics/, src/metrics/) are one folder on
// a Mac, named with a trailing slash.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CODE = /\.(?:[cm]?[jt]sx?|json)$/i;
const stem = (n: string) => n.replace(/\.[^.]*$/, "") || n;

/** The pairs of paths in one folder that a Mac's case-blind disk mixes up, each "a and b" (a folder's with a "/"). */
function caseClashes(paths: string[]): string[] {
  // each folder's entries: its files, and the folders the paths go through (name -> is a folder)
  const byDir = new Map<string, Map<string, boolean>>();
  const add = (d: string, n: string, dir: boolean) => { const m = byDir.get(d) ?? new Map(); m.set(n, dir || (m.get(n) ?? false)); byDir.set(d, m); };
  for (const p of paths) {
    const parts = p.split("/");
    parts.forEach((n, i) => add(parts.slice(0, i).join("/") || ".", n, i < parts.length - 1));
  }
  const out: string[] = [];
  for (const [d, m] of byDir) {
    const names = [...m.keys()], full = (n: string) => path.posix.join(d, n) + (m.get(n) ? "/" : "");
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const [a, b] = [names[i], names[j]], files = !m.get(a) && !m.get(b);
      const sameName = a !== b && a.toLowerCase() === b.toLowerCase();
      const sameImport = files && CODE.test(a) && CODE.test(b) && stem(a) !== stem(b) && stem(a).toLowerCase() === stem(b).toLowerCase();
      if (sameName || sameImport) out.push(`${full(a)} and ${full(b)}`);
    }
  }
  return out;
}

const tracked = (cwd: string) => execFileSync("git", ["-C", cwd, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

describe("names that differ only in capitals (T511)", () => {
  it("the tree has none", () => {
    // reads: .
    const clashes = caseClashes(tracked(ROOT));
    expect(clashes, `a Mac reads each pair as one name; rename one:\n${clashes.join("\n")}`).toEqual([]);
  });

  it("a fixture pair fails, naming both paths", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t511-"));
    try {
      execFileSync("git", ["-C", dir, "init", "-q"]);
      for (const f of ["src/metrics/month.ts", "src/metrics/Month.tsx", "src/metrics/Metrics.tsx", "src/ly1/Board.tsx", "src/ly1/board.css", "docs/PM.md", "docs/pm/a.md"]) {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), "x\n");
      }
      execFileSync("git", ["-C", dir, "add", "-A"]);
      expect(caseClashes(tracked(dir))).toEqual(["src/metrics/Month.tsx and src/metrics/month.ts"]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("whole names differing only in capitals count whatever the kind", () => {
    expect(caseClashes(["README.md", "readme.md", "a/x.TS", "a/x.ts", "b/one.ts", "b/one.tsx"])).toEqual(["README.md and readme.md", "a/x.TS and a/x.ts"]);
  });

  it("folders differing only in capitals count, at any depth, and a folder beside a same-named file too (r1)", () => {
    expect(caseClashes(["src/Metrics/a.ts", "src/metrics/b.ts", "src/metrics/c.ts", "docs/PM.md", "docs/pm/a.md", "x/notes", "x/Notes/a.md"]))
      .toEqual(["src/Metrics/ and src/metrics/", "x/notes and x/Notes/"]);
  });
});
