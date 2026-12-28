// Joins two ideas into one, and takes it back (T1031). `ringmaster idea join` (the PM, when the designer asked) and the "…"
// menu's Join to another idea (idea-join, actions.mjs) both come here.
//
// Two chats: the messages of `from` become messages of `into`, each with its id, its time and its answer, so everything
// that hangs on a message (what it made, its images, its guide, a side thread, a kept line) goes with it. What sat on
// `from` itself is united with `into`'s: its marks, reviews and settled options. idea-joins.json keeps what an undo needs.
// A study with no chat, a To do note and a decide move nothing: their record alone puts them on the idea.
//
// An undo takes the newest join of an idea first, and only until something new is said in it: after that nobody can tell
// whose it is.
import fs from "node:fs";
import { readJson, writeJson } from "../queue-lib.mjs";
import { JOB_MS, withTold } from "../asker.mjs";
import { guidesIn, keptOf, lifted, shelvedOf, sidesOf, uniteMarks } from "./idea-extras.mjs";
import { joinedInto, joinsFile, joinsOf, topOf } from "./idea-joins.mjs";
import { summaries, summariesFile } from "../idea-summary.mjs";
import { decidesOf, ideasFile, jobsOf, lastOf, marksOf, rootId, sideAwaits } from "./questions.mjs";
import { answerWaits } from "./unread.mjs";
import { chatOf, runsOf } from "../discovery.mjs";
import { dropping } from "./idea-drop.mjs";

const list = (f) => { const l = readJson(f, []); return Array.isArray(l) ? l : []; };
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] !== undefined).map(k => [k, o[k]]));
const omit = (o, keys) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = (q) => `${q.id}@${q.at}`;

/** What only a chat's first message carries: it is about the chat, not the message. */
const ROOT = ["read", "opened", "seen", "picked", "reviews", "jobLimit", "conclusion", "archived", "closed", "done", "unarchived", "brainstorm", "chatModel", "featurePick"];
/** Where an idea's mark says it stands. */
const STANDS = ["parked", "dropped", "done", "pickedUp", "back", "verdict"];
/** The fields that name a message's chat. */
const POINTS = ["followUp", "makeIdea", "makeTask", "makeStudy", "makeConcept"];
const point = (q, from, into) => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, POINTS.includes(k) && v === from ? into : v]));

/** @param {string} id */
export const joinKind = (id) => (/^Q\d+$/.test(id) ? "chat" : id.startsWith("study:") ? "study" : /^T\d/.test(id) ? "note" : "decide");
const RANK = ["chat", "study", "note", "decide"];
const WHAT = { chat: "chat", study: "study", note: "To do note", decide: "decide" };

/** Why chat `id` can't be moved now, or "". */
function busy(p, id, now) {
  const answers = readJson(p.questionAnswers, {}) ?? {}, young = (x) => now - Date.parse(x.at) < JOB_MS;
  const rows = list(p.questions).filter(q => rootId(q) === id && !q.dismissed && !q.failed && young(q));
  if (rows.some(q => !answers[q.id])) return `${id} is waiting on an answer: join it once that is in`;
  if (rows.some(q => (q.makeIdea && !q.idea) || (q.makeTask && !q.task) || (q.makeStudy && !q.study))) return `${id}'s card is being written: join it once that is in`;
  return sidesOf(marksOf(p)[id]).some(s => sideAwaits(s, answers, now)) ? `A side thread on ${id} is waiting on an answer: join it once that is in` : "";
}

/** What `given` names, as an id a join takes: an idea's, however it is written (a message's, a joined idea's, a study's
 *  bare name), or a decide's. */
function named(p, state, joins, given) {
  const id = String(given ?? "").trim(), q = list(p.questions).find(x => x.id === id), at = topOf(joins, q ? rootId(q) : id);
  if ((state.ideas ?? []).some(i => i.id === at)) return at;
  return (state.ideas ?? []).some(i => i.id === `study:${at}`) ? `study:${at}` : at;
}
const decides = (state) => [...["decide", "look"].flatMap(k => state.queue?.[k] ?? []), ...(state.completed?.decisions ?? [])];
const called = (x) => { const name = String(x?.name ?? x?.title ?? "").split("\n")[0].slice(0, 120); return name ? { name } : {}; };

/** What a join of `from` into `into` would be, or { error }: { from, into, kind, turned?, its, own }, the two turned round
 *  when only the other way keeps a chat. `state` is the board's. */
export function planJoin(p, state, from, into, now = Date.now()) {
  const joins = joinsOf(p), ideas = state.ideas ?? [], find = (id) => ideas.find(i => i.id === id);
  let a = named(p, state, joins, from), b = named(p, state, joins, into), turned = false;
  if (!from || !into) return { error: "Name the two ideas to join" };
  if (find(a) && find(b) && RANK.indexOf(joinKind(a)) < RANK.indexOf(joinKind(b))) [a, b, turned] = [b, a, true];
  const own = find(b), its = find(a);
  if (a === b) return { error: a === String(from) && b === String(into) ? "That is one and the same idea" : `${from} and ${into} are one idea already: ${b}` };
  if (!own) return { error: state.cardIdea?.[b] ? `${b} is a task of ${state.cardIdea[b]}: join to that idea` : `no idea ${into} on this board` };
  if (!its) {
    const on = state.cardIdea?.[a] ?? state.itemIdea?.[a] ?? decidesOf(p)[a];
    const asked = decides(state).find(x => x.id === a);
    if (!asked) return { error: on ? `${a} is a task of ${on}: join that idea` : `no idea or decide ${from} on this board` };
    if (on && on !== b) return { error: `${a} is on ${on} already: join that idea` };
    const said = list(p.questions).find(q => q.fromDecide === a);
    if (said) return { error: `${a}'s answer started ${topOf(joins, rootId(said))}: join that idea` };
    return on === b ? { error: `${a} is on ${b} already` } : own.dropped || dropping(p, b) ? { error: `${b} is dropped` } : { from: a, into: b, kind: "decide", own, ...called(asked) };
  }
  // a To do note a chat made is on that chat: joined elsewhere, it would be on neither
  if (its.of) return { error: its.of === b ? `${a} is on ${b} already` : `${a} is on ${its.of} already: join that idea` };
  for (const i of [its, own]) if (i.dropped || dropping(p, i.id)) return { error: `${i.id} is ${i.dropped ? "dropped" : "being dropped"}: nothing can be joined to it` };
  const kind = joinKind(a);
  if (joinKind(b) === "note") return { error: `${a} and ${b} are both To do notes: open a chat on one, then join the other to it` };
  const why = [a, b].filter(i => joinKind(i) === "chat").map(i => busy(p, i, now)).find(Boolean);
  return why ? { error: why } : { from: a, into: b, kind, its, own, ...called(its), ...(turned ? { turned } : {}) };
}

/** Where the joined idea stands, on its united `mark` and `into`'s first message: Active when either is, else Parked when
 *  either is, else Done; two questions with nothing made of them stay where they are. */
function standing(mark, root, { its, own, other }, at) {
  if (own.state === "active") return { mark, root };
  if (its.state === "active") return { mark: { ...lifted(mark, !!own.build), back: at }, root: omit(root, ["archived", "closed", "done"]) };
  if (own.state === "parked" || its.state === "parked") {
    const { done: _d, ...rest } = mark;
    return { mark: { ...rest, parked: mark.parked ?? other?.parked ?? { at } }, root };
  }
  if (own.aside && its.aside) return { mark, root };
  const both = (k) => [...new Set([mark.done?.[k], other?.done?.[k]].flatMap(x => x ?? []))], cards = [...new Set([...both("cards"), ...own.cards, ...its.cards])], items = both("items");
  const { parked: _p, ...rest } = mark;
  return { mark: { ...rest, done: { at, ...(cards.length ? { cards } : {}), ...(items.length ? { items } : {}) } }, root };
}

/** The first message of a chat whose messages were `from`'s and `into`'s: `into`'s, with what was `from`'s own united. A chat
 *  with something unread in either is unread, and an answer that waits in For you in either (`waits`) still waits. */
function uniteRoots(a, b, { its, own }, at, waits) {
  const answers = [...(b.reviews ?? []), ...(a.reviews ?? [])].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)), picked = [...(b.picked ?? []), ...(a.picked ?? [])];
  const limit = (r) => jobsOf(r, {}).limit, late = [a, b].filter(r => r.conclusion).sort((x, y) => Date.parse(y.closed ?? y.at) - Date.parse(x.closed ?? x.at))[0];
  const { read: _r, opened: _o, seen: _s, ...root } = b, unread = [own.unread && b, its.unread && a].filter(Boolean);
  // the earliest of the times `of` gives: none when one of them has none, `at` when there are none to ask
  const first = (rs, of) => (rs.length ? (rs.every(of) ? rs.map(of).sort()[0] : undefined) : at);
  const read = first([b, a].filter(r => unread.includes(r) || waits(r)), r => r.read), opened = first(unread, r => [r.read, r.opened].filter(Boolean).sort().at(-1));
  const seen = unread.length && unread.every(r => r.seen) ? unread.map(r => r.seen).sort()[0] : "";
  return {
    ...root, ...(read ? { read } : {}), ...(opened ? { opened } : {}), ...(seen ? { seen } : {}),
    ...(a.brainstorm || b.brainstorm ? { brainstorm: b.brainstorm ?? a.brainstorm } : {}),
    ...(answers.length ? { reviews: answers } : {}), ...(picked.length ? { picked } : {}),
    ...(a.reviews?.length || a.jobLimit ? { jobLimit: limit(a) + limit(b) } : {}),
    ...(late ? { conclusion: late.conclusion } : {}),
  };
}

/** `qs` with `rows` (some of its own, changed) in the places they had between them: by time, but each of `roots` before the
 *  rest of its chat. */
function inPlace(qs, rows, roots) {
  const mine = new Map(rows.map(r => [keyOf(r), r])), at = (r) => Date.parse(r.at);
  const place = new Map(rows.map(r => [r, roots.includes(r) ? Math.min(...rows.filter(x => rootId(x) === r.id).map(at)) : at(r)]));
  const order = [...rows].sort((x, y) => place.get(x) - place.get(y) || Number(roots.includes(y)) - Number(roots.includes(x)));
  return qs.map(q => (mine.has(keyOf(q)) ? order.shift() : q));
}
/** Forgets `id`'s summary: it is of a chat with other messages, and is written afresh (idea-summary.mjs `due`). */
function forgetSummary(p, id) {
  const all = summaries(p);
  if (!all[id]) return;
  const { [id]: _s, ...rest } = all;
  writeJson(summariesFile(p), rest);
}
const putMarks = (p, marks) => writeJson(ideasFile(p), Object.fromEntries(Object.entries(marks).filter(([, m]) => m && Object.keys(m).length)));

/** Does `plan` (planJoin's). Hold the asker's lock and the queue's; `by` is who joined them. Returns the record.
 *  @returns {import("../types.d.ts").IdeaJoin} */
export function joinIdeas(p, plan, by, at = new Date().toISOString()) {
  const { from, into, kind, its, own } = plan, marks = marksOf(p), base = { from, into, kind, at, by, ...(plan.name ? { name: plan.name } : {}) };
  const add = (j) => { writeJson(joinsFile(p), [...joinsOf(p), j]); return j; };
  if (kind === "decide") return add(base);
  if (kind !== "chat") {
    const { mark } = standing(marks[into] ?? {}, {}, { its, own, other: marks[from] }, at), was = { mark: pick(marks[into], STANDS) }, wrote = { mark: pick(mark, STANDS) };
    // (the record first: a stop between the two leaves them joined, never a changed idea with nothing to undo)
    const j = add(same(was, wrote) ? base : { ...base, was, wrote });
    if (!same(was, wrote)) putMarks(p, { ...marks, [into]: mark });
    return j;
  }
  const qs = list(p.questions), rowOf = (id) => qs.findLast(q => q.id === id && !POINTS.some(k => q[k])), a = rowOf(from), b = rowOf(into), mine = marks[from] ?? {};
  const answers = readJson(p.questionAnswers, {}) ?? {}, waits = (r) => answerWaits(r, answers[lastOf(qs, r.id)?.id]);
  const now = standing(uniteMarks(marks[into], mine, from), uniteRoots(a, b, plan, at, waits), { its, own, other: mine }, at);
  const moved = qs.filter(q => q === a || (q !== b && rootId(q) === from));
  const j = add({
    ...base, moved: moved.map(keyOf), root: pick(a, ROOT),
    mark: { ...omit(mine, ["kept", "sides", "guides", "cards"]), ids: { kept: keptOf(mine).map(k => k.id), sides: sidesOf(mine).map(s => s.id), guides: guidesIn(mine).map(g => g.on), cards: shelvedOf(mine).map(c => c.id) } },
    was: { root: pick(b, ROOT), mark: pick(marks[into], [...STANDS, "seed", "from"]) },
    wrote: { root: pick(now.root, ROOT), mark: pick(now.mark, [...STANDS, "seed", "from"]) },
  });
  const rows = [now.root, ...qs.filter(q => q !== b && (moved.includes(q) || rootId(q) === into)).map(q => (q === a ? { ...omit(a, ROOT), followUp: into } : moved.includes(q) ? point(q, from, into) : q))];
  writeJson(p.questions, inPlace(qs, rows, [now.root]));
  const { [from]: _f, ...others } = marks;
  putMarks(p, { ...others, [into]: now.mark });
  forgetSummary(p, into);
  return j;
}

/** What was said or done on idea `id` after `at`, in the refusal's words, or "". */
function saidSince(p, id, at) {
  const answers = readJson(p.questionAnswers, {}) ?? {}, after = (t) => Date.parse(t ?? "") > Date.parse(at), rows = list(p.questions).filter(q => rootId(q) === id && !q.dismissed), mark = marksOf(p)[id] ?? {};
  if (rows.some(q => after(q.at) || after(answers[q.id]?.at)) || sidesOf(mark).some(s => after(s.at) || s.turns.some(t => after(t.at) || after(answers[t.id]?.at)))) return "something new was said";
  if (rows.some(q => (q.reviews ?? []).some(r => after(r.at) || after(answers[r.id]?.at)))) return "a review was started";
  if (rows.some(q => withTold(p, q.picked ?? []).some(x => x.ref && [x, ...(x.answers ?? [])].some(t => after(t.at))))) return "words went to the PM or came back";
  if (after(mark.verdict?.at) || guidesIn(mark).some(g => after(g.at))) return "you gave it a verdict or a guide";
  return runsOf(p).some(r => chatOf(r) === id && (after(r.at) || after(r.endedAt))) ? "a worker was started" : "";
}

/** The join an undo on `idea` (as the board lists it) takes back: its newest, with why it can't be, if so. { join, error? } or {}. */
export function lastJoin(p, idea) {
  const last = idea?.joins?.at(-1), join = last && joinsOf(p).find(j => j.from === last.id && j.at === last.at);
  if (!join) return {};
  const why = join.kind === "decide" ? "" : saidSince(p, idea.id, join.at);
  return { join, ...(why ? { error: `${join.from} can't be taken out of ${idea.id} again: ${why} since the two were joined` } : {}) };
}

/** The fields `keys` of `now` as they were before the join, one changed since as it is. */
const back = (now, was, wrote, keys) => ({ ...omit(now, keys), ...Object.fromEntries(keys.map(k => [k, same(now[k], wrote?.[k]) ? was?.[k] : now[k]]).filter(([, v]) => v !== undefined)) });

/** Takes join `j` back (lastJoin's). Hold the locks joinIdeas wants. */
export function splitIdeas(p, j) {
  const marks = marksOf(p), mark = marks[j.into] ?? {}, rest = joinsOf(p).filter(x => !(x.from === j.from && x.into === j.into && x.at === j.at));
  // where the idea stands goes back as one: a Park since the join is the designer's, and stays
  const stands = (now) => (same(pick(now, STANDS), j.wrote?.mark && pick(j.wrote.mark, STANDS)) ? { ...omit(now, STANDS), ...pick(j.was?.mark, STANDS) } : now);
  if (j.kind !== "chat") {
    if (j.was) putMarks(p, { ...marks, [j.into]: stands(mark) });
    writeJson(joinsFile(p), rest);
    return;
  }
  const qs = list(p.questions), mine = new Set(j.moved), isRoot = (q) => q.id === j.from && mine.has(keyOf(q)) && q.followUp === j.into, root = qs.find(q => q.id === j.into && !POINTS.some(k => q[k]));
  const its = qs.filter(q => mine.has(keyOf(q))), ids = new Set(its.map(q => q.id)), cards = new Set(its.flatMap(q => [q.idea, q.task, q.study, q.ideas, q.tasks, q.studies]).flat().filter(Boolean));
  const { ids: had, ...own } = j.mark, his = (k, had) => had.includes(k.id) || ids.has(k.on);
  const part = (all, is, key) => { const a = all.filter(is), b = all.filter(x => !is(x)); return [a.length ? { [key]: a } : {}, b.length ? { [key]: b } : {}]; };
  const parts = [part(keptOf(mark), k => his(k, had.kept), "kept"), part(sidesOf(mark), s => his(s, had.sides), "sides"), part(guidesIn(mark), g => ids.has(g.on), "guides"), part(shelvedOf(mark), c => had.cards.includes(c.id) || cards.has(c.id), "cards")];
  const now = back(stands(omit(mark, ["kept", "sides", "guides", "cards"])), j.was.mark, j.wrote.mark, ["seed", "from"]);
  const gone = (l, out) => (l ?? []).filter(x => !(out ?? []).some(y => same(x, y))), lists = { reviews: gone(root.reviews, j.root.reviews), picked: gone(root.picked, j.root.picked) };
  // opened, or acted on, since the join: so are both
  const seen = Object.fromEntries(["read", "opened"].filter(k => root[k] && root[k] !== j.wrote.root[k]).map(k => [k, root[k]]));
  const first = { ...back(omit(root, ["reviews", "picked"]), j.was.root, j.wrote.root, ROOT.filter(k => !["reviews", "picked"].includes(k))), ...Object.fromEntries(Object.entries(lists).filter(([, l]) => l.length)), ...seen };
  const again = its.map(q => (isRoot(q) ? { ...omit(q, ["followUp"]), ...j.root, ...seen } : point(q, j.into, j.from)));
  writeJson(p.questions, inPlace(qs, [first, ...again, ...qs.filter(q => q !== root && !mine.has(keyOf(q)) && rootId(q) === j.into)], [first, ...again.filter(q => q.id === j.from)]));
  // (what is on its own mark already stays: a join or an undo that was stopped halfway left it there)
  const there = marks[j.from] ?? {}, moved = Object.assign({}, ...parts.map(x => x[0])), stay = { kept: keptOf(there), sides: sidesOf(there), guides: guidesIn(there), cards: shelvedOf(there) };
  const both = Object.fromEntries(Object.entries(stay).map(([k, l]) => [k, [...l, ...(moved[k] ?? []).filter(x => !l.some(y => same(x, y)))]]).filter(([, l]) => l.length));
  putMarks(p, { ...marks, [j.into]: Object.assign(now, ...parts.map(x => x[1])), [j.from]: { ...own, ...both } });
  forgetSummary(p, j.into);
  // last: a stop before this leaves the join to undo again, which moves nothing twice
  writeJson(joinsFile(p), rest);
}

/** Forgets the joins of what a Drop deleted, for they hold its words: all of idea `whole`'s, and each of `ids` (a study
 *  dropped alone). What was joined to one of those stays on the idea that study was on. */
export function forgetJoins(p, whole, ids = []) {
  if (!fs.existsSync(joinsFile(p))) return;
  const joins = joinsOf(p), gone = new Set([...(whole ? joinedInto(joins, whole) : []), ...joins.filter(j => ids.includes(j.from))]);
  if (gone.size) writeJson(joinsFile(p), joins.filter(j => !gone.has(j)).map(j => (ids.includes(j.into) ? { ...j, into: topOf(joins, j.into) } : j)));
}
