// T345: the tool guard refuses the PM's file tools (Edit, Write, MultiEdit) on the board file (team-status.json) and on
// releases.json in the data folder, with the shell refusals' words and one line on repairs. Reading them, other files,
// and a member's edits go through; the PM's settings run the guard for Edit and MultiEdit.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, ROOT, repo, env, PM, data, write } from "./helpers/harness";
import { BOARD_BY_HAND, RELEASES_BY_HAND, REPAIR } from "../core/tool-guard.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const inputs = (file_path: string): Record<string, Record<string, unknown>> => ({
  Edit: { file_path, old_string: "a", new_string: "b" },
  Write: { file_path, content: "[]" },
  MultiEdit: { file_path, edits: [{ old_string: "a", new_string: "b" }] },
});
// the harness's scratch project has the config and the board already
const setup = () => write(data("releases.json"), []);

describe("T345: the PM's file tools on the board's files", () => {
  it("denies each tool on team-status.json and releases.json, with the shell words and the repair line", () => {
    setup();
    for (const [file, words] of [[data("team-status.json"), BOARD_BY_HAND], [data("releases.json"), RELEASES_BY_HAND]] as const)
      for (const [tool, input] of Object.entries(inputs(file))) expect(call(tool, input), `${tool} ${file}`).toBe(`${words}\n${REPAIR}`);
  });

  it("reads a relative path against the call's folder", () => {
    setup();
    expect(call("Edit", inputs(".ringmaster/releases.json").Edit)).toContain("Don't write releases.json by hand");
    expect(call("Write", inputs("team-status.json").Write, PM, data(""))).toContain("Don't write team-status.json by hand");
  });

  it("lets a Read of either through", () => {
    setup();
    for (const f of ["team-status.json", "releases.json"]) expect(call("Read", { file_path: data(f) })).toBe("");
  });

  it("lets the PM edit other files, and a releases.json outside the data folder", () => {
    setup();
    fs.mkdirSync(data("tasks/reports"), { recursive: true });
    fs.writeFileSync(data("tasks/T1-x.md"), "# T1"); // a brief new-task made: editing it is fine
    for (const f of [data("tasks/T1-x.md"), data("tasks/reports/T1.md"), data("decisions.json"), repo + "/elsewhere/releases.json", "/tmp/ringmaster/proj/pm/note.md"])
      for (const [tool, input] of Object.entries(inputs(f))) expect(call(tool, input), `${tool} ${f}`).toBe("");
  });

  it("lets a member edit them", () => {
    setup();
    for (const f of [data("team-status.json"), data("releases.json")])
      for (const [tool, input] of Object.entries(inputs(f))) expect(call(tool, input, {}), `${tool} ${f}`).toBe("");
  });

  it("the PM's settings run the guard for Edit, MultiEdit and Write", () => {
    const s = JSON.parse(fs.readFileSync(ROOT + "/core/settings/pm-settings.json", "utf8"));
    const m = s.hooks.PreToolUse.find((h: { hooks: { command: string }[] }) => h.hooks.some(x => x.command.includes("tool-guard.mjs"))).matcher.split("|");
    for (const tool of ["Edit", "MultiEdit", "Write"]) expect(m).toContain(tool);
  });
});
