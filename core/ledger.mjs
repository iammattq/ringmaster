// The decisions ledger, decided.md in the data folder: one line per answered decide item, in the designer's words, under
// a heading per feature. core/answer.mjs writes it; core/ask.mjs reads it before a new question goes to the designer;
// session-context.mjs and new-task.mjs copy the current feature's lines into the PM's context and briefs.
//
//   ## <feature>
//   - D201 · 2026-11-22 · <the question's title> — <the designer's answer>
//   - D150 · 2026-11-10 · <title> — <answer> (superseded by D201)
//   - D202 · 2026-11-23 · <title> — <answer> [rec: <the PM's recommendation> · with|against|own]
// The bracket (T42) keeps the item's rec and how the answer stood to it; a line without one has no rec on record.
// A look answered with notes ("Needs work: <words>", "Good: <words>") has its line too (T195), under the look's feature:
//   - L-T186d · 2026-11-25 · <the look's title> — Needs work: <the designer's words> [look]
// "[look]" marks it a look's notes, not a decision: the Metrics counts and the completed list skip it (isLookNote).
// A Needs-work line stays open until a look that answers it (looks add's "answers") is answered Good: it is then
// superseded by that look (openNotes, supersede).
import fs from "node:fs";
import { LEDGER } from "./paths.mjs";
import { recOption } from "./board/rec.mjs";

const HEAD = `# Decided

One line per answered decide item, and per look answered with notes, in the designer's words, under its feature. Written by \`ringmaster answer\`; read it
before asking the designer anything (\`ringmaster ask\` shows the nearest lines). A line marked "superseded by" no longer holds.
A line whose answer is "answer unknown" (backfilled, the designer's words weren't kept) is a hint, not a decision.
"[rec: … · with]" is the PM's recommendation and whether the answer was the option it named (with), another option
(against) or the designer's own words (own).
`;
/** A backfilled line whose answer wasn't kept: a hint about what was asked, never a settled decision. */
export const isUnknown = e => e.answer.startsWith("answer unknown");
const LINE = /^- (\S+) · (\S+) · (.*?) — (.*?)( \[look\])?(?: \[rec: (.*) · (with|against|own)\])?( \(superseded by (\S+)\))?$/;
/** A look's notes (T195), marked "[look]": a brief carries it, but it isn't a decision, so metrics and completed skip it. */
export const isLookNote = e => !!e.look;
export const BUCKETS = /** @type {const} */ (["with", "against", "own"]);

/** The ledger as sections: [{ feature, entries: [{ id, date, title, answer, rec?, bucket?, supersededBy? }] }]. */
export function readLedger(file = LEDGER) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const sections = [];
  for (const raw of text.split("\n")) {
    if (raw.startsWith("## ")) sections.push({ feature: raw.slice(3).trim(), entries: [] });
    const m = raw.match(LINE);
    if (m && sections.length) sections[sections.length - 1].entries.push({ id: m[1], date: m[2], title: m[3], answer: m[4], ...(m[5] ? { look: true } : {}), ...(m[6] ? { rec: m[6], bucket: m[7] } : {}), ...(m[9] ? { supersededBy: m[9] } : {}) });
  }
  return sections;
}

export const formatEntry = e => `- ${e.id} · ${e.date} · ${e.title} — ${e.answer}${e.look ? " [look]" : ""}${e.rec && e.bucket ? ` [rec: ${e.rec} · ${e.bucket}]` : ""}${e.supersededBy ? ` (superseded by ${e.supersededBy})` : ""}`;

const norm = t => String(t ?? "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
/** Plain words: punctuation as spaces ("A + B + D now; C after" and "A + B + D now, C after" read the same). */
export { recOption };

/** The listed option an answer is: the option itself, or the option with notes after it ("<option>: <notes>", as the
 *  board sends a button pressed with words in the box, or "<option> (<note>)", as the PM records one); null for anything else. */
export function answerOption(answer, options) {
  const a = norm(answer);
  return options.map(o => ({ o, n: norm(o) })).filter(x => x.n && (a === x.n || a.startsWith(x.n + ":") || a.startsWith(x.n + " ("))).sort((a, b) => b.n.length - a.n.length)[0]?.o ?? null;
}
/** An option that stands for the designer's own words ("Different: I will say", "Other"). */
export const ownWords = o => /^(different|other|something else)\b/i.test(String(o).trim());

/** What an answer is read for by what acts on it, and by the check that its question is still the one the page showed
 *  (board/press-touch.mjs letsThrough). A decide asks for a start past a worker's allowance (agy-member.mjs answeredDecide)
 *  when its title or its answer names the floor or the allowance; ASKED_NO is an answer that turns that go down. */
export const ASKS_GO = /\b(floor|allowance)\b/i, ASKED_NO = /^\s*(no|not now)\b/i;
/** The words that name each reviewer of a card's safety in an answer (security-review.mjs designerDecide). */
export const REVIEWERS = { claude: /\b(claude|opus|sonnet)\b/i, codex: /\bcodex\b/i };

/** How an answer stood to the PM's recommendation: "with" (the option the rec names), "against" (another listed option)
 *  or "own" (anything else: typed words, an option standing for them, and whenever the rec names no option); null when there was no rec. Options left out are the
 *  board's Yes and No. */
export function bucketOf(rec, options, answer) {
  if (!norm(rec)) return null;
  const opts = options?.length ? options : ["Yes", "No"];
  const named = recOption(rec, opts), chosen = answerOption(answer, opts);
  if (!named || !chosen || ownWords(chosen)) return "own";
  return chosen === named ? "with" : "against";
}

/** The rec as it goes in a ledger line: one line, no square brackets to confuse the parse. */
export const recText = rec => String(rec ?? "").replace(/\s+/g, " ").replace(/\[/g, "(").replace(/\]/g, ")").trim();

/** The designer's words in a ledger line, with nothing its parser reads as a mark of its own ("[look]", "[rec: …]"). */
export const lineWords = s => String(s ?? "").replace(/\s+/g, " ").trim().replace(/\[/g, "(").replace(/\]/g, ")").replace(/\((superseded by \S+)\)$/, "$1");

/** A look's Needs-work line (T195). */
export const needsWork = e => /^needs work\b/i.test(String(e.answer ?? ""));
/** The feature's Needs-work lines no later look has answered (not superseded), oldest first. */
export function openNotes(feature, file = LEDGER) {
  const f = String(feature ?? "").toLowerCase();
  return readLedger(file).filter(s => s.feature.toLowerCase() === f).flatMap(s => s.entries).filter(e => needsWork(e) && !e.supersededBy);
}
/** A card's code from an id or branch ("L-T197b", "D-T197m", "feature/t197-x": "T197"; "L206": "L206"), or "". */
export const cardCode = s => {
  const m = /^([a-z]+\d+)/i.exec(String(s ?? "").split("/").pop().replace(/^[LDR]-/i, ""));
  return m ? m[1].toUpperCase() : "";
};
/** A look's lineage (T202): the codes of the look itself, its for-decide and its branch. */
export const lineage = item => new Set([item?.id, item?.for, item?.branch].map(cardCode).filter(Boolean));
/** The catch-all feature: a note under it reaches only a look of its own lineage (T202: L-T197 was refused over T33's). */
const isGeneral = f => String(f ?? "").trim().toLowerCase() === "general";
/**
 * The open Needs-work notes a look (or decide) must answer (T202): those on its feature, unless that is the catch-all
 * "General", and those of its own lineage (a note whose look's code is the item's, its for-decide's or its branch's),
 * whatever feature they were filed under. [{ entry, by }] oldest first, `by` the feature or the code that matched.
 */
export function notesFor(item, file = LEDGER) {
  const f = String(item?.feature ?? "").trim().toLowerCase(), codes = lineage(item), out = [];
  for (const s of readLedger(file)) for (const e of s.entries) {
    if (!needsWork(e) || e.supersededBy) continue;
    if (f && !isGeneral(f) && s.feature.toLowerCase() === f) out.push({ entry: e, by: item.feature });
    else if (codes.has(cardCode(e.id))) out.push({ entry: e, by: cardCode(e.id) });
  }
  return out;
}
/** Marks the lines `ids` superseded by `by` (a look that answered them, approved), of those `which` keeps. The ids it marked. */
export function supersede(ids, by, file = LEDGER, which = (_e) => true) {
  const sections = readLedger(file), done = [];
  for (const s of sections) for (const e of s.entries) if (ids.includes(e.id) && !e.supersededBy && which(e)) { e.supersededBy = by; done.push(e.id); }
  if (done.length) writeLedger(sections, file);
  return done;
}

export function writeLedger(sections, file = LEDGER) {
  const body = sections.map(s => `## ${s.feature}\n${s.entries.map(formatEntry).join("\n")}\n`).join("\n");
  fs.writeFileSync(file, `${HEAD}\n${body}`);
}

/** The feature of the newest line (the last in the file) for any of `cards` (codes, cardCode's), else `fallback` (T406:
 *  a study's Go ahead and a brainstorm's Close go under the feature their cards' decisions went under). */
export function featureOf(cards, file = LEDGER, fallback = "General") {
  const want = new Set([].concat(cards ?? []).map(cardCode).filter(Boolean));
  let feature = fallback;
  if (want.size) for (const s of readLedger(file)) for (const e of s.entries) if (want.has(cardCode(e.id))) feature = s.feature;
  return feature;
}

/** Adds an answered item under its feature (a new heading if needed), marking what it supersedes. */
export function record(entry, feature, supersedes, file = LEDGER) {
  const sections = readLedger(file);
  if (supersedes) for (const s of sections) for (const e of s.entries) if (e.id === supersedes) e.supersededBy = entry.id;
  let s = sections.find(x => x.feature.toLowerCase() === feature.toLowerCase());
  if (!s) { s = { feature, entries: [] }; sections.push(s); }
  s.entries.push(entry);
  writeLedger(sections, file);
}

const STOP = new Set("a an and are as at be by do does for from how in is it its of on or should the this to what when which with we our or vs".split(" "));
const words = t => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 1 && !STOP.has(w)));

/** The ledger lines closest to a question (shared words), best first, with their feature. */
export function nearest(text, n = 3, file = LEDGER, keep = () => true) {
  const q = words(text);
  const scored = [];
  for (const s of readLedger(file)) for (const e of s.entries) {
    const w = words(`${e.title} ${e.answer}`);
    let shared = 0;
    for (const x of q) if (w.has(x)) shared++;
    if (shared && keep(e)) scored.push({ score: shared / Math.sqrt(q.size * w.size || 1), feature: s.feature, entry: e });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, n);
}

/** A settled answer that turned the PM's rec down (T202, finding 1): one that starts None, Stop or another round,
 *  whatever its bucket ("against" is only another option than the rec, often a yes: D-T186pick3's "A2 Sofia… This is
 *  the best one"). */
export const turnedDown = e => !e.supersededBy && !isUnknown(e) && !isLookNote(e) && /^(none|stop|another round)\b/i.test(String(e.answer ?? "").trim());
/** The lines of `near` (nearest's results) on `feature` the designer answered against the PM's rec: a new item on the
 *  same feature shows how it differs from what was turned down (`meets`). [] when there is no feature. */
export const turnedDownNear = (near, feature) => {
  const f = String(feature ?? "").trim().toLowerCase();
  return f ? near.filter(n => n.feature.toLowerCase() === f && turnedDown(n.entry)) : [];
};
/**
 * The `meets` check (T202): an item near a turned-down answer on its feature says, for each, how it differs from what
 * was rejected: `"meets": "D-xxx: <how>"`, or a list of those. Returns the note that goes in the item's body,
 * "(Meets D-xxx: <how>)" per line ("" when nothing was turned down); throws naming the lines it must meet.
 */
export function meetsNote(id, meets, down) {
  if (!down.length) return "";
  const said = new Map();
  for (const m of [].concat(meets ?? [])) {
    const x = /^\s*(\S+?):\s+(\S.*)$/s.exec(String(m ?? ""));
    if (x) said.set(x[1], x[2].trim());
  }
  const missing = down.filter(n => !said.get(n.entry.id));
  if (missing.length) {
    const list = missing.map(n => `  [${n.feature}] ${formatEntry(n.entry).slice(2)}`).join("\n");
    throw new Error(`${id} not added: the designer turned down your recommendation on ${missing.length === 1 ? "this settled decision" : "these settled decisions"}, on the same feature:\n${list}\nSay how this one differs from what was rejected: "meets": "${missing[0].entry.id}: <how>"${missing.length > 1 ? " (a list, one per line above)" : ""}. It is shown in the item. If it doesn't differ, don't ask it.`);
  }
  return down.map(n => `(Meets ${n.entry.id}: ${said.get(n.entry.id)})`).join(" ");
}

/** The decisions that still hold (not superseded, answer known) for the features whose names appear in `text` (e.g. the board's tasks), and the newest few. */
export function settledFor(text, newest = 10, file = LEDGER) {
  const t = String(text).toLowerCase();
  const sections = readLedger(file);
  const picked = sections.filter(s => t.includes(s.feature.toLowerCase())).map(s => ({ feature: s.feature, entries: s.entries.filter(e => !e.supersededBy && !isUnknown(e)) })).filter(s => s.entries.length);
  const all = sections.flatMap(s => s.entries.filter(e => !e.supersededBy && !isUnknown(e)).map(e => ({ feature: s.feature, e })));
  const recent = all.slice(-newest).filter(x => !picked.some(p => p.entries.includes(x.e)));
  return { picked, recent };
}

/** A merge approval's line ("Merge: model and effort on New task (T408)", "Merge the laptop guard (MT1)"): a brief gets
 *  it only by citing its ID (T422). */
export const isMergeLine = e => /^merge(:|\s)/i.test(String(e.title ?? "").trim());
/** The most incidental lines (feature and nearest-title matches) a brief's Settled block carries (T422); cited ones are on top. */
export const BRIEF_CAP = 25;
/**
 * The Settled lines for a new brief (T422): the decisions `text` (the title and body) cites by ID, whatever they are;
 * then those that still hold for the named `features` and the `near` nearest `title`, leaving out `Merge:` approvals
 * and never the whole catch-all General section (a feature named General adds nothing; nearest still ranks its lines).
 * Past `cap` incidental lines, the oldest feature matches by date go first. Returns { lines: [{ feature, entry }] in order
 * (cited, feature matches in ledger order, nearest), omitted: [{ feature, entry }] }.
 */
export function briefSettled({ title = "", features = [], text = "", near = 5, cap = BRIEF_CAP, file = LEDGER } = {}) {
  const sections = readLedger(file);
  const live = e => !e.supersededBy && !isUnknown(e);
  const tokens = new Set(String(`${title}\n${text}`).match(/[A-Za-z0-9][\w-]*/g) ?? []);
  const cited = sections.flatMap(s => s.entries.filter(e => tokens.has(e.id)).map(entry => ({ feature: s.feature, entry })));
  // by feature and ID: nearest() reads the ledger again, so its entries are other objects
  const key = x => `${x.feature}\n${x.entry.id}`;
  const seen = new Set(cited.map(key));
  const take = x => !seen.has(key(x)) && !isMergeLine(x.entry) && (seen.add(key(x)), true);
  const named = String(features.join("\n")).toLowerCase();
  // the nearest first, so a line both near the title and on a named feature is never the one the cap cuts
  const nearby = nearest(title, near, file, e => live(e) && !isMergeLine(e)).map(n => ({ feature: n.feature, entry: n.entry })).filter(take);
  const byFeature = sections.filter(s => !isGeneral(s.feature) && named.includes(s.feature.toLowerCase()))
    .flatMap(s => s.entries.filter(live).map(entry => ({ feature: s.feature, entry }))).filter(take);
  const room = Math.max(0, cap - nearby.length);
  // the oldest by date go, whatever their section (a stable sort: ledger order for one date)
  const omitted = [...byFeature].sort((a, b) => a.entry.date.localeCompare(b.entry.date)).slice(0, Math.max(0, byFeature.length - room));
  const cut = new Set(omitted);
  return { lines: [...cited, ...byFeature.filter(x => !cut.has(x)), ...nearby.slice(0, cap)], omitted };
}
