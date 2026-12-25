#!/usr/bin/env node
// `ringmaster show <id>` (T168): one item on the designer's queue (decisions.json) as JSON, of any kind (decide, look,
// run, or any other list the file holds), found whatever the file's shape: lists under any key, or a list at the top.
// Its answer, if the designer has given one, is said on stderr, so stdout stays the item alone.
// Not on the queue (T597): a card (next.json, then taken.json) prints as JSON with its hold said on stderr (reason,
// --after, merged, since), a merge question kept back (T936) prints with what it waits for, and a board question (questions.json) prints with its answer and its thread's follow-ups.
import { ANSWERS, NEXT, PROJECT, QUEUE, TAKEN, needProject, projectPaths } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { keptAsks } from "./kept-asks.mjs";

/** The item with `id` in queue `q` and the key of the list it's in ("" for a list at the top), or null. */
export function findItem(q, id) {
  const lists = Array.isArray(q) ? [["", q]] : Object.entries(q ?? {}).filter(([, v]) => Array.isArray(v));
  for (const [kind, list] of lists) {
    const item = list.find(x => x && typeof x === "object" && x.id === id);
    if (item) return { kind, item };
  }
  return null;
}

const one = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
/** A queued or taken card with `id` ({ where: "queued"|"taken", card }) and the words for its hold, or null. */
export function findCard(id, { next = readJson(NEXT, []), taken = readJson(TAKEN, []) } = {}) {
  for (const [where, list] of [["queued", next], ["taken", taken]]) {
    const card = (Array.isArray(list) ? list : []).find(x => x?.id === id);
    if (card) return { where, card };
  }
  return null;
}
/** The stderr line for a card: where it is, and its hold (reason, --after, merged, since) or none. */
export function cardWords(id, { where, card }) {
  const h = card.hold;
  const after = Array.isArray(h?.after) && h.after.length ? `; --after ${h.after.join(", ")}${h.merged ? " (merged)" : ""}` : "";
  const state = card.closed ? `, closed (${one(card.closed.why)})` : card.finished ? `, finished (${card.finished.by ?? "?"})` : "";
  return `${id}: a ${where} card${state}; ${h ? `held since ${h.at ?? "?"}: "${one(h.reason)}"${after}${h.pool ? " (team auto's no-free-member hold)" : ""}` : "not held"}`;
}
/** A board question with `id`: { question, answer, thread: [{ ...followUp, answer }] }, or null. */
export function findQuestion(id, { questions = [], answers = {} } = {}) {
  const all = Array.isArray(questions) ? questions : [];
  const q = all.find(x => x?.id === id);
  if (!q) return null;
  const a = (x) => answers?.[x.id] ?? null;
  return { question: q, answer: a(q), thread: all.filter(x => x?.followUp === id).map(x => ({ ...x, answer: a(x) })) };
}
/** The stderr lines for a question: its text and each answer, then each follow-up and its answer. */
export function questionWords(found) {
  const said = (x, ans) => [`${x.id}${x.followUp ? " (follow-up)" : ""}: "${one(x.text)}"`, `  answer: ${ans?.text ? `"${one(ans.text)}"` : "none yet"}`];
  return [...said(found.question, found.answer), ...found.thread.flatMap(x => said(x, x.answer))];
}

if (isMain(import.meta.url)) {
  const id = process.argv[2];
  if (!id || id.startsWith("-")) { console.error("usage: ringmaster show <id>"); process.exit(2); }
  needProject();
  const q = readJson(QUEUE, null);
  if (!q) { console.error(`ringmaster show: can't read ${QUEUE}`); process.exit(1); }
  const found = findItem(q, id);
  if (!found) {
    let kept;
    try { kept = keptAsks().find(e => e.id === id); } catch (e) { console.error(`ringmaster show: ${e.message}`); }
    if (kept) { console.log(JSON.stringify(kept.item, null, 2)); console.error(`${id}: kept back since ${kept.at}, on no board: ${kept.why}. It goes up by itself once the merge of ${kept.base} is approved`); process.exit(0); }
    const card = findCard(id);
    if (card) { console.log(JSON.stringify(card.card, null, 2)); console.error(cardWords(id, card)); process.exit(0); }
    const p = projectPaths(PROJECT);
    const asked = findQuestion(id, { questions: readJson(p.questions, []), answers: readJson(p.questionAnswers, {}) });
    if (asked) { console.log(JSON.stringify(asked, null, 2)); console.error(questionWords(asked).join("\n")); process.exit(0); }
    console.error(`ringmaster show: ${id} isn't on the queue, a queued or taken card, or a board question`);
    process.exit(1);
  }
  console.log(JSON.stringify(found.item, null, 2));
  const said = readJson(ANSWERS, {})?.[id];
  console.error(`${id}: a ${found.kind || "queue"} item; ${said ? `the designer's answer: "${String(said).replace(/\s+/g, " ").trim()}"` : "no answer yet"}`);
}
