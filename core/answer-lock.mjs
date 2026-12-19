import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export class AnswerLockTimeout extends Error {}

// The directory survives atomic replacements of the three files. flock shares the
// open descriptor with us, so even a killed writer releases it without a stale timer.
export function withAnswerLock(queue, change, seconds = 3) {
  const dir = path.dirname(queue);
  fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(dir, "r");
  try {
    const lock = spawnSync("flock", ["-w", String(seconds), "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    if (lock.status === 1) throw new AnswerLockTimeout("Timed out waiting for the answer lock. Try again.");
    if (lock.status !== 0) throw new Error("Could not lock the answer files. Try again.");
    return change();
  } finally {
    fs.closeSync(fd);
  }
}
