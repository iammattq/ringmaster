// The decide a card, a study or another decide followed (T1030): `ringmaster next add --decide <D-id>`, `ringmaster previews
// publish --decide <D-id>` and `"followed": "<D-id>"` on `ringmaster ask`. What follows goes on the idea the decide is on.
// One on no idea starts one, once: only when the designer answered it on the board in their own words, and only now that
// something follows from it. A pressed option starts nothing. The chat begins with what was asked; their answer isn't
// copied: it shows there as every answer said elsewhere does, read from where it is stored (said-elsewhere.mjs).
// Which decide is on which idea is in <data>/idea-decides.json, ids only, so a Drop leaves nothing of theirs in it and the
// decide of a dropped idea starts no second one.
import path from "node:path";
import { stateFor } from "../paths.mjs";
import { boardBell } from "../pm-config.mjs";
import { readJson, withQueueLock, writeJson } from "../queue-lib.mjs";
import { withLock } from "../asker.mjs";
import { parsedLines } from "../card-chat.mjs";
import { isUnknown, lineWords, ownWords, readLedger } from "../ledger.mjs";
import { droppedAs } from "../previews.mjs";
import { namesIdea } from "./ideas.mjs";
import { numberAll } from "./ids.mjs";
import { addQuestion, decidesFile, decidesOf, nextQ } from "./questions.mjs";
import { readState } from "./state.mjs";

const flat = (s) => String(s ?? "").replace(/ · Images: .*$/, "").replace(/\s+/g, " ").trim();
const BEGAN = "You answered this in your own words and work follows from it, so it is an idea of its own now. What followed is listed here as it comes. Write below to go on with it.";

/**
 * Answered decide `id` and the idea it is on: { id, title, idea } (`idea` "" with none), with `starts` and the answer's
 * time (`at`) when what follows starts one (ideaOf); or { error }.
 */
export function followed(p, id, state = readState(p.project, { readOnly: true })) {
  const key = String(id ?? "").trim().toLowerCase(), is = (x) => String(x?.id ?? "").toLowerCase() === key;
  if (!/^d(-|\d)/.test(key)) return { error: `${id || "nothing"} isn't a decide's ID (D-T5colour)` };
  const asked = (readJson(p.queue, {})?.decide ?? []).find(is), kept = readLedger(p.ledger).flatMap(s => s.entries).findLast(is), d = asked ?? kept;
  if (!d) return { error: `${id} isn't a decide on the board or in the ledger (decided.md)` };
  const given = readJson(p.answers, {})?.[d.id], words = asked ? flat(given?.text ?? given) : isUnknown(d) || d.look ? "" : flat(d.answer);
  if (!words) return { error: `${d.id} isn't answered, so nothing follows from it yet` };
  const title = flat(d.title), it = { id: d.id, title }, linked = decidesOf(p)[d.id];
  if (linked && droppedAs(p.data, linked)) return { error: `the designer dropped the idea ${d.id} was on: nothing more goes on it` };
  const ideas = state.ideas ?? [], cardIdea = state.cardIdea ?? {}, chat = (i) => (i?.startsWith("study:") ? state.studyIdeas?.[i.slice(6)] ?? i : i);
  const idea = chat(linked) ?? state.itemIdea?.[d.id] ?? ideas.find(i => /^Q\d/.test(i.id) && namesIdea(it, i.id))?.id ?? cardIdea[Object.keys(cardIdea).find(c => namesIdea(it, c)) ?? ""] ?? "";
  if (idea) return { id: d.id, title, idea };
  // their own words, by the press on the board page: not an option, a bare Yes or No, or the PM's recommendation taken whole
  const bell = boardBell({ project: p.project, data: p.data, state: stateFor(p.name) }), here = path.resolve(p.project);
  const last = parsedLines(bell).findLast(l => l.kind === "answer" && is(l) && (l.project == null || l.project === here));
  const own = last?.designer === true && lineWords(flat(last.text)) === lineWords(words) && !(last.option && !ownWords(last.option))
    && !/^(yes|no|start|stop|done)[.!]?$/i.test(words) && words !== flat(d.rec) && !["with", "against"].includes(kept?.bucket);
  return { id: d.id, title, idea: "", ...(own ? { starts: true, at: last.at } : {}) };
}

/** The idea what follows decide `f` (followed's) goes on, started now when it has none and starts one; "" with none. The
 *  answer is written before the question, both under the asker's lock, so no agent is ever asked for it; and under the
 *  queue's inside it (the order Discard and Drop take them in), as every other new question's number is. */
export function ideaOf(p, f) {
  if (f.idea || !f.starts) return f.idea;
  return withLock(p, () => withQueueLock(p.data, () => {
    const had = decidesOf(p)[f.id];
    if (had) return had;
    const { ids } = numberAll(p), id = `Q${nextQ(p, ids)}`, now = new Date().toISOString();
    writeJson(p.questionAnswers, { ...readJson(p.questionAnswers, {}), [id]: { at: now, text: BEGAN, by: "board" } });
    addQuestion(p, ids, f.title, f.at, [], "", { brainstorm: true, fromDecide: f.id, read: now });
    put(p, f.id, id);
    return id;
  }));
}

const put = (p, decide, idea) => writeJson(decidesFile(p), { ...readJson(decidesFile(p), {}), [decide]: idea });
/** Records that decide `decide` is on `idea`; one already on an idea stays there. */
export const onIdea = (p, decide, idea) => withLock(p, () => { if (idea && !decidesOf(p)[decide]) put(p, decide, idea); });
