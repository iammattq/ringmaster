#!/usr/bin/env node
// Starts a task brief from the template (the project's tasks/_template.md, else the playbook's brief-template.md), with
// "Settled:" filled from the decisions ledger: the lines that still hold for the named features, and the ones nearest
// the title. Writes tasks/<ID>-<slug>.md in the data folder and prints its path; the PM fills in the rest.
//
//   ringmaster new-task <ID> <slug> "<title>" [feature…]
//   ringmaster new-task <ID> <slug> "<title>" [feature…] --body <file|->   the brief's body (everything above
//        `Settled:`; a `Settled:` in it and below is dropped) from the file or stdin, under `# <ID>: <title>` unless it
//        starts with its own heading, and `Settled:` filled as above (T152). It refuses, writing nothing, a body without
//        the Target:, Done = and Stop if: lines `ringmaster team` would refuse.
//
// Queue items keep their card number as the task ID: if <ID> is no card's code, queued (next.json) or taken (taken.json),
// and a card taken from the queue has no brief yet, a warning names it. It only warns.
//
// T371: a project with no typecheck (no `typecheck` script in package.json, no tsconfig) gets "Typecheck: none in this
// repo" above `Settled:`. A brief whose Touches names a check file and doesn't ask for the D-dryall dry run (or say
// "Dry run: not needed: <why>") is written with a warning naming the line to add: `ringmaster team` refuses it as it is
// (core/brief-checks.mjs).
//
// T374: a harness brief (its Touches names a harness path) or a logic one (its card's tier L or H, or category harness)
// with no `Watch: <signal>` line gets a warning naming the signals (core/metrics-events.mjs, WATCH_SIGNALS); so does a
// Watch line with a word that names none. It only warns.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { LEDGER, NEXT, PROJECT, TAKEN, TASKS, needProject, rel } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { formatEntry, isUnknown, nearest, settledFor } from "./ledger.mjs";
import { NO_TYPECHECK, dryallProblem, hasTypecheck } from "./brief-checks.mjs";
import { isHarness, parseTouches } from "./tiers.mjs";
import { readWatch, signalNames } from "./metrics-events.mjs";

needProject();
const args = process.argv.slice(2);
const bi = args.indexOf("--body");
const bodyFrom = bi >= 0 ? args.splice(bi, 2)[1] : undefined;
const [id, slug, title, ...features] = args;
if (!id || !slug || !title || (bi >= 0 && !bodyFrom)) { console.error('usage: new-task.mjs <ID> <slug> "<title>" [feature…] [--body <file|->]'); process.exit(2); }
const out = `${TASKS}/${id}-${slug}.md`;
if (fs.existsSync(out)) { console.error(`${out} exists already`); process.exit(1); }
/** The body given with --body, cut above its own `Settled:` and checked for what `ringmaster team` needs; null without. */
function givenBody() {
  if (bodyFrom === undefined) return null;
  let text;
  try { text = fs.readFileSync(bodyFrom === "-" ? 0 : bodyFrom, "utf8"); }
  catch (e) { console.error(`new-task: can't read the body from ${bodyFrom === "-" ? "stdin" : bodyFrom}: ${e.message}`); process.exit(1); }
  const cut = text.search(/^(\*\*)?Settled:/m);
  text = (cut >= 0 ? text.slice(0, cut) : text).trimEnd();
  // the same lines core/team.sh refuses a brief without (Settled: is added below)
  const missing = ["Target:", "Done =", "Stop if:"].filter(f => !new RegExp(`^(\\*\\*)?${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m").test(text));
  if (missing.length) { console.error(`new-task: the body is missing ${missing.join(" ")}: ringmaster team would refuse it. Nothing written.`); process.exit(1); }
  return /^# /.test(text) ? text : `# ${id}: ${title}\n\n${text}`;
}
const given = givenBody();
// the project's template from main (the checkout may be on another branch), else the file on disk, else the playbook's
let template;
try { template = execFileSync("git", ["-C", PROJECT, "show", `main:${rel(TASKS)}/_template.md`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
catch {
  try { template = fs.readFileSync(`${TASKS}/_template.md`, "utf8"); }
  catch { template = fs.readFileSync(new URL("../playbook/brief-template.md", import.meta.url), "utf8"); }
}

const { picked } = settledFor(features.join("\n"));
const lines = picked.flatMap(s => s.entries.map(e => `[${s.feature}] ${formatEntry(e).slice(2)}`));
for (const n of nearest(title, 5, undefined, e => !e.supersededBy && !isUnknown(e))) {
  const l = `[${n.feature}] ${formatEntry(n.entry).slice(2)}`;
  if (!lines.includes(l)) lines.push(l);
}
const settled = lines.length ? "\n" + lines.map(l => `- ${l}`).join("\n") : ` nothing in ${rel(LEDGER)} touches this yet.`;
const filled = given !== null ? `${given}\n\nSettled:${settled}\n` : template
  .replace(/<!--[\s\S]*?-->\n\n/, "")
  .replace("<ID>: <title>", `${id}: ${title}`)
  .replace(/^Settled: .*$/m, "Settled:" + settled);
const body = hasTypecheck() ? filled : filled.replace(/^Settled:/m, `${NO_TYPECHECK}\n\nSettled:`);
fs.mkdirSync(TASKS, { recursive: true });
fs.writeFileSync(out, body);
console.log(out);
const dryall = dryallProblem(body);
if (dryall) console.error(`warning: ringmaster team will refuse ${out} as it is: ${dryall}`);

// T374 (D-T374): a harness or logic brief names the number its change should lower; new-task warns, never refuses
const queued0 = readJson(NEXT, []), card = [...readJson(TAKEN, []), ...(Array.isArray(queued0) ? queued0 : [])].find(t => t?.id === id);
const watch = readWatch(body);
// the template's own Touches placeholder names example paths: no Touches yet
const touched = /^(?:\*\*)?Touches:(?:\*\*)?\s*</m.test(body) ? [] : parseTouches(body);
if (watch?.bad.length) console.error(`warning: ${out}'s Watch line names no signal in ${watch.bad.map(w => `"${w}"`).join(", ")}: the signals are ${signalNames()}`);
else if (!watch?.signals.length && (touched.some(isHarness) || ["L", "H"].includes(card?.tier) || card?.category === "harness"))
  console.error(`warning: ${out} is a harness or logic brief with no Watch line: add "Watch: <signal>" above Settled: (one or two of ${signalNames()}), so a week after the merge its number is compared before and after (D-T374)`);

const briefed = code => fs.existsSync(TASKS) && fs.readdirSync(TASKS).some(f => f.startsWith(code + "-") && f.endsWith(".md"));
const taken = readJson(TAKEN, []);
// an ID that is itself a card's code, queued or taken, is that card's brief (D-T130 briefs a card when it is held, before
// it is taken): nothing to warn about (T132)
const queued = readJson(NEXT, []);
if (![...taken, ...queued].some(t => t.id === id)) for (const t of taken.filter(t => !t.closed)) {
  if (!briefed(t.id)) console.error(`warning: ${id} isn't a queue code; taken from the queue without a brief: ${t.id} "${t.text}". Queue items keep their code (or take with --as).`);
}
