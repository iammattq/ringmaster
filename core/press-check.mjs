#!/usr/bin/env node
// Which of the bell's lines are approvals the designer never signed (T803), for what rings the PM: `ringmaster press-check
// '<lines>'`, a JSON list of bell lines, prints a JSON list as long, each "" or why that line isn't the designer's. The
// doorbell is a hooks module and can't load core/press-sign.mjs, so it runs this (doorbell/hooks/routine.ts); the
// interactive PM's (core/pm-interactive.mjs) calls pressNotes itself. In the trial a miss is logged and every line is "".
// `ringmaster press-check --open` is a person's: for every registered project, the open approvals a cut-over now would
// refuse, and why. It changes nothing.
import { QUEUE, projectPaths, needProject } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { checkPress, confirmed, pressKeys, taskFrom } from "./press-sign.mjs";
import { pressHome } from "./stack.mjs";
import { touchLines } from "./board/press-touch.mjs";
import { SORTING, sortedText } from "./board/options.mjs";

/** The words the designer's touch covers on a "next" line: its own, as the PM reads those. One made from a thread is signed
 *  by its thread, so it has to say what its card does; one made from a rule carries the board's note, which nobody signs. */
function pickWords(b, card) {
  const text = String(b.text ?? "");
  if (b.question) return card?.text === text ? taskFrom(b.question) : text;
  // the note as the card has it now, as it was while it was sorted, and with neither label nor hold
  const now = card?.passage ? [card, { ...card, sort: "sorting", hold: { reason: SORTING } }, { ...card, sort: undefined, hold: undefined }] : [];
  return now.some(c => sortedText(c) === text) ? card.text : text;
}

/** One entry for each of `bells`: "" for a line that needs no signature, or has one, else why it isn't the designer's. A
 *  confirm is the touch itself, so one without its own is said in the trial too, and with no keys registered. */
export function pressNotes(bells, { reader = "bell", queue = readJson(QUEUE, {}), home = pressHome(), keys = pressKeys() } = {}) {
  const p = projectPaths(home.project), cards = [p.next, p.taken].flatMap(f => [].concat(readJson(f, []) ?? []));
  const why = (want) => { const r = checkPress(reader, home, want, { keys }); return r.ok ? "" : r.why; };
  return bells.map(b => {
    if (b?.kind === "confirm") {
      try { return confirmed(home, b, keys); } catch (e) { return `the record of presses can't be read (${e.code ?? e.message})`; }
    }
    if (keys.state === "none") return "";
    if (b?.kind === "answer") {
      const words = String(b.text ?? "").trim(), item = ["decide", "look", "run"].flatMap(k => queue?.[k] ?? []).find(x => x?.id === b.id);
      // with its question gone nothing says what the words let through, so only a touch does; none taken back needs one
      if (!item) return words && why({ id: b.id, words }) && "its question isn't on the board any more, and no touch of theirs is on record for it";
      const line = touchLines(home.project, queue, [{ id: b.id, words }], () => null)[0];
      if (!line) return "";
      return why({ id: b.id, words, item, ...(line.branch ? { branch: line.branch } : {}), ...(line.rule ? { rule: line.rule } : {}) });
    }
    if (b?.kind === "next" && (b.agent || b.model)) return why({ task: { id: b.id, text: pickWords(b, b.id && cards.find(c => c?.id === b.id)), pick: b } });
    return "";
  });
}

/** The --open table, a row for each project and one for each of its approvals. */
export function openTable(projects, keys, open) {
  const cell = (s) => String(s).replace(/\|/g, "\\|");
  const rows = projects.flatMap(({ name, root }) => {
    let found;
    try { found = open(root, keys); } catch (e) { return [`| ${cell(name)} | ? | | | can't be read: ${cell(e.code ?? e.message)} |`]; }
    return [`| ${cell(name)} | ${found.length} | | | |`, ...found.map(x => `| | | ${cell(x.id)} | ${cell(x.words)} | ${cell(x.why)} |`)];
  });
  return ["| Project | Refused | Item | Approved | Why |", "|---|---|---|---|---|", ...rows].join("\n");
}

if (isMain(import.meta.url) && process.argv[2] === "--open") {
  // loaded here only: the doorbell runs this file for its own lines, and the board's modules are slow to load
  // (never awaited at the top: they import this file, so each would wait for the other)
  Promise.all([import("./board/state.mjs"), import("./board/press-open.mjs")]).then(([{ projects }, { openShown }]) => console.log(openTable(projects(), pressKeys(), openShown)));
} else if (isMain(import.meta.url)) {
  needProject();
  let bells;
  try { bells = JSON.parse(process.argv[2]); } catch {}
  if (!Array.isArray(bells)) { console.error("usage: ringmaster press-check '<a JSON list of bell lines>'"); process.exit(2); }
  console.log(JSON.stringify(pressNotes(bells)));
}
