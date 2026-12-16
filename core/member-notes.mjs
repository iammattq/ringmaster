#!/usr/bin/env node
// A member's hook (core/settings/team-settings.json, T65): shows the member what the PM and the harness wrote to it in its
// inbox (<data>/inbox/<name>.jsonl), so the PM needn't send it by hand: `ringmaster reply` answers and send-backs, and
// the rebase notices after a merge (core/notices.mjs). Only those (`answer` lines); never the member's own lines.
//
//   PostToolUse  while the member works, a new one rides along as additionalContext on its next tool call
//   Stop         one still unseen at a turn's end sends the member back once to act on it (never a second stop in a row,
//                never with nothing unseen)
//
// Each line shows once: what was shown is counted per member in STATE/member-notes/<name>.json ({ session, n }). A new
// session starts counting from the inbox as it stands (a fresh task's brief supersedes what came before).
// The member's name is its worktree's folder (as report.sh), REPORT_NAME overriding.
// A rebase notice is checked again before it shows (T121, core/notices.mjs staleWhy): one whose branch is in main or no
// longer conflicts is dropped (voided in the inbox and logged), not shown.
//
// SessionStart (T433: compact, startup, resume): when the member's card holds a designer's stop (`ringmaster reply
// --stop`), it is told again: the stop's words, the instructions it voided, and what came after (core/stop-relay.mjs).
// It marks nothing shown; a fresh card (its "<ID> started" after the stop) says nothing.
//
// Exit at done (T103): in a pool member's slot (RINGMASTER_SLOT, set by its assignment), a Stop that lets the turn end
// while the member's latest inbox line is its `done` ends that Claude a moment later (SIGTERM, from a detached process,
// once the turn has ended), so the slot window goes free. Never while this hook sends the member back.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { INBOX, PROJECT, STATE, projectPaths } from "./paths.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { logDrop, staleWhy, voidLine } from "./notices.mjs";
import { pidFile } from "./slots.mjs";
import { proc } from "./proc.mjs";
import { label, onCardAt, stopNote, supersededAts } from "./stop-relay.mjs";

let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
// the second stop in a row (after this hook sent the member back) lets the turn end; nothing is marked shown meanwhile
// a sub-agent's tool calls carry the same session_id: a notice there would be marked shown without the member seeing it
if (!PROJECT || process.env.RINGMASTER_PM === "1" || input.agent_id || input.agent_type) process.exit(0);

/** The kill 2 s after the hook returns, in its own detached node: TERM only if the pid still has the start time read now
 *  (argv: proc.mjs's URL, the pid, its start time). */
const DELAYED_KILL = `const [url, pid, start] = process.argv.slice(1);
setTimeout(async () => { const { proc } = await import(url); if (proc.start(Number(pid)) === start) try { process.kill(Number(pid), "SIGTERM"); } catch {} }, 2000);`;
/** At a Stop that ends the turn: a slot member whose task reported done ends its own Claude (T103). */
function endAtDone() {
  const slot = process.env.RINGMASTER_SLOT;
  if (input.hook_event_name !== "Stop" || !slot || !/^[\w.-]+$/.test(slot)) return;
  let last = {};
  try { last = JSON.parse(fs.readFileSync(`${INBOX}/${slot}.jsonl`, "utf8").trim().split("\n").at(-1) || "{}"); } catch {}
  if (last.kind !== "done") return;
  let pid = 0, recorded = null;
  try { const [p, st] = fs.readFileSync(pidFile(slot), "utf8").trim().split(/\s+/); pid = Number(p); recorded = st ?? null; } catch {}
  // only the Claude this hook runs under: the slot's pid must be one of its ancestors
  let p = process.ppid;
  while (p > 1 && p !== pid) p = proc.ppid(p);
  if (!pid || p !== pid) return;
  // only the Claude the slot launched (its start time, recorded at launch), and the kill 2 s later only if the pid still is
  // it, never a process that reused it
  const start = proc.start(pid);
  if (!start || (recorded !== null && recorded !== start)) return;
  spawn(process.execPath, ["--input-type=module", "-e", DELAYED_KILL, new URL("./proc.mjs", import.meta.url).href, String(pid), start], { detached: true, stdio: "ignore" }).unref();
  try { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(`${STATE}/agents.jsonl`, JSON.stringify({ at: new Date().toISOString(), event: "slot-exit-done", name: slot, pid, done: last.text }) + "\n"); } catch {}
}
const finish = () => { endAtDone(); process.exit(0); };
if (input.stop_hook_active) finish();
const cwd = input.cwd || process.cwd();
let top = cwd;
try { top = execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
// the main checkout is the PM's, not a member's
if (path.resolve(top) === path.resolve(PROJECT) && !process.env.REPORT_NAME) process.exit(0);
const name = process.env.REPORT_NAME || path.basename(top);
const file = `${INBOX}/${name}.jsonl`;
let lines = [];
try { lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean); } catch {}

const parsed = () => lines.map(l => { try { return JSON.parse(l); } catch { return null; } });
// the card this session is on (T433 round 1): a stop is shown, and voids lines, only on its own branch
// on a detached HEAD (mid-rebase) it is the branch ringmaster team last opened the member on (its registry, as
// core/sessions.mjs lastAll reads it)
const onBranch = () => {
  try { return execFileSync("git", ["-C", cwd, "symbolic-ref", "-q", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  return readJson(`${STATE}/sessions.json`, {})?.last?.[name]?.branch ?? "";
};
const all = parsed(), here = onBranch(), session = input.session_id ?? "";
const void_ = supersededAts(all, here);
const notes = [];
if (process.env.RINGMASTER_CODEX_RUN && process.env.RINGMASTER_CODEX_NAME === name && all.some(l => l?.target || l?.targets)) {
  const { takeCodexNotes } = await import("./card-note.mjs");
  notes.push(...takeCodexNotes(projectPaths(PROJECT), name, here, session, process.env.RINGMASTER_CODEX_RUN, all, void_));
}
if (input.hook_event_name === "SessionStart") {
  const note = [stopNote(all, here), ...notes].filter(Boolean).join("\n\n");
  if (note) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: note } }));
  process.exit(0);
}

const markFile = `${STATE}/member-notes/${name}.json`;
const previous = readJson(markFile, null);
const mark = previous?.session === session ? previous : { session, n: lines.length };
// a stop shows only in a session on its card (T433 round 3), as at SessionStart: one for another card waits for that
// card's next session start, whose note gives it. Other lines show wherever the member is (hiding one would lose it).
// With no branch to go by, every stop shows.
const onCard = here ? onCardAt(all, here) : () => true;
const fresh = all.slice(mark.n).filter((l, k) => {
  if (l?.kind !== "answer" || l.target || typeof l.text !== "string") return false;
  if (l.stop && !onCard(l, mark.n + k)) return false;
  const why = staleWhy(l);
  if (why && voidLine(file, mark.n + k)) logDrop(name, l, why);
  return !why;
});
if (mark !== previous || lines.length !== mark.n) writeJson(markFile, { session, n: lines.length });
if (!fresh.length && !notes.length) finish();

// an instruction a later stop voided shows as void, never as one to act on (T433)
const said = [...fresh.map(l => `- ${label(l, void_)}: ${l.text}`), ...notes].join("\n");
const text = `New in your inbox (${path.relative(PROJECT, file) || file}):\n${said}`;
if (input.hook_event_name === "Stop") {
  // Codex may consume a lone --end itself. Identify its inbox position so
  // the launcher never has to infer which notes were shown from their text.
  const onlyEnd = process.env.RINGMASTER_CODEX_NAME && !notes.length && fresh.length === 1 && fresh[0].end === true
    ? all.indexOf(fresh[0]) : undefined;
  process.stdout.write(JSON.stringify({ decision: "block", onlyEnd, reason: `${text}\nAct on it before you finish.` }));
} else {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name || "PostToolUse", additionalContext: text } }));
}
