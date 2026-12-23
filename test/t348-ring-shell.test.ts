// T348: a member's ring stays working while its Claude runs a shell command. A Bash call writes nothing to the
// transcript while it runs, so the transcript's last move (30 s) and the watchdog's quiet (5 min) both lapse during a
// long one; Claude Code's own session file says "shell" the whole time, and "idle" once its turn ends. The pulse
// carries that status (core/board/pulse.mjs) and the ring reads it (board/src/ly1/faces.tsx, agentOf).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentOf, agentStatus, agentWord } from "../board/src/ly1/faces";

const state = (people: Record<string, unknown>) => ({ inbox: {}, watch: { people, runs: [] }, progress: null, releases: null }) as any;
const p = { who: "eng1", now: "T348: the ring", tree: "/w/eng1" } as any;
const NOW = 1_800_000_000;
/** The pulse with eng1's transcript last written `ago` seconds back and its Claude's status. */
const live = (ago: number, status?: string, pm: any = null) => ({ at: NOW, trees: {}, sessions: { eng1: { tokens: 1000, at: NOW - ago, ...(status ? { status } : {}) } }, pm }) as any;

describe("a member's ring while its Claude runs a shell command (T348)", () => {
  it("a Bash call running for minutes reads active the whole time, the watchdog's quiet notwithstanding", () => {
    for (const ago of [10, 45, 130, 280]) {
      // the watchdog says active for its first 5 minutes of quiet and quiet after; the shell keeps it active throughout
      const word = ago < 300 ? "active" : "quiet";
      expect(agentStatus(agentOf(p, state({ eng1: { state: word, lastSeen: null, alive: true } }), live(ago, "shell")))).toBe("active");
    }
    const a = agentOf(p, state({ eng1: { state: "quiet", lastSeen: null, alive: true } }), live(14 * 60, "shell"));
    expect(agentStatus(a)).toBe("active");
    // no new words: an active ring says Active
    expect(agentWord(a)).toBe("Active");
  });
  it("mid-turn with no tool running is active too", () => {
    expect(agentStatus(agentOf(p, state({ eng1: { state: "quiet", lastSeen: null, alive: true } }), live(200, "busy")))).toBe("active");
  });
  it("idle as soon as its turn ends, though the transcript moved seconds ago and the watchdog still says active", () => {
    expect(agentStatus(agentOf(p, state({ eng1: { state: "active", lastSeen: null, alive: true } }), live(5, "idle")))).toBe("idle");
  });
  it("its heavy job still covers it while its Claude is idle (a background run)", () => {
    expect(agentStatus(agentOf(p, state({ eng1: { state: "quiet", lastSeen: null, alive: true, busy: true, job: "working on the PC" } }), live(600, "idle")))).toBe("active");
  });
  it("silent stays silent (the alarm's rule is the watchdog's, unchanged)", () => {
    expect(agentStatus(agentOf(p, state({ eng1: { state: "silent", lastSeen: null, alive: true } }), live(20 * 60, "shell")))).toBe("silent");
  });
  it("no status (no live Claude, a member on agy): the transcript and the watchdog decide, as before", () => {
    expect(agentStatus(agentOf(p, state({ eng1: { state: "quiet", lastSeen: null, alive: true } }), live(10)))).toBe("active");
    expect(agentStatus(agentOf(p, state({ eng1: { state: "active", lastSeen: null, alive: true } }), live(200)))).toBe("active");
    expect(agentStatus(agentOf(p, state({ eng1: { state: "quiet", lastSeen: null, alive: true } }), live(400)))).toBe("idle");
    // a status Claude Code may add later is no reading at all
    expect(agentStatus(agentOf(p, state({ eng1: { state: "active", lastSeen: null, alive: true } }), live(200, "compacting")))).toBe("active");
  });
  it("the PM's ring reads its vitals: working through a Bash call, idle at its turn's end", () => {
    const pm = { who: "PM", now: "", tree: "/w/repo" } as any;
    const vit = (s: string) => ({ at: NOW, trees: {}, sessions: { PM: { tokens: 1000, at: NOW - 300 } }, pm: { state: s, since: 0, tokens: null, cost: null } }) as any;
    expect(agentOf(pm, state({}), vit("working")).ring).toBe("active");
    expect(agentOf(pm, state({}), { ...vit("idle"), sessions: { PM: { tokens: 1000, at: NOW - 5 } } }).ring).toBe("idle");
    // at a prompt, or down mid-restart, is no turn running, though its transcript moved seconds ago
    for (const s of ["waiting", "down"]) expect(agentOf(pm, state({}), { ...vit(s), sessions: { PM: { tokens: 1000, at: NOW - 5 } } }).ring).toBe("idle");
  });
});

describe("the pulse carries each member's Claude status, and the PM's vitals count a shell as working (T348)", () => {
  let dir: string, sleepers: ChildProcess[] = [];
  const start = (pid: number) => { const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return f.slice(f.lastIndexOf(")") + 2).split(" ")[19]; };
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  /** A live "Claude" (a sleeping process: the Bash call's stand-in) with a session file in `cwd`. */
  const claude = (cwd: string, o: Record<string, unknown>) => {
    const s = spawn("sleep", ["120"], { stdio: "ignore" });
    sleepers.push(s);
    put(`${dir}/sessions/${s.pid}.json`, { pid: s.pid, procStart: start(s.pid!), sessionId: `s${s.pid}`, cwd, startedAt: Date.now(), statusUpdatedAt: Date.now(), ...o });
  };
  /** A session file whose process has ended (its Claude exited without tidying up). */
  const dead = (cwd: string, o: Record<string, unknown>) => {
    const r = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" });
    const pid = Number(r.stdout.trim());
    put(`${dir}/sessions/${pid}.json`, { pid, procStart: "1", sessionId: `dead${pid}`, cwd, startedAt: Date.now(), statusUpdatedAt: Date.now(), ...o });
  };
  const pulse = () => {
    const script = `import(${JSON.stringify(path.resolve(__dirname, "../core/board/pulse.mjs"))}).then(async m => console.log(JSON.stringify(await m.pulse({ name: "proj", project: ${JSON.stringify(dir + "/repo")}, board: ${JSON.stringify(dir + "/board.json")}, pmName: "pm-proj" }))))`;
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|CLAUDE)/.test(k)) env[k] = v;
    const r = spawnSync("node", ["--input-type=module", "-e", script], { encoding: "utf8", env: { ...env, HOME: dir, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/.claude/projects" } });
    expect(r.stderr).toBe("");
    return JSON.parse(r.stdout);
  };
  const transcript = (tree: string) => put(`${dir}/.claude/projects/${tree.replace(/[^A-Za-z0-9]/g, "-")}/t.jsonl`, { type: "user" });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t348-"));
    put(dir + "/machine.json", {});
    for (const n of ["eng1", "eng2", "eng3"]) { fs.mkdirSync(`${dir}/team/${n}`, { recursive: true }); transcript(`${dir}/team/${n}`); }
    put(dir + "/board.json", { people: ["eng1", "eng2", "eng3"].map(n => ({ who: n, now: "T1: x", tree: `${dir}/team/${n}` })) });
  });
  afterEach(() => { for (const s of sleepers) s.kill(); sleepers = []; fs.rmSync(dir, { recursive: true, force: true }); });

  it("shell while a Bash call runs, idle after; none with no live Claude", () => {
    claude(`${dir}/team/eng1`, { status: "shell" });
    claude(`${dir}/team/eng2`, { status: "idle" });
    const s = pulse().sessions;
    expect(s.eng1.status).toBe("shell");
    expect(s.eng2.status).toBe("idle");
    expect(s.eng3).toBeDefined();
    expect(s.eng3.status).toBeUndefined();
  });
  it("two live Claudes in one worktree: a working one wins over a newer idle one; else the newest", () => {
    claude(`${dir}/team/eng1`, { status: "shell", startedAt: Date.now() - 60_000 });
    claude(`${dir}/team/eng1`, { status: "idle", startedAt: Date.now() });
    claude(`${dir}/team/eng2`, { status: "idle", startedAt: Date.now() - 60_000 });
    claude(`${dir}/team/eng2`, { status: "busy", startedAt: Date.now() });
    const s = pulse().sessions;
    expect(s.eng1.status).toBe("shell");
    expect(s.eng2.status).toBe("busy");
  });
  it("a session file whose process has ended gives no status", () => {
    dead(`${dir}/team/eng3`, { status: "shell" });
    expect(pulse().sessions.eng3.status).toBeUndefined();
  });
  it("the PM running a Bash call reads working in the header, not blank", () => {
    claude(`${dir}/repo`, { status: "shell", name: "pm-proj" });
    expect(pulse().pm).toMatchObject({ state: "working" });
  });
});
