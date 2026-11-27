#!/usr/bin/env node
// The PM's SessionStart hook (core/settings/pm-settings.json): puts what's settled and what's parked in front of a fresh
// PM, so it doesn't re-ask the designer or lose their to-do list. Only for the PM (RINGMASTER_PM=1, set by `ringmaster pm`).
//   - the ledger lines (decided.md) for the features named in the board's tasks, and the newest few
//   - the designer's to-do list (todo.json), which the PM never starts on its own
//   - the approved queue (next.json), which the PM picks up after its current item
//   - the PM's own handoff, whole (capped), on a fresh start only: not on resume or compact, where the conversation has it
// It also counts the session's compactions (core/pm-compactions.mjs).
import fs from "node:fs";
import { BOARD, HANDOFF, LEDGER, NEXT, PROJECT, STATE, TODO, rel } from "./paths.mjs";
import { formatEntry, settledFor } from "./ledger.mjs";
import { readJson } from "./queue-lib.mjs";
import { noteSessionStart } from "./pm-compactions.mjs";

if (process.env.RINGMASTER_PM !== "1" || !PROJECT) process.exit(0);
let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
// the session's compactions (T50), read beside the PM's vitals; no longer what offers Restart (red only, T150): never in the way of the context below
try { noteSessionStart(STATE, input); } catch {}
const board = readJson(BOARD, { people: [] });
const tasks = (board.people ?? []).flatMap(p => [p.now ?? "", ...(p.next ?? [])]).join("\n");
const { picked, recent } = settledFor(tasks);
const todo = readJson(TODO, []);
const parts = [`Settled decisions (${rel(LEDGER)}): answer from these yourself, never re-ask them.`];
for (const s of picked) parts.push(`${s.feature}:\n${s.entries.map(formatEntry).join("\n")}`);
if (recent.length) parts.push(`Newest:\n${recent.map(x => `[${x.feature}] ${formatEntry(x.e).slice(2)}`).join("\n")}`);
parts.push(todo.length
  ? `The designer's to-do list (${rel(TODO)}), not to be started until they press Start or say "go on the todo":\n${todo.map(t => `- ${t.text}`).join("\n")}`
  : "The designer's to-do list is empty.");
const next = readJson(NEXT, []);
if (next.length) parts.push(`Approved and queued by the designer (${rel(NEXT)}): start each one that doesn't conflict with running work, taking it off with ringmaster next take <n> (it keeps its card number as its task ID; rename only with --as <ID>), and hold the rest with ringmaster next hold <n> \"<reason>\" (D275):\n${next.map((t, i) => `${i + 1}. ${t.text}${t.hold ? ` (held: ${t.hold.reason})` : ""}`).join("\n")}`);
const HANDOFF_CAP = 20_000;
if (input.source !== "resume" && input.source !== "compact" && fs.existsSync(HANDOFF)) {
  const text = fs.readFileSync(HANDOFF, "utf8");
  const body = text.length > HANDOFF_CAP ? `${text.slice(0, HANDOFF_CAP)}\n[cut at ${HANDOFF_CAP} characters: the rest is in ${rel(HANDOFF)}]` : text;
  parts.push(`Your handoff (${rel(HANDOFF)}), written by the PM before you: read it as your starting point.\n${body}`);
}
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: parts.join("\n\n") } }));
