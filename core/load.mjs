// The laptop pinned (T298): the watchdog's alarm when the laptop's CPU stays busier than it has cores. Its tick is
// 5 minutes apart, so it can't see "3 minutes in a row" itself; the kernel's 5-minute load average is that window: from
// idle, a load of 18 on 8 cores takes it over 8 in about 3 minutes, and it falls back under about 5 minutes after the
// load drops. One reading over was often a spike already gone by the time the PM looked (T365: 2 of the alarms in
// four days), so the alarm needs two in a row: the 5-minute average over the core count at this tick and the last (the
// watchdog keeps the last reading in STATE/laptop-load.json; one older than READING_GAP_MIN isn't the last tick, nor one under
// READING_MIN_GAP_MIN old or in the future: a hand run just after a tick, or a clock set back). It is
// gone the first tick the average is back under. It names the top processes by CPU, the designer's own only (`ps -U`), each with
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

/** Two ticks apart at most: a reading older than this is from before a gap (the laptop asleep), not the last tick. */
export const READING_GAP_MIN = 11;
export const READING_MIN_GAP_MIN = 4;
/** Whether the laptop is pinned (T365): this reading and the last one (`prev`, { at, load5, cores }) both over the core
 *  count, the last between READING_MIN_GAP_MIN and READING_GAP_MIN old. */
export function twoInARow(prev, { load5, cores }, now = Date.now()) {
  const age = now - Number(prev?.at);
  return load5 > cores && !!prev && prev.load5 > prev.cores && age >= READING_MIN_GAP_MIN * 60_000 && age <= READING_GAP_MIN * 60_000;
}

/** The alarm, or null: up while the 5-minute load average is over the core count (the watchdog asks only once
 *  twoInARow holds). */
export function pinnedItem({ load1, load5, cores }, procs = []) {
  if (!(load5 > cores)) return null;
  const top = procs.map(p => `${p.cmd}${p.owner ? ` (${p.owner})` : ""} ${Math.round(p.cpu)}%`);
  return {
    id: LOAD_ID,
    title: `Laptop pinned: load ${load5.toFixed(1)} on ${cores} cores${top.length ? `; top: ${top[0]}` : ""}`,
    what: `The laptop's 5-minute load average is ${load5.toFixed(1)} (1-minute ${load1.toFixed(1)}) on ${cores} cores: it has been busier than it can keep up with at two checks in a row, 5 minutes apart. Most CPU: ${top.length ? top.join("; ") : "couldn't be read"}. Tests, suites, builds and captures belong on the PC (ringmaster heavy … --on pc), typechecks and lint in the laptop's one slot (ringmaster laptop …). This goes away once the load is back under ${cores}.`,
    commands: [`ps -U ${os.userInfo().username} -o pid,pcpu,args --sort=-pcpu | head -${TOP + 1}`],
    snooze: "laptop pinned",
    auto: "watchdog",
  };
}
