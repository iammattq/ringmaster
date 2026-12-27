#!/usr/bin/env node
// `ringmaster init`: sets a project up for the harness. Run in the project's main checkout (or any folder of its repo).
// It only adds files, and only those that are missing: never CLAUDE.md, AGENTS.md, .claude/ or anything else there.
//
//   ringmaster init [--data <dir>] [--name <name>] [--computer <name>] [--anyway] [--agree <code>]
//
// `--computer` names this computer (T961, core/setup/computer.mjs): kept in the machine's settings, and saved in the
// project's config when that has no computer yet. A project whose config names another computer is refused, unless `--anyway`.
// A repo not set up on this computer yet that brings commands Ringmaster would run (T975: its config's, a queued item's check)
// is refused with the list of them, and set up with `--agree <code>`: the code is that list's, so a changed one is asked again.
// What was agreed to is kept by its fingerprints in the machine's settings, `agreed` (T998): once a project's own differ, no
// member starts (core/setup/projects.mjs) until init, run again, has a yes to the list as it is now.
//
//   .ringmaster/config.json   { name, dataDir, computer? }; edit it for roles, install, allowedTools, wholeSuite… (playbook/CONFIG.md)
//   <data>/decided.md         the decisions ledger (committed)
//   <data>/tasks/             the briefs (committed)
//   <data>/knowledge/index.md the top of the knowledge folder (T939, core/okf.mjs; committed); the project's own knowledge/
//                             gets one too when it's there already and its concepts are public
//   <data>/decisions.json, decisions-answers.json, team-status.json   the queue, the answers, the board
//   .ringmaster/.gitignore    keeps the queue, board, to-dos, inbox and watch files out of git (D211), when the data is
//                             in .ringmaster/
// and registers the project with the machine (~/.config/ringmaster/config.json), so the watchdog looks at it.
import { spawnSync } from "node:child_process";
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

const { MACHINE_FILE } = await import("./paths.mjs");
const { readJson } = await import("./queue-lib.mjs");
const { write: writeMachine } = await import("./machine.mjs");
const { canRecord, chosen, commitCommand, nameProblem, networkNames, runsOn } = await import("./setup/computer.mjs");
const { bareRepo, bundlesOf, rootFile } = await import("./knowledge.mjs");
const { agreement, bareIn, byWhen, changedWords, settingProblem, withAgreed } = await import("./setup/projects.mjs");
// a data folder git would take for a bare repo (T975), or a knowledge folder (T996): saving there would run what that
// repo's settings name
const configFile = path.join(project, ".ringmaster/config.json"), had = fs.existsSync(configFile);
const dirs = had ? [path.resolve(project, String(readJson(configFile, null)?.dataDir || ".ringmaster")), projectPaths(project).data] : [path.resolve(project, dataDir)];
const bare = dirs.map(bareRepo).find(Boolean);
if (bare) { console.error(`ringmaster init: the data folder can't be ${dirs.find(bareRepo)}: ${bare} is a bare Git repo, and Git would run commands that repo's settings name. Nothing was changed`); process.exit(2); }
const bareKnowledge = bareIn(project, dirs);
if (bareKnowledge) { console.error(`ringmaster init: ${bareKnowledge} is a bare Git repo in a knowledge folder, and Git would run commands that repo's settings name. Nothing was changed`); process.exit(2); }
const setting = had ? settingProblem(project, projectPaths(project).config) : "";
if (setting) { console.error(`ringmaster init: ${setting}. Nothing was changed`); process.exit(2); }
const settings = readJson(MACHINE_FILE, {}) ?? {}, named = args.includes("--computer") ? (opt("--computer") ?? "").trim() : undefined;
const wrong = named === undefined ? "" : nameProblem(named, settings, await networkNames(settings));
if (wrong) { console.error(`ringmaster init: --computer: ${wrong}. Nothing was changed`); process.exit(2); }
// named as the computer the project runs on, this is that one (its settings were lost, say)
const away = runsOn(project, named ? { ...settings, computer: named } : settings);
if (away && !args.includes("--anyway")) {
  console.error(`ringmaster init: this project already runs on ${away}, with its own board and PM. Nothing was changed\n  To find that board's address, run on ${away}: ringmaster phone\n  To set it up here too, with a second board and a second PM that don't know what the first ones do: ringmaster init --anyway${chosen(settings) ? "" : `\n  If this is ${away}: ringmaster init --computer '${away.replaceAll("'", "'\\''")}'`}`);
  process.exit(2);
}
// a link would take the name to a file outside the repo
if (named && !canRecord(project)) { console.error("ringmaster init: --computer: .ringmaster/config.json isn't a plain file with settings in it, so the name can't be added. Nothing was changed"); process.exit(2); }
const own = agreement(project, settings, had ? undefined : path.resolve(project, dataDir));
if (own.odd) { console.error(`ringmaster init: "${own.odd}" in .ringmaster/config.json is blank or isn't plain text, so what it would run can't be shown. Nothing was changed`); process.exit(2); }
if (own.commands.length && opt("--agree") !== own.agree) {
  const { shWord } = await import("./setup/quote.mjs"), i = args.indexOf("--agree"), rest = i < 0 ? args : [...args.slice(0, i), ...args.slice(i + 2)];
  const why = own.changed.length ? `this project's ${changedWords(own.changed)} changed since the last yes to what it brings. All of that, as it is now, is below` : "this repo brings commands of its own, and Ringmaster would run them";
  console.error(`ringmaster init: ${why}. ${i < 0 ? "" : "They aren't the ones that code was for. "}Nothing was changed\n${byWhen(own.commands).map(([when, runs]) => `  ${when}:\n${runs.map(r => `    ${r}`).join("\n")}`).join("\n")}\n  If you trust them: ringmaster init ${[...rest, "--agree", own.agree].map(shWord).join(" ")}`);
  process.exit(2);
}
// the name kept in the machine's settings is checked again before a new config takes it: it may have been typed there, or
// be a name on the network by now. Refused, it is left out, and the last lines say so
const kept = named === undefined && !fs.existsSync(path.join(project, ".ringmaster/config.json")) ? chosen(settings) : null;
const unfit = kept ? nameProblem(kept, settings, await networkNames(settings)) : "";
const computer = named ?? (unfit ? null : kept);

const made = [];
const add = (rel, text) => {
  const f = path.join(project, rel);
  if (fs.existsSync(f)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text, { flag: "wx" });
  made.push(rel);
};
const json = v => JSON.stringify(v, null, 2) + "\n";

add(".ringmaster/config.json", json({ name, dataDir, ...(computer ? { computer } : {}) }));
const fresh = made.length > 0;
// the config on disk wins over the flags from here on (an existing project keeps its own data folder)
const config = JSON.parse(fs.readFileSync(path.join(project, ".ringmaster/config.json"), "utf8"));
const data = config.dataDir || ".ringmaster";
if (named && !config.computer) {
  config.computer = named;
  fs.writeFileSync(path.join(project, ".ringmaster/config.json"), json(config));
  made.push(".ringmaster/config.json: computer");
}
if (path.normalize(data) === ".ringmaster") {
  add(".ringmaster/.gitignore", ["# volatile: the board writes these all day (D211)", "decisions.json", "decisions-answers.json", "decisions-answer-images.json", "kept-asks.json", "team-status.json",
    "todo.json", "next.json", "taken.json", "board-ids.json", "watch.json", "bell.jsonl", "questions.json", "question-answers.json", "rule-changes.json", "knowledge-check.json", "card-reads.json",
    "# the words of an idea's chat (T864): its summary, and the lines kept from it", "ideas.json", "idea-summaries.json", "idea-joins.json", "inbox/", ""].join("\n"));
  // a project set up before the board had these: the merge questions kept back (T936), the cards' chats read and the ideas joined (T1031)
  const has = fs.readFileSync(path.join(project, ".ringmaster/.gitignore"), "utf8"), lines = has.split("\n").map(l => l.trim());
  const late = ["kept-asks.json", "card-reads.json", "idea-joins.json"].filter(n => !lines.includes(n));
  if (late.length) {
    (await import("./queue-lib.mjs")).appendState(path.join(project, ".ringmaster"), ".gitignore", `${has && !has.endsWith("\n") ? "\n" : ""}${late.join("\n")}\n`);
    made.push(`.ringmaster/.gitignore: ${late.join(", ")}`);
  }
}
const { writeLedger } = await import("./ledger.mjs");
const ledger = path.join(project, data, "decided.md");
if (!fs.existsSync(ledger)) { fs.mkdirSync(path.dirname(ledger), { recursive: true }); writeLedger([], ledger); made.push(path.join(data, "decided.md")); }
add(path.join(data, "tasks/.gitkeep"), "");
add(path.join(data, "decisions.json"), json({ decide: [], look: [], run: [] }));
add(path.join(data, "decisions-answers.json"), json({}));
add(path.join(data, "team-status.json"), json({ updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] }));

const at = projectPaths(project);
// never outside the project, wherever a link or the data folder's setting leads
const inside = (dir) => { try { const [top, to] = [project, dir].map((d) => fs.realpathSync.native(d)); return to === top || to.startsWith(top + path.sep); } catch { return false; } };
for (const b of bundlesOf(at)) { const root = inside(path.dirname(b.dir)) && (b.dir.startsWith(at.data + path.sep) || fs.existsSync(b.dir)) ? rootFile(b) : null; if (root) add(path.relative(project, root.file), root.text); }

const was = readJson(MACHINE_FILE, {}) ?? {}, m = withAgreed(was, project, own.prints);
if (!(m.projects ?? []).includes(project)) m.projects = [...(m.projects ?? []), project];
if (named) m.computer = named;
if (JSON.stringify(m) !== JSON.stringify(was)) writeMachine(m);

// every push is checked for private data (T306): git's pre-push hook, in the repo's config. And a Knowledge rule's words
// change only by an approved question (T886): a pre-commit hook in the data folder's repo. One that git won't run is said
// (T975): the board shows the words up to the bracket (core/setup/projects.mjs checksOff), so no path goes before it
const { configHooks, install: installPush, installNote } = await import("./pre-push.mjs"), { install: installRules } = await import("./rule-guard.mjs");
const isntOn = (which, why) => `  WARNING: the ${which} check isn't on: ${why}`;
/** The setting that keeps git from running a hook of its config in `repo`, or "". */
const turnedOff = (repo, hook, event) => [`hook.${hook}.enabled`, `hook.${event}.enabled`].find(k => spawnSync("git", ["-C", repo, "config", "--type=bool", "--get", k], { encoding: "utf8" }).stdout?.trim() === "false") ?? "";
const check = (which, say) => { try { return say(); } catch (e) { return isntOn(which, `it couldn't be installed (${String(e.message).split("\n")[0]})`); } };
const hook = [
  check("push", () => {
    const r = installPush(project), note = installNote(r), off = configHooks() ? turnedOff(project, "ringmaster-push", "pre-push") : "";
    if (r.unchecked) return isntOn("push", `Git older than 2.54 can't run it beside the repo's own hooks (${note})`);
    if (off) return isntOn("push", `Git's settings turn it off (${off})`);
    if (r.file && !(fs.statSync(r.file).mode & 0o100)) return isntOn("push", `its hook file can't be run (${r.file}: chmod +x)`);
    return `  push check installed (git's pre-push hook${note ? `, ${note}` : ""})`;
  }),
  check("rule", () => {
    const repo = installRules(project), off = repo && turnedOff(repo, "ringmaster-rules", "pre-commit");
    if (!repo) return isntOn("rule", "the data folder isn't in a Git repo of the project's");
    if (!configHooks()) return isntOn("rule", "it needs Git 2.54 or newer, and this computer's is older");
    return off ? isntOn("rule", `Git's settings turn it off (${off})`) : "";
  }),
].filter(Boolean).join("\n");
console.log(made.length ? `ringmaster init: ${project}\n${made.map(f => `  added ${f}`).join("\n")}` : `ringmaster init: ${project} is set up already`);
console.log(`  registered with ${MACHINE_FILE}`);
if (own.changed.length) console.log(`  agreed to again: ${changedWords(own.changed)}`);
console.log(hook);
if (made.some(f => f.startsWith(".ringmaster/config.json")) && config.computer) console.log(`  runs on ${config.computer}: anyone with the repo can read that name. Commit .ringmaster/config.json, then push, so your other computers know:\n    ${commitCommand(project)}`);
else if (unfit) console.log(`  this computer's name wasn't saved in the project: ${unfit}: ringmaster init --computer <name>`);
else if (fresh) console.log("  this computer has no name yet. For the project to remember where it runs: ringmaster init --computer <name> (anyone with the repo can read the name)");
