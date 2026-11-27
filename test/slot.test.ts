// A pool member's slot (core/slot.sh, core/slots.mjs, T103): one loop per member that takes an assignment, runs its
// Claude in place, shows free when that exits, and takes the next in the same process. Claude is a stub on PATH that
// records how it was run and waits for the test to let it exit; every path points into a scratch folder.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, slots: string, bin: string;
const loops: ChildProcess[] = [];

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, PATH: `${bin}:${process.env.PATH}`, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", ...extra };
}
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const json = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const slots_ = (...a: string[]) => spawnSync("node", [CORE + "/slots.mjs", ...a], { env: env(), encoding: "utf8" });
async function until(ok: () => boolean, what: string, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (ok()) return;
  const peek = (f: string) => { try { return fs.readFileSync(f, "utf8"); } catch { return "(none)"; } };
  throw new Error(`timed out waiting for ${what}\nterm.out: ${peek(dir + "/term.out")}\nslots: ${peek(slots + "/eng1.log")} ${fs.existsSync(slots) ? fs.readdirSync(slots).join(" ") : ""}`);
}
/** Starts a slot loop as its window would. */
function loop(name: string, ...extra: string[]) { return loopFrom(CORE, {}, name, ...extra); }
function loopFrom(core: string, more: Record<string, string>, name: string, ...extra: string[]) {
  const out = fs.openSync(`${dir}/${name}.out`, "a");
  const p = spawn("bash", [core + "/slot.sh", slots, name, `proj-${name}`, repo, ...extra], { env: env({ SLOT_CHECK_S: "1", CLAUDE_CODE_X: "inherited from the launcher", ...more }), stdio: ["ignore", out, out] });
  loops.push(p);
  return p;
}
const runs = () => { try { return fs.readFileSync(dir + "/runs", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "slot-test-"));
  repo = dir + "/proj"; state = dir + "/state"; slots = state + "/slots"; bin = dir + "/bin";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 2 });
  fs.mkdirSync(dir + "/wt/eng1", { recursive: true });
  // the stub claude: records its pid, folder, arguments and environment, then waits until the test lets it go
  put(bin + "/claude", `#!/usr/bin/env bash\nFD9=$([ -e /proc/$$/fd/9 ] && echo open || echo closed) node -e 'const e=process.env;console.log(JSON.stringify({pid:+process.argv[1],cwd:process.cwd(),args:process.argv.slice(2).join(" "),slot:e.RINGMASTER_SLOT||"",claudeEnv:e.CLAUDE_CODE_X||"",fd9:e.FD9}))' $$ "$@" >> ${dir}/runs\nwhile [ ! -f ${dir}/release-$$ ]; do sleep 0.05; done\nexit 7\n`);
  fs.chmodSync(bin + "/claude", 0o755);
});
afterEach(() => {
  for (const p of loops.splice(0)) p.kill("SIGKILL");
  spawnSync("pkill", ["-f", dir + "/bin/claude"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a slot runs one task after another in the same process (T103 target)", () => {
  it("runs task A, reads free when it exits, then runs task B in the same loop", async () => {
    const p = loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    const loopPid = json(`${slots}/eng1.state.json`).loop;
    expect(loopPid).toBe(p.pid);
    expect(slots_("open", "eng1").status).toBe(0);
    expect(slots_("claude", "eng1").status).toBe(1);

    // task A
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "tasks/A.md", "sid-a", "", "--", "claude", "--session-id", "sid-a", "--", "do A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start A");
    const a = runs()[0];
    expect(a).toMatchObject({ cwd: dir + "/wt/eng1", args: "--session-id sid-a -- do A", slot: "eng1", claudeEnv: "", fd9: "closed" });
    expect(json(`${slots}/eng1.state.json`)).toMatchObject({ loop: loopPid, state: "running" });
    await until(() => slots_("claude", "eng1").stdout.trim() === String(a.pid), "the slot to know A's pid");
    expect(fs.existsSync(`${slots}/eng1.json`)).toBe(false); // claimed

    // A exits: the slot is free, the same loop
    put(`${dir}/release-${a.pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free after A");
    expect(slots_("claude", "eng1").status).toBe(1);
    expect(fs.readFileSync(`${dir}/eng1.out`, "utf8")).toMatch(/\[claude exited with 7\][\s\S]*proj-eng1 · free/);

    // task B, in the same process
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "tasks/B.md", "sid-b", "", "--", "claude", "--session-id", "sid-b", "--", "do B").status).toBe(0);
    await until(() => runs().length === 2, "the stub to start B");
    expect(runs()[1].args).toBe("--session-id sid-b -- do B");
    expect(json(`${slots}/eng1.state.json`).loop).toBe(loopPid);
    expect(p.exitCode).toBe(null);
    const log = fs.readFileSync(`${slots}/eng1.log`, "utf8");
    expect(log).toMatch(/start sid-a\n.* exit 7\n.* start sid-b\n/);
    put(`${dir}/release-${runs()[1].pid}`, "");
  });

  it("an assignment written before the window opens runs when it starts; a second loop for the same slot stops at once", async () => {
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "x").status).toBe(0);
    loop("eng1");
    await until(() => runs().length === 1, "the stub to start");
    const second = loop("eng1");
    await until(() => second.exitCode !== null, "the second loop to stop");
    expect(fs.readFileSync(`${dir}/eng1.out`, "utf8")).toContain("another window already runs this slot");
    expect(runs()).toHaveLength(1);
  });

  it("a pool slot closes its loop while free once the pool is lowered below it; a slot outside the pool keeps going", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 1 });
    const p = loop("eng2", "--pool");
    const kept = loop("eng9");
    await until(() => p.exitCode !== null, "the eng2 loop to close");
    expect(fs.readFileSync(`${dir}/eng2.out`, "utf8")).toContain("the pool was lowered below eng2");
    expect(slots_("open", "eng2").status).toBe(1);
    await new Promise(r => setTimeout(r, 1500));
    expect([kept.exitCode, slots_("open", "eng9").status]).toEqual([null, 0]);
  });

  it("a waiting assignment is never replaced: a second one is refused", () => {
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    const second = slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "-", "sid-b", "", "--", "claude", "B");
    expect([second.status, second.stderr]).toEqual([3, expect.stringContaining("eng1 already has an assignment waiting")]);
    expect(json(`${slots}/eng1.json`)).toMatchObject({ branch: "feature/a", sid: "sid-a" });
    expect(fs.readdirSync(slots).filter(f => f.endsWith(".tmp"))).toEqual([]);
  });

  it("the loop calls the harness through its current release: a sync that swaps the release mid-loop changes nothing", async () => {
    // a harness root as bin/ringmaster keeps it: releases/<hash>/core, and current pointing at one
    const h = dir + "/hroot";
    const release = (n: string) => { fs.mkdirSync(`${h}/releases/${n}`, { recursive: true }); fs.cpSync(CORE, `${h}/releases/${n}/core`, { recursive: true }); fs.rmSync(`${h}/current`, { force: true }); fs.symlinkSync(`${h}/releases/${n}`, `${h}/current`); };
    release("r1");
    // started as team.sh starts it: from the release folder it was resolved to
    const p = loopFrom(`${h}/releases/r1/core`, { RINGMASTER_HARNESS: h }, "eng1", "--pool");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // a sync: a new release, the old folder removed
    release("r2");
    fs.rmSync(`${h}/releases/r1`, { recursive: true });
    await new Promise(r => setTimeout(r, 2500)); // past a pool check (SLOT_CHECK_S=1)
    expect(p.exitCode).toBe(null);
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start A");
    put(`${dir}/release-${runs()[0].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free after A");

    // no harness to be found at all: the assignment stays, with an error line, and runs once the harness is back
    fs.rmSync(`${h}/current`);
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/b", "-", "sid-b", "", "--", "claude", "B").status).toBe(0);
    await until(() => /error the assignment could not be read/.test(fs.readFileSync(`${slots}/eng1.log`, "utf8")), "the error line");
    expect(fs.existsSync(`${slots}/eng1.json`)).toBe(true);
    expect(p.exitCode).toBe(null);
    expect(runs()).toHaveLength(1);
    fs.symlinkSync(`${h}/releases/r2`, `${h}/current`);
    await until(() => runs().length === 2, "B to start once the harness is back");
    expect(runs()[1].args).toBe("B");
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);
});

describe("ringmaster team gives a pool member's tasks to its one slot window (T103 target)", () => {
  const BRIEF = (id: string) => `# ${id}\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n`;
  const gitR = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  const team = (branch: string, brief: string) => spawnSync(ROOT + "/bin/ringmaster", ["team", "eng1", branch, brief], { env: env({ SLOT_CHECK_S: "1" }), encoding: "utf8" });
  const sessions = (...a: string[]) => spawnSync("node", [CORE + "/sessions.mjs", ...a], { env: env(), encoding: "utf8" });
  const opens = () => { try { return fs.readFileSync(dir + "/opens", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
  beforeEach(() => {
    fs.mkdirSync(repo, { recursive: true });
    gitR("init", "-q", "-b", "main");
    put(repo + "/.gitignore", "docs/\n");
    gitR("add", "-A"); gitR("commit", "-q", "-m", "x");
    for (const id of ["T1-a", "T2-b"]) put(`${repo}/docs/tasks/${id}.md`, BRIEF(id));
    put(repo + "/docs/team-status.json", { updated: "x", people: [], done: [] });
    // a terminal that runs what it is given (the slot loop) in the background, and records each window it opened
    put(dir + "/term", `#!/bin/sh\necho "$*" >> ${dir}/opens\nexec "$@" >> ${dir}/term.out 2>&1\n`);
    fs.chmodSync(dir + "/term", 0o755);
    put(dir + "/machine.json", { terminal: dir + "/term" });
  });
  afterEach(() => { const s = json(`${slots}/eng1.state.json`); if (s?.loop) try { process.kill(s.loop, "SIGKILL"); } catch {} });

  it("task A runs in the slot; it exits and the slot reads free; task B runs in the same loop, with no second window", async () => {
    const a = team("feature/a", "tasks/T1-a.md");
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain("(its slot window, opened now)");
    await until(() => runs().length === 1, "the stub to start A");
    expect(runs()[0]).toMatchObject({ cwd: repo + "-team/eng1", slot: "eng1" });
    expect(runs()[0].args).toContain("--name proj-eng1");
    const loopPid = json(`${slots}/eng1.state.json`).loop;
    await until(() => /running|idle|busy|starting/.test(sessions("list").stdout) && !/free/.test(sessions("list").stdout), "the registry to see A running");

    // A reports done and exits
    fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    put(`${dir}/release-${runs()[0].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    expect(sessions("list").stdout).toContain("\tfree");
    expect(spawnSync("node", [CORE + "/pool.mjs", "pick"], { env: env(), encoding: "utf8" }).stdout.trim()).toBe("eng1");

    const b = team("feature/b", "tasks/T2-b.md");
    expect(b.status, b.stderr).toBe(0);
    expect(b.stdout).toContain("(in its slot window)");
    await until(() => runs().length === 2, "the stub to start B");
    expect(runs()[1].args).toContain("T2-b.md");
    expect(json(`${slots}/eng1.state.json`).loop).toBe(loopPid);
    expect(opens()).toHaveLength(1);
    expect(json(state + "/sessions.json").members).toEqual([expect.objectContaining({ name: "eng1", slot: true, task: "tasks/T2-b.md" })]);
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  const done = (branch: string | null, text: string) => fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text, ...(branch ? { branch } : {}) }) + "\n");
  const reply = (...a: string[]) => spawnSync(ROOT + "/bin/ringmaster", ["reply", "--back", ...a], { env: env(), encoding: "utf8" });
  const inboxLines = () => fs.readFileSync(`${repo}/docs/inbox/eng1.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));
  /** Runs a task through the slot to its done, and returns its conversation id. */
  async function task(branch: string, brief: string, n: number) {
    const t = team(branch, brief);
    expect(t.status, t.stderr).toBe(0);
    await until(() => runs().length === n, `the stub to start ${brief}`);
    const sid = json(state + "/sessions.json").last.eng1.session;
    done(branch, `${brief} landed`);
    put(`${dir}/release-${runs()[n - 1].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    return sid;
  }

  it("a send-back to a member that has exited resumes its conversation in the slot, with the reply as its prompt", async () => {
    const sid = await task("feature/a", "tasks/T1-a.md", 1);
    const r = reply("eng1", "the test for x fails");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("its conversation for feature/a resumes in its slot window");
    await until(() => runs().length === 2, "the stub to resume");
    expect(runs()[1].args).toContain(`--resume ${sid}`);
    expect(runs()[1].args).toContain("The PM sends your work back (ringmaster reply --back):\n\nthe test for x fails");
    expect(opens()).toHaveLength(1);
    const lines = inboxLines();
    // the send-back, then the slot start's own line: the last done is no longer the latest line
    expect(lines.slice(-2)).toMatchObject([{ kind: "answer", back: true }, { kind: "progress", text: "resumed in its slot on feature/a" }]);
    expect(json(`${state}/member-notes/eng1.json`)).toEqual({ session: sid, n: lines.length });
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  it("a send-back resumes the conversation for the card's branch, not the member's latest; with none recorded it refuses", async () => {
    const sidA = await task("feature/a", "tasks/T1-a.md", 1);
    const sidB = await task("feature/b", "tasks/T2-b.md", 2);
    expect(sidB).not.toBe(sidA);
    // A's card, named
    const r = reply("--branch", "feature/a", "eng1", "fix A");
    expect(r.status, r.stderr).toBe(0);
    await until(() => runs().length === 3, "A to resume");
    expect(runs()[2].args).toContain(`--resume ${sidA}`);
    expect(runs()[2].args).toContain("Act on it in this same task, on feature/a");
    expect(spawnSync("git", ["-C", repo + "-team/eng1", "branch", "--show-current"], { encoding: "utf8" }).stdout.trim()).toBe("feature/a");
    done("feature/a", "A fixed");
    put(`${dir}/release-${runs()[2].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // unnamed: the latest done's branch (A's again, now)
    expect(reply("eng1", "and once more").status).toBe(0);
    await until(() => runs().length === 4, "A to resume again");
    expect(runs()[3].args).toContain(`--resume ${sidA}`);
    done("feature/a", "A fixed again");
    put(`${dir}/release-${runs()[3].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // a branch with no conversation recorded, and a done that names none: refused, nothing resumed, the line kept
    const no = reply("--branch", "feature/zzz", "eng1", "fix zzz");
    expect([no.status, no.stderr]).toEqual([1, expect.stringContaining("not resumed: no conversation of eng1's is recorded for feature/zzz")]);
    done(null, "an old-style done");
    const none = reply("eng1", "fix it");
    expect([none.status, none.stderr]).toEqual([1, expect.stringContaining("eng1's latest done names no branch. Name it with --branch <branch>")]);
    await new Promise(r => setTimeout(r, 1500));
    expect(runs()).toHaveLength(4);
    expect(inboxLines().filter(l => l.back).map(l => l.text)).toEqual(["fix A", "and once more", "fix zzz", "fix it"]);
  }, 60_000);

  it("two ringmaster team calls for one member at once: one task lands, the other is refused, never overwritten", async () => {
    const both = await Promise.all(["feature/a", "feature/b"].map((b, i) => new Promise<{ code: number | null; err: string }>(res => {
      const p = spawn(ROOT + "/bin/ringmaster", ["team", "eng1", b, `tasks/${i ? "T2-b" : "T1-a"}.md`], { env: env({ SLOT_CHECK_S: "1" }) });
      let err = ""; p.stderr.on("data", d => (err += d)); p.on("close", code => res({ code, err }));
    })));
    expect(both.map(x => x.code).sort()).toEqual([0, 1]);
    expect(both.find(x => x.code === 1)!.err).toMatch(/slot is already running a task|already has an assignment waiting/);
    await until(() => runs().length === 1, "the one task to start");
    await new Promise(r => setTimeout(r, 1000));
    expect(runs()).toHaveLength(1);
    expect(opens()).toHaveLength(1);
    // the task that landed is on the branch its worktree is on
    const br = spawnSync("git", ["-C", repo + "-team/eng1", "branch", "--show-current"], { encoding: "utf8" }).stdout.trim();
    expect(runs()[0].args).toContain(br === "feature/a" ? "T1-a.md" : "T2-b.md");
    put(`${dir}/release-${runs()[0].pid}`, "");
  }, 30_000);
});

describe("a member exits at done (T103)", () => {
  it("its Stop hook ends its Claude once its latest inbox line is done, and the slot goes free; not before", async () => {
    const bin2 = dir + "/bin2";
    // a Claude stand-in that runs the member's Stop hook (core/member-notes.mjs) each time the test asks for a turn's end
    put(bin2 + "/claude", `#!/usr/bin/env bash\necho $$ >> ${dir}/hookruns\nwhile :; do\n  if [ -f ${dir}/stop ]; then rm -f ${dir}/stop; echo '{"hook_event_name":"Stop","session_id":"s1"}' | node ${CORE}/member-notes.mjs; fi\n  sleep 0.1\ndone\n`);
    fs.chmodSync(bin2 + "/claude", 0o755);
    loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    const r = spawnSync("node", [CORE + "/slots.mjs", "assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "s1", "", "--", "claude"], { env: env({ PATH: `${bin2}:${process.env.PATH}` }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    await until(() => slots_("claude", "eng1").status === 0, "the stand-in to start");
    const inbox = (kind: string) => fs.appendFileSync((fs.mkdirSync(repo + "/docs/inbox", { recursive: true }), `${repo}/docs/inbox/eng1.jsonl`), JSON.stringify({ at: new Date().toISOString(), kind, text: kind === "done" ? "T1 landed" : "step" }) + "\n");
    inbox("progress");
    put(dir + "/stop", "");
    await until(() => !fs.existsSync(dir + "/stop"), "the turn's end");
    await new Promise(r => setTimeout(r, 3000));
    expect(slots_("claude", "eng1").status).toBe(0); // not done: still running
    inbox("done");
    put(dir + "/stop", "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to go free after done");
    expect(fs.readFileSync(`${slots}/eng1.log`, "utf8")).toMatch(/exit 143\n$/);
    expect(fs.readFileSync(state + "/agents.jsonl", "utf8")).toContain(`"event":"slot-exit-done","name":"eng1"`);
  }, 30_000);

  it("done, but its pid file's start time isn't this Claude's (a reused pid): ends nothing", async () => {
    fs.mkdirSync(slots, { recursive: true });
    put(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    // the hook runs under this shell, whose pid the file names, with a start time that isn't its own
    const sh = spawnSync("bash", ["-c", `echo "$$ 1" > ${slots}/eng1.pid; echo '{"hook_event_name":"Stop","session_id":"s1"}' | node ${CORE}/member-notes.mjs; sleep 3; echo alive`], { env: env({ RINGMASTER_SLOT: "eng1", REPORT_NAME: "eng1" }), encoding: "utf8" });
    expect([sh.status, sh.stdout.trim()]).toEqual([0, "alive"]);
    expect(fs.existsSync(state + "/agents.jsonl") ? fs.readFileSync(state + "/agents.jsonl", "utf8") : "").not.toContain("slot-exit-done");
  }, 15_000);

  it("the slot's Claude is the process recorded at launch: a pid file whose start time differs names no Claude", async () => {
    loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start");
    await until(() => slots_("claude", "eng1").status === 0, "the slot to know its Claude");
    const [pid, start] = fs.readFileSync(`${slots}/eng1.pid`, "utf8").trim().split(" ");
    expect(pid).toBe(String(runs()[0].pid));
    expect(start).toBe(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[19]);
    put(`${slots}/eng1.pid`, `${pid} 1`);
    expect(slots_("claude", "eng1").status).toBe(1);
    put(`${slots}/eng1.pid`, `${pid} ${start}`);
    put(`${dir}/release-${pid}`, "");
  }, 30_000);

  it("done, but not my process: a hook whose slot pid file names a process it doesn't run under ends nothing", async () => {
    // the pid file names another process (another slot's Claude, a reused pid): not this hook's ancestor
    const other = spawn("sleep", ["30"]);
    fs.mkdirSync(slots, { recursive: true });
    put(`${slots}/eng1.pid`, String(other.pid));
    put(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    const r = spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ RINGMASTER_SLOT: "eng1", REPORT_NAME: "eng1" }), input: JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    await new Promise(res => setTimeout(res, 3000));
    expect(other.exitCode).toBe(null);
    expect(other.signalCode).toBe(null);
    expect(fs.existsSync(state + "/agents.jsonl") ? fs.readFileSync(state + "/agents.jsonl", "utf8") : "").not.toContain("slot-exit-done");
    other.kill();
  }, 15_000);
});
