// A choice the PM offered the designer in a reply (T571 (b), D-idlewait3): an /ask answer, or a board-thread reply the PM
// sent through the asker (`ringmaster reply asker`, asker-asks.jsonl), that ends in an `Options:` block (core/board/
// options.mjs parseOptions, with nothing after it). Such a reply has no buttons: the board shows it as a thread, and nothing comes back to the
// PM when the designer doesn't answer. On 2026-12-06 the PM waited 85 minutes on Q760's Options while four cards sat
// finished. So the choice has to go on the board as a decide: the PM's Stop guard refuses every normal turn's end while
// a choice stands that no decide on the queue covers (its id, newBecause or supersedes name the thread as a whole word,
// "Q760"), the designer hasn't picked in a later follow-up on the thread (pickOf), and the PM hasn't marked it settled,
// with why (`ringmaster ask --settled <id> "<why>"`). Once covered or picked, it stays settled, so a decide answered and
// cleared later doesn't bring it back.
//
// STATE/choices.json: { since, asks: [{ at, text, options }], settled: { <id>: { at, why, by } } }. `since`: the first
// guard run that kept the file; older replies never count. `asks`: the /ask turns' answers with options, recorded by the
// Stop guard at the /ask turn's end (the turn itself stays read-only); a board question's id is found later from
// question-answers.json (the doorbell writes it after the stop), a terminal /ask keeps `ask-<HHMM>` (UTC).
import fs from "node:fs";
import { parseOptions, pickOf } from "./board/options.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";

export const FILE = (state) => `${state}/choices.json`;
const lines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
export const readAskerLines = (data) => lines(`${data}/asker-asks.jsonl`);
/** The options a reply ends in (T597): parseOptions' block, only when no text follows it ("Options: … Or tell me
 *  more" offers no buttons-shaped choice to hold the PM on); [] otherwise. */
export function endingOptions(text) {
  const p = parseOptions(text);
  return p.after ? [] : p.options;
}

/** The choices file, made with `since` = now when it's missing (written then, so the first run sets it). */
export function readChoices(state, now = Date.now(), write = true) {
  const f = FILE(state), c = readJson(f, null);
  if (c && typeof c === "object" && c.since) return { asks: [], settled: {}, ...c };
  const fresh = { since: new Date(now).toISOString(), asks: [], settled: {} };
  if (write) writeJson(f, fresh);
  return fresh;
}

/** Records an /ask turn's answer when it ends in options (the Stop guard, on the /ask turn). A second stop in the same
 *  turn (`turnStart`, ms: an answer sent back for its topic) replaces what that turn recorded. Returns whether it did. */
export function recordAsk(state, text, now = Date.now(), turnStart = now) {
  const options = endingOptions(text);
  const c = readChoices(state, now);
  const before = c.asks.filter(a => !(Date.parse(a.at) >= turnStart));
  if (!options.length) { if (before.length !== c.asks.length) writeJson(FILE(state), { ...c, asks: before }); return false; }
  writeJson(FILE(state), { ...c, asks: [...before, { at: new Date(now).toISOString(), text: String(text).trim(), options }].slice(-50) });
  return true;
}

/** Marks a choice settled (`ringmaster ask --settled`, or the guard's latch). */
export function settle(state, id, why, by = "pm", now = Date.now()) {
  const c = readChoices(state, now);
  writeJson(FILE(state), { ...c, settled: { ...c.settled, [id]: { at: new Date(now).toISOString(), why, by } } });
}

const root = (questions, id) => { const q = questions.find(x => x?.id === id); return q?.followUp ?? null; };

/** Every choice offered: [{ id, refs, at, options, where }]. `asker`: asker-asks.jsonl's lines; `asks`: choices.json's
 *  /ask answers; `answers`: question-answers.json; `questions`: questions.json. */
export function offered({ asker = [], asks = [], answers = {}, questions = [] }) {
  const out = [];
  for (const r of asker) {
    if (r?.kind !== "reply" || !r.id) continue;
    const options = endingOptions(r.text);
    if (!options.length) continue;
    const ask = [...asker].reverse().find(a => a?.kind === "ask" && a.id === r.id && Date.parse(a.at) <= Date.parse(r.at));
    const refs = [...new Set([r.id, ask?.thread, root(questions, r.id)].filter(Boolean))];
    out.push({ id: r.id, refs, at: r.at, options, where: `your reply to the asker on ${r.id}` });
  }
  for (const a of asks) {
    const q = Object.entries(answers ?? {}).find(([, v]) => String(v?.text ?? "").trim() === a.text && Date.parse(v.at) >= Date.parse(a.at) - 60_000);
    const id = q ? q[0] : `ask-${String(a.at).slice(11, 16).replace(":", "")}`;
    const refs = [...new Set([id, q ? root(questions, id) : null].filter(Boolean))];
    out.push({ id, refs, at: a.at, options: a.options, where: q ? `your answer on the board's ${id}` : `your /ask answer at ${String(a.at).slice(11, 16)} UTC` });
  }
  return out;
}

const token = (ref) => new RegExp(`(^|[^A-Za-z0-9])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`);

/** The decide fields that name the thread it covers (T597): its id, newBecause and supersedes, never its question or
 *  options' prose (a decide that only mentions "Q760" in passing doesn't cover Q760's choice). */
const naming = (d) => ["id", "newBecause", "supersedes"].flatMap(k => [].concat(d?.[k] ?? [])).filter(v => typeof v === "string").join("\n");
/** How a choice is settled now, or null: { by: "decide", item } when a decide on `queue` names one of its refs in its
 *  id, newBecause or supersedes, { by: "designer", text } when a follow-up on its thread after it picks one of its options, or a Make turn made
 *  from a picked one (T646). */
export function coveredBy(choice, queue, questions = []) {
  const decide = (Array.isArray(queue?.decide) ? queue.decide : []).find(d => choice.refs.some(r => token(r).test(naming(d))));
  if (decide) return { by: "decide", item: decide.id };
  // a follow-up that picks an option, or a Make turn made from a picked one (T646: a "Task:" option makes its card)
  const pick = questions.find(q => {
    const on = q?.followUp ?? (q?.option ? q.makeTask ?? q.makeIdea ?? q.makeStudy : undefined);
    return on && choice.refs.includes(on) && Date.parse(q.at) > Date.parse(choice.at) && pickOf(choice.options, q.option ?? q.text);
  });
  if (pick) return { by: "designer", item: pick.id };
  return null;
}

/** The choices standing at a stop: offered at or after `since`, not settled, not covered. `covered`: those covered now,
 *  for the caller to latch as settled. */
export function standing(choices, { queue = {}, questions = [], settled = {}, since = 0 } = {}) {
  const open = [], covered = [];
  for (const c of choices) {
    // a settle covers the choices on its id offered before it; a newer Options reply on the same thread stands again
    if (Date.parse(c.at) < since || Date.parse(settled[c.id]?.at) >= Date.parse(c.at)) continue;
    const by = coveredBy(c, queue, questions);
    if (by) covered.push({ ...c, ...by }); else open.push(c);
  }
  return { open, covered };
}

/** The Stop guard's words for the open choices, or "". */
export function choiceReason(open) {
  if (!open.length) return "";
  return `You offered the designer a choice with no buttons: ${open.map(c => `${c.where} (${c.options.map((o, i) => `${String.fromCharCode(97 + i)}. ${o}`).join(" / ")})`).join("; ")}. A reply's Options never come back to you: put the choice on the board as a decide whose id or newBecause names ${open.map(c => c.id).join(", ")} (ringmaster ask '<json>'), or, if it no longer needs the designer, mark it settled with why: ringmaster ask --settled <id> "<why>". You are sent back at every stop until one of those.`;
}
