#!/usr/bin/env node
// What a brief must say beyond the template's lines (T371), for `ringmaster team` (refuses) and `ringmaster new-task`
// (warns):
//   - a brief whose Touches names a check file (a check that can refuse work: the guards, the merge, heavy, the push
//     check; the project config's `checkFiles` replaces the list) asks in its `Done =` for the dry run on every project
//     the board knows, with a table per project (D-dryall), or says why it needs none on a line of its own:
//     "Dry run: not needed: <why>" (a check file changed without a new refusal; the why can't be empty). Three of
//     v0.28.0's five send-backs were briefs without it.
//   - a project with no typecheck (no `typecheck` script in package.json, no tsconfig) says so in the brief
//     ("Typecheck: none in this repo"), so neither the member nor the reviewer looks for one.
// An S brief skips those (team skips the template checks for S cards), and gets one of its own (T372):
//   - its `Done =` can't ask for a whole test suite: the S tier runs only the touched tests on the PC, and the whole
//     suite runs in the landing queue, before main (T517). In v0.28.0 T355-small.md asked for "the whole suite once on the PC"; the tool
//     guard refused it and the member stalled.
//
// And one warning, never a refusal (T437, D-T262fixes fix 1):
//   - a brief with a `Judged: by ear` or `Judged: by eye` line is judged by the designer, so its Done = is "the page is
//     published, the PM opened it, and every option plays (or shows)". A tolerance in that Done = ("within 50 ms", "3 dB",
//     "2px") that isn't in the designer's own words (a quote in Target:, or a `Designer:` line) is a bar nobody asked
//     for: in another project's T251 one cost two review rounds and 36 minutes, and no change reached the designer's ears.
//
// And two warnings from `ringmaster new-task` only (T770), never refusals and not for an S card:
//   - more than 5 numbered steps: split the card.
//   - a port or removal whose brief doesn't say to run the touched tests after each step: another project's T652 tested
//     only at the end and lost about 2 hours.
//
//   node core/brief-checks.mjs dryall <brief file>   prints the refusal and exits 1 when the brief lacks the dry run
//   node core/brief-checks.mjs small <brief file>    prints the refusal and exits 1 when an S brief asks for a suite
//   node core/brief-checks.mjs judged <brief file>   prints the warning and exits 1 when a judged brief sets a number
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { CONFIG, PROJECT } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";
import { GUARD_PATHS, matches, parseTouches } from "./tiers.mjs";

/** The files of checks that can refuse work: the guard files, heavy, and the push check (core/pre-push.mjs with its
 *  core/private-check.mjs). The project config's `checkFiles` replaces the list. */
export const CHECK_FILES = [...GUARD_PATHS, "core/heavy.mjs", "core/pre-push.mjs", "core/private-check.mjs"];
export const checkFiles = (config = CONFIG) => (Array.isArray(config?.checkFiles) ? config.checkFiles : CHECK_FILES);

/** The line a brief adds under `Done =` to ask for the dry run (it passes `asksDryRun`). */
export const DRYALL_LINE = "- This check can refuse work, so D-dryall applies: dry-run it on every project the board knows and report a table per project: briefs or commits checked, would refuse, false refusals.";

/** The Touches entries that name a check file: a file, or a glob or folder inside one of the check paths, or a glob that
 *  covers a check file (`core/*.mjs`). A bare parent folder (`core/`) doesn't count. Every Touches in the
 *  brief counts here, one in a sentence too (T897): a second one can't hide a check file, and reading more only asks for
 *  the dry run. */
export function checkTouches(text, files = checkFiles()) {
  return parseTouches(text, { every: true }).filter(t => files.some(c => matches(c, t.split("*")[0]) || matches(c, t) || (t.includes("*") && matches(t, c))));
}

/** A brief's `Done =` section: its line and what follows, up to the next field (Steps, Stop if:, Settled:, …). */
export function doneSection(text) {
  const lines = String(text ?? "").split("\n");
  const i = lines.findIndex(l => /^(\*\*)?Done =/.test(l));
  if (i < 0) return "";
  const out = [lines[i]];
  for (const l of lines.slice(i + 1)) {
    if (/^#|^(\*\*)?(Target|Touches|Not this|Steps|Stop if|Settled|Report|Codex|Typecheck|Dry run|Judged|Designer|Watch)\b[^\n]{0,3}(:|=)/.test(l)) break;
    out.push(l);
  }
  return out.join("\n");
}

/** Whether a `Done =` asks for the dry run on every project, reported per project (D-dryall). */
export function asksDryRun(done) {
  const d = String(done).replace(/\s+/g, " ");
  const dry = /D-dryall|dry[- ]?run/i.test(d);
  const every = /\b(every|each|all)\b(?: [\w'-]+){0,4} projects?\b/i.test(d) || /per[- ]project/i.test(d);
  const table = /\btables?\b|per[- ]project|per project|each hit/i.test(d);
  return dry && every && table;
}

/** The line a brief adds instead when its change to a check file adds no refusal; the why can't be empty. */
export const NOT_NEEDED_LINE = "Dry run: not needed: <why: the change to the check file adds no refusal, e.g. it only renames>";

/** The brief's "Dry run: not needed: <why>" line, above its Settled:: { why } ("" for a bare one), or null. */
export function notNeeded(text) {
  const top = String(text ?? "").split(/^(?:\*\*)?Settled:/m)[0];
  const m = /^(?:\*\*)?Dry run:(?:\*\*)?[ \t]*not needed\b[ \t:.,;—–-]*(.*)$/im.exec(top);
  // the placeholder copied as is ("<why: …>") is no why
  const why = m ? m[1].replace(/[*`]/g, "").trim() : "";
  return m ? { why: /^<[^>]*>$/.test(why) ? "" : why } : null;
}

/** Why a brief can't start (D-dryall): it names check files, its Done = doesn't ask for the dry run, and it has no
 *  "Dry run: not needed: <why>" line with a why. null if fine. */
export function dryallProblem(text, files = checkFiles()) {
  const hits = checkTouches(text, files);
  if (!hits.length || asksDryRun(doneSection(text))) return null;
  const skip = notNeeded(text);
  if (skip?.why) return null;
  const lead = skip
    ? `its "Dry run: not needed" line gives no why, and its Touches names a check that can refuse work (${hits.join(", ")})`
    : `its Touches names a check that can refuse work (${hits.join(", ")}) and its Done = doesn't ask for the dry run on every project the board knows, with a table per project (D-dryall)`;
  return `${lead}. Add this line under Done =:\n${DRYALL_LINE}\nor, when the change adds no refusal, this line with its why:\n${NOT_NEEDED_LINE}`;
}

/** Whether the project has a typecheck: a `typecheck` script in package.json, or a tsconfig. Read from main (the
 *  checkout may be on another branch), else from disk. */
export function hasTypecheck(root = PROJECT) {
  const show = (f) => {
    try { return execFileSync("git", ["-C", root, "show", `main:${f}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
    catch { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch { return null; } }
  };
  let pkg = null;
  try { pkg = JSON.parse(show("package.json") ?? "null"); } catch {}
  if (pkg?.scripts?.typecheck) return true;
  if (show("tsconfig.json") !== null) return true;
  return false;
}

export const NO_TYPECHECK = "Typecheck: none in this repo (no typecheck script in package.json, no tsconfig): don't look for one.";

/** An S brief's `Done =`: from its marker to the next field (Touches:, Stop if:, …), on the same line or a later one: a
 *  paragraph brief keeps its fields on one line. "" when it has none. */
export function smallDone(text) {
  const t = String(text ?? "");
  const m = /(^|\s)(\*\*)?Done =/m.exec(t);
  if (!m) return "";
  const rest = t.slice(m.index + m[1].length);
  const end = /(?:^|\s)(?:\*\*)?(?:Target|Touches|Not this|Steps|Stop if|Settled|Report|Codex|Typecheck|Dry run|Watch)(?:\*\*)?\s?:|^#/m.exec(rest.slice(1));
  return (end ? rest.slice(0, end.index + 1) : rest).trim();
}

/** The words in an S brief's `Done =` that ask for a whole test run: "the whole suite", "the full test suite", "all
 *  the tests", "a full test run", "the entire suite", "a green PC suite", or a test command with no file ("pnpm
 *  test", "pnpm test:all"), each as written. [] when none. "--kind suite" alone (how touched tests are booked on the
 *  PC), "the touched tests", another test script ("pnpm test:doorbell") and the typecheck (S runs it in the laptop's
 *  slot) don't count. */
export function suiteAsks(done) {
  const d = String(done ?? "").replace(/\s+/g, " ");
  const res = [
    /\b(?:whole|full|entire|complete)(?: [\w-]+)?(?: test)? suites?\b/gi,
    /\b(?:whole|full|entire|complete) test(?:s| run)\b/gi,
    /\ball (?:the |of the )?tests\b/gi,
    /\b(?:whole|full|entire|complete) run of the tests\b/gi,
    // "a green PC suite", "the PC suite green", not "the test passes in the PC suite" (the test's own run there)
    /(?<!\bin )\b(?:a|the) (?:green )?(?:PC|CI) suite\b/gi,
  ];
  // "all the tests in test/x.test.ts" names its files
  const named = (m) => /^ (?:in|of|under|from) [\w./*-]*[/.]/.test(d.slice(m.index + m[0].length));
  const words = res.flatMap(re => [...d.matchAll(re)].filter(m => !named(m) && !negated(d, m.index)).map(m => m[0]));
  return [...new Set([...words, ...bareTestRuns(d)])];
}

/** Whether an ask at `i` is ruled out by the words just before it, the house wording: "no whole suite", "not the
 *  hour-long whole suite", "without the full test suite", "never pnpm test". A "but" between resets it ("no X but the
 *  whole suite"), and so does a skip word, a double negative ("never skip the whole suite"). "skip" alone negates
 *  nothing: "don't skip pnpm test" is an ask. */
function negated(d, i) {
  const m = /\b(?:no|not|without|never)((?: [\w'-]+){0,3}) ?$/i.exec(d.slice(Math.max(0, i - 60), i));
  return !!m && !/\b(?:but|skip(?:s|ping)?|miss(?:es|ing)?|omit(?:s|ting)?|drop(?:s|ping)?|leave out)\b/i.test(m[1]);
}

/** A test command with no file after it ("pnpm test", "pnpm exec vitest run --maxWorkers=2", "npx jest"), booked
 *  through heavy or not: it runs the whole suite. A bare "vitest" or "jest" doesn't count (see below). Its arguments
 *  run to the next ")", ",", ";" or quote; one holding a path ("test/x.test.ts", "board/"), a test name filter (-t) or
 *  "that file" names its files. */
function bareTestRuns(d) {
  const out = [];
  const re = /\b(?:(?:pnpm|npm|yarn|bun)(?: run)? test(?::all)?(?![:\w-])|(?:(?:pnpm|npm|yarn|bun) (?:exec |dlx )?|npx )?(?:vitest|jest)\b(?: run\b)?)/gi;
  for (const m of d.matchAll(re)) {
    // a bare "jest" or "vitest" (no runner before it, no "run" after) is prose ("a jest test") or a hand repeat of
    // the touched file ("jest --maxWorkers=2 that file", "vitest --repeat"): too loose to refuse on
    if (/^(?:vitest|jest)$/i.test(m[0]) || negated(d, m.index)) continue;
    const args = d.slice(m.index + m[0].length).split(/[),;'"`]/)[0];
    if (/(?:^|\s)(?:[\w.-]*\/|[\w-]+\.(?:test|spec)\b|-t\b|--testNamePattern\b)|\b(?:that|the|this|its|touched) (?:test )?files?\b/.test(args)) continue;
    out.push(m[0].trim());
  }
  return out;
}

/** Why an S card's brief can't start (T372): its `Done =` asks for a whole test suite, which the S tier never runs.
 *  null if fine. */
export function smallProblem(text) {
  const asks = suiteAsks(smallDone(text));
  if (!asks.length) return null;
  return `it's a small fix (tier S) and its Done = asks for ${asks.map(a => `"${a}"`).join(", ")}: the S tier runs the touched tests on the PC only (the whole suite runs in the landing queue, before main). Take that out of Done =, or take the card as a full brief.`;
}

/** How the designer judges the work: "ear" or "eye" from the brief's `Judged: by ear|eye` above its Settled:, at a
 *  line's start or mid-line (an S paragraph brief keeps its fields on one line, like smallDone reads them), or null. A placeholder ("Judged: <…>") or another word isn't one. */
export function judgedBy(text) {
  const top = String(text ?? "").split(/^(?:\*\*)?Settled:/m)[0];
  const m = /(?:^|\s)(?:\*\*)?Judged:(?:\*\*)?[ \t]*(?:by[ \t]+)?(ear|eye)\b/im.exec(top);
  return m ? m[1].toLowerCase() : null;
}

/** The units a tolerance is given in: time, loudness, pitch, size, rate, share. */
const TOLERANCE = /(?:±|\+\/-|\+-)?\s?\d+(?:\.\d+)?\s?(?:ms|milliseconds?|dB|LUFS|Hz|kHz|cents?|px|pixels?|fps|%|percent)(?![\w])/gi;

/** The tolerances in a piece of text, as written ("50 ms", "±3dB"). */
export function tolerances(text) {
  return [...String(text ?? "").replace(/\s+/g, " ").matchAll(TOLERANCE)].map(m => m[0].trim());
}

/** The designer's own words in a brief: the quotes in its Target: paragraph (the card text it quotes) and its
 *  `Designer:` lines. */
export function designerWords(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  const t = lines.findIndex(l => /^(\*\*)?Target:/.test(l));
  if (t >= 0) {
    const para = [];
    for (const l of lines.slice(t)) { if (para.length && !l.trim()) break; para.push(l); }
    const p = para.join(" ");
    for (const m of p.matchAll(/"([^"]+)"|“([^”]+)”|‘([^’]+)’|«([^»]+)»/g)) out.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  }
  for (const l of lines) { const m = /^(?:\*\*)?Designer:(?:\*\*)?\s*(.*)$/i.exec(l); if (m) out.push(m[1]); }
  return out;
}

// "50 ms", "50ms" and "50 milliseconds" are one number; so are "±3 dB" and "3dB"
const unitOf = (u) => ({ millisecond: "ms", milliseconds: "ms", pixel: "px", pixels: "px", percent: "%", cent: "cents" })[u] ?? u;
const norm = (tol) => { const m = /(\d+(?:\.\d+)?)\s?([a-z%]+)/i.exec(tol); return m ? `${Number(m[1])}${unitOf(m[2].toLowerCase())}` : tol; };

/** The warning for a judged brief (T437) whose Done = sets a tolerance the designer never gave, naming each number.
 *  null if the brief isn't judged, or its numbers are all the designer's. A warning only: never a refusal. */
export function judgedProblem(text) {
  const by = judgedBy(text);
  if (!by) return null;
  const done = doneSection(text) || smallDone(text);
  const theirs = new Set(designerWords(text).flatMap(w => tolerances(w).map(norm)));
  // one number written two ways ("50 ms", "50ms") is named once, as first written
  const seen = new Set();
  const extra = tolerances(done).filter(n => { const k = norm(n); if (theirs.has(k) || seen.has(k)) return false; seen.add(k); return true; });
  if (!extra.length) return null;
  const what = by === "ear" ? "every option plays" : "every option shows";
  return `it's judged by ${by} (its Judged: line) and its Done = sets ${extra.map(n => `"${n}"`).join(", ")}, a number the designer never gave (no quote in Target: or Designer: line has it). The designer is the instrument: Done = "the page is published, the PM opened it, and ${what}", or quote the designer's words that give the number.`;
}

/** The most steps a brief has before new-task suggests a split (T770). */
export const MAX_STEPS = 5;

/** The line a port or removal brief has with its Steps (T770); the template and playbook/pm/team.md quote it. */
export const STEP_TEST_LINE = "After each step, run the touched tests and note the red count (failing files) beside the step before's.";

const aboveSettled = (text) => String(text ?? "").split(/^(?:\*\*)?Settled:/m)[0];
const STEPS_HEAD = /^(?:#+ *)?\**Steps\**(?:\s*[:(,\d—–-]|\s*$)/;

/** A brief's section, from the line `head` matches to the next heading (a ### inside it is a part of it) or field. Only the brief's own fields end it: a
 *  line like "After each step: …" doesn't. "" when it has none. */
function section(text, head) {
  const lines = aboveSettled(text).split("\n");
  const i = lines.findIndex(l => head.test(l));
  if (i < 0) return "";
  const n = lines.slice(i + 1).findIndex(l => /^##?\s/.test(l) || STEPS_HEAD.test(l)
    || /^(?:\*\*)?(?:Target|Base|Build|Captures|Touches|Not this|Not|Not in scope|Where|Done|Stop if|Report|Codex|Typecheck|Dry run|Judged|Designer|Watch|Concepts)\b[^\n]{0,3}[:=]/.test(l));
  return lines.slice(i, n < 0 ? undefined : i + 1 + n).join("\n");
}

/** How many steps a brief has: the numbered lines of its Steps section (an indented one is a sub-step), or the "1. …;
 *  2. …" run on the Steps line itself. "3–N." and "N+1." count as one step each. */
export function stepsIn(text) {
  const [head = "", ...rest] = section(text, STEPS_HEAD).split("\n");
  let inline = 0;
  for (let at = 0, m; (m = new RegExp(`\\s${inline + 1}[.)]\\s`).exec(head.slice(at))); at += m.index + m[0].length - 1) inline++;
  return inline + rest.filter(l => /^\**(?:\d+|N)(?:[–-](?:\d+|N)|\+\d+)?[.)]\**\s/.test(l)).length;
}

/** The warning for a brief with more than MAX_STEPS steps (T770), naming the count. null if fine. */
export function stepsProblem(text) {
  const n = stepsIn(text);
  return n > MAX_STEPS ? `it has ${n} steps, more than ${MAX_STEPS}: consider a split into two cards.` : null;
}

/** Whether a brief's job is a port, move, removal, deletion or replacement: its title or a
 *  Target sentence, bullet or quote opens with the verb ("Remove the old …"), its title names the job ("Old board:
 *  removal"), or its Target says what is ported or removed ("the tests are ported to …"). The words alone don't count:
 *  "every move of main" and "cards move along their lanes" are ordinary briefs. */
export function isPort(text) {
  const title = /^# .*$/m.exec(aboveSettled(text))?.[0] ?? "";
  if (/(?:^# (?:[\w-]+:\s*)?|:\s+|\b(?:and|then)\s+)(?:port|move|remove|delete|replace)s?\s+\w|\b(?:porting|removing|removal|deleting|deletion|replacing|replacement)\b/i.test(title)) return true;
  const target = section(text, /^(?:\*\*)?Target:/).replace(/^\**Target:\**\s*/, "");
  return /(?:^\s*(?:[-*]\s+|\d+[.)]\s+)?|[.!?]["”)]?\s+|["“])(?:please )?(?:port|move|remove|delete|replace)s?\s+\w/im.test(target)
    || /(?<!\b(?:nothing|none|no \w+) )\b(?:is|are|be) (?:ported|removed|deleted|replaced)\b/i.test(target);
}

/** Whether a brief says to run tests after each step: one sentence with both, outside a <placeholder>. "Typecheck after
 *  each step" and "commit after each step; tests at the end" don't. */
export function testsEachStep(text) {
  return aboveSettled(text).replace(/<[^<>]*>/g, "").split(/\n|;|[.!?]\s/).some(s => /\btest(?:s|ed)?\b/i.test(s)
    && /\b(?:each|every|per)[ -]step\b|\b(?:after|at the end of) (?:each|every)\b|\beach (?:ends )?with\b/i.test(s));
}

/** The warning for a port or removal brief with no per-step test line (T770), naming the line to add. null if fine. */
export function portProblem(text) {
  if (!isPort(text) || testsEachStep(text)) return null;
  return `it's a port or removal and doesn't say to test after each step. Add this line with its Steps:\n${STEP_TEST_LINE}\nand under Stop if: "the red count jumps after a step".`;
}

if (isMain(import.meta.url)) {
  const [cmd, file] = process.argv.slice(2);
  const check = { dryall: dryallProblem, small: smallProblem, judged: judgedProblem }[cmd];
  if (!check || !file) { console.error("usage: node core/brief-checks.mjs dryall|small|judged <brief file>"); process.exit(2); }
  const why = check(fs.readFileSync(file === "-" ? 0 : file, "utf8"));
  if (why) { console.log(why); process.exit(1); }
}
