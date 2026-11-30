// The PM's line on a stale board (T363): the Stop guard used to send the PM back to rewrite it (38 stops in four days,
// T356). Members' lines are their commits' (T86) and merges add to done, so the PM's own line is what goes stale; the
// harness refreshes it from what it knows instead. It keeps the PM's words, with a new `since`, while every id they name
// is still live (a member's now, an item on the queue, a queued card); otherwise it writes a plain line from the
// running cards, what waits on the designer and the queued cards. Pure: pm-guard.mjs reads the files and writes the board.
import { leadingCodes } from "./progress.mjs";

/** The id-like words in a line: a run that starts with a capital and holds a digit (T357, D-T362m, R-cut-v0.21.0, M6). */
export function lineIds(text) {
  return [...String(text ?? "").matchAll(/[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]|[A-Za-z0-9]/g)].map(m => m[0]).filter(w => /^[A-Z]/.test(w) && /\d/.test(w));
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordIn = (id, text) => new RegExp(`(^|[^A-Za-z0-9])${esc(id)}(?![A-Za-z0-9])`).test(text);
const items = (queue) => ["decide", "look", "run"].flatMap(k => (Array.isArray(queue?.[k]) ? queue[k] : []).map(it => ({ ...it, kind: k })));
const isPm = (p) => String(p?.who ?? "").split(" ")[0] === "PM";

/** The codes a done line's final parenthetical names, as done.mjs's parenCodes reads them ("T154", "L-T153"). */
const parenCodes = (line) => (/\s*\(([^()]*)\)[\s.]*$/.exec(line)?.[1] ?? "").split(/\s*,\s*/).map(s => s.trim()).filter(Boolean);
/** The finished ids: those a board done line names in its final parenthetical, and taken cards marked finished or closed. */
export function finishedIds(board, taken = []) {
  return new Set([
    ...(Array.isArray(board?.done) ? board.done : []).flatMap(t => parenCodes(typeof t === "string" ? t : t?.text ?? "")),
    ...(Array.isArray(taken) ? taken : []).filter(t => t?.id && (t.finished || t.closed)).map(t => t.id),
  ]);
}

/** Whether `id` is still live: not finished (review 1: a merged id another card mentions in passing isn't), and named
 *  by a member's now, an item on the queue (or its branch), or a queued card. */
function live(id, { board, queue, next, finished }) {
  if (finished.has(id)) return false;
  const nows = (board.people ?? []).filter(p => !isPm(p)).map(p => p.now ?? "").join("\n");
  if (wordIn(id, nows)) return true;
  for (const it of items(queue)) {
    if (wordIn(id, [it.id, it.title, it.q, it.what, it.blocks].filter(Boolean).join(" "))) return true;
    if (it.branch && String(it.branch).toLowerCase().split(/[/_-]/).includes(id.toLowerCase())) return true;
  }
  return (Array.isArray(next) ? next : []).some(x => x?.id === id);
}

const list = (xs, n = 3) => (xs.length > n ? [...xs.slice(0, n), `${xs.length - n} more`] : xs).join(", ");

/** The plain line: running cards, what waits on the designer, answers for the PM, queued cards with no hold. */
export function plainLine({ board, queue, answers = {}, next = [] }) {
  const parts = [];
  const running = (board.people ?? []).filter(p => !isPm(p) && String(p.now ?? "").trim())
    .map(p => { const who = String(p.who).split(" ")[0], codes = leadingCodes(p.now); return codes.length ? `${who} ${codes.join("+")}` : who; });
  if (running.length) parts.push(`Running: ${running.join(", ")}`);
  const given = answers ?? {};
  const waiting = items(queue).filter(it => it.id && it.auto !== "permission" && !(it.id in given)).map(it => (it.title ? `${it.title} (${it.id})` : it.id));
  if (waiting.length) parts.push(`Waiting on you: ${list(waiting)}`);
  const answered = Object.keys(given);
  if (answered.length) parts.push(`Answers to act on: ${list(answered)}`);
  const queued = (Array.isArray(next) ? next : []).filter(x => !x?.hold).map(x => x?.id ?? "a card");
  if (queued.length) parts.push(`Queued, not started: ${list(queued)}`);
  return parts.length ? parts.join(". ") + "." : "Nothing running.";
}

/**
 * The PM's refreshed line: `{ text, kept }`. kept: the PM's own words stand (they name at least one id, and every id
 * they name is live: unfinished, and named by running or waiting work); else text is the plain line.
 */
export function refreshPmLine({ board, queue = {}, answers = {}, next = [], taken = [] }) {
  const own = String((board.people ?? []).find(isPm)?.now ?? "").trim();
  const ids = lineIds(own), finished = finishedIds(board, taken);
  if (own && ids.length && ids.every(id => live(id, { board, queue, next, finished }))) return { text: own, kept: true };
  return { text: plainLine({ board, queue, answers, next }), kept: false };
}
