// T877: the feedback-read rule (T817, core/tool-guard.mjs) holds for members too, on Claude, Codex and Antigravity: a
// call that reaches the intake is refused and counted; filing a report and naming the folder still pass. What counts as
// reaching it is feedback.test.ts's.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { codexGuard } from "../core/pm-codex.mjs";
import { BIN, CORE, ROOT, config, dir, env, read, repo, write } from "./helpers/harness";

const F = () => dir + "/s/feedback", R1 = () => F() + "/R-1.json";
const E = (extra: Record<string, string> = {}) => env({ RINGMASTER_STATE_ROOT: dir + "/s", RINGMASTER_SOURCE: repo, RINGMASTER_PC: "pc", ...extra });
const node = (args: string[], input: unknown, extra: Record<string, string>) => {
  const r = spawnSync("node", args, { input: JSON.stringify(input), env: E(extra), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout ? JSON.parse(r.stdout) : null;
};
/** The guard's reason for refusing a member's call, or "". */
const hook = (tool_name: string, tool_input: unknown, extra: Record<string, string> = { RINGMASTER_SLOT: "eng2" }) =>
  (node([CORE + "/tool-guard.mjs"], { hook_event_name: "PreToolUse", tool_name, tool_input, cwd: repo }, extra)?.hookSpecificOutput.permissionDecisionReason ?? "") as string;
const INTAKE = "feedback intake";

beforeEach(() => { config(); write(R1(), {}); write(repo + "/feedback/x.md", "x"); });

describe("a member and the feedback intake (T877)", () => {
  it.each([
    ["Read", () => ({ file_path: R1() })], ["Grep", () => ({ pattern: "x", path: F() })], ["Glob", () => ({ pattern: "*", path: F() })],
    ["Write", () => ({ file_path: R1(), content: "x" })], ["Edit", () => ({ file_path: R1(), old_string: "a", new_string: "b" })],
    ["MultiEdit", () => ({ file_path: R1(), edits: [] })], ["NotebookEdit", () => ({ notebook_path: F() + "/a.ipynb", new_source: "x" })],
    ["Bash", () => ({ command: `cat ${R1()}` })],
  ] as [string, () => unknown][])("refuses %s, counted as feedback-read by the member's name", (tool, input) => {
    expect(hook(tool, input())).toContain(INTAKE);
    const log = fs.readdirSync(repo + "/.ringmaster", { recursive: true }).map(f => path.join(repo, ".ringmaster", String(f))).filter(f => fs.statSync(f).isFile()).flatMap(f => fs.readFileSync(f, "utf8").split("\n"));
    const line = log.filter(l => l.includes('"feedback-read"'));
    expect(line).toHaveLength(1);
    expect(JSON.parse(line[0])).toMatchObject({ role: "member", who: "eng2" });
  });

  it("refuses a session with no slot or name too", () => {
    expect(hook("Read", { file_path: R1() }, {})).toContain(INTAKE);
  });

  it("lets everything else a member reads through", () => {
    for (const [t, i] of [["Read", { file_path: repo + "/feedback/x.md" }], ["Grep", { pattern: "feedback", path: repo }], ["Glob", { pattern: "**/*.md" }], ["Bash", { command: "cat feedback/x.md" }], ["Edit", { file_path: repo + "/feedback/x.md" }]] as [string, unknown][])
      expect(hook(t, i), t).toBe("");
  });

  it("lets a member name the folder in a commit message or a report", () => {
    expect(hook("Bash", { command: `git commit -m "reports go to ${F()}/ now"` })).toBe("");
    expect(hook("Bash", { command: `cat > note.md <<'X'\nsee ${R1()}\nX` })).toBe("");
    expect(hook("Write", { file_path: repo + "/note.md", content: `see ${R1()}` })).toBe("");
  });

  it("lets a member file a report, which lands", () => {
    const words = `the guard refused ${R1()}`;
    expect(hook("Bash", { command: `ringmaster feedback bug "${words}"` })).toBe("");
    const r = spawnSync("bash", [BIN, "feedback", "bug", words], { cwd: repo, env: E({ RINGMASTER_SLOT: "eng2" }), encoding: "utf8" });
    expect(r.stdout, r.stderr).toMatch(/^R-2: /);
    expect(read(F() + "/R-2.json")).toMatchObject({ session: "eng2", text: words });
  });

  it("sees a member's Read, Grep and Glob: they are in the members' matcher, with what was there", () => {
    const m = read(ROOT + "/core/settings/team-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher.split("|");
    expect(m.sort()).toEqual(["Agent", "Bash", "Edit", "Glob", "Grep", "Monitor", "MultiEdit", "NotebookEdit", "Read", "SendMessage", "Skill", "Write", "mcp__claude-in-chrome__browser_batch", "mcp__claude-in-chrome__navigate"]);
  });
});

it("holds for a member on Codex, whose only tools are the shell and patches", () => {
  const ask = (tool_name: string, command: string, workdir?: string) => node(["-e", `import(${JSON.stringify(CORE + "/pm-codex.mjs")}).then(m => console.log(JSON.stringify(m.codexGuard(JSON.parse(require("fs").readFileSync(0, "utf8")), process.env))))`],
    { tool_name, tool_input: { command, workdir }, cwd: repo }, { RINGMASTER_CODEX_NAME: "eng3" }).hookSpecificOutput?.permissionDecisionReason ?? "";
  expect(ask("Bash", `cat ${R1()}`)).toContain(INTAKE);
  expect(ask("apply_patch", `*** Begin Patch\n*** Update File: ${R1()}\n@@\n-a\n+b\n*** End Patch`)).toContain(INTAKE);
  expect(ask("Bash", "cat feedback/x.md")).toBe("");
  // a command's own folder, relative to the session's or not
  expect(ask("Bash", "cat feedback/R-1.json", dir + "/s")).toContain(INTAKE);
  expect(ask("Bash", "cat feedback/R-1.json", path.relative(repo, dir + "/s"))).toContain(INTAKE);
  expect(ask("Bash", "cat feedback/x.md", repo)).toBe("");
  for (const d of [F(), path.relative(repo, F())]) expect(ask("Bash", "ls", d), d).toContain(INTAKE);
  expect(ask("Bash", "ls", dir + "/s")).toBe("");
  // a .. after a link: the folder the system enters is dir/s, the words say the repo
  fs.mkdirSync(dir + "/s/other"); fs.symlinkSync(dir + "/s/other", repo + "/link");
  expect(ask("Bash", "cat feedback/R-1.json", repo + "/link/..")).toContain(INTAKE);
});

it("keeps the session's folder for the guard when a Codex command has its own, so the project's other rules still hold", () => {
  const seen: any[] = [];
  codexGuard({ tool_name: "Bash", tool_input: { command: "ls", workdir: "/tmp" }, cwd: repo }, {}, ((c: any) => { seen.push(c); return {}; }) as any);
  expect(seen).toMatchObject([{ tool_name: "Bash", tool_input: { command: "ls" }, cwd: repo }]);
});

it("holds for a member on Antigravity: its own reading tools, every file a patch names, and a command's own folder", () => {
  fs.mkdirSync(dir + "/s/other"); fs.symlinkSync(dir + "/s/other", repo + "/link");
  const agy = (name: string, args: unknown) => node([CORE + "/agy-member.mjs", "hook", "PreToolUse"], { hookEventName: "PreToolUse", toolCall: { name, args }, cwd: repo }, { RINGMASTER_AGY_NAME: "eng4" });
  for (const [n, a] of [["view_file", { AbsolutePath: R1() }], ["read_url_content", { Url: "file://" + R1() }], ["read_url_content", { Url: "FILE://localhost" + R1().replace("feedback", "f%65edback") }], ["list_dir", { DirectoryPath: F() }], ["grep_search", { SearchPath: dir + "/s", Query: "x" }], ["find_by_name", { SearchDirectory: F(), Pattern: "*" }],
    ["write_file", { Path: R1(), Content: "x" }], ["apply_patch", { patch: `*** Update File: a.txt\n*** Update File: ${R1()}` }], ["run_command", { CommandLine: "cat feedback/R-1.json", Cwd: dir + "/s" }], ["run_command", { CommandLine: "ls", Cwd: F() }], ["run_command", { CommandLine: "cat feedback/R-1.json", Cwd: repo + "/link/.." }], ["run_command", { CommandLine: "ls", Cwd: path.relative(repo, F()) }], ["run_command", { CommandLine: `cat ${R1()}` }]] as [string, unknown][])
    expect(agy(n, a), n).toMatchObject({ decision: "deny", reason: expect.stringContaining(INTAKE) });
  for (const [n, a] of [["view_file", { AbsolutePath: repo + "/feedback/x.md" }], ["list_dir", { DirectoryPath: repo }], ["read_url_content", { Url: "https://example.com/feedback/R-1.json" }], ["grep_search", { SearchPath: repo, Query: F() }], ["write_file", { Path: repo + "/n.md", Content: R1() }], ["write_file", { Path: repo + "/n.md", Content: `a patch:\n*** Update File: ${R1()}` }], ["run_command", { CommandLine: "ls", Cwd: dir + "/s" }], ["run_command", { CommandLine: "cat feedback/x.md", Cwd: repo }]] as [string, unknown][])
    expect(agy(n, a), n).toEqual({ decision: "allow" });
});

it("reads a patch's whole path on Antigravity, in a state folder with a space in its name too", () => {
  const root = dir + "/my state", r = root + "/feedback/R-1.json";
  write(r, {});
  const agy = (patch: string) => node([CORE + "/agy-member.mjs", "hook", "PreToolUse"], { hookEventName: "PreToolUse", toolCall: { name: "apply_patch", args: { patch } }, cwd: repo }, { RINGMASTER_AGY_NAME: "eng4", RINGMASTER_STATE_ROOT: root });
  for (const h of [`*** Update File: ${r}`, `*** Move to: ${r}\r`, `--- ${r}\t2026-12-22 10:00:00`, `+++ ${r}`]) expect(agy(`*** Update File: a.txt\n${h}\n@@`), h).toMatchObject({ decision: "deny", reason: expect.stringContaining(INTAKE) });
  expect(agy(`*** Update File: ${repo}/my notes.md\n@@`)).toEqual({ decision: "allow" });
});
