// The member pool (core/pool.mjs, MP1): its size from the config, picking a free member, `team auto`, fresh vs continued
// conversations, and the prune of old worktrees. Live sessions are faked through SESSIONS_PROBE, systemctl through
// SESSIONS_SYSTEMCTL, the terminal through the machine config's `terminal`; every path points into a scratch folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { teamPath } from "./helpers/fake-claude";
import { poolNames, poolSize } from "../core/pool.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
  return {
    ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
    RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json",
    SESSIONS_SYSTEMCTL: dir + "/systemctl", ...extra,
  };
}
const json = (f: string, fallback: unknown = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const config = (extra: Record<string, unknown> = {}) => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", ...extra });
const pool = (...a: string[]) => spawnSync("node", [CORE + "/pool.mjs", ...a], { env: env(), encoding: "utf8" });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-test-"));
  repo = dir + "/proj";
  team = dir + "/proj-team";
  state = dir + "/state";
  config();
  put(dir + "/systemctl", `#!/bin/sh\necho "$*" >> ${dir}/stops\n`);
  fs.chmodSync(dir + "/systemctl", 0o755);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the pool's size", () => {
  it("is 4 when the config leaves it out, and names eng1…eng<pool>", () => {
    const warned: string[] = [];
    expect(poolSize({}, m => warned.push(m))).toBe(4);
    expect(poolSize({ pool: 7 }, m => warned.push(m))).toBe(7);
    expect(warned).toEqual([]);
    expect(poolNames(3)).toEqual(["eng1", "eng2", "eng3"]);
  });

  it("clamps to 1–10 with a warning; a non-number falls back to 4", () => {
    const warned: string[] = [];
    expect(poolSize({ pool: 0 }, m => warned.push(m))).toBe(1);
    expect(poolSize({ pool: 25 }, m => warned.push(m))).toBe(10);
    expect(poolSize({ pool: "lots" }, m => warned.push(m))).toBe(4);
    expect(warned).toEqual([
      "ringmaster: pool 0 is outside 1–10: using 1",
      "ringmaster: pool 25 is outside 1–10: using 10",
      `ringmaster: pool "lots" isn't a number: using 4`,
    ]);
  });

  it("is the board's settings.json pool, else the config's pool, else 4", () => {
    expect(pool("size").stdout.trim()).toBe("4");
    config({ pool: 2 });
    expect(pool("size").stdout.trim()).toBe("2");
    put(repo + "/docs/settings.json", { pool: 6, other: "kept" });
    expect(pool("names").stdout.trim()).toBe("eng1 eng2 eng3 eng4 eng5 eng6");
    put(repo + "/docs/settings.json", { other: "no pool here" });
    expect(pool("size").stdout.trim()).toBe("2");
    put(repo + "/docs/settings.json", { pool: 15 });
    const r = pool("size");
    expect([r.stdout.trim(), r.stderr]).toEqual(["10", expect.stringContaining("pool 15 is outside 1–10: using 10")]);
    fs.rmSync(repo + "/docs/settings.json");
    config({});
    put(repo + "/docs/settings.json", "not json");
    expect(pool("size").stdout.trim()).toBe("4");
  });

  it("is read from the project's config", () => {
    config({ pool: 2 });
    expect(pool("names").stdout.trim()).toBe("eng1 eng2");
    config({ pool: 12 });
    const r = pool("size");
    expect([r.stdout.trim(), r.stderr]).toEqual(["10", expect.stringContaining("pool 12 is outside 1–10: using 10")]);
  });
});

const IDLE = { unit: true, claude: 42 as number | null, status: "idle", since: 0, waiting: false, shells: 0, heavy: null as string | null, dirty: 0 };
const min = 60_000;
const probe = (states: Record<string, object>) => put(dir + "/probe.json", states);
const stopped = () => { try { return fs.readFileSync(dir + "/stops", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
/** Registers a member as `ringmaster team` does, opened `ago` ms back. */
function register(name: string, ago = 30 * min) {
  const r = spawnSync("node", [CORE + "/sessions.mjs", "add", name, `ringmaster-proj-${name}-1`, `${team}/${name}`, "feature/x", "docs/tasks/X.md"], { env: env(), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: json(state + "/sessions.json").members.map((m: { name: string }) => (m.name === name ? { ...m, started: Date.now() - ago } : m)) });
}
const inbox = (name: string, kind: string, ago = 0, extra: object = {}) => fs.appendFileSync((fs.mkdirSync(repo + "/docs/inbox", { recursive: true }), `${repo}/docs/inbox/${name}.jsonl`), JSON.stringify({ at: new Date(Date.now() - ago).toISOString(), kind, text: "x", ...extra }) + "\n");
const board = (people: object[]) => put(repo + "/docs/team-status.json", { updated: "x", people, done: [] });
const procStart = () => fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];

describe("ringmaster team pick", () => {
  beforeEach(() => { config({ pool: 2 }); board([]); probe({}); });

  it("names the lowest pool member with nothing open", () => {
    expect(pool("pick").stdout.trim()).toBe("eng1");
  });

  it("skips a busy member and one with a task on the board but no window; refuses when all are taken, naming each and why", () => {
    register("eng1");
    probe({ eng1: { ...IDLE, status: "busy", since: Date.now() } });
    expect(pool("pick").stdout.trim()).toBe("eng2");
    board([{ who: "eng2", now: "T9 tune audio" }]);
    const r = pool("pick");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the pool is full (2)");
    expect(r.stderr).toContain("eng1: busy");
    expect(r.stderr).toContain("eng2: has a task on the board (T9 tune audio) and no window");
    expect(stopped()).toEqual([]);
  });

  it("closes a finished member's window without --force and picks it", () => {
    register("eng1");
    inbox("eng1", "done");
    probe({ eng1: { ...IDLE, since: Date.now() - min } });
    board([{ who: "eng1", now: "T8 old task" }]);
    expect(pool("pick").stdout.trim()).toBe("eng1");
    expect(stopped()).toEqual(["--user stop ringmaster-proj-eng1-1"]);
    expect(json(state + "/sessions.json").members).toEqual([]);
  });

  it("keeps a member that is idle but not done, finished with uncommitted work, or at a prompt", () => {
    register("eng1"); register("eng2");
    board([{ who: "eng1", now: "T8" }]);
    probe({ eng1: { ...IDLE, since: Date.now() - 60 * min }, eng2: { ...IDLE, waiting: true } });
    let r = pool("pick");
    expect(r.stderr).toContain("eng1: has a task (T8), window open, idle 60 min");
    expect(r.stderr).toContain("eng2: at a permission prompt");
    inbox("eng1", "done");
    probe({ eng1: { ...IDLE, dirty: 2 }, eng2: { ...IDLE, since: Date.now() - 3 * min } });
    r = pool("pick");
    expect(r.stderr).toContain("eng1: finished, but 2 uncommitted files in " + team + "/eng1");
    expect(r.stderr).toContain("eng2: window open, idle 3 min, no done reported");
    expect(stopped()).toEqual([]);
  });

  it("keeps a closed member whose question or blocker is unanswered, until the PM replies", () => {
    inbox("eng1", "question");
    let r = pool("pick");
    expect(r.stdout.trim()).toBe("eng2");
    expect(r.stderr).toBe("");
    config({ pool: 1 });
    expect(pool("pick").stderr).toContain(`eng1: its question is unanswered ("x"): ringmaster reply eng1 first`);
    inbox("eng1", "answer");
    expect(pool("pick").stdout.trim()).toBe("eng1");
  });

  it("keeps an unfinished assignment busy through repeated updates to main (T751)", () => {
    config({ pool: 1 });
    board([{ who: "eng1", now: "T8 current task" }]);
    const free = () => pool("pick").stdout.trim() === "eng1";
    const report = (kind: string, extra = {}) => inbox("eng1", kind, 0, { text: "T8", ...extra });
    inbox("eng1", "done", 0, { text: "T7", branch: "fix/t7-old" });
    report("progress");
    report("rebased");
    expect(free()).toBe(false);
    report("done", { branch: "fix/t8-new" });
    report("answer", { back: true });
    report("answer", { back: true, notice: "rebase" });
    report("rebased");
    report("rebased");
    expect(free()).toBe(false);
    report("done", { branch: "fix/t8-new" });
    expect(free()).toBe(true);
  });

  it("reads the member's own last report: a PM answer or a harness line after done keeps it done; a send-back or new work doesn't (T166)", () => {
    config({ pool: 1 });
    board([{ who: "eng1", now: "T8 old task" }]);
    const free = () => pool("pick").stdout.trim() === "eng1";
    inbox("eng1", "done");
    inbox("eng1", "answer", 0, { text: "thanks, merging" });
    expect(free()).toBe(true);
    inbox("eng1", "progress", 0, { text: "harness: reported done and idle 30 min, but 1 uncommitted file in its worktree: left open" });
    expect(free()).toBe(true);
    // a send-back (ringmaster reply --back) or the harness's rebase notice: the card is back to Building
    inbox("eng1", "answer", 0, { back: true });
    expect(pool("pick").stderr).toContain("eng1: has a task on the board (T8 old task) and no window");
    inbox("eng1", "done");
    expect(free()).toBe(true);
    inbox("eng1", "answer", 0, { back: true, notice: "rebase" });
    expect(free()).toBe(false);
    // its own rebased answers the notice: finished again, as the board and checkin read it
    inbox("eng1", "rebased");
    expect(free()).toBe(true);
    inbox("eng1", "done");
    // the member went on after its done
    inbox("eng1", "progress", 0, { text: "T8 step 4: one more thing" });
    expect(free()).toBe(false);
  });

  it("refuses a worktree with uncommitted work or a session the registry didn't start", () => {
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, stdio: "pipe" });
    git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "one");
    git("worktree", "add", "-q", "-b", "feature/a", team + "/eng1");
    put(team + "/eng1/stray.txt", "x");
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng2`, name: "proj-eng2", status: "idle" });
    const r = pool("pick");
    expect(r.stderr).toContain(`eng1: 1 uncommitted file in ${team}/eng1`);
    expect(r.stderr).toContain("eng2: a Claude session the registry didn't start is running in its worktree (proj-eng2)");
  });

  it("refuses a repo of its own in a member's place: nothing says what's uncommitted in it (T973)", () => {
    for (const at of [repo, team + "/eng1"]) execFileSync("git", ["init", "-q", "-b", "main", at]);
    const r = pool("pick");
    expect([r.stdout.trim(), r.stderr]).toEqual(["eng2", `git not run in ${team}/eng1: not a worktree of ${repo}\n`]);
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng2`, name: "proj-eng2", status: "idle" });
    expect(pool("pick").stderr).toContain(`eng1: ${team}/eng1 is a repo of its own, not a worktree of this project`);
  });
});

describe("ringmaster team auto: a fixed pool, a new conversation per task (MP1 target), each member in its slot window (T103)", () => {
  const BRIEF = (id: string) => `# ${id}\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n`;
  const gitR = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  let bin: string;
  /** The slot windows opened (the fake systemd-run records its arguments, one per line). */
  const opens = () => { try { return fs.readFileSync(dir + "/opens", "utf8").split("\n=====\n").filter(Boolean).map(o => o.split("\n")); } catch { return []; } };
  const flag = (argv: string[], f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  /** The assignment team wrote for a member's slot, taken as its loop would (removed); its Claude command. */
  const take = (name: string) => { const f = `${state}/slots/${name}.json`; const a = json(f); fs.rmSync(f); return a as { cmd: string[]; branch: string; brief: string; sid: string; env: Record<string, string> }; };
  /** A member's slot loop is up: its state file names a live process (this one). */
  const loopUp = (name: string) => put(`${state}/slots/${name}.state.json`, { loop: process.pid, start: procStart(), state: "free", since: Date.now() });
  const auto = (branch: string, brief: string, extra: Record<string, string> = {}) =>
    spawnSync(ROOT + "/bin/ringmaster", ["team", "auto", branch, brief], { env: env({ PATH: `${bin}:${teamPath(dir)}`, ...extra }), encoding: "utf8" });
  const team1 = (name: string, branch: string, brief: string, extra: Record<string, string> = {}) =>
    spawnSync(ROOT + "/bin/ringmaster", ["team", name, branch, brief], { env: env({ PATH: `${bin}:${teamPath(dir)}`, ...extra }), encoding: "utf8" });
  const inboxLines = (name: string) => fs.readFileSync(`${repo}/docs/inbox/${name}.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));

  beforeEach(() => {
    fs.mkdirSync(repo, { recursive: true });
    gitR("init", "-q", "-b", "main");
    put(repo + "/.gitignore", "dist/\nnode_modules/\ndocs/\n");
    gitR("add", "-A"); gitR("commit", "-q", "-m", "x");
    config({ pool: 2 });
    for (const id of ["T1-a", "T2-b", "T3-c"]) put(`${repo}/docs/tasks/${id}.md`, BRIEF(id));
    board([]); probe({});
    // the ghostty route, as on the designer's machine: systemd-run starts the window (here: records it) and the unit is
    // registered
    bin = dir + "/bin";
    put(bin + "/systemd-run", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${dir}/opens\nprintf '=====\\n' >> ${dir}/opens\n`);
    put(bin + "/ghostty", "#!/bin/sh\n");
    for (const f of ["systemd-run", "ghostty"]) fs.chmodSync(`${bin}/${f}`, 0o755);
    put(dir + "/machine.json", { terminal: "ghostty" });
    // ending a slot's Claude (SESSIONS_KILL): recorded, and the fake session's Claude is gone
    put(dir + "/kill", `#!/bin/sh\necho "$*" >> ${dir}/kills\nnode -e 'const fs=require("fs"),f=process.argv[1],p=JSON.parse(fs.readFileSync(f,"utf8"));for(const k in p)if(String(p[k].claude)===process.argv[2])p[k].claude=null;fs.writeFileSync(f,JSON.stringify(p))' ${dir}/probe.json "$2"\n`);
    fs.chmodSync(dir + "/kill", 0o755);
  });

  it("opens eng1's and eng2's slots, refuses a third naming who is busy; after eng1's done, ends its Claude and gives it the next task in the same window, in a new conversation", () => {
    const a = auto("feature/a", "tasks/T1-a.md", { SESSIONS_KILL: dir + "/kill" });
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain(`Opened eng1 in ${team}/eng1 on feature/a (its slot window, opened now)`);
    expect(opens()).toHaveLength(1);
    const w = opens()[0];
    // the loop gets the harness root: it calls the harness through current/ each time, not this release's folder
    expect(w.slice(w.indexOf("-e") + 1, w.indexOf("-e") + 9)).toEqual(["env", `RINGMASTER_HARNESS=${dir}/h`, "bash", CORE + "/slot.sh", `${state}/slots`, "eng1", "proj-eng1", repo]);
    expect(w).toContain("--pool");
    const first = take("eng1");
    expect(first).toMatchObject({ branch: "feature/a", brief: "tasks/T1-a.md", env: { RINGMASTER_SLOT: "eng1" } });
    expect(first.cmd[0]).toBe("claude");
    expect(json(state + "/sessions.json").members).toEqual([expect.objectContaining({ name: "eng1", slot: true, branch: "feature/a", task: "tasks/T1-a.md" })]);
    loopUp("eng1");
    probe({ eng1: { ...IDLE, status: "busy", since: Date.now() } });
    const b = auto("feature/b", "tasks/T2-b.md");
    expect(b.status, b.stderr).toBe(0);
    expect(b.stdout).toContain(`Opened eng2 in ${team}/eng2 on feature/b`);
    take("eng2"); loopUp("eng2");
    probe({ eng1: { ...IDLE, status: "busy", since: Date.now() }, eng2: { ...IDLE, claude: 43, status: "busy", since: Date.now() } });
    const full = auto("feature/c", "tasks/T3-c.md");
    expect(full.status).toBe(1);
    expect(full.stderr).toContain("the pool is full (2)");
    expect(full.stderr).toMatch(/eng1: busy[\s\S]*eng2: busy/);
    expect(opens()).toHaveLength(2);

    // eng1 finishes: its old build output and an installed package sit in its worktree; its Claude hasn't exited yet
    put(team + "/eng1/dist/app.js", "old");
    put(team + "/eng1/node_modules/pkg/index.js", "kept");
    fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    probe({ eng1: { ...IDLE, since: Date.now() - min }, eng2: { ...IDLE, claude: 43, status: "busy", since: Date.now() } });
    const c = auto("feature/c", "tasks/T3-c.md", { SESSIONS_KILL: dir + "/kill" });
    expect(c.status, c.stderr).toBe(0);
    expect(c.stdout).toContain(`Opened eng1 in ${team}/eng1 on feature/c (in its slot window)`);
    expect(fs.readFileSync(dir + "/kills", "utf8").trim()).toBe("-TERM 42"); // its Claude ended, without --force
    expect(fs.existsSync(dir + "/stops")).toBe(false); // no window closed
    expect(opens()).toHaveLength(2); // no window opened
    expect(spawnSync("git", ["-C", team + "/eng1", "branch", "--show-current"], { encoding: "utf8" }).stdout.trim()).toBe("feature/c");
    expect(fs.existsSync(team + "/eng1/dist")).toBe(false);
    expect(fs.existsSync(team + "/eng1/node_modules/pkg/index.js")).toBe(true);

    // a new conversation each time: a new id, never --continue or --resume
    const third = take("eng1");
    for (const o of [first.cmd, third.cmd]) { expect(o).not.toContain("--continue"); expect(o).not.toContain("--resume"); }
    expect(flag(third.cmd, "--session-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(flag(third.cmd, "--session-id")).not.toBe(flag(first.cmd, "--session-id"));
    expect(third.sid).toBe(flag(third.cmd, "--session-id"));
    expect(third.cmd.some(l => l.includes(`then ${repo}/docs/tasks/T3-c.md (your task)`))).toBe(true);
    // the new task's first inbox line follows the old task's done
    expect(inboxLines("eng1").map(l => l.text)).toEqual(["T1 started", "T1 landed", "T3 started"]);
    expect(json(state + "/sessions.json").last.eng1).toMatchObject({ session: flag(third.cmd, "--session-id"), branch: "feature/c", task: "tasks/T3-c.md" });
    expect(json(state + "/sessions.json").members.find((m: { name: string }) => m.name === "eng1")).toMatchObject({ slot: true, branch: "feature/c", task: "tasks/T3-c.md" });
  }, 20_000);

  it("refuses a second task while the slot's Claude runs; REPLACE=1 ends it first; a role-named member keeps its own window per task", () => {
    expect(team1("eng1", "feature/a", "tasks/T1-a.md").status).toBe(0);
    take("eng1"); loopUp("eng1");
    probe({ eng1: { ...IDLE, status: "busy", since: Date.now() } });
    const r = team1("eng1", "feature/a", "tasks/T2-b.md");
    expect([r.status, r.stderr]).toEqual([1, expect.stringContaining("eng1's slot is already running a task in " + team + "/eng1 (tasks/T1-a.md on feature/a): busy. REPLACE=1 ends it first")]);
    const r2 = team1("eng1", "feature/a", "tasks/T2-b.md", { REPLACE: "1", SESSIONS_KILL: dir + "/kill" });
    expect(r2.status, r2.stderr).toBe(0);
    expect(fs.readFileSync(dir + "/kills", "utf8").trim()).toBe("-TERM 42");
    expect(take("eng1").brief).toBe("tasks/T2-b.md");
    expect(opens()).toHaveLength(1);
    // lev: not a pool member, the window-per-task route (claude runs in the window itself)
    const lev = team1("lev", "feature/l", "tasks/T3-c.md");
    expect(lev.status, lev.stderr).toBe(0);
    expect(opens()[1]).toContain("--name");
    expect(fs.existsSync(`${state}/slots/lev.json`)).toBe(false);
  }, 20_000);

  it("CONTINUE resumes the member's own conversation by id, and refuses another branch's or brief's", () => {
    expect(team1("eng1", "feature/a", "tasks/T1-a.md").status).toBe(0);
    const sid = take("eng1").sid;
    // its Claude exited (the slot's window closed, say): nothing running
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    const r = team1("eng1", "feature/a", "-", { CONTINUE: "1" });
    expect(r.status, r.stderr).toBe(0);
    const resumed = take("eng1").cmd;
    expect(flag(resumed, "--resume")).toBe(sid);
    expect(resumed).not.toContain("--continue");
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    const other = team1("eng1", "feature/b", "-", { CONTINUE: "1" });
    expect([other.status, other.stderr]).toEqual([1, expect.stringContaining("eng1's last conversation was on feature/a (tasks/T1-a.md), and none is recorded on feature/b")]);
    const brief = team1("eng1", "feature/a", "tasks/T2-b.md", { CONTINUE: "1" });
    expect([brief.status, brief.stderr]).toEqual([1, expect.stringContaining("eng1's last conversation was for tasks/T1-a.md, not tasks/T2-b.md")]);
    // resumed with the same brief by another path: fine; PROMPT comes after the opening prompt (T428: never in its place)
    expect(team1("eng1", "feature/a", `${repo}/docs/tasks/T1-a.md`, { CONTINUE: "1", PROMPT: "The PM sends your work back: fix x" }).status).toBe(0);
    expect(take("eng1").cmd.at(-1)).toMatch(/^Your session was restarted[\s\S]*report it with[\s\S]*\n\nThe PM sends your work back: fix x$/);
    // nothing recorded (opened before MP1): refused, not --continue
    put(state + "/sessions.json", { members: [] });
    const none = team1("eng2", "feature/b", "-", { CONTINUE: "1" });
    expect([none.status, none.stderr]).toEqual([1, expect.stringContaining("no conversation is recorded for eng2")]);
  }, 20_000); // six synchronous team scripts, each a bash + git run: ~1 s apiece, 5 s+ on a busy PC (T352)

  it("a fresh open empties the member's scratch from the last task, keeping its context handoff; CONTINUE leaves it", () => {
    const scratch = `${dir}/tmp/ringmaster/proj/eng1`;
    const fill = () => { put(`${scratch}/context-handoff.md`, "handoff"); put(`${scratch}/cap/shot.png`, "x"); put(`${scratch}/run.log`, "x"); };
    expect(team1("eng1", "feature/a", "tasks/T1-a.md").status).toBe(0);
    const sid = take("eng1").sid;
    fill();
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    // resuming the same task keeps everything
    expect(team1("eng1", "feature/a", "-", { CONTINUE: "1" }).status).toBe(0);
    expect(take("eng1").cmd).toContain(sid);
    expect(fs.readdirSync(scratch).sort()).toEqual(["cap", "context-handoff.md", "run.log"]);
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    // a new task: the last task's files go, the handoff stays; another member's scratch is untouched
    put(`${dir}/tmp/ringmaster/proj/eng2/keep.txt`, "x");
    const r = team1("eng1", "feature/b", "tasks/T2-b.md");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain(`cleared 2 of the last task's files from ${scratch}`);
    expect(fs.readdirSync(scratch)).toEqual(["context-handoff.md"]);
    expect(fs.existsSync(`${dir}/tmp/ringmaster/proj/eng2/keep.txt`)).toBe(true);
    // a Claude live in the worktree: left alone; a role-named member's scratch is never emptied
    fill();
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19], cwd: `${team}/eng1` });
    expect(pool("clean-scratch", "eng1").stdout).toContain("eng1's scratch folder is left as it is");
    put(`${dir}/tmp/ringmaster/proj/lev/a.txt`, "x");
    pool("clean-scratch", "lev");
    expect([fs.readdirSync(scratch).length, fs.existsSync(`${dir}/tmp/ringmaster/proj/lev/a.txt`)]).toEqual([3, true]);
  });

  it("the scratch clean skips an entry a process is working in, and leaves the folder alone when one works in the folder itself", async () => {
    const scratch = `${dir}/tmp/ringmaster/proj/eng1`;
    put(`${scratch}/busy/out.log`, "x"); put(`${scratch}/idle.log`, "x");
    const inEntry = spawn("sleep", ["30"], { cwd: `${scratch}/busy`, stdio: "ignore" });
    try {
      await new Promise(r => setTimeout(r, 100));
      pool("clean-scratch", "eng1");
      expect(fs.readdirSync(scratch)).toEqual(["busy"]);
    } finally { inEntry.kill(); }
    put(`${scratch}/idle.log`, "x");
    const inFolder = spawn("sleep", ["30"], { cwd: scratch, stdio: "ignore" });
    try {
      await new Promise(r => setTimeout(r, 100));
      expect(pool("clean-scratch", "eng1").stdout).toContain("eng1's scratch folder is left as it is");
      expect(fs.readdirSync(scratch).sort()).toEqual(["busy", "idle.log"]);
    } finally { inFolder.kill(); }
  });

  it("leaves a worktree's ignored files alone while it has uncommitted work", () => {
    expect(team1("eng1", "feature/a", "tasks/T1-a.md").status).toBe(0);
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    put(team + "/eng1/dist/app.js", "old");
    put(team + "/eng1/notes.txt", "untracked work");
    const r = team1("eng1", "feature/a", "tasks/T2-b.md");
    expect(r.stderr).toContain("has uncommitted work: its ignored files are left as they are");
    expect(fs.existsSync(team + "/eng1/dist/app.js")).toBe(true);
    expect(fs.existsSync(team + "/eng1/notes.txt")).toBe(true);
  });
});

describe("ringmaster team prune", () => {
  const gitR = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  const wt = (name: string, branch: string, commit = false) => {
    gitR("worktree", "add", "-q", `${team}/${name}`, "-b", branch, "main");
    if (commit) spawnSync("git", ["-C", `${team}/${name}`, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "unmerged"]);
  };
  beforeEach(() => {
    fs.mkdirSync(repo, { recursive: true });
    gitR("init", "-q", "-b", "main");
    put(repo + "/.gitignore", "docs/\nnode_modules/\n");
    gitR("add", "-A"); gitR("commit", "-q", "-m", "x");
    config({ pool: 2, keep: ["lev"] });
    board([]); probe({});
  });

  it("removes only merged, clean, unregistered worktrees outside the pool; keeps their branches; --dry removes nothing", () => {
    wt("eng1", "b1");                  // in the pool
    wt("eng3", "b3");                  // merged and clean: goes
    put(team + "/eng3/node_modules/x.js", "ignored files don't count");
    wt("eng4", "b4", true);            // unmerged
    wt("eng5", "b5"); put(team + "/eng5/new.txt", "untracked");
    wt("eng6", "b6");                  // registered
    spawnSync("node", [CORE + "/sessions.mjs", "add", "eng6", "u6", `${team}/eng6`, "b6", "t"], { env: env() });
    wt("eng7", "b7"); board([{ who: "eng7", now: "T7" }]);
    wt("lev", "bl");                   // a role's member
    fs.mkdirSync(team + "/stray");     // not a worktree
    const dry = pool("prune", "--dry");
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toContain(`would remove eng3\t${team}/eng3\tb3 (branch kept)`);
    for (const l of ["keep eng1\tin the pool", "keep eng4\tb4 isn't merged into main", "keep eng5\t1 uncommitted file", "keep eng6\thas a window in the registry",
      "keep eng7\thas a task on the board (T7)", "keep lev\tkept (config keep or roles)", "keep stray\tnot a worktree of this project"]) expect(dry.stdout).toContain(l);
    // a `roles` map's names are kept too ("*" names nobody)
    config({ pool: 2, roles: { lev: "docs/LEV.md", "*": "docs/ROLE.md" } });
    expect(pool("prune", "--dry").stdout).toContain("keep lev\tkept (config keep or roles)");
    expect(dry.stdout.match(/would remove/g)).toHaveLength(1);
    expect(fs.existsSync(team + "/eng3")).toBe(true);
    const real = pool("prune");
    expect(real.stdout).toContain(`removed eng3\t${team}/eng3\tb3 (branch kept)`);
    expect(fs.existsSync(team + "/eng3")).toBe(false);
    for (const n of ["eng1", "eng4", "eng5", "eng6", "eng7", "lev", "stray"]) expect(fs.existsSync(`${team}/${n}`)).toBe(true);
    expect(gitR("branch", "--list", "b3").stdout).toContain("b3");
    expect(fs.readFileSync(state + "/agents.jsonl", "utf8")).toContain(`"event":"worktree-prune","name":"eng3"`);
  });
});
