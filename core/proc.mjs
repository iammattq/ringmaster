#!/usr/bin/env node
// Processes (T270): every question the harness asks about another process goes through here, so nothing else reads
// /proc. Two backends behind one interface, chosen by process.platform: Linux reads /proc (as the harness always has:
// start times are /proc/<pid>/stat field 22, clock ticks since boot); macOS asks ps and lsof (start times are ps's
// lstart, as seconds since the epoch). RINGMASTER_PROC_OS=linux|darwin picks one by hand (tests).
//
//   node core/proc.mjs start <pid>     the process's start time (exit 1 when there is none): slot.sh's pid files
//   node core/proc.mjs claudes         every Claude process: "<pid>\t<cwd>" per line (team.sh's count)
//
// A process is { pid, ppid, start, state, comm, args }: `state` the one-letter run state ("Z" a zombie), `comm` the
// program's name, `args` its command line with spaces between the arguments (macOS's ps can't give them apart), and on
// Linux `argv` the arguments themselves (T271: matched exactly where it matters; absent on macOS).
import { spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLAUDE_SESSIONS } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";

/** A session file's start time may differ in form from ps's (macOS, T267 open question 2): its startedAt (ms) this close
 *  to the process's start counts as the same process. */
export const STARTED_SLACK_MS = 60_000;

// ---- Linux: /proc ----

/** A process's cgroup lines (/proc/<pid>/cgroup), or "" (gone, or not Linux): T428's slotUnit reads its unit from them. */
export function cgroupOf(pid, root = "/proc") {
  try { return fs.readFileSync(`${root}/${pid}/cgroup`, "utf8"); } catch { return ""; }
}

/** Every process's argv (/proc/<pid>/cmdline), or null where there is no /proc to read: bench-later's waiterRuns. */
export function argvList(root = "/proc") {
  let pids;
  try { pids = fs.readdirSync(root).filter((n) => /^\d+$/.test(n)); } catch { return null; }
  const out = [];
  for (const pid of pids) { try { out.push(fs.readFileSync(`${root}/${pid}/cmdline`, "utf8").split("\0")); } catch { /* gone */ } }
  return out;
}

/** The /proc backend, reading under `root` (a scratch folder in tests). */
export function linuxBackend(root = "/proc") {
  /** /proc/<pid>/stat: the name sits in parentheses (it may hold spaces and parentheses), the fields after it. */
  const stat = (pid) => {
    let f; try { f = fs.readFileSync(`${root}/${pid}/stat`, "utf8"); } catch { return null; }
    const close = f.lastIndexOf(")"), r = f.slice(close + 2).split(" ");
    return { pid: Number(pid), ppid: Number(r[1]), start: r[19], state: r[0], comm: f.slice(f.indexOf("(") + 1, close) };
  };
  const argv = (pid) => { try { return fs.readFileSync(`${root}/${pid}/cmdline`, "utf8").replace(/\0+$/, "").split("\0"); } catch { return []; } };
  // args and argv only when asked: a whole list reads stat alone
  const proc = (s) => s && Object.defineProperties(s, {
    args: { get: () => argv(s.pid).join(" "), enumerable: true },
    argv: { get: () => argv(s.pid), enumerable: true },
  });
  let tck = 0;
  const clkTck = () => tck || (tck = (() => { try { return Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()) || 100; } catch { return 100; } })());
  return {
    os: "linux",
    info: (pid) => proc(stat(pid)),
    list: () => ls(root).filter((p) => /^\d+$/.test(p)).map(stat).filter(Boolean).map(proc),
    cwd: (pid) => { try { return fs.readlinkSync(`${root}/${pid}/cwd`); } catch { return ""; } },
    cwds() { const m = new Map(); for (const p of ls(root)) if (/^\d+$/.test(p)) { const c = this.cwd(p); if (c) m.set(Number(p), c); } return m; },
    opens: () => ls(root).filter((p) => /^\d+$/.test(p)).flatMap((p) => ls(`${root}/${p}/fd`).map((f) => { try { return fs.readlinkSync(`${root}/${p}/fd/${f}`); } catch { return ""; } })).filter((f) => f[0] === "/"),
    ageS(pid) {
      const s = stat(pid);
      if (!s) return 0;
      try { return Number(fs.readFileSync(`${root}/uptime`, "utf8").split(" ")[0]) - Number(s.start) / clkTck(); } catch { return 0; }
    },
    /** A start time as ms since the epoch: not needed on Linux, where Claude Code's procStart is the same ticks. */
    startMs: () => null,
  };
}
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

// ---- macOS: ps and lsof ----

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** ps's lstart ("Tue Nov 24 20:48:30 2026", local time, C locale) as seconds since the epoch, a string; null if not one. */
export function lstartSeconds(s) {
  const m = /^\s*[A-Z][a-z]{2}\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s*$/.exec(s ?? "");
  const mon = m ? MONTHS.indexOf(m[1]) : -1;
  if (mon < 0) return null;
  return String(new Date(Number(m[6]), mon, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).getTime() / 1000);
}
/** `ps -o pid=,ppid=,stat=,lstart=,args=` lines as processes (comm left empty: it comes from its own call). */
export function parsePs(out) {
  const procs = [];
  for (const line of String(out ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})(?:\s(.*))?$/.exec(line);
    const start = m && lstartSeconds(m[4]);
    if (start) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), start, state: m[3][0], comm: "", args: (m[5] ?? "").trim() });
  }
  return procs;
}
/** `ps -o pid=,comm=` lines as pid -> name (macOS's comm is the program's path, which may hold spaces: its last part). */
export function parseComm(out) {
  const m = new Map();
  for (const line of String(out ?? "").split("\n")) { const x = /^\s*(\d+)\s(.*)$/.exec(line); if (x) m.set(Number(x[1]), path.basename(x[2].trim())); }
  return m;
}
/** `lsof -F` output (one field per line: p<pid> starts a process, n<name> a file's name) as pid -> cwd, for a `-d cwd`
 *  listing (each process has one cwd). */
export function parseLsof(out) {
  const m = new Map();
  let pid = 0;
  for (const line of String(out ?? "").split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) m.set(pid, line.slice(1));
  }
  return m;
}
// a list cut short (maxBuffer) is no list
const realRun = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 64 << 20 }); return r.error ? "" : r.stdout ?? ""; };
/** The ps/lsof backend; `run(cmd, args)` returns a command's stdout (recorded output in tests). */
export function darwinBackend(run = realRun) {
  const PS = "pid=,ppid=,stat=,lstart=,args=";
  const one = (pid) => {
    if (!/^\d+$/.test(String(pid))) return null;
    const [p] = parsePs(run("ps", ["-o", PS, "-p", String(pid)]));
    if (!p) return null;
    p.comm = parseComm(run("ps", ["-o", "pid=,comm=", "-p", String(pid)])).get(p.pid) ?? "";
    return p;
  };
  return {
    os: "darwin",
    info: one,
    list() {
      const comm = parseComm(run("ps", ["-axo", "pid=,comm="]));
      return parsePs(run("ps", ["-axo", PS])).map((p) => ({ ...p, comm: comm.get(p.pid) ?? "" }));
    },
    cwd: (pid) => (/^\d+$/.test(String(pid)) ? parseLsof(run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])).get(Number(pid)) ?? "" : ""),
    cwds: () => parseLsof(run("lsof", ["-w", "-a", "-d", "cwd", "-Fpn"])),
    opens: () => run("lsof", ["-w", "-Fn"]).split("\n").filter((l) => l.startsWith("n/")).map((l) => l.slice(1)),
    ageS(pid) { const p = one(pid); return p ? Math.max(0, Date.now() / 1000 - Number(p.start)) : 0; },
    startMs: (start) => (start && /^\d+$/.test(start) ? Number(start) * 1000 : null),
  };
}

// ---- one interface over either ----

/** The harness's questions about processes, answered by a backend. */
export function procApi(b, sessions = CLAUDE_SESSIONS) {
  const api = {
    os: b.os,
    /** A process, or null when there is no such pid. */
    info: (pid) => (pid ? b.info(pid) : null),
    /** Every process now. */
    list: () => b.list(),
    /** A process's working directory, as the system gives it (not resolved), or "". */
    cwd: (pid) => (pid ? b.cwd(pid) : ""),
    /** pid -> working directory for every process this user can see. */
    cwds: () => b.cwds(),
    /** Every file and folder a process this user can see has open (T882). */
    opens: () => b.opens(),
    /** Seconds since a process started (0 when there is none). */
    ageS: (pid) => b.ageS(pid),
    /** A process's start time (the backend's form: compare it only with what this module gave), or null. */
    start: (pid) => api.info(pid)?.start ?? null,
    /** Its parent's pid (0 when there is none). */
    ppid: (pid) => api.info(pid)?.ppid ?? 0,
    /** Whether pid runs and isn't a zombie, and (given a start time) is still the process that had it. */
    alive(pid, start) { const p = api.info(pid); return Boolean(p) && p.state !== "Z" && (!start || p.start === String(start)); },
    /** A process's children. */
    children: (pid) => api.list().filter((p) => p.ppid === Number(pid)).map((p) => p.pid),
    /** pid -> ppid for every process. */
    ppids: () => new Map(api.list().map((p) => [p.pid, p.ppid])),
    /** Whether a Claude Code session file (~/.claude/sessions/<pid>.json) belongs to a process running now: its pid's
     *  start time is the file's procStart, or (a backend whose start times are wall-clock, macOS) the file's startedAt
     *  is within STARTED_SLACK_MS of it. */
    sessionLive(s) {
      if (!s?.pid) return false;
      const st = api.start(s.pid);
      if (!st) return false;
      if (st === String(s.procStart)) return true;
      const ms = b.startMs(st);
      return ms !== null && typeof s.startedAt === "number" && Math.abs(s.startedAt - ms) < STARTED_SLACK_MS;
    },
    /** Whether pid is a Claude Code process: its session file is live (T267 open question 1: on macOS the native
     *  binary's name is its version), else its name is claude (a Claude that hasn't written its file yet). */
    isClaude: (pid) => Boolean(pid) && (api.sessionLive(readJson(`${sessions}/${pid}.json`, null)) || api.info(pid)?.comm === "claude"),
    /** Every Claude process and its working directory: [{ pid, cwd }], by the same rule as isClaude. */
    claudes() {
      const files = new Set(ls(sessions).map((f) => /^(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number));
      const pids = api.list().filter((p) => p.comm === "claude" || (files.has(p.pid) && api.sessionLive(readJson(`${sessions}/${p.pid}.json`, null)))).map((p) => p.pid);
      if (!pids.length) return [];
      const cwds = b.os === "linux" ? null : api.cwds();
      return pids.map((pid) => ({ pid, cwd: cwds ? cwds.get(pid) ?? "" : api.cwd(pid) })).filter((c) => c.cwd);
    },
  };
  return api;
}

const OS = process.env.RINGMASTER_PROC_OS || process.platform;
/** This machine's answers. */
export const proc = procApi(OS === "darwin" ? darwinBackend() : linuxBackend());

if (isMain(import.meta.url)) {
  const [cmd, a] = process.argv.slice(2);
  if (cmd === "start") { const s = proc.start(Number(a)); if (!s) process.exit(1); console.log(s); }
  else if (cmd === "claudes") for (const c of proc.claudes()) console.log(`${c.pid}\t${c.cwd}`);
  else { console.error("usage: proc.mjs start <pid> | claudes"); process.exit(2); }
}
