// The laptop pinned (T298): the watchdog's alarm when the laptop's CPU stays busier than it has cores. Its tick is
// 5 minutes apart, so it can't see "3 minutes in a row" itself; the kernel's 5-minute load average is that window: from
// idle, a load of 18 on 8 cores takes it over 8 in about 3 minutes, and it falls back under about 5 minutes after the
// load drops. So the alarm is up while the 5-minute average is over the core count and gone the first tick it is back
// under: nothing kept between ticks. It names the top processes by CPU, the designer's own only (`ps -U`), each with
// its project, or project and member, when its folder is one of the machine's projects or their team worktrees.
// Raised in the machine's Ringmaster project alone (`source` in the machine config), as the board's restarts are: the
// laptop is the machine's, not a project's. Its `snooze` stays the same while it is up, so a Not now holds until it clears.
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { proc } from "./proc.mjs";

export const LOAD_ID = "W-laptop-load";
export const TOP = 5;

/** The load averages and the core count; WATCHDOG_LOAD="<1 min> <5 min> <cores>" stands in (tests). */
export function laptopLoad(env = process.env) {
  const fake = env.WATCHDOG_LOAD?.trim().split(/\s+/).map(Number);
  if (fake?.length === 3 && fake.every(Number.isFinite)) return { load1: fake[0], load5: fake[1], cores: fake[2] };
  const [load1, load5] = os.loadavg();
  return { load1, load5, cores: os.availableParallelism?.() ?? os.cpus().length };
}

/** Whose a folder is: "<project>" or "<project> <member>" for a registered project or its team worktree
 *  (`<project>-team/<name>`), else "". */
export function ownerOf(dir, projects = []) {
  for (const p of projects) {
    const name = path.basename(p);
    if (dir === p || dir.startsWith(p + "/")) return name;
    const team = p + "-team/";
    if (dir.startsWith(team)) return `${name} ${dir.slice(team.length).split("/")[0]}`;
  }
  return "";
}

/** A command line, short: each path down to its last part, cut to 48 characters. */
export const shortCmd = (args) => {
  const s = String(args).trim().split(/\s+/).map(w => w.includes("/") && !w.startsWith("-") ? w.split("/").filter(Boolean).pop() ?? w : w).join(" ");
  return s.length > 48 ? s.slice(0, 47) + "…" : s;
};

/** The user's processes by CPU, highest first, `n` of them: { pid, cpu, cmd, owner }. The folder is the process's cwd
 *  (core/proc.mjs), else the first registered path in its command line. WATCHDOG_PS stands in for `ps` (tests). */
export function topProcs(projects = [], n = TOP, env = process.env) {
  let out = "";
  try { out = execFileSync(env.WATCHDOG_PS || "ps", ["-U", String(os.userInfo().uid), "-o", "pid=,pcpu=,args="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }); } catch { return []; }
  const rows = out.split("\n").map(l => /^\s*(\d+)\s+([\d.]+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map(m => ({ pid: Number(m[1]), cpu: Number(m[2]), args: m[3] }))
    .filter(r => r.pid !== process.pid && r.cpu > 0)
    .sort((a, b) => b.cpu - a.cpu).slice(0, n);
  return rows.map(r => {
    const cwd = proc.cwd(r.pid);
    const owner = ownerOf(cwd, projects) || (r.args.split(/\s+/).map(w => ownerOf(w, projects)).find(Boolean) ?? "");
    return { pid: r.pid, cpu: r.cpu, cmd: shortCmd(r.args), owner };
  });
}

/** The alarm, or null: up while the 5-minute load average is over the core count. */
export function pinnedItem({ load1, load5, cores }, procs = []) {
  if (!(load5 > cores)) return null;
  const top = procs.map(p => `${p.cmd}${p.owner ? ` (${p.owner})` : ""} ${Math.round(p.cpu)}%`);
  return {
    id: LOAD_ID,
    title: `Laptop pinned: load ${load5.toFixed(1)} on ${cores} cores${top.length ? `; top: ${top[0]}` : ""}`,
    what: `The laptop's 5-minute load average is ${load5.toFixed(1)} (1-minute ${load1.toFixed(1)}) on ${cores} cores: it has been busier than it can keep up with for a few minutes. Most CPU: ${top.length ? top.join("; ") : "couldn't be read"}. Tests, suites, builds and captures belong on the PC (ringmaster heavy … --on pc), typechecks and lint in the laptop's one slot (ringmaster laptop …). This goes away once the load is back under ${cores}.`,
    commands: [`ps -U ${os.userInfo().username} -o pid,pcpu,args --sort=-pcpu | head -${TOP + 1}`],
    snooze: "laptop pinned",
    auto: "watchdog",
  };
}
