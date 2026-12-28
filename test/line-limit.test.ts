// The harness's line limit (core/line-limit.json): core/, bin/ and playbook/ together may not grow past it, so adding
// means removing. Counted over the files git tracks, less data and pictures.
// reads: core bin playbook
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const limit = JSON.parse(fs.readFileSync(path.join(root, "core/line-limit.json"), "utf8")).lines as number;
const files = execFileSync("git", ["ls-files", "core", "bin", "playbook"], { cwd: root, encoding: "utf8" }).split("\n")
  .filter(f => f && !/\.(png|jpe?g|svg|json)$/.test(f) && fs.existsSync(path.join(root, f)));
const lines = files.reduce((n, f) => n + (fs.readFileSync(path.join(root, f), "utf8").match(/\n/g)?.length ?? 0), 0);

describe("the harness's line limit", () => {
  it("core/, bin/ and playbook/ stay within core/line-limit.json: remove lines, or ask the designer to raise it", () => {
    expect(lines, `${lines} lines, ${lines - limit} over the limit of ${limit}`).toBeLessThanOrEqual(limit);
  });
});
