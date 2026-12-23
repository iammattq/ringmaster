#!/usr/bin/env node
// The PM's SessionStart hook (core/settings/pm-settings.json): puts what's settled and what's parked in front of a fresh
// PM, so it doesn't re-ask the designer or lose their to-do list. Only for the PM (RINGMASTER_PM=1, set by `ringmaster pm`).
//   - the ledger lines (decided.md) for the features named in the board's tasks, and the newest few
//   - the designer's to-do list (todo.json), which the PM never starts on its own
//   - the approved queue (next.json), which the PM picks up after its current item
//   - the PM's own handoff, from its top, on a fresh start only: not on resume or compact, where the conversation has it
// The whole of it stays under TOTAL characters (T887): Claude Code hands a hook's context over whole only up to about
// 10,000, and shows a longer one as a 2 KB preview, so the PM saw none of the rest. Each section has a cap, newest or
// first in line kept, and a cut one says how many it left out and where they are.
// It also counts the session's compactions (core/pm-compactions.mjs).
import fs from "node:fs";
import { BOARD, HANDOFF, LEDGER, NEXT, PROJECT, STATE, TODO, rel } from "./paths.mjs";
import { formatEntry, settledFor } from "./ledger.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { noteSessionStart } from "./pm-compactions.mjs";

const TOTAL = 9_500, SETTLED = 1_500, NEWEST = 1_100, QUEUED = 2_400, TODOS = 1_500;
const clip = (t, n) => { const one = String(t ?? "").replace(/\s+/g, " ").trim(); return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one; };
/** As many of `lines` as fit in `cap` characters, in order, then `more(<how many are left out>)`. */
function capped(lines, cap, more) {
  let n = 0, size = 0;
  while (n < lines.length && size + lines[n].length + 1 <= cap) size += lines[n++].length + 1;
  return [...lines.slice(0, n), ...(n < lines.length ? [more(lines.length - n)] : [])].join("\n");
}
// the title and the answer clipped apart, so a long title never costs the answer; the recommendation stays in the ledger
const settled = ({ feature, e }) => `[${feature}] ${formatEntry({ ...e, title: clip(e.title, 130), answer: clip(e.answer, 150), rec: undefined }).slice(2)}`;
const inLedger = (n) => `(${n} more in ${rel(LEDGER)}: search it for the feature before you ask anything)`;

/** The context for a session that starts by `source` (startup, clear, resume or compact), read from the project's files. */
export function startContext(source) {
  const board = readJson(BOARD, { people: [] });
  const tasks = (board.people ?? []).flatMap(p => [p.now ?? "", ...(p.next ?? [])]).join("\n");
  const { picked, recent } = settledFor(tasks);
  const todo = readJson(TODO, []);
  const parts = [`Settled decisions (${rel(LEDGER)}): answer from these yourself, never re-ask them.`];
  const onBoard = picked.flatMap(s => s.entries.map(e => ({ feature: s.feature, e }))).reverse().sort((a, b) => String(b.e.date).localeCompare(String(a.e.date)));
  if (onBoard.length) parts.push(`On the features the board's tasks name, newest first:\n${capped(onBoard.map(settled), SETTLED, inLedger)}`);
  if (recent.length) parts.push(`Newest:\n${capped([...recent].reverse().map(settled), NEWEST, inLedger)}`);
  const next = readJson(NEXT, []);
  if (next.length) parts.push(`Approved and queued by the designer (${rel(NEXT)}): start each one that doesn't conflict with running work, taking it off with ringmaster next take <n> (it keeps its card number as its task ID; rename only with --as <ID>), and hold the rest with ringmaster next hold <n> "<reason>" (D275):\n${capped(next.map((t, i) => `${i + 1}. ${clip(t.text, 240)}${t.hold ? ` (held: ${clip(t.hold.reason, 100)})` : ""}`), QUEUED, n => `(${n} more: ringmaster next lists them all, whole)`)}`);
  parts.push(todo.length
    ? `The designer's to-do list (${rel(TODO)}), not to be started until they press Start or say "go on the todo", newest first:\n${capped([...todo].reverse().map(t => `- ${clip(t.text, 160)}`), TODOS, n => `(${n} more in ${rel(TODO)})`)}`
    : "The designer's to-do list is empty.");
  if (source !== "resume" && source !== "compact" && fs.existsSync(HANDOFF)) {
    const text = fs.readFileSync(HANDOFF, "utf8");
    const intro = `Your handoff (${rel(HANDOFF)}), written by the PM before you: read it as your starting point.\n`;
    const cut = `\n[cut here, ${text.length} characters in all: read the whole of ${rel(HANDOFF)} before anything else]`;
    const room = TOTAL - parts.join("\n\n").length - 2 - intro.length;
    parts.push(intro + (text.length > room ? text.slice(0, Math.max(0, room - cut.length)) + cut : text));
  }
  return parts.join("\n\n");
}

if (isMain(import.meta.url) && process.env.RINGMASTER_PM === "1" && PROJECT) {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
  // the session's compactions (T50), read beside the PM's vitals; no longer what offers Restart (red only, T150): never in the way of the context below
  try { noteSessionStart(STATE, input); } catch {}
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: startContext(input.source) } }));
}
