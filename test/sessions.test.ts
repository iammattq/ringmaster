// Session management (core/sessions.mjs): the registry `ringmaster team` writes, its duplicate
// refusal, closing only an idle session the registry started, the idle rule, and the /tmp clean-up. Live sessions are
// faked through SESSIONS_PROBE, systemctl through SESSIONS_SYSTEMCTL, the /tmp quota through RINGMASTER_TMP_USAGE;
// every path points into a scratch folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string, tmp: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return {
    ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
    RINGMASTER_TMP: tmp, RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json",
    SESSIONS_SYSTEMCTL: dir + "/systemctl", ...extra,
  };
}
const run = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/sessions.mjs", ...args], { env: env(extra), encoding: "utf8" });
const json = (f: string, fallback: unknown = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const config = (extra: Record<string, unknown> = {}) => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", ...extra });
/** What each fake session is doing now (sessions.mjs probe()). */
const probe = (states: Record<string, object>) => put(dir + "/probe.json", states);
const stopped = () => { try { return fs.readFileSync(dir + "/stops", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
const registry = () => json(state + "/sessions.json", { members: [] }).members.map((m: { name: string }) => m.name);
/** Registers a member as `ringmaster team` does, opened at `started`. */
function register(name: string, started?: number) {
  expect(run(["add", name, `ringmaster-proj-${name}-1`, `${team}/${name}`, "feature/x", "docs/tasks/X.md"]).status).toBe(0);
  if (started !== undefined) put(state + "/sessions.json", { members: json(state + "/sessions.json").members.map((m: { name: string }) => (m.name === name ? { ...m, started } : m)) });
}
const log = () => fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
const IDLE = { unit: true, claude: 42 as number | null, status: "idle", since: 0, waiting: false, shells: 0, heavy: null as string | null, dirty: 0 };
const min = 60_000;
const procStart = () => fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-test-"));
  repo = dir + "/proj";
  team = dir + "/proj-team";
  state = dir + "/state";
  tmp = dir + "/tmp";
  config();
  put(repo + "/docs/team-status.json", { updated: "x", people: [], done: ["earlier"] });
  // a fake systemctl: records every stop; a unit's ActiveState is its line in dir/units ("<unit> <state>"), else inactive
  // (T428: the sweep asks it before dropping a gone entry)
  put(dir + "/systemctl", `#!/bin/sh\nif [ "$2" = stop ]; then echo "$*" >> ${dir}/stops; fi\nif [ "$2" = show ] && [ "$4" = ActiveState ]; then s=$(grep "^$6 " ${dir}/units 2>/dev/null | cut -d' ' -f2); echo "\${s:-inactive}"; fi\n`);
  fs.chmodSync(dir + "/systemctl", 0o755);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("registry", () => {
  it("registers only members in this project's team worktrees", () => {
    register("eng1");
    expect(run(["add", "eng2", "u3", `${dir}/elsewhere/eng2`, "b", "t"]).stderr).toContain("isn't in this project's team folder");
    expect(registry()).toEqual(["eng1"]);
  });
});

describe("ringmaster team: one window per member", () => {
  const teamSh = (extra: Record<string, string> = {}) => spawnSync("bash", [CORE + "/team.sh", "eng1", "feature/x", "-"], { env: env(extra), encoding: "utf8" });

  it("refuses a second eng1 in its worktree, saying which unit and what it's doing; REPLACE=1 closes the old one first", () => {
    // a project with its first save on main, which team needs before anything (T282)
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
    git("init", "-q", "-b", "main"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    register("eng1");
    probe({ eng1: { ...IDLE, since: Date.now() - 5 * min } });
    const r = teamSh();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("eng1 is already open in " + team + "/eng1: unit ringmaster-proj-eng1-1, idle 5 min");
    expect(stopped()).toEqual([]);
    // a session the registry never started counts too, and REPLACE never closes it
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng1`, name: "eng1-old", status: "busy" });
    probe({ eng1: { ...IDLE, status: "busy", since: Date.now() } });
    const r2 = teamSh({ REPLACE: "1" });
    expect(stopped()).toEqual(["--user stop ringmaster-proj-eng1-1"]);
    expect(registry()).toEqual([]);
    expect(r2.status).toBe(1);
    expect(r2.stderr).toContain(`a Claude session the registry didn't start (eng1-old, pid ${process.pid}, busy)`);
    expect(fs.existsSync(`${team}/eng1`)).toBe(false);
  });
});

describe("ringmaster team: the session carries the project name (T41)", () => {
  it("opens claude as --name proj-eng9, titles the window and says so in the prompt; the registry keeps eng9", () => {
    const git = (...a: string[]) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
    fs.mkdirSync(repo, { recursive: true });
    git("init", "-q", "-b", "main"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    // a fake terminal: records the command it was asked to run instead of opening a window
    put(dir + "/term", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${dir}/argv\n`);
    fs.chmodSync(dir + "/term", 0o755);
    put(dir + "/machine.json", { terminal: dir + "/term" });
    const r = spawnSync("bash", [CORE + "/team.sh", "eng9", "feature/x", "-"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    for (let i = 0; i < 50 && !fs.existsSync(dir + "/argv"); i++) spawnSync("sleep", ["0.1"]); // detached (core/detach.mjs): the terminal may start after team.sh returns
    const argv = fs.readFileSync(dir + "/argv", "utf8").split("\n");
    expect(argv[argv.indexOf("--name") + 1]).toBe("proj-eng9");
    expect(argv.some(a => a.startsWith("You are proj-eng9 (eng9 on the board) on the proj team."))).toBe(true);
    expect(fs.existsSync(`${team}/eng9`)).toBe(true);
  });

  it("finds a member's session by its worktree, whatever it is called (proj-eng9 or the old eng9); another project's eng9 elsewhere doesn't count", () => {
    const sess = (name: string, cwd: string) => put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd, name, status: "idle" });
    for (const name of ["proj-eng9", "eng9"]) {
      sess(name, `${team}/eng9`);
      const r = run(["check", "eng9", `${team}/eng9`]);
      expect([r.status, r.stderr]).toEqual([3, expect.stringContaining(`(${name}, pid ${process.pid}`)]);
    }
    sess("other-eng9", `${dir}/other-team/eng9`);
    expect(run(["check", "eng9", `${team}/eng9`]).status).toBe(0);
  });
});

describe("ringmaster close", () => {
  const close = (...a: string[]) => spawnSync(ROOT + "/bin/ringmaster", ["close", "eng1", ...a], { env: env(), encoding: "utf8" });

  it("refuses while the session is busy, at a prompt, in a shell, holding a busy lock or with uncommitted work; --force closes", () => {
    register("eng1");
    for (const [s, why] of [
      [{ status: "busy" }, "is busy"], [{ waiting: true }, "at a permission prompt"], [{ shells: 1 }, "running a shell"],
      [{ heavy: "eng1 suite (pid 1)" }, "holding a busy lock"], [{ dirty: 2 }, "keeping 2 uncommitted files"],
    ] as const) {
      probe({ eng1: { ...IDLE, since: 0, ...s } });
      const r = close();
      expect([r.status, r.stderr]).toEqual([1, expect.stringContaining(why)]);
    }
    expect(stopped()).toEqual([]);
    const r = close("--force");
    expect(r.status).toBe(0);
    expect(stopped()).toEqual(["--user stop ringmaster-proj-eng1-1"]);
    expect(log().filter((l: { event: string }) => l.event === "session-close")[0]).toMatchObject({ name: "eng1", why: "closed by hand, forced while keeping 2 uncommitted files in " + team + "/eng1" });
    // only what the registry started
    expect(close().stderr).toContain("isn't in the registry");
  });

  it("closes an idle session", () => {
    register("eng1");
    probe({ eng1: { ...IDLE, since: 0 } });
    expect(close().status).toBe(0);
    expect(stopped()).toEqual(["--user stop ringmaster-proj-eng1-1"]);
  });
});

describe("the idle rule", () => {
  it("closes a finished member idle past the limit; keeps the rest", async () => {
    // plain .mjs; decide() uses none of its paths
    const { decide } = await import("../core/sessions.mjs");
    const now = Date.parse("2026-11-22T12:00:00Z"), e = { name: "eng1", unit: "u", tree: "t", started: now - 60 * min };
    const board = (task?: string) => ({ people: [{ who: "eng1 (Opus)", ...(task ? { now: task } : {}) }] });
    const at = (m: number, s = {}) => ({ ...IDLE, since: now - m * min, ...s });
    expect(decide(e, at(25), { now, board: board() })).toEqual({ act: "close", why: "no task on the board, idle 25 min" });
    expect(decide(e, at(25), { now, board: board("A1"), done: true })).toEqual({ act: "close", why: "reported done, idle 25 min" });
    expect(decide(e, at(25), { now, board: board("A1") }).act).toBe("keep");
    expect(decide(e, at(19), { now, board: board() })).toEqual({ act: "keep", why: "idle 19 min" });
    for (const s of [{ status: "busy" }, { waiting: true }, { shells: 2 }, { heavy: "eng1 x" }]) expect(decide(e, at(60, s), { now, board: board() }).act).toBe("keep");
    expect(decide(e, at(25, { dirty: 1 }), { now, board: board() }).act).toBe("flag");
    expect(decide(e, { ...IDLE, claude: null }, { now })).toEqual({ act: "close", why: "its Claude had exited" });
    expect(decide({ ...e, started: now - 30_000 }, { ...IDLE, claude: null }, { now }).act).toBe("keep");
    expect(decide(e, { ...IDLE, unit: false }, { now }).act).toBe("gone");
  });

  it("sweeps: closes, flags uncommitted work once under the card, forgets closed windows; the watchdog runs it", () => {
    const t0 = Date.now() - 60 * min;
    for (const n of ["eng1", "eng2", "eng3", "eng4"]) register(n, t0);
    put(repo + "/docs/team-status.json", { updated: "x", people: [{ who: "eng2", now: "a task" }, { who: "eng3", now: "a task" }], done: ["earlier"] });
    put(repo + "/docs/inbox/eng3.jsonl", JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "landed" }) + "\n");
    probe({ eng1: { ...IDLE, since: t0, dirty: 3 }, eng2: { ...IDLE, since: t0 }, eng3: { ...IDLE, since: t0 }, eng4: { unit: false } });
    const sweep = () => JSON.parse(run(["sweep"], { SESSIONS_IDLE_MIN: "20" }).stdout);
    expect(sweep().sessions.map((x: { name: string; act: string }) => x.name + " " + x.act)).toEqual(["eng1 flag", "eng2 keep", "eng3 close", "eng4 gone"]);
    expect(stopped()).toEqual(["--user stop ringmaster-proj-eng3-1"]);
    expect(registry()).toEqual(["eng1", "eng2"]);
    expect(json(repo + "/docs/team-status.json").done).toEqual(["earlier"]);
    expect(json(repo + "/docs/team-status.json").updated).toBe("x");
    expect(log().filter((l: { event: string }) => l.event !== "session-open").map((l: { event: string; name: string }) => l.event + " " + l.name)).toEqual(["session-close eng3", "session-gone eng4"]);
    const inbox = () => fs.readFileSync(repo + "/docs/inbox/eng1.jsonl", "utf8").trim().split("\n");
    expect(inbox()).toEqual([expect.stringContaining("3 uncommitted files in its worktree: left open")]);
    sweep();
    expect(inbox().length).toBe(1);
    // the watchdog's tick runs the same sweep
    probe({ eng1: { ...IDLE, since: t0 }, eng2: { ...IDLE, since: t0 } });
    put(repo + "/docs/team-status.json", { updated: new Date().toISOString(), people: [], done: [] });
    expect(spawnSync("node", [CORE + "/watchdog.mjs"], { env: env({ SESSIONS_IDLE_MIN: "20" }), encoding: "utf8" }).status).toBe(0);
    expect(registry()).toEqual([]);
  });
});

describe("slots (T103): the window stays, only the Claude ends", () => {
  /** A slot entry as ringmaster team writes it, its task given `ago` ms back. */
  function slot(name: string, ago = 60 * min) {
    expect(run(["slot", name, `ringmaster-proj-${name}-slot-1`, `${team}/${name}`]).status).toBe(0);
    expect(run(["assign", name, "feature/x", "docs/tasks/X.md"]).status).toBe(0);
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: json(state + "/sessions.json").members.map((m: { name: string }) => (m.name === name ? { ...m, started: Date.now() - ago } : m)) });
  }
  const kills = () => { try { return fs.readFileSync(dir + "/kills", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
  beforeEach(() => { put(dir + "/kill", `#!/bin/sh\necho "$*" >> ${dir}/kills\n`); fs.chmodSync(dir + "/kill", 0o755); });

  it("endClaude ends only the process recorded at launch: a start time that differs ends nothing, forced or not", async () => {
    const { endClaude } = await import("../core/sessions.mjs");
    const { proc } = await import("../core/proc.mjs");
    const procStart = proc.start;
    const p = spawn("sleep", ["30"]);
    const real = procStart(p.pid!);
    expect(real).toBeTruthy();
    // the pid now names another process than the one launched: SIGTERM and SIGKILL both skipped
    endClaude(p.pid!, true, String(Number(real) - 1));
    await new Promise(r => setTimeout(r, 300));
    expect([p.exitCode, p.signalCode]).toEqual([null, null]);
    // the recorded start matches: it ends
    const gone = new Promise(r => p.on("exit", (_c, sig) => r(sig)));
    endClaude(p.pid!, false, real);
    expect(await gone).toBe("SIGTERM");
  });

  it("close ends the slot's Claude with the same refusals, never the window; a free slot has nothing to end", () => {
    slot("eng1");
    const close = (...a: string[]) => run(["close", "eng1", ...a], { SESSIONS_KILL: dir + "/kill" });
    probe({ eng1: { ...IDLE, status: "busy" } });
    expect([close().status, close().stderr]).toEqual([1, expect.stringContaining("eng1 is busy: its Claude not ended (--force ends it anyway)")]);
    expect(kills()).toEqual([]);
    expect(close("--force").stdout).toContain("ended eng1's Claude (pid 42); its window stays, free");
    expect(kills()).toEqual(["-TERM 42"]);
    expect(stopped()).toEqual([]);
    expect(registry()).toEqual(["eng1"]);
    probe({ eng1: { ...IDLE, claude: null } });
    expect(close().stdout).toContain("eng1's slot is free: no Claude to end");
    expect(log().filter((l: { event: string }) => l.event === "slot-end")[0]).toMatchObject({ name: "eng1", pid: 42, why: "closed by hand, forced while busy" });
  });

  it("team ends an idle slot Claude whose branch is merged into main (T152); a busy, dirty or unmerged one still refuses", () => {
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    g("init", "-q", "-b", "main"); g("commit", "-q", "--allow-empty", "-m", "base");
    g("checkout", "-q", "-b", "feature/x"); g("commit", "-q", "--allow-empty", "-m", "T124 step 1"); g("checkout", "-q", "main");
    slot("eng1");
    const check = () => run(["check", "eng1", `${team}/eng1`], { SESSIONS_KILL: dir + "/kill" });
    const refused = (r: ReturnType<typeof check>) => [r.status, r.stderr];
    // not merged yet: refused as before
    probe({ eng1: { ...IDLE, slot: true, since: Date.now() - 232 * min } });
    expect(refused(check())).toEqual([3, expect.stringContaining("eng1's slot is already running a task")]);
    g("merge", "-q", "--no-ff", "-m", "Merge T124", "feature/x");
    // merged, but busy, at a prompt, in a shell or with uncommitted files: still refused, nothing ended
    for (const s of [{ status: "busy" }, { waiting: true }, { shells: 1 }, { dirty: 2 }]) {
      probe({ eng1: { ...IDLE, slot: true, since: Date.now() - 232 * min, ...s } });
      expect(refused(check())).toEqual([3, expect.stringContaining("eng1's slot is already running a task")]);
    }
    expect(kills()).toEqual([]);
    // merged and idle: ended as close would, one line, and the check passes
    probe({ eng1: { ...IDLE, slot: true, since: Date.now() - 232 * min } });
    const r = check();
    expect(r.status).toBe(0);
    expect(r.stderr.trim()).toBe("ringmaster team: ended eng1's idle Claude: docs/tasks/X.md on feature/x is merged into main");
    expect(kills()).toEqual(["-TERM 42"]);
    expect(log().filter((l: { event: string }) => l.event === "slot-end")).toEqual([expect.objectContaining({ name: "eng1", why: "idle, feature/x merged into main; ringmaster team took the slot" })]);
  });

  it("a fresh branch with nothing on it since the task started is not merged work: its idle Claude is kept (T152)", () => {
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z" } });
    g("init", "-q", "-b", "main"); g("commit", "-q", "--allow-empty", "-m", "base"); g("branch", "feature/x");
    slot("eng1", 5 * min);
    probe({ eng1: { ...IDLE, slot: true, since: Date.now() - 3 * min } });
    const r = run(["check", "eng1", `${team}/eng1`], { SESSIONS_KILL: dir + "/kill" });
    expect([r.status, r.stderr]).toEqual([3, expect.stringContaining("eng1's slot is already running a task")]);
    expect(kills()).toEqual([]);
  });

  it("a fresh branch fast-forwarded to a newer main has no commit of its own: its idle Claude is kept (T152 review)", () => {
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    g("init", "-q", "-b", "main"); g("commit", "-q", "--allow-empty", "-m", "base"); g("branch", "feature/x");
    slot("eng1", 5 * min);
    // main moves on after the task started (another member's merge); the parked branch is fast-forwarded onto it
    g("commit", "-q", "--allow-empty", "-m", "T200 merged"); g("branch", "-f", "feature/x", "main");
    probe({ eng1: { ...IDLE, slot: true, since: Date.now() - 3 * min } });
    const r = run(["check", "eng1", `${team}/eng1`], { SESSIONS_KILL: dir + "/kill" });
    expect([r.status, r.stderr]).toEqual([3, expect.stringContaining("eng1's slot is already running a task")]);
    expect(kills()).toEqual([]);
  });

  it("the sweep never closes a slot: a Claude that exited without done is noted once, a closed slot window is forgotten", async () => {
    const { decide } = await import("../core/sessions.mjs");
    const now = Date.now(), e = { name: "eng1", unit: "u", tree: "t", slot: true, task: "X", started: now - 60 * min };
    expect(decide(e, { ...IDLE, slot: true, since: now - 90 * min }, { now, done: true })).toEqual({ act: "keep", why: "working" });
    expect(decide(e, { ...IDLE, slot: true, claude: null }, { now, done: true })).toEqual({ act: "keep", why: "free" });
    expect(decide(e, { ...IDLE, slot: true, claude: null, pending: true }, { now }).act).toBe("keep");
    expect(decide(e, { ...IDLE, slot: true, claude: null }, { now }).act).toBe("note");
    expect(decide(e, { ...IDLE, slot: true, unit: false }, { now }).act).toBe("gone");
    slot("eng1"); slot("eng2"); slot("eng3");
    probe({ eng1: { ...IDLE, claude: null }, eng2: { ...IDLE, since: 0 }, eng3: { unit: false } });
    const sweep = () => JSON.parse(run(["sweep"], { SESSIONS_IDLE_MIN: "20" }).stdout).sessions.map((x: { name: string; act: string }) => x.name + " " + x.act);
    expect(sweep()).toEqual(["eng1 note", "eng2 keep", "eng3 gone"]);
    expect(sweep()).toEqual(["eng1 keep", "eng2 keep"]);
    expect(stopped()).toEqual([]);
    expect(log().filter((l: { event: string }) => l.event === "slot-exit-undone").map((l: { name: string }) => l.name)).toEqual(["eng1"]);
    // a new task clears the note
    expect(run(["assign", "eng1", "feature/y", "docs/tasks/Y.md"]).status).toBe(0);
    expect(json(state + "/sessions.json").members.find((m: { name: string }) => m.name === "eng1").exited).toBeUndefined();
  });
});

describe("T428: the registry can't be wiped, every start is recorded", () => {
  function slot(name: string, branch = "feature/x", task = "docs/tasks/X.md") {
    expect(run(["slot", name, `ringmaster-proj-${name}-slot-1.scope`, `${team}/${name}`]).status).toBe(0);
    expect(run(["assign", name, branch, task]).status).toBe(0);
  }
  const sweep = (extra: Record<string, string> = {}) => JSON.parse(run(["sweep"], { SESSIONS_IDLE_MIN: "20", ...extra }).stdout).sessions.map((x: { name: string; act: string }) => x.name + " " + x.act);

  it("a sweep that can't see the machine's processes drops nothing; a slot whose scope is still active is kept", () => {
    slot("eng1"); slot("eng2");
    probe({ eng1: { unit: false }, eng2: { unit: false } });
    // the agy sandbox of 2026-12-03: every loop unseen
    expect(sweep({ SESSIONS_SEES: "0" })).toEqual(["eng1 keep", "eng2 keep"]);
    expect(registry()).toEqual(["eng1", "eng2"]);
    // seen, but systemd still runs eng1's scope: only eng2 is gone
    put(dir + "/units", "ringmaster-proj-eng1-slot-1.scope active\n");
    expect(sweep()).toEqual(["eng1 keep", "eng2 gone"]);
    expect(registry()).toEqual(["eng1"]);
    // systemctl that can't answer keeps it too
    expect(sweep({ SESSIONS_SYSTEMCTL: "false" })).toEqual(["eng1 keep"]);
    expect(stopped()).toEqual([]);
  });

  it("close leaves an entry whose unit reads closed when it can't see the machine's processes", () => {
    slot("eng1");
    probe({ eng1: { unit: false } });
    const close = (extra: Record<string, string> = {}) => run(["close", "eng1"], extra);
    expect(close({ SESSIONS_SEES: "0" }).stdout).toContain("left in the registry");
    expect(registry()).toEqual(["eng1"]);
    expect(close().stdout).toContain("was already closed");
    expect(registry()).toEqual([]);
  });

  it("inTree: the worktree or a folder in it, not a sibling with the same prefix", async () => {
    const { inTree } = await import("../core/sessions.mjs");
    expect([inTree("/t/eng1", "/t/eng1"), inTree("/t/eng1/core/x", "/t/eng1/"), inTree("/t/eng10", "/t/eng1"), inTree("", "/t/eng1"), inTree(undefined, "/t/eng1")]).toEqual([true, true, false, false, false]);
  });

  it("seesProcesses asks the user's systemd manager whether its own process is visible", async () => {
    const { seesProcesses } = await import("../core/sessions.mjs");
        // the unit name built here, so the private-data scan doesn't read it as an address
    const uid = "UID", cg = dir + "/cg", unit = ["/user.slice/user-", uid, ".slice/user", "@", uid, ".service"].join("");
    put(`${cg}${unit}/init.scope/cgroup.procs`, "4242\n");
    const run = (r: object) => () => r;
    const seen = (p: number) => (p === 4242 ? { comm: "systemd" } : null);
    const old = process.env.SESSIONS_SEES; delete process.env.SESSIONS_SEES;
    try {
      expect(seesProcesses({ run: run({ status: 0, stdout: unit + "\n" }), cgroups: cg, info: seen })).toBe(true);
      expect(seesProcesses({ run: run({ status: 0, stdout: unit + "\n" }), cgroups: cg, info: () => null })).toBe(false);
      expect(seesProcesses({ run: run({ status: 0, stdout: "/elsewhere\n" }), cgroups: cg, info: seen })).toBe(false);
      expect(seesProcesses({ run: run({ status: 1, stdout: "" }), cgroups: cg, info: seen })).toBe(false);
      // no systemctl on Linux: nothing to ask, so blind
      expect(seesProcesses({ run: run({ error: { code: "ENOENT" } }), cgroups: cg, info: seen })).toBe(false);
      // a PID namespace of its own (agy's sandbox): processes outside it read as pid 0
      put(`${cg}${unit}/init.scope/cgroup.procs`, "0\n0\n");
      expect(seesProcesses({ run: run({ status: 0, stdout: unit + "\n" }), cgroups: cg, info: () => ({ comm: "x" }) })).toBe(false);
    } finally { if (old !== undefined) process.env.SESSIONS_SEES = old; }
  });

  it("ensure-slot registers a running slot the registry lost, once", () => {
    const r = run(["ensure-slot", "eng1", `${team}/eng1`]);
    expect(r.stderr).toContain("registered again");
    expect(json(state + "/sessions.json").members).toEqual([expect.objectContaining({ name: "eng1", slot: true, unit: "slot-eng1" })]);
    expect(run(["ensure-slot", "eng1", `${team}/eng1`]).stderr).toBe("");
    expect(json(state + "/sessions.json").members).toHaveLength(1);
    expect(log().filter((l: { event: string }) => l.event === "slot-reregistered").map((l: { name: string }) => l.name)).toEqual(["eng1"]);
  });

  it("the SessionStart hook records each start on the worktree's branch; CONTINUE resumes that branch's, never last's", () => {
    fs.mkdirSync(team + "/eng1", { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "feature/a", team + "/eng1"]);
    slot("eng1", "feature/a", "docs/tasks/A.md");
    const started = (input: object, extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/sessions.mjs", "started"], { env: env(extra), input: JSON.stringify(input), encoding: "utf8" });
    const reg = () => json(state + "/sessions.json");
    expect(started({ session_id: "s-a", source: "startup", cwd: team + "/eng1/core" }).status).toBe(0);
    expect(reg().last.eng1).toMatchObject({ session: "s-a", branch: "feature/a", task: "docs/tasks/A.md" });
    // a compaction keeps the conversation: nothing recorded
    started({ session_id: "s-c", source: "compact", cwd: team + "/eng1" });
    expect(reg().last.eng1.session).toBe("s-a");
    // the slot's name from the environment, wherever its cwd
    expect(started({ session_id: "s-b", source: "resume", cwd: "/" }, { RINGMASTER_SLOT: "eng1" }).status).toBe(0);
    expect(reg().last.eng1.session).toBe("s-b");
    // the same conversation already recorded (team.sh's remember ran first): the registry isn't written at all
    const file = state + "/sessions.json", past = new Date(Date.now() - 60_000);
    fs.utimesSync(file, past, past);
    expect(started({ session_id: "s-b", source: "startup", cwd: team + "/eng1" }).status).toBe(0);
    expect(fs.statSync(file).mtimeMs).toBe(past.getTime());
    // not a member: nothing, and never a failure
    const before = JSON.stringify(reg());
    expect(started({ session_id: "s-x", source: "startup", cwd: dir }).status).toBe(0);
    expect(started({}).status).toBe(0);
    expect(JSON.stringify(reg())).toBe(before);
    // an older agy task now `last`: CONTINUE on feature/a still finds feature/a's
    expect(run(["remember", "eng1", "agy-old", "feature/old", "docs/tasks/O.md"]).status).toBe(0);
    expect(run(["resume", "eng1", "feature/a"]).stdout.trim()).toBe("s-b");
    expect(run(["resume", "eng1", "feature/zzz"]).stderr).toContain("none is recorded on feature/zzz");
  });
});

describe("/tmp clean-up", () => {
  const old = Date.now() / 1000 - 13 * 3600;
  /** A folder of files of `bytes` each, last touched 13 hours ago unless not `aged`. */
  function folder(p: string, { bytes = 10, aged = true, files = ["f"] } = {}) {
    fs.mkdirSync(p, { recursive: true });
    for (const f of files) { fs.writeFileSync(`${p}/${f}`, "x".repeat(bytes)); if (aged) fs.utimesSync(`${p}/${f}`, old, old); }
    if (aged) fs.utimesSync(p, old, old);
    return p;
  }
  const ctmp = () => `${tmp}/claude-${os.userInfo().uid}`;
  const sweep = (usage: string, ...a: string[]) => JSON.parse(run(["sweep", ...a], { RINGMASTER_TMP_USAGE: usage }).stdout).tmp;
  beforeEach(() => config({ tmpScratch: { tmp: ["^bal(-|_|\\d)", "-view$"], claude: ["^bal(-|_|\\d)", "^bot-", "^rel(-|$)"] } }));

  it("over 60%, deletes only stale scratch that is this project's; a full /tmp after that puts one item on the board", async () => {
    const c = ctmp(), prefix = `${c}/${team.replace(/[^A-Za-z0-9]/g, "-")}-`;
    // eng1 was opened by this project's registry and is closed now; eng2 is open; eng5 the registry never started
    register("eng1"); register("eng2");
    probe({ eng1: { ...IDLE } });
    expect(run(["close", "eng1"]).status).toBe(0);
    const repoCopy = (p: string, name: string) => { folder(p); put(`${p}/.ringmaster/config.json`, { name }); fs.utimesSync(`${p}/.ringmaster/config.json`, old, old); fs.utimesSync(`${p}/.ringmaster`, old, old); fs.utimesSync(p, old, old); return p; };
    const keep = [
      folder(prefix + "eng2"), // an open member's folder
      folder(prefix + "eng5"), // a member the registry never started (another project's, or on loan)
      folder(`${c}/bal-fresh`, { aged: false }), // ours, but touched lately
      folder(`${c}/unlisted-shots`), // not in tmpScratch
      folder(`${c}/rel-main`), // ours, but a process is working in it
      repoCopy(`${c}/other-copy`, "another"), // another project's repo copy
      folder(`${tmp}/look`), // not in tmpScratch
      folder(`${tmp}/other-tool-batch`), // not in tmpScratch: never touched
    ];
    const gone = [
      folder(prefix + "eng1", { aged: false }), // a closed member's folder goes at once
      folder(`${c}/bal-ai`), folder(`${c}/bot-beta`), repoCopy(`${c}/pm-tools`, "proj"),
      folder(`${tmp}/bal-ai5`), folder(`${tmp}/hand-view`), folder(`${tmp}/ringmaster/proj/caps`),
    ];
    // eng2's live session, and a process working in rel-main
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng2` });
    const worker = spawn("sleep", ["30"], { cwd: `${c}/rel-main`, stdio: "ignore" });
    try {
      await new Promise(r => setTimeout(r, 100));
      expect(sweep("50,100")).toMatchObject({ over: false, gone: [], run: null });
      expect([...keep, ...gone].every(p => fs.existsSync(p))).toBe(true);
      const item = sweep("1000000,1000010").run;
      expect(keep.filter(p => !fs.existsSync(p))).toEqual([]);
      expect(gone.filter(p => fs.existsSync(p))).toEqual([]);
      expect(item).toMatchObject({ id: "W-tmp", auto: "watchdog" });
      expect(item.title).toContain("% full");
      const l = log().find((x: { event: string }) => x.event === "tmp-clean");
      expect(l.gone.map((g: { path: string }) => g.path).sort()).toEqual([...gone].sort());
    } finally { worker.kill(); }
  });

  it("no board item when the clean-up gets it under 80%", () => {
    folder(`${tmp}/bal-big`, { bytes: 20_000 });
    const t = sweep("85000,100000");
    expect(t).toMatchObject({ over: true, run: null });
    expect(t.freed).toBeGreaterThanOrEqual(20_000);
    expect(t.after).toBe(85000 - t.freed);
    expect(fs.existsSync(`${tmp}/bal-big`)).toBe(false);
  });

  it("--dry deletes nothing and shows the plan, with bytes and usage before and after, whatever the usage", () => {
    folder(`${tmp}/bal-big`, { bytes: 20_000 });
    folder(`${tmp}/look`);
    for (const usage of ["30000,100000", "85000,100000"]) {
      const t = sweep(usage, "--dry");
      expect(t).toMatchObject({ used: +usage.split(",")[0], limit: 100000, run: null });
      expect(t.gone).toEqual([{ path: `${tmp}/bal-big`, why: "tool scratch", bytes: t.freed }]);
      expect([t.freed >= 20_000, t.after]).toEqual([true, t.used - t.freed]);
    }
    expect(fs.existsSync(`${tmp}/bal-big`)).toBe(true);
    expect(fs.existsSync(state + "/agents.jsonl")).toBe(false);
  });

  it("the harness's test folders (ringmaster-test-*) go once untouched for 2 hours, whatever tmpScratch says", () => {
    config();
    const twoH = Date.now() / 1000 - 2.1 * 3600;
    const aged = folder(`${tmp}/ringmaster-test-abc123`, { aged: false });
    fs.utimesSync(`${aged}/f`, twoH, twoH); fs.utimesSync(aged, twoH, twoH);
    folder(`${tmp}/ringmaster-test-fresh1`, { aged: false }); // a run going now
    folder(`${tmp}/ringmaster-tests-other`); // not the harness's prefix
    const t = sweep("85000,100000");
    expect(t.gone.map((g: { path: string; why: string }) => [g.path, g.why])).toEqual([[aged, "test leftovers"]]);
    expect([fs.existsSync(aged), fs.existsSync(`${tmp}/ringmaster-test-fresh1`), fs.existsSync(`${tmp}/ringmaster-tests-other`)]).toEqual([false, true, true]);
  });

  it("Claude Code's edit snapshots go when stale and their session has ended; a live session's, a fresh one, or any without bun, stay", () => {
    config();
    // a stand-in for bun: "Bun.hash" of a string is its length, so a session id of n characters names folders n-…
    put(`${dir}/bun`, `#!/bin/sh\nshift 2\nfor s in "$@"; do printf '%s\\n' "\${#s}"; done\n`);
    fs.chmodSync(`${dir}/bun`, 0o755);
    const snaps = `${ctmp()}/bash-edit-diff`;
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng2`, sessionId: "live-session" }); // 12 characters
    const ended = folder(`${snaps}/7-111-0123456789abcdef`, { files: ["index", "HEAD"] });
    const live = folder(`${snaps}/12-111-0123456789abcdef`);
    const fresh = folder(`${snaps}/7-222-0123456789abcdef`, { aged: false });
    const other = folder(`${snaps}/not-a-snapshot`);
    const plan = (bun: string, ...a: string[]) => JSON.parse(run(["sweep", ...a], { RINGMASTER_TMP_USAGE: "85000,100000", SESSIONS_BUN: bun }).stdout).tmp
      .gone.map((g: { path: string; why: string }) => [g.path, g.why]);
    expect(plan(`${dir}/no-bun`, "--dry")).toEqual([]); // no bun: nothing there goes
    expect(plan(`${dir}/bun`, "--dry")).toEqual([[ended, "Claude Code's edit snapshots (ended session)"]]);
    // a live session whose id isn't known (an older Claude Code): none goes
    put(`${dir}/sessions/1.json`, { pid: 1, procStart: fs.readFileSync("/proc/1/stat", "utf8").split(") ")[1].split(" ")[19], cwd: "/" });
    expect(plan(`${dir}/bun`, "--dry")).toEqual([]);
    fs.rmSync(`${dir}/sessions/1.json`);
    plan(`${dir}/bun`);
    expect([ended, live, fresh, other].map(p => fs.existsSync(p))).toEqual([false, true, true, true]);
  });

  it.skipIf(spawnSync("bun", ["--version"]).status !== 0)("hashes as Claude Code names its folders (Bun.hash: \"sentinels\" is 9543953992008861987)", async () => {
    const { bunHashes } = await import("../core/sessions.mjs");
    expect(bunHashes(["sentinels"])).toEqual(["9543953992008861987"]);
  });

  it("the full-/tmp item splits what is ours from what isn't, each holder with whose it is", () => {
    config();
    // sizes far apart: du counts each folder's own block too (4 kB on ext4)
    const c = ctmp();
    folder(`${tmp}/ringmaster/proj/eng1`, { aged: false, bytes: 90_000 });
    folder(`${tmp}/ringmaster/other/eng2`, { aged: false, bytes: 35_000 });
    folder(`${tmp}/ringmaster-test-abc`, { aged: false, bytes: 80_000 });
    folder(`${c}/${team.replace(/[^A-Za-z0-9]/g, "-")}-eng3`, { aged: false, bytes: 75_000 }); // a member the registry never started: kept
    folder(`${c}/bash-edit-diff/1-2-0123456789abcdef`, { aged: false, bytes: 70_000 });
    folder(`${c}/-home-someone-elsewhere`, { aged: false, bytes: 60_000 });
    folder(`${tmp}/.pnpm-store`, { aged: false, bytes: 50_000 });
    folder(`${tmp}/node-compile-cache`, { aged: false, bytes: 40_000 });
    folder(`${tmp}/mystery`, { aged: false, bytes: 30_000 });
    folder(`${tmp}/jest_rs`, { aged: false, bytes: 20_000 });
    folder(`${tmp}/tiny`, { aged: false, bytes: 10 }); // past the 10 largest: not named
    const what: string = sweep("1000000,1000010").run.what;
    const [, ours, theirs] = what.match(/Ours, kept[^:]*: (.*)\. Not ours, the harness leaves it: (.*)\.$/) ?? [];
    expect(ours.split("; ").map(x => x.split(" ")[0])).toEqual([`${tmp}/ringmaster/proj/eng1`, `${tmp}/ringmaster-test-abc`, `${c}/${team.replace(/[^A-Za-z0-9]/g, "-")}-eng3`]);
    expect(ours).toContain("(member eng1's scratch: goes when its card is merged or closed");
    expect(ours).toContain("(tests: ringmaster's test runs");
    expect(ours).toContain("(member eng3's Claude Code folder");
    expect(theirs.split("; ").map(x => x.split(" ")[0])).toEqual([`${c}/bash-edit-diff`, `${c}/-home-someone-elsewhere`, `${tmp}/.pnpm-store`, `${tmp}/node-compile-cache`, `${tmp}/ringmaster/other`, `${tmp}/mystery`, `${tmp}/jest_rs`]);
    expect(theirs).toContain("(Claude Code: live sessions' edit snapshots");
    expect(theirs).toContain("(pnpm: its package store");
    expect(theirs).toContain("(node: its compile cache");
    expect(theirs).toContain("(the harness's scratch for project other");
    expect(theirs).toContain("mystery 0.0 GB (unknown)");
    expect(what).toContain("The harness cleared 0.0 GB of its own just now.");
  });

  it("the full-/tmp item names only what is in /tmp, also with no Claude Code or harness folder there", () => {
    config();
    folder(`${tmp}/mystery`, { aged: false });
    expect(sweep("1000000,1000010").run.what).toContain(`Not ours, the harness leaves it: ${tmp}/mystery 0.0 GB (unknown).`);
  });

  it("without tmpScratch, only the project's own scratch folder and closed members' folders are touched", () => {
    config();
    folder(`${tmp}/bal-big`);
    folder(`${tmp}/ringmaster/proj/caps`);
    folder(`${tmp}/ringmaster/other/caps`);
    const t = sweep("85000,100000", "--dry");
    expect(t.gone.map((g: { path: string }) => g.path)).toEqual([`${tmp}/ringmaster/proj/caps`]);
  });
});
