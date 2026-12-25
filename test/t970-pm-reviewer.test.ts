// T970: the safety review is the PM's reviewer's, whoever built the card, and the merge check takes it with no decide.
// A made-up repo, the real commands, stand-ins for Claude and Codex.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codexPrompt, reviewerFor } from "../core/security-review.mjs";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string;
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const cmd = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { cwd: repo, encoding: "utf8", env: { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state",
    RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", CODEX_BIN: dir + "/codex", ...extra } });
};
const row = () => JSON.parse(fs.readFileSync(data("security-reviews.jsonl"), "utf8").trim().split("\n").at(-1)!);
/** The arguments the stand-in for `bin` was run with, or null when it wasn't. */
const argsOf = (bin: string): string[] | null => fs.existsSync(`${dir}/${bin}.json`) ? JSON.parse(fs.readFileSync(`${dir}/${bin}.json`, "utf8")) : null;
const setUp = (pm: string, author: string) => { put("settings.json", { pm: { harness: pm } }); put("taken.json", [{ id: "T1", tier: "H", agent: author }]); };
const merge = () => cmd("merge", ["t1-card", "D1", "--check"]);
const clear = () => cmd("security-review", ["T1", "--verdict", git("rev-parse", "HEAD"), "clear", "Read in full."], { RINGMASTER_PM: "1" });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t970-"));
  repo = path.join(dir, "proj");
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "x"); git("add", "."); git("commit", "-qm", "T1 work");
  put("decisions.json", { decide: [{ id: "D1", title: "Change permissions (T1)", branch: "t1-card", head: git("rev-parse", "HEAD"), kind: "feature" }] });
  put("decisions-answers.json", { D1: "Merge" });
  const save = (bin: string) => `#!${process.execPath}\nconst fs = require("fs"), a = process.argv.slice(2); fs.writeFileSync(${JSON.stringify(`${dir}/${bin}.json`)}, JSON.stringify(a));\n`;
  fs.writeFileSync(dir + "/codex", save("codex") + 'fs.writeFileSync(a[a.indexOf("--output-last-message") + 1], "No findings");\n', { mode: 0o755 });
  fs.writeFileSync(dir + "/claude", save("claude") + 'console.log(JSON.stringify({ is_error: false, total_cost_usd: 1, result: "No findings" }));\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("names each PM's reviewer", () => {
  expect(["claude", "codex", "agy"].map(reviewerFor)).toEqual(["claude", "codex", "codex"]);
});

describe("the PM's reviewer reads the card, and its clear verdict merges with no decide", () => {
  for (const [pm, author, provider] of [["claude", "claude", "claude"], ["claude", "codex", "claude"], ["claude", "agy", "claude"],
    ["codex", "claude", "codex"], ["codex", "codex", "codex"], ["agy", "claude", "codex"], ["agy", "agy", "codex"]])
    it(`${pm} PM, ${author}-built: ${provider}`, () => {
      setUp(pm, author);
      expect(merge().stderr).toContain(`missing ${provider} security review`);
      const r = cmd("security-review", ["T1"]);
      expect(r.status, r.stderr).toBe(0);
      expect(argsOf(provider === "claude" ? "codex" : "claude")).toBeNull();
      if (provider === "claude") expect(argsOf("claude")!.slice(0, 2)).toEqual(["-p", "/security-review"]);
      else expect(argsOf("codex")!.at(-1)).toBe(codexPrompt());
      expect(row()).toMatchObject({ author, provider });
      expect(row().decide).toBeUndefined();
      expect(merge().stderr).toContain("reviewer's verdict");
      expect(clear().status).toBe(0);
      const ok = merge();
      expect(ok.status, ok.stderr).toBe(0);
    });

  it("goes by the project's PM, not the session that runs it, and by Claude when none is set", () => {
    setUp("claude", "claude");
    fs.rmSync(data("settings.json"));
    expect(cmd("security-review", ["T1"], { RINGMASTER_PM_HARNESS: "codex" }).status).toBe(0);
    expect(row().provider).toBe("claude");
  });
});

/** Reviews the card under `then`'s PM and clears it, then gives the project to `now`'s. */
function reviewedUnder(then: string, author: string, now: string) {
  setUp(then, author);
  expect(cmd("security-review", ["T1"]).status).toBe(0);
  expect(clear().status).toBe(0);
  setUp(now, author);
}

it("a report made under the older rule still merges: Codex on Claude's work, Claude on the rest", () => {
  reviewedUnder("codex", "claude", "claude");
  expect(row().provider).toBe("codex");
  let ok = merge();
  expect(ok.status, ok.stderr).toBe(0);
  reviewedUnder("claude", "codex", "codex");
  expect(row().provider).toBe("claude");
  ok = merge();
  expect(ok.status, ok.stderr).toBe(0);
});

it("a report from neither rule is refused without the designer's decide", () => {
  reviewedUnder("codex", "codex", "claude"); // Codex on Codex's own work, under a Claude PM
  expect(row().provider).toBe("codex");
  expect(merge().stderr).toContain("missing claude security review");
  reviewedUnder("claude", "claude", "codex"); // Claude on Claude's own work, under a Codex PM
  expect(row().provider).toBe("claude");
  expect(merge().stderr).toContain("missing codex security review");
  // a decide the designer never answered is none
  fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...row(), decide: "D-T1sec" }) + "\n");
  expect(merge().stderr).toContain("which no longer counts");
});

it("a reviewer named on a decide counts only while that decide stands, also one the older rule would have chosen", () => {
  reviewedUnder("codex", "claude", "claude"); // Codex on Claude's work: fine with no decide
  expect(merge().status).toBe(0);
  fs.writeFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...row(), decide: "D-T1sec" }) + "\n");
  expect(merge().stderr).toContain("named on D-T1sec, which no longer counts");
});

it("a branch can't bring its own reviewer: Claude's run loads the user's settings only", () => {
  setUp("claude", "claude");
  expect(cmd("security-review", ["T1"]).status).toBe(0);
  const args = argsOf("claude")!;
  expect(args[args.indexOf("--setting-sources") + 1]).toBe("user");
  // nor write anything or start an MCP server when something in it steers the reviewer
  expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
  expect(args).toContain("--strict-mcp-config");
});
