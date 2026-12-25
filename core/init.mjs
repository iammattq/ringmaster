#!/usr/bin/env node
// `ringmaster init`: sets a project up for the harness. Run in the project's main checkout (or any folder of its repo).
// It only adds files, and only those that are missing: never CLAUDE.md, AGENTS.md, .claude/ or anything else there.
//
//   ringmaster init [--data <dir>] [--name <name>]
//
//   .ringmaster/config.json   { name, dataDir }; edit it for roles, install, allowedTools, wholeSuite… (playbook/CONFIG.md)
//   <data>/decided.md         the decisions ledger (committed)
//   <data>/tasks/             the briefs (committed)
//   <data>/knowledge/index.md the top of the knowledge folder (T939, core/okf.mjs; committed); the project's own knowledge/
//                             gets one too when it's there already and its concepts are public
//   <data>/decisions.json, decisions-answers.json, team-status.json   the queue, the answers, the board
//   .ringmaster/.gitignore    keeps the queue, board, to-dos, inbox and watch files out of git (D211), when the data is
//                             in .ringmaster/
// and registers the project with the machine (~/.config/ringmaster/config.json), so the watchdog looks at it.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const { badName, findProject, projectPaths } = await import("./paths.mjs");
const project = process.env.RINGMASTER_PROJECT || findProject() || process.cwd();
process.env.RINGMASTER_PROJECT = project;
const dataDir = opt("--data") ?? ".ringmaster";
const name = opt("--name") ?? path.basename(project);

// a name with no state folder of its own is refused before anything is made (T932); the config on disk wins over the flag
const bad = badName(project, fs.existsSync(path.join(project, ".ringmaster/config.json")) ? projectPaths(project).name : name);
if (bad) { console.error(`ringmaster init: ${bad}. Nothing was changed`); process.exit(2); }

const made = [];
const add = (rel, text) => {
  const f = path.join(project, rel);
  if (fs.existsSync(f)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text, { flag: "wx" });
  made.push(rel);
};
const json = v => JSON.stringify(v, null, 2) + "\n";

add(".ringmaster/config.json", json({ name, dataDir }));
// the config on disk wins over the flags from here on (an existing project keeps its own data folder)
const config = JSON.parse(fs.readFileSync(path.join(project, ".ringmaster/config.json"), "utf8"));
const data = config.dataDir || ".ringmaster";
if (path.normalize(data) === ".ringmaster") {
  add(".ringmaster/.gitignore", ["# volatile: the board writes these all day (D211)", "decisions.json", "decisions-answers.json", "decisions-answer-images.json", "kept-asks.json", "team-status.json",
    "todo.json", "next.json", "taken.json", "board-ids.json", "watch.json", "bell.jsonl", "questions.json", "question-answers.json", "rule-changes.json", "knowledge-check.json",
    "# the words of an idea's chat (T864): its summary, and the lines kept from it", "ideas.json", "idea-summaries.json", "inbox/", ""].join("\n"));
  // T936: a project set up before the merge questions kept back had a file
  const has = fs.readFileSync(path.join(project, ".ringmaster/.gitignore"), "utf8");
  if (!has.split("\n").some(l => l.trim() === "kept-asks.json")) {
    (await import("./queue-lib.mjs")).appendState(path.join(project, ".ringmaster"), ".gitignore", `${has && !has.endsWith("\n") ? "\n" : ""}kept-asks.json\n`);
    made.push(".ringmaster/.gitignore: kept-asks.json");
  }
}
const { writeLedger } = await import("./ledger.mjs");
const ledger = path.join(project, data, "decided.md");
if (!fs.existsSync(ledger)) { fs.mkdirSync(path.dirname(ledger), { recursive: true }); writeLedger([], ledger); made.push(path.join(data, "decided.md")); }
add(path.join(data, "tasks/.gitkeep"), "");
add(path.join(data, "decisions.json"), json({ decide: [], look: [], run: [] }));
add(path.join(data, "decisions-answers.json"), json({}));
add(path.join(data, "team-status.json"), json({ updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] }));

const { bundlesOf, rootFile } = await import("./knowledge.mjs");
const at = projectPaths(project);
// never outside the project, wherever a link or the data folder's setting leads
const inside = (dir) => { try { const [top, to] = [project, dir].map((d) => fs.realpathSync.native(d)); return to === top || to.startsWith(top + path.sep); } catch { return false; } };
for (const b of bundlesOf(at)) { const root = inside(path.dirname(b.dir)) && (b.dir.startsWith(at.data + path.sep) || fs.existsSync(b.dir)) ? rootFile(b) : null; if (root) add(path.relative(project, root.file), root.text); }

const { MACHINE_FILE } = await import("./paths.mjs");
const { readJson, writeJson } = await import("./queue-lib.mjs");
const m = readJson(MACHINE_FILE, {});
if (!(m.projects ?? []).includes(project)) { m.projects = [...(m.projects ?? []), project]; writeJson(MACHINE_FILE, m); }

// every push is checked for private data (T306): git's pre-push hook, in the repo's config
let hook = "";
try { const pp = await import("./pre-push.mjs"), note = pp.installNote(pp.install(project)); hook = `  push check installed (git's pre-push hook${note ? `, ${note}` : ""})`; }
catch (e) { hook = `  WARNING: the push check wasn't installed (${String(e.message).split("\n")[0]})`; }
// a Knowledge rule's words change only by an approved question (T886): a pre-commit hook in the data folder's repo
try { (await import("./rule-guard.mjs")).install(project); } catch (e) { hook += `\n  WARNING: the rule check wasn't installed (${String(e.message).split("\n")[0]})`; }
console.log(made.length ? `ringmaster init: ${project}\n${made.map(f => `  added ${f}`).join("\n")}` : `ringmaster init: ${project} is set up already`);
console.log(`  registered with ${MACHINE_FILE}`);
console.log(hook);
