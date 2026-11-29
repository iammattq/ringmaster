// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): ringmaster install: the units.
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, dir, env, write } from "./helpers/harness";

describe("ringmaster install: the units", () => {
  it("puts the folders of this node and pnpm on the units' PATH; doctor says when a unit can't find one", { timeout: 120_000 }, () => {
    const src = dir + "/src", home = dir + "/home", bin = dir + "/bin";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    if (fs.existsSync(src + "/board")) { g("rm", "-rq", "board"); g("commit", "-qm", "no page to build"); }
    write(bin + "/systemctl", "#!/bin/sh\nexit 0\n");
    fs.chmodSync(bin + "/systemctl", 0o755);
    const e = { ...env({ RINGMASTER_HARNESS: "", RINGMASTER_CONFIG: "" }), HOME: home, PATH: bin + ":" + process.env.PATH };
    for (const k of ["RINGMASTER_HARNESS", "RINGMASTER_CONFIG"]) delete (e as Record<string, string>)[k];
    execFileSync(src + "/bin/ringmaster", ["install"], { env: e, encoding: "utf8", stdio: "pipe" });
    const unit = fs.readFileSync(home + "/.config/systemd/user/ringmaster-board.service", "utf8");
    // the timer's sync is marked (HF9: it doesn't wait for the board page)
    expect(fs.readFileSync(home + "/.config/systemd/user/ringmaster-watchdog.service", "utf8")).toMatch(/^Environment=RINGMASTER_SYNC_TIMER=1$/m);
    const dirs = /^Environment=PATH=(.*)$/m.exec(unit)![1].split(":");
    const which = (t: string) => path.dirname(execFileSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).trim());
    expect(dirs).toContain(which("node"));
    expect(dirs).toContain(which("pnpm"));
    // the previews service, from the same template
    const prev = fs.readFileSync(home + "/.config/systemd/user/ringmaster-previews.service", "utf8");
    expect(prev).toContain("ExecStart=%h/.local/share/ringmaster/current/bin/ringmaster previews");
    expect(prev).not.toContain("@TOOL_DIRS@");
    const doctor = () => execFileSync(home + "/.local/bin/ringmaster", ["doctor"], { env: { ...e, RINGMASTER_BOARD_PORT: "1" }, encoding: "utf8" });
    expect(doctor()).not.toContain("can't find");
    fs.writeFileSync(home + "/.config/systemd/user/ringmaster-board.service", unit.replace(/^Environment=PATH=.*$/m, "Environment=PATH=/nonexistent"));
    expect(doctor()).toContain("ringmaster-board.service can't find node or pnpm on its PATH");
  });

  it("on a Mac: launchd agents with the same PATH, no systemd units; doctor reads the agent and its plist (T272)", { timeout: 120_000 }, () => {
    const src = dir + "/src", home = dir + "/home", bin = dir + "/bin";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    if (fs.existsSync(src + "/board")) { g("rm", "-rq", "board"); g("commit", "-qm", "no page to build"); }
    // launchctl, a stand-in that records its calls (print finds an agent from its bootstrap to a bootout); systemctl, one
    // that must not be called
    write(bin + "/launchctl", `#!/bin/sh
echo "$*" >> ${dir}/launchctl-calls
case "$1" in
  print) [ -f "${dir}/loaded-\${2##*/}" ] || exit 113; printf '\tstate = running\n\truns = 1\n'; exit 0 ;;
  bootout) rm -f "${dir}/loaded-\${2##*/}" ;;
  bootstrap) f="\${3##*/}"; : > "${dir}/loaded-\${f%.plist}" ;;
esac
exit 0
`);
    write(bin + "/systemctl", `#!/bin/sh
echo "$*" >> ${dir}/systemctl-calls
exit 0
`);
    fs.chmodSync(bin + "/launchctl", 0o755); fs.chmodSync(bin + "/systemctl", 0o755);
    const e = { ...env({ RINGMASTER_HARNESS: "", RINGMASTER_CONFIG: "" }), HOME: home, PATH: bin + ":" + process.env.PATH, RINGMASTER_OS: "darwin" };
    for (const k of ["RINGMASTER_HARNESS", "RINGMASTER_CONFIG"]) delete (e as Record<string, string>)[k];
    execFileSync(src + "/bin/ringmaster", ["install"], { env: e, encoding: "utf8", stdio: "pipe" });
    const agents = home + "/Library/LaunchAgents";
    expect(fs.readdirSync(agents).sort()).toEqual(["com.ringmaster.board.plist", "com.ringmaster.previews.plist", "com.ringmaster.watchdog.plist"]);
    expect(fs.existsSync(home + "/.config/systemd/user")).toBe(false);
    expect(fs.existsSync(dir + "/systemctl-calls")).toBe(false);
    const uid = process.getuid!();
    expect(fs.readFileSync(dir + "/launchctl-calls", "utf8")).toContain(`bootstrap gui/${uid} ${agents}/com.ringmaster.board.plist`);
    const board = fs.readFileSync(agents + "/com.ringmaster.board.plist", "utf8");
    const dirs = /<key>PATH<\/key>\s*<string>([^<]*)<\/string>/.exec(board)![1].split(":");
    const which = (t: string) => path.dirname(execFileSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).trim());
    expect(dirs).toContain(which("node"));
    expect(dirs).toContain(which("pnpm"));
    expect(dirs).toContain("/opt/homebrew/bin");
    const doctor = () => execFileSync(home + "/.local/bin/ringmaster", ["doctor"], { env: { ...e, RINGMASTER_BOARD_PORT: "1" }, encoding: "utf8" });
    expect(doctor()).toMatch(/^board {5}service running; /m);
    expect(doctor()).not.toContain("can't find");
    fs.writeFileSync(agents + "/com.ringmaster.board.plist", board.replace(/(<key>PATH<\/key>\s*<string>)[^<]*/, "$1/nonexistent"));
    expect(doctor()).toContain("com.ringmaster.board can't find node or pnpm on its PATH");
  });
});
