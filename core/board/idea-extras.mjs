// What the designer keeps on an idea (T864): lines of its chat, saved word for word with a note of theirs, to find again.
// They lie in the idea's mark in <data>/ideas.json, beside its park and pick-up (core/board/ideas.mjs), so they stay with
// it whatever becomes of it:
//   kept: [{ id, at, on, by: "you" | "answer", text, note? }]     `on` the turn (Q#), `by` whose words they are
// Pure: a mark in, a mark (or a refusal) out. actions.mjs (idea-keep, idea-unkeep) reads and writes the file.
//
// A side thread (T869) is there too: a short conversation of its own about one line of the chat, which the main chat's
// agent is told nothing of until its conclusion is brought back:
//   sides: [{ id, at, on, by, line, turns: [{ id, at, text } | { id, at, back: true }], back?, removed? }]
// `id` its number (a Q#, the asker's thread) and each turn's its own, the answers in question-answers.json under them; a
// `back` turn asks the thread for its conclusion. One removed after that keeps only the line it brought back (`back`).

export const KEPT_TEXT_MAX = 1000, KEPT_NOTE_MAX = 300, KEPT_MOST = 100;

const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** A message as the page shows it: a link's words, no bold, code or strike marks, no list, heading or quote marks. */
const shown = (s) => s.replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1").replace(/^[ \t]*(?:[-*+]|\d+[.)]|#{1,6}|>)[ \t]+/gm, "").replace(/\*+|`+|~~/g, "");
/** `text`'s place in message `s`, as written or as shown, spacing aside: the message's own words there, or "". */
function wordsIn(s, text) {
  const want = text.replace(/\s+/g, "");
  for (const from of [String(s ?? ""), shown(String(s ?? ""))]) {
    const at = [...from.matchAll(/\S/g)].map(m => m.index), i = at.map(x => from[x]).join("").indexOf(want);
    if (i >= 0) return flat(from.slice(at[i], at[i + want.length - 1] + 1));
  }
  return "";
}

const tooLong = (s, what) => `${what} is at most ${KEPT_TEXT_MAX} characters (this one is ${s.length})`;

/** The line of the chat `a` { on, text, by? } names, as { text, by }, or { error }. The words must stand in turn `on`: in
 *  the designer's message or its answer, as `by` says ("you", "answer"), else in either, the answer first. What comes back
 *  is the message's own words, never the caller's copy of them. */
function lineIn(turns, a, what, pick) {
  const asked = flat(a.text);
  if (!asked) return { error: pick };
  if (asked.length > KEPT_TEXT_MAX) return { error: tooLong(asked, what) };
  const turn = turns.find(t => t.id === a.on);
  if (!turn) return { error: `${a.on || "that message"} isn't in this idea's chat` };
  const answered = a.by === "you" ? "" : wordsIn(turn.answer?.text, asked), text = answered || (a.by === "answer" ? "" : wordsIn(turn.text, asked));
  if (!text) return { error: `Those words aren't in ${a.on}` };
  return text.length > KEPT_TEXT_MAX ? { error: tooLong(text, what) } : { text, by: answered ? "answer" : "you" };
}

/** An idea's kept lines, oldest first; [] when none are saved. */
export const keptOf = (mark) => (Array.isArray(mark?.kept) ? mark.kept.filter(k => k?.id && k.text) : []);

/** `mark` with one more kept line, `a` { on, text, note?, by? }, or { error }: `turns` are the idea's chat, each { id, text,
 *  answer?: { text } }, and the words must be one's own (lineIn). */
export function keepLine(mark, turns, a, at = new Date().toISOString(), id = `k-${Math.random().toString(36).slice(2, 10)}`) {
  const note = flat(a.note), kept = keptOf(mark), { text, by, error } = lineIn(turns, a, "A kept line", "Pick the words to keep");
  if (error) return { error };
  if (note.length > KEPT_NOTE_MAX) return { error: `A note is at most ${KEPT_NOTE_MAX} characters (this one is ${note.length})` };
  if (kept.some(k => k.on === a.on && k.by === by && k.text === text)) return { error: "Kept already" };
  if (kept.length >= KEPT_MOST) return { error: `An idea keeps at most ${KEPT_MOST} lines: remove one first` };
  return { mark: { ...mark, kept: [...kept, { id, at, on: a.on, by, text, ...(note ? { note } : {}) }] } };
}

/** `mark` without kept line `id`, or { error }. The last one gone takes `kept` with it. */
export function unkeepLine(mark, id) {
  const kept = keptOf(mark), left = kept.filter(k => k.id !== id);
  if (left.length === kept.length) return { error: "That line isn't kept" };
  const { kept: _k, ...rest } = mark;
  return { mark: left.length ? { ...rest, kept: left } : rest };
}

/** An idea's side threads (T869), oldest first; [] when it has none. */
export const sidesOf = (mark) => (Array.isArray(mark?.sides) ? mark.sides.filter(s => s?.id && s.line && Array.isArray(s.turns)) : []);
/** `mark` with a new side thread `id` on the line `a` { on, line, by? } of the chat `turns`, nothing said in it yet, or
 *  { error }. */
export function openSide(mark, turns, a, id, at) {
  const { text, by, error } = lineIn(turns, { on: a.on, text: a.line, by: a.by }, "A side thread's line", "Pick the words the side thread is on");
  return error ? { error } : { mark: { ...mark, sides: [...sidesOf(mark), { id, at, on: a.on, by, line: text, turns: [] }] } };
}
/** `mark` with `turn` said in side thread `id`. */
export const saySide = (mark, id, turn) => ({ ...mark, sides: sidesOf(mark).map(s => (s.id === id ? { ...s, turns: [...s.turns, turn] } : s)) });
/** `mark` without side thread `id`: its messages go, and the line it brought back (`back`, or none) stays in the main chat.
 *  The last one gone takes `sides` with it. */
export function dropSide(mark, id, back, at) {
  const { sides: _s, ...rest } = mark ?? {};
  const left = sidesOf(mark).flatMap(s => (s.id !== id ? [s] : back ? [{ ...s, turns: [], back, removed: at }] : []));
  return left.length ? { ...rest, sides: left } : rest;
}

// The designer's verdict on an idea's prototype (T867), in the idea's mark too, so Change can take it back:
//   verdict: { how, at, study, left, title, url, words?, ask?, look, line, decide?, cards, moved?, order?, before, outcome?, archived?, closed? }
// `look` the cleared look whole, `line` its ledger answer, `decide` the question that went with it; `cards` the idea's cards
// at the press, `moved` the queued ones it took out of Queued, as they were, `order` Queued's IDs then; `before` the mark's
// earlier fields (an earlier verdict too); `outcome` and `archived` the study's, `left` the two as the verdict left them;
// `closed` the ledger lines a Proceed superseded.
//
// What a Proceed set going (T909): its idea stays in Ideas until every card of that build has landed and the designer
// presses Reviewed. `own`, on a Proceed given since T909: the cards it had that weren't queued, the prototype's own; such an
// idea stays before it has a card, an earlier one with none is out of Ideas, as it was. `reviewed`, on the verdict that stood at
// the press, whatever it is: { at, key, none?, id, date, title, answer, feature }, the press (`key` its own ID, which Change
// names; `none`: no card was built) and its ledger line whole, which Change takes back first.

/** Each verdict's word. */
export const VERDICTS = { proceed: "Proceed", refine: "Refine", park: "Park", drop: "Drop" };
/** Whether a look's link opens study `name`: its page, on the tailnet (/preview/<name>/) or on localhost (/<name>/). */
export function opensStudy(link, name) {
  let at;
  try { at = new URL(String(link)).pathname.split("/").filter(Boolean); } catch { return false; }
  return (at[0] === "preview" ? at[1] : at[0]) === name;
}

/** `mark` with verdict `v` ({ how, at, ... } as above, no `before`), which parks, drops or lifts both; `cards` those out of
 *  Queued, the idea's still. One verdict stands at a time: the one before it is what Change goes back to. */
export function giveVerdict(mark, v, cards = []) {
  const { kept, sides, ...before } = mark ?? {}, { verdict: _v, parked: _p, dropped: _d, cards: _c, ...rest } = before;
  if (v.how === "park" || v.how === "drop") delete rest.pickedUp;
  const aside = { at: v.at, ...(v.words ? { reason: v.words } : {}) };
  return {
    ...rest, ...(kept ? { kept } : {}), ...(sides ? { sides } : {}),
    ...(v.how === "park" ? { parked: aside } : v.how === "drop" ? { dropped: aside } : {}),
    ...(cards.length ? { cards } : {}),
    verdict: { ...v, ...(["park", "drop"].includes(v.how) && !v.words ? { ask: "why" } : {}), before },
  };
}

/** The Proceeds nobody has Reviewed, `v` (an idea's latest verdict) and those before it, newest first. */
const unreviewed = (v) => { const all = []; for (let x = v; x && !x.reviewed; x = x.before?.verdict) if (x.how === "proceed") all.push(x); return all; };
/** The newest of them: what an idea keeps when the Park or Drop given over its build is lifted. */
export const standingProceed = (v) => unreviewed(v)[0];
/** What the Proceeds up to an idea's latest verdict `v` set going, as { landed, total, cards }, or null: no Proceed, Reviewed
 *  already, or no card and a later verdict or a Proceed from before T909. A verdict on a later look never takes a build off:
 *  the first unreviewed Proceed's cards stay, with those since. Its cards are the idea's `cards` queued or started since the press: one already started then is the
 *  prototype's own work, which may stay in review long after. `where` says where a card is (ideas.mjs): one dropped or
 *  closed counts as landed ("done"); a To do note and one put aside aren't in it. */
export function buildOf(v, cards, { where, takenAt }) {
  const first = unreviewed(v).at(-1);
  if (!first) return null;
  const own = first.own ?? first.cards ?? [], since = c => (takenAt(c) ? takenAt(c) > first.at : where(c) === "queued");
  const its = cards.filter(c => (!own.includes(c) || since(c)) && !["saved", "shelved"].includes(where(c)));
  return its.length || v.own ? { landed: its.filter(c => where(c) === "done").length, total: its.length, cards: its } : null;
}
/** Whether build `b` waits only on the designer's Reviewed. */
export const isBuilt = (b) => !!b?.total && b.landed === b.total;
/** Whether idea `i` takes a Reviewed: its build has landed, or it's a study's with no card, which nothing else takes out of Ideas. */
export const canReview = (i) => isBuilt(i.build) || (!!i.build && !i.build.total && i.from === "study");
/** Whether `shown`, what a Reviewed says it was pressed on, is idea `i`'s build still: the same Proceed, the same cards. */
export const sameBuild = (shown, i) => Array.isArray(shown?.cards) && shown.at === i.prototype?.verdict?.at && [...shown.cards].sort().join() === [...(i.build?.cards ?? [])].sort().join();
/** Build `b` in the Ideas list's words; `needs` ("Look", "Decide"): what of the idea waits on the designer meanwhile. */
export const buildWords = (b, needs = "") => (isBuilt(b) ? "Built: review it" : `${needs ? `${needs} needs you` : "Building"} · ${b.total ? `${b.landed} of ${b.total} landed` : "no cards yet"}`);

/** `mark` with the why its Park or Drop asked for, or { error }. */
export function whyVerdict(mark, id, why) {
  const v = mark?.verdict, field = v?.how === "park" ? "parked" : v?.how === "drop" ? "dropped" : "";
  if (!field) return { error: `Nothing asks why on ${id}` };
  if (v.ask !== "why") return { error: `${id} has its why already` };
  const { ask: _a, ...rest } = v;
  return { mark: { ...mark, [field]: { ...mark[field], reason: why }, verdict: { ...rest, words: why } } };
}

/** `mark` as it was before its verdict, what was kept, the side threads opened and the cards offered back since still there. */
export function dropVerdict(mark) {
  const { verdict, kept, sides } = mark, { cards: had = [] } = verdict.before ?? {};
  const since = (mark.cards ?? []).filter(c => ![...had, ...(verdict.moved ?? [])].some(x => x.id === c.id));
  return { ...verdict.before, ...(since.length ? { cards: [...had, ...since] } : {}), ...(kept ? { kept } : {}), ...(sides ? { sides } : {}) };
}

/** Why verdict `v` can't be changed any more, or "": the PM has started on it. `cards` the idea's now, `takenAt` when each
 *  was started, `studyAt` when the study was last published, `look` the newer look of it. */
export function verdictLocked(v, { cards = [], takenAt = () => "", studyAt = "", look = "" }) {
  const on = cards.filter(c => !v.cards.includes(c) || takenAt(c) > v.at);
  const why = on.length ? `${on.join(", ")} ${on.length === 1 ? "is" : "are"} on it` : look ? `${look} is its next look` : studyAt > v.at ? "the next round is published" : "";
  return why && `The PM has started: ${why}`;
}
