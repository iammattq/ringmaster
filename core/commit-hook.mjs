#!/usr/bin/env node
// A member's commits report its progress (T86). Git runs this after each commit (post-commit), from the repo's config:
// `ringmaster team` installs it there as `hook.ringmaster-commit` (git 2.54 and later run hooks from config; no hook
// file, so a project's own hooks folder is untouched; an older git skips it, and report.sh still works).
//
//   node core/commit-hook.mjs            the hook: in a member's worktree, one progress line in its inbox (the line
//                                        `report.sh progress` writes: the commit's subject) and its `now` on the board,
//                                        "<task id>: <the brief's title> — <the subject, short>"
//   node core/commit-hook.mjs install <repo>   sets the config (idempotent)
//   node core/commit-hook.mjs start <member> <brief>   `ringmaster team`'s fresh start (T484): the member's first `now`,
//                                        "<task id>: <the brief's title>", and its `since`; the brief's text on stdin,
//                                        else read from its file (absolute, or in the project or its data folder)
//
// Nothing in the main checkout or outside the team folder (core/member.mjs). Nothing for a merge commit or a commit made
// while a rebase, `git am`, or a cherry-pick or revert of several commits is under way (git's sequencer runs no
// post-commit for the commits a rebase replays; one made by hand mid-way is skipped too). The `now` goes on the member's
// own card (the first word of `who`), and only when it has one: `ringmaster team` sets the first at a fresh start (T484;
// the PM only corrects it), and a merged or cleared card stays clear. The board's `updated` is left as it is (it says when the PM last looked);
// the member's `since` moves only when its task changes. Never fails: a commit is done before this runs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BOARD, DATA, INBOX, PROJECT } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";
import { briefFrom, briefOf, memberAt } from "./member.mjs";
import { personOrPoolRow, tidy } from "./status.mjs";

const HOOK = "hook.ringmaster-commit";
const COMMAND = 'node "${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current/core/commit-hook.mjs"';
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** Puts the hook in `repo`'s config (shared by all its worktrees; the hook itself acts only in a member's). */
export function install(repo) {
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.event`, "post-commit"]);
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.command`, COMMAND]);
}

/** A subject cut to `n` characters at a word, with an ellipsis. */
export function short(s, n = 90) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  return (cut.lastIndexOf(" ") > n / 2 ? cut.slice(0, cut.lastIndexOf(" ")) : cut).replace(/[\s,;:—-]+$/, "") + "…";
}

/** The `now` line for a commit: the brief's id and title, then the subject without the codes it starts with. */
export function nowLine(brief, subject) {
  const ids = brief.id.split(" · ");
  const re = /^(?:\s*(?:[·,+&/]|and)?\s*)([A-Z]{1,4}\d+[a-z]?)(?![A-Za-z0-9])/;
  let rest = subject;
  for (let m = re.exec(rest); m && ids.includes(m[1]); m = re.exec(rest)) rest = rest.slice(m[0].length);
  rest = rest.replace(/^[\s:·,—-]+/, "");
  return `${brief.id}: ${brief.title} — ${short(rest || subject)}`;
}

export function onCommit(cwd = process.cwd()) {
  const m = memberAt(cwd);
  if (!m) return null;
  const gitDir = git(m.top, "rev-parse", "--absolute-git-dir");
  // not CHERRY_PICK_HEAD or REVERT_HEAD: git leaves them in place while a single pick's or revert's post-commit runs
  if (["rebase-merge", "rebase-apply", "sequencer"].some(d => fs.existsSync(`${gitDir}/${d}`))) return null;
  const [parents, hash, subject] = git(m.top, "log", "-1", "--format=%P%x00%h%x00%s").split("\0");
  if (parents.trim().split(/\s+/).length > 1 || !subject) return null;
  fs.mkdirSync(INBOX, { recursive: true });
  fs.appendFileSync(`${INBOX}/${m.name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "progress", text: subject, commit: hash }) + "\n");
  const brief = briefOf(m.name, m.branch);
  if (!brief) return { line: subject };
  const now = nowLine(brief, subject);
  let board;
  try { board = JSON.parse(fs.readFileSync(BOARD, "utf8")); } catch { return { line: subject }; }
  // the member's own card only (eng1 is never eng10's), and only while it's on something: a merged or cleared card
  // stays clear
  const p = (board.people ?? []).find(x => String(x.who).split(" ")[0] === m.name);
  if (!p?.now) return { line: subject };
  if (!String(p.now ?? "").startsWith(`${brief.id}:`)) p.since = new Date().toISOString();
  p.now = now;
  writeBoard(board);
  return { line: subject, now };
}

/** Writes the board through a temp file renamed into place; `updated` is left as it is (it says when the PM last looked). */
function writeBoard(board) {
  const tmp = `${BOARD}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tidy(board), null, 2) + "\n");
  fs.renameSync(tmp, BOARD);
}

/**
 * A fresh start's `now` (T484): "<id>: <title>" on the member's own card (the first word of `who`; a pool member with no
 * row gets one), with `since` = `t`, and any park lifted, as a new now does. A line already naming this task (the PM's,
 * set before the start) stays. Nothing when there's no board file or no such card: { now } when written, else null.
 */
export function startNow(name, file, text, t = new Date().toISOString()) {
  if (!text) {
    const f = (file.startsWith("/") ? [file] : [path.join(PROJECT, file), path.join(DATA, file)]).find(x => fs.existsSync(x));
    if (!f) return null;
    text = fs.readFileSync(f, "utf8");
  }
  const brief = briefFrom(file, text);
  let board;
  try { board = JSON.parse(fs.readFileSync(BOARD, "utf8")); } catch { return null; }
  board.people ??= [];
  const first = (x) => String(x?.who ?? "").split(" ")[0];
  // a pool member's missing row is added (status.mjs); a worker with a name of its own gets none, whose card the board
  // reads from its open session (progress.mjs withNamed, T1089); never another member's card that only starts with the name
  const p = board.people.find(x => first(x) === name) ?? personOrPoolRow(board, name, { open: [] });
  if (!p || first(p) !== name) return null;
  if (String(p.now ?? "").startsWith(`${brief.id}:`)) return null;
  p.now = `${brief.id}: ${brief.title || "started"}`;
  p.since = t;
  delete p.park; delete p.parkOn; delete p.parkSince;
  writeBoard(board);
  return { now: p.now };
}

if (isMain(import.meta.url)) {
  if (process.argv[2] === "install") install(process.argv[3] ?? process.cwd());
  else if (process.argv[2] === "start") {
    const [name, file] = process.argv.slice(3);
    if (!name || !file) { console.error("usage: commit-hook.mjs start <member> <brief>   (the brief's text on stdin, or none)"); process.exit(2); }
    let text = "";
    try { text = fs.readFileSync(0, "utf8"); } catch {}
    const r = startNow(name, file, text.trim() ? text : "");
    if (r) console.error(`ringmaster team: ${name}'s board line: ${r.now}`);
  }
  else try { onCommit(); } catch {}
}
