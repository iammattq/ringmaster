// Hidden members (T289): core/open-window --tmux runs a command in a detached tmux session instead of a window, and
// ringmaster team uses it for slots and role-named members when the machine's memberWindows is "hidden" (the default)
// and tmux is here. tmux is real (a server of the test's own); systemd-run and systemctl are stand-ins; the members'
// Claudes are stubs that wait.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string, bin: string, name: string, server: string;
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const json = (f: string, fallback: unknown = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const until = (f: () => boolean, what: string) => { for (let i = 0; i < 160 && !f(); i++) spawnSync("sleep", ["0.05"]); if (!f()) throw new Error("timed out waiting for " + what); };
const alive = (pid: number) => { try { process.kill(pid, 0); return !/^Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]); } catch { return false; } };
const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });
const sessionsOn = () => (tmux("list-sessions", "-F", "#{session_name}").stdout ?? "").split("\n").filter(Boolean);
const screen = (s: string) => tmux("capture-pane", "-p", "-t", `=${s}:`).stdout ?? "";

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|SESSIONS_|OPEN_WINDOW_|MACHINE_|CLAUDE|TMUX)/.test(k)) e[k] = v;
  return {
    ...e, PATH: `${bin}:${process.env.PATH}`, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h",
    RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100",
    RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_SYSTEMCTL: dir + "/systemctl", OPEN_WINDOW_SYSTEMCTL: dir + "/systemctl", ...extra,
  };
}
const open = (args: string[], extra: Record<string, string> = {}) => spawnSync(CORE + "/open-window", args, { env: env(extra), encoding: "utf8", cwd: dir });
const ringmaster = (args: string[], extra: Record<string, string> = {}) => spawnSync(ROOT + "/bin/ringmaster", args, { env: env(extra), encoding: "utf8" });
const teamSh = (args: string[], extra: Record<string, string> = {}) => spawnSync("bash", [CORE + "/team.sh", ...args], { env: env(extra), encoding: "utf8" });
/** systemd-run's calls (its arguments, one list per call). */
const sdCalls = () => { try { return fs.readFileSync(dir + "/sd", "utf8").split("=====\n").filter(Boolean).map((c) => c.split("\n").filter(Boolean)); } catch { return []; } };
const NO_SD = { OPEN_WINDOW_SYSTEMD_RUN: "none" };
const SD = () => ({ OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" });

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hidden-test-")));
  // the project's name makes its tmux server's (ringmaster-<name>): one of this test's own
  name = "hid" + path.basename(dir).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
  server = "ringmaster-" + name;
  repo = dir + "/proj"; team = dir + "/proj-team"; state = dir + "/state"; bin = dir + "/bin";
  put(repo + "/.ringmaster/config.json", { name, dataDir: "docs", teamDir: "../proj-team" });
  put(dir + "/machine.json", {});
  // systemd-run: --help says it takes --expand-environment; a call records its arguments and runs the command after --
  // (as --scope does: in place); systemctl: every unit is active, and a stop is recorded
  put(dir + "/systemd-run", `#!/bin/sh\n[ "$1" = --help ] && { echo '  --expand-environment=BOOL'; exit 0; }\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${dir}/sd\nprintf '=====\\n' >> ${dir}/sd\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"\n`, 0o755);
  put(dir + "/systemctl", `#!/bin/sh\ncase "$*" in *" stop "*) echo "$*" >> ${dir}/stops ;; *ActiveState*) echo active ;; esac\n`, 0o755);
  // a terminal stand-in, for windows: notes it ran
  put(bin + "/term", `#!/bin/sh\necho "$*" >> ${dir}/term-runs\nexec "$@"\n`, 0o755);
});
afterEach(() => {
  spawnSync("tmux", ["-L", server, "kill-server"]);
  fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
  for (const f of [state + "/windows"].flatMap((d) => { try { return fs.readdirSync(d).map((x) => `${d}/${x}`); } catch { return []; } })) {
    try { process.kill(-Number(fs.readFileSync(f, "utf8").split(" ")[0]), "SIGKILL"); } catch {}
  }
  spawnSync("pkill", ["-f", dir + "/bin/"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("core/open-window --tmux", () => {
  it("without systemd-run: a detached session on the server, in its folder, titled, with this process's environment (not the server's); `pid <file>`", () => {
    // the server first started by someone with another environment
    expect(open(["--tmux", server, "first", "--", "sleep", "60"], { ...NO_SD, WHO: "the server's first caller" }).status).toBe(0);
    const f = dir + "/w.pid";
    const r = open(["--tmux", server, `${name}-eng1`, "--title", "eng1 · b", "--cwd", repo, "--env", "X=1", "--pid-file", f, "--", "sh", "-c", 'echo "who=$WHO x=$X in $(pwd) tmux=${TMUX:-none}"; sleep 60'], { ...NO_SD, WHO: "me" });
    expect([r.status, r.stdout, r.stderr]).toEqual([0, `pid ${f}\n`, ""]);
    expect(sessionsOn().sort()).toEqual(["first", `${name}-eng1`].sort());
    until(() => screen(`${name}-eng1`).includes("who="), "the command's line");
    expect(screen(`${name}-eng1`)).toContain(`who=me x=1 in ${repo} tmux=none`);
    expect(tmux("list-windows", "-t", `=${name}-eng1`, "-F", "#{window_name}").stdout.trim()).toBe("eng1 · b");
    // the pid file names the pane's process, which leads its own group
    until(() => fs.existsSync(f), "the pid file");
    const pid = Number(fs.readFileSync(f, "utf8").split(" ")[0]);
    expect(tmux("list-panes", "-t", `=${name}-eng1`, "-F", "#{pane_pid}").stdout.trim()).toBe(String(pid));
    expect(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[2]).toBe(String(pid));
    // the environment's file is gone once the pane has read it
    expect(fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith("open-window-env.")).length).toBeLessThan(50);
  });

  it("with systemd-run: the command in a scope of its own (no expansion of $NAMEs), the server in another; `unit <name>.scope`", () => {
    const r = open(["--tmux", server, `${name}-eng1`, "--unit", "u1", "--pid-file", dir + "/w.pid", "--", "sh", "-c", 'echo "a $1"; sleep 60', "x", "$HOME"], SD());
    expect([r.status, r.stdout, r.stderr]).toEqual([0, "unit u1.scope\n", ""]);
    // the server's scope, then (from inside the pane) the member's
    until(() => sdCalls().length === 2, "the member's scope");
    const calls = sdCalls();
    expect(calls[0].slice(0, 6)).toEqual(["--user", "--scope", "--quiet", "--collect", "--expand-environment=no", "--unit"]);
    expect(calls[0][6]).toMatch(new RegExp(`^${server}-tmux-\\d+-\\d+$`));
    expect(calls[0].slice(7, 11)).toEqual(["--", "tmux", "-L", server]);
    expect(calls[1]).toEqual(["--user", "--scope", "--quiet", "--collect", "--expand-environment=no", "--unit", "u1.scope", "--", "sh", "-c", 'echo "a $1"; sleep 60', "x", "$HOME"]);
    until(() => screen(`${name}-eng1`).includes("a "), "the command's line");
    expect(screen(`${name}-eng1`)).toContain("a $HOME");
    // a unit is the handle: no pid file
    expect(fs.existsSync(dir + "/w.pid")).toBe(false);
    // a second session on the running server: no second server scope
    expect(open(["--tmux", server, `${name}-eng2`, "--unit", "u2", "--", "sleep", "60"], SD()).stdout).toBe("unit u2.scope\n");
    until(() => sdCalls().length === 3, "the second scope");
    expect(sdCalls()[2]).toContain("u2.scope");
  });

  it("refuses a session that already runs (exit 1), and without tmux exits 3", () => {
    expect(open(["--tmux", server, "s", "--", "sleep", "60"], NO_SD).status).toBe(0);
    const again = open(["--tmux", server, "s", "--", "sleep", "60"], NO_SD);
    expect([again.status, again.stderr]).toEqual([1, expect.stringContaining(`a tmux session s already runs on ${server}`)]);
    const none = open(["--tmux", server, "t", "--", "sleep", "60"], { ...NO_SD, OPEN_WINDOW_TMUX: "none" });
    expect([none.status, none.stderr]).toEqual([3, expect.stringContaining("no tmux here")]);
  });
});

describe("ringmaster team with hidden members", () => {
  function project() {
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    git("init", "-q", "-b", "main"); put(repo + "/.gitignore", "docs/\n"); git("add", "-A"); git("commit", "-q", "-m", "x");
    // a stand-in claude: notes its arguments and folder, then waits
    put(bin + "/claude", `#!/bin/sh\necho "$PWD $*" >> ${dir}/claude-runs\necho "claude here"\nsleep 300\n`, 0o755);
  }
  const runs = () => { try { return fs.readFileSync(dir + "/claude-runs", "utf8").split("\n").filter(Boolean); } catch { return []; } };

  it("a role-named member: no window, its tmux session runs the Claude; registered with it; close (refused busy, then --force) ends it", () => {
    project();
    put(dir + "/machine.json", { terminal: "term" });
    const r = teamSh(["eng9", "feature/x", "-"], NO_SD);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`hidden: tmux -L ${server} attach -t ${name}-eng9`);
    expect(fs.existsSync(dir + "/term-runs")).toBe(false);
    expect(sessionsOn()).toEqual([`${name}-eng9`]);
    const [m] = json(state + "/sessions.json").members;
    expect(m).toMatchObject({ name: "eng9", tree: `${team}/eng9`, branch: "feature/x", tmux: { server, session: `${name}-eng9` } });
    expect(m.pidfile).toBe(`${state}/windows/${m.unit}.pid`);
    until(() => runs().length === 1 && fs.existsSync(m.pidfile), "the member's claude");
    expect(runs()[0]).toContain(`${team}/eng9 `);
    expect(runs()[0]).toContain(`--name ${name}-eng9`);
    until(() => screen(`${name}-eng9`).includes("claude here"), "its screen");
    const busy = ringmaster(["close", "eng9"]);
    expect([busy.status, busy.stderr]).toEqual([1, expect.stringContaining("starting (no status yet)")]);
    const pid = Number(fs.readFileSync(m.pidfile, "utf8").split(" ")[0]);
    const c = ringmaster(["close", "eng9", "--force"]);
    expect(c.status, c.stderr).toBe(0);
    expect(alive(pid)).toBe(false);
    expect(sessionsOn()).toEqual([]);
    expect(json(state + "/sessions.json").members).toEqual([]);
  });

  it("with systemd-run, the member runs in its scope, registered by it; close stops the scope and the session goes", () => {
    project();
    const r = teamSh(["eng9", "feature/x", "-"], SD());
    expect(r.status, r.stderr).toBe(0);
    const [m] = json(state + "/sessions.json").members;
    expect(m.unit).toMatch(new RegExp(`^ringmaster-${name}-eng9-\\d+\\.scope$`));
    expect(m.pidfile).toBeUndefined();
    expect(m.tmux).toEqual({ server, session: `${name}-eng9` });
    until(() => runs().length === 1, "the member's claude");
    // the stand-in systemctl can't end a scope: the session is ended by the close itself
    const c = ringmaster(["close", "eng9", "--force"]);
    expect(c.status, c.stderr).toBe(0);
    expect(fs.readFileSync(dir + "/stops", "utf8")).toContain(`--user stop ${m.unit}`);
    expect(sessionsOn()).toEqual([]);
  });

  it("a slot (SLOT=1): the loop runs hidden, takes the assignment, and close ends only its Claude; CONTINUE=1 resumes it there", () => {
    project();
    const r = teamSh(["eng9", "feature/x", "-"], { ...NO_SD, SLOT: "1", SLOT_CHECK_S: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("its slot, opened now, hidden");
    const [m] = json(state + "/sessions.json").members;
    expect(m).toMatchObject({ name: "eng9", slot: true, tmux: { server, session: `${name}-eng9` } });
    until(() => runs().length === 1, "the slot's claude");
    until(() => screen(`${name}-eng9`).includes("claude here"), "its screen");
    const c = ringmaster(["close", "eng9", "--force"]);
    expect(c.status, c.stderr).toBe(0);
    expect(c.stdout).toContain("its window stays, free");
    until(() => screen(`${name}-eng9`).includes("· free"), "the slot to read free");
    expect(sessionsOn()).toEqual([`${name}-eng9`]);
    // the next start goes to the same loop: no second session
    const again = teamSh(["eng9", "feature/x", "-"], { ...NO_SD, SLOT: "1", CONTINUE: "1" });
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("(in its slot)");
    until(() => runs().length === 2, "the resumed claude");
    expect(runs()[1]).toContain("--resume");
    expect(sessionsOn()).toEqual([`${name}-eng9`]);
  }, 30_000);

  it('memberWindows "windows" opens a window as before, and so does a machine with no tmux (with a line saying so)', () => {
    project();
    put(dir + "/machine.json", { terminal: "term", memberWindows: "windows" });
    const r = teamSh(["eng9", "feature/x", "-"], NO_SD);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("hidden:");
    until(() => fs.existsSync(dir + "/term-runs"), "the window");
    expect(sessionsOn()).toEqual([]);
    expect(json(state + "/sessions.json").members[0].tmux).toBeUndefined();
    expect(ringmaster(["close", "eng9", "--force"]).status).toBe(0);

    fs.rmSync(dir + "/term-runs");
    put(dir + "/machine.json", { terminal: "term" });
    const n = teamSh(["eng9", "feature/x", "-"], { ...NO_SD, OPEN_WINDOW_TMUX: "none" });
    expect(n.status, n.stderr).toBe(0);
    expect(n.stderr).toContain("no tmux here, so eng9 opens in a window (ringmaster doctor installs tmux)");
    until(() => fs.existsSync(dir + "/term-runs"), "the window");
    expect(sessionsOn()).toEqual([]);
  });
});
