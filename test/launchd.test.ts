// The board, previews and watchdog as launchd agents on macOS (T272, core/launchd.mjs): the plists generated and read
// back with Python's plistlib (the same format plutil reads), and launchctl's calls recorded by a stand-in, never run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { install, plist, plistPath, status, undoCommands, uninstall } from "../core/launchd.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, home: string, env: Record<string, string>;
const uid = process.getuid!();
/** A plist as Python's plistlib reads it. */
const parse = (text: string) => {
  const r = spawnSync("python3", ["-I", "-c", "import plistlib,sys,json; print(json.dumps(plistlib.loads(sys.stdin.buffer.read())))"], { input: text, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
};
/** launchctl's calls, one per line. */
const calls = () => { try { return fs.readFileSync(dir + "/calls", "utf8").split("\n").filter(Boolean); } catch { return []; } };
/** The stand-in: records each call; `print` answers from <dir>/loaded/<label> (absent: not loaded, exit 113); bootout
 *  removes that file. */
const standIn = (bootstrap = "exit 0") => {
  fs.writeFileSync(dir + "/launchctl", `#!/bin/sh
echo "$*" >> ${dir}/calls
case "$1" in
  print) f="${dir}/loaded/\${2##*/}"; [ -f "$f" ] && cat "$f" && exit 0; echo "Could not find service" >&2; exit 113 ;;
  bootout) rm -f "${dir}/loaded/\${2##*/}" ;;
  bootstrap) ${bootstrap} ;;
esac
exit 0
`);
  fs.chmodSync(dir + "/launchctl", 0o755);
};

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "launchd-test-")));
  home = dir + "/home";
  fs.mkdirSync(dir + "/loaded");
  env = { RINGMASTER_LAUNCHCTL: dir + "/launchctl" } as Record<string, string>;
  standIn();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the plists", () => {
  it("board and previews: the command at login, started again a second after it stops, with Homebrew's on its PATH and a log", () => {
    const h = `${home}/.local/share/ringmaster`;
    for (const name of ["board", "previews"]) {
      const p = parse(plist(name, { home, tools: "/n/bin:/p/bin", env }));
      expect(p).toEqual({
        Label: `com.ringmaster.${name}`,
        ProgramArguments: [`${h}/current/bin/ringmaster`, name],
        EnvironmentVariables: { PATH: "/n/bin:/p/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" },
        RunAtLoad: true,
        KeepAlive: true,
        // a sync's handover is quick: launchd's own default is 10 s
        ThrottleInterval: 1,
        StandardOutPath: `${h}/logs/${name}.log`,
        StandardErrorPath: `${h}/logs/${name}.log`,
      });
    }
  });

  it("watchdog: sync then watchdog every 5 minutes, as the timer's (RINGMASTER_SYNC_TIMER), a failed sync not stopping it", () => {
    const p = parse(plist("watchdog", { home: "/Users/a b", tools: "/opt/homebrew/bin", env }));
    const rm = "/Users/a b/.local/share/ringmaster/current/bin/ringmaster";
    expect(p).toMatchObject({
      Label: "com.ringmaster.watchdog",
      ProgramArguments: ["/bin/sh", "-c", `'${rm}' sync; exec '${rm}' watchdog`],
      EnvironmentVariables: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", RINGMASTER_SYNC_TIMER: "1" },
      StartInterval: 300,
      AbandonProcessGroup: true,
    });
    expect(p.KeepAlive).toBeUndefined();
    // the shell line runs both, with the path's space kept
    fs.mkdirSync(dir + "/x y/current/bin", { recursive: true });
    fs.writeFileSync(dir + "/x y/current/bin/ringmaster", `#!/bin/sh\necho "$1" >> ${dir}/ran\n[ "$1" = sync ] && exit 1\nexit 0\n`, { mode: 0o755 });
    const w = parse(plist("watchdog", { home, env })).ProgramArguments;
    const line = w[2].replaceAll(`${home}/.local/share/ringmaster`, `${dir}/x y`);
    expect(spawnSync(w[0], [w[1], line]).status).toBe(0);
    expect(fs.readFileSync(dir + "/ran", "utf8")).toBe("sync\nwatchdog\n");
  });

  it("escapes what XML needs to, and plistPath reads the PATH back", () => {
    const text = plist("board", { home: "/Users/a&b<c>", tools: "/t&u", env });
    const p = parse(text);
    expect(p.ProgramArguments[0]).toBe("/Users/a&b<c>/.local/share/ringmaster/current/bin/ringmaster");
    expect(plistPath(text)).toBe(p.EnvironmentVariables.PATH);
    expect(plistPath("<plist/>")).toBe("");
  });
});

describe("install and uninstall (launchctl a stand-in)", () => {
  it("writes the three plists and loads each into the user's GUI domain; again, unchanged and loaded, does nothing", () => {
    expect(install({ home, tools: "/n/bin", env })).toEqual(["watchdog: loaded", "board: loaded", "previews: loaded"]);
    const agents = `${home}/Library/LaunchAgents`;
    expect(fs.readdirSync(agents).sort()).toEqual(["com.ringmaster.board.plist", "com.ringmaster.previews.plist", "com.ringmaster.watchdog.plist"]);
    expect(fs.existsSync(`${home}/.local/share/ringmaster/logs`)).toBe(true);
    // each: bootout (none loaded: ignored), a print to see it's gone, enable, bootstrap with its plist
    const each = (n: string) => [`bootout gui/${uid}/com.ringmaster.${n}`, `print gui/${uid}/com.ringmaster.${n}`, `enable gui/${uid}/com.ringmaster.${n}`, `bootstrap gui/${uid} ${agents}/com.ringmaster.${n}.plist`];
    expect(calls()).toEqual(["watchdog", "board", "previews"].flatMap(each));
    // loaded now: a second install with the same tools leaves them be
    for (const n of ["watchdog", "board", "previews"]) fs.writeFileSync(`${dir}/loaded/com.ringmaster.${n}`, "state = running\n");
    fs.rmSync(dir + "/calls");
    expect(install({ home, tools: "/n/bin", env })).toEqual(["watchdog: as it was", "board: as it was", "previews: as it was"]);
    expect(calls().every(c => c.startsWith("print "))).toBe(true);
    // a changed PATH reloads them, so they start with what the plist now says
    fs.rmSync(dir + "/calls");
    install({ home, tools: "/m/bin", env });
    expect(calls().filter(c => !c.startsWith("print "))).toEqual(["watchdog", "board", "previews"].flatMap(n => each(n).filter(c => !c.startsWith("print "))));
    expect(plistPath(fs.readFileSync(`${agents}/com.ringmaster.board.plist`, "utf8")).split(":")[0]).toBe("/m/bin");
  });

  it("waits for a booted-out agent to go before loading it again, and retries a bootstrap that fails with 5 (PM review)", () => {
    // launchd, slow: after a bootout, print still finds the agent for 3 more calls; then the first bootstrap still fails
    // with 5 (Input/output error), as a real one does while the service hasn't quite gone
    fs.writeFileSync(dir + "/launchctl", `#!/bin/sh
echo "$*" >> ${dir}/calls
n=$(cat ${dir}/linger 2>/dev/null || echo 0)
case "$1" in
  bootout) echo 3 > ${dir}/linger; echo 1 > ${dir}/refuse ;;
  print) [ "$n" -gt 0 ] && { echo $((n - 1)) > ${dir}/linger; printf '\tstate = running\n'; exit 0; }; exit 113 ;;
  bootstrap)
    [ "$n" -gt 0 ] && { echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5; }
    [ -s ${dir}/refuse ] && { : > ${dir}/refuse; echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5; }
    exit 0 ;;
esac
exit 0
`);
    expect(install({ home, tools: "/n/bin", env })).toEqual(["watchdog: loaded", "board: loaded", "previews: loaded"]);
    const board = calls().filter(c => c.includes("com.ringmaster.board"));
    const agents = `${home}/Library/LaunchAgents`;
    // bootout, print until it's gone (3 still there, then not found), and a bootstrap retried once after the 5
    expect(board).toEqual([
      `bootout gui/${uid}/com.ringmaster.board`,
      ...Array(4).fill(`print gui/${uid}/com.ringmaster.board`),
      `enable gui/${uid}/com.ringmaster.board`,
      `bootstrap gui/${uid} ${agents}/com.ringmaster.board.plist`,
      `print gui/${uid}/com.ringmaster.board`,
      `bootstrap gui/${uid} ${agents}/com.ringmaster.board.plist`,
    ]);
  });

  it("a refused bootstrap stops the install with launchctl's words", () => {
    standIn("echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5");
    expect(() => install({ home, env })).toThrow("launchctl bootstrap com.ringmaster.watchdog failed: Bootstrap failed: 5: Input/output error");
  });

  it("uninstall unloads each and removes its plist", () => {
    install({ home, env });
    fs.rmSync(dir + "/calls");
    uninstall({ home, env });
    expect(calls()).toEqual(["watchdog", "board", "previews"].map(n => `bootout gui/${uid}/com.ringmaster.${n}`));
    expect(fs.readdirSync(`${home}/Library/LaunchAgents`)).toEqual([]);
  });

  it("the CLI: install prints what it did, status reads launchctl print", () => {
    const run = (...a: string[]) => spawnSync("node", [ROOT + "/core/launchd.mjs", ...a], { env: { ...process.env, ...env, HOME: home, RINGMASTER_HARNESS: "" }, encoding: "utf8" });
    expect(run("install", "/n/bin").stdout).toBe("watchdog: loaded\nboard: loaded\npreviews: loaded\n");
    expect(run("status", "board").stdout).toBe("not-loaded 0\n");
    fs.writeFileSync(`${dir}/loaded/com.ringmaster.board`, "gui/501/com.ringmaster.board = {\n\tactive count = 1\n\tstate = running\n\truns = 7\n\tlast exit code = 0\n}\n");
    expect(run("status", "board").stdout).toBe("running 7\n");
    expect(run("status", "nope").status).toBe(2);
  });
});

describe("status and the undo", () => {
  it("reads state and runs from launchctl print; not loaded is not-loaded 0", () => {
    expect(status("board", env)).toEqual({ state: "not-loaded", runs: 0 });
    fs.writeFileSync(`${dir}/loaded/com.ringmaster.board`, "\tstate = waiting\n\truns = 3\n");
    expect(status("board", env)).toEqual({ state: "waiting", runs: 3 });
  });

  it("the undo: each agent booted out, then its plist removed", () => {
    expect(undoCommands()).toEqual([
      "launchctl bootout gui/$(id -u)/com.ringmaster.watchdog", "launchctl bootout gui/$(id -u)/com.ringmaster.board", "launchctl bootout gui/$(id -u)/com.ringmaster.previews",
      "rm ~/Library/LaunchAgents/com.ringmaster.watchdog.plist ~/Library/LaunchAgents/com.ringmaster.board.plist ~/Library/LaunchAgents/com.ringmaster.previews.plist",
    ]);
  });
});
