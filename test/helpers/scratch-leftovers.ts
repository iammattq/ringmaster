// Removing a scratch project whose merges started detached work (T358): the go starts the landing queue's runner in a
// detached process (core/suite.mjs `_land`, T517; the suite after an S merge before it, cwd the project), which writes into the scratch dir (state, locks, tmp) until it
// records its result, so an afterEach that removes the dir while it runs fails with ENOTEMPTY (T353 fixed t207 the same
// way). This waits for every process working inside the dir to end, kills the groups of any that outlast the wait, then
// removes the dir. Found by working directory (/proc/<pid>/cwd), so a test's hand-written suite record, with no process
// behind it, never holds it up. Linux only, like the PC that runs the suite.
import fs from "node:fs";

/** The live processes whose working directory is `dir` or under it. */
export function inside(dir: string): number[] {
  const root = fs.realpathSync(dir), pids: number[] = [];
  for (const p of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(p) || Number(p) === process.pid) continue;
    let cwd: string;
    try { cwd = fs.readlinkSync(`/proc/${p}/cwd`); } catch { continue; } // gone, a zombie, or not ours
    if (cwd === root || cwd.startsWith(root + "/")) pids.push(Number(p));
  }
  return pids;
}

/** Waits up to `ms` for the processes inside `dir` to end, kills what's left (each one's group), removes `dir`, and
 *  throws if it had to kill anything. Give the afterEach a timeout past `ms` (vitest's default hook timeout is 5 s). */
export async function removeScratch(dir: string, ms = 30_000) {
  if (!fs.existsSync(dir)) return;
  let left = inside(dir);
  for (const end = Date.now() + ms; left.length && Date.now() < end; left = inside(dir)) await new Promise(r => setTimeout(r, 100));
  for (const pid of left) {
    try { process.kill(-pid, "SIGKILL"); } catch { /* not a group leader */ }
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  if (left.length) throw new Error(`processes still working in ${dir} after ${ms / 1000} s (killed): ${left.join(", ")}`);
}
