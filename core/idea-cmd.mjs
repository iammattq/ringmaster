#!/usr/bin/env node
// ringmaster idea join <from> <into> | idea unjoin <id> (T1031): the PM's way to join two ideas, or a decide to one, and to
// take it back. The PM runs it only when the designer asked for that join: the chat says it was joined "as you asked".
// The designer joins in the "…" menu of either idea.
import { PROJECT, projectPaths } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";

export const USAGE = `usage: ringmaster idea join <from> <into>    <from>'s chat, study, To do note or decide goes on the idea <into>
       ringmaster idea unjoin <id>         takes the newest join of the idea <id> back, until something new is said in it
Only when the designer asked for it. An id is Q12, T34, study:<name> or a decide's D- id.`;

async function main([cmd, ...ids]) {
  if (!cmd || cmd === "-h" || cmd === "--help" || ids.includes("--help") || ids.includes("-h")) { console.log(USAGE); return cmd ? 0 : 2; }
  if (!["join", "unjoin"].includes(cmd) || ids.length !== (cmd === "join" ? 2 : 1) || ids.some(i => !i || i.startsWith("-"))) { console.error(USAGE); return 2; }
  if (process.env.RINGMASTER_PM !== "1") { console.error("ringmaster idea: only the PM joins ideas, when the designer asked for it"); return 2; }
  if (!PROJECT) { console.error("ringmaster idea: no project here"); return 2; }
  const { joinPress, unjoinPress } = await import("./board/actions.mjs"), p = projectPaths(PROJECT);
  const r = cmd === "join" ? joinPress(p, ids[0], ids[1], "pm") : unjoinPress(p, ids[0]);
  if (r.error) { console.error(`ringmaster idea ${cmd}: ${r.error}`); return 1; }
  const { from, into } = r.join;
  if (cmd === "unjoin") { console.log(`${from} is out of ${into} again: they are two.`); return 0; }
  console.log(`${from} is on ${into} now${r.turned ? ` (that way round, so the chat keeps its id)` : ""}: its links open ${into}. To take it back: ringmaster idea unjoin ${into}`);
  if (r.aside.length) console.log(`Put aside, and still out of Queued: ${r.aside.join(", ")}`);
  return 0;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(`ringmaster idea: ${e.message}`); process.exitCode = 1; });
