// Which member a folder is, and its brief, for the members' own hooks (core/member-cap.mjs, core/commit-hook.mjs).
//   - a member is a worktree in the project's team folder (<team>/<name>); REPORT_NAME overrides the name, as in report.sh.
//     The main checkout is the PM's, never a member's.
//   - its brief is the one `ringmaster team` last opened it with (the session registry's `last`), when that was for the
//     branch it is on: an absolute path, or one in the project or its data folder.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA, PROJECT, STATE, TEAM } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { briefCodes } from "./board/progress.mjs";

/** A path with its links resolved (a /tmp link, a home reached by two names), else as it is. */
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The member working in `cwd`: { name, top, branch }, or null (no project, the main checkout, outside the team folder). */
export function memberAt(cwd = process.cwd()) {
  if (!PROJECT) return null;
  let top;
  try { top = real(git(cwd, "rev-parse", "--show-toplevel")); } catch { return null; }
  if (top === real(PROJECT)) return null;
  const inTeam = Boolean(TEAM) && top.startsWith(real(TEAM) + path.sep);
  if (!inTeam && !process.env.REPORT_NAME) return null;
  let branch = "";
  try { branch = git(top, "branch", "--show-current"); } catch {}
  return { name: process.env.REPORT_NAME || path.basename(top), top, branch };
}

/** The member's brief: { file, id, title } (id "T86" or "T50 · T63", title the heading after its codes), or null when the
 *  registry has none for this branch, the worktree is on no branch (a detached HEAD) or the file can't be read. */
export function briefOf(name, branch) {
  if (!branch) return null;
  const last = readJson(`${STATE}/sessions.json`, {}).last?.[name];
  if (!last?.task || last.task === "-" || last.branch !== branch) return null;
  const t = String(last.task);
  const file = (t.startsWith("/") ? [t] : [path.join(PROJECT, t), path.join(DATA, t)]).find(f => fs.existsSync(f));
  if (!file) return null;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  return briefFrom(file, text);
}

/** A brief's { file, id, title } from its path and text (briefOf's reading, for a brief `ringmaster team` has in hand,
 *  T484). The path gives the codes its name starts with; the text, its heading. */
export function briefFrom(file, text) {
  const head = (text.split("\n").find(l => /^#\s/.test(l)) ?? "").replace(/^#\s+/, "").trim();
  const codes = briefCodes(file, text);
  const id = codes.length ? codes.join(" · ") : path.basename(file, ".md").split("-")[0];
  const title = head.includes(":") ? head.slice(head.indexOf(":") + 1).trim() : head;
  return { file, id, title };
}
