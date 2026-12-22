// The PM's log (T137, D-T137zone; 30 lines since D-T808log, for the PM's panel, T808): its last 30 status lines, newest first, each with the kind of action it was, for the
// strip at the top of the board's In progress (board/src/ly1/PmLog.tsx). <data>/pm-log.json: [{ at, text, kind }].
//
// The PM writes nothing new for it. It fills from what already happens: each `ringmaster status` that sets the PM's
// `now` adds that line (its kind read from the words, kindOf), and the commands that already run add theirs with the
// kind set by the command (merge: merged, reply --back: back, next take: started, ask: waiting, release tagged:
// released). A line set again replaces its older copy; past 30, the oldest drops (In progress's strip shows the newest 5, the PM's panel them all). Nothing reads it but the board.
import fs from "node:fs";
import { DATA, MACHINE } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";

export const PM_LOG_MAX = 30;
/** A line's most characters: a status line is a sentence, not a report. */
const LONG = 120;
export const KINDS = ["reviewing", "back", "merged", "waiting", "started", "released", "answered", "other"];

/** The log file in a data folder. */
export const pmLogFile = (data = DATA) => `${data}/pm-log.json`;

/**
 * A status line's kind, read from its words: the earliest of the patterns to match wins ("Merged T5; reviewing T6" is
 * merged), so the line's leading verb decides. `designer` is the machine's name for the designer ("waiting on Sam").
 */
export function kindOf(text, designer = MACHINE.designer) {
  const name = typeof designer === "string" && designer.trim() ? "|" + designer.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  const patterns = [
    ["back", /\bsen(?:t|d|ding)\b[^;.]*?\bback\b|\bback to (?:eng|des|mem)\w*|\bsend-?back\b/i],
    ["waiting", new RegExp(String.raw`\bwait(?:s|ing)? (?:on|for) (?:the designer|you\b|your${name})|\b(?:your|the designer's) (?:look|decide|answer|go|call)\b|\bfor you\b|\basked the designer\b`, "i")],
    ["released", /\breleas(?:e|ed|ing)\b|\btagg(?:ed|ing)\b|\bcut(?:ting)? v\d/i],
    ["merged", /\bmerg(?:e|ed|es|ing)\b/i],
    ["reviewing", /\breview(?:s|ed|ing)?\b/i],
    ["answered", /\banswer(?:s|ed|ing)?\b|\breplied\b/i],
    ["started", /\b(?:start(?:s|ed|ing)?|brief(?:s|ed|ing)?|took|taking|opened|opening|kick(?:ed|ing)? off)\b/i],
  ];
  let best = null;
  for (const [kind, re] of patterns) {
    const m = re.exec(String(text ?? ""));
    if (m && (!best || m.index < best.at)) best = { kind, at: m.index };
  }
  return best?.kind ?? "other";
}

const norm = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const short = (t) => (t.length > LONG ? t.slice(0, LONG - 1).trimEnd() + "…" : t);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The log read from a file: only well-formed lines, newest first, at most PM_LOG_MAX (30). */
export function readPmLog(file = pmLogFile()) {
  const log = readJson(file, []);
  return (Array.isArray(log) ? log : [])
    .filter(l => l && typeof l.text === "string" && l.text.trim() && typeof l.at === "string")
    .map(l => ({ at: l.at, text: l.text, kind: KINDS.includes(l.kind) ? l.kind : "other" }))
    .slice(0, PM_LOG_MAX);
}

/** The log with `text` added on top (pure): its older copy gone, at most PM_LOG_MAX (30) lines. An empty line changes nothing. */
export function addPmLine(log, text, kind, at = new Date().toISOString()) {
  const t = short(norm(text));
  if (!t) return log;
  return [{ at, text: t, kind: KINDS.includes(kind) ? kind : kindOf(t) }, ...log.filter(l => !same(norm(l.text), t))].slice(0, PM_LOG_MAX);
}

/**
 * Adds a line to the PM's log on disk (kind left out: read from the words). Never throws: the log is the board's
 * garnish, and the command that writes it (a merge, a reply) must not fail over it.
 */
export function logPm(text, kind, { file = pmLogFile(), at } = {}) {
  try {
    const next = addPmLine(readPmLog(file), text, kind, at);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next) + "\n");
    fs.renameSync(tmp, file);
  } catch {}
}
