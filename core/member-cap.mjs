#!/usr/bin/env node
// The members' context cap (T86, core/settings/team-settings.json). Claude Code compacts a member itself: the settings'
// `autoCompactWindow` is set so its auto-compact runs at `members.compactAt` (200k; the trigger is the window less 33k,
// measured on 2.1.330), mid-turn, and the member carries on in the same turn. This hook makes sure nothing is lost:
//
//   PostToolUse   at `members.askAt` (185k) of context, once until the next compaction: asks the member to write its
//                 handoff (its task, where it is, what's next) to its scratch file now
//   PreCompact    the compaction's instructions (Claude Code uses the hook's stdout): keep the brief, the branch, the
//                 commits, the step, what's next and where the handoff is (in case one tool result jumped past both)
//   SessionStart  after a compaction (source compact): the handoff written since the ask, and "carry on with <brief>";
//                 the ask is armed again for the next crossing
//
// Never the PM's (RINGMASTER_PM=1), a sub-agent's calls, the main checkout or a folder outside the team folder.
// The ask's latch is per member in STATE/member-cap/<name>.json ({ session, asked, compacting }): `compacting` is when
// PreCompact ran (T446), for the watchdog's "compacting" state; SessionStart(compact) drops it.
import fs from "node:fs";
import { PROJECT, SCRATCH, STATE } from "./paths.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { lastContext } from "./transcript.mjs";
import { briefOf, memberAt } from "./member.mjs";

let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
if (!PROJECT || process.env.RINGMASTER_PM === "1" || input.agent_id || input.agent_type) process.exit(0);
const event = input.hook_event_name;
let limits = {};
try { limits = JSON.parse(fs.readFileSync(new URL("./settings/context-limits.json", import.meta.url), "utf8")).members ?? {}; } catch {}
const { askAt, compactAt } = { askAt: 185_000, compactAt: 200_000, ...limits };
// every tool call runs this: under the line, stop before any git or registry work
const used = event === "PostToolUse" ? lastContext(input.transcript_path) : 0;
if (event === "PostToolUse" && used < askAt) process.exit(0);
const m = memberAt(input.cwd || process.cwd());
if (!m) process.exit(0);

const k = (n) => `${Math.round(n / 1000)}k`;
const handoff = `${SCRATCH}/${m.name}/context-handoff.md`;
const latchFile = `${STATE}/member-cap/${m.name}.json`;
const session = input.session_id ?? "";
const brief = briefOf(m.name, m.branch);
const task = brief ? `${brief.id} (${brief.file})` : `the task in your first message`;

if (event === "PostToolUse") {
  const latch = readJson(latchFile, null);
  if (latch?.session === session && latch.asked) process.exit(0);
  writeJson(latchFile, { session, asked: true, at: Date.now() });
  fs.mkdirSync(`${SCRATCH}/${m.name}`, { recursive: true });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext:
    `Your context is at ${k(used)}; the harness compacts your session at ${k(compactAt)} (the members' cap). Before your next step, write your handoff to ${handoff} (overwrite it): your task (${task}), the branch and your commits so far, the step you're on and what's done in it, what's next, and anything you'd lose (a failing test, a decision, a half-made edit). Short: a page at most. Then carry on with the task; after the compaction you'll be shown it.` } }));
} else if (event === "PreCompact") {
  // the compaction starts now (T446): the watchdog reads this to say Compacting, not a prompt, until the compaction's
  // own lines land in the transcript (SessionStart below rewrites the latch without it)
  // another session's latch (a job before this one) is left behind: its ask and its handoff aren't this session's
  const latch = readJson(latchFile, null);
  writeJson(latchFile, latch?.session === session ? { ...latch, compacting: Date.now() } : { session, compacting: Date.now() });
  process.stdout.write([
    `You are ${m.name}, a team member on ${m.branch || "your branch"} in ${m.top}, mid-task on ${task}. Keep, exactly:`,
    "1. The task: its brief's path and ID, and the step you are on.",
    "2. Your commits on this branch so far (hashes and subjects), and any uncommitted edits in progress.",
    "3. What's next, in order, and any answer or instruction from the PM not yet acted on.",
    `4. That your handoff is at ${handoff}.`,
    "Drop tool output and file contents that can be read again.",
  ].join("\n"));
} else if (event === "SessionStart" && input.source === "compact") {
  const latch = readJson(latchFile, null);
  writeJson(latchFile, { session, asked: false, at: Date.now() });
  let text = "";
  try { if (latch?.asked && latch.session === session && fs.statSync(handoff).mtimeMs >= (latch.at ?? 0) - 1000) text = fs.readFileSync(handoff, "utf8").slice(0, 10_000); } catch {}
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext:
    `Your session was just compacted at the members' ${k(compactAt)} cap. Carry on with your task (${task}) from where you were: check git status and git log first.${text ? `\n\nYour handoff (${handoff}):\n${text}` : ""}` } }));
}
