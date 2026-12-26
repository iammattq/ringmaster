// T589 (D-pmstart): a lighter PM start. `ringmaster pm` starts Claude with the PM's settings plus, for that session only,
// the designer's own skills (<claude config>/skills) and user-enabled plugins off; claude.ai's synced skills and plugins
// off in core/settings/pm-settings.json itself. The doorbell (--plugin-dir), the hooks and Claude in Chrome stay;
// members' launch (team.sh, team-settings.json) is untouched. claude is a stand-in that notes its arguments.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const BIN = ROOT + "/bin/ringmaster";
const PM_SETTINGS = ROOT + "/core/settings/pm-settings.json";
let dir: string;
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const clean = () => { const e: Record<string, string> = {}; for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("TMUX") && k !== "CLAUDE_CONFIG_DIR") e[k] = v; return e; };
const skill = (cfg: string, folder: string, name?: string) =>
  put(`${cfg}/skills/${folder}/SKILL.md`, `---\n${name === undefined ? "" : `name: ${name}\n`}description: x\n---\n\nname: not-this\n`);

beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t589-"))); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** `ringmaster pm` off a terminal with a claude stand-in; returns claude's argv and the settings file it was given. */
function startPm(cfg: string, opts: { doorbell?: boolean } = {}) {
  const proj = dir + "/proj", h = dir + "/h", bin = dir + "/bin";
  put(proj + "/.ringmaster/config.json", { name: "proj" });
  if (!fs.existsSync(h)) { fs.mkdirSync(h); fs.symlinkSync(ROOT, h + "/current"); }
  if (opts.doorbell) put(h + "/doorbell-live/hooks/hooks.json", {});
  put(bin + "/claude", `#!/usr/bin/env bash\nnode -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' "${dir}/argv.json" "$@"\n`, 0o755);
  const env = { ...clean(), PATH: `${bin}:${process.env.PATH}`, HOME: dir + "/home", CLAUDE_CONFIG_DIR: cfg, RINGMASTER_PROJECT: proj, RINGMASTER_HARNESS: h, RINGMASTER_STATE: dir + "/state", RINGMASTER_NO_SYNC: "1", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_PM_TMUX_BIN: "none" };
  const r = spawnSync(BIN, ["pm"], { cwd: proj, env, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  const argv: string[] = read(dir + "/argv.json");
  const file = argv[argv.indexOf("--settings") + 1];
  return { argv, file, settings: read(file), stderr: r.stderr };
}

describe("core/settings/pm-settings.json", () => {
  const s = read(PM_SETTINGS);
  it("turns claude.ai's synced skills and plugins off, and its connectors (as before)", () => {
    expect(s.syncClaudeAiSkills).toBe(false);
    expect(s.syncClaudeAiPlugins).toBe(false);
    expect(s.disableClaudeAiConnectors).toBe(true);
  });
  it("keeps the PM's hooks", () => {
    expect(Object.keys(s.hooks).sort()).toEqual(["PermissionRequest", "PreCompact", "PreToolUse", "SessionStart", "Stop", "SubagentStop"]);
  });
  it("leaves the browser alone: nothing in it turns Chrome or the built-in skills off", () => {
    // only the tool guard's own matcher may name Chrome's tools (T1011): it reads their calls, and turns nothing off
    const rest = structuredClone(s);
    for (const h of rest.hooks.PreToolUse) if (h.hooks.length && h.hooks.every((x: any) => /\/core\/tool-guard\.mjs"$/.test(x.command))) delete h.matcher;
    expect(JSON.stringify(rest)).not.toMatch(/chrome/i);
    expect(s.disableBundledSkills).toBeUndefined();
    expect(s.disableAllHooks).toBeUndefined();
  });
});

describe("ringmaster pm: the designer's skills and plugins off for the PM's session only", () => {
  it("turns every personal skill off by its name, and every user-enabled plugin off; the rest of the PM's settings as they are", () => {
    const cfg = dir + "/cfg";
    skill(cfg, "animate", "animate");
    skill(cfg, "folder-name", "'impeccable'");
    skill(cfg, "no-name");
    put(cfg + "/skills/synced/.bucket-x", "");
    put(cfg + "/skills/stray.md", "");
    put(cfg + "/settings.json", { enabledPlugins: { "mattpocock-skills@official": true, "skill-creator@official": true, "figma@official": false }, skillOverrides: { animate: "on" } });
    const { argv, file, settings } = startPm(cfg, { doorbell: true });
    expect(file).toBe(dir + "/state/pm-settings.json");
    expect(settings.skillOverrides).toEqual({ animate: "off", impeccable: "off", "no-name": "off" });
    expect(settings.enabledPlugins).toEqual({ "mattpocock-skills@official": false, "skill-creator@official": false });
    const { skillOverrides, enabledPlugins, ...rest } = settings;
    expect(rest).toEqual(read(PM_SETTINGS));
    // the doorbell still loads, from its own --plugin-dir (enabledPlugins names installed plugins only); no --no-chrome
    expect(argv[argv.indexOf("--plugin-dir") + 1]).toBe(dir + "/h/doorbell-live");
    expect(argv).not.toContain("--no-chrome");
    expect(argv).not.toContain("--strict-mcp-config");
    expect(argv).not.toContain("--disable-slash-commands");
    // the designer's own files are untouched
    expect(read(cfg + "/settings.json").skillOverrides).toEqual({ animate: "on" });
  });

  it("with no skills folder or user settings: the PM's settings and empty lists; it still starts", () => {
    const { settings } = startPm(dir + "/empty");
    expect(settings.skillOverrides).toEqual({});
    expect(settings.enabledPlugins).toEqual({});
  });

  it("a broken user settings.json is skipped; a state folder it can't write: the plain file, and it says so", () => {
    const cfg = dir + "/cfg";
    put(cfg + "/settings.json", "{not json");
    skill(cfg, "jev", "jev");
    // a broken user settings.json is skipped, not fatal: the skills still go off
    expect(startPm(cfg).settings.skillOverrides).toEqual({ jev: "off" });
    // the state folder can't be written: the plain file
    fs.rmSync(dir + "/state", { recursive: true, force: true }); put(dir + "/state", "a file, not a folder");
    const proj = dir + "/proj", env = { ...clean(), PATH: `${dir}/bin:${process.env.PATH}`, CLAUDE_CONFIG_DIR: cfg, RINGMASTER_PROJECT: proj, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_NO_SYNC: "1", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_PM_TMUX_BIN: "none" };
    const r = spawnSync(BIN, ["pm"], { cwd: proj, env, encoding: "utf8" });
    expect(r.stderr).toContain("couldn't turn the designer's skills and plugins off");
    const argv: string[] = read(dir + "/argv.json");
    expect(argv[argv.indexOf("--settings") + 1]).toBe(ROOT + "/core/settings/pm-settings.json");
  });
});

describe("members are unchanged", () => {
  it("team.sh launches with its own team-settings.json, which turns no skill or plugin off", () => {
    const sh = fs.readFileSync(ROOT + "/core/team.sh", "utf8");
    expect(sh).toContain('hs="$harness/current/core/settings/team-settings.json"');
    expect(sh).not.toContain("pm-settings");
    const t = read(ROOT + "/core/settings/team-settings.json");
    for (const k of ["skillOverrides", "enabledPlugins", "syncClaudeAiSkills", "syncClaudeAiPlugins"]) expect(t[k]).toBeUndefined();
  });
});
