// The designer's questions from the board (T49). The board server keeps them in questions.json (Question[]: id, at,
// text, `images` when it has any (T80), `about` on an Assess question (T99: the idea it assesses); `done` once the designer dismissed the answer (T49's Done); `archived` once put away, with `idea` when it was
// made into one, and `dismissed` once removed (T69); `followUp` on a response in a thread and `makeIdea` on a Make an
// idea turn, each naming the thread's first question (T105)); the doorbell, which rings each one as an /ask turn, writes
// the turn's final reply into question-answers.json ({ Q3: { at, text } }): two files, one writer each.
// Ids come from board-ids.json's Q counter, shared with the Queued lines' Q numbers, so no two cards share one.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "../queue-lib.mjs";
import { numberAll } from "./ids.mjs";

/** A dismissed question stays in the list, muted, this long; then it leaves the board (it stays in questions.json). */
export const KEEP_DONE_MS = 24 * 60 * 60 * 1000;
/** The longest a question may be, in characters: the doorbell carries it whole into the PM's context. */
export const MAX_QUESTION = 2000;

const list = (f) => { const l = readJson(f, []); return Array.isArray(l) ? l : []; };
const answersOf = (f) => { const a = readJson(f, {}); return a && typeof a === "object" && !Array.isArray(a) ? a : {}; };

/** Adds a question, with its images (T80: paths from the data folder, already checked) when it has any, and `about`
 *  (T99: the To do idea an Assess question is on) when given; returns it (with its new id). */
export function addQuestion(p, ids, text, at = new Date().toISOString(), images = [], about = "", more = {}) {
  ids.last.Q = (ids.last.Q ?? 0) + 1;
  const q = { id: `Q${ids.last.Q}`, at, text, ...(images.length ? { images } : {}), ...(about ? { about } : {}), ...more };
  writeJson(p.ids, ids);
  writeJson(p.questions, [...list(p.questions), q]);
  return q;
}

/** Question `id` as the board shows it: the last top-level one with that id, else any. Two questions can share an id
 *  from before T214 (another project's Q105: an old follow-up and a new question); the board's actions name the top-level one. */
export const byId = (qs, id) => qs.findLast(x => x.id === id && !x.followUp && !x.makeIdea) ?? qs.find(x => x.id === id);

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
export const questionUnarchive = (p, id, at = new Date().toISOString()) => mark(p, id, ({ archived: _, ...q }) => ({ ...q, unarchived: at }));
/** An answer still waiting on the designer, in Your work and pushed: not Done, archived, unarchived or dismissed. */
export const answerOpen = (q) => !q.done && !q.archived && !q.unarchived && !q.dismissed;
/** Dismiss (T69): the answered question is removed from the board, no archive (it stays in questions.json, marked). */
export const questionDismiss = (p, id, at = new Date().toISOString()) => mark(p, id, q => ({ ...q, dismissed: q.dismissed ?? at }));

/** Why question `id` can't be made into an idea, or "": it must be answered, not dismissed, and not made into one yet. */
export function ideaRefusal(p, id) {
  const q = byId(list(p.questions), id);
  if (!q) return `no question ${id}`;
  if (!answersOf(p.questionAnswers)[id]) return `${id} has no answer yet`;
  if (q.dismissed) return `${id} was dismissed`;
  if (q.idea) return `${id} is already idea ${q.idea}`;
  return "";
}

/* ---------------- threads (T105): Respond and Make an idea ---------------- */

/** How long a Make an idea turn shows "Writing…" before Make an idea is offered again: the doorbell gives up on a turn
 *  left unanswered after its second ring and nothing says so, so the board stops waiting on its own. */
export const WRITING_MS = 15 * 60 * 1000;
/** The longest a Make an idea reply may be to become an idea, as a to-do's cap (actions.mjs MAX.todo). */
const IDEA_MAX = 2000;

/** A thread's first question: `followUp` and `makeIdea` always name it, so a thread is one level deep. */
const rootId = (q) => q.followUp ?? q.makeIdea ?? q.id;
/** A thread, oldest first: its first question, then the responses (a Make an idea turn isn't part of it). */
const threadOf = (qs, id) => qs.filter(q => (q.id === id && !q.followUp && !q.makeIdea) || q.followUp === id);

/** The thread as the PM reads it in a follow-up's or a Make an idea turn's frame: each question and its answer. */
function threadText(qs, answers, id) {
  return threadOf(qs, id).map((q, i) => `${i ? "The designer responded" : `${id}, the designer asked`}: ${q.text}\nYour answer: ${answers[q.id]?.text ?? "(none yet)"}`).join("\n\n");
}

/** Why thread `id` (any of its questions) can't take a response or a Make an idea now, or "": its first question must
 *  be answered, not dismissed, archived or made into an idea, and its last question answered. Returns the first id too. */
function threadRefusal(qs, answers, id) {
  const asked = byId(qs, id);
  if (!asked) return { why: `no question ${id}` };
  const root = byId(qs, rootId(asked));
  if (!root) return { why: `no question ${rootId(asked)}` };
  if (root.dismissed) return { why: `${root.id} was dismissed` };
  if (root.idea) return { why: `${root.id} is already idea ${root.idea}` };
  if (root.archived) return { why: `${root.id} is archived: unarchive it first` };
  const last = threadOf(qs, root.id).at(-1);
  if (!answers[last.id]) return { why: last === root ? `${root.id} has no answer yet` : `${root.id}'s thread is waiting on the PM (${last.id})` };
  return { why: "", root };
}

/** The Make an idea turn on thread `id` still being written: not answered or settled, and asked in the last WRITING_MS. */
const writing = (qs, answers, id, now) => qs.find(q => q.makeIdea === id && !q.dismissed && !q.idea && !q.failed && !answers[q.id] && now - Date.parse(q.at) < WRITING_MS);

/** Respond (T105): the designer's response to thread `id`'s last answer, a question of its own (`followUp`: the
 *  thread's first). The first question's Done and Unarchive are cleared, so the new answer lands in Your work. Returns
 *  { q, ring } (ring: the text the PM is asked, the thread before it) or { error }. */
export function addFollowUp(p, ids, id, text, at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { why, root } = threadRefusal(qs, answers, id);
  if (why) return { error: why };
  if (writing(qs, answers, root.id, Date.parse(at))) return { error: `${root.id}'s idea is being written` };
  const ring = `Follow-up on ${root.id}. The thread so far, oldest first:\n\n${threadText(qs, answers, root.id)}\n\nThe designer now responds: ${text}`;
  writeJson(p.questions, qs.map(x => (x === root ? (({ done: _d, unarchived: _u, ...r }) => r)(x) : x)));
  return { q: addQuestion(p, ids, text, at, [], "", { followUp: root.id }), ring, root };
}

/** Make an idea (T105, D-T105): asks the PM for one To do idea written from thread `id`'s last answer. The question's
 *  own text is a short label (the board never shows it); the PM's reply becomes the idea (settleIdeas). A turn older
 *  than WRITING_MS with no answer is given up (dismissed) when it's asked again. Returns { q, ring, root } or { error }. */
export function addMakeIdea(p, ids, id, at = new Date().toISOString()) {
  const qs = list(p.questions), answers = answersOf(p.questionAnswers);
  const { why, root } = threadRefusal(qs, answers, id);
  if (why) return { error: why };
  if (writing(qs, answers, root.id, Date.parse(at))) return { error: `${root.id}'s idea is being written` };
  const stale = qs.filter(q => q.makeIdea === root.id && !q.dismissed && !q.idea && !q.failed && !answers[q.id]);
  if (stale.length) writeJson(p.questions, qs.map(x => (stale.includes(x) ? { ...x, dismissed: at } : x)));
  const ring = `Make an idea from ${root.id}: write one To do idea from your last answer in this thread, in the designer's voice, one to three sentences. `
    + `Reply with only the idea's text: no preamble, no quotes, no offer. Don't queue or start anything: the board adds your reply to To do, linked to ${root.id}, and the designer edits it there.`
    + `\n\nThe thread, oldest first:\n\n${threadText(qs, answers, root.id)}`;
  return { q: addQuestion(p, ids, `Make an idea from ${root.id}`, at, [], "", { makeIdea: root.id }), ring, root };
}

/** A preamble line before the idea: a whole line that only leads in ("Here's the idea:", "The idea:", "Idea:") or a bare
 *  "Sure." / "Okay,". Never an ordinary first line ("The idea is to…", "OK files should…") or one leading into a list. */
const PREAMBLE = /^(?:(?:here(?:'s| is)(?: the idea)?|the idea|idea)\s*:|(?:sure|ok(?:ay)?)\s*[.,!:]?)\s*$/i;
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
 * The Make an idea turns the doorbell has answered become ideas (T105): each reply is added to To do linked to the
 * thread's first question (`question`, with that question's images still on disk), which is archived and linked to it
 * (`idea`), as Make an idea did (T69). An empty or overlong reply, or a thread no longer open for one, makes nothing:
 * the turn is marked `failed` and the thread is left as it was, Make an idea offered again. Run by the server before it
 * reads the state (state.mjs), so the reply never shows as an answer. Returns the ideas made.
 */
export function settleIdeas(p, at = new Date().toISOString()) {
  let qs = list(p.questions);
  const answers = answersOf(p.questionAnswers);
  const due = qs.filter(q => q.makeIdea && !q.dismissed && !q.idea && !q.failed && typeof answers[q.id]?.text === "string");
  const made = [];
  for (const turn of due) {
    const text = ideaText(answers[turn.id].text);
    const root = byId(qs, turn.makeIdea);
    const open = root && !root.dismissed && !root.idea && !root.archived;
    if (!text || text.length > IDEA_MAX || !open) { qs = qs.map(x => (x.id === turn.id ? { ...x, failed: at } : x)); continue; }
    const images = (Array.isArray(root.images) ? [...new Set(root.images)] : []).filter(i => typeof i === "string" && fs.existsSync(path.join(p.data, i))).slice(0, 4);
    writeJson(p.todo, [...list(p.todo), { at, text, question: root.id, ...(images.length ? { images } : {}) }]);
    const idea = numberAll(p).todo.findLast(x => x.question === root.id && x.at === at)?.id;
    qs = qs.map(x => (x === root ? { ...x, archived: x.archived ?? at, ...(idea ? { idea } : {}) } : x.id === turn.id ? { ...x, ...(idea ? { idea } : {}), archived: at } : x));
    made.push(idea);
  }
  if (due.length) writeJson(p.questions, qs);
  return made;
}

/** The questions the board shows, oldest first, each with its answer when it has one: the list and the archive (an
 *  archived one is marked). A dismissed one never shows; a done one (T49's Done) leaves after a day unless archived.
 *  A thread (T105) shows as its first question: its responses under it (`thread`, each with its answer), and
 *  `writing` (when it was asked) while a Make an idea turn on it is being written. */
export function questionsFor(p, now = Date.now()) {
  const answers = answersOf(p.questionAnswers);
  const all = list(p.questions).filter(q => q && typeof q.id === "string" && typeof q.text === "string");
  const shown = (q) => {
    const a = answers[q.id];
    return a && typeof a.text === "string" ? { ...q, answer: { at: a.at, text: a.text } } : q;
  };
  return all
    .filter(q => !q.followUp && !q.makeIdea)
    .filter(q => !q.dismissed)
    .filter(q => q.archived || q.unarchived || !q.done || now - Date.parse(q.done) < KEEP_DONE_MS)
    .map(q => {
      const thread = threadOf(all, q.id).slice(1).map(shown), w = writing(all, answers, q.id, now);
      return { ...shown(q), ...(thread.length ? { thread } : {}), ...(w ? { writing: w.at } : {}) };
    });
}
