// The designer's questions from the board (T49). The board server keeps them in questions.json (Question[]: id, at,
// text, `images` when it has any (T80), `about` on an Assess question (T99: the idea it assesses); `cardAnswer` (the card's id) on the PM's answer to a card the designer queued (T571, settleCardAnswers: never `about`, the Assess marker); `done` once the designer dismissed the answer (T49's Done); `archived` once put away, with `idea` when it was
// made into one, `task` when made into a queued task (T251), and `dismissed` once removed (T69); `followUp` on a response
// in a thread, `makeIdea` on a Make an idea turn and `makeTask` on a Make a task turn (T251), each naming the thread's
// first question (T105)); `brainstorm` on a brainstorm's first question (T339: a thread the designer keeps going, on its
// own list, never archived by a Make; `ideas` and `tasks` list the cards made from it). The answers go into
// question-answers.json ({ Q3: { at, text, session } }): written by the asker (core/asker.mjs, T339: a read-only Claude of
// its own, `session` its thread's) or, in a project with `asker: false`, by the doorbell, which rings each one as an
// /ask turn (`session` the answering PM's, T281): two files, one writer each.
// Ids come from board-ids.json's Q counter, shared with the Queued lines' Q numbers, so no two cards share one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { QueueBusy, localIso, readJson, withQueueLock, writeJson } from "../queue-lib.mjs";
import { numberAll } from "./ids.mjs";
import { unbrokenSince } from "../pm-compactions.mjs";
import { featureOf, readLedger, record } from "../ledger.mjs";
import { actionOf, letterOf, parseOptions, pickedIn, settles, workerOf } from "./options.mjs";
import { CALL_MS, JOB_MS, MODEL, askerOn, asks, attachmentLines, forgetThread, lockHeld, openAsks, rekeySession, takeTasks, tasksFile, withLock } from "../asker.mjs";
import { streamFile } from "../card-chat.mjs";
import { guideText, queuedAt } from "./guide.mjs";
import { dropSide, openSide, saySide, sidesOf } from "./idea-extras.mjs";
import { chatOf, isLive, runsOf } from "../discovery.mjs";
import { joinsOf, topOf } from "./idea-joins.mjs";
import { droppedIds } from "../previews.mjs";
import { chatUnread, workNews } from "./unread.mjs";
import { conceptProblems, draftOf, knowledgeOf, readSaves, savesFile, SLUG, slugOf, titleOf } from "../knowledge.mjs";

/** A dismissed question stays in the list, muted, this long; then it leaves the board (it stays in questions.json). */
export const KEEP_DONE_MS = 24 * 60 * 60 * 1000;
/** The longest a question may be, in characters: the doorbell carries it whole into the PM's context. */
export const MAX_QUESTION = 2000;

const list = (f) => { const l = readJson(f, []); return Array.isArray(l) ? l : []; };
const answersOf = (f) => { const a = readJson(f, {}); return a && typeof a === "object" && !Array.isArray(a) ? a : {}; };

/** The ideas' marks (T535, core/board/ideas.mjs): <data>/ideas.json, by idea id. */
export const ideasFile = (p) => path.join(p.data, "ideas.json");
export const marksOf = (p) => (p.data ? answersOf(ideasFile(p)) : {});
/** Which idea each decide that something followed from is on (T1030, followed.mjs): { [decide]: idea }, ids only. */
export const decidesFile = (p) => path.join(p.data, "idea-decides.json");
export function decidesOf(p) {
  if (!p.data) return {};
  // (and each the designer put on an idea by joining it, T1031; what was on an idea joined to another is on that one)
  const joins = joinsOf(p), on = { ...answersOf(decidesFile(p)), ...Object.fromEntries(list(p.questions).filter(q => q.fromDecide).map(q => [q.fromDecide, rootId(q)])), ...Object.fromEntries(joins.filter(j => j.kind === "decide").map(j => [j.from, j.into])) };
  return joins.length ? Object.fromEntries(Object.entries(on).map(([d, idea]) => [d, topOf(joins, idea)])) : on;
}

/** The next Q number: past the counter and every side thread's and side message's number (T869). They are in ideas.json,
 *  not questions.json, so a board-ids.json put back to an older copy knows nothing of them. */
export function nextQ(p, ids) {
  const sides = Object.values(marksOf(p)).flatMap(m => sidesOf(m).flatMap(s => [s.id, ...s.turns.map(t => t.id)]));
  return Math.max(ids.last.Q ?? 0, ...sides.map(id => Number(/^Q(\d+)$/.exec(id)?.[1] ?? 0))) + 1;
}

/** Adds a question, with its images (T80: paths from the data folder, already checked) when it has any, and `about`
 *  (T99: the To do idea an Assess question is on) when given; returns it (with its new id). */
export function addQuestion(p, ids, text, at = new Date().toISOString(), images = [], about = "", more = {}) {
  ids.last.Q = nextQ(p, ids);
  const q = { id: `Q${ids.last.Q}`, at, text, ...(images.length ? { images } : {}), ...(about ? { about } : {}), ...more };
  writeJson(p.ids, ids);
  writeJson(p.questions, [...list(p.questions), q]);
  return q;
}

/** Question `id` as the board shows it: the last top-level one with that id, else any. Two questions can share an id
 *  from before T214 (another project's Q105: an old follow-up and a new question); the board's actions name the top-level one. */
export const byId = (qs, id) => qs.findLast(x => x.id === id && !x.followUp && !x.makeIdea && !x.makeTask) ?? qs.find(x => x.id === id);

/** Marks question `id` done (its answer dismissed). Returns "" or why it couldn't be. */
export function questionDone(p, id, at = new Date().toISOString()) {
  const qs = list(p.questions), q = byId(qs, id);
  if (!q) return `no question ${id}`;
  if (!answersOf(p.questionAnswers)[id]) return `${id} has no answer yet`;
  if (q.done) return "";
  writeJson(p.questions, qs.map(x => (x === q ? { ...x, done: at } : x)));
  return "";
}

/** Sets fields on answered question `id`. Returns "" or why it couldn't be. */
function mark(p, id, fields) {
  const qs = list(p.questions), q = byId(qs, id);
  if (!q) return `no question ${id}`;
  if (!answersOf(p.questionAnswers)[id]) return `${id} has no answer yet`;
  if (q.dismissed) return `${id} was dismissed`;
  writeJson(p.questions, qs.map(x => (x === q ? fields(x) : x)));
  return "";
}

/** Archive (T69): the answered question leaves the list for the archive; `idea` names the idea it was made into. */
export const questionArchive = (p, id, idea, at = new Date().toISOString()) =>
  mark(p, id, q => ({ ...q, archived: q.archived ?? at, ...(idea ? { idea } : {}) }));
/** Unarchive (T69): back in the Questions list only, not Your work (`unarchived` marks its answer as read); an idea
 *  made from it stays linked. */
export const questionUnarchive = (p, id, at = new Date().toISOString()) =>
  byId(list(p.questions), id)?.closed ? `${id} is closed: its conclusion is in decided.md` : mark(p, id, ({ archived: _, ...q }) => ({ ...q, unarchived: at }));
/** Read: the designer has opened the answer to thread `id` (its dialog closed, or its chat opened in Ideas: T406, T633). It is
 *  no longer new, and stays in For you until they act on it (T1048; unread.mjs has both rules). `opened` is the time, cleared
 *  by the next response (addFollowUp), so that answer is new again, and moved on when something newer than it is read (a
 *  worker's page, T1031). Returns "" or why it couldn't be. */
export const questionRead = (p, given, at = new Date().toISOString()) => {
  // a follow-up's id reads its thread: the mark sits on the thread's first question, where answerOpen looks
  const asked = byId(list(p.questions), given), id = asked?.followUp ?? given;
  const q = byId(list(p.questions), id);
  const qs = list(p.questions), last = q && lastOf(qs, q.id), answer = last && answersOf(p.questionAnswers)[last.id];
  const news = !!q && (chatUnread({ ...q, thread: [{ answer }] }) || !!workNews({ ...q, work: p.data ? runsOf(p).filter(r => chatOf(r) === id) : [] }));
  if (q && last && !answer && !news) return `${id}'s thread is waiting on its answer`;
  return mark(p, id, x => (!news && (x.opened || x.read) ? x : { ...x, opened: at }));
};
/** The designer did something with the answer of question `id`'s thread, but for a response and what archives it (T1048): a
 *  study made from it, or its idea parked or done. It leaves For you, where a Brainstorm's never is. */
export function actedOn(p, id, at = new Date().toISOString()) {
  const qs = list(p.questions), q = byId(qs, id);
  if (q && !q.followUp && !q.brainstorm) writeJson(p.questions, qs.map(x => (x === q ? { ...x, read: at } : x)));
}
/** Whether Dismiss of question `id` keeps its thread (T1048): it has an answer. */
export const dismissKeeps = (p, id) => !!answersOf(p.questionAnswers)[id];
/** Dismiss (T69): an answered question leaves For you and nothing else (T1048): its thread stays, in Ideas when it is listed there
 *  (isAsked: not an Assess, nor the PM's answer to a queued card).
 *  T455: an unanswered one is removed from the board, no archive (it stays in questions.json, marked), once no asker job can still be running for it (the asker keeps no list of live jobs, so:
 *  asked longer ago than JOB_MS, the longest a job lives). A late answer for it stays hidden: a dismissed question never shows. */
export function questionDismiss(p, id, at = new Date().toISOString(), dry = false) {
  const qs = list(p.questions), q = byId(qs, id);
  if (q && !q.dismissed && !answersOf(p.questionAnswers)[id]) {
    if (Date.parse(at) - Date.parse(q.at) < JOB_MS) return `${id} has no answer yet`;
    if (!dry) writeJson(p.questions, qs.map(x => (x === q ? { ...x, dismissed: at } : x)));
    return "";
  }
  if (dry) return !q ? `no question ${id}` : q.dismissed ? `${id} was dismissed` : "";
  return mark(p, id, x => ({ ...x, read: at }));
}

/** Why question `id` can't be made into an idea, or "": it must be answered, not dismissed, not made into one yet, and its thread not closed (T858: decided). */
export function ideaRefusal(p, id) {
  const qs = list(p.questions), q = byId(qs, id);
  if (!q) return `no question ${id}`;
  if (!answersOf(p.questionAnswers)[id]) return `${id} has no answer yet`;
  if (q.dismissed) return `${id} was dismissed`;
  if (q.idea) return `${id} is already idea ${q.idea}`;
  const root = byId(qs, rootId(q));
  if (root?.closed) return `${root.id} is closed: its conclusion is in decided.md`;
  return "";
}

/* ---------------- a brainstorm's conclusion (T406 step 2) ---------------- */

/** One line: whitespace folded. */
const fold = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
/** The longest a conclusion may be, as a question's. */
export const CONCLUSION_MAX = MAX_QUESTION;

/** Brainstorm `id`'s first question in questions.json. */
const isRoot = (x, id) => x.id === id && x.brainstorm && !x.followUp;
/** Sets idea `id`'s conclusion line: `{ text, at, from? }` (`from`: the response that picked it, or the answer it was an option of). */
export function conclude(p, id, conclusion) {
  writeJson(p.questions, list(p.questions).map(x => (x.id === id && !x.followUp ? { ...x, conclusion } : x)));
}

/** Brainstorm `id` (its first question) while it's open: on this board, a brainstorm, not dismissed, archived or
 *  closed. { root } or { error }. */
function openBrainstorm(qs, id) {
  const root = byId(qs, id);
  if (!root || !root.brainstorm || root.followUp) return { error: `no brainstorm ${id} on this board` };
  if (root.dismissed) return { error: `${id} was dismissed` };
  if (root.closed) return { error: `${id} is closed already` };
  if (root.archived) return { error: `${id} is archived: unarchive it first` };
  return { root };
}

/**
 * The designer's own response marked as the pick (T406 step 2): response `from` in brainstorm `id`'s thread becomes its
 * conclusion line, in its words, folded to one line. A later pick (this, or a lettered response) replaces it. Returns ""
 * or why it couldn't be.
 */
export function brainstormPick(p, id, from, at = new Date().toISOString()) {
  const qs = list(p.questions), { root, error } = openBrainstorm(qs, id);
  if (error) return error;
  const r = qs.find(x => x.id === from && x.followUp === root.id && !makeOf(x));
  if (!r) return `${from} isn't a response in ${root.id}`;
  conclude(p, root.id, { text: fold(r.text), at, from: r.id });
  return "";
}

/**
 * Close with conclusion (T406 step 2): brainstorm `id` leaves the open list (archived, `closed`) with its conclusion
 * (`text`, the designer's, required, one line) written to decided.md as `B-<id>`, under the feature of the newest line
 * for the cards made from it, else "Brainstorms" (the rule Go ahead's studyFeature follows). Never `ringmaster answer`.
 * Refused while one of its Makes is being written (the card would find it closed); one that never came back is given up for
 * good (`failed`), so a reopened thread can't get its card late. One reopened since an earlier close (a response,
 * addFollowUp) gets a line of its own, superseding the latest (by its number: the ledger is in feature order). Only a page
 * from before T1027 sends it, and Done comes with it (actions.mjs). Returns "" or why it couldn't be.
 */
export function brainstormClose(p, id, text, at = new Date().toISOString(), dry = false) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers), { root, error } = openBrainstorm(qs, id);
  if (error) return error;
  const line = fold(text);
  if (!line) return "Say the conclusion, in a line";
  if (line.length > CONCLUSION_MAX) return `A conclusion is at most ${CONCLUSION_MAX.toLocaleString("en-CA")} characters (this one is ${line.length.toLocaleString("en-CA")})`;
  for (const make of KINDS) if (writing(qs, answers, root.id, Date.parse(at), make)) return `${root.id}'s ${make} is being written: close it once it's made`;
  if (dry) return "";
  const cards = threadOf(qs, root.id).flatMap(x => [...["ideas", "tasks", "studies"].flatMap(k => (Array.isArray(x[k]) ? x[k] : [])), ...KINDS.map(k => x[k]).filter(Boolean)]);
  // the ledger line's parts keep its shape: " — " splits title from answer; square brackets would read as a rec; a
  // trailing "(superseded by X)" would read as the line being superseded
  const safe = (t) => t.replace(/ — /g, " - ").replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s*\((superseded by [^)]*)\)\s*$/i, " - $1");
  const title = fold(root.text).length > 120 ? fold(root.text).slice(0, 119).trimEnd() + "…" : fold(root.text);
  const own = `B-${root.id}`, before = readLedger(p.ledger).flatMap(s => s.entries.map(e => e.id)).map(x => (x === own ? 1 : x.startsWith(own + "-") && /^\d+$/.test(x.slice(own.length + 1)) ? Number(x.slice(own.length + 1)) : 0));
  const last = Math.max(0, ...before);
  record({ id: last ? `${own}-${last + 1}` : own, date: localIso(new Date(at)).slice(0, 10), title: safe(`${root.brainstorm ? "Brainstorm" : "Question"}: ${title}`), answer: safe(line) }, featureOf(cards, p.ledger, "Brainstorms"), last > 1 ? `${own}-${last}` : last ? own : undefined, p.ledger);
  const late = (x) => KINDS.some(make => x[MAKES[make].turn] === root.id) && !x.dismissed && !x.failed && !madeAny(x);
  writeJson(p.questions, list(p.questions).map(x => (x.id === root.id && !x.followUp ? { ...x, conclusion: { text: line, at }, closed: at, archived: x.archived ?? at } : late(x) ? { ...x, failed: at } : x)));
  return "";
}

/* ---------------- threads (T105): Respond, Make an idea and Make a task (T251) ---------------- */

/** How long a Make an idea (or Make a task) turn shows "Writing…" before its button is offered again: the doorbell gives
 *  up on a turn left unanswered after its second ring and nothing says so, so the board stops waiting on its own. */
export const WRITING_MS = 15 * 60 * 1000;
/** The longest a Make an idea or Make a task reply may be to become its card, as a to-do's cap (actions.mjs MAX.todo). */
const IDEA_MAX = 2000;

/** The two things a thread's last answer can be made into (T251): the turn's field naming the thread, the field the
 *  thread's first question (and the turn) gets naming the card made. One of each per question. */
const MAKES = {
  idea: { turn: "makeIdea", made: "idea" },
  task: { turn: "makeTask", made: "task" },
  study: { turn: "makeStudy", made: "study" },
};
/** The kinds a question can be made into, in the order their fields are read. */
const KINDS = Object.keys(MAKES);
/** A Make turn of either kind: the thread it's on, else undefined. */
const makeOf = (q) => q.makeIdea ?? q.makeTask ?? q.makeStudy ?? q.makeConcept;
/** A thread's first question: `followUp`, `makeIdea` and `makeTask` always name it, so a thread is one level deep. */
export const rootId = (q) => q.followUp ?? makeOf(q) ?? q.id;
/** A thread, oldest first: its first question, then the responses (a Make turn isn't part of it). */
const threadOf = (qs, id) => qs.filter(q => (q.id === id && !q.followUp && !makeOf(q)) || q.followUp === id);

/** Its last message: by time, as a chat joined to this one may be older than its first (T1031). */
export const lastOf = (qs, id) => threadOf(qs, id).reduce((a, b) => (Date.parse(b.at) < Date.parse(a.at) ? a : b), threadOf(qs, id)[0]);

/** The thread as the PM reads it in a follow-up's or a Make an idea turn's frame: each question and its answer, with the
 *  lines its side threads brought back (T869) in their place among them. */
function threadText(p, qs, answers, id) {
  // a response's own attachments (T669: a long paste kept as a file) are named under it, as absolute paths; the first
  // question's ride with every turn's job already
  const sent = (q, i) => (i && p.data && q.images?.length ? attachmentLines(q.images.map(x => path.join(p.data, x))) : "");
  const back = broughtBack(p, id, answers), before = (at) => back.splice(0, back.findLastIndex(b => Date.parse(b.at) < at) + 1).map(broughtLine);
  return [
    // (by time: the messages of an idea joined to this one may be older than its first, T1031)
    ...threadOf(qs, id).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).flatMap((q, i) => [...(i ? before(Date.parse(q.at)) : []), `${q.id !== id ? "The designer responded" : `${id}, the designer asked`}: ${q.text}${sent(q, q.id !== id)}\nYour answer: ${answers[q.id]?.text ?? "(none yet)"}`]),
    ...before(Infinity),
  ].join("\n\n");
}

/* ---------------- side threads (T869): a short conversation on one line of an idea's chat ---------------- */

/** The longest line brought back from a side thread, in characters. */
const BACK_MAX = 500;
/** What Bring back asks the side thread's own conversation. */
const BACK_ASK = "The designer brings this side thread back to the main chat: write its conclusion in one line, up to 300 characters. The main chat's agent has seen nothing of this thread, so the line must stand on its own: what was settled, or what is still open. "
  + "Reply with only that line: no preamble, no quotes, no Options block, no `Make a task:` line, no `Ask the PM:` line, no `Idea name:` line.";

/** The conclusion in a Bring back's reply, one line; "" with none (no reply yet, or none could be had). */
function conclusionOf(a) {
  if (!a || a.failed || typeof a.text !== "string") return "";
  const line = fold(ideaText(a.text));
  return line.length > BACK_MAX ? `${line.slice(0, BACK_MAX - 1).trimEnd()}…` : line;
}
/** What side thread `s` last brought back, { at, text, turn: its place in `turns` }, or null: a later one takes an earlier
 *  one's place once its line is in. A removed one's is kept on it. */
function backOf(s, answers) {
  if (s.removed) return s.back ? { ...s.back, turn: -1 } : null;
  const turn = s.turns.findLastIndex(t => t.back && conclusionOf(answers[t.id]));
  return turn < 0 ? null : { at: answers[s.turns[turn].id].at, text: conclusionOf(answers[s.turns[turn].id]), turn };
}
/** Whether `s` waits on a reply now: "back" (its conclusion), "answer", or "". One that never came is given up once no job can still be running. */
export function sideAwaits(s, answers, now) {
  const last = s.turns.at(-1);
  if (!last || answers[last.id] || now - Date.parse(last.at) >= JOB_MS) return "";
  return last.back ? "back" : "answer";
}
/** Idea `id`'s side threads as the board shows them: each message with its answer, `back` the line it brought back (the
 *  agent's words, never the designer's), `bringing` (when it was asked) while that line is being written. */
function sideThreads(mark, answers, now) {
  return sidesOf(mark).map(s => {
    const back = backOf(s, answers);
    return {
      id: s.id, at: s.at, on: s.on, by: s.by, line: s.line,
      turns: s.turns.filter(t => !t.back).map(({ id, at, text }) => ({ id, at, text, ...(typeof answers[id]?.text === "string" ? { answer: { at: answers[id].at, text: answers[id].text } } : {}) })),
      ...(back ? { back: { at: back.at, text: back.text, by: "agent" } } : {}),
      ...(sideAwaits(s, answers, now) === "back" ? { bringing: s.turns.at(-1).at } : {}),
      ...(s.removed ? { removed: s.removed } : {}),
    };
  });
}
/** The lines idea `id`'s side threads brought back to its main chat, oldest first: { at, line, text }. They are all the
 *  main chat's agent is told of a side thread. */
export function broughtBack(p, id, answers = answersOf(p.questionAnswers)) {
  return sidesOf(marksOf(p)[id]).flatMap(s => { const b = backOf(s, answers); return b ? [{ at: b.at, line: s.line, text: b.text }] : []; }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
/** One of them as the agent reads it. */
export const broughtLine = (b) => `Brought back from a side thread on "${b.line}" (written by the agent, not the designer): ${b.text}`;
/** Those the main chat's session hasn't been given, each on a paragraph of its own, or "": the ones since the last turn of
 *  any kind (a message, a Make, Summarize to doc) it answered, as each turn carries those before it. */
function broughtNews(p, qs, answers, id) {
  const heard = Math.max(0, ...qs.filter(q => rootId(q) === id && answers[q.id] && !answers[q.id].failed).map(q => Date.parse(q.at)));
  return broughtBack(p, id, answers).filter(b => Date.parse(b.at) > heard).map(b => `${broughtLine(b)}\n\n`).join("");
}

/** Writes idea `id`'s mark, an emptied one taken out. */
export function saveMark(p, id, mark) {
  const { [id]: _was, ...others } = marksOf(p);
  writeJson(ideasFile(p), Object.keys(mark).length ? { ...others, [id]: mark } : others);
}

/** Opens a side thread on the line `a` { on, line, by? } of idea `root`'s chat (as questionsFor gives it), with its first
 *  message when `text` has one. Returns { side, turn? } or { error }, nothing written then. */
export function startSide(p, ids, root, a, text, at = new Date().toISOString()) {
  const n = nextQ(p, ids), id = `Q${n}`;
  const r = openSide(marksOf(p)[root.id], [root, ...(root.thread ?? [])], a, id, at);
  if (r.error) return r;
  const turn = text ? { id: `Q${n + 1}`, at, text } : undefined, mark = turn ? saySide(r.mark, id, turn) : r.mark;
  ids.last.Q = turn ? n + 1 : n;
  writeJson(p.ids, ids);
  saveMark(p, root.id, mark);
  return { side: sidesOf(mark).find(s => s.id === id), turn };
}
/** The next turn in idea `id`'s side thread `sideId`: the designer's message `text`, or, with none given, Bring back.
 *  Returns { side (with it), turn } or { error }. */
export function sideTurn(p, ids, id, sideId, text, at = new Date().toISOString()) {
  const mark = marksOf(p)[id], answers = answersOf(p.questionAnswers), s = sidesOf(mark).find(x => x.id === sideId && !x.removed);
  if (!s) return { error: `no side thread ${sideId} on ${id}` };
  const waits = sideAwaits(s, answers, Date.parse(at));
  if (waits) return { error: waits === "back" ? `${sideId} is being brought back` : `${sideId} is waiting on its answer` };
  const back = text === undefined, had = backOf(s, answers);
  if (back && !s.turns.slice((had?.turn ?? -1) + 1).some(t => !t.back && answers[t.id] && !answers[t.id].failed)) return { error: `Nothing was said in ${sideId}${had ? " since it was brought back" : " yet"}` };
  const n = nextQ(p, ids), turn = { id: `Q${n}`, at, ...(back ? { back: true } : { text }) }, now = saySide(mark, sideId, turn);
  ids.last.Q = n;
  writeJson(p.ids, ids);
  saveMark(p, id, now);
  return { side: sidesOf(now).find(x => x.id === sideId), turn };
}
/** What a side thread's agent is asked at `turn`. */
export const sideAsk = (turn) => (turn.back ? BACK_ASK : `The designer, in the side thread: ${turn.text}`);
/** Removes idea `id`'s side thread `sideId`, whether or not it has messages; one brought back leaves its line in the main
 *  chat. Its session and answers are forgotten. Refused while it is being brought back, or that line would be lost.
 *  Returns "" or why not. */
export function removeSide(p, id, sideId, at = new Date().toISOString()) {
  let turns = [];
  const no = withQueueLock(p.data, () => {
    const mark = marksOf(p)[id], answers = answersOf(p.questionAnswers), s = sidesOf(mark).find(x => x.id === sideId && !x.removed);
    if (!s) return `no side thread ${sideId} on ${id}`;
    if (sideAwaits(s, answers, Date.parse(at)) === "back") return `${sideId} is being brought back`;
    const back = backOf(s, answers);
    saveMark(p, id, dropSide(mark, sideId, back && { at: back.at, text: back.text }, at));
    turns = s.turns.map(t => t.id);
    return "";
  });
  // (under the asker's lock, which comes before the queue's: after it, not inside)
  if (!no) forgetThread(p, sideId, turns);
  return no;
}

/** Why thread `id` (any of its questions) can't take a response (`make` left out) or a Make an idea / Make a task
 *  (`make`: "idea" or "task") now, or "": its first question must be answered and not dismissed, and its last question
 *  answered. A response needs it not archived and not made into anything; a Make, not made into that kind yet (one of
 *  each, T251), not closed (T858: decided), and not archived unless a Make of the other kind archived it. `back` (T858, a response only): given the
 *  thread's first question, whether its idea is still on the go (Active or Parked), which then takes a response whatever
 *  it was made into and though it's archived. Returns the first question too. */
function threadRefusal(qs, answers, id, make, back) {
  const asked = byId(qs, id);
  if (!asked) return { why: `no question ${id}` };
  const root = byId(qs, rootId(asked));
  if (!root) return { why: `no question ${rootId(asked)}` };
  if (root.dismissed) return { why: `${root.id} was dismissed` };
  // a brainstorm (T339, D-T339) makes as many ideas and tasks as the designer likes, and stays open for Respond
  const made = root.brainstorm ? "" : make ? (root[make] ? make : "") : KINDS.find(k => root[k]) ?? "";
  const shut = !!made || !!root.closed || (!!root.archived && (!!root.brainstorm || !(make && madeAny(root))));
  const reopens = shut && !make && !!back?.(root);
  if (made && !reopens) return { why: `${root.id} is already ${made} ${root[made]}` };
  if (shut && !reopens) return { why: root.closed && !root.brainstorm ? `${root.id} is closed: its conclusion is in decided.md` : `${root.id} is archived: unarchive it first` };
  const last = lastOf(qs, root.id);
  if (!answers[last.id]) return { why: last === root ? `${root.id} has no answer yet` : `${root.id}'s thread is waiting on its answer (${last.id})` };
  return { why: "", root, ...(reopens ? { reopens } : {}) };
}

/** Whether a question was made into anything (an idea, a task or a study). */
const madeAny = (q) => KINDS.some(k => q[k]);

/** The Make turns on thread `id` whose card isn't made yet, one just answered too. */
export const pendingMakes = (p, id) => list(p.questions).filter(q => KINDS.some(k => q[MAKES[k].turn] === id) && !q.dismissed && !q.failed && !madeAny(q)).map(q => q.id);

/** A Make turn of kind `make` ("idea" or "task") on thread `id` not yet answered or settled. */
const unsettled = (qs, answers, id, make) => qs.filter(q => q[MAKES[make].turn] === id && !q.dismissed && !q[MAKES[make].made] && !q.failed && !answers[q.id]);
/** The Make turn of kind `make` on thread `id` still being written: unsettled, and asked in the last WRITING_MS. */
const writing = (qs, answers, id, now, make = "idea") => unsettled(qs, answers, id, make).find(q => now - Date.parse(q.at) < WRITING_MS);

/** The To do lines the designer pressed Start on, by id: a started line leaves To do for the bell alone, where a dropped one
 *  leaves nothing. Read again only when the bell has grown. */
const bellStarts = new Map();
function startsOf(file) {
  let key = "", text = null;
  try { const s = fs.statSync(file); key = `${s.mtimeMs}:${s.size}`; if (bellStarts.get(file)?.key !== key) text = fs.readFileSync(file, "utf8"); } catch { return new Set(); }
  if (text !== null) {
    const ids = text.split("\n").filter(l => l.includes('"kind":"start"')).flatMap(l => { try { const b = JSON.parse(l); return b.kind === "start" && b.id ? [b.id] : []; } catch { return []; } });
    bellStarts.set(file, { key, ids: new Set(ids) });
  }
  return bellStarts.get(file).ids;
}
/** Card `id`, made as a `make` in chat `root`, by the number it has now, or "" once it was dropped or taken off the queue
 *  (T1053). It stands in Queued, taken (the PM closes finished work too, so a closed one counts), kept on its idea while
 *  that is parked, or started from To do; an idea in To do too, where a task is off the queue. The
 *  files are read once, when the first card is asked about. */
function standingIn(p) {
  let at;
  return (root, make, id) => {
    at ??= { todo: list(p.todo), next: list(p.next), taken: list(p.taken), marks: marksOf(p) };
    const kept = at.marks[root]?.cards;
    const card = [...at.next, ...at.taken, ...(Array.isArray(kept) ? kept : []), ...(make === "idea" ? at.todo : [])].find(c => c?.id === id || c?.was === id);
    if (card) return card.id;
    return !at.todo.some(c => c?.id === id) && startsOf(p.bell).has(id) ? id : "";
  };
}
/** The Make turns of kind `make` in chat `root` since the designer's last message there (T1053), oldest first: those being
 *  written, one just answered too, and those whose card still stands. One that failed or was given up isn't one. */
function madeSince(qs, answers, root, make, now, stands) {
  const { turn, made } = MAKES[make], last = lastOf(qs, root), said = qs.indexOf(last), older = (q) => Date.parse(q.at) < Date.parse(last?.at);
  return qs.slice(said + 1).filter(q => q[turn] === root && !older(q) && !q.dismissed && !q.failed
    && (q[made] ? stands(root, make, q[made]) : answers[q.id] || now - Date.parse(q.at) < WRITING_MS));
}

/** The studies discovery workers were asked for in chat `root` since the designer's last message there (T1042, T1053's rule for
 *  a card), oldest first: those being made, and those whose page stands. A next round isn't one: Refine asked for it. */
function studiedSince(qs, root, runs) {
  const said = Date.parse(lastOf(qs, root)?.at);
  return runs.filter(r => chatOf(r) === root && !(r.round > 1) && Date.parse(r.at) >= said);
}
/** Those of `runs` being made, or whose page stands: one that stopped with nothing to show, or was discarded, is offered again. */
function standingRuns(p, runs) {
  const gone = runs.length ? new Set(droppedIds(p.data)) : new Set();
  return runs.filter(r => isLive(r) || (!!(r.url || r.state === "done") && !gone.has(chatOf(r)) && !gone.has(`study:${r.name}`)));
}

/** Does the PM still hold thread `root`'s last answer (T281, D-T281)? Only when that answer names the session that wrote
 *  it, that session is the PM's now (`pm.session`), and it hasn't been compacted since that question was asked
 *  (`pm.state`'s stamps): a compaction during the answering turn, or before it rang, summarised the thread. */
function remembers(qs, answers, root, pm) {
  const last = lastOf(qs, root), a = last && answers[last.id];
  return !!(pm?.session && pm.state && a?.session === pm.session && unbrokenSince(pm.state, pm.session, last.at));
}

/** The designer's turn at which an Ask thread becomes a brainstorm (T406 step 3, Q602: "a thread that goes past two
 *  turns moves to Brainstorms"): a turn is one of the designer's messages, the first question or a response; Make
 *  turns don't count. The third turn's response sets `brainstorm` on the thread's first question as it lands. */
export const BRAINSTORM_TURN = 3;

/** Respond (T105): the designer's response to thread `id`'s last answer, a question of its own (`followUp`: the
 *  thread's first). The first question's Done and Unarchive are cleared, so the new answer lands in Your work. Returns
 *  { q, ring } (ring: the text the PM is asked) or { error }. The ring is the response alone, naming the thread, when
 *  the PM that will hear it is the session that wrote the last answer and hasn't been compacted since (`pm`: { session:
 *  the PM's live session id, state: the project's state folder }, T281); otherwise the thread before it.
 *  `back` (T858, threadRefusal): an idea still on the go takes a response though its question was made into a card,
 *  archived or closed: its chat is open again, a Brainstorm from here on, so it can make more than the one card.
 *  `designer` (T1042): it came with the board page's or the app's key. */
export function addFollowUp(p, ids, id, text, at = new Date().toISOString(), pm = null, images = [], back = undefined, designer = false) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { why, root, reopens } = threadRefusal(qs, answers, id, undefined, back);
  if (why) return { error: why };
  if (root.featurePick && !askerOn(p)) return { error: "Enable the read-only asker to continue this Feature." };
  for (const make of Object.keys(MAKES)) if (writing(qs, answers, root.id, Date.parse(at), make)) return { error: `${root.id}'s ${make} is being written` };
  // the Fable reviews (T507) that came back since the designer's last turn: the thread's session hasn't seen them
  const since = Date.parse(lastOf(qs, root.id).at);
  const fresh = reviewsOf(root, answers).filter(r => r.answer && Date.parse(r.answer.at) > since).map(r => `A Fable review the designer started came back:\n${r.answer.text}`).join("\n\n");
  // and the lines its side threads brought back that it hasn't been given (T869)
  const news = `${fresh ? `${fresh}\n\n` : ""}${broughtNews(p, qs, answers, root.id)}`;
  // a response may be its attachments alone (T669: a long paste kept as a file, no typed words); they're named after it
  const says = text ? `The designer now responds: ${text}` : "The designer now responds with an attachment only (named below).";
  const short = `Follow-up on ${root.id}. ${news}${says}`;
  const whole = `Follow-up on ${root.id}. The thread so far, oldest first:\n\n${root.brainstorm ? reviewText(p, qs, answers, root) : threadText(p, qs, answers, root.id)}\n\n${says}`;
  const ring = remembers(qs, answers, root.id, pm) ? short : whole;
  // an Ask thread reaching its third turn is a brainstorm from here on (T406 step 3): it moves to Brainstorms
  const grown = !root.brainstorm && (!!reopens || threadOf(qs, root.id).length + 1 >= BRAINSTORM_TURN);
  // (its session was started on the Ask's model and stays on it, so that is its chat's model, until another is picked: T900)
  const { archived, closed, ...open } = (({ done: _d, unarchived: _u, read: _r, opened: _o, ...r }) => r)(root), seen = [root.read, root.opened].filter(Boolean).sort().at(-1);
  // (`seen`: when they had last looked at it, for a worker's page they saw then: unread.mjs)
  const now = { ...open, ...(seen ? { seen } : {}), ...(reopens ? {} : { ...(archived ? { archived } : {}), ...(closed ? { closed } : {}) }), ...(grown ? { brainstorm: true, ...(root.chatModel || !askerOn(p) ? {} : { chatModel: MODEL.question }) } : {}) };
  writeJson(p.questions, qs.map(x => (x === root ? now : x)));
  // the model it's asked of, when one was picked (T900): the chat names the answer by it, whatever is picked later
  const q = addQuestion(p, ids, text, at, images, "", { followUp: root.id, ...(designer ? { designer } : {}), ...(now.chatModel ? { model: now.chatModel } : {}) });
  // a brainstorm's pick (T406 step 2): a response picking an option of the answer it follows is its conclusion line
  // (never one that parks, drops or decides the idea, T858: only its press does that)
  const picked = now.brainstorm ? pickedIn(parseOptions(String(answers[lastOf(qs, root.id).id]?.text ?? "")).options, text) : null;
  if (picked && !settles(actionOf(picked.option).kind)) conclude(p, root.id, { text: picked.line, at, from: q.id });
  return { q, ring, root: now, short, whole, says };
}

/** What each Make turn asks the PM (T105, T251), after "Make an idea from Q3: " / "Make a task from Q3: ". */
const ASK = {
  idea: (id, from = "your last answer") => `write one To do idea from ${from} in this thread, in the designer's voice, one to three sentences. `
    + `Reply with only the idea's text: no preamble, no quotes, no offer. Don't queue or start anything: the board adds your reply to To do, linked to ${id}, and the designer edits it there.`,
  task: (id, from = "your last answer") => `write one task from ${from} in this thread, in the designer's voice, one to three sentences: what to do, and where. `
    + `Reply with only the task's text: no preamble, no quotes, no offer. Don't queue or start anything: the board adds your reply to Queued, linked to ${id}, as a card the designer queued; the usual rules about Queued apply.`,
  // Make a study (T406): a task whose result is a page, queued as research
  study: (id, from = "your last answer") => `write one study from ${from} in this thread, in the designer's voice, one to three sentences: what to find out, and from what. Start it with "Study:"; it publishes a page, no code. `
    + `Reply with only the study's text: no preamble, no quotes, no offer. Don't queue or start anything: the board adds your reply to Queued, linked to ${id}, as a research card the designer queued; the usual rules about Queued apply.`,
};
/** What a Make turn's label calls the card. */
const NOUN = { idea: "an idea", task: "a task", study: "a study" };

/** Make an idea (T105, D-T105) or Make a task (T251, `make` "task"): asks the PM for one To do idea, or one Queued task,
 *  written from thread `id`'s last answer. The question's own text is a short label (the board never shows it); the
 *  PM's reply becomes the card (settleIdeas). A turn of that kind older than WRITING_MS with no answer is given up
 *  (dismissed) when it's asked again. Returns { q, ring, root } or { error }.
 *  `option` (T646): the answer's option the designer picked to make it ("Task: rewrite T370…"), one of that answer's
 *  Options; the card is written from its words, and the turn keeps it (`option`) and the answer it was picked on (`on`).
 *  A chat (`brainstorm`) makes one of each kind until the designer's next message in it (T1053), whatever page or phone
 *  asks: a second is refused, naming the card. Each of an answer's options of that kind still makes its own. */
export function addMake(p, ids, id, make, at = new Date().toISOString(), option = "", pick = {}) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { why, root } = threadRefusal(qs, answers, id, make);
  if (why) return { error: why };
  if (root.featurePick && !askerOn(p)) return { error: "Enable the read-only asker to continue this Feature." };
  if (writing(qs, answers, root.id, Date.parse(at), make)) return { error: `${root.id}'s ${make} is being written` };
  // a brainstorm's Make (T339) may name any answered question in it: the card is made from that answer, and listed on it
  const from = root.brainstorm && id !== root.id && answers[id] && threadOf(qs, root.id).some(x => x.id === id) ? id : "";
  // the picked option (T646): it must be one of the options of the answer it's made from
  const on = from || lastOf(qs, root.id).id;
  const options = option ? parseOptions(String(answers[on]?.text ?? "")).options : [];
  const k = options.indexOf(option);
  if (option && k < 0) return { error: `That option isn't one of ${on}'s` };
  if (option && settles(actionOf(option).kind)) return { error: `Option ${letterOf(k)} of ${on} makes no card` };
  // one card per option (T646): an option already made (or being made) on that answer isn't made again, whatever the page
  // shows (a second tab, a stale page)
  const stands = standingIn(p);
  const done = option ? picksOf(qs, answers, root.id, Date.parse(at), stands).find(x => x.on === on && x.option === option) : null;
  if (done) return { error: done.card ? `Option ${letterOf(k)} of ${on} is already made into ${NOUN[done.make].replace(/^an? /, "")} ${done.card}` : `Option ${letterOf(k)} of ${on} is being made` };
  // (an option is a thing of its own: `done` above is its one card)
  const copy = root.brainstorm && !option ? madeSince(qs, answers, root.id, make, Date.parse(at), stands).at(-1) : null;
  if (copy) return { error: copy[MAKES[make].made] ? `${root.id} already made ${make} ${stands(root.id, make, copy[MAKES[make].made])}: write a new message in the chat to make another` : `${root.id}'s ${make} is being written` };
  const stale = unsettled(qs, answers, root.id, make);
  if (stale.length) writeJson(p.questions, qs.map(x => (stale.includes(x) ? { ...x, dismissed: at } : x)));
  const label = `Make ${NOUN[make]} from ${root.id}`;
  const answer = from ? `your answer that begins "${String(answers[from].text ?? "").replace(/\s+/g, " ").slice(0, 120)}"` : undefined;
  const picked = option ? `option ${letterOf(k)} of ${answer ?? "your last answer"}, which the designer picked ("${workerOf(actionOf(option).words).words}"),` : answer;
  const plain = `${label}: ${ASK[make](root.id, picked)}`;
  const ring = `${plain}\n\nThe thread, oldest first:\n\n${threadText(p, qs, answers, root.id)}`;
  // its session is told what its side threads brought back that it hasn't been given (T869)
  const short = `${broughtNews(p, qs, answers, root.id)}${plain}`;
  return { q: addQuestion(p, ids, label, at, [], "", { [MAKES[make].turn]: root.id, ...(Object.keys(pick).length ? { taskPick: pick } : {}), ...(from ? { from } : {}), ...(option ? { option, on } : {}) }), ring, root, short, plain };
}
/** What a `Study:` option, or Make a study with none, asks a discovery worker for (T1042), as addMake checks a card's: `id` the
 *  answered question the press names. { root, on, ask, kind, title, words } or { error }. The option's words are what is made:
 *  a prototype when they say so, else research. */
export function studyAsk(p, id, option = "", at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers), { why, root } = threadRefusal(qs, answers, id, "study");
  if (why) return { error: why };
  const thread = threadOf(qs, root.id), on = id !== root.id && answers[id] && thread.some(x => x.id === id) ? id : lastOf(qs, root.id).id;
  const k = option ? parseOptions(String(answers[on]?.text ?? "")).options.indexOf(option) : -1, { kind, words } = actionOf(option), runs = standingRuns(p, runsOf(p));
  if (option && (k < 0 || kind !== "study")) return { error: `That isn't a study option of ${on}'s` };
  const done = option && picksOf(qs, answers, root.id, Date.parse(at), standingIn(p), runs).find(x => x.on === on && x.option === option);
  if (done) return { error: `Option ${letterOf(k)} of ${on} is ${done.run && done.writing ? "being made" : "used"} already` };
  const copy = !option ? studiedSince(qs, root.id, runs).at(-1) : null;
  if (copy) return { error: isLive(copy) ? "That study is being made already" : `This chat already made “${copy.title}”: write a new message in the chat to make another` };
  // (a worker's name an older answer gave its option is a build worker's: the words are what count)
  const about = String(root.text).split("\n")[0].slice(0, 100), said = fold(workerOf(words).words);
  return option
    ? { root, on, ask: `${on}#${letterOf(k)}`, kind: /\b(prototype|mock-?up)/i.test(said) ? "prototype" : "research", title: said.length > 100 ? `${said.slice(0, 99).trimEnd()}…` : said, words: said }
    : { root, on, ask: `${on}#study`, kind: "research", title: about, words: `A study of what this chat is about: ${about}` };
}
/** An answer's option that parks or drops its idea, or on an old answer decides it (T858), as the press names it: `on` the answered question in
 *  idea `id`'s thread, `option` its whole text. { root, kind, words, on, option } when it can be used, or { error }: it
 *  must be one of the thread's last answer's options, with no reply due since, of such a kind, and not used before (a
 *  second press, a stale page). */
export function settleOption(p, id, on, option) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const root = qs.find(q => q.id === id && !q.followUp && !makeOf(q));
  if (!root || root.dismissed) return { error: `no idea ${id} on this board` };
  if (!threadOf(qs, id).some(q => q.id === on) || !answers[on]) return { error: `${on || "That"} isn't an answer in ${id}` };
  const k = parseOptions(String(answers[on].text ?? "")).options.indexOf(option), { kind, words } = actionOf(option);
  if (k < 0) return { error: `That option isn't one of ${on}'s` };
  if (!settles(kind)) return { error: `Option ${letterOf(k)} of ${on} doesn't park, drop or decide the idea` };
  if (settledBy(root).some(x => x.on === on && x.option === option)) return { error: `Option ${letterOf(k)} of ${on} is used already` };
  if (lastOf(qs, id).id !== on) return { error: `${id} has gone on since ${on}: use its last answer` };
  return { root, kind, words: fold(words), on, option };
}
/** The options used on idea `root` that settled it (T858), as picks: { on, option, make, at }. */
const settledBy = (root) => (Array.isArray(root?.picked) ? root.picked : []);
/** Marks one used, on its thread's first question, so its row says what it did and is never pressed again. */
export function markSettled(p, id, { on, option, kind }, at = new Date().toISOString()) {
  writeJson(p.questions, list(p.questions).map(q => (q.id === id && !q.followUp ? { ...q, picked: [...settledBy(q), { on, option, make: kind, at }] } : q)));
}

/** The model picked in idea `id`'s chat (T900: one of the asker's CHAT_MODELS), on its thread's first question. */
export const setChatModel = (p, id, model) => writeJson(p.questions, list(p.questions).map(q => (q.id === id && !q.followUp ? { ...q, chatModel: model } : q)));

export const addMakeIdea = (p, ids, id, at) => addMake(p, ids, id, "idea", at);

/** A Make a study reply as its card's text (T406): it says it is a study, so the member's start prompt treats it as one
 *  (previews isStudy reads the card's text); "Study: " goes in front of one that doesn't. */
const asStudy = (make, text) => (make === "study" && text && !/\bstud(y|ies)\b/i.test(text) ? `Study: ${text}` : text);

/** A preamble line before the idea: a whole line that only leads in ("Here's the idea:", "The idea:", "Idea:") or a bare
 *  "Sure." / "Okay,". Never an ordinary first line ("The idea is to…", "OK files should…") or one leading into a list. */
const PREAMBLE = /^(?:(?:here(?:'s| is)(?: the (?:idea|line|conclusion))?|the idea|idea)\s*:|(?:sure|ok(?:ay)?)\s*[.,!:]?)\s*$/i;
/** An offer line after it, the doorbell's /ask frame asks for one when an action would follow: only offer phrasing
 *  ("Want me to queue it?", "Shall I start it?", "Let me know…"), never any line ending in "?" (an idea can end on a question). */
const OFFER = /^(?:want me to|shall i|should i|let me know|say the word|i can (?:queue|start|add)|if you(?:'d| would)? like)\b.*$/i;
/** A Make an idea reply as the idea's text: trimmed, a preamble line before it and an offer line after it dropped (only
 *  when other lines are left), a wrapping pair of quotes taken off; "" when nothing is left. */
export function ideaText(t) {
  const lines = String(t ?? "").replace(/\r/g, "").trim().split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 1 && PREAMBLE.test(lines[0].replace(/[*_]/g, ""))) lines.shift();
  if (lines.length > 1 && OFFER.test(lines.at(-1).replace(/[*_]/g, ""))) lines.pop();
  return lines.join("\n").replace(/^(["“'])([\s\S]*)(["”'])$/, "$2").trim();
}

/**
 * The Make turns the doorbell has answered become their cards (T105, T251): a Make an idea reply is added to To do, a
 * Make a task reply to the end of Queued (next.json), each linked to the thread's first question (`question`, with that
 * question's images still on disk), which is archived and linked to it (`idea`, `task`), as Make an idea did (T69). An
 * empty or overlong reply, or a thread no longer open for one, makes nothing: the turn is marked `failed` and the thread
 * is left as it was, its button offered again. Run by the server before it reads the state (state.mjs), so the reply
 * never shows as an answer. `ring` gets the bell lines for the tasks queued (a "next" line each, as the designer's
 * Queue rings), so the PM hears of them as of any queued card. Returns the cards made. The cards are made in one hold of
 * the queue's lock (T896); one held too long leaves the turns for the next look.
 */
export function settleIdeas(p, at = new Date().toISOString(), ring = () => {}) {
  // the asker's tasks never stop the board's look: a held lock or a failure leaves them for the next one (round 1)
  try { settleTasks(p); } catch {}
  try { settleCardAnswers(p); } catch {}
  const answers = answersOf(p.questionAnswers);
  // (a Summarize turn, T508, is a draft the designer edits and saves, never a card)
  const dueOf = (qs) => qs.filter(q => makeOf(q) && !q.makeConcept && !q.dismissed && !madeAny(q) && !q.failed && typeof answers[q.id]?.text === "string");
  if (!dueOf(list(p.questions)).length) return [];
  // the cards ring in the same hold, those made before one that throws too: `next unqueue` tells the designer's card by
  // its bell line
  try {
    return withQueueLock(path.dirname(p.next), () => {
      const bells = [], qs = list(p.questions);
      try { return makeCards(p, at, qs, dueOf(qs), answers, bells); }
      finally { if (bells.length) ring(bells); }
    });
  } catch (e) { if (!(e instanceof QueueBusy)) throw e; }
  return [];
}

/** settleIdeas' cards: one for each turn of `due` in `qs`, its bell line added to `bells`. */
function makeCards(p, at, qs, due, answers, bells) {
  const made = [];
  for (const turn of due) {
    const make = turn.makeIdea ? "idea" : turn.makeTask ? "task" : "study", { made: field } = MAKES[make];
    const text = asStudy(make, ideaText(answers[turn.id].text));
    const root = byId(qs, makeOf(turn));
    // open: not dismissed or closed (T858), not made into this kind yet, and not archived unless a Make of the other kind archived it;
    // a brainstorm (T339): not dismissed or archived, any number made
    const open = root && !root.dismissed && !root.closed && (root.brainstorm ? !root.archived : !root[field] && (!root.archived || madeAny(root)));
    if (!text || text.length > IDEA_MAX || !open) { qs = qs.map(x => (x.id === turn.id ? { ...x, failed: at } : x)); continue; }
    const images = (Array.isArray(root.images) ? [...new Set(root.images)] : []).filter(i => typeof i === "string" && fs.existsSync(path.join(p.data, i))).slice(0, 4);
    // a study (T406) is queued as research, so its member's start prompt carries the studies index (previews isStudy)
    // a task's or (T782) a study's pick: the one sent with the press, or the worker its option named
    // never Fable (New task's only, D-T562fable): the make path refuses one, so one here was written by hand, and the card
    // queues with no pick
    const sent = make !== "idea" && turn.taskPick && !/^(claude-)?fable/i.test(String(turn.taskPick.model ?? "").trim()) ? turn.taskPick : null;
    const { agent, model, effort } = sent || {};
    const pick = { ...(agent ? { agent } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    const line = { at, text, question: root.id, ...pick, ...(agent && sent.agentBy === "designer" ? { agentBy: "designer" } : {}), ...(model && sent.modelBy === "designer" ? { modelBy: "designer" } : {}), ...(make === "study" ? { category: "research" } : {}), ...(images.length ? { images } : {}) };
    const file = make === "idea" ? p.todo : p.next;
    writeJson(file, [...list(file), line]);
    const numbered = numberAll(p)[make === "idea" ? "todo" : "next"];
    const id = numbered.findLast(x => x.question === root.id && x.at === at)?.id;
    // a question is archived, linked to the card; a brainstorm stays open, each card made listed (`ideas`, `tasks`)
    const many = field === "study" ? "studies" : field + "s";
    // (on the answered question it came from, `from`, else the brainstorm's first)
    const listed = (x) => (id ? { ...x, [many]: [...(Array.isArray(x[many]) ? x[many] : []), id] } : x);
    const on = root.brainstorm ? (qs.find(x => turn.from && x.id === turn.from && x.followUp === root.id) ?? root) : null;
    qs = qs.map(x => (x === on ? listed(x) : x === root ? (root.brainstorm ? x : { ...x, archived: x.archived ?? at, ...(id ? { [field]: id } : {}) }) : x.id === turn.id ? { ...x, ...(id ? { [field]: id } : {}), archived: at } : x));
    made.push(id);
    if (id) hadAtDone(p, root.id, turn.id, id);
    // a Make that comes back after its idea was parked or dropped (T590): its card stays on the idea, as Park keeps the
    // queued ones (actions.mjs idea-park), offered back at Pick up; never in Queued, and no `next` ring
    if (make !== "idea" && id && keptOn(p, root.id, id)) continue;
    if (make !== "idea") bells.push({ kind: "next", text, ...pick, ...(id ? { id } : {}), question: root.id, ...(make === "study" ? { study: true } : {}), ...(images.length ? { images: images.map(i => path.join(p.data, i)) } : {}) });
  }
  if (due.length) writeJson(p.questions, qs);
  return made;
}

/** Card `id`, made by Make turn `turn`, counted with what idea `root` had at its Done when that turn was going then (T1027:
 *  ideas.json `done.makes`), so it doesn't bring the idea back. */
function hadAtDone(p, root, turn, id) {
  const file = path.join(p.data, "ideas.json"), marks = readJson(file, {}), done = marks?.[root]?.done;
  if (!done?.makes?.includes(turn)) return;
  const { makes, ...rest } = done, left = makes.filter(x => x !== turn);
  writeJson(file, { ...marks, [root]: { ...marks[root], done: { ...rest, cards: [...(rest.cards ?? []), id], ...(left.length ? { makes: left } : {}) } } });
}

/** Moves card `id` out of Queued onto idea `root`'s mark (ideas.json `cards`) when that idea is parked or dropped
 *  (T590); true when it did. */
function keptOn(p, root, id) {
  const file = path.join(p.data, "ideas.json"), marks = readJson(file, {});
  const m = marks && typeof marks === "object" && !Array.isArray(marks) ? marks[root] : null;
  if (!m?.parked && !m?.dropped) return false;
  const next = list(p.next), card = next.find(c => c.id === id);
  if (!card) return false;
  writeJson(p.next, next.filter(c => c !== card));
  writeJson(file, { ...marks, [root]: { ...m, cards: [...(Array.isArray(m.cards) ? m.cards : []).filter(c => c.id !== id), card] } });
  return true;
}

/**
 * The asker's tasks (T442, asker.mjs `Make a task:`) moved to To do: the board is todo.json's one writer, so the asker
 * leaves them in asker-tasks.jsonl and this pass, run with settleIdeas before each look, appends them, parked, as
 * { at, text, question: <Ask thread> } or { at, text, from: <card> }, and empties the file under the asker's lock, so
 * each lands once. An Ask thread's session moves to the card it made, so the card's chat starts with the thread.
 * The file is emptied straight after the To do write, still under the lock, so a failure after it (the numbering) can't
 * add a task twice; a lock another run holds leaves them for the next look rather than wait (round 1).
 * Returns the cards made. `number` is numberAll (the tests stub it).
 */
export function settleTasks(p, { number = numberAll } = {}) {
  if (!fs.existsSync(tasksFile(p)) || lockHeld(p)) return [];
  const made = takeTasks(p, (tasks) => {
    const ok = tasks.filter(t => typeof t?.text === "string" && t.text.trim() && t.text.trim().length <= IDEA_MAX && typeof t.at === "string");
    if (!ok.length) return [];
    const line = (t) => ({ at: t.at, text: t.text.trim(), ...(t.card ? { from: String(t.card) } : t.thread ? { question: String(t.thread) } : {}) });
    // one hold of the queue's lock (T896); a busy one throws before anything is written, so they wait for the next look
    const todo = withQueueLock(path.dirname(p.todo), () => {
      writeJson(p.todo, [...list(p.todo), ...ok.map(line)]);
      fs.rmSync(tasksFile(p), { force: true });
      return number(p).todo;
    });
    return ok.map(t => ({ id: todo.findLast(x => x.at === t.at && x.text === t.text.trim())?.id, thread: t.card ? "" : String(t.thread ?? "") })).filter(x => x.id);
  });
  // after the lock is let go: the move takes it again
  for (const m of made) if (m.thread) rekeySession(p, m.thread, m.id);
  return made.map(m => m.id);
}

/**
 * The PM's answers to cards the designer queued and the PM took off unstarted (T571 (c), `ringmaster next unqueue
 * --answer`, asker.mjs answerCard: asker-asks.jsonl's `answer-card` lines) become answered Ask threads: the question "Your
 * card <id>: <its text>", `cardAnswer` the card and `at` the line's time (so each line makes one; never `about`, which
 * marks an Assess: the board would label it one, the asker wouldn't count it the designer's, and the card back in To do
 * would show it as its assessment), the PM's answer in
 * question-answers.json. Answered and not yet read, it shows in Your work with the unread dot like any answer. The
 * answer is written before the question, both under the asker's lock, so neither the asker nor the doorbell ever sees
 * the question unanswered. A held lock leaves them for the next look. Returns the questions made. `number` is numberAll.
 */
export function settleCardAnswers(p, { number = numberAll } = {}) {
  if (!p.data || lockHeld(p)) return [];
  const due = (qs) => asks(p).filter(l => l?.kind === "answer-card" && typeof l.id === "string" && l.id && typeof l.answer === "string" && l.answer.trim() && typeof l.at === "string"
    && !qs.some(q => q?.cardAnswer === l.id && q.at === l.at));
  if (!due(list(p.questions)).length) return [];
  return withLock(p, () => {
    const lines = due(list(p.questions));
    if (!lines.length) return [];
    const { ids } = number(p);
    const made = [];
    for (const l of lines) {
      const id = `Q${nextQ(p, ids)}`;
      writeJson(p.questionAnswers, { ...answersOf(p.questionAnswers), [id]: { at: l.at, text: l.answer.trim() } });
      made.push(addQuestion(p, ids, `Your card ${l.id}: ${String(l.text ?? "").trim() || "(no text)"}`, l.at, [], "", { cardAnswer: l.id }).id);
    }
    return made;
  });
}

/** What the model is doing on unanswered turn `q` (T899, the asker's stream file): { activity }, or {} before its first
 *  event, after a call that failed, and once the file is older than a call may run (a dead job's). An open page hears each
 *  change over the socket; this is for one opened meanwhile. */
function activityOn(p, q, now) {
  if (!p.name || !/^Q\d+$/.test(q.id)) return {};
  const s = readJson(streamFile(p, q.id), null);
  return typeof s?.text === "string" && s.text && now - Date.parse(s.at) < CALL_MS ? { activity: s.text } : {};
}

/** The questions the board shows, oldest first, each with its answer when it has one: the list and the archive (an
 *  archived one is marked). A dismissed one never shows; a done one (T49's Done) leaves after a day unless archived.
 *  A thread (T105) shows as its first question: its responses under it (`thread`, each with its answer), and
 *  `writing` (when it was asked) while a Make an idea turn on it is being written, `writingTask` while a Make a task
 *  turn is (T251); on a chat `madeSince`, the newest card of each kind made since the designer's last message (T1053); `asking` while the asker waits on the PM's reply to its ask on the thread (T444). */
export function questionsFor(p, now = Date.now()) {
  const answers = answersOf(p.questionAnswers), marks = marksOf(p), stands = standingIn(p), runs = p.data ? runsOf(p) : [], standing = standingRuns(p, runs);
  const all = list(p.questions).filter(q => q && typeof q.id === "string" && typeof q.text === "string");
  // the asker asking the PM on a thread (T444): an open ask (no reply yet, under ASK_WAIT_MS) names its thread's first question
  const asking = new Set(p.data ? openAsks(p, now).map(a => a.thread || a.id) : []);
  const guideOn = (q, a, guides) => {
    if (a.guide.discarded) return a.guide;
    const digest = guideDigest(a), queued = queuedAt(guides, q.id, digest);
    return { ...a.guide, digest, ...(queued ? { queued } : {}) };
  };
  const shown = (q, guides) => {
    const a = answers[q.id];
    return a && typeof a.text === "string" ? { ...q, answer: { at: a.at, text: a.text, ...(a.by === "board" ? { by: a.by } : {}), ...(typeof a.name === "string" && typeof a.stand === "string" ? { name: a.name, stand: a.stand } : {}), ...(typeof a.found === "string" ? { found: a.found } : {}), ...(a.guide ? { guide: guideOn(q, a, guides) } : {}) } } : { ...q, ...activityOn(p, q, now) };
  };
  return all
    .filter(q => !q.followUp && !makeOf(q))
    .filter(q => !q.dismissed)
    .filter(q => q.archived || q.unarchived || !q.done || now - Date.parse(q.done) < KEEP_DONE_MS)
    .map(q => {
      const thread = threadOf(all, q.id).slice(1).map(t => shown(t, marks[q.id]?.guides)), w = writing(all, answers, q.id, now), wt = writing(all, answers, q.id, now, "task"), ws = writing(all, answers, q.id, now, "study");
      // a Brainstorm's reviews (T507), each with its result once back, and its jobs' spend
      const running = q.brainstorm ? jobsOf(q, answers, now).running : null;
      const jobs = q.brainstorm && (q.reviews?.length || q.jobLimit) ? { reviews: reviewsOf(q, answers).map(r => (r.id === running?.id ? { ...r, running: true } : r)), jobs: (({ running: _, ...j }) => j)(jobsOf(q, answers, now)) } : {};
      // its concept drafts (T508)
      const concepts = q.brainstorm && summariesOf(all, q.id).length ? { concepts: conceptsOf(all, answers, q, readSaves(p), now) } : {};
      const picks = picksOf(all, answers, q.id, now, stands, standing);
      const since = q.brainstorm ? Object.fromEntries(KINDS.flatMap(k => { const card = madeSince(all, answers, q.id, k, now, stands).findLast(t => t[MAKES[k].made])?.[MAKES[k].made]; return card ? [[k, stands(q.id, k, card)]] : []; })) : {};
      const sides = sideThreads(marks[q.id], answers, now); // its side threads (T869)
      const { picked: _p, ...first } = shown(q, marks[q.id]?.guides); // its used options go out as `picks`
      // what discovery workers make or made here (T1042); its page, once there is one, is listed with the idea's studies
      const work = runs.filter(r => chatOf(r) === q.id).map(({ id, ask, kind, title, name, round, state, at, startedAt, endedAt, full, why, url, note, pressed }) => ({ id, ask, kind, title, name, round, state, at, ...(pressed ? { pressed } : {}), ...(startedAt ? { startedAt } : {}), ...(endedAt ? { endedAt } : {}), ...(full ? { full } : {}), ...(why ? { why } : {}), ...(url ? { url } : {}), ...(note ? { note } : {}) }));
      return { ...first, ...(work.length ? { work } : {}), ...jobs, ...concepts, ...(thread.length ? { thread } : {}), ...(sides.length ? { sides } : {}), ...(picks.length ? { picks } : {}), ...(Object.keys(since).length ? { madeSince: since } : {}), ...(studiedSince(all, q.id, standing).length ? { studySince: true } : {}), ...(w ? { writing: w.at } : {}), ...(wt ? { writingTask: wt.at } : {}), ...(ws ? { writingStudy: ws.at } : {}), ...(asking.has(q.id) ? { asking: true } : {}) };
    });
}

/** What names a guide's words as they are (T1030): a press on it carries the one its page showed. */
export const guideDigest = (a) => crypto.createHash("sha256").update(guideText(a)).digest("hex").slice(0, 16);

/** An answer's option that makes a `make`, when it has just the one (T1053), or undefined. */
const onlyOption = (text, make) => { const of = parseOptions(String(text ?? "")).options.filter(o => actionOf(o).kind === make); return of.length === 1 ? of[0] : undefined; };

/** The options picked on thread `id`: those that settled its idea (T858, settledBy), and those that make a card (T646), each { on (the answer's question), option, make, at } with
 *  `card` once made or `writing` while it's being written; one that failed or was given up isn't one: its row is offered
 *  again; nor, in a chat, one whose card no longer stands (T1053, `stands`: standingIn's). A chat's Make pressed on its
 *  button counts as its answer's only option of that kind, so that option isn't offered as well. */
function picksOf(qs, answers, id, now, stands, runs = []) {
  const root = qs.find(q => q.id === id && !q.followUp);
  // a study a discovery worker makes (T1042, `runs`: standingRuns'), by an option or by the button
  const made = runs.filter(r => chatOf(r) === id).map(r => { const on = r.on ?? /^(.+)#study$/.exec(r.ask)?.[1]; return { ...r, on, option: r.option ?? (on && onlyOption(answers[on]?.text, "study")) }; }).filter(r => r.option).map(r => ({ on: r.on, option: r.option, make: "study", at: r.at, run: r.id, ...(isLive(r) ? { writing: true } : {}) }));
  return [...settledBy(root), ...made, ...qs.filter(t => (t.option || root?.brainstorm) && makeOf(t) === id && !t.dismissed && !t.makeConcept).flatMap(t => {
    const make = t.makeIdea ? "idea" : t.makeTask ? "task" : "study", made = t[MAKES[make].made], card = made && root?.brainstorm ? stands(id, make, made) : made;
    const on = t.on ?? t.from ?? threadOf(qs.slice(0, qs.indexOf(t)), id).at(-1)?.id, option = t.option ?? onlyOption(answers[on]?.text, make);
    if (!option) return [];
    // (in a chat one just answered is still being written, until its card lands: T1053)
    const live = !made && !t.failed && (answers[t.id] ? !!root?.brainstorm : now - Date.parse(t.at) < WRITING_MS);
    return card || live ? [{ on, option, make, at: t.at, ...(card ? { card } : { writing: true }) }] : [];
  })];
}

/* ---------------- a Brainstorm's jobs (T507): the Fable review ---------------- */

/** A Brainstorm's jobs and their caps (T507, from T506's Fable cost read: a review's median $1.48, p90 $3.34): each
 *  review is capped at `cap` dollars (or what's left of the Brainstorm's `limit`, if less); Start is refused once less
 *  than `floor` is left; Raise adds `raise` to that Brainstorm's limit. `ms`: how long a review may run before its row
 *  stops saying it runs (the asker's call limit, REVIEW_CALL_MS, and two minutes). */
export const JOBS = { cap: 4, limit: 10, floor: 1, raise: 10, ms: 32 * 60_000 };

/** Dollars as the board says them: "$0.84", "$10". */
export const dollars = (n) => "$" + (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toFixed(2));

/** Brainstorm `root`'s reviews (its `reviews`: { id, at, cap }), each with its result from question-answers.json (the
 *  asker's file: { at, text, kind: "review", model, cost, ms, stopped?, failed? }) once it has one. */
const reviewsOf = (root, answers) => (Array.isArray(root.reviews) ? root.reviews : []).filter(r => r && typeof r.id === "string").map(r => {
  const a = answers[r.id];
  return a && typeof a.text === "string" ? { ...r, answer: { at: a.at, text: a.text, model: a.model, cost: Number(a.cost) || 0, ms: Number(a.ms) || 0, ...(a.stopped ? { stopped: a.stopped } : {}), ...(a.failed ? { failed: true } : {}) } } : r;
});

/** A Brainstorm's spend on jobs: { spent (the finished reviews' real cost), limit, left, running (the review still
 *  running, or null: one with no result, started under JOBS.ms ago) }. */
export function jobsOf(root, answers, now = Date.now()) {
  const reviews = reviewsOf(root, answers);
  const spent = Math.round(reviews.reduce((s, r) => s + (r.answer?.cost ?? 0), 0) * 100) / 100;
  const limit = Number(root.jobLimit) > 0 ? Number(root.jobLimit) : JOBS.limit;
  const running = reviews.find(r => !r.answer && now - Date.parse(r.at) < JOBS.ms) ?? null;
  return { spent, limit, left: Math.max(0, Math.round((limit - spent) * 100) / 100), running };
}

/** What the review is asked: the thread so far, then the brief (T507). */
export const REVIEW_ASK = "This is a Fable review, a background job the designer started from this Brainstorm; it isn't a turn in the thread. "
  + "Argue against this idea: weaknesses, risks, what's missing, what to cut. Plain words, under 400 words; cite file:line where code matters. "
  + "Read what bears on it first. No Options block, no `Make a task:` line, no `Ask the PM:` line: reply with the review only.";

/** The thread as a review reads it: each question and its answer, with the reviews that came back between them. */
function reviewText(p, qs, answers, root) {
  const done = reviewsOf(root, answers).filter(r => r.answer);
  return [threadText(p, qs, answers, root.id), ...done.map(r => `An earlier Fable review (${r.answer.at}):\n${r.answer.text}`)].join("\n\n");
}

/** Why brainstorm `id` can't start a review now, or "": it must be open, have no review running, and have at least
 *  JOBS.floor left of its limit (then the refusal shows the total, "$9.40 of $10 spent"). { why, root, jobs }. */
function reviewRefusal(qs, answers, id, now) {
  const { root, error } = openBrainstorm(qs, id);
  if (error) return { why: error };
  const jobs = jobsOf(root, answers, now);
  if (jobs.running) return { why: `A Fable review is running on ${root.id} already`, root, jobs };
  if (jobs.left < JOBS.floor) return { why: `${dollars(jobs.spent)} of ${dollars(jobs.limit)} spent on ${root.id}'s jobs: raise its limit to start another`, root, jobs, over: true };
  return { why: "", root, jobs };
}

/**
 * Start a job → Fable review on brainstorm `id` (T507): the review is listed on its first question (`reviews`: { id:
 * "<Qn>-R<k>", at, cap }), its cap the least of JOBS.cap and what's left of the Brainstorm's limit. Returns { job, review }
 * (job: core/asker.mjs's, `kind: "review"`) or { error }.
 */
export function startReview(p, id, at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { why, root, jobs } = reviewRefusal(qs, answers, id, Date.parse(at));
  if (why) return { error: why };
  const had = Array.isArray(root.reviews) ? root.reviews : [];
  const review = { id: `${root.id}-R${had.length + 1}`, at, cap: Math.min(JOBS.cap, jobs.left) };
  writeJson(p.questions, qs.map(x => (isRoot(x, root.id) ? { ...x, reviews: [...had, review] } : x)));
  return { review, job: { id: review.id, thread: root.id, kind: "review", cap: review.cap, text: `${reviewText(p, qs, answers, root)}\n\n${REVIEW_ASK}` } };
}

/**
 * Raise a Brainstorm's job limit (T507), from Start's refusal: JOBS.raise more, logged in decided.md as a decide's answer
 * (R-<Qn>-<k>, under the feature its cards' newest line is, else "Brainstorms", as Close's line). Refused while there's
 * still JOBS.floor left (nothing to raise for). Returns "" or why not.
 */
export function raiseJobLimit(p, id, at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers), { root, error } = openBrainstorm(qs, id);
  if (error) return error;
  const jobs = jobsOf(root, answers, Date.parse(at));
  if (jobs.left >= JOBS.floor) return `${root.id} has ${dollars(jobs.left)} of its ${dollars(jobs.limit)} left`;
  const to = jobs.limit + JOBS.raise, k = (Number(root.jobRaises) || 0) + 1;
  const cards = threadOf(qs, root.id).flatMap(x => ["ideas", "tasks", "studies"].flatMap(f => (Array.isArray(x[f]) ? x[f] : [])));
  record({ id: `R-${root.id}-${k}`, date: localIso(new Date(at)).slice(0, 10), title: `Raise ${root.id}'s job limit (${dollars(jobs.spent)} of ${dollars(jobs.limit)} spent)`, answer: `Raised to ${dollars(to)}` },
    featureOf(cards, p.ledger, "Brainstorms"), undefined, p.ledger);
  writeJson(p.questions, list(p.questions).map(x => (isRoot(x, root.id) ? { ...x, jobLimit: to, jobRaises: k } : x)));
  return "";
}

/* ---------------- Summarize to doc (T508): a Brainstorm's concept ---------------- */

/** What a Summarize turn asks the Brainstorm's session: the concept, in the knowledge base's shape (core/knowledge.mjs;
 *  private/knowledge/ideas.md is the model), dated `date`, naming the Brainstorm `id`. */
export const SUMMARY_ASK = (id, date) => `Summarize to doc: write this Brainstorm up as one concept for the project's knowledge base, the designer's own view of what was worked out here. `
  + `Plain words, written for the designer first and agents second. Words only: no code, no file paths or file:line, no tables, no images. At most about 1,500 tokens (about 1,000 words); shorter is better. `
  + `Pick its type: mechanic (how something in the game or the product works), study (something found out) or tool (a tool or a way of working). `
  + `Reply with only the concept, in exactly this shape, with nothing before or after it: no preamble, no Options block, no \`Make a task:\` line, no \`Ask the PM:\` line, no \`Kind:\` line.\n\n`
  + `---\ntype: <mechanic, study or tool>\n---\n\n# <A short title>\n\n## What it is\n\n<what it is and how it works, as agreed>\n\n## Why\n\n<the problem and the reasons>\n\n## Still open\n\n<what isn't settled yet, as a short list>\n\n## Changes\n\n- ${date} · ${id} · created from the Brainstorm`;

/** A Brainstorm's Summarize turns (`makeConcept` naming it), oldest first. */
const summariesOf = (qs, id) => qs.filter(q => q.makeConcept === id && !q.dismissed);

/**
 * Summarize to doc on brainstorm `id` (T508): a turn on its own session (as a Make is, `makeConcept` naming the
 * Brainstorm) asking for the concept; its answer is the draft, shown in the thread with Edit and Save, never a card.
 * Refused while the thread waits on an answer or another summary is being written. Returns { q, ring, root, short } or
 * { error }.
 */
export function addSummary(p, ids, id, at = new Date().toISOString(), dry = false) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { root, error } = openBrainstorm(qs, id);
  if (error) return { error };
  if (root.featurePick && !askerOn(p)) return { error: "Enable the read-only asker to continue this Feature." };
  const last = lastOf(qs, root.id);
  if (!answers[last.id]) return { error: `${root.id}'s thread is waiting on its answer (${last.id})` };
  if (summariesOf(qs, root.id).some(q => !answers[q.id] && Date.parse(at) - Date.parse(q.at) < WRITING_MS)) return { error: `${root.id}'s concept is being written` };
  if (dry) return {}; // checked, and nothing written
  const label = `Summarize ${root.id} to doc`;
  // the Fable reviews (T507) back since the designer's last turn: the session hasn't seen them
  const since = Date.parse(last.at);
  const fresh = reviewsOf(root, answers).filter(r => r.answer && Date.parse(r.answer.at) > since).map(r => `A Fable review the designer started came back:\n${r.answer.text}`).join("\n\n");
  const asked = (news) => `${label}. ${fresh ? `${fresh}\n\n` : ""}${news}${SUMMARY_ASK(root.id, localIso(new Date(at)).slice(0, 10))}`;
  // and what its side threads brought back that it hasn't been given (T869); a fresh session's prompt has them already (`plain`)
  const short = asked(broughtNews(p, qs, answers, root.id)), plain = asked("");
  const ring = `${label}. The thread so far, oldest first:\n\n${reviewText(p, qs, answers, root)}\n\n${SUMMARY_ASK(root.id, localIso(new Date(at)).slice(0, 10))}`;
  return { q: addQuestion(p, ids, label, at, [], "", { makeConcept: root.id }), ring, root, short, plain };
}

/** A Brainstorm's concept drafts as the board shows them (T508): { id, at, writing?, lost?, draft?: { at, text },
 *  slug (from its title), save?: concepts.json's entry without its text }. Once Saved, `draft.text` is the saved text. */
function conceptsOf(qs, answers, root, saves, now) {
  return summariesOf(qs, root.id).map(q => {
    const a = answers[q.id], s = saves[q.id];
    // once Saved, the designer's text (maybe edited) stands for the draft
    // draftOf adds front matter even to an empty recovery answer.
    const text = typeof a?.text !== "string" ? "" : typeof s?.text === "string" ? s.text.trim()
      : a.failed ? "" : draftOf(a.text);
    const save = s && typeof s === "object" ? (({ text: _, ...rest }) => rest)(s) : null;
    return { id: q.id, at: q.at, ...(text ? { draft: { at: a.at, text }, slug: slugOf(titleOf(text)) || slugOf(root.text) } : now - Date.parse(q.at) < WRITING_MS ? { writing: true } : { lost: true }),
      ...(save ? { save } : {}) };
  });
}

/**
 * Save on a concept draft (T508): the designer's (maybe edited) `text` saved as `slug`. Checked (the slug, the shape,
 * where the project keeps concepts), then kept in concepts.json under the draft's id ({ slug, text, question, at }) for
 * `ringmaster concept save`, which the bell asks the PM to run. Refused while that draft's last Save waits on the PM.
 * Returns { save, root, where } or { error }.
 */
export function saveConceptDraft(p, draftId, slug, text, at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const turn = qs.find(q => q.id === draftId && q.makeConcept);
  if (!turn) return { error: `no concept draft ${draftId}` };
  if (!answers[turn.id]) return { error: `${draftId} is still being written` };
  const root = byId(qs, turn.makeConcept);
  if (!root || root.dismissed) return { error: `${turn.makeConcept} was dismissed` };
  if (!SLUG.test(slug)) return { error: `"${slug}" can't be a file name: lower-case letters, digits and hyphens, starting with a letter or digit` };
  const body = String(text ?? "").replace(/\r/g, "").trim() + "\n";
  const problems = conceptProblems(body);
  if (problems.length) return { error: `The concept can't be saved yet: ${problems.join("; ")}` };
  const where = knowledgeOf(p);
  if (where.error) return { error: where.error };
  const saves = readSaves(p), had = saves[draftId];
  if (had && !had.saved && !had.branch && !had.error) return { error: `${draftId} is being saved as knowledge/${had.slug}.md` };
  const save = { slug, text: body, question: root.id, at };
  writeJson(savesFile(p), { ...saves, [draftId]: save });
  return { save, root, where };
}
