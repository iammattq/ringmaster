#!/usr/bin/env node
// Puts a decide item on the designer's queue, after reading the ledger: it adds the item only if it says why no settled
// decision answers it, either `supersedes: "D###"` (the designer is asked to change a settled answer) or
// `newBecause: "<one line>"`; without one, it prints the three settled decisions nearest the question.
// Everything wrong with an item (and with its --look) is said in one refusal (T887), every point a merge question must list
// from its safety review and the words of the option that lists them included (T925).
//
//   ringmaster ask '{"id":"D203","feature":"Mixer","title":"…","q":"…","rec":"…","options":["A","B"],"newBecause":"…"}'
//   ringmaster ask --file <path>    the same, its JSON read from a file (T905: quotes in the words cost tries); one with
//                                   a `verify` is refused (T928): the command goes inline, where the PM's call shows it
//
// `link` (optional) is what the designer opens to decide, shown as on a look: a file:// path or a localhost URL (a path in the
// project that exists is turned into its file:// link, T239). A visual
// decision (one that names a look, L###) without one gets a warning: the designer would have to find the look to answer it.
//
// `branch` (optional, a merge decide) is the branch the designer is asked to merge: it is stamped `head` with the branch's head
// commit, kept through `ringmaster answer`, and the PM's tool guard refuses `git merge <branch>` if the branch has moved since
// (core/merge-heads.mjs). A decide with a paired look (the look's `for`) needs no branch: the look's counts.
// A decide with `branch` needs `kind` (T163, D-T163kind): "fix", "feature" or "breaking", the kind of the done line its
// merge writes (the release planner bumps by it), so the doorbell's merge on "Merge" carries it with no PM step. A
// decide a look pairs with (its `for`) may carry it too: the look takes its decide's.
// A decide with `branch` is kept back (T936, core/kept-asks.mjs), its look with it, when the branch is stacked on one (T125)
// that isn't in main and has no approved merge on the queue (T373): `ringmaster merge` would stop there (core/stack.mjs, the
// rule its guard applies). It is on no board, and goes up by itself once the base's merge is approved; if that is answered
// anything else, the PM's inbox says so. It is refused when the base's merge on the queue is already answered without
// approving it, or the base is no longer a branch and never merged.
//
// A card's rounds question (`D-<card>rounds…`) is refused when an earlier one for that card is on the queue or in the
// ledger and its `supersedes` doesn't name the newest (T935). A numbered one (`D-T907rounds4`, `D-T907rounds4b`) offers only
// the safety review's own buttons (ROUND_BUTTONS), word for word: a reworded one is read as no answer (T946).
//
// An id that already asked about a card's safety review (its rounds or dispute question, or one that replaced it) is
// refused unless `supersedes` names the latest of those questions, which can be the id itself, and on a dispute while a
// later one of them is still on the board (T949).
//
// A decide with a `feature` also prints that feature's open Needs-work notes from looks (T195).
// When a settled decision it prints is on the same feature and the designer answered it against the PM's rec (another
// option, None, Stop or another round), the item is refused without `"meets": "D-xxx: <how this differs from what was
// rejected>"` (a list for several), which goes on the end of its q for the designer to see (T202).
//
// T223 (PM review v0.15.0, finding 2): a decide whose title, q, options or rec use a team-internal word (INTERNAL) is
// refused, naming the word: the designer reads all four, and doesn't know them (D-review0140: "What are harness cards?").
//
// Each item is stamped `asked` (now, T179; a run item by addRun): `ringmaster answer` puts it on the metrics log with the answer's time.
//
// `rule: { doc, id, wording, card? }` (optional, T865): the answer changes a rule of a Knowledge document: `doc` its file's
// name in <data>/knowledge/documents, `id` the rule's bold name, `wording` its new words. The question's end shows them
// beside the words it has now. Only pressing an option that starts with Merge or Yes changes it: the rule then reads "Decided, not
// live yet" until the card lands (the decide's branch, a card its title names, or `card`), and the merge writes the new
// words in (core/knowledge-docs.mjs, the flow). The decide's id names a card open on the board (D-T900rule).
//
// A decide with `branch` whose title, q or rec states a number of send-backs is refused when the metrics log has another
// number for the branch (T925, D-T915m).
//
// `touch` (optional, T1011) says which answers need a touch of the designer's key: "reviewer", on a question of who does
// a card's safety review (`ringmaster security-review <ID> --reviewer … --decide <id>` acts on it), one that names a
// reviewer (Claude, Opus, Sonnet or Codex); "allowance", on one about a start past a worker's allowance
// (AGY_PAST_FLOOR=<id>), any but No or Not now. Without it the board asks for none, and once the project requires
// signatures both refuse the answer. Every other approval is known by its own fields.
//
// `followed: "<D-id>"` (optional, T1030): the answered decide this one follows. It goes on that decide's idea; one on no
// idea that the designer answered in their own words starts one now (core/board/followed.mjs).
//
// `wake: true` (optional, T128) marks an item the PM waits on: when the doorbell acts on its answer itself (a routine
// merge or answer), it rings the PM instead of only telling it in the next turn's digest. The same field works on a look
// (`ringmaster looks add`) and on a run item.
//
// `--look '<look json>' [--capture <path>] [--relook <L-id>] [--sizes-differ <why>]` (T293): the decide's look goes up
// with it in one step. The look takes the decide's id as its `for` and (when it has none) its branch, and runs every check
// `ringmaster looks add` runs (fresh against the branch head, target, sizes) before either is added: a refused look
// leaves the decide off too. A merge decide without one whose branch touches board/ gets a warning naming this form.
//
//   ringmaster ask --settled <id> "<why>"   a choice offered in a reply's Options (T571, core/choices.mjs) settled with no decide
//   ringmaster ask '{"kind":"run","id":"R-x","title":"…","what":"…","checked":"…","commands":["…"]}'   a run item instead (T142): something
//        the designer runs by hand. It needs id, title and what; commands (optional, a list of command lines) are shown
//        to copy. Added through addRun (core/queue-lib.mjs); no ledger read, since it asks nothing to decide.
//        It needs `checked` too (T239, PM review v0.16.0 finding 2): one line, what is already installed or set up and how
//        the step was checked to work; it goes on the end of its `what` ("Checked: …"), which the designer reads.
//        `verify` (optional, T434): one shell command line, run in the project folder when the designer answers Done
//        (core/board/actions.mjs): exit 0 means the step happened; a failure or a 30 s timeout is tried once
//        more a minute later, and only a second one rings the PM.
//        A run item whose commands name a session's scratch path (/tmp/claude-*, /tmp/ringmaster/…, a scratchpad) is
//        refused: only the laptop can reach it, and the designer may be remote (another project's T262, R-T261-publish). Give
//        `notCheckable: "<why>"` to post it anyway.
//        One whose commands run `ringmaster install` (T917, R-T908install) calls it by the full path of a checkout's
//        bin/ringmaster, and its `checked` names a dry run: the installed `ringmaster` refuses to install.
//
// A merge decide (with `branch`) whose words claim reviews passed ("two reviews passed") is read against the send-backs
// logged for its branch (T239, finding 6): a warning when they claim more passes than the log allows, else the logged
// rounds ("2 reviews: back, pass") to copy.
import { DATA, LEDGER, MACHINE, PROJECT, QUEUE, STATE, WATCH, needProject, projectPaths, rel, tidyLooks } from "./paths.mjs";
import { offered, readAskerLines, readChoices, settle, standing } from "./choices.mjs";
import { formatEntry, isUnknown, meetsNote, nearest, notesFor, turnedDownNear } from "./ledger.mjs";
import { addRun, fileLink, readJson, writeJson } from "./queue-lib.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { KINDS } from "./done.mjs";
import { MERGE_AS_IS } from "./review-gate.mjs";
import { AREAS, AREA_QUOTED, readEvents } from "./metrics-events.mjs";
import { backsOf, backsRefusal } from "./back-count.mjs";
import { stackRefusal } from "./stack.mjs";
import { dropKept, keepBack, merging, releaseKept, stillKept, waitsOn } from "./kept-asks.mjs";
import { logPm } from "./pm-log.mjs";
import { inferArea } from "./fix-area.mjs";
import { Refused, checkPostingReview, collector, commitsSince, jsonFromFile, prepareLook, saveLook } from "./looks.mjs";
import { keepAsked, outsideFindings, outsideRefusal, ROUND_BUTTONS, roundsBefore, safetyChain } from "./security-review.mjs";
import { fullHead } from "./reviewed.mjs";
import { headOf } from "./merge-heads.mjs";
import { INTERNAL } from "./pm-asks.mjs";
import { keepChange, ruleChange, ruleWords } from "./knowledge-docs.mjs";
import { TOUCHES } from "./board/press-touch.mjs";

needProject();
// T571 (b): `ringmaster ask --settled <id> "<why>"` marks a choice the PM offered in a reply (an Options block) settled
// without a decide, with why; the Stop guard stops asking for it (core/choices.mjs)
{
  const i = process.argv.indexOf("--settled");
  if (i >= 0) {
    const [id, why] = process.argv.slice(i + 1);
    if (!id || !String(why ?? "").trim()) { console.error('usage: ringmaster ask --settled <id> "<why>"'); process.exit(2); }
    const c = readChoices(STATE);
    const known = offered({ asker: readAskerLines(DATA), asks: c.asks, answers: readJson(`${DATA}/question-answers.json`, {}) ?? {}, questions: [].concat(readJson(`${DATA}/questions.json`, []) ?? []) });
    const open = standing(known, { queue: readJson(QUEUE, {}) ?? {}, questions: [].concat(readJson(`${DATA}/questions.json`, []) ?? []), settled: c.settled, since: Date.parse(c.since) || 0 }).open;
    if (!known.some(x => x.id === id)) { console.error(`ringmaster ask --settled: ${id} isn't a choice you offered${open.length ? ` (open: ${open.map(x => x.id).join(", ")})` : " (none open)"}`); process.exit(1); }
    settle(STATE, id, String(why).trim());
    logPm(`Settled the choice offered on ${id} without a decide: ${String(why).trim()}`, "other");
    console.log(`Settled: ${id} (${String(why).trim()})`);
    process.exit(0);
  }
}
// T293: `--look '<look json>'` (with --capture, --relook, --sizes-differ as `looks add` takes them) puts the decide's look up with it
const argv = process.argv.slice(2), flags = {};
// T936: `--kept <commit>`, core/kept-asks.mjs asking one it kept back: it is refused rather than kept again, and refused at
// any other commit than the one its words were checked at
const fromKept = argv.includes("--kept"), keptHead = fromKept ? argv.splice(argv.indexOf("--kept"), 2)[1] : undefined;
for (const f of ["--look", "--capture", "--relook", "--sizes-differ"]) {
  const i = argv.indexOf(f);
  if (i < 0) continue;
  const [, v] = argv.splice(i, 2);
  if (v === undefined || !String(v).trim()) { console.error(`${f} needs its value`); process.exit(2); }
  flags[f.slice(2)] = v;
}
if (!flags.look && (flags.capture || flags.relook || flags["sizes-differ"])) { console.error("--capture, --relook and --sizes-differ go with --look '<look json>'"); process.exit(2); }
const fromFile = argv.includes("--file"), wrong = jsonFromFile(argv, 0);
if (wrong) { console.error(`ringmaster ask: ${wrong}`); process.exit(2); }
let item;
try { item = JSON.parse(argv[0] ?? ""); } catch { console.error("usage: ringmaster ask '<decide item json>' | ringmaster ask --file <json file> | ringmaster ask '{\"kind\":\"run\",\"id\":…,\"title\":…,\"what\":…,\"commands\":[…]}'"); process.exit(2); }
// T286: topics a watch.json alarm covers: `alarm` matches the alarm (id or title), `item` the new run item's title and what.
// The PC being down is the case that happened ("start the PC" posted beside the board's PC-down card).
const PC = String.raw`\b(?:the |your )?PC\b`;
const TOPICS = [
  { alarm: /^PC-down$|\bPC\b.*\b(?:unreachable|down|not answering)\b/i,
    item: new RegExp(String.raw`\b(?:start|turn on|switch on|power on|boot|wake(?: up)?|sign in to|log in to|restart|check)\s+${PC}|${PC}\s+(?:is |was |went |seems )?(?:down|off|offline|unreachable|asleep|not answering|not responding|isn't answering|can't be reached)|${PC}\s+back (?:on|up)`, "i") },
];
const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The watch.json alarm a run item repeats (same title, or a topic both are about), or null. */
function repeatsAlarm(run, alarms) {
  const said = `${run.title ?? ""}\n${run.what ?? ""}`;
  return alarms.find(a => (norm(a.title) && norm(a.title) === norm(run.title))
    || TOPICS.some(t => t.alarm.test(`${a.id}\n${a.title ?? ""}`) && t.item.test(said))) ?? null;
}
/** The first path in `command` under a session's scratch folder (T434), or "": Claude's /tmp/claude-<uid>/… (a session's
 *  scratchpad), a member's /tmp/ringmaster/<project>/<name>/, or any path with a `scratchpad` folder in it. A glob is read
 *  up to its first *, ? or [: `ls -d /tmp/claude-*` (run on the designer's own Mac: R-macq) names no session's folder
 *  and passes, but a glob after the uid (/tmp/claude-1000/ then a star) has named its folder already and is refused. */
function scratchPath(command) {
  const m = /(?:^|[\s'"=:(<>|;&])((?:~|\$HOME|\/)[^\s'"]*)/g;
  for (const [, p] of String(command ?? "").matchAll(m)) {
    const cut = p.search(/[*?[]/);
    if (cut < 0 ? /^\/tmp\/claude-|^\/tmp\/ringmaster\/|\/scratchpad(?:\/|$)/.test(p)
      : /^\/tmp\/claude-[^/]+\/|^\/tmp\/ringmaster\/[^/]|\/scratchpad\//.test(p.slice(0, cut))) return p;
  }
  return "";
}
/** How `command` calls each `ringmaster install` in it (T917): the word before `install`, quotes off ("ringmaster",
 *  "~/Projects/ringmaster/bin/ringmaster"). */
function installCalls(command) {
  const call = /(?:"((?:[^"\n]*\/)?ringmaster)"|'((?:[^'\n]*\/)?ringmaster)'|(?<![^\s;&|()"'`])((?:[^\s;&|()"'`]*\/)?ringmaster))(?:[ \t]|\\\n)+["']?install(?![\w-])/g;
  return [...String(command ?? "").matchAll(call)].map(m => m[1] ?? m[2] ?? m[3]);
}
/** Whether `call` is a checkout's own bin/ringmaster by its full path: not the installed copy or its link (under ~/.local),
 *  which isn't a checkout, so its install stops at once. */
const fromCheckout = (call) => /^\/.*\/bin\/ringmaster$/.test(call) && !call.includes("/.local/");
// T887: every problem is collected, then all are said in one refusal
const { problems, attempt } = collector(), bad = (why) => { problems.push(why); };
const refuseAll = () => { if (problems.length) { console.error(new Refused(problems).message); process.exit(1); } };
// T928: the board runs `verify` on Done, so its command is never one only a file says
if (fromFile && Object.hasOwn(Object(item), "verify")) bad(`${item.id} not added: it carries "verify", a command the board runs on Done, and a file hides it from the checks on your commands. Pass this item inline: ringmaster ask '<json>'`);
// T936: nor one read back from the kept questions' file, which holds merge decides alone
if (fromKept && (!item || (item.kind !== undefined && !KINDS.includes(item.kind)) || Object.hasOwn(Object(item), "verify") || typeof item.branch !== "string" || !item.branch)) { console.error(`${item?.id} not added: --kept takes only a merge question ringmaster ask kept back, with its branch and no "verify"`); process.exit(1); }
const onQueue = (q, id) => ["decide", "look", "run"].some(k => (q[k] ?? []).some(x => x.id === id));
if (item?.kind === "run") {
  if (flags.look) { console.error("a run item has no look: --look goes with a decide"); process.exit(2); }
  const { kind, ...run } = item;
  for (const k of ["id", "title", "what"]) if (!String(run[k] ?? "").trim()) bad(`a run item needs ${k}`);
  // T239 (PM review v0.16.0, finding 2): what is already installed or set up, and how a member checked the step works
  if (typeof run.checked !== "string" || !run.checked.trim()) bad(`${run.id} not added: a run item needs "checked": one line saying what is already installed or set up, and how the step was checked to work (a member ran it, or its first part). Two sign-in items cost the designer two rounds: one didn't say gemini was installed, the other couldn't work`);
  run.checked = String(run.checked ?? "").trim().replace(/\s+/g, " ");
  run.what = `${String(run.what).trimEnd()} Checked: ${run.checked}`;
  if (run.commands === undefined) run.commands = [];
  if (!Array.isArray(run.commands) || run.commands.some(c => typeof c !== "string" || !c.trim())) bad("a run item's commands are a list of command lines");
  // T434: an optional check run on Done, and no step only the laptop's own session folders can take
  if (run.verify !== undefined && (typeof run.verify !== "string" || !run.verify.trim() || /\n/.test(run.verify.trim()))) bad(`${run.id} not added: "verify" is one shell command line, run in the project folder when the designer answers Done; exit 0 means the step happened`);
  if (typeof run.verify === "string") run.verify = run.verify.trim();
  if (run.notCheckable !== undefined && (typeof run.notCheckable !== "string" || !run.notCheckable.trim())) bad(`${run.id} not added: "notCheckable" is one line saying why the step can't be checked`);
  const commands = Array.isArray(run.commands) ? run.commands.filter(c => typeof c === "string") : [];
  const scratch = run.notCheckable === undefined ? commands.map(scratchPath).find(Boolean) : "";
  if (scratch) bad(`${run.id} not added: its commands name ${scratch}, a session's scratch folder on the laptop. The designer may be remote and can't reach it, and the folder is cleared without notice. Move what it needs into the project (or publish it yourself), or add "notCheckable": "<why>" if the designer is at the laptop and the step is theirs alone`);
  // T917 (R-T908install: `cd <checkout> && ringmaster install` went up untried and failed)
  const installs = commands.flatMap(installCalls), wrong = installs.find(c => !fromCheckout(c));
  const own = `${MACHINE.source || "/<path to the checkout>"}/bin/ringmaster`;
  if (wrong) bad(`${run.id} not added: its commands run "${wrong} install", which only works from a Ringmaster checkout. Call the checkout's own by its full path: ${own} install`);
  if (installs.length && !/(?<!\b(?:no|not|without|without a|never) )\bdry[ -]?run\b(?! (?:was |is )?(?:not|skipped|failed)\b)/i.test(run.checked)) bad(`${run.id} not added: it runs ringmaster install, so "checked" names the dry run you did first and what it showed (install has no dry-run flag: run env -i PATH="$PATH" HOME=<an empty folder> RINGMASTER_NO_TIMER=1 ${own} install)`);
  // Only a word or phrase tight against both brackets. Skip <<EOF and < file > out.
  if (run.notCheckable === undefined) {
    for (const command of commands) {
      // A tag in quoted prose can be literal. A whole quoted argument can still be a blank.
      const text = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, quoted =>
        /^<[a-z]+>$/i.test(quoted.slice(1, -1).trim()) ? quoted : quoted.replace(/(?<=[\s'"])<[a-z]+>(?=[\s'"])/gi, " "));
      const blank = text.match(/(?<!<)<[a-z]+(?:[ -]+[a-z]+)*>/i)?.[0];
      if (blank) bad(`${run.id} not added: fill in ${blank} in the command or put the question in "what"`);
    }
  }
  const q = readJson(QUEUE, null);
  if (!q) { console.error(`can't read ${QUEUE}`); process.exit(1); }
  if (onQueue(q, run.id)) bad(`${run.id} is already on the queue`);
  // T286 (PM review v0.20.0, finding 4): not an item the board's own alarms (watch.json) already show; matched on topic
  const dup = repeatsAlarm(run, readJson(WATCH, {}).runs ?? []);
  if (dup) bad(`${run.id} not added: the board already shows this as ${dup.id} ("${dup.title}"), the watchdog's own alarm, and clears it by itself. Don't post it again`);
  refuseAll();
  if (!addRun(QUEUE, run)) { console.error(`${run.id} not added`); process.exit(1); }
  logPm(`Asked the designer to run ${run.id}: ${run.title}`, "waiting");
  console.log(`${run.id} added (run)`);
  process.exit(0);
}
// kind: "run", or a decide's: left out or "decide", or its done line's kind (T163)
if (item?.kind !== undefined && item.kind !== "decide" && !KINDS.includes(item.kind)) { console.error(`kind is "run", "fix", "feature" or "breaking" (a decide's done line), or left out (a decide), not ${JSON.stringify(item.kind)}`); process.exit(2); }
if (item.kind === "decide") delete item.kind;
for (const k of ["id", "title", "q"]) if (!item[k]) bad(`a decide item needs ${k}`);
if (item.touch !== undefined && !TOUCHES.includes(item.touch)) bad(`${item.id} not added: "touch" is ${TOUCHES.map(t => `"${t}"`).join(" or ")}, what a yes to it lets through, or left out, not ${JSON.stringify(item.touch)}`);
// T286 (PM review v0.20.0, finding 5: "Mac 5?", "Mac groundwork 2?"): a title that is only a code name, a word or two
// and a bare number once its task codes, decision ids and a leading "Merge"/"Merge:" are gone. A short title with no
// number ("Split order", "Merge: notifications (T59)") names the work and passes (review 1).
const bareTitle = String(item.title ?? "").replace(/^\s*merge\b\s*[:,-]?/i, "").replace(/\b(?:D-[\w-]+|[A-Z]{1,4}\d+[a-z]?)\b/g, " ");
const titleWords = bareTitle.match(/\p{L}[\p{L}'’-]*/gu) ?? [];
if (titleWords.length < 3 && /(?<![\p{L}\d.])\d+(?![\p{L}\d])/u.test(bareTitle)) bad(`${item.id} not added: its title, "${item.title}", is a code name ("${bareTitle.replace(/[\s?:()·,]+/g, " ").trim()}") once its codes and "Merge" are gone. The designer reads the title first: say what the work is or does ("Merge: the Mac build signs in offline (T290)")`);
// T223: the team's own words, refused in what the designer reads (whole words, any case)
// T239 (PM review v0.16.0, finding 3): "trust bypassed" in a rec; the rest are the same kind of word
// T596: each with a word to say instead, named in the refusal (the table is core/pm-asks.mjs INTERNAL)
const shown = [item.title, item.q, item.rec, item.rule?.wording, ...(Array.isArray(item.options) ? item.options : [item.options])]
  .map(x => (typeof x === "string" ? x : x === undefined ? "" : JSON.stringify(x))).join("\n")
  .replace(/[\w.@+-]*[./][\w.@+/-]*:\d+|[\w.@+-]+\/[\w.@+/-]*\.\w+/g, ""); // T898: a place in the code (core/tool-guard.mjs:12, or the file alone) names a file, not one of the team's words
const internal = Object.keys(INTERNAL).filter(w => new RegExp(`\\b${w.replace(/ /g, "\\s+")}\\b`, "i").test(shown));
if (internal.length) {
  const said = internal.map(w => `"${w}"`), list = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0];
  bad(`${item.id} not added: it says ${list}, the team's own ${internal.length > 1 ? "words" : "word"}, which the designer doesn't know. Put ${internal.length > 1 ? "them" : "it"} in plain words (what the work is or does) in the title, q, options and rec: ${internal.map(w => `for "${w}", say "${INTERNAL[w]}"`).join("; ")}.`);
}
// T245 (PM review v0.17.0, finding 1: "at most $75" read as the price): a "$" limit never stands alone in what the designer reads.
// Each part on its own (review 1): the title with the q (read together), the rec, and each option, so an expected figure in
// the rec doesn't cover a bare limit in option B.
const asText = (x) => (typeof x === "string" ? x : x === undefined ? "" : JSON.stringify(x));
const money = [`${asText(item.title)}\n${asText(item.q)}`, asText(item.rec), ...(Array.isArray(item.options) ? item.options : [item.options]).map(asText)]
  .map(moneyLimitAlone).find(Boolean);
if (money) bad(`${item.id} not added: it says "${money}", a limit, with no expected cost. Add the expected spend from real runs of the same kind, named as an estimate ("about $N" or "expected $N"), and name the limit as a limit.`);
// T764 (one project's D-T648-merge): a decide that reads as a merge goes up with its branch, or its Merge press can't merge.
// A legitimate branchless one (a stacked branch's plan decide, a hand merge) says why in "noBranch", kept on the item.
// A review send-back's own "Merge as is, gaps listed" (sendBack, review-gate.mjs) puts it up for merge later: it merges
// nothing itself, so that one option is left alone; its title and other options are still read.
const refusal = mergeAskRefusal(item);
if (refusal) bad(refusal);
if (item.branch !== undefined && item.kind === undefined) bad(`${item.id} not added: a merge decide (with "branch") needs "kind": "fix", "feature" or "breaking", the kind of the done line its merge writes`);
// T180: its merge refuses a fix without an area, so a fix decide with a branch carries a valid one
if (item.area !== undefined && !AREAS.includes(item.area)) bad(`${item.id} not added: "area" is ${AREA_QUOTED}, not ${JSON.stringify(item.area)}`);
// one that says none takes it from what the branch changed (T887)
const area = item.branch !== undefined && item.kind === "fix" && item.area === undefined ? inferArea(item.branch) : null;
if (area) { item.area = area.area; console.log(`${area.why}; "area" overrides it`); }
if (item.branch !== undefined && item.kind === "fix" && item.area === undefined) bad(`${item.id} not added: a fix decide with "branch" needs "area": ${AREA_QUOTED}, what broke (its merge logs the repair); add "fixes": "<code>" or "old" if it repairs one`);
// T1030: the decide this one followed, and so the idea it is on
let after;
if (item.followed !== undefined) {
  const { followed } = await import("./board/followed.mjs");
  after = attempt(() => followed(projectPaths(PROJECT), item.followed));
  if (after?.error) bad(`${item.id} not added: "followed" names the decide this one follows, but ${after.error}`);
  else if (after) item.followed = after.id;
}
const text = `${item.title} ${item.q}`;
const near = nearest(text, 3, undefined, e => !isUnknown(e));
const hints = nearest(text, 2, undefined, isUnknown);
const show = n => `  [${n.feature}] ${formatEntry(n.entry).slice(2)}`;
// the designer's open Needs-work notes on the feature (T195: a look's notes, in the ledger since `ringmaster answer`)
// (T202: under "General", only its own lineage's: its code's and its branch's)
const notes = notesFor(item);
if (notes.length) console.log(`Needs-work notes on ${[...new Set(notes.map(n => n.by))].join(" and ")}, still open:\n` + notes.map(n => `  ${formatEntry(n.entry).slice(2)}`).join("\n"));
// T935: a card's rounds question asked again under a new id says which one it replaces: the safety review follows that chain
// to the answer, so one naming anything else could be answered and never read, or pass over a later Stop
const before = roundsBefore(item.id);
if (before && item.supersedes !== before) bad(`${item.id} not added: ${before} already asked about this card's rounds${item.supersedes ? `, after ${item.supersedes} or apart from it` : ""}. If its answer settles this, use that. Otherwise use "supersedes": "${before}", so the answer here counts in its place.`);
// T949 (D-T949m): a name that already asked about a card's safety review, used again without saying so, is read as another
// matter: a "Require a fix" or "Stop" on it would count for nothing. A rounds question's own rule, above, links it already
const chain = before ? [] : attempt(() => safetyChain(item.id), []), asked = chain.at(-1), first = chain.findIndex(p => p.id === item.id), own = p => p.id === item.id;
// on a dispute, one still up is answered after this one goes up, and the ledger then names it as what replaced both postings
// of this name. On the rounds every answer is read, by when it was given
const open = first >= 0 && !chain.some(p => /^D-[a-z]+\d+[a-z]?rounds/i.test(p.id)) && chain.slice(first).find(p => p.open && !own(p));
if (open) bad(`${item.id} not added: ${item.id} already asked about a card's safety review, and ${open.id}${open.title ? ` ("${open.title}")` : ""}, which came after it, is still on the board. Wait for its answer, or take it off first: ringmaster withdraw ${open.id} "<why>". If this is about something else, give it a new id.`);
else if (asked && !chain.some(p => p.open && own(p)) && item.supersedes !== asked.id) bad(`${item.id} not added: ${item.id} already asked about a card's safety review, where the latest question is ${asked.id}${asked.title ? ` ("${asked.title}")` : ""}${asked.asked ? `, asked ${asked.asked}` : ""}. If this asks about that again, add "supersedes": "${asked.id}"${asked.id === item.id ? " (its own name is right here)" : ""}, so the answer here counts in its place. If it is about something else, give it a new id.`);
const buttons = roundButtonsRefusal(item);
if (buttons) bad(buttons);
if (!item.supersedes && !String(item.newBecause ?? "").trim()) {
  // the list only when it is the reason (T887): it is what the missing line answers
  console.log(near.length ? "Nearest settled decisions:\n" + near.map(show).join("\n") : `No settled decision near it in ${rel(LEDGER)}.`);
  if (hints.length) console.log("Asked before, answer unknown (hints only, not decisions):\n" + hints.map(show).join("\n"));
  bad(`${item.id} not added: it says neither "supersedes" nor "newBecause". If one of the settled decisions listed answers it, use that answer instead of asking. Otherwise add "supersedes": "D###" or a one-line "newBecause".`);
}
// T202: a settled answer printed above, on the item's feature, that turned the PM's rec down: the item says how it differs.
// Not a merge decide (one with a branch): its "One more round" is the designer asking for that round.
const meets = attempt(() => (item.branch === undefined ? meetsNote(item.id, item.meets, turnedDownNear(near, item.feature)) : ""), "");
if (meets && !String(item.q).includes(meets)) item.q = `${String(item.q).trimEnd()}\n\n${meets}`;
// T239 (finding 9): a repo-relative path that exists becomes its file:// link instead of a refusal
if (item.link !== undefined) item.link = fileLink(item.link, PROJECT);
if (item.link !== undefined && !/^(file:\/\/|https?:\/\/)/.test(String(item.link))) bad(`link should be a file:// path or a localhost URL, not ${item.link}`);
let checked = ""; // the branch's commit every check below is made at, in full: the question goes up for it alone (T936)
let unlisted; // its safety review's points outside the change, as a look's own check says them
if (item.branch !== undefined) {
  const backs = backsOf(readEvents(DATA), item.branch), miscount = [item.title, item.q, item.rec].map(t => backsRefusal(t, backs, [item.id, item.branch].flatMap(c => /T\d+/i.exec(c)?.[0] ?? []))).find(Boolean);
  if (miscount) bad(`${item.id} not added: ${miscount}`);
  const claim = reviewClaim(`${item.title}\n${item.q}\n${item.rec ?? ""}`, backs);
  if (claim) console.log(claim);
  const head = checked = fullHead(item.branch);
  if (fromKept && head !== keptHead) bad(moved(keptHead, head));
  // its look's words count with it (T898); a look that can't be read is refused below
  let look;
  try { look = flags.look && JSON.parse(flags.look); } catch {}
  const posted = { decide: item, look: look || undefined };
  try { checkPostingReview(item.id, item.branch, head, posted); }
  catch (e) {
    const { first, all } = head ? outsideProblems(outsideFindings(item.branch, head), posted) : {};
    unlisted = first && `${item.id} not added: ${first}`;
    if (e.message !== unlisted) bad(e.message);
    // an open dispute is said alone: the points outside the change are left to a second refusal
    if (all && (e.message === unlisted || / security dispute: /.test(e.message))) bad(`${item.id} not added: ${all}`);
  }
  item.head = headOf(PROJECT, head) || head;
}
// T865: a rule's new wording, shown at the end of the question beside the words it has now
let change;
if (item.rule !== undefined) {
  try {
    change = ruleChange(projectPaths(PROJECT), item);
    item.q = `${String(item.q).trimEnd()}\n\n${ruleWords(projectPaths(PROJECT), change)}`;
    item.rule = { ...item.rule, wording: change.wording };
  } catch (e) { bad(`${item.id} not added: ${e.message}`); }
}
const looks = String(`${item.title} ${item.q} ${item.rec ?? ""}`).match(/\bL\d{2,}\b/g);
if (!item.link && looks) console.log(`Warning: ${item.id} names ${[...new Set(looks)].join(", ")} but has no "link": add the look's link so the designer can open it from the item.`);
const q = readJson(QUEUE, null);
if (!q) { console.error(`can't read ${QUEUE}`); process.exit(1); }
if (onQueue(q, item.id)) bad(`${item.id} is already on the queue`);
// T373: a merge decide's branch stacked on one that isn't in main, with no approved merge for it on the queue: its merge would stop
// (T936) while that approval can still come, the question is kept back instead, and goes up by itself on it
const stacked = item.branch !== undefined && item.head ? stackRefusal(item.id, item.branch, { q: merging(q) }) : "";
const waits = stacked && !fromKept ? waitsOn(item.branch, q) : null;
if (stacked && !waits) bad(stacked);
item.asked = new Date().toISOString(); // when it was asked, for the metrics log's time to answer (T179)
const withDecide = { ...q, decide: [...(q.decide ?? []), item] };
if (flags.look) {
  // T293: the look goes through every check `looks add` runs, against the queue with this decide in, before either is
  // written; a refused look leaves both off (D-T289m had to be withdrawn and re-asked as D-T289m2 when its look failed)
  const own = problems.length;
  const prepared = attempt(() => {
    const look = JSON.parse(flags.look);
    if (!look || typeof look !== "object" || Array.isArray(look)) throw new Error("--look is a look's json object");
    const pair = collector();
    if (look.for !== undefined && look.for !== item.id) pair.problems.push(`the look's "for" is ${look.for}, but it goes up with ${item.id}: leave "for" off`);
    if (look.id !== undefined && look.id === item.id) pair.problems.push(`the look's id is ${look.id}, the same as its decide's: give the look its own (L-…)`);
    look.for = item.id;
    if (look.branch === undefined && item.branch !== undefined) look.branch = item.branch;
    // T293 review 1: a merge decide's look shows the branch it merges, nothing else
    if (item.branch !== undefined && look.branch !== item.branch) pair.problems.push(`the look's branch is ${look.branch}, but ${item.id} merges ${item.branch}: a merge decide's look shows its own branch (leave "branch" off the look and it takes the decide's)`);
    const made = pair.attempt(() => prepareLook(look, { capture: flags.capture, relook: flags.relook, sizesDiffer: flags["sizes-differ"]?.trim(), q: withDecide }));
    // what the decide was refused for already (its branch's safety review, its stacked base) isn't said again for its look
    const said = new Set([...problems, unlisted ?? "", ...(waits ? [stackRefusal(item.id, item.branch, { q })] : [])].map(p => p.replaceAll(item.id, "·")));
    const more = pair.problems.filter(p => !said.has(p.replaceAll(look.id, "·")));
    if (more.length) throw new Refused(more);
    return made;
  });
  if (problems.length > own) problems.push(`${item.id} not added either: a decide and its look go up together or not at all. Fix the look and ask again.`);
  refuseAll();
  if (waits) keptBack();
  attempt(() => keepAsked(item));
  refuseAll();
  post(fresh => saveLook(prepared, fresh), prepared.look.id);
} else {
  refuseAll();
  if (item.branch !== undefined) { const w = boardWarning(item); if (w) console.log(w); }
  if (waits) keptBack();
  attempt(() => keepAsked(item));
  refuseAll();
  post(fresh => writeJson(QUEUE, tidyLooks(fresh)));
}
// T865: the rule change is kept only once its question is up, so a refused one leaves nothing behind
try { keepChange(projectPaths(PROJECT), item, change); }
catch (e) { console.error(`${item.id} is on the queue, but its rule change wasn't kept (${e.message}): withdraw it and ask again`); process.exitCode = 1; }
if (after?.id) await follow();
logPm(`Asked the designer ${item.id}: ${item.title}`, "waiting");
console.log(`${item.id} added`);

/** T936: the refusal of a question whose branch took a commit since its words were checked at `from`. */
function moved(from, to) {
  return `${item.id} not added: ${item.branch} moved from ${String(from ?? "").slice(0, 10) || "nothing"} to ${to.slice(0, 10) || "nothing"} since it was checked. Ask again for the commit it has now`;
}

/** Puts the question on the idea of the decide it followed (T1030), started now when that decide starts one; one on an idea by its own words stays there. */
async function follow() {
  const { ideaOf, onIdea } = await import("./board/followed.mjs"), { readState } = await import("./board/state.mjs"), p = projectPaths(PROJECT);
  try {
    const own = readState(p.project, { readOnly: true }).itemIdea?.[item.id], idea = own ?? ideaOf(p, after);
    if (!after.idea) onIdea(p, after.id, idea); // one on an idea already stays there
    onIdea(p, item.id, idea);
    if (idea) console.log(`${item.id} is on the idea ${idea}${!own && !after.idea ? `, started from their answer to ${after.id}` : ""}`);
  } catch (e) { console.error(`${item.id} is on the queue, but not on the idea of ${after.id}: ${e.message}`); process.exitCode = 1; }
}

/** T936: puts the question up with `write`, given the queue as it is now with it on: read and written under the answer lock,
 *  so an answer or another question that came while the checks ran stays. What they read off the queue is asked again there. */
function post(write, lookId) {
  let locked = false;
  const put = () => withAnswerLock(QUEUE, () => {
    locked = true;
    const now = readJson(QUEUE, null);
    if (!now) throw new Error(`can't read ${QUEUE}`);
    const taken = [item.id, lookId].find(id => id && onQueue(now, id));
    if (taken) throw new Error(`${taken} is already on the queue`);
    const blocked = item.branch !== undefined && item.head ? stackRefusal(item.id, item.branch, { q: merging(now) }) : "";
    if (blocked) throw new Error(blocked);
    const head = item.branch !== undefined ? fullHead(item.branch) : checked;
    if (head !== checked) throw new Error(moved(checked, head));
    if (fromKept && !stillKept(JSON.parse(argv[0]), flags, checked)) throw new Error(`${item.id} not added: it isn't what is kept back any more, as it was asked again`);
    write({ ...now, decide: [...(now.decide ?? []), item] });
    // under the same lock, so that one that went up is never still kept, to go up again once it is answered
    try { if (item.branch !== undefined) dropKept(item); }
    catch (e) { console.error(`${item.id} is on the queue, but one kept back wasn't taken off: ${e.message}`); }
  }, 10);
  // exit 3: it isn't refused, only not put up now (kept-asks.mjs keeps it)
  attempt(() => { try { put(); } catch (e) { if (locked) throw e; console.error(`${item.id} not added: ${e.message}`); process.exit(3); } });
  refuseAll();
}

/** T936: keeps the question back as it was given, and ends. */
function keptBack() {
  try { keepBack({ id: item.id, branch: item.branch, head: checked, ...waits, item: JSON.parse(argv[0]), flags }); }
  catch (e) { console.error(`${item.id} not added: it waits for ${waits.base}'s merge and couldn't be kept back (${e.message}). Ask again`); process.exit(1); }
  console.log(`${item.id} kept back, on no board: ${waits.why}. It goes up by itself once that merge is approved; if it isn't, your inbox says so (ringmaster show ${item.id} has it till then)`);
  releaseKept(); // the approval may have come while this ran
  process.exit(0);
}

/** T946 (D-T943rounds3: "Drop fault 5, fix the other two, one more round" gave no round): why a card's numbered rounds
 *  question can't go up with its options, naming the button each wrong one stands for (all of them when its words hold
 *  none), or "". Any of the buttons may be left out, but not all: the board would offer Yes and No. */
function roundButtonsRefusal(d) {
  if (!/^D-[a-z]+\d+[a-z]?rounds\d+[a-z]?$/i.test(String(d.id ?? ""))) return "";
  const quoted = list => list.map(b => `"${b}"`).join(" or "), has = (o, b) => new RegExp(`\\b${b}\\b`, "i").test(String(o));
  // the board draws no buttons from a bare string
  if (d.options !== undefined && !Array.isArray(d.options)) return `${d.id} not added: its options are a list, drawn from ${quoted(ROUND_BUTTONS)}, not ${JSON.stringify(d.options)}`;
  const options = d.options ?? [];
  const wrong = options.filter(o => !ROUND_BUTTONS.includes(o)).map(o => {
    const meant = ROUND_BUTTONS.filter(b => has(o, b));
    return `${JSON.stringify(o)} should be ${quoted(meant.length ? meant : ROUND_BUTTONS)}`;
  });
  if (options.length && !wrong.length) return "";
  return `${d.id} not added: a safety rounds question offers only the safety review's own buttons, word for word, or their answer isn't read. ${wrong.length ? wrong.join("; ") : `It has no options: use ${quoted(ROUND_BUTTONS)}`}. Say what the round covers or leaves out in the question's text (q)`;
}

/** T293: a merge decide whose branch touches what the board renders (board/, not its capture scripts) and has no look:
 *  the warning that its merge will want one, naming the one-step form; "" when the branch touches nothing rendered. */
function boardWarning(d) {
  const rendered = (commitsSince(PROJECT, "main", d.branch) ?? []).flatMap(c => c.rendered);
  if (!rendered.length) return "";
  const files = [...new Set(rendered)];
  return `Warning: ${d.branch} changes what the board shows (${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}) and ${d.id} has no look: its merge will want one. Put both up in one step next time: ringmaster ask '<decide json>' --look '<look json>' --capture <after.png> (the look takes this decide as its "for" and its branch).`;
}

/**
 * T239 (PM review v0.16.0, finding 6: D-T235m said "two reviews passed", but the first sent the card back): what a merge
 * decide's words claim about its reviews, against the send-backs logged for its branch. The log has a send-back's
 * verdict, not a pass's, so the rounds it knows are the send-backs then the pass this decide asks to merge on. "" when
 * the words claim nothing; a warning when they claim more passes than that; else the logged rounds, to copy.
 */
function reviewClaim(text, backs) {
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, both: 2 };
  const m = /\b(?:(\d+|one|two|three|four|five|both|all)\s+)?(?:\w+\s+)?(reviews?)\s+(?:have\s+|all\s+|both\s+)?pass(?:ed|es)?\b/i.exec(text);
  if (!m) return "";
  const said = m[0].trim();
  const n = m[1] ? (Number(m[1]) || words[m[1].toLowerCase()] || Infinity) : m[2].toLowerCase() === "reviews" ? 2 : 1;
  const rounds = [...backs.map(() => "back"), "pass"];
  const logged = `${rounds.length} review${rounds.length > 1 ? "s" : ""}: ${rounds.join(", ")}`;
  if (backs.length && n > 1) return `Warning: it says "${said}", but ${backs.length} send-back${backs.length > 1 ? "s are" : " is"} logged for this branch (${backs.map(b => b.at?.slice(0, 16).replace("T", " ")).join(", ")}): the logged rounds are "${logged}". Say that instead (ringmaster withdraw, then ask again).`;
  return `Logged for this branch: "${logged}" (send-backs from the metrics log, then this pass). It says "${said}": copy the logged rounds if they differ.`;
}

/**
 * T925 (D-T916m took three tries): what a merge question ({ decide, look }) lacks about its safety review's `points` outside
 * the change. `first` is the review's own refusal, which leaves the option's wording until every location is named; `all` is
 * both at once.
 */
function outsideProblems(points, { decide, look }) {
  const first = outsideRefusal(points, { decide, look });
  if (!first) return { first, all: "" };
  const named = { ...decide, q: `${decide.q ?? ""}\n${points.flatMap(p => p.at).join("\n")}` };
  const wording = outsideRefusal(points, { decide: named, look }), inBoth = " (those words in options and in rec)";
  if (wording === first) return { first, all: first + inBoth };
  return { first, all: `${first} (copy each location exactly as it is written here)${wording ? `. Also, ${wording}${inBoth}` : ""}` };
}

/**
 * T245 (finding 1): the first "$" figure in `text` that sits next to "at most", "limit", "cap" or "stopped" (within the same
 * clause, either side), when the text gives no expected figure ("about $N", "expected $N", "estimated $N", "~$N", and
 * after the figure "$N expected", "$N (estimated)"); else "".
 */
function moneyLimitAlone(text) {
  if (/\b(?:about|around|roughly|expected(?:\s+(?:cost|spend))?(?:\s+(?:is|of))?|estimated?(?:\s+(?:at|cost))?)\s*:?\s*~?\$\s?\d|~\s?\$\s?\d/i.test(text)) return "";
  if (/\$\s?\d[\d,]*(?:\.\d+)?\s*\(?\s*(?:expected|estimated|est\.)/i.test(text)) return "";
  const LIMIT = "(?:at\\s+most|limit(?:ed|s)?|cap(?:ped|s)?|stop(?:ped|s)?)";
  const FIG = "\\$\\s?\\d[\\d,]*(?:\\.\\d+)?";
  const near = new RegExp(`\\b${LIMIT}\\b[^.;\\n$]{0,30}?${FIG}|${FIG}[^.;\\n$]{0,30}?\\b${LIMIT}\\b`, "i");
  const m = near.exec(text);
  return m ? m[0].trim() : "";
}

/**
 * T764: why a decide that reads as a merge can't go up, or "". It reads as a merge when its title or any option starts
 * with "Merge". It needs "branch" (and "kind"), or a non-empty "noBranch": "<why>" when no branch is meant (a stacked
 * branch's plan decide like D-T537plan, a hand merge like D-T763hand), and then no "kind" (answer.mjs would log its
 * answer as a merge). A review send-back (sendBack) is read without review-gate's own MERGE_AS_IS option.
 */
function mergeAskRefusal(d) {
  const has = (k) => d[k] !== undefined;
  if (has("noBranch") && (typeof d.noBranch !== "string" || !d.noBranch.trim())) return `${d.id} not added: "noBranch" says why this merge question has no branch, in words, not ${JSON.stringify(d.noBranch)}`;
  if (has("noBranch") && has("branch")) return `${d.id} not added: it has both "branch" and "noBranch". Keep "branch" if its Merge press merges that branch; else drop it and keep "noBranch"`;
  if (has("noBranch") && has("kind")) return `${d.id} not added: it has "kind" beside "noBranch", so its answer would be logged as a merge. Drop "kind", or give it its "branch" instead of "noBranch"`;
  if (has("branch") || has("noBranch")) return "";
  const starts = (x) => /^\s*merge\b/i.test(String(x ?? ""));
  const opts = (Array.isArray(d.options) ? d.options : [d.options]).filter(o => typeof o === "string" && !(d.sendBack && o === MERGE_AS_IS));
  const where = starts(d.title) ? "its title starts" : opts.some(starts) ? "an option starts" : "";
  if (!where) return "";
  return `${d.id} not added: it reads as a merge (${where} with "Merge") but has no "branch", so the designer's Merge press couldn't merge anything. Add "branch": "<branch>" and "kind": "fix", "feature" or "breaking". If no branch is meant (a stacked branch's plan, a hand merge outside ringmaster merge), add "noBranch": "<why>" instead`;
}
