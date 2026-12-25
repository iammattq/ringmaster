import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** A member's real worktree of `repo` at `t`, on `branch`, its last commit `mins` minutes ago (T973: the
 *  board's git reads no other folder). The project has no main, so nothing reads as main having moved. */
export function memberTree(repo: string, t: string, mins = 0, branch = "work-" + path.basename(t)) {
  const date = new Date(Date.now() - mins * 60000).toISOString();
  const g = (at: string, ...a: string[]) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: "pipe" });
  if (!fs.existsSync(repo + "/.git")) { g(repo, "init", "-q", "-b", "base"); g(repo, "commit", "-q", "--allow-empty", "-m", "base"); }
  g(repo, "worktree", "add", "-q", "-b", branch, t);
  g(t, "commit", "-q", "--allow-empty", "-m", "x");
  return t;
}
