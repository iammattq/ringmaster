#!/usr/bin/env node
// A done line on the board (team-status.json `done`, newest first: core/board/completed.mjs places lines under the release
// line above them), in plain words, naming the code in its final parenthetical ("… (T70, D358)"), and `updated` stamped.
// A line starting with an open card's number has to name it there too (T995): "T861: … (T900)" is refused.
// The same line as the newest is added once. The taken cards its final parenthetical names are marked finished
// (taken.json `finished: {by: "done", at}`, T114): that, not the line, is what takes a card off the started list.
//
//   ringmaster done --fix|--feature|--breaking '<text>' [--area harness|board|project] [--fixes <code>|old]
//                                            the kind is required (T163, D-T163kind): the release planner reads it from the
//                                            line's prefix (release.mjs kindOf), so --fix writes "Fix: <text>", --breaking
//                                            "Breaking: <text>", --feature the text as given. A text already starting "Fix:"
//                                            or "Breaking:" isn't prefixed twice; a flag that contradicts it is refused.
//                                            A fix needs --area (T180, M3 of the metrics plan): harness, board or project (T652), and may
//                                            name what it repairs with --fixes (a card's code, or old). Both go to the
//                                            metrics log as a `repair` event (core/metrics-events.mjs), not on the line;
//                                            a feature or breaking line takes neither.
//   ringmaster done --edit <code> [--fix|--feature|--breaking] ['<words>']   rewords the one done line whose final parenthetical names <code> (T154): the
//                                            words replace the text before it, the parenthetical stays (T156). None or
//                                            several such lines refuse, naming them. Its card number (board-ids.json) moves
//                                            with it, and a "Cut <v>" item already posted gets the new words in its notes
//                                            and tag message, so the release notes read the reworded line. A kind flag
//                                            changes the line's kind (its prefix); with no flag the line keeps its kind
//                                            (or takes the new words' prefix), and with a flag the words may be left out.
//                                            A line made a fix by --edit needs --area too, and logs its repair then.
//
//   ringmaster done --drop [<n>|'<text>']    removes one done line (T428): with no argument it lists them numbered (1 =
//                                            newest); a number drops that line, a text the one line equal to it, else
//                                            the one line containing it (none or several refuse, naming them). Its card
//                                            number (board-ids.json) goes with it. For a line written by mistake.
//
// The PM's command (T428, D-donefix 4): from a member's session (RINGMASTER_SLOT or RINGMASTER_AGY_NAME set) or a team
// worktree it refuses, pointing to report.sh done, unless RINGMASTER_PM=1 says it is the PM's. Two members told to
// run it on 2026-12-04 wrote stray Done lines; the tool guard refuses it in a member's Bash too (memberDone).
//
// --help (or -h) anywhere prints the usage and runs nothing, for anyone (T428 round 1); a line starting with "-" is refused, as a mistyped flag (T129).
import path from "node:path";
import { DATA, PROJECT, QUEUE, TAKEN, TEAM, needProject, projectPaths, tidyLooks } from "./paths.mjs";
import { QueueBusy, isMain, readJson, withQueueLock, writeJson } from "./queue-lib.mjs";
import { dropMergedNotes } from "./card-note.mjs";
import { cardCode, finalCodes, leadingCodes, markFinished } from "./board/progress.mjs";
import { readBoardFile, writeBoardFile } from "./status.mjs";
import { kindOf } from "./release.mjs";
import { inferAreaOf } from "./fix-area.mjs";
import { finishedCodes, runningCards } from "./tiers.mjs";
import { append, areaWrong, hasRepair, repairEvent, takeArea } from "./metrics-events.mjs";

/** A done line's kinds (T163): what the release planner bumps by. */
export const KINDS = ["fix", "feature", "breaking"];
export const KIND_FLAGS = KINDS.map(k => `--${k}`);
const PREFIX = { fix: "Fix: ", breaking: "Breaking: ", feature: "" };
const PREFIXED = /^\s*(Fix|Breaking):\s*/i;

/** The kind flag in `args` (T163): { kind, rest } with the flag taken out; throws when there are several. */
export function takeKind(args) {
  const found = args.filter(a => KIND_FLAGS.includes(a));
  if (found.length > 1) throw new Error(`one kind only, not ${found.join(" and ")}`);
  return { kind: found[0]?.slice(2), rest: args.filter(a => !KIND_FLAGS.includes(a)) };
}

/**
 * `text` written as a `kind` line (T163): "Fix: …", "Breaking: …" or the text itself for a feature. A text already
 * prefixed keeps its prefix (once); a `kind` contradicting it throws. With no `kind`, the text keeps its own (or none).
 */
export function withKind(text, kind) {
  const t = String(text ?? "");
  const has = PREFIXED.test(t) ? kindOf(t) : null;
  if (kind && !KINDS.includes(kind)) throw new Error(`the kind is fix, feature or breaking, not ${JSON.stringify(kind)}`);
  if (has && kind && has !== kind) throw new Error(`"${t}" starts "${PREFIXED.exec(t)[1]}:", which says ${has}, but the kind given is ${kind}`);
  const k = kind ?? has ?? "feature";
  return PREFIX[k] + t.replace(PREFIXED, "");
}

/** Why a member may not run `ringmaster done` here (T428), or "" when it may: the PM's session (RINGMASTER_PM=1) always
 *  may; a member's session (its slot or agy name in the environment) or a shell in a team worktree may not. */
export function memberRefusal(env = process.env, cwd = process.cwd(), team = TEAM) {
  if (env.RINGMASTER_PM === "1") return "";
  const c = path.resolve(cwd), t = team ? path.resolve(team) : "";
  const who = env.RINGMASTER_SLOT || env.RINGMASTER_AGY_NAME || env.RINGMASTER_CODEX_NAME || (t && c.startsWith(t + "/") ? c.slice(t.length + 1).split("/")[0] : "");
  if (!who) return "";
  const report = `${env.RINGMASTER_HARNESS || "~/.local/share/ringmaster"}/current/core/report.sh`;
  return `ringmaster done is the PM's: it writes a line on the board's Done list. ${who} is a member: report your work with ${report} done "<what landed>", then send the PM the one line it prints. Nothing written.`;
}

/**
 * Drops one done line (T428): `which` a 1-based number (1 = the newest), the line's exact text, or a text only one line
 * contains. Returns the line dropped, or throws naming why (none, several). Pure on `board` and `ids` (board-ids.json's
 * `done`, by text): the line's card number goes with it.
 */
export function dropDone(board, which, ids = {}) {
  const done = Array.isArray(board.done) ? board.done : [];
  const w = String(which ?? "").trim();
  if (!w) throw new Error("name the line: its number (ringmaster done --drop lists them) or its text");
  let i = -1;
  if (/^\d+$/.test(w)) { i = Number(w) - 1; if (i < 0 || i >= done.length) throw new Error(`there is no done line ${w} (${done.length} lines)`); }
  else {
    const exact = done.map((t, k) => (textOf(t) === w ? k : -1)).filter(k => k >= 0);
    const part = exact.length ? exact : done.map((t, k) => (textOf(t).includes(w) ? k : -1)).filter(k => k >= 0);
    if (!part.length) throw new Error(`no done line reads or contains "${w}"`);
    if (part.length > 1) throw new Error(`${part.length} done lines contain "${w}": ${part.map(k => `${k + 1}. "${textOf(done[k])}"`).join("; ")}: name its number`);
    i = part[0];
  }
  const text = textOf(done[i]);
  done.splice(i, 1);
  if (ids[text] !== undefined) delete ids[text];
  return text;
}

/** Adds `text` to the board's done lines (once); returns false when it was already the newest. */
export function addDone(board, text) {
  board.done = Array.isArray(board.done) ? board.done : [];
  if (board.done[0] === text) return false;
  board.done.unshift(text);
  return true;
}

/** Marks the taken cards `codes` names finished, by `by` ("merge", "done"), in taken.json; returns the codes marked. The
 *  work is on main by now, so a queue busy past 30 seconds (T896) stops nothing: it says which weren't marked and what
 *  puts that right, and returns none. A merge counts them finished by itself (tiers.mjs finishedCodes; the sweep skips
 *  them), so their held notes are left to clear, and the merge takes no stats snapshot of them. */
export function finishTaken(codes, by) {
  let marked = [];
  try {
    marked = withQueueLock(path.dirname(TAKEN), () => {
      const taken = readJson(TAKEN, []);
      if (!Array.isArray(taken)) return [];
      const m = markFinished(taken, codes, by);
      if (m.length) writeJson(TAKEN, taken);
      return m;
    }, 30);
  } catch (e) {
    if (!(e instanceof QueueBusy)) throw e;
    console.error(`The queue is busy: ${codes.join(", ")} not marked finished in taken.json. ${by === "merge" ? 'Main\'s merge counts as finished all the same; ringmaster next close <id> "merged" clears the notes held for each' : "Run ringmaster next sweep to mark them"}`);
  }
  for (const id of marked) {
    try { dropMergedNotes(projectPaths(PROJECT), id, by === "merge" ? "merged" : "finished"); }
    catch (error) { console.error(`Could not clear held notes for ${id}: ${error.message}`); }
  }
  return marked;
}

/** The open cards `line` starts with but doesn't name in its final parenthetical (T995): only the parenthetical finishes a
 *  card, so such a line would leave them In review. "T861: …", "T861 …", after a kind's prefix too. Open: taken, not
 *  finished or closed, and not named by a merge on main (`finished`: tiers.mjs finishedCodes; the cards from before T114
 *  have no other mark). */
export function unnamedCards(line, taken, finished = finishedCodes) {
  const named = finalCodes(line);
  const missing = leadingCodes(line.replace(PREFIXED, "")).filter(c => !named.includes(c));
  if (!missing.length || !Array.isArray(taken)) return [];
  const over = finished(taken);
  const open = new Set(runningCards(taken, over).map(cardCode));
  return missing.filter(c => open.has(c) && !over.has(c));
}

const textOf = (t) => (typeof t === "string" ? t : typeof t?.text === "string" ? t.text : "");
const FINAL = /\s*\(([^()]*)\)[\s.]*$/;
/** The codes a line's final parenthetical names, each as written ("T154", "L-T153", "eng2"). */
const parenCodes = (line) => (FINAL.exec(line)?.[1] ?? "").split(/\s*,\s*/).map(s => s.trim()).filter(Boolean);
/** A line's words without its release kind ("Fix: "), as the release notes show them (release.mjs notesOf). */
const noteWords = (t) => t.replace(/^\s*(Fix|Breaking):\s*/i, "");
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Rewords the done line naming `code` in its final parenthetical (T156): `words` replace its text, the parenthetical
 * stays. Returns { from, to } or throws an Error naming why (no line, or several). Pure on `board` and `ids`
 * (board-ids.json's `done`, by text): the line's card number moves to the new text.
 */
export function editDone(board, code, words, ids = {}, kind) {
  let w = String(words ?? "").replace(/\s+/g, " ").trim().replace(FINAL, "").trim();
  if (!w && !kind) throw new Error("the new words are empty");
  const done = Array.isArray(board.done) ? board.done : [];
  const hits = done.map((t, i) => ({ i, text: textOf(t) })).filter(l => parenCodes(l.text).includes(code));
  if (!hits.length) throw new Error(`no done line names ${code} in its final parenthetical`);
  if (hits.length > 1) throw new Error(`${hits.length} done lines name ${code}: ${hits.map(h => `"${h.text}"`).join("; ")}: name a code only one of them carries`);
  const { i, text: from } = hits[0];
  // T163: no new words keeps the line's; the kind is the flag's, else the new words' prefix, else the line's own
  const old = from.replace(FINAL, "").trim();
  if (!w) w = noteWords(old);
  w = withKind(w, kind ?? (PREFIXED.test(w) ? undefined : kindOf(old)));
  const to = `${w} (${FINAL.exec(from)[1]})`;
  done[i] = typeof done[i] === "string" ? to : { ...done[i], text: to };
  if (ids[from] && !ids[to]) { ids[to] = ids[from]; delete ids[from]; }
  return { from, to };
}

/** A posted "Cut <v>" item's notes and tag message with `from`'s words replaced by `to`'s; true when one changed. */
export function rewordCut(q, from, to) {
  let changed = false;
  for (const r of q?.run ?? []) {
    if (!String(r?.id).startsWith("R-cut-")) continue;
    const a = noteWords(from), b = noteWords(to);
    if (typeof r.note === "string" && r.note.includes(a)) { r.note = r.note.split(a).join(b); changed = true; }
    if (Array.isArray(r.commands)) r.commands = r.commands.map(c => {
      // the tag message sits in the command single-quoted: its words escaped as the command quotes them
      const qa = shq(a).slice(1, -1), qb = shq(b).slice(1, -1);
      if (typeof c === "string" && c.includes(qa)) { changed = true; return c.split(qa).join(qb); }
      return c;
    });
  }
  return changed;
}

/** A fix with no --area takes it from its card's commit on main (T887, fix-area.mjs), said. */
function inferTags(kind, tags, codes) {
  if (kind !== "fix" || tags.area) return;
  for (const code of codes) {
    const read = inferAreaOf(code);
    if (read) { tags.area = read.area; console.log(`${read.why}; --area overrides it`); return; }
  }
}

if (isMain(import.meta.url)) {
  const USAGE = "usage: ringmaster done --fix|--feature|--breaking '<text>' [--area harness|board|project] [--fixes <code>|old] | ringmaster done --edit <code> [--fix|--feature|--breaking] [--area …] [--fixes …] '<words>' | ringmaster done --drop [<n>|'<text>']";
  // help anywhere prints the usage and runs nothing (T428 round 1: `--drop -h` or `--fix x --help` used to skip the
  // member check and still run)
  if (process.argv.slice(2).some(a => a === "--help" || a === "-h")) { console.log(USAGE); process.exit(0); }
  const refusal = memberRefusal();
  if (refusal) { console.error(refusal); process.exit(1); }
  let kind, argv, tags;
  try { ({ kind, rest: argv } = takeKind(process.argv.slice(2))); const { rest, ...t } = takeArea(argv); argv = rest; tags = t; }
  catch (e) { console.error(`ringmaster done: ${e.message}\n${USAGE}`); process.exit(2); }
  if (argv[0] === "--drop") {
    needProject();
    const IDS = projectPaths(PROJECT).ids, b = readBoardFile(), idFile = readJson(IDS, null);
    const which = argv.slice(1).join(" ");
    if (!which.trim()) {
      (Array.isArray(b.done) ? b.done : []).forEach((t, k) => console.log(`${k + 1}. ${textOf(t)}`));
      process.exit(0);
    }
    let text;
    try { text = dropDone(b, which, idFile?.done ?? {}); }
    catch (e) { console.error(`ringmaster done --drop: ${e.message} (nothing removed)`); process.exit(1); }
    writeBoardFile(b);
    if (idFile?.done) writeJson(IDS, idFile);
    console.log(`Dropped: ${text}`);
    process.exit(0);
  }
  if (argv[0] === "--edit") {
    const [code, ...rest] = argv.slice(1);
    const words = rest.join(" ");
    if (!code || (!words.trim() && !kind)) { console.error(`ringmaster done --edit: name the code and the new words (or a kind flag)\n${USAGE}`); process.exit(2); }
    needProject();
    const IDS = projectPaths(PROJECT).ids, b = readBoardFile(), idFile = readJson(IDS, null);
    let r;
    try { r = editDone(b, code, words, idFile?.done ?? {}, kind); }
    catch (e) { console.error(`ringmaster done --edit: ${e.message}`); process.exit(1); }
    // T180: a line made a fix needs its area; one that already was a fix may be given it (a repair not yet logged)
    const was = kindOf(r.from.replace(FINAL, "")), now = kindOf(r.to.replace(FINAL, ""));
    if (was !== "fix") inferTags(now, tags, [code]);
    const tagWrong = was === "fix" && now === "fix" && !tags.area ? (tags.fixes ? "--fixes needs --area with it" : "") : areaWrong(now, tags);
    if (tagWrong) { console.error(`ringmaster done --edit: ${tagWrong} (nothing written)`); process.exit(2); }
    writeBoardFile(b);
    if (idFile?.done) writeJson(IDS, idFile);
    const q = readJson(QUEUE, null);
    const cut = q && rewordCut(q, r.from, r.to);
    if (cut) writeJson(QUEUE, tidyLooks(q));
    // one repair per card: a line whose repair is already logged isn't logged again (the first one stands)
    const already = tags.area && hasRepair(DATA, code);
    const logged = tags.area && !already && append(DATA, () => repairEvent(r.to, code, tags));
    console.log(`Reworded: ${r.to} (was: ${r.from})${cut ? "; the Cut item's notes and tag message too" : ""}${logged ? `; repair logged (${tags.area})` : ""}${already ? `; ${code}'s repair is already logged, not logged again` : ""}`);
    process.exit(0);
  }
  let text = argv.join(" ").replace(/\s+/g, " ").trim();
  if (text === "--help" || text === "-h") { console.log(USAGE); process.exit(0); }
  if (text.startsWith("-")) { console.error(`ringmaster done: a done line can't start with "-" (a flag?): ${text}\n${USAGE}`); process.exit(2); }
  needProject();
  if (!text) { console.error(USAGE); process.exit(2); }
  if (!kind) { console.error(`ringmaster done: say the line's kind: --fix, --feature or --breaking (nothing written)\n${USAGE}`); process.exit(2); }
  try { text = withKind(text, kind); }
  catch (e) { console.error(`ringmaster done: ${e.message} (nothing written)`); process.exit(2); }
  const unnamed = unnamedCards(text, readJson(TAKEN, []));
  if (unnamed.length) {
    const several = unnamed.length > 1;
    console.error(`ringmaster done: the line starts with ${unnamed.join(" and ")}, still open, and doesn't name ${several ? "them" : "it"} at its end, so ${several ? "they" : "it"} would stay open: end the line with the card${several ? "s" : ""} in brackets: "… (${unnamed.join(", ")})" (nothing written)`);
    process.exit(2);
  }
  inferTags(kindOf(text), tags, finalCodes(text));
  const tagWrong = areaWrong(kindOf(text), tags);
  if (tagWrong) { console.error(`ringmaster done: ${tagWrong} (nothing written)\n${USAGE}`); process.exit(2); }
  const b = readBoardFile();
  const added = addDone(b, text);
  writeBoardFile(b);
  const marked = finishTaken(finalCodes(text), "done");
  // the repair once, with the line it added (T180)
  const logged = added && tags.area && append(DATA, () => repairEvent(text, finalCodes(text)[0], tags));
  console.log((added ? `Done: ${text}` : `Already the newest done line: ${text}`) + (marked.length ? `; finished: ${marked.join(", ")}` : "") + (logged ? `; repair logged (${tags.area}${tags.fixes ? `, fixes ${tags.fixes}` : ""})` : ""));
}
