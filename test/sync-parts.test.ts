// T245 (PM review v0.17.0, finding 3): `ringmaster sync` left eval/ out of the installed copy, so `ringmaster eval` failed
// with ENOENT from the install. Every top-level folder core/ reads from at run time (an import, a `new URL("../x")`, a
// path.resolve(here, "../../x") or `${here}/../x`) is one of the parts sync copies (bin/ringmaster's harness_parts).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const BIN = path.join(ROOT, "bin/ringmaster");

function mjs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? mjs(p) : e.name.endsWith(".mjs") ? [p] : [];
  });
}

/** Top-level folders (or files) outside core/ that a core/ module names by a relative path, with who names them. */
function readsFrom(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const tracked = new Set(execFileSync("git", ["-C", ROOT, "ls-tree", "--name-only", "HEAD"], { encoding: "utf8" }).split("\n").filter(Boolean));
  // reads: core
  for (const file of mjs(path.join(ROOT, "core"))) {
    const src = fs.readFileSync(file, "utf8").split("\n").filter(l => !/^\s*(\/\/|\*)/.test(l)).join("\n");
    for (const m of src.matchAll(/["'`](?:\$\{\w+\}\/)?((?:\.\.\/)+[A-Za-z][\w.-]*)/g)) {
      // `${here}/../x` is relative to the module's folder, as is a plain "../x"
      const target = path.relative(ROOT, path.resolve(path.dirname(file), m[1]));
      const top = target.split(path.sep)[0];
      if (target.startsWith("..") || top === "core" || !tracked.has(top)) continue;
      out.set(top, [...(out.get(top) ?? []), path.relative(ROOT, file)]);
    }
  }
  return out;
}

function syncParts(): string[] {
  const script = fs.readFileSync(BIN, "utf8");
  const fn = /^harness_parts\(\) \{[\s\S]*?^\}/m.exec(script)?.[0];
  expect(fn).toBeTruthy();
  return execFileSync("bash", ["-c", `${fn}\nharness_parts "$1" HEAD`, "parts", ROOT], { encoding: "utf8" }).split("\n").filter(Boolean);
}

describe("sync copies every folder core/ reads from", () => {
  it("finds the known readers (the walk works)", () => {
    const r = readsFrom();
    expect(r.get("eval")).toEqual(expect.arrayContaining(["core/eval/run.mjs", "core/eval/stub.mjs"]));
    expect([...r.keys()]).toEqual(expect.arrayContaining(["bin", "playbook", "board", "eval"]));
  });

  it("each is in sync's parts", () => {
    const parts = syncParts();
    expect(parts).toContain("core");
    const missing = [...readsFrom()].filter(([top]) => !parts.includes(top)).map(([top, by]) => `${top}/ (read by ${[...new Set(by)].join(", ")})`);
    expect(missing).toEqual([]);
  });
});
