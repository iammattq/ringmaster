// Image cards (T420, D-imgproc): what makes a card image work, and the designer's words a run must carry. Shared by
// `ringmaster codex` (core/codex.mjs: the pre-run checks and the run record) and `ringmaster looks add` (core/looks.mjs:
// a look on an image card shows the reference beside the result). Nothing here judges resemblance or taste.
//
// A card is image work when its brief has one or more lines
//   Image reference: <path> — controls <roles>        (a reference the designer gave, and what it controls)
// and a reference the designer withdrew is named on
//   Image dropped: <path> — <the decision id where they dropped it>
// A brief with neither line is not an image card: every check here leaves it alone.
import fs from "node:fs";
import path from "node:path";
import { DATA, LEDGER, PROJECT, TASKS, lookAt } from "./paths.mjs";
import { cardCode, isUnknown, readLedger } from "./ledger.mjs";
import { eventsFile } from "./metrics-events.mjs";

const REF = /^Image reference:\s*(.*)$/gim;
const DROP = /^Image dropped:\s*(.*)$/gim;
/** "<path> — <rest>" (an em or en dash, or " - "), the path with no spaces. */
const SPLIT = /^(\S+)\s+(?:—|–|-{1,2})\s+(.+?)\s*$/;

/** The brief file(s) of a card: <tasks>/<card>-*.md. */
function briefTexts(card, tasks) {
  let files = [];
  try { files = fs.readdirSync(tasks).filter(f => f.startsWith(card + "-") && f.endsWith(".md")); } catch {}
  return files.map(f => fs.readFileSync(path.join(tasks, f), "utf8"));
}

/**
 * The card's image lines: null for a card that isn't image work, else { refs: [{ path, roles }] (the references still in
 * force, dropped ones left out), dropped: [{ path, by }], problems: [sentence] } (a line that doesn't read as the form).
 */
export function imageBrief(card, tasks = TASKS) {
  const refs = [], dropped = [], problems = [];
  for (const text of briefTexts(card, tasks)) {
    for (const m of text.matchAll(REF)) {
      const s = SPLIT.exec(m[1].trim()), roles = s && /^controls\s+(.+)$/i.exec(s[2]);
      if (!roles) problems.push(`"Image reference: ${m[1].trim()}" isn't "Image reference: <path> — controls <roles>"`);
      else refs.push({ path: s[1], roles: roles[1].trim() });
    }
    for (const m of text.matchAll(DROP)) {
      const s = SPLIT.exec(m[1].trim());
      if (!s) problems.push(`"Image dropped: ${m[1].trim()}" isn't "Image dropped: <path> — <decision id>"`);
      else dropped.push({ path: s[1], by: s[2].trim() });
    }
  }
  if (!refs.length && !dropped.length && !problems.length) return null;
  const gone = new Set(dropped.map(d => d.path));
  return { refs: refs.filter(r => !gone.has(r.path)), dropped, problems };
}

/** A brief's path as a full path: from `cwd` (the member's worktree) when it is there, else from the project. */
export function briefPath(p, { cwd = process.cwd(), root = PROJECT } = {}) {
  const inCwd = lookAt(p, cwd);
  return fs.existsSync(inCwd) ? inCwd : lookAt(p, root);
}

/** An answer as a run must carry it: the ledger's answer less its trailing " · Images: …" list. */
export const answerWords = answer => String(answer ?? "").replace(/\s+·\s+Images:.*$/s, "").trim();
/** The designer's words in a look's answer: answerWords less a leading "Good:" or "Needs work:" (the board's label), or the
 *  label and a spaced dash ("Good — …"). An unspaced dash is the designer's word: "Good-looking" stays whole. */
export const lookWords = answer => answerWords(answer).replace(/^(?:good|needs work)(?:\s*:\s*|\s+[—–-]\s+)/i, "").trim();
/** Text compared for "verbatim": whitespace runs as one space, curly quotes as straight. Typos and case are kept. */
export const plain = t => String(t ?? "").replace(/[‘’‛′]/g, "'").replace(/[“”″]/g, '"').replace(/\s+/g, " ").trim();

/** A look's answer (T420 review 1): a look id (L-…) or a line marked [look]. Only these bind the picture; a decide on
 *  the card (a budget, a floor) is not asked for in an image prompt. */
const isLook = e => !!e.look || /^L-/.test(e.id);
/** Whether a look's ledger answer holds words of the designer's to carry: a bare "Good" or "Needs work" has none. */
function hasWords(e) {
  return isLook(e) && !isUnknown(e) && !!lookWords(e.answer) && !/^(good|needs work)\.?$/i.test(answerWords(e.answer));
}

/** The card's look lines with words to carry, oldest first (by date; the file's order within a day). Superseded lines
 *  are kept: the designer's words in them still bind the picture. */
export function cardAnswers(card, file = LEDGER) {
  const out = [];
  let i = 0;
  for (const s of readLedger(file)) for (const e of s.entries) { i++; if (cardCode(e.id) === card && hasWords(e)) out.push({ ...e, order: i, words: lookWords(e.answer) }); }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
}

/**
 * The designer's answer this run must carry word for word (D-imgproc rule 3), or null: the newest line on the card
 * after the newest one an earlier run carried (`carried`, the ids the run record holds). Lines older than a carried one
 * aren't asked for again.
 */
export function answerToCarry(card, carried = [], file = LEDGER) {
  const lines = cardAnswers(card, file), done = new Set(carried);
  let last = -1;
  lines.forEach((e, i) => { if (done.has(e.id)) last = i; });
  const fresh = lines.slice(last + 1);
  return fresh.length ? fresh[fresh.length - 1] : null;
}

/** Whether `prompt` carries `words` word for word (whitespace and quote marks aside). */
export const carries = (prompt, words) => plain(prompt).includes(plain(words));

/** The image card a look belongs to (its id's, for-decide's or branch's code with an image brief), or null:
 *  { card, brief }. */
export function imageCardOf(look, tasks = TASKS) {
  for (const code of new Set([look?.id, look?.for, look?.branch].map(cardCode).filter(Boolean))) {
    const brief = imageBrief(code, tasks);
    if (brief) return { card: code, brief };
  }
  return null;
}

/** Words of four letters or more, for the rough repeat count. */
const wordsOf = t => new Set(plain(t).toLowerCase().match(/[a-z]{4,}/g) ?? []);
/**
 * Rough (T420): how many of the card's answers repeat an earlier one: a later answer sharing at least `share` of its
 * longer words with an earlier answer on the card, as a stand-in for "the designer correcting the same thing again". It
 * can't tell a repeat from an answer that only reuses words.
 */
export function repeatedAnswers(card, file = LEDGER, share = 0.4) {
  const lines = cardAnswers(card, file).map(e => ({ id: e.id, w: wordsOf(e.words) }));
  return lines.filter((e, i) => e.w.size && lines.slice(0, i).some(p => [...e.w].filter(w => p.w.has(w)).length / e.w.size >= share)).map(e => e.id);
}

/** The card's accepted assets: its looks answered Good, from the metrics events log (`ringmaster answer` logs each
 *  look's answer there, approved when Good) and the ledger (a Good with notes). The ids, oldest first. */
export function acceptedLooks(card, { data = DATA, file = LEDGER } = {}) {
  const out = new Set();
  let lines = [];
  try { lines = fs.readFileSync(eventsFile(data), "utf8").split("\n"); } catch {}
  for (const l of lines) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e?.kind === "answered" && e.approved === true && /^L-/.test(e.id ?? "") && cardCode(e.id) === card) out.add(e.id);
  }
  for (const s of readLedger(file)) for (const e of s.entries) if (cardCode(e.id) === card && e.look && /^good\b/i.test(e.answer)) out.add(e.id);
  return [...out];
}
