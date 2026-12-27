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

import { pressedOption } from "./options.mjs";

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

/** The longest title the designer can give a chat (T1031), as long as the agent's own. */
export const TITLE_MAX = 60;
/** `mark` with the designer's title `text` for its chat (T1031), or { error }: `title: { at, text }`, which stands over every
 *  name the agent gives it. None gives the naming back to the agent. */
export function giveTitle(mark, text, at = new Date().toISOString()) {
  const { title: _t, ...rest } = mark ?? {}, words = flat(text);
  if (words.length > TITLE_MAX) return { error: `A title is at most ${TITLE_MAX} characters (this one is ${words.length})` };
  return { mark: words ? { ...rest, title: { at, text: words } } : rest };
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
//   verdict: { how, at, study, left, title, url, words?, look, line, decide?, cards, moved?, order?, before, outcome?, archived?, closed? }
// `look` the cleared look whole, `line` its ledger answer, `decide` the question that went with it; `cards` the idea's cards
// at the press, `moved` the queued ones it took out of Queued, as they were, `order` Queued's IDs then; `before` the mark's
// earlier fields (an earlier verdict too); `outcome` and `archived` the study's, `left` the two as the verdict left them;
// `closed` the ledger lines a Proceed superseded. `alone` (T1026): a Drop that took only its study, from an idea with more on
// it, whose own state stays as `before` has it. `via` (T1026): the `study:<name>` it was given under, before the study joined.
//
// What a Proceed set going (T909): its idea counts the cards of that build. `own`, on a Proceed given since T909: the cards it
// had that weren't queued, the prototype's own; such an idea stays Active before it has a card, an earlier one with none was
// out of Ideas. `reviewed`, on a verdict from before T1027: the designer's Reviewed, { at, key, none?, ... } (`none`: no card
// was built), which ended the idea as their Done does now (`done`, in the mark: ideas.mjs settle).

/** Each verdict's word. */
export const VERDICTS = { approve: "Approve", proceed: "Proceed", refine: "Refine", park: "Park", drop: "Drop" };
/** The verdicts that go on with an idea (T1030: Approve settles its study and starts nothing, and leaves a Parked one Parked). */
export const GOES_ON = ["approve", "proceed", "refine"];
/** Whether a look's link opens study `name`: its page, on the tailnet (/preview/<name>/) or on localhost (/<name>/). */
export function opensStudy(link, name) {
  let at;
  try { at = new URL(String(link)).pathname.split("/").filter(Boolean); } catch { return false; }
  return at.slice(at[0] === "preview" ? 1 : 0).find(p => !p.startsWith("~")) === name; // past the page's key (T1041), in a copied address
}

/** Whether an answer's `text` to look or decide `it` says anything of the designer's own (T1027): a note, or their own
 *  answer, not a bare option or Good. */
export const ownWords = (it, text) => !!it && !!text && !/^good$/i.test(text) && pressedOption(it.options, text) !== text;

/** `mark` with verdict `v` ({ how, at, ... } as above, no `before`), which parks, drops or lifts both (Approve leaves them), and a Done; `cards` those out of
 *  Queued, the idea's still. One verdict stands at a time: the one before it is what Change goes back to. */
export function giveVerdict(mark, v, cards = []) {
  const { title, kept, sides, guides, ...before } = mark ?? {}, { verdict: _v, parked: _p, dropped: _d, done: _e, cards: _c, ...rest } = before;
  if (v.alone) return { ...mark, ...(cards.length ? { cards } : {}), verdict: { ...v, before } }; // the idea stays as it was
  if (v.how === "park" || v.how === "drop") delete rest.pickedUp;
  const stays = v.how === "approve" ? { ...(_p ? { parked: _p } : {}), ...(_d ? { dropped: _d } : {}) } : {}; // it starts nothing (T1030)
  const aside = { at: v.at, ...(v.words ? { reason: v.words } : {}) };
  return {
    ...rest, ...(title ? { title } : {}), ...(kept ? { kept } : {}), ...(sides ? { sides } : {}), ...(guides ? { guides } : {}),
    ...stays, ...(v.how === "park" ? { parked: aside } : v.how === "drop" ? { dropped: aside } : {}),
    ...(cards.length ? { cards } : {}),
    verdict: { ...v, before },
  };
}

/** The cards mark `m` holds out of Queued, whole; [] for none. */
export const shelvedOf = (m) => (Array.isArray(m?.cards) ? m.cards.filter(c => c?.id) : []);

/** The mark an idea is read by (T1026), and the `study:<name>` it is under when that isn't the idea's own. A study that had
 *  a row of its own may have a Proceed or a Refine there, given before it joined idea `id`: of those on `names` (the
 *  idea's studies) and what the idea itself was last given, the newest stands, though a Reviewed one never over a Proceed of
 *  the idea's own that isn't. The study's Park and Drop stay its own. */
export function markOf(marks, id, names) {
  const own = marks[id], last = m => [m?.verdict?.at, m?.verdict?.reviewed?.at, m?.parked?.at, m?.dropped?.at, m?.pickedUp].filter(Boolean).sort().at(-1) ?? "";
  const stands = v => GOES_ON.includes(v?.how) && !(v.reviewed && standingProceed(own?.verdict));
  const key = names.map(n => `study:${n}`).filter(k => k !== id && stands(marks[k]?.verdict)).sort((a, b) => (last(marks[a]) < last(marks[b]) ? 1 : -1))[0];
  return key && last(marks[key]) > last(own) ? { mark: joinedMark(own, marks[key], key), key } : { mark: own };
}
/** Idea mark `own` with the verdict of `study` (the mark under `key`) as its newest; Change goes back to the one before it.
 *  It lifts a Park or Drop given before it, but for an Approve, which starts nothing (T1030). */
function joinedMark(own, study, key) {
  const v = study.verdict, { parked, dropped, ...rest } = own ?? {}, later = aside => aside && (v.how === "approve" || aside.at > (v.reviewed?.at ?? v.at));
  const { title: _t, kept: _k, sides: _s, ...before } = bothMarks(own, v.before, key);
  return { ...rest, ...(later(parked) ? { parked } : {}), ...(later(dropped) ? { dropped } : {}), ...bothCards(own, study), verdict: { ...v, via: key, before } };
}
/** The cards two marks hold, each once, as a mark has them. */
const bothCards = (a, b) => { const all = [a, b].flatMap(shelvedOf).filter((c, i, l) => l.findIndex(x => x.id === c.id) === i); return all.length ? { cards: all } : {}; };
/** Idea mark `own` with the verdicts of `study`'s mark among its own, the newest first and the Reviewed last: what one
 *  set going counts until a Reviewed under it (unreviewed). A Park or Drop the study had is left out. */
function bothMarks(own, study, key) {
  const mine = own?.verdict, its = study?.verdict;
  if (its && !GOES_ON.includes(its.how)) return bothMarks(own, { ...its.before, ...bothCards(its.before, study) }, key);
  if (its && !(mine && (!mine.reviewed === !its.reviewed ? mine.at > its.at : its.reviewed))) return joinedMark(own, study, key);
  return { ...own, ...bothCards(own, study), ...(its ? { verdict: { ...mine, before: bothMarks(mine.before, study, key) } } : {}) };
}
/** The build guides queued on an idea, from its mark (T1030). */
export const guidesIn = (mark) => (Array.isArray(mark?.guides) ? mark.guides.filter(g => g?.on) : []);
/** The marks of two chats joined into one (T1031): `own`, the one that stays, with all that was kept, opened, queued or put
 *  aside on `its`, whose id was `key`, and both their verdicts. Its title stays; a `seed` is of one chat alone, so it goes. */
export function uniteMarks(own, its, key) {
  const { seed: _s, ...mark } = bothMarks(own ?? {}, its ?? {}, key), by = (l) => [...l].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const all = { kept: by([own, its].flatMap(keptOf)), sides: by([own, its].flatMap(sidesOf)), guides: by([own, its].flatMap(guidesIn)) };
  return { ...mark, ...Object.fromEntries(Object.entries(all).filter(([, l]) => l.length)), ...(own?.from ?? its?.from ? { from: own?.from ?? its.from } : {}) };
}
/** Idea mark `was` with its Park, Drop or Done lifted. A Park or Drop verdict on it is past changing (T867), so it goes; a
 *  Proceed under it stays when it counts tasks (T909; `building`: the idea has some). */
export function lifted(was, building) {
  const { parked: _k, dropped: _d, done: _e, verdict, ...rest } = was, go = standingProceed(verdict);
  const stands = verdict?.alone || !["park", "drop"].includes(verdict?.how) ? verdict : go?.own || building ? go : null;
  return stands ? { ...rest, verdict: stands } : rest;
}
/** `marks` with the verdict under `key` (markOf's, or none) moved to idea `id`: what a press on it writes. */
export function adoptMark(marks, id, key) {
  if (!key || !marks[key]?.verdict) return marks;
  const { [key]: study, ...others } = marks;
  return { ...others, [id]: joinedMark(marks[id], study, key) };
}

/** The Proceeds nobody has Reviewed, `v` (an idea's latest verdict) and those before it, newest first. */
export const unreviewed = (v) => { const all = []; for (let x = v; x && !x.reviewed; x = x.before?.verdict) if (x.how === "proceed") all.push(x); return all; };
/** The newest of them: what an idea keeps when the Park or Drop given over its build is lifted. */
export const standingProceed = (v) => unreviewed(v)[0];
/** What the Proceeds up to an idea's latest verdict `v` set going, as { landed, total, cards }, or null: no Proceed, Reviewed
 *  already, or no card and a later verdict or a Proceed from before T909. A verdict on a later look never takes a build off:
 *  the first unreviewed Proceed's cards stay, with those since. Its cards are the idea's `cards` queued or started since the press: one already started then is the
 *  prototype's own work, which may stay in review long after. `where` says where a card is (ideas.mjs): one dropped or
 *  closed counts as landed ("done"); a To do note and one put aside aren't in it. */
export function buildOf(v, cards, { where, takenAt, guides = [] }) {
  // a guide queued (T1030) sets tasks going as a Proceed does: the earliest of them all counts
  const first = [unreviewed(v).at(-1), guides[0]].filter(Boolean).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  if (!first) return null;
  const own = first.own ?? first.cards ?? [], since = c => (takenAt(c) ? takenAt(c) > first.at : where(c) === "queued");
  const its = cards.filter(c => (!own.includes(c) || since(c)) && !["saved", "shelved"].includes(where(c)));
  let of = v;
  while (of?.alone && of.before?.verdict) of = of.before.verdict; // a Drop of one study leaves the build as it was (T1026)
  return its.length || of?.own || guides.length ? { landed: its.filter(c => where(c) === "done").length, total: its.length, cards: its } : null;
}
/** The open looks of idea `i`'s studies (T1028): each has a card of its own, which gives its verdict. */
export const looksOf = (i) => [i?.prototype, ...(i?.prototypes ?? [])].flatMap(x => (x?.look ? [x.look] : []));
/** Whether all of build `b` has landed. */
export const isBuilt = (b) => !!b?.total && b.landed === b.total;
/** What still goes on under a Parked or Done idea (T1027), of `n` { build, queued, study }: "1 task still being built, 2 tasks
 *  still queued"; "" for nothing. */
export const stillWords = ({ build = 0, queued = 0, study = false }) => [[build, "being built"], [queued, "queued"]].filter(([n]) => n)
  .map(([n, w]) => `${n} ${n === 1 ? "task" : "tasks"} still ${w}`).concat(study ? ["a study still being made"] : []).join(", ");
/** Build `b` in the Ideas list's words (T1027). */
export const buildWords = (b) => (!b.total ? "Tasks being written" : isBuilt(b) ? `Shipped, ${b.total} ${b.total === 1 ? "task" : "tasks"}` : `Building ${b.landed} of ${b.total}`);

/** `mark` as it was before its verdict, the designer's title, what was kept, the guides queued, the side threads opened and the cards offered back since still there. */
export function dropVerdict(mark, next = []) {
  const { verdict, title, kept, sides, guides } = mark;
  // an Approve left the idea where it was put (T1030), and where it was put since is the designer's too: only the verdict goes
  if (verdict.how === "approve") {
    const { parked: _p, dropped: _d, cards: _c, pickedUp: _u, ...was } = verdict.before ?? {}, { verdict: _v, ...now } = mark;
    return { ...was, ...now };
  }
  const { cards: held = [], ...before } = verdict.before ?? {};
  // those the verdict put back in Queued leave it again, as they are there now; one taken off since isn't the idea's to hold
  const had = held.flatMap(c => (verdict.returned?.includes(c.id) ? next.filter(t => t.id === c.id).map(t => ({ ...t, at: c.at })) : [c]));
  const since = (mark.cards ?? []).filter(c => ![...had, ...(verdict.moved ?? [])].some(x => x.id === c.id));
  return { ...before, ...(had.length || since.length ? { cards: [...had, ...since] } : {}), ...(title ? { title } : {}), ...(kept ? { kept } : {}), ...(sides ? { sides } : {}), ...(guides ? { guides } : {}) };
}

/** Why verdict `v` can't be changed any more, or "": the PM has started on it. `cards` the idea's now, `takenAt` when each
 *  was started, `studyAt` when the study was last published, `look` the newer look of it. */
export function verdictLocked(v, { cards = [], takenAt = () => "", studyAt = "", look = "" }) {
  const on = cards.filter(c => !v.cards.includes(c) || takenAt(c) > v.at);
  const why = on.length ? `${on.join(", ")} ${on.length === 1 ? "is" : "are"} on it` : look ? `${look} is its next look` : "";
  // (a build worker's or a discovery worker's: T1042)
  if (!why && studyAt > v.at) return "The next round is published";
  return why && `The PM has started: ${why}`;
}
