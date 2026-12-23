// T117: nothing a member or a PC job starts is left running. The PC side runs in bash under a fake home (the PC
// script's own lines, core/heavy.mjs), and end to end through `ringmaster heavy` with ssh stubbed by a script that runs
// the "remote" command locally.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guardLines, longSlots, runLines, slotLockLines } from "../core/heavy.mjs";
import { unboundedWait } from "../core/tool-guard.mjs";

const BIN = path.resolve(__dirname, "../bin/ringmaster");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now() + ms; while (!f()) { if (Date.now() > t) throw new Error("timed out"); await wait(50); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readPid = (f: string) => { try { return Number(fs.readFileSync(f, "utf8").trim()) || 0; } catch { return 0; } };
const strays: number[] = [];
const killStrays = () => { for (const p of strays.splice(0)) { try { process.kill(p, "SIGKILL"); } catch {} } };

describe("a PC job's process group (the PC script in bash, fake home)", () => {
  let home: string, d: string;
  const kids: ReturnType<typeof spawn>[] = [];
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "leftovers-")); d = home + "/.heavy-slots"; });
  afterEach(() => { for (const k of kids.splice(0)) k.kill("SIGKILL"); killStrays(); fs.rmSync(home, { recursive: true, force: true }); });
  type Job = { c: ReturnType<typeof spawn>; err: string; done: Promise<number | null> };
  /** The PC script around `body` (a bash command line): guard, a slot, the command in its own group. */
  const pcJob = (body: string, o: { job?: string; live?: string[]; slots?: number } = {}): Job => {
    const script = ["set -e", ...guardLines(), ...slotLockLines({ kind: "suite", slots: o.slots ?? 1, label: "t117", job: o.job ?? "lap:1", live: o.live ?? [] }),
      ...runLines(["bash", "-c", body])].join("\n");
    const c = spawn("bash", ["-c", script], { env: { ...process.env, HOME: home }, stdio: ["pipe", "ignore", "pipe"] });
    kids.push(c);
    const j: Job = { c, err: "", done: new Promise((r) => c.on("exit", (code, sig) => r(code ?? (sig ? 128 : null)))) };
    c.stderr!.on("data", (x) => (j.err += x));
    return j;
  };
  /** A command that leaves a server (a sleep) behind, its pid in <home>/server, then waits for <home>/stop. */
  const leaves = (then = "exit 4") => `sleep 9999 >/dev/null 2>&1 & echo $! > ${home}/server; until [ -e ${home}/stop ]; do sleep 0.05; done; ${then}`;
  const server = () => readPid(home + "/server");
  const held = (i = 0) => spawnSync("flock", ["-n", `${d}/${i}.lock`, "true"]).status === 1;

  it("stops the server a command left when the command ends, with its exit code and the slot free", async () => {
    const j = pcJob(leaves("exit 4"));
    await until(() => server() > 0); strays.push(server());
    expect(alive(server())).toBe(true);
    fs.writeFileSync(home + "/stop", "");
    expect(await j.done).toBe(4);
    await until(() => !alive(server()), 3000);
    expect(held()).toBe(false);
  });

  it("stops it when the command fails, and when the script is stopped (TERM, as a time-out does)", async () => {
    const f = pcJob(`sleep 9999 >/dev/null 2>&1 & echo $! > ${home}/server; false`);
    expect(await f.done).toBe(1);
    strays.push(server());
    await until(() => !alive(server()), 3000);
    fs.rmSync(home + "/server");
    const t = pcJob(leaves());
    await until(() => server() > 0); strays.push(server());
    t.c.kill("SIGTERM");
    expect(await t.done).toBe(143);
    await until(() => !alive(server()), 3000);
    expect(held()).toBe(false);
  });

  it("stops a server that left the job's group and session (setsid, as a daemon does), by the tag in its environment", async () => {
    // the server writes its own pid: `setsid sleep & echo $!` names the setsid that forks away when it leads a group (T352)
    const j = pcJob(`setsid bash -c 'echo $$ > ${home}/server; exec sleep 9999' >/dev/null 2>&1 & until [ -e ${home}/stop ]; do sleep 0.05; done; exit 0`);
    await until(() => server() > 0); strays.push(server());
    const sid = Number(fs.readFileSync(`/proc/${server()}/stat`, "utf8").split(") ")[1].split(" ")[3]);
    expect(sid).toBe(server()); // its own session: the group and session kill can't reach it
    fs.writeFileSync(home + "/stop", "");
    expect(await j.done).toBe(0);
    await until(() => !alive(server()), 3000);
  });

  it("stops the whole job when its ssh drops (the script's stdin ends)", async () => {
    const j = pcJob(leaves());
    await until(() => server() > 0); strays.push(server());
    j.c.stdin!.end();
    await j.done;
    await until(() => !alive(server()), 3000);
    expect(held()).toBe(false);
  });

  it("never stops the shell holding the slot lock: it outlives the group kill and lets the lock go itself", async () => {
    // the command TERMs its own group, ignoring it itself: had that reached the script's shell, it would exit 143
    const j = pcJob(`sleep 9999 >/dev/null 2>&1 & echo $! > ${home}/server; trap "" TERM; kill -TERM 0; exit 5`);
    expect(await j.done).toBe(5);
    strays.push(server());
    expect(alive(server())).toBe(false);
    expect(held()).toBe(false);
  });

  /** A process's start time (/proc/<pid>/stat field 22). */
  const started = (pid: number) => fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
  /** A slot held as a job whose laptop side died leaves it: a shell holding <i>.lock and a group of its own, marked
   *  with a .job naming `job` (written a minute ago, its .who before it). */
  const orphan = (job: string, i = 0, o: { start?: string } = {}) => {
    fs.mkdirSync(d, { recursive: true });
    const holder = spawn("bash", ["-c", `exec 9>"${d}/${i}.lock"; flock 9; exec sleep 9999`], { stdio: "ignore" });
    const group = spawn("sleep", ["9999"], { stdio: "ignore", detached: true });
    strays.push(holder.pid!, group.pid!);
    fs.writeFileSync(`${d}/${i}.who`, "ringmaster heavy t87-run since 09:00Z\n");
    fs.writeFileSync(`${d}/${i}.job`, `${job} ${holder.pid} ${o.start ?? started(holder.pid!)} ${group.pid}\n`);
    const t = Date.now() / 1000;
    fs.utimesSync(`${d}/${i}.who`, t - 120, t - 120); fs.utimesSync(`${d}/${i}.job`, t - 60, t - 60);
    return { holder: holder.pid!, group: group.pid! };
  };

  it("frees a slot held by a job whose laptop side is gone, stopping its holder and group, with one log line", async () => {
    const o = orphan("lap:999991");
    await until(() => held());
    // another job polling for the slot (any project's): it has the lock file open, and is never stopped
    const poller = spawn("bash", ["-c", `exec 8>"${d}/0.lock"; while :; do sleep 0.05; done`], { stdio: "ignore" });
    strays.push(poller.pid!);
    await wait(200);
    const j = pcJob(leaves("exit 0"), { job: "lap:1", live: ["lap:7"] });
    await until(() => server() > 0); strays.push(server());
    expect(alive(o.holder)).toBe(false);
    expect(alive(o.group)).toBe(false);
    expect(alive(poller.pid!)).toBe(true);
    const log = fs.readFileSync(`${d}/freed.log`, "utf8").trim().split("\n");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(new RegExp(`freed pc slot 0, ringmaster heavy t87-run since 09:00Z: its laptop side \\(lap:999991\\) is gone; stopped ${o.holder} and group ${o.group}$`));
    expect(j.err).toContain("ringmaster heavy: freed pc slot 0, ringmaster heavy t87-run since 09:00Z");
    fs.writeFileSync(home + "/stop", "");
    expect(await j.done).toBe(0);
  });

  it("leaves a held slot alone when its job is live, from another laptop, newer than this job, or its script's pid reused", { timeout: 25_000 }, async () => {
    const cases: [string, { live?: string[] }, boolean, string?][] = [["lap:999992", { live: ["lap:999992"] }, false], ["other:999993", {}, false], ["lap:999994", {}, true], ["lap:999995", {}, false, "1"]];
    for (const [job, o, fresh, start] of cases) {
      fs.rmSync(d, { recursive: true, force: true });
      const h = orphan(job, 0, { start });
      if (fresh) { const t = Date.now() / 1000; fs.utimesSync(`${d}/0.job`, t, t); }
      await until(() => held());
      const j = pcJob(leaves(), { job: "lap:1", ...o });
      await wait(2500);
      expect(server(), job).toBe(0);
      expect(alive(h.holder), job).toBe(true);
      expect(fs.existsSync(`${d}/freed.log`), job).toBe(false);
      j.c.kill("SIGKILL"); process.kill(h.holder, "SIGKILL");
    }
  });
});

describe("the watchdog's alarm for a slot held over 2 hours", () => {
  const now = Date.parse("2026-11-24T12:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  it("names the job and its member, once per job, past 2 hours of running only", () => {
    const list = [
      { pid: 11, tree: "/team/eng8", label: "t87-run", kind: "suite", machine: "pc", state: "running", since: ago(130) },
      { pid: 12, tree: "/team/eng2/sub", label: "cap", kind: "capture", machine: "laptop", state: "running", since: ago(119) },
      { pid: 13, tree: "/team/eng3", label: "waits", kind: "suite", machine: "pc", state: "waiting", since: ago(300) },
      { pid: 14, tree: "/elsewhere/x", label: "b", kind: null, machine: "laptop", state: "running", since: ago(125) },
    ];
    const alarms = longSlots(list, (t) => (t.startsWith("/team/eng8") ? "eng8" : undefined), now);
    expect(alarms.map((a) => a.id)).toEqual(["W-slot-11", "W-slot-14"]);
    expect(alarms[0].title).toBe("eng8's suite job t87-run has held a PC slot 2h10");
    expect(alarms[0].snooze).toBe("slot 11");
    expect(alarms[1].title).toBe("x's heavy job b has held the laptop's slot 2h05");
  });
});

describe("ringmaster heavy end to end, ssh stubbed: nothing left on the PC", () => {
  let dir: string, laptop: string, home: string;
  const sh = (cwd: string, ...cmd: string[]) => execFileSync(cmd[0], cmd.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "TEST_WORKERS") e[k] = v;
    return { ...e, HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host", STUB_HOME: home, RINGMASTER_PROJECT: laptop, RINGMASTER_CONFIG: dir + "/machine.json",
      HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", RINGMASTER_STATE: dir + "/state" };
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "leftovers-e2e-"));
    laptop = dir + "/laptop"; home = dir + "/home";
    fs.mkdirSync(laptop); fs.mkdirSync(home);
    fs.writeFileSync(dir + "/ssh", `#!/usr/bin/env bash
G=; while [ $# -gt 0 ]; do case "$1" in -o|-p|-l|-E) shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname 10.9.9.9"; exit 0; fi
cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*"
`, { mode: 0o755 });
    fs.mkdirSync(laptop + "/.ringmaster");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "true" } }));
    // a job that starts a server, says so, and ends (or waits for <home>/stop)
    fs.writeFileSync(laptop + "/job.sh", `sleep 9999 >/dev/null 2>&1 & echo $! > "$HOME/server"\n[ "$1" = wait ] && until [ -e "$HOME/stop" ]; do sleep 0.05; done\nexit 0\n`);
    sh(laptop, "git", "init", "-q", "-b", "main");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    sh(home, "git", "init", "-q", "--bare", "proj.git");
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 2, slots: 1 }));
  });
  afterEach(() => { killStrays(); fs.rmSync(dir, { recursive: true, force: true }); });
  const server = () => readPid(home + "/server");

  it("a job that leaves a server: the server is gone once the job has ended", { timeout: 30_000 }, () => {
    const r = spawnSync(BIN, ["heavy", "t", "--kind", "suite", "bash", "job.sh"], { cwd: laptop, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(r.stdout).toContain("on pc:");
    expect(r.status).toBe(0);
    strays.push(server());
    expect(server()).toBeGreaterThan(0);
    expect(alive(server())).toBe(false);
  });

  it("the laptop's ringmaster heavy killed outright mid-job: the PC side stops the job and its server", { timeout: 30_000 }, async () => {
    const c = spawn(BIN, ["heavy", "t", "--kind", "suite", "bash", "job.sh", "wait"], { cwd: laptop, env: env(), stdio: ["ignore", "ignore", "ignore"], detached: true });
    await until(() => server() > 0, 15000); strays.push(server());
    expect(alive(server())).toBe(true);
    // the laptop side only: bin/ringmaster and its node. The stub ssh is the "PC" here (it execs the script), so it and
    // what it started stay, as the PC's side does when the laptop's process dies
    const laptopSide = spawnSync("pgrep", ["-g", String(c.pid)], { encoding: "utf8" }).stdout.trim().split("\n").map(Number).filter(Boolean)
      .filter((p) => { try { const cmd = fs.readFileSync(`/proc/${p}/cmdline`, "utf8"); return cmd.includes("bin/ringmaster") || cmd.includes("heavy.mjs"); } catch { return false; } });
    expect(laptopSide.length).toBeGreaterThan(0);
    for (const p of laptopSide) try { process.kill(p, "SIGKILL"); } catch {}
    await until(() => !alive(server()), 8000);
  });
});

describe("the tool guard: no unbounded wait in a member's Bash call", () => {
  const GUARD = path.resolve(__dirname, "../core/tool-guard.mjs");
  const hook = (command: string, pm = false) => {
    const e: NodeJS.ProcessEnv = { ...process.env }; delete e.RINGMASTER_PM; if (pm) e.RINGMASTER_PM = "1";
    const r = spawnSync("node", [GUARD], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), env: e, encoding: "utf8", cwd: os.tmpdir() });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason as string : "";
  };
  it("refuses until/while with sleep and tail -f, naming the fix", () => {
    for (const [c, what] of [
      ["until grep -q '^done' /tmp/ringmaster/t87-run.log; do sleep 30; done", "an until loop with sleep"],
      ["while ! curl -s localhost:5173 >/dev/null; do sleep 1; done; echo up", "a while loop with sleep"],
      ["cd x && while true; do date; sleep 60; done", "a while loop with sleep"],
      ["tail -f /tmp/run.log", "tail -f"],
      ["tail -n 50 -F /tmp/run.log | grep done", "tail -f"],
      ["tail --follow=name x.log", "tail -f"],
      ["until [ -e x.done ]\ndo\n  sleep 1\ndone", "an until loop with sleep"],
      ["bash -c 'while true; do sleep 5; done'", "a while loop with sleep"],
    ]) {
      expect(unboundedWait(c), c).toBe(what);
      const why = hook(c);
      expect(why, c).toContain(`An unbounded wait (${what})`);
      expect(why).toContain("timeout 900 bash -c 'until …; do sleep 10; done'");
      expect(why).toContain("ringmaster heavy");
    }
  });
  it("allows them with a timeout or a deadline of their own, and leaves other loops and tails alone", () => {
    for (const c of [
      "timeout 900 bash -c 'until grep -q ^done /tmp/t87-run.log; do sleep 30; done'",
      "timeout -s KILL 10m tail -f /tmp/run.log",
      "timeout --signal=TERM 60 tail -F x.log",
      "end=$((SECONDS+600)); until [ -e done ] || [ $SECONDS -ge $end ]; do sleep 5; done",
      "i=0; while [ $i -lt 30 ]; do sleep 1; i=$((i+1)); done",
      "for i in 1 2 3; do sleep 1; done",
      "while read -r l; do echo \"$l\"; done < file",
      "tail -n 20 /tmp/run.log",
      "grep -c 'until' notes.md && sleep 2",
      "tail -n 5 a.log\nrm -rf x",
      "while read -r l; do echo \"$l\"; done < file\nsleep 2",
      "git commit -m \"wait until ready\" && sleep 2",
    ]) {
      expect(unboundedWait(c), c).toBe("");
      expect(hook(c), c).toBe("");
    }
  });
  it("is a member's rule: the PM's session isn't refused for it", () => {
    expect(hook("tail -f /tmp/x.log", true)).toBe("");
  });
});

describe("what a member's Claude started (core/sessions.mjs)", () => {
  let dir: string, repo: string, state: string, team: string;
  const CORE = path.resolve(__dirname, "../core");
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
  const env = (extra: Record<string, string> = {}) => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("SESSIONS_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
      RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json",
      SESSIONS_SYSTEMCTL: dir + "/systemctl", ...extra };
  };
  const sessions = (args: string[]) => spawnSync("node", [CORE + "/sessions.mjs", ...args], { env: env(), encoding: "utf8" });
  const logged = () => { try { return fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const kids: ReturnType<typeof spawn>[] = [];
  /** A stand-in Claude (bash under the name claude) running Bash-tool shells (scripts under .claude/shell-snapshots/)
   *  and one process of its own that isn't a shell (as an MCP server is). Each shell's script is in `shells`. */
  const fakeClaude = (shells: Record<string, string>, cwd = `${team}/eng1`) => {
    fs.mkdirSync(cwd, { recursive: true });
    fs.symlinkSync("/bin/bash", dir + "/claude");
    for (const [n, body] of Object.entries(shells)) put(`${dir}/.claude/shell-snapshots/${n}.sh`, body);
    const lines = [`sleep 9998 & echo $! > ${dir}/own`, ...Object.keys(shells).map((n) => `bash ${dir}/.claude/shell-snapshots/${n}.sh &`), "wait"];
    const c = spawn(dir + "/claude", ["-c", lines.join("\n")], { env: env(), stdio: "ignore", cwd });
    kids.push(c);
    return c;
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "leftover-shells-"));
    repo = dir + "/proj"; team = dir + "/proj-team"; state = dir + "/state";
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs" });
    put(repo + "/docs/team-status.json", { updated: "x", people: [], done: [] });
    put(dir + "/systemctl", `#!/bin/sh\necho "$*" >> ${dir}/stops\n`);
    fs.chmodSync(dir + "/systemctl", 0o755);
  });
  afterEach(() => {
    for (const k of kids.splice(0)) k.kill("SIGKILL");
    for (const f of ["own", "server"]) { const p = readPid(`${dir}/${f}`); if (p) strays.push(p); }
    killStrays();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const server = `sleep 9999 & echo $! > ${"$DIR"}/server; wait\n`;

  it("closing a member's window stops its Claude's shells and what they started, not the Claude nor its own processes", async () => {
    const c = fakeClaude({ srv: server.replace("$DIR", dir) });
    await until(() => readPid(dir + "/server") > 0 && readPid(dir + "/own") > 0);
    const srv = readPid(dir + "/server"), own = readPid(dir + "/own");
    expect(sessions(["add", "eng1", "ringmaster-proj-eng1-1", `${team}/eng1`, "feature/x", "docs/tasks/X.md"]).status).toBe(0);
    put(dir + "/probe.json", { eng1: { unit: true, claude: c.pid, status: "idle", since: 0, waiting: false, shells: 0, heavy: null, dirty: 0 } });
    const r = sessions(["close", "eng1"]);
    expect(r.status, r.stderr).toBe(0);
    expect(alive(srv)).toBe(false);
    expect(alive(c.pid!)).toBe(true);
    expect(alive(own)).toBe(true);
    expect(logged().find((l) => l.event === "leftover-stop")).toMatchObject({ name: "eng1", claude: c.pid, children: 1, why: "closed by hand" });
    expect(fs.readFileSync(dir + "/stops", "utf8")).toContain("stop ringmaster-proj-eng1-1");
  });

  it("report.sh done stops the member's other shells and leaves the one it runs in; not for a window the registry didn't open", async () => {
    // the stand-in Claude runs in the member's worktree, which the registry has
    fs.mkdirSync(`${team}/eng1`, { recursive: true });
    expect(sessions(["add", "eng1", "ringmaster-proj-eng1-1", `${team}/eng1`, "feature/x", "docs/tasks/X.md"]).status).toBe(0);
    const c = fakeClaude({
      srv: server.replace("$DIR", dir),
      done: `until [ -s ${dir}/server ]; do sleep 0.05; done; REPORT_NAME=eng1 bash ${CORE}/report.sh done "finished" > ${dir}/out 2>&1; echo $? > ${dir}/rc\n`,
    });
    await until(() => fs.existsSync(dir + "/rc"), 15000);
    const srv = readPid(dir + "/server");
    expect(fs.readFileSync(dir + "/rc", "utf8").trim(), fs.readFileSync(dir + "/out", "utf8")).toBe("0");
    expect(fs.readFileSync(dir + "/out", "utf8")).toMatch(new RegExp(`stopped eng1's shell \\d+ and 1 under it: .*srv\\.sh`));
    expect(alive(srv)).toBe(false);
    expect(alive(c.pid!)).toBe(true);
    expect(logged().filter((l) => l.event === "leftover-stop")).toHaveLength(1);
    // another Claude in a folder the registry has no entry for: left alone
    for (const k of kids.splice(0)) k.kill("SIGKILL");
    fs.rmSync(dir + "/claude"); fs.rmSync(dir + "/server");
    const other = fakeClaude({ srv: server.replace("$DIR", dir) }, dir);
    await until(() => readPid(dir + "/server") > 0);
    const r = sessions(["shells", "eng1", "--claude", String(other.pid)]);
    expect(r.stdout).toContain("isn't one the registry started");
    expect(alive(readPid(dir + "/server"))).toBe(true);
  });

  it("a shell waiting over an hour is named once under the member's card; a young one isn't", async () => {
    const c = fakeClaude({ srv: server.replace("$DIR", dir) });
    await until(() => readPid(dir + "/server") > 0);
    const code = `
      const s = await import(${JSON.stringify(CORE + "/sessions.mjs")});
      const young = s.longShells(${c.pid});
      const shells = s.shellsOf(${c.pid}).map((x) => ({ ...x, mins: 70 }));
      const first = s.flagShells("eng8", shells, { now: 1 }), again = s.flagShells("eng8", shells, { now: 2 });
      console.log(JSON.stringify({ young: young.length, first, again }));`;
    const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const o = JSON.parse(r.stdout);
    expect(o.young).toBe(0);
    // the command as flagShells shows it, cut at 80: this folder's path is longer inside a PC job's own TMPDIR (T890)
    const cmd = `bash ${dir}/.claude/shell-snapshots/srv.sh`, shown = cmd.length > 80 ? cmd.slice(0, 79) + "…" : cmd;
    expect(o.first).toBe(`harness: eng8: a shell has been waiting 70 min (${shown})`);
    expect(o.again).toBe("");
    const inbox = spawnSync("node", [CORE + "/env.mjs"], { env: env(), encoding: "utf8" }).stdout.match(/inbox='?([^'\n]+)/)![1];
    const lines = fs.readFileSync(`${inbox}/eng8.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toEqual([{ at: new Date(1).toISOString(), kind: "progress", text: o.first }]);
  });
});
