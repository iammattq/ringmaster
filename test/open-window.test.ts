// Windows without systemd (T271): core/open-window, the one window opener (a systemd unit with ghostty where systemd-run
// is, as before; a pid-file window where it isn't), and core/sessions.mjs's pid-file windows: registered, probed by pid
// and start time, listed, and closed (TERM to the group, KILL after). systemd-run and the terminal are stand-ins; the
// windows' commands are real processes (sleeps), so the close is checked on processes that really end.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string, bin: string;
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const json = (f: string, fallback: unknown = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const lines = (f: string) => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean); } catch { return []; } };
const until = (f: () => boolean, what: string) => { for (let i = 0; i < 100 && !f(); i++) spawnSync("sleep", ["0.05"]); if (!f()) throw new Error("timed out waiting for " + what); };
const alive = (pid: number) => { try { process.kill(pid, 0); return !/^Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]); } catch { return false; } };

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("SESSIONS_") && !k.startsWith("OPEN_WINDOW_")) e[k] = v;
  return {
    ...e, PATH: `${bin}:${process.env.PATH}`, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h",
    RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100",
    RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_SYSTEMCTL: dir + "/systemctl", SESSIONS_SEES: "1", ...extra,
  };
}
const open = (args: string[], extra: Record<string, string> = {}) => spawnSync(CORE + "/open-window", args, { env: env(extra), encoding: "utf8", cwd: dir });
const sessions = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/sessions.mjs", ...args], { env: env(extra), encoding: "utf8" });
/** systemd-run's arguments, one call per entry. */
const sdCalls = () => { try { return fs.readFileSync(dir + "/sd", "utf8").split("=====\n").filter(Boolean).map((c) => c.split("\n").filter(Boolean)); } catch { return []; } };

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "open-window-test-")));
  repo = dir + "/proj"; team = dir + "/proj-team"; state = dir + "/state"; bin = dir + "/bin";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs" });
  put(dir + "/machine.json", {});
  // stand-ins: systemd-run records its arguments; `term`, a terminal that runs its command (as a real one would: in a
  // session of its own, here the one core/detach.mjs gave it) and notes its folder; systemctl records each stop
  put(dir + "/systemd-run", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${dir}/sd\nprintf '=====\\n' >> ${dir}/sd\n`, 0o755);
  put(bin + "/term", `#!/bin/sh\npwd >> ${dir}/term-cwd\nexec "$@"\n`, 0o755);
  put(dir + "/systemctl", `#!/bin/sh\necho "$*" >> ${dir}/stops\n`, 0o755);
});
afterEach(() => {
  // anything a failed test left running
  for (const f of [state + "/windows", dir].flatMap((d) => { try { return fs.readdirSync(d).filter((x) => x.endsWith(".pid")).map((x) => `${d}/${x}`); } catch { return []; } })) {
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]);
    try { process.kill(-pid, "SIGKILL"); } catch {}
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("core/open-window: where systemd-run is, as before T271", () => {
  it("ghostty with --unit: the window under that unit, titled, in its folder; prints `unit <name>`", () => {
    const r = open(["--terminal", "ghostty", "--title", "proj-eng1 · b", "--cwd", repo, "--unit", "u1", "--pid-file", dir + "/w.pid", "--", "claude", "--name", "x y"], { OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" });
    expect([r.status, r.stdout, r.stderr]).toEqual([0, "unit u1\n", ""]);
    expect(sdCalls()).toEqual([["--user", "--quiet", "--collect", "--unit", "u1", `--working-directory=${repo}`, "ghostty", "--title=proj-eng1 · b", `--working-directory=${repo}`, "-e", "claude", "--name", "x y"]]);
    // no pid file under a unit: the unit is the handle
    expect(fs.existsSync(dir + "/w.pid")).toBe(false);
  });

  it("another terminal with --unit opens untracked (it may hand the window on), as team.sh did: `none`", () => {
    const r = open(["--terminal", "term", "--cwd", repo, "--unit", "u1", "--pid-file", dir + "/w.pid", "--", "sh", "-c", `echo ran > ${dir}/ran`], { OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" });
    expect([r.status, r.stdout]).toEqual([0, "none\n"]);
    until(() => fs.existsSync(dir + "/ran"), "the command");
    expect(sdCalls()).toEqual([]);
    expect(lines(dir + "/term-cwd")).toEqual([repo]);
    expect(fs.existsSync(dir + "/w.pid")).toBe(false);
  });

  it("--service: under the unit whatever the terminal, with its variables; --with-e puts -e before the command, as the board's Restart anyway always did", () => {
    const sd = { OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" };
    const r = open(["--service", "proj-pm-1", "--cwd", repo, "--env", "PATH=/a/bin:/usr/bin", "--terminal", "alacritty", "--with-e", "--", "/h/bin/ringmaster", "pm"], sd);
    expect([r.status, r.stdout]).toEqual([0, "unit proj-pm-1\n"]);
    open(["--service", "proj-pm-2", "--terminal", "xdg-terminal-exec", "--", "/h/bin/ringmaster", "pm"], sd);
    // ghostty takes its own -e, once, with or without it
    open(["--service", "proj-pm-3", "--cwd", repo, "--terminal", "ghostty", "--with-e", "--", "/h/bin/ringmaster", "pm"], sd);
    expect(sdCalls()).toEqual([
      ["--user", "--quiet", "--collect", "--unit", "proj-pm-1", `--working-directory=${repo}`, "--setenv=PATH=/a/bin:/usr/bin", "alacritty", "-e", "/h/bin/ringmaster", "pm"],
      ["--user", "--quiet", "--collect", "--unit", "proj-pm-2", `--working-directory=${dir}`, "xdg-terminal-exec", "/h/bin/ringmaster", "pm"],
      ["--user", "--quiet", "--collect", "--unit", "proj-pm-3", `--working-directory=${repo}`, "ghostty", `--working-directory=${repo}`, "-e", "/h/bin/ringmaster", "pm"],
    ]);
  });

  it("systemd-run's refusal comes back on stderr with its exit", () => {
    put(dir + "/systemd-run", "#!/bin/sh\necho 'Failed to start transient service unit: Unit u1 already exists.' >&2\nexit 1\n", 0o755);
    const r = open(["--service", "u1", "--terminal", "ghostty", "--", "x"], { OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Unit u1 already exists.");
    expect(r.stdout).toBe("");
  });

  it("refuses a call with no command, or with both --unit and --service", () => {
    expect(open(["--unit", "u"]).status).toBe(2);
    expect(open(["--unit", "u", "--service", "s", "--", "x"]).status).toBe(2);
  });
});

describe("without systemd-run: pid-file windows (T271)", () => {
  const NONE = { OPEN_WINDOW_SYSTEMD_RUN: "none", SESSIONS_PROBE: "" };

  it("--pid-file: the command writes its pid and start time first, in its folder; prints `pid <file>`; no pid file asked, `none`", () => {
    const f = state + "/windows/u1.pid";
    const r = open(["--terminal", "term", "--cwd", repo, "--unit", "u1", "--pid-file", f, "--", "sleep", "30"], NONE);
    expect([r.status, r.stdout]).toEqual([0, `pid ${f}\n`]);
    until(() => fs.existsSync(f) && /^\d+ \d+$/.test(fs.readFileSync(f, "utf8").trim()), "the pid file");
    const [pid, start] = fs.readFileSync(f, "utf8").trim().split(" ");
    // the file names the command itself (exec kept the pid), started where it was asked; the pid file is written before
    // the exec, so on a busy machine wait for the process to become the command (it reads sh -c until then)
    const argv = () => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").slice(0, 2); } catch { return []; } };
    until(() => argv()[0] === "sleep", "the pid to become the command");
    expect(argv()).toEqual(["sleep", "30"]);
    expect(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[19]).toBe(start);
    expect(fs.realpathSync(fs.readlinkSync(`/proc/${pid}/cwd`))).toBe(repo);
    process.kill(Number(pid), "SIGKILL");
    // a slot's window asks for none: nothing to find it by
    expect(open(["--terminal", "term", "--unit", "u2", "--", "true"], NONE).stdout).toBe("none\n");
    expect(sdCalls()).toEqual([]);
  });

  it("the registry records one, lists it with its pid, probes it open and closed, and close ends the window's whole group", () => {
    const tree = `${team}/eng1`;
    fs.mkdirSync(tree, { recursive: true });
    const f = state + "/windows/ringmaster-proj-eng1-1.pid";
    // the window: a shell (the wrapper) with a child in its group, and a node whose child left the group (detached: a
    // session of its own) but is still under the window
    const left = `require("child_process").spawn("sleep", ["301"], { detached: true, stdio: "ignore" }); setInterval(() => {}, 1e6)`;
    const cmd = `sleep 300 & node -e '${left}' & echo started > ${dir}/started; wait`;
    expect(open(["--terminal", "term", "--cwd", tree, "--unit", "ringmaster-proj-eng1-1", "--pid-file", f, "--", "sh", "-c", cmd], NONE).stdout).toBe(`pid ${f}\n`);
    until(() => fs.existsSync(dir + "/started"), "the window's command");
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]);
    expect(sessions(["add", "eng1", "ringmaster-proj-eng1-1", tree, "feature/x", "docs/tasks/X.md", "--pid-file", f], NONE).status).toBe(0);
    expect(json(state + "/sessions.json").members).toEqual([expect.objectContaining({ name: "eng1", unit: "ringmaster-proj-eng1-1", pidfile: f })]);
    // open, with no Claude in it yet: "claude exited" once past the start grace, so list says so
    const list = sessions(["list"], NONE).stdout;
    expect(list).toContain(`eng1\tringmaster-proj-eng1-1 (pid ${pid})\t${tree}\t`);
    expect(list).not.toContain("closed");
    // everything under the window: the group's, and the sleep that left it
    const under = () => { const out: number[] = []; for (let q = [pid]; q.length;) { const p = q.shift()!; const k = (spawnSync("pgrep", ["-P", String(p)], { encoding: "utf8" }).stdout ?? "").split("\n").filter(Boolean).map(Number); out.push(...k); q.push(...k); } return out; };
    until(() => under().length >= 3, "the window's processes");
    const kids = under();
    const sid = (p: number) => fs.readFileSync(`/proc/${p}/stat`, "utf8").split(") ")[1].split(" ")[3];
    expect(kids.some((k) => sid(k) !== sid(pid))).toBe(true);
    const r = sessions(["close", "eng1"], NONE);
    expect([r.status, r.stdout.trim()]).toEqual([0, "closed eng1 (ringmaster-proj-eng1-1)"]);
    expect(alive(pid)).toBe(false);
    for (const k of kids) expect(alive(k)).toBe(false);
    expect(fs.existsSync(f)).toBe(false);
    expect(json(state + "/sessions.json").members).toEqual([]);
    // systemctl is never asked about a pid-file window
    expect(lines(dir + "/stops")).toEqual([]);
    const ev = lines(state + "/agents.jsonl").map((l) => JSON.parse(l).event);
    expect(ev).toEqual(["session-open", "session-close"]);
  });

  it("close KILLs the group even once its leader is gone: a member that ignores TERM and isn't under the leader dies too", () => {
    const f = state + "/windows/w3.pid";
    // the leader (a sleep) dies on TERM; the other member ignores TERM and was reparented away (its parent exited), so
    // only the group reaches it
    const cmd = `(sh -c 'trap "" TERM; echo $$ > ${dir}/orphan; exec sleep 302' &); exec sleep 303`;
    expect(open(["--terminal", "term", "--unit", "w3", "--pid-file", f, "--", "sh", "-c", cmd], NONE).stdout).toBe(`pid ${f}\n`);
    until(() => fs.existsSync(dir + "/orphan") && /^\d+ \d+$/.test(fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : ""), "the window and its member");
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]), orphan = Number(fs.readFileSync(dir + "/orphan", "utf8"));
    until(() => fs.readFileSync(`/proc/${orphan}/cmdline`, "utf8").startsWith("sleep"), "the member's sleep");
    const ppid = (p: number) => Number(fs.readFileSync(`/proc/${p}/stat`, "utf8").split(") ")[1].split(" ")[1]);
    expect(ppid(orphan)).not.toBe(pid);
    const r = spawnSync("node", ["-e", `import(${JSON.stringify(CORE + "/sessions.mjs")}).then((m) => console.log(JSON.stringify(m.stopWindow(${JSON.stringify(f)}))))`], { env: env(NONE), encoding: "utf8" });
    expect(JSON.parse(r.stdout)).toEqual([pid]);
    until(() => !alive(pid) && !alive(orphan), "the whole group to end");
  });

  it("no start time from core/proc.mjs: no pid file and no command, and the window says why", () => {
    const f = state + "/windows/w4.pid";
    // a node whose proc.mjs start gives nothing (every other node call is the real one)
    const real = spawnSync("sh", ["-c", "command -v node"], { encoding: "utf8" }).stdout.trim();
    put(dir + "/nostart/node", `#!/bin/sh\ncase "$1:$2" in *proc.mjs:start) exit 1 ;; esac\nexec ${real} "$@"\n`, 0o755);
    put(bin + "/term", `#!/bin/sh\n"$@" 2>> ${dir}/term-err; echo "exit $?" >> ${dir}/term-err\n`, 0o755);
    const r = open(["--terminal", "term", "--unit", "w4", "--pid-file", f, "--", "touch", dir + "/ran"], { ...NONE, PATH: `${dir}/nostart:${bin}:${process.env.PATH}` });
    expect([r.status, r.stdout, r.stderr]).toEqual([0, `pid ${f}\n`, ""]);
    until(() => lines(dir + "/term-err").some((l) => l.startsWith("exit ")), "the window's command");
    expect(lines(dir + "/term-err")).toEqual([expect.stringMatching(/^open-window: no start time for pid \d+ from core\/proc\.mjs: not starting touch$/), "exit 1"]);
    expect(fs.existsSync(f)).toBe(false);
    expect(fs.existsSync(dir + "/ran")).toBe(false);
  });

  it("a window whose file isn't written yet is starting for the start grace, then gone; one whose pid was reused is closed", () => {
    const tree = `${team}/eng2`;
    fs.mkdirSync(tree, { recursive: true });
    const f = state + "/windows/w2.pid";
    expect(sessions(["add", "eng2", "w2", tree, "b", "t", "--pid-file", f], NONE).status).toBe(0);
    expect(sessions(["list"], NONE).stdout).toContain(`eng2\tw2 (pid not yet)\t${tree}\tclaude exited`);
    // past the grace with no file: gone, and the sweep drops it
    put(state + "/sessions.json", { members: json(state + "/sessions.json").members.map((m: object) => ({ ...m, started: Date.now() - 10 * 60_000 })) });
    expect(sessions(["list"], NONE).stdout).toContain("\tclosed");
    // a file naming a live pid with another start time: not this window (pid reuse), so it is closed, and nothing signalled
    put(f, `${process.pid} 1`);
    expect(sessions(["list"], NONE).stdout).toContain("\tclosed");
    const s = JSON.parse(sessions(["sweep"], NONE).stdout);
    expect(s.sessions).toEqual([expect.objectContaining({ name: "eng2", act: "gone" })]);
    expect(json(state + "/sessions.json").members).toEqual([]);
    expect(fs.existsSync(f)).toBe(false);
  });
});

describe("ringmaster team without systemd-run: a member opens as a pid-file window and closes (T271)", () => {
  it("team.sh registers it by its pid file; ringmaster close ends it", () => {
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    git("init", "-q", "-b", "main"); put(repo + "/.gitignore", "docs/\n"); git("add", "-A"); git("commit", "-q", "-m", "x");
    put(dir + "/machine.json", { terminal: "term" });
    // a stand-in claude that waits (its name is claude, as the real one's, under the window's sh)
    put(bin + "/claude", `#!/bin/sh\necho "$@" > ${dir}/claude-args\nsleep 300\n`, 0o755);
    const r = spawnSync("bash", [CORE + "/team.sh", "eng9", "feature/x", "-"], { env: env({ OPEN_WINDOW_SYSTEMD_RUN: "none", SESSIONS_PROBE: "" }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const [m] = json(state + "/sessions.json").members;
    expect(m).toMatchObject({ name: "eng9", tree: `${team}/eng9`, branch: "feature/x" });
    expect(m.unit).toMatch(/^ringmaster-proj-eng9-\d+$/);
    expect(m.pidfile).toBe(`${state}/windows/${m.unit}.pid`);
    until(() => fs.existsSync(dir + "/claude-args") && fs.existsSync(m.pidfile), "the member's claude");
    expect(fs.readFileSync(dir + "/claude-args", "utf8")).toContain("--name proj-eng9");
    const pid = Number(fs.readFileSync(m.pidfile, "utf8").split(" ")[0]);
    // its Claude has no status yet (no session file): close refuses without --force, as for a unit
    const busy = spawnSync(ROOT + "/bin/ringmaster", ["close", "eng9"], { env: env({ SESSIONS_PROBE: "" }), encoding: "utf8" });
    expect([busy.status, busy.stderr]).toEqual([1, expect.stringContaining("starting (no status yet)")]);
    const c = spawnSync(ROOT + "/bin/ringmaster", ["close", "eng9", "--force"], { env: env({ SESSIONS_PROBE: "" }), encoding: "utf8" });
    expect(c.status, c.stderr).toBe(0);
    expect(alive(pid)).toBe(false);
    expect(json(state + "/sessions.json").members).toEqual([]);
    expect(lines(dir + "/stops")).toEqual([]);
  });
});

describe("on a Mac: Ghostty through open -na (T272)", () => {
  // `open`, a stand-in: records its arguments, then does what LaunchServices and Ghostty would: runs the command after -e
  // in the --working-directory, from a bare environment (launchd's, not the caller's), in a session of its own, as a child
  // of that session's shell (Ghostty's /usr/bin/login and bash -c): so the command doesn't lead a process group unless it
  // makes itself one
  // Ghostty.app installed, in a stand-in Applications folder (without it, a Terminal.app window: T393, below)
  const MAC = () => ({ RINGMASTER_OS: "darwin", OPEN_WINDOW_OPEN: dir + "/open", OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run", SESSIONS_PROBE: "", OPEN_WINDOW_APPS: dir + "/Applications" });
  beforeEach(() => fs.mkdirSync(dir + "/Applications/Ghostty.app", { recursive: true }));
  beforeEach(() => put(dir + "/open", `#!/bin/sh
printf '%s\\n' "$@" > ${dir}/open-args
wd=""; while [ $# -gt 0 ]; do case "$1" in --working-directory=*) wd="\${1#*=}" ;; -e) shift; break ;; esac; shift; done
cd "$wd" && exec env -i HOME="$HOME" PATH=/usr/bin:/bin ${process.execPath} ${CORE}/detach.mjs sh -c '"$@"; :' sh "$@"
`, 0o755));

  it("a new Ghostty instance per window, titled, in its folder, quitting with its window; the PATH and --env carried in", () => {
    const f = state + "/windows/u1.pid";
    const r = open(["--title", "proj-eng1 · b", "--cwd", repo, "--unit", "u1", "--pid-file", f, "--env", "K=v w", "--", "sh", "-c", `echo "$K|$PATH" > ${dir}/ran; sleep 30`], MAC());
    expect([r.status, r.stdout, r.stderr]).toEqual([0, `pid ${f}\n`, ""]);
    // never systemd-run, even where there is one
    expect(sdCalls()).toEqual([]);
    const a = lines(dir + "/open-args");
    const path = env().PATH;
    expect(a.slice(0, 7)).toEqual(["-na", "Ghostty.app", "--args", "--title=proj-eng1 · b", `--working-directory=${repo}`, "--quit-after-last-window-closed=true", "--window-save-state=never"]);
    expect(a.slice(7, 11)).toEqual(["-e", "env", `PATH=${path}`, "K=v w"]);
    // then perl, making the wrapper a process-group leader (PM review), then the pid-file wrapper
    expect(a.slice(11, 14)).toEqual(["perl", "-e", expect.stringContaining("setpgrp(0, 0)")]);
    expect(a.slice(14, 17)).toEqual(["--", "sh", "-c"]);
    expect(a.at(-1)).toBe(`echo "$K|$PATH" > ${dir}/ran; sleep 30`);
    // the window's command ran with them, and wrote its pid file (node found on the carried PATH)
    until(() => fs.existsSync(dir + "/ran") && fs.existsSync(f) && /^\d+ \d+$/.test(fs.readFileSync(f, "utf8").trim()), "the window's command");
    expect(fs.readFileSync(dir + "/ran", "utf8")).toBe(`v w|${path}\n`);
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]);
    expect(fs.realpathSync(fs.readlinkSync(`/proc/${pid}/cwd`))).toBe(repo);
    // it leads a process group of its own, though its parent (the session's shell) leads the session's: so T271's close,
    // TERM to the pid file's group, ends it and what it started, and not the shell around it
    const stat = (p: number) => fs.readFileSync(`/proc/${p}/stat`, "utf8").replace(/^.*\) /, "").split(" ");
    const [, ppid, pgrp] = stat(pid).map(Number);
    expect(pgrp).toBe(pid);
    expect(Number(stat(ppid)[2])).not.toBe(pid);
    process.kill(-pid, "SIGKILL");
    until(() => !fs.existsSync(`/proc/${pid}`) || stat(pid)[0] === "Z", "the group killed");
  });

  it("without perl on the PATH the window still opens, the wrapper as before, with one warning (PM recheck)", () => {
    // everything in /usr/bin but perl, and node's own folder
    const bin = dir + "/noperl";
    fs.mkdirSync(bin);
    for (const t of fs.readdirSync("/usr/bin")) if (!t.startsWith("perl")) fs.symlinkSync("/usr/bin/" + t, `${bin}/${t}`);
    const PATH = `${bin}:${path.dirname(process.execPath)}`;
    expect(spawnSync("sh", ["-c", "command -v perl"], { env: { PATH } }).status).not.toBe(0);
    const f = state + "/windows/u2.pid";
    const r = open(["--cwd", repo, "--unit", "u2", "--pid-file", f, "--", "sleep", "30"], { ...MAC(), PATH });
    expect([r.status, r.stdout]).toEqual([0, `pid ${f}\n`]);
    expect(r.stderr).toBe("open-window: no perl on the PATH: the window's command won't lead a process group, so closing it may leave what it started running\n");
    const a = lines(dir + "/open-args");
    expect(a.slice(6, 9)).toEqual(["-e", "env", `PATH=${PATH}`]);
    expect(a.slice(9, 11)).toEqual(["sh", "-c"]);
    expect(a.slice(-2)).toEqual(["sleep", "30"]);
    until(() => fs.existsSync(f) && /^\d+ \d+$/.test(fs.readFileSync(f, "utf8").trim()), "the pid file");
    process.kill(Number(fs.readFileSync(f, "utf8").split(" ")[0]), "SIGKILL");
  });

  it("the leader takes its terminal's foreground too, so a command reading the terminal isn't stopped (SIGTTIN)", () => {
    // a real terminal (util-linux script), the command a child of the shell there, as under Ghostty's login and bash -c
    const r = spawnSync("script", ["-qec", `sh -c '${CORE}/open-window __leader sh -c "read x; echo got \\$x; ps -o pgid=,tpgid= -p \\$\\$"; :'`, "/dev/null"],
      { input: "hi\n", encoding: "utf8", timeout: 10_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("got hi");
    const [pgid, tpgid] = r.stdout.trim().split("\n").at(-1)!.trim().split(/\s+/);
    expect(tpgid).toBe(pgid);
  });

  it("ghostty is the terminal there when none is set (it's an app, not a command on the PATH); the PM's window as well", () => {
    expect(open(["--service", "proj-pm-1", "--cwd", repo, "--with-e", "--", "/h/bin/ringmaster", "pm"], { ...MAC(), PATH: "/usr/bin:/bin" }).stdout).toBe("none\n");
    const a = lines(dir + "/open-args");
    expect(a.slice(0, 3)).toEqual(["-na", "Ghostty.app", "--args"]);
    expect(a.slice(-4)).toEqual(["-e", "env", "PATH=/usr/bin:/bin", "/h/bin/ringmaster", "pm"].slice(-4));
    expect(a).not.toContain("--title=");
    expect(sdCalls()).toEqual([]);
  });

  it("with no Ghostty.app and no terminal set, Terminal.app runs the command from a .command script: its folder, PATH, --env and title (T393)", () => {
    // `open -a Terminal <script>`, a stand-in: records its arguments, then runs the script as Terminal.app would, from a
    // bare environment in a session of its own, its output kept (the title's escape)
    put(dir + "/open", `#!/bin/sh
printf '%s\\n' "$@" > ${dir}/open-args
cp "$3" ${dir}/script-copy
exec env -i HOME="$HOME" PATH=/usr/bin:/bin ${process.execPath} ${CORE}/detach.mjs sh -c 'bash "$0" > ${dir}/term-out 2>&1; :' "$3"
`, 0o755);
    const f = state + "/windows/u3.pid";
    const noGhostty = { ...MAC(), OPEN_WINDOW_APPS: dir + "/none" };
    const r = open(["--title", "proj-eng1 · b", "--cwd", repo, "--unit", "u3", "--pid-file", f, "--env", "K=v w", "--", "sh", "-c", `echo "$K|$PATH" > ${dir}/ran; sleep 30`], noGhostty);
    expect([r.status, r.stdout, r.stderr]).toEqual([0, `pid ${f}\n`, ""]);
    expect(sdCalls()).toEqual([]);
    const a = lines(dir + "/open-args");
    expect(a.slice(0, 2)).toEqual(["-a", "Terminal"]);
    expect(a[2]).toMatch(/\/open-window\.[^/]+\/window\.command$/);
    expect(fs.readFileSync(dir + "/script-copy", "utf8")).toContain("perl -e"); // the group leader, as with Ghostty
    until(() => fs.existsSync(dir + "/ran") && fs.existsSync(f) && /^\d+ \d+$/.test(fs.readFileSync(f, "utf8").trim()), "the window's command");
    expect(fs.readFileSync(dir + "/ran", "utf8")).toBe(`v w|${env().PATH}\n`);
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]);
    expect(fs.realpathSync(fs.readlinkSync(`/proc/${pid}/cwd`))).toBe(repo);
    expect(fs.readFileSync(dir + "/term-out", "utf8")).toContain("\x1b]0;proj-eng1 · b\x07");
    // the script removed itself (and its folder) as it started
    expect(fs.existsSync(path.dirname(a[2]))).toBe(false);
    process.kill(-pid, "SIGKILL");
    // Ghostty.app in ~/Applications is found too; a terminal set (--terminal ghostty) is kept, installed or not
    open(["--", "x"], { ...MAC(), OPEN_WINDOW_APPS: dir + "/none " + dir + "/Applications" });
    expect(lines(dir + "/open-args").slice(0, 2)).toEqual(["-na", "Ghostty.app"]);
    open(["--terminal", "ghostty", "--", "x"], noGhostty);
    expect(lines(dir + "/open-args").slice(0, 2)).toEqual(["-na", "Ghostty.app"]);
  });

  it("open's refusal comes back on stderr with its exit", () => {
    put(dir + "/open", "#!/bin/sh\necho 'Unable to find application named Ghostty' >&2\nexit 1\n", 0o755);
    const r = open(["--terminal", "ghostty", "--", "x"], MAC());
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Unable to find application named Ghostty");
    expect(r.stdout).toBe("");
  });
});
